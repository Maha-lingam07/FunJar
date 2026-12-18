'use strict';

/* ==========================================================================
   FunJar front end
   - game library (from Jars/config.txt)
   - player (freej2me-web in an iframe)
   - keyboard mapping (two PC keys per phone key, saved in localStorage)
   - phone mode (landscape keypad layout + rotate prompt)
   ========================================================================== */

let games = [];
let currentGame = null;
let activeFilter = 'all';

const $ = selector => document.querySelector(selector);
const gameGrid = $('#gameGrid');
const player = $('#player');
const gameFrame = $('#gameFrame');
const playerLoading = $('#playerLoading');
const dialog = $('#settingsDialog');
const keymapList = $('#keymapList');
const rotatePrompt = $('#rotatePrompt');

const escapeHtml = value => String(value).replace(/[&<>"']/g, char => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[char]);

/* ---------- Phone mode detection ---------- */
// Touch-first devices (phones, tablets) get the on-screen phone keypad.
// ?touch=1 / ?touch=0 forces it on or off, handy for testing.
const touchOverride = new URLSearchParams(location.search).get('touch');
const isTouchDevice = touchOverride === '1' ? true : touchOverride === '0' ? false
  : window.matchMedia('(hover: none) and (pointer: coarse)').matches;
document.documentElement.classList.toggle('touch-device', isTouchDevice);
const portraitQuery = window.matchMedia('(orientation: portrait)');
let portraitAllowed = false;

/* ---------- Keyboard mapping ----------
   Each action is one key on the phone. `phone` is the code the emulator
   understands (see emulator/web/src/key.js codeMap). Players pick up to two
   keyboard keys per action. */
const ACTIONS = [
  { id:'up',        group:'Move',          label:'Up',             phone:'ArrowUp',        keys:['ArrowUp', 'KeyW'] },
  { id:'down',      group:'Move',          label:'Down',           phone:'ArrowDown',      keys:['ArrowDown', 'KeyS'] },
  { id:'left',      group:'Move',          label:'Left',           phone:'ArrowLeft',      keys:['ArrowLeft', 'KeyA'] },
  { id:'right',     group:'Move',          label:'Right',          phone:'ArrowRight',     keys:['ArrowRight', 'KeyD'] },
  { id:'ok',        group:'Action',        label:'OK / Fire',      phone:'Enter',          keys:['Enter', 'Space'] },
  { id:'softLeft',  group:'Action',        label:'Left soft key',  phone:'F1',             keys:['KeyQ', 'F1'] },
  { id:'softRight', group:'Action',        label:'Right soft key', phone:'F2',             keys:['KeyE', 'F2'] },
  { id:'k1',        group:'Number keys',   label:'1',              phone:'Digit1',         keys:['Digit1', 'Numpad1'] },
  { id:'k2',        group:'Number keys',   label:'2',              phone:'Digit2',         keys:['Digit2', 'Numpad2'] },
  { id:'k3',        group:'Number keys',   label:'3',              phone:'Digit3',         keys:['Digit3', 'Numpad3'] },
  { id:'k4',        group:'Number keys',   label:'4',              phone:'Digit4',         keys:['Digit4', 'Numpad4'] },
  { id:'k5',        group:'Number keys',   label:'5',              phone:'Digit5',         keys:['Digit5', 'Numpad5'] },
  { id:'k6',        group:'Number keys',   label:'6',              phone:'Digit6',         keys:['Digit6', 'Numpad6'] },
  { id:'k7',        group:'Number keys',   label:'7',              phone:'Digit7',         keys:['Digit7', 'Numpad7'] },
  { id:'k8',        group:'Number keys',   label:'8',              phone:'Digit8',         keys:['Digit8', 'Numpad8'] },
  { id:'k9',        group:'Number keys',   label:'9',              phone:'Digit9',         keys:['Digit9', 'Numpad9'] },
  { id:'k0',        group:'Number keys',   label:'0',              phone:'Digit0',         keys:['Digit0', 'Numpad0'] },
  { id:'star',      group:'Number keys',   label:'* (star)',       phone:'NumpadMultiply', keys:['KeyZ', 'NumpadMultiply'] },
  { id:'pound',     group:'Number keys',   label:'# (hash)',       phone:'NumpadDivide',   keys:['KeyX', 'NumpadDivide'] },
  { id:'menu',      group:'Emulator',      label:'Emulator menu',  phone:'Escape',         keys:['F9', null] },
];
const ACTION_BY_ID = Object.fromEntries(ACTIONS.map(action => [action.id, action]));
// Keys the browser or OS needs; Escape is reserved for cancelling a key capture.
const RESERVED_KEYS = new Set(['Escape', 'Tab', 'F5', 'F11', 'F12', 'MetaLeft', 'MetaRight', 'ContextMenu']);
const MODIFIER_KEYS = new Set(['ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight', 'AltLeft', 'AltRight', 'MetaLeft', 'MetaRight', 'CapsLock']);
const KEYMAP_STORAGE = 'funjar-keymap-v2';

function defaultKeymap() {
  return Object.fromEntries(ACTIONS.map(action => [action.id, [...action.keys]]));
}

function loadKeymap() {
  const map = defaultKeymap();
  try {
    const saved = JSON.parse(localStorage.getItem(KEYMAP_STORAGE) || 'null');
    if (saved && typeof saved === 'object') {
      for (const action of ACTIONS) {
        const slots = saved[action.id];
        if (Array.isArray(slots)) map[action.id] = [0, 1].map(i => (typeof slots[i] === 'string' && slots[i]) ? slots[i] : null);
      }
      return dedupeKeymap(map);
    }
    // Carry over keys customised in the previous FunJar version.
    const legacy = JSON.parse(localStorage.getItem('funjar-keymap') || 'null');
    const legacyDefaults = { up:'ArrowUp', down:'ArrowDown', left:'ArrowLeft', right:'ArrowRight', select:'Enter', softLeft:'F1', softRight:'F2' };
    if (legacy && typeof legacy === 'object') {
      for (const [oldId, oldDefault] of Object.entries(legacyDefaults)) {
        const value = legacy[oldId];
        const newId = oldId === 'select' ? 'ok' : oldId;
        if (typeof value === 'string' && value && value !== oldDefault && !RESERVED_KEYS.has(value)) {
          assignKey(map, newId, 0, value);
        }
      }
    }
  } catch (error) {
    console.warn('FunJar: saved key settings could not be read, using defaults.', error);
  }
  return dedupeKeymap(map);
}

function dedupeKeymap(map) {
  const seen = new Set();
  for (const action of ACTIONS) {
    map[action.id] = (map[action.id] || [null, null]).map(code => {
      if (!code || seen.has(code) || RESERVED_KEYS.has(code)) return null;
      seen.add(code);
      return code;
    });
  }
  return map;
}

// Puts `code` on action/slot and removes it from wherever it was before.
// Returns the action that lost the key, if any.
function assignKey(map, actionId, slot, code) {
  let movedFrom = null;
  for (const action of ACTIONS) {
    map[action.id] = map[action.id].map((existing, index) => {
      if (existing === code && !(action.id === actionId && index === slot)) {
        movedFrom = action;
        return null;
      }
      return existing;
    });
  }
  map[actionId][slot] = code;
  return movedFrom;
}

let keymap = loadKeymap();
let translateTable = new Map();

function rebuildTranslateTable() {
  translateTable = new Map();
  for (const action of ACTIONS) {
    for (const code of keymap[action.id]) if (code) translateTable.set(code, action.phone);
  }
}
rebuildTranslateTable();

// Handed to the game frame: keyboard code -> phone key code (or null = ignore).
// Esc always toggles the emulator menu, like in the original freej2me.
const translateKey = code => code === 'Escape' ? 'Escape' : (translateTable.get(code) || null);

function saveKeymap() {
  localStorage.setItem(KEYMAP_STORAGE, JSON.stringify(keymap));
  rebuildTranslateTable();
  renderLegends();
}

function keyLabel(code) {
  if (!code) return '—';
  const named = {
    ArrowUp:'↑', ArrowDown:'↓', ArrowLeft:'←', ArrowRight:'→', Enter:'Enter', NumpadEnter:'Num Enter', Space:'Space',
    Backspace:'Bksp', Escape:'Esc', ShiftLeft:'L Shift', ShiftRight:'R Shift', ControlLeft:'L Ctrl', ControlRight:'R Ctrl',
    AltLeft:'L Alt', AltRight:'R Alt', NumpadMultiply:'Num *', NumpadDivide:'Num /', NumpadAdd:'Num +', NumpadSubtract:'Num −',
    NumpadDecimal:'Num .', Minus:'-', Equal:'=', BracketLeft:'[', BracketRight:']', Backslash:'\\', Semicolon:';', Quote:"'",
    Comma:',', Period:'.', Slash:'/', Backquote:'`', PageUp:'PgUp', PageDown:'PgDn', Insert:'Ins', Delete:'Del',
  };
  if (named[code]) return named[code];
  if (/^Numpad\d$/.test(code)) return `Num ${code.slice(6)}`;
  return code.replace(/^Key|^Digit/, '');
}

const ARROW_GLYPHS = { ArrowUp:'▲', ArrowDown:'▼', ArrowLeft:'◀', ArrowRight:'▶' };
// Key label as HTML; arrow keys use a symbol font because the pixel font's arrows are tiny.
function keyCapHtml(code) {
  if (ARROW_GLYPHS[code]) return `<span class="glyph" aria-label="${escapeHtml(code.replace('Arrow', '') + ' arrow')}">${ARROW_GLYPHS[code]}</span>`;
  return escapeHtml(keyLabel(code));
}

function renderLegends() {
  const groups = [...new Set(ACTIONS.map(action => action.group))];
  const caps = action => {
    const list = keymap[action.id].filter(Boolean).map(code => `<kbd>${keyCapHtml(code)}</kbd>`);
    if (action.id === 'menu') list.push('<kbd>Esc</kbd>');
    return list.join('<i>or</i>') || '<span class="unset">not set</span>';
  };
  const full = groups.map(group => `<div class="legend-group"><h4>${escapeHtml(group)}</h4>${ACTIONS.filter(action => action.group === group).map(action => `<div class="legend-row"><span>${escapeHtml(action.group === 'Number keys' ? `Key ${action.label}` : action.label)}</span><span class="caps">${caps(action)}</span></div>`).join('')}</div>`).join('');
  const legend = $('#keyLegend');
  if (legend) legend.innerHTML = full;
  // compact version for the player side panel: numbers collapsed into one line
  const compactActions = ACTIONS.filter(action => action.group !== 'Number keys');
  const numberDefaultsKept = ACTIONS.filter(action => /^k\d$/.test(action.id)).every(action => keymap[action.id][0] === action.keys[0]);
  const compact = compactActions.map(action => `<div class="legend-row"><span>${escapeHtml(action.label)}</span><span class="caps">${caps(action)}</span></div>`).join('')
    + `<div class="legend-row"><span>Keys 0–9</span><span class="caps">${numberDefaultsKept ? '<kbd>0</kbd><i>–</i><kbd>9</kbd>' : '<span class="unset">custom</span>'}</span></div>`
    + ['star', 'pound'].map(id => `<div class="legend-row"><span>Key ${ACTION_BY_ID[id].label}</span><span class="caps">${caps(ACTION_BY_ID[id])}</span></div>`).join('');
  const side = $('#playerLegend');
  if (side) side.innerHTML = compact;
}

function renderKeymap() {
  const groups = [...new Set(ACTIONS.map(action => action.group))];
  keymapList.innerHTML = groups.map(group => `<fieldset class="keymap-group"><legend>${escapeHtml(group)}</legend>${ACTIONS.filter(action => action.group === group).map(action => `<div class="keymap-row"><span class="keymap-label">${escapeHtml(action.group === 'Number keys' ? `Phone key ${action.label}` : action.label)}</span>${[0, 1].map(slot => `<button type="button" class="keycap${keymap[action.id][slot] ? '' : ' empty'}" data-action="${action.id}" data-slot="${slot}" aria-label="${escapeHtml(`${action.label}, ${slot ? 'second' : 'first'} key: ${keymap[action.id][slot] ? keyLabel(keymap[action.id][slot]) : 'not set'}. Click to change.`)}">${keymap[action.id][slot] ? keyCapHtml(keymap[action.id][slot]) : '—'}</button>`).join('')}</div>`).join('')}</fieldset>`).join('');
}

let captureCleanup = null;
function stopCapture() {
  if (captureCleanup) captureCleanup();
  captureCleanup = null;
}

function captureKey(actionId, slot, button) {
  stopCapture();
  const note = $('#keymapNote');
  button.textContent = 'Press a key';
  button.classList.add('listening');
  const onKey = event => {
    // Ctrl / Alt / Meta can't be bound: combined with other game keys they
    // trigger browser shortcuts (Ctrl+W closes the tab, Alt+← goes back).
    if (MODIFIER_KEYS.has(event.code) && event.code !== 'ShiftLeft' && event.code !== 'ShiftRight') {
      $('#keymapNote').textContent = 'Ctrl, Alt and ⊞/⌘ can’t be used. Shift is fine.';
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const action = ACTION_BY_ID[actionId];
    if (event.code === 'Escape') {
      note.textContent = '';
    } else if (event.code === 'Backspace' || event.code === 'Delete') {
      keymap[actionId][slot] = null;
      note.textContent = `${action.label}: key cleared.`;
      saveKeymap();
    } else if (!event.code || RESERVED_KEYS.has(event.code)) {
      note.textContent = `${keyLabel(event.code) || 'That key'} is used by the browser, pick another one.`;
    } else {
      const movedFrom = assignKey(keymap, actionId, slot, event.code);
      note.textContent = movedFrom && movedFrom.id !== actionId
        ? `${keyLabel(event.code)} now does “${action.label}” (it was on “${movedFrom.label}”).`
        : `${action.label} → ${keyLabel(event.code)}`;
      saveKeymap();
    }
    stopCapture();
    renderKeymap();
    keymapList.querySelector(`.keycap[data-action="${actionId}"][data-slot="${slot}"]`)?.focus();
  };
  const onBlur = () => { stopCapture(); renderKeymap(); };
  window.addEventListener('keydown', onKey, true);
  button.addEventListener('blur', onBlur);
  captureCleanup = () => {
    window.removeEventListener('keydown', onKey, true);
    button.removeEventListener('blur', onBlur);
  };
}

keymapList.addEventListener('click', event => {
  const button = event.target.closest('.keycap');
  if (button) captureKey(button.dataset.action, Number(button.dataset.slot), button);
});

function openKeySettings() {
  if (dialog.open) return;
  releaseForwardedKeys();
  $('#keymapNote').textContent = '';
  renderKeymap();
  dialog.showModal();
}
dialog.addEventListener('close', () => {
  stopCapture();
  focusGame();
});
// Esc while capturing a key must cancel the capture, not close the dialog.
dialog.addEventListener('cancel', event => { if (captureCleanup) event.preventDefault(); });

async function loadGameConfig() {
  const response = await fetch('Jars/config.txt', { cache:'no-store' });
  if (!response.ok) throw new Error(`Game config could not be loaded (${response.status}).`);
  const source = await response.text();
  const listStart = source.indexOf('[');
  const header = listStart >= 0 ? source.slice(0, listStart) : '';
  const configSource = source.trimStart().startsWith('{') ? source : source.slice(listStart);
  // The config is written loosely (single quotes, trailing commas, sometimes
  // `key=value` or unquoted keys), so normalise it to JSON first.
  const toJson = text => text
    .replace(/'([^']+)'\s*[:=]/g, '"$1":')
    .replace(/([{,]\s*)([A-Za-z_]\w*)\s*[:=]/g, '$1"$2":')
    .replace(/:\s*'([^']*)'/g, (_, value) => `:${JSON.stringify(value)}`)
    .replace(/,\s*([}\]])/g, '$1');
  let config;
  try {
    config = JSON.parse(toJson(configSource));
  } catch (error) {
    // One broken entry must not hide the whole library: parse entries one by one
    // and skip (and report) only the ones that still can't be read.
    console.warn('Jars/config.txt is not valid; reading it entry by entry.', error);
    config = [];
    for (const entry of configSource.match(/\{[^{}]*\}/g) || []) {
      try { config.push(JSON.parse(toJson(entry))); }
      catch { console.warn(`Skipping unreadable entry in Jars/config.txt: ${entry.trim()}`); }
    }
  }
  const rows = Array.isArray(config) ? config : (config.games || config.items || config.list || []);
  if (!Array.isArray(rows)) throw new Error('Game config must contain a list.');

  function dimensions(value) {
    if (Array.isArray(value) && value.length >= 2) return { width:Number(value[0]), height:Number(value[1]) };
    if (typeof value === 'string') {
      const match = value.match(/^(\d+)\s*[x×,]\s*(\d+)$/i);
      if (match) return { width:Number(match[1]), height:Number(match[2]) };
    }
    if (value && typeof value === 'object') return {
      width:Number(value.w ?? value.width),
      height:Number(value.h ?? value.height),
    };
    return {};
  }

  const headerSize = {
    width:Number(header.match(/^\s*w\s*=\s*(\d+)/mi)?.[1]),
    height:Number(header.match(/^\s*h\s*=\s*(\d+)/mi)?.[1]),
  };
  const embeddedDefault = !Array.isArray(config) && (config.defaultResolution ?? config.default_resolution ?? config.defaults?.resolution ?? config.defaults ?? config.default ?? config.resolution);
  const defaultSource = embeddedDefault ?? (!Array.isArray(config) && (config.w != null || config.h != null) ? config : headerSize);
  const defaultSize = dimensions(defaultSource);
  const defaultWidth = Number.isInteger(defaultSize.width) && defaultSize.width > 0 && defaultSize.width <= 2048 ? defaultSize.width : 240;
  const defaultHeight = Number.isInteger(defaultSize.height) && defaultSize.height > 0 && defaultSize.height <= 2048 ? defaultSize.height : 320;

  const titles = {
    crazypengu_h2r9cd7z:'Crazy Penguin Catapult',
    diamondrus_lybcoaz8:'Diamond Rush',
    prince_of_persia_sa_240x320_186822:'Prince of Persia: The Sands of Time',
    'bounce tales 2010':'Bounce Tales',
    carsradiat_slispo3q:'Cars RS 500',
    danger_dash_244767:'Danger Dash',
    enthiranth_1xy7ordb:'Enthiran',
    icc_cricket_world_cu_245172:'ICC Cricket World Cup 2011',
    ice_age_village_260978:'Ice Age Village',
    iplt20cric_l53t8my3:'IPL T20 Cricket',
    modern_combat_4_zer_241443:'Modern Combat 4: Zero Hour',
    ninjaassas_d5lteu6d:"Assassin's Creed III",
    snake_iii_244454:'Snake III',
    'the_amazing_spider-m_242247':'The Amazing Spider-Man',
    thor_the_dark_world_244768:'Thor: The Dark World',
  };
  const colors = ['#ED6431','#E18B00','#CDAC08','#43c46b','#4fa3e0','#b46be0'];

  const configured = await Promise.all(rows.map(async (row, index) => {
    if (!row || typeof row.name !== 'string' || !row.name.trim()) return null;
    const base = row.name.trim().replace(/\.jar$/i, '');
    const file = `${base}.jar`;
    const check = await fetch(`Jars/${encodeURIComponent(file)}`, { method:'HEAD' });
    if (!check.ok) {
      console.warn(`Skipping configured game whose JAR is missing: ${file}`);
      return null;
    }
    const key = base.toLowerCase();
    const customWidth = Number(row.w ?? row.width);
    const customHeight = Number(row.h ?? row.height);
    const width = Number.isInteger(customWidth) && customWidth > 0 && customWidth <= 2048 ? customWidth : defaultWidth;
    const height = Number.isInteger(customHeight) && customHeight > 0 && customHeight <= 2048 ? customHeight : defaultHeight;
    const title = titles[key] || base.replace(/[_-]+/g, ' ').replace(/\b\w/g, char => char.toUpperCase());
    return {
      id:key,
      title,
      subtitle:`${width} × ${height} · ${Number(row.l) === 1 ? 'LANDSCAPE' : 'PORTRAIT'}${Number(row.t) === 1 ? ' · TOUCH' : ''}`,
      file,
      icon:`assets/icons/${encodeURIComponent(base)}.png`,
      category:'JAVA · MOBILE CLASSIC',
      color:colors[index % colors.length],
      landscape:Number(row.l) === 1,
      // 't': 1 marks a touch-screen game: on phones it gets the whole screen
      // and no on-screen keypad.
      touch:Number(row.t) === 1,
      width,
      height,
    };
  }));
  games = configured.filter(Boolean);
  const count = String(games.length).padStart(2, '0');
  for (const selector of ['#gameCount', '#gameCountHeader', '#navCount']) {
    const el = document.querySelector(selector);
    if (el) el.textContent = count;
  }
}

/* ---------- Library ---------- */
/* ---------- Favourites (saved in this browser) ---------- */
const FAVOURITES_STORAGE = 'funjar-favourites';
let favourites = new Set();
try {
  const saved = JSON.parse(localStorage.getItem(FAVOURITES_STORAGE) || '[]');
  if (Array.isArray(saved)) favourites = new Set(saved.filter(id => typeof id === 'string'));
} catch { /* start empty */ }

function toggleFavourite(id) {
  if (favourites.has(id)) favourites.delete(id); else favourites.add(id);
  localStorage.setItem(FAVOURITES_STORAGE, JSON.stringify([...favourites]));
  renderAll();
}

/* ---------- Cards ---------- */
// Every game the player can open: the site's library plus their own uploads.
function allGames() {
  return [...games, ...uploadedGames];
}

function cardHtml(game, index) {
  const saved = localStorage.getItem(`funjar-played-${game.id}`);
  const fav = favourites.has(game.id);
  const id = escapeHtml(game.id);
  const icon = game.icon
    ? `<img class="game-icon" src="${escapeHtml(game.icon)}" alt="" loading="lazy" decoding="async" onerror="this.replaceWith(Object.assign(document.createElement('span'),{className:'game-icon fallback',textContent:'☕'}))" />`
    : `<span class="game-icon fallback">☕</span>`;
  const badge = game.uploaded ? 'Your file' : (game.landscape ? 'Landscape' : 'Portrait');
  return `<article class="game-card${game.uploaded ? ' uploaded' : ''}" style="--accent:${escapeHtml(game.color)}">
      <a class="cover" href="#play" data-game="${id}" aria-label="Play ${escapeHtml(game.title)}" tabindex="-1">
        ${icon}
        <span class="cover-badge">${badge}</span>
      </a>
      <button class="fav-btn${fav ? ' on' : ''}" type="button" data-fav="${id}" aria-pressed="${fav}" aria-label="${fav ? 'Remove from' : 'Add to'} favourites: ${escapeHtml(game.title)}" title="${fav ? 'Remove from favourites' : 'Add to favourites'}"><span class="heart" aria-hidden="true"></span></button>
      <div class="card-info">
        <h3>${escapeHtml(game.title)}</h3>
        <p class="subtitle">${escapeHtml(game.subtitle)}</p>
        <div class="card-bottom">
          <a class="px-btn small play-link" href="#play" data-game="${id}"><span class="ico">▶</span> Play</a>
          ${game.uploaded
            ? `<button class="remove-btn" type="button" data-remove="${id}" title="Remove this file from your browser">Remove</button>`
            : `<span class="save-state${saved ? ' played' : ''}"><i></i>${saved ? 'Played here' : 'New'}</span>`}
        </div>
      </div>
    </article>`;
}

function renderGames() {
  const query = $('#search').value.trim().toLowerCase();
  let visible = games.filter(g => g.title.toLowerCase().includes(query) || g.category.toLowerCase().includes(query));
  const last = localStorage.getItem('funjar-last-game');
  if (activeFilter === 'recent') visible = visible.filter(g => g.id === last);
  if (activeFilter === 'saved') visible = visible.filter(g => localStorage.getItem(`funjar-played-${g.id}`));
  gameGrid.innerHTML = visible.length ? visible.map((game, index) => cardHtml(game, games.indexOf(game))).join('')
    : `<div class="empty-state"><span>?</span><h3>No games here yet.</h3><p>Try another search or switch back to all games.</p></div>`;
}

function renderFavourites() {
  const list = allGames().filter(game => favourites.has(game.id));
  const grid = $('#favGrid');
  grid.innerHTML = list.length ? list.map(game => cardHtml(game, games.indexOf(game))).join('')
    : `<div class="empty-state small"><span class="heart big" aria-hidden="true"></span><h3>No favourites yet.</h3><p>Press the heart on any game and it will wait for you here.</p></div>`;
  const count = String(list.length).padStart(2, '0');
  $('#favCount').textContent = count;
  $('#navFavCount').textContent = count;
}

function renderUploads() {
  const grid = $('#uploadGrid');
  grid.innerHTML = uploadedGames.length ? uploadedGames.map(game => cardHtml(game, -1)).join('')
    : `<div class="empty-state small"><span>+</span><h3>No games of your own yet.</h3><p>Add a .jar file from your device. It is kept only in this browser.</p></div>`;
}

function renderAll() {
  renderGames();
  renderFavourites();
  renderUploads();
}

document.addEventListener('click', event => {
  const fav = event.target.closest('[data-fav]');
  if (fav) { event.preventDefault(); toggleFavourite(fav.dataset.fav); return; }
  const remove = event.target.closest('[data-remove]');
  if (remove) { event.preventDefault(); removeUpload(remove.dataset.remove); return; }
  const link = event.target.closest('#gameGrid [data-game], #favGrid [data-game], #uploadGrid [data-game]');
  if (!link) return;
  event.preventDefault();
  openGame(link.dataset.game);
});

/* ---------- Your own games (IndexedDB, never uploaded) ----------
   The file is read in the browser and stored in this browser's IndexedDB
   (database "funjar", store "uploads"). The game frame reads it from there.
   Nothing is sent to the server. */
const UPLOAD_LIMIT_BYTES = 20 * 1024 * 1024;
let uploadedGames = [];

function openUploadDb() {
  return new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) { reject(new Error('This browser cannot store files.')); return; }
    const request = indexedDB.open('funjar', 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains('uploads')) request.result.createObjectStore('uploads', { keyPath:'id' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Browser storage is not available.'));
  });
}

async function uploadStore(mode, action) {
  const db = await openUploadDb();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('uploads', mode);
      const result = action(tx.objectStore('uploads'));
      tx.oncomplete = () => resolve(result && 'result' in result ? result.result : undefined);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error('Saving was cancelled. The browser may be out of space.'));
    });
  } finally {
    db.close();
  }
}

function uploadToGame(record) {
  const size = record.width && record.height ? `${record.width} × ${record.height}` : 'Screen size set on first play';
  return {
    id:record.id,
    title:record.title || record.fileName,
    subtitle:`${size} · ${(record.size / 1024).toFixed(0)} KB`,
    icon:record.icon || '',
    category:'YOUR FILE',
    color:'#5a5f86',
    landscape:false,
    width:record.width || 0,
    height:record.height || 0,
    uploaded:true,
  };
}

async function loadUploads() {
  try {
    const records = await uploadStore('readonly', store => store.getAll());
    uploadedGames = (records || []).sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0)).map(uploadToGame);
  } catch (error) {
    console.warn('FunJar: your saved games could not be read.', error);
    uploadedGames = [];
  }
  renderAll();
}

// Minimal ZIP reader: just enough to read the manifest and icon of a JAR.
async function readZipEntries(buffer) {
  const view = new DataView(buffer);
  let eocd = -1;
  for (let i = buffer.byteLength - 22; i >= Math.max(0, buffer.byteLength - 65557); i--) {
    if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('not a zip');
  const count = view.getUint16(eocd + 10, true);
  let offset = view.getUint32(eocd + 16, true);
  const entries = new Map();
  for (let n = 0; n < count && offset + 46 <= buffer.byteLength; n++) {
    if (view.getUint32(offset, true) !== 0x02014b50) break;
    const method = view.getUint16(offset + 10, true);
    const compressed = view.getUint32(offset + 20, true);
    const nameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true);
    const commentLength = view.getUint16(offset + 32, true);
    const local = view.getUint32(offset + 42, true);
    const name = new TextDecoder().decode(new Uint8Array(buffer, offset + 46, nameLength));
    entries.set(name.replace(/^\/+/, ''), { method, compressed, local });
    offset += 46 + nameLength + extraLength + commentLength;
  }
  async function read(name) {
    const entry = entries.get(name.replace(/^\/+/, ''));
    if (!entry) return null;
    const start = entry.local + 30 + view.getUint16(entry.local + 26, true) + view.getUint16(entry.local + 28, true);
    const raw = new Uint8Array(buffer, start, entry.compressed);
    if (entry.method === 0) return raw;
    if (entry.method !== 8 || typeof DecompressionStream === 'undefined') return null;
    const stream = new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }
  return { entries, read };
}

async function readJarInfo(buffer, fileName) {
  const info = { title:fileName.replace(/\.jar$/i, '').replace(/[_-]+/g, ' ').trim(), icon:'', width:0, height:0 };
  try {
    const zip = await readZipEntries(buffer);
    const manifestBytes = await zip.read('META-INF/MANIFEST.MF');
    if (!manifestBytes) return info;
    const manifest = new TextDecoder('latin1').decode(manifestBytes).replace(/\r?\n /g, '');
    const props = {};
    for (const line of manifest.split(/\r?\n/)) {
      const at = line.indexOf(':');
      if (at > 0) props[line.slice(0, at).trim()] = line.slice(at + 1).trim();
    }
    const midlet = (props['MIDlet-1'] || '').split(',').map(part => part.trim());
    info.title = props['MIDlet-Name'] || midlet[0] || info.title;
    const iconPath = midlet[1] || props['MIDlet-Icon'];
    if (iconPath) {
      const iconBytes = await zip.read(iconPath);
      if (iconBytes && iconBytes.length < 200 * 1024 && iconBytes[0] === 0x89 && iconBytes[1] === 0x50) {
        info.icon = await new Promise(resolve => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.onerror = () => resolve('');
          reader.readAsDataURL(new Blob([iconBytes], { type:'image/png' }));
        });
      }
    }
    // a "240x320" style size in the file name is a strong hint
    const sizeHint = fileName.match(/(\d{3})\s*[x×]\s*(\d{3})/i);
    if (sizeHint) { info.width = Number(sizeHint[1]); info.height = Number(sizeHint[2]); }
  } catch (error) {
    console.warn('FunJar: could not read details from', fileName, error);
  }
  return info;
}

async function addUploadedFiles(fileList) {
  const note = $('#uploadNote');
  const files = [...fileList];
  if (!files.length) return;
  let added = 0;
  const problems = [];
  for (const file of files) {
    if (!/\.jar$/i.test(file.name)) { problems.push(`${file.name}: only .jar files can be played`); continue; }
    if (file.size > UPLOAD_LIMIT_BYTES) { problems.push(`${file.name}: larger than 20 MB`); continue; }
    note.textContent = `Reading ${file.name}…`;
    try {
      const buffer = await file.arrayBuffer();
      const head = new Uint8Array(buffer, 0, Math.min(4, buffer.byteLength));
      if (head[0] !== 0x50 || head[1] !== 0x4b) { problems.push(`${file.name}: not a valid JAR file`); continue; }
      const info = await readJarInfo(buffer, file.name);
      const id = `up-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      await uploadStore('readwrite', store => store.put({
        id, fileName:file.name, title:info.title, icon:info.icon, size:file.size,
        width:info.width, height:info.height, addedAt:Date.now(), data:new Blob([buffer], { type:'application/java-archive' }),
      }));
      added++;
    } catch (error) {
      console.error(error);
      problems.push(`${file.name}: could not be saved in this browser (${error?.message || 'storage error'})`);
    }
  }
  if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});
  await loadUploads();
  note.textContent = [added ? `${added} game${added === 1 ? '' : 's'} added. Saved only in this browser.` : '', ...problems].filter(Boolean).join(' · ');
}

async function removeUpload(id) {
  const game = uploadedGames.find(g => g.id === id);
  if (!game) return;
  if (!confirm(`Remove “${game.title}” from this browser?`)) return;
  try {
    await uploadStore('readwrite', store => store.delete(id));
    favourites.delete(id);
    localStorage.setItem(FAVOURITES_STORAGE, JSON.stringify([...favourites]));
    $('#uploadNote').textContent = `“${game.title}” removed.`;
  } catch (error) {
    $('#uploadNote').textContent = `Could not remove it: ${error?.message || error}`;
  }
  await loadUploads();
}

async function updateUploadSize(id, width, height) {
  try {
    await uploadStore('readwrite', store => {
      const request = store.get(id);
      request.onsuccess = () => {
        const record = request.result;
        if (record && (record.width !== width || record.height !== height)) {
          record.width = width;
          record.height = height;
          store.put(record);
        }
      };
      return null;
    });
    const game = uploadedGames.find(g => g.id === id);
    if (game) {
      game.width = width;
      game.height = height;
      game.subtitle = game.subtitle.replace(/^[^·]*·/, `${width} × ${height} ·`);
    }
  } catch { /* size hint only */ }
}

const uploadInput = $('#uploadInput');
uploadInput.addEventListener('change', () => { addUploadedFiles(uploadInput.files).finally(() => { uploadInput.value = ''; }); });
const dropZone = $('#uploadDrop');
['dragenter', 'dragover'].forEach(type => dropZone.addEventListener(type, event => { event.preventDefault(); dropZone.classList.add('dragging'); }));
['dragleave', 'drop'].forEach(type => dropZone.addEventListener(type, event => { event.preventDefault(); dropZone.classList.remove('dragging'); }));
dropZone.addEventListener('drop', event => { if (event.dataTransfer?.files?.length) addUploadedFiles(event.dataTransfer.files); });

/* ---------- Player ---------- */
function setProgress(percent) {
  const value = Math.max(0, Math.min(100, Math.round(percent)));
  $('#loadingFill').style.width = `${value}%`;
  $('#loadingPercent').textContent = `${value}%`;
  $('#loadingBar').setAttribute('aria-valuenow', String(value));
}

function stretchOn() {
  try { return localStorage.getItem('funjar-stretch') === '1'; } catch { return false; }
}
function updateStretchButton() {
  $('#stretchButton').setAttribute('aria-pressed', stretchOn() ? 'true' : 'false');
}

function setStatus(message, showRetry = false) {
  if (message) $('#playerStatus').textContent = message;
  $('#retryGame').hidden = !showRetry;
  playerLoading.classList.toggle('failed', showRetry);
}

function frameWindow() {
  try { return gameFrame.contentWindow; } catch { return null; }
}

function focusGame() {
  if (player.hidden) return;
  try {
    const display = gameFrame.contentWindow?.document.getElementById('display');
    gameFrame.focus();
    display?.focus();
  } catch { /* frame not ready yet */ }
}

function openGame(id) {
  const game = allGames().find(g => g.id === id);
  if (!game) return;
  const wasOpen = !player.hidden;
  currentGame = game;
  localStorage.setItem('funjar-last-game', id);
  $('#playingTitle').textContent = currentGame.title;
  playerLoading.classList.remove('done');
  setProgress(0);
  setStatus('Waking up the good old days…');
  player.hidden = false;
  player.classList.toggle('phone-mode', isTouchDevice);
  document.body.classList.add('playing');
  // a history entry so the phone's back button returns to the library
  if (!wasOpen && history.state?.funjarGame !== id) history.pushState({ funjarGame:id }, '', '#play');

  // FreeJ2ME's JAR mode installs the MIDlet and applies this game's display config.
  // Uploaded games are read by the frame straight from this browser's storage.
  const launchParams = currentGame.uploaded
    ? new URLSearchParams({ upload:currentGame.id, landscape:'0' })
    : new URLSearchParams({ jarPath:`../../Jars/${currentGame.file}`, landscape:currentGame.landscape ? '1' : '0' });
  if (currentGame.width && currentGame.height) {
    launchParams.set('width', String(currentGame.width));
    launchParams.set('height', String(currentGame.height));
  }
  if (currentGame.touch) launchParams.set('touch', '1');
  // ?perf=1 on the FunJar page shows the player's performance overlay;
  // ?syncgfx=0 turns the faster drawing off again (for comparison).
  const pageParams = new URLSearchParams(location.search);
  if (pageParams.get('perf') === '1') launchParams.set('perf', '1');
  if (pageParams.get('syncgfx') === '0') launchParams.set('syncgfx', '0');
  if (isTouchDevice) {
    launchParams.set('mobile', '1');
    enterPhoneMode();
  }
  gameFrame.src = `emulator/web/run.html?${launchParams}`;
}

gameFrame.addEventListener('load', () => {
  if (player.hidden || !currentGame) return;
  try {
    const win = gameFrame.contentWindow;
    const playerPage = /run\.html$/.test(win.location.pathname);
    if (!playerPage || !win.document.querySelector('#display')) {
      setStatus('The game player could not be found. Check that the emulator files are in place, then retry.', true);
      return;
    }
    // The frame reads keys itself through our keymap; nothing is sent twice.
    win.funjarTranslate = translateKey;
    focusGame();
  } catch {
    setStatus('The game player could not be opened. Check the local server, then retry.', true);
  }
});

function closeGame() {
  if (player.hidden) return;
  releaseForwardedKeys();
  player.hidden = true;
  rotatePrompt.hidden = true;
  document.body.classList.remove('playing');
  gameFrame.src = 'about:blank';
  currentGame = null;
  portraitAllowed = false;
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  try { screen.orientation?.unlock?.(); } catch {}
  renderAll();
}

function requestClose() {
  if (history.state?.funjarGame) history.back(); // popstate closes the player
  else closeGame();
}
window.addEventListener('popstate', () => {
  if (!player.hidden && !history.state?.funjarGame) closeGame();
});

window.addEventListener('message', event => {
  if (event.source !== gameFrame.contentWindow || event.origin !== location.origin || !event.data) return;
  if (event.data.type === 'funjar-game-ready') {
    if (currentGame) {
      localStorage.setItem(`funjar-played-${currentGame.id}`, 'played');
    }
    setProgress(100);
    playerLoading.classList.add('done');
    focusGame();
  } else if (event.data.type === 'funjar-game-error') {
    setStatus(event.data.message || 'The game could not be loaded.', true);
  } else if (event.data.type === 'funjar-progress') {
    if (Number.isFinite(event.data.percent)) setProgress(event.data.percent);
    setStatus(event.data.message);
  } else if (event.data.type === 'funjar-need-tap') {
    // the frame shows its own "Tap to play" button: phones only switch sound on
    // after a tap inside the game frame
    setProgress(100);
    playerLoading.classList.add('done');
  } else if (event.data.type === 'funjar-upload-info') {
    if (currentGame?.uploaded && event.data.id === currentGame.id && event.data.width > 0 && event.data.height > 0) {
      updateUploadSize(event.data.id, Number(event.data.width), Number(event.data.height));
    }
  } else if (event.data.type === 'funjar-exit') {
    requestClose();
  }
});

/* ---------- Keys pressed while focus is on this page (not the game frame) ---------- */
const forwardedKeys = new Set();

function forwardKey(phoneCode, isDown) {
  const win = frameWindow();
  try { win?.funjarKey?.(phoneCode, isDown); } catch { /* runtime still starting */ }
}

function releaseForwardedKeys() {
  for (const phoneCode of forwardedKeys) forwardKey(phoneCode, false);
  forwardedKeys.clear();
  try { frameWindow()?.funjarReleaseAll?.(); } catch {}
}

function isTypingTarget(target) {
  return target instanceof Element && !!target.closest('input, textarea, select, [contenteditable="true"]');
}

window.addEventListener('keydown', event => {
  if (player.hidden || dialog.open || isTypingTarget(event.target)) return;
  const phoneCode = translateKey(event.code);
  if (!phoneCode) return;
  event.preventDefault();
  if (event.repeat) return;
  forwardedKeys.add(phoneCode);
  forwardKey(phoneCode, true);
});
window.addEventListener('keyup', event => {
  if (player.hidden) return;
  const phoneCode = translateKey(event.code);
  if (!phoneCode || !forwardedKeys.has(phoneCode)) return;
  event.preventDefault();
  forwardedKeys.delete(phoneCode);
  forwardKey(phoneCode, false);
});
window.addEventListener('blur', () => { if (forwardedKeys.size) { for (const code of forwardedKeys) forwardKey(code, false); forwardedKeys.clear(); } });
document.addEventListener('visibilitychange', () => { if (document.hidden) releaseForwardedKeys(); });

/* ---------- Phone mode: landscape + rotate prompt ---------- */
async function lockLandscape() {
  try {
    if (!document.fullscreenElement && player.requestFullscreen) await player.requestFullscreen({ navigationUI:'hide' });
  } catch { /* fullscreen not allowed (e.g. iPhone Safari) */ }
  try {
    if (screen.orientation?.lock) await screen.orientation.lock('landscape');
  } catch { /* orientation lock unsupported */ }
  updateRotatePrompt();
}

// Keypad games always want landscape (keys on both sides of the screen).
// A touch game only does when its screen is wider than it is tall.
function wantsLandscape(game) {
  if (!game?.touch) return true;
  const shownWidth = game.landscape ? game.height : game.width;
  const shownHeight = game.landscape ? game.width : game.height;
  return !(shownWidth > 0 && shownHeight > 0) || shownWidth > shownHeight;
}

function updateRotatePrompt() {
  const show = isTouchDevice && !player.hidden && portraitQuery.matches && !portraitAllowed && wantsLandscape(currentGame);
  rotatePrompt.hidden = !show;
  const canLock = !!(player.requestFullscreen && screen.orientation?.lock);
  $('#rotateLock').hidden = !canLock;
}

function enterPhoneMode() {
  // Called from the Play tap, so the browser still treats this as a user
  // gesture: go fullscreen and turn to landscape where the browser allows it
  // (Android). Elsewhere (iPhone) the prompt asks the player to rotate.
  if (!wantsLandscape(currentGame)) {
    // portrait touch game: just hide the browser bars
    if (!document.fullscreenElement && player.requestFullscreen) player.requestFullscreen({ navigationUI:'hide' }).catch(() => {});
  } else if (portraitQuery.matches && player.requestFullscreen && screen.orientation?.lock) lockLandscape();
  updateRotatePrompt();
}

portraitQuery.addEventListener?.('change', () => {
  updateRotatePrompt();
  try { gameFrame.contentWindow.postMessage({ type:'funjar-fullscreen' }, location.origin); } catch {}
});
$('#rotateLock').addEventListener('click', lockLandscape);
$('#rotateSkip').addEventListener('click', () => { portraitAllowed = true; updateRotatePrompt(); focusGame(); });

/* ---------- Faster game start: warm the browser cache while browsing ---------- */
// Fetches the player's own files once the home page is idle, so the first
// game opens without waiting for them. Skipped on data-saver / 2G connections.
function warmPlayerCache() {
  const connection = navigator.connection;
  if (connection?.saveData || /(^|-)2g$/.test(connection?.effectiveType || '')) return;
  const files = [
    'emulator/web/run.html',
    'emulator/web/src/main.js',
    'emulator/web/freej2me-funjar-v3.jar',
    'emulator/web/libmidi/libmidi.wasm',
    'https://cjrtnc.leaningtech.com/20260317_2978/loader.js',
  ];
  for (const href of files) {
    const link = document.createElement('link');
    link.rel = 'prefetch';
    link.href = href;
    document.head.appendChild(link);
  }
}
if ('requestIdleCallback' in window) requestIdleCallback(warmPlayerCache, { timeout:5000 });
else setTimeout(warmPlayerCache, 3000);

/* ---------- Toolbar ---------- */
updateStretchButton();
$('#stretchButton').addEventListener('click', () => {
  try { localStorage.setItem('funjar-stretch', stretchOn() ? '0' : '1'); } catch {}
  updateStretchButton();
  try { gameFrame.contentWindow.postMessage({ type:'funjar-fullscreen' }, location.origin); } catch {}
  focusGame();
});
window.addEventListener('storage', event => { if (event.key === 'funjar-stretch') updateStretchButton(); });
$('#backHome').addEventListener('click', requestClose);
$('#retryGame').addEventListener('click', () => { if (currentGame) openGame(currentGame.id); });
$('#emulatorMenu').addEventListener('click', () => {
  forwardKey('Escape', true);
  setTimeout(() => forwardKey('Escape', false), 60);
  focusGame();
});
$('#fullscreenButton').addEventListener('click', async () => {
  try {
    if (!document.fullscreenElement) {
      await player.requestFullscreen();
      if (currentGame?.landscape && screen.orientation?.lock) await screen.orientation.lock('landscape').catch(() => {});
    } else await document.exitFullscreen();
  } catch {}
  focusGame();
});
$('#fullscreenExit').addEventListener('click', () => { if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); });
$('#fullscreenKeys').addEventListener('click', openKeySettings);
document.addEventListener('fullscreenchange', () => {
  if (!document.fullscreenElement) { try { screen.orientation?.unlock?.(); } catch {} }
  player.classList.toggle('is-fullscreen', document.fullscreenElement === player);
  try { gameFrame.contentWindow.postMessage({ type:'funjar-fullscreen' }, location.origin); } catch {}
  focusGame();
});
for (const id of ['#settingsOpen', '#keySettings', '#controlsEdit', '#sideEdit']) $(id).addEventListener('click', openKeySettings);
$('#resetKeys').addEventListener('click', () => {
  stopCapture();
  keymap = defaultKeymap();
  localStorage.removeItem('funjar-keymap');
  saveKeymap();
  renderKeymap();
  $('#keymapNote').textContent = 'Default keys restored.';
});
$('#search').addEventListener('input', renderGames);
document.querySelectorAll('.filter-tab').forEach(button => button.addEventListener('click', () => {
  document.querySelectorAll('.filter-tab').forEach(tab => { tab.classList.remove('selected'); tab.setAttribute('aria-selected', 'false'); });
  button.classList.add('selected');
  button.setAttribute('aria-selected', 'true');
  activeFilter = button.dataset.filter;
  renderGames();
}));
document.addEventListener('keydown', event => {
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k' && player.hidden) { event.preventDefault(); $('#search').focus(); }
});
// keep the keymap in sync if it is changed in another tab
window.addEventListener('storage', event => {
  if (event.key === KEYMAP_STORAGE) { keymap = loadKeymap(); rebuildTranslateTable(); renderLegends(); }
  if (event.key === FAVOURITES_STORAGE) {
    try { favourites = new Set(JSON.parse(event.newValue || '[]')); } catch { favourites = new Set(); }
    renderAll();
  }
});

renderLegends();
loadUploads();
loadGameConfig().then(renderAll).catch(error => {
  console.error(error);
  games = [];
  renderAll();
  gameGrid.innerHTML = `<div class="empty-state"><span>!</span><h3>Game list unavailable</h3><p>${escapeHtml(error.message)}</p></div>`;
});

// The service worker warms the app shell and local emulator assets for the next visit.
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
  window.addEventListener('load', () => navigator.serviceWorker.register('./service-worker.js').catch(error => {
    console.warn('FunJar offline cache is unavailable:', error);
  }));
}
