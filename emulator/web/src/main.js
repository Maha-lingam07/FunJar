import { LibMedia } from "../libmedia/libmedia.js";
import { LibMidi, createUnlockingAudioContext } from "../libmidi/libmidi.js";
import { codeMap, KeyRepeatManager } from "./key.js";
import { EventQueue } from "./eventqueue.js";
import { initKbdListeners, setKbdHandler, releaseAllKeys } from "./screenKbd.js";

// we need to import natives here, don't use System.loadLibrary
// since CheerpJ fails to load them in firefox and we can't set breakpoints
import canvasFontNatives from "../libjs/libcanvasfont.js";
import canvasGraphicsNatives from "../libjs/libcanvasgraphics.js";
import gles2Natives from "../libjs/libgles2.js";
import jsReferenceNatives from "../libjs/libjsreference.js";
import mediaBridgeNatives from "../libjs/libmediabridge.js";
import midiBridgeNatives from "../libjs/libmidibridge.js";

const evtQueue = new EventQueue();
const sp = new URLSearchParams(location.search);

const cheerpjWebRoot = '/app'+location.pathname.replace(/\/[^/]*$/,'');

let isMobile = sp.get('mobile') === '1' || sp.get('mobile') === 'true';
// 't': 1 in Jars/config.txt: a touch-screen game, so no on-screen keypad
const isTouchGame = sp.get('touch') === '1';
const inFrame = window.parent !== window;

let display = null;
let screenCtx = null;

let scaleSet = false;

const keyRepeatManager = new KeyRepeatManager();

window.evtQueue = evtQueue;

// FunJar: "Stretch" fills the whole space and ignores the game's shape; the
// default keeps the shape and makes the game as big as it fits. Shared with the
// FunJar page through localStorage (its Stretch button).
const STRETCH_KEY = 'funjar-stretch';
function isStretch() {
    try { return localStorage.getItem(STRETCH_KEY) === '1'; } catch { return false; }
}
function setStretch(on) {
    try { localStorage.setItem(STRETCH_KEY, on ? '1' : '0'); } catch {}
    updateFitButton();
    autoscale();
}
function updateFitButton() {
    const button = document.getElementById('fj-fit');
    if (!button) return;
    const on = isStretch();
    button.setAttribute('aria-pressed', on ? 'true' : 'false');
    button.title = on ? 'Stretched to fill: tap to keep the game\'s shape' : 'Tap to stretch the game to fill the screen';
}
window.funjarToggleStretch = () => { setStretch(!isStretch()); return isStretch(); };

function autoscale() {
    if (!scaleSet) return;

    // FunJar: size the canvas from the real box it lives in, so the same code
    // works for desktop, fullscreen and both phone layouts.
    const area = document.getElementById('screen-area');
    const style = getComputedStyle(area);
    const availWidth = area.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    const availHeight = area.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
    const canvasWidth = screenCtx.canvas.width;
    const canvasHeight = screenCtx.canvas.height;
    if (availWidth <= 0 || availHeight <= 0 || !canvasWidth || !canvasHeight) return;

    // Phone, landscape, keypad game: the keys sit over the left and right of
    // the screen. Use the gap between them when the game is nearly as big
    // there; otherwise use the whole screen and let the keys go see-through.
    let boxWidth = availWidth;
    let keysOver = false;
    const left = document.getElementById('left-keys');
    const right = document.getElementById('right-keys');
    const sideKeys = isMobile && !isTouchGame && left && right && left.offsetParent !== null
        && matchMedia('(orientation: landscape)').matches;
    let centreWidth = availWidth;
    if (sideKeys) {
        const areaRect = area.getBoundingClientRect();
        const leftEdge = left.getBoundingClientRect().right - areaRect.left;
        const rightEdge = right.getBoundingClientRect().left - areaRect.left;
        centreWidth = Math.max(0, Math.min(rightEdge, availWidth - leftEdge) - Math.max(leftEdge, availWidth - rightEdge));
        const fullScale = Math.min(availWidth / canvasWidth, availHeight / canvasHeight);
        const centreScale = Math.min(centreWidth / canvasWidth, availHeight / canvasHeight);
        // (Stretch fills the same box: the gap between the keys, or the whole
        // screen when the game already runs under them.)
        if (centreScale >= fullScale * 0.8) boxWidth = centreWidth;
    }

    let width, height;
    if (isStretch()) {
        width = boxWidth;
        height = availHeight;
    } else {
        const scale = Math.min(boxWidth / canvasWidth, availHeight / canvasHeight);
        width = canvasWidth * scale;
        height = canvasHeight * scale;
    }
    if (sideKeys) keysOver = width > centreWidth + 2;
    document.body.classList.toggle('keys-over', keysOver);

    display.style.zoom = '';
    display.style.width = `${Math.max(1, Math.floor(width))}px`;
    display.style.height = `${Math.max(1, Math.floor(height))}px`;
}

function pointerPosition(clientX, clientY) {
    const rect = display.getBoundingClientRect();
    return {
        x: Math.max(0, Math.min(screenCtx.canvas.width - 1, ((clientX - rect.left) * screenCtx.canvas.width / rect.width) | 0)),
        y: Math.max(0, Math.min(screenCtx.canvas.height - 1, ((clientY - rect.top) * screenCtx.canvas.height / rect.height) | 0)),
    };
}

function setListeners() {
    let mouseDown = false;
    let noMouse = false;

    // Phone key codes (as used by codeMap) get a typed character so that
    // multi-tap text entry keeps working.
    const keySymbol = code => {
        if (code.startsWith('Digit')) return code.charCodeAt(5);
        if (code === 'NumpadMultiply') return 42; // *
        if (code === 'NumpadDivide') return 35;   // #
        return 0;
    };

    const postPhoneKey = (isDown, code) => {
        if (!code) return;
        if (code === 'Maximize') {
            keyRepeatManager.post(isDown, code, {});
            return;
        }
        if (!codeMap[code]) return;
        resumeAudio();
        keyRepeatManager.post(isDown, code, {symbol: keySymbol(code), ctrlKey: false, shiftKey: false});
    };

    setKbdHandler(postPhoneKey);

    // Used by the FunJar page (parent frame) for keys pressed while focus is
    // outside the game frame. `code` is already a phone key code.
    window.funjarKey = (code, isDown) => postPhoneKey(isDown, code);
    window.funjarReleaseAll = releaseEverything;
    window.funjarResumeAudio = resumeAudio;

    function handleKeyEvent(e) {
        const isDown = e.type === 'keydown';
        const translate = window.funjarTranslate;

        if (typeof translate === 'function') {
            // FunJar keymap: only keys the player mapped reach the game, so a
            // stray letter can't press a soft key behind their back.
            const phoneCode = translate(e.code);
            if (!phoneCode) return; // let the browser handle it (F5, F12, ...)
            e.preventDefault();
            if (isDown && e.repeat) return; // we do our own key repeat
            postPhoneKey(isDown, phoneCode);
            return;
        }

        // standalone run.html: original freej2me-web behaviour
        if (codeMap[e.code]) {
            resumeAudio();
            keyRepeatManager.post(isDown, e.code, {
                symbol: e.key.length == 1 ? e.key.charCodeAt(0) : 0,
                ctrlKey: e.ctrlKey,
                shiftKey: e.shiftKey
            })
            e.preventDefault();
        }
    }

    display.addEventListener('keydown', handleKeyEvent);
    display.addEventListener('keyup', handleKeyEvent);

    keyRepeatManager.register((kind, key, args) => {
        if (kind === 'click') {
            if (key === 'Maximize') {
                setStretch(!isStretch());
            }
        } else if (codeMap[key]) {
            const keyCode = codeMap[key];
            if (kind === 'repeat') {
                // Coalesce auto-repeat: if the game hasn't consumed the last
                // press of this key yet, don't pile up more of them. Before
                // this, holding a key while the game was busy built a backlog
                // of hundreds of presses and the game seemed frozen.
                evtQueue.queueEvent({
                    kind: 'keydown',
                    args: [keyCode, args.symbol, args.ctrlKey, args.shiftKey]
                }, evt => evt.kind === 'keydown' && evt.args[0] === keyCode);
            } else {
                evtQueue.queueEvent({
                    kind: kind === 'up' ? 'keyup' : 'keydown',
                    args: [keyCode, args.symbol, args.ctrlKey, args.shiftKey]
                });
            }
        }
    });

    display.addEventListener('mousedown', async e => {
        display.focus();
        resumeAudio();
        if (noMouse) return;

        const point = pointerPosition(e.clientX, e.clientY);
        evtQueue.queueEvent({
            kind: 'pointerpressed',
            ...point,
        });

        mouseDown = true;

        e.preventDefault();
    });

    display.addEventListener('mousemove', async e => {
        if (noMouse) return;
        if (!mouseDown) return;

        const point = pointerPosition(e.clientX, e.clientY);
        evtQueue.queueEvent({
            kind: 'pointerdragged',
            ...point,
        });

        e.preventDefault();
    });

    document.addEventListener('mouseup', async e => {
        if (noMouse) return;
        if (!mouseDown) return;

        mouseDown = false;

        const point = pointerPosition(e.clientX, e.clientY);
        evtQueue.queueEvent({
            kind: 'pointerreleased',
            ...point,
        });

        e.preventDefault();
    });


    display.addEventListener('touchstart', async e => {
        display.focus();
        resumeAudio();
        noMouse = true;

        const point = pointerPosition(e.changedTouches[0].clientX, e.changedTouches[0].clientY);
        evtQueue.queueEvent({
            kind: 'pointerpressed',
            ...point,
        });

        e.preventDefault();
    }, {passive: false});

    display.addEventListener('touchmove', async e => {
        noMouse = true;

        const point = pointerPosition(e.changedTouches[0].clientX, e.changedTouches[0].clientY);
        evtQueue.queueEvent({
            kind: 'pointerdragged',
            ...point,
        });

        e.preventDefault();
    }, {passive: false});

    const touchEnd = async e => {
        noMouse = true;

        const point = pointerPosition(e.changedTouches[0].clientX, e.changedTouches[0].clientY);
        evtQueue.queueEvent({
            kind: 'pointerreleased',
            ...point,
        });

        e.preventDefault();
    };
    display.addEventListener('touchend', touchEnd);
    // a cancelled touch (incoming call, gesture) must still release the pointer
    display.addEventListener('touchcancel', touchEnd);

    document.addEventListener('mousedown', e => {
        if (e.target.closest && e.target.closest('button, .keypad-part')) return;
        setTimeout(() => display.focus(), 20);
    });

    display.addEventListener('blur', e => {
        // Only take focus back while this frame still has focus; otherwise we
        // would steal it from the FunJar page (search box, key settings).
        setTimeout(() => {
            if (document.hasFocus() && !document.activeElement?.closest?.('button')) display.focus();
        }, 10);
    });

    // A key whose keyup never arrives (alt-tab, focus moving to the parent
    // page, the phone's notification shade) must not stay pressed.
    window.addEventListener('blur', releaseEverything);
    window.addEventListener('pagehide', releaseEverything);
    document.addEventListener('visibilitychange', () => {
        if (document.hidden) releaseEverything();
    });

    let resizeFrame = 0;
    const scheduleAutoscale = () => {
        cancelAnimationFrame(resizeFrame);
        resizeFrame = requestAnimationFrame(autoscale);
    };
    window.addEventListener('resize', scheduleAutoscale);
    window.addEventListener('orientationchange', () => setTimeout(autoscale, 250));
    if (window.ResizeObserver) {
        new ResizeObserver(scheduleAutoscale).observe(document.getElementById('screen-area'));
    }
    window.addEventListener('storage', event => {
        if (event.key === STRETCH_KEY) { updateFitButton(); autoscale(); }
    });
    window.addEventListener('message', event => {
        if (event.source !== window.parent) return;
        if (event.data?.type === 'funjar-fullscreen') autoscale();
        if (event.data?.type === 'funjar-release-keys') releaseEverything();
    });

    initKbdListeners();
    initPhoneButtons();
}

// FunJar uploads: same database and store as app.js (FunJarUploads)
function readUploadedJar(id) {
    return new Promise((resolve, reject) => {
        const open = indexedDB.open('funjar', 1);
        open.onupgradeneeded = () => {
            if (!open.result.objectStoreNames.contains('uploads')) open.result.createObjectStore('uploads', { keyPath: 'id' });
        };
        open.onerror = () => reject(open.error || new Error('Browser storage is not available.'));
        open.onsuccess = () => {
            const db = open.result;
            try {
                const req = db.transaction('uploads', 'readonly').objectStore('uploads').get(id);
                req.onsuccess = () => { resolve(req.result || null); db.close(); };
                req.onerror = () => { reject(req.error); db.close(); };
            } catch (e) {
                db.close();
                reject(e);
            }
        };
    });
}

function releaseEverything() {
    releaseAllKeys();
    keyRepeatManager.releaseAll();
}

// Browsers keep audio suspended until the user interacts with *this* frame.
// Keys and taps that the FunJar page forwards don't count, so we resume the
// context ourselves on every input. A suspended context never finishes a MIDI
// track, and games waiting for "end of sound" would hang.
function resumeAudio() {
    const ctx = window.libmidi?.context;
    if (ctx && ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
    }
}

function exitGame() {
    releaseEverything();
    if (inFrame) {
        window.parent.postMessage({ type: 'funjar-exit' }, location.origin);
    } else {
        location.href = './';
    }
}

function initPhoneButtons() {
    document.getElementById('fj-back')?.addEventListener('click', exitGame);
    document.getElementById('fj-fit')?.addEventListener('click', () => {
        setStretch(!isStretch());
        display.focus();
    });
    updateFitButton();
    const menu = document.getElementById('fj-menu');
    if (menu) {
        // opens the freej2me options screen (same as Esc in the original emulator)
        menu.addEventListener('click', () => {
            keyRepeatManager.post(true, 'Escape', {symbol: 0, ctrlKey: false, shiftKey: false});
            setTimeout(() => keyRepeatManager.post(false, 'Escape', {}), 60);
            display.focus();
        });
    }
}

function setFaviconFromBuffer(arrayBuffer) {
    const blob = new Blob([arrayBuffer], { type: 'image/png' });

    const reader = new FileReader();
    reader.onload = function() {
        const dataURL = reader.result;

        let link = document.querySelector("link[rel*='icon']");
        if (!link) {
            link = document.createElement('link');
            link.setAttribute('rel', 'icon');
            document.head.appendChild(link);
        }
        link.setAttribute('href', dataURL);
    };
    reader.readAsDataURL(blob);
}

async function ensureAppInstalled(lib, appId) {
    const appFile = await cjFileBlob(appId + "/app.jar");

    if (!appFile) {
        const launcherUtil = await lib.pl.zb3.freej2me.launcher.LauncherUtil;

        await launcherUtil.installFromBundle(cheerpjWebRoot + "/apps/", appId);
    }
}

/* ---------- Loading progress ----------
 * The FunJar page shows one percentage. Each stage owns a slice of it:
 *   0-60  Java environment (CheerpJ)   60-70  emulator
 *   70-82 checking the game file        82-100 starting the game
 * Where the browser gives no real progress, the bar creeps towards the end of
 * the slice so it never looks frozen, and jumps when the stage finishes. */
let progressValue = 0;
let progressCreep = 0;
function progress(percent, message, creepTo = null) {
    clearInterval(progressCreep);
    progressValue = Math.max(progressValue, Math.min(100, percent));
    post(message);
    if (creepTo != null) {
        progressCreep = setInterval(() => {
            // close a tenth of the remaining gap every half second
            const next = progressValue + (creepTo - progressValue) * 0.1;
            if (creepTo - next < 0.3) return;
            progressValue = next;
            post(message);
        }, 500);
    }
    function post(text) {
        const label = text ? `${text} ${Math.floor(progressValue)}%` : `${Math.floor(progressValue)}%`;
        const loading = document.getElementById('loading');
        if (loading && !scaleSet) loading.textContent = label;
        window.parent.postMessage({ type: 'funjar-progress', message: text, percent: Math.floor(progressValue) }, location.origin);
    }
}

/* ---------- Sound start-up ----------
 * Sound used to be set up before Java and was awaited. Phone browsers keep
 * audio switched off until the player touches *this* frame, and the sound
 * engine waits for audio to run, so on phones loading stopped forever at
 * "Loading the Java runtime". Now sound starts alongside Java, and if audio is
 * still off when the game is ready, the player gets a "Tap to play" button
 * (that tap switches audio on). */
let audioReadyResolve;
const audioReady = new Promise(resolve => { audioReadyResolve = resolve; });

function startAudio() {
    try {
        window.libmidi = new LibMidi(createUnlockingAudioContext());
    } catch (e) {
        console.warn('FunJar: no audio', e);
        window.libmidi = null;
        audioReadyResolve(false);
        return;
    }
    window.libmidi.init().then(() => {
        window.libmidi.midiPlayer?.addEventListener('end-of-media', e => {
            window.evtQueue.queueEvent({kind: 'player-eom', player: e.target});
        });
        audioReadyResolve(true);
    }, e => {
        console.warn('FunJar: sound could not start', e);
        audioReadyResolve(false);
    });
}

function audioRunning() {
    return window.libmidi?.context?.state === 'running';
}

function waitFor(promise, ms) {
    return Promise.race([promise, new Promise(resolve => setTimeout(() => resolve(undefined), ms))]);
}

// Shown only when audio is still off once the game is ready to start.
function tapToPlay() {
    return new Promise(resolve => {
        const button = document.createElement('button');
        button.id = 'tap-to-play';
        button.type = 'button';
        button.innerHTML = '<span>&#9654;</span> Tap to play';
        document.body.appendChild(button);
        // let the player see (and tap) this frame's button
        window.parent.postMessage({ type: 'funjar-need-tap' }, location.origin);
        const go = () => {
            button.remove();
            try { window.libmidi?.context?.resume(); } catch {}
            resolve();
        };
        button.addEventListener('click', go, { once: true });
    });
}

// A stand-in for the MIDI player when sound couldn't start, so games that
// play music still run (silently) instead of failing. "Playing" ends at once
// so games that wait for the end of a tune carry on.
const silentMidiPlayer = {
    duration: -1,
    volume: 1,
    async setSequence() {},
    play() { setTimeout(() => window.evtQueue.queueEvent({ kind: 'player-eom', player: silentMidiPlayer }), 30); },
    loop() {},
    stop() {},
    shortEvent() {},
    async getPosition() { return 0; },
    seek() {},
};
window.funjarMidiPlayer = async () => {
    const ok = await waitFor(audioReady, 4000);
    return (ok && window.libmidi?.midiPlayer) || silentMidiPlayer;
};

/* ---------- Faster start: remember what Java needed last time ----------
 * After a game has started, CheerpJ can list the runtime files it used. We keep
 * that list in this browser; next time CheerpJ downloads those files all at
 * once at the start (in parallel) and reports real progress. */
const CHEERPJ_VERSION = (document.querySelector('script[src*="leaningtech.com"]')?.src.match(/\/(\d{8}_\d+)\//) || [])[1] || 'unknown';
const PRELOAD_KEY = 'funjar-cheerpj-preload-' + CHEERPJ_VERSION;

function savedPreload() {
    try {
        const text = localStorage.getItem(PRELOAD_KEY);
        const value = text && JSON.parse(text);
        return value && typeof value === 'object' && Object.keys(value).length ? value : null;
    } catch { return null; }
}

function rememberPreload() {
    try {
        if (typeof cjGetRuntimeResources !== 'function') return;
        const text = cjGetRuntimeResources();
        if (text && JSON.parse(text) && text.length < 1500000) localStorage.setItem(PRELOAD_KEY, text);
    } catch (e) { /* only a speed-up */ }
}

/* ---------- Performance overlay (?perf=1) ----------
 * Shows, once a second: game frames per second, browser frames per second,
 * the slowest browser frame, Java->JavaScript calls per game frame, and how
 * many milliseconds per second the page was busy with long tasks. Open a game
 * with ?perf=1 on the FunJar page (or on run.html) to see it. */
const perfEnabled = sp.get('perf') === '1';
const perfStats = { calls: 0, frames: 0 };

function instrumentNatives(natives) {
    const wrapped = {};
    for (const [name, fn] of Object.entries(natives)) {
        const isFrame = name.endsWith('CanvasGraphics_drawImage2') || name.endsWith('CanvasGraphics_drawImageTransformed');
        wrapped[name] = function (lib, ctx, ...rest) {
            perfStats.calls++;
            if (isFrame && ctx === screenCtx) perfStats.frames++;
            return fn.call(this, lib, ctx, ...rest);
        };
    }
    return wrapped;
}

function startPerfOverlay() {
    const box = document.createElement('div');
    box.id = 'fj-perf';
    box.style.cssText = 'position:fixed;left:4px;top:4px;z-index:99;padding:4px 6px;border-radius:4px;' +
        'background:rgba(0,0,0,.7);color:#7CFC9A;font:11px/1.35 ui-monospace,monospace;white-space:pre;pointer-events:none';
    box.textContent = 'perf: waiting for the game…';
    document.body.appendChild(box);

    let rafFrames = 0, worstFrame = 0, lastRaf = performance.now(), longTaskMs = 0;
    const tick = now => {
        rafFrames++;
        worstFrame = Math.max(worstFrame, now - lastRaf);
        lastRaf = now;
        requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    try {
        new PerformanceObserver(list => {
            for (const entry of list.getEntries()) longTaskMs += entry.duration;
        }).observe({ type: 'longtask', buffered: false });
    } catch { /* not supported (Safari, Firefox) */ }

    let lastReport = performance.now();
    setInterval(() => {
        const now = performance.now();
        const seconds = (now - lastReport) / 1000;
        lastReport = now;
        const gameFps = perfStats.frames / seconds;
        const callsPerFrame = perfStats.frames ? Math.round(perfStats.calls / perfStats.frames) : perfStats.calls;
        box.textContent =
            `game  ${gameFps.toFixed(1)} fps\n` +
            `page  ${(rafFrames / seconds).toFixed(1)} fps, worst ${Math.round(worstFrame)} ms\n` +
            `calls ${callsPerFrame} per frame\n` +
            `busy  ${Math.round(longTaskMs / seconds)} ms/s in long tasks`;
        perfStats.calls = 0;
        perfStats.frames = 0;
        rafFrames = 0;
        worstFrame = 0;
        longTaskMs = 0;
    }, 1000);
}

async function init() {
    if (perfEnabled) startPerfOverlay();
    if (isMobile) document.body.classList.add('mobile');
    if (isTouchGame) document.body.classList.add('touch-game');

    display = document.getElementById('display');
    screenCtx = display.getContext('2d');

    setListeners();

    if (typeof cheerpjInit !== 'function') {
        throw new Error('The Java engine (CheerpJ) could not be downloaded. Check your internet connection, then retry.');
    }

    progress(2, 'Loading the Java environment…', 56);
    startAudio();
    window.libmedia = new LibMedia();

    const preload = savedPreload();
    const initOptions = {
        enableDebug: false,
        status: 'none',
    };
    if (preload) {
        initOptions.preloadResources = preload;
        initOptions.preloadProgress = (done, total) => {
            if (total > 0) progress(2 + 54 * done / total, 'Loading the Java environment…', 58);
        };
    }

    // If this takes very long, say so (the bar keeps moving either way).
    const slowTimer = setTimeout(() => {
        progress(progressValue, 'Still loading the Java environment (slow connection?)…', 58);
    }, 30000);

    const natives = {
            ...canvasFontNatives,
            ...canvasGraphicsNatives,
            ...gles2Natives,
            ...jsReferenceNatives,
            ...mediaBridgeNatives,
            ...midiBridgeNatives,
            // FunJar: wait for sound (briefly), else hand out a silent player
            async Java_pl_zb3_freej2me_bridge_media_MidiBridge_getMidiPlayer(lib) {
                return await window.funjarMidiPlayer();
            },
            async Java_pl_zb3_freej2me_bridge_shell_Shell_setTitle(lib, title) {
                document.title = title;
            },
            async Java_pl_zb3_freej2me_bridge_shell_Shell_setIcon(lib, iconBytes) {
                if (iconBytes) {
                    setFaviconFromBuffer(iconBytes.buffer);
                }
            },
            async Java_pl_zb3_freej2me_bridge_shell_Shell_getScreenCtx(lib) {
                return screenCtx;
            },
            async Java_pl_zb3_freej2me_bridge_shell_Shell_setCanvasSize(lib, width, height) {
                if (!scaleSet) {
                    clearInterval(progressCreep);
                    progressValue = 100;
                    document.getElementById('loading').hidden = true;
                    display.style.display = '';
                    scaleSet = true;
                    display.focus();
                    // the game is up: note which Java files it needed (see rememberPreload)
                    setTimeout(rememberPreload, 15000);
                }
                screenCtx.canvas.width = width;
                screenCtx.canvas.height = height;
                autoscale();
                window.parent.postMessage({type: 'funjar-game-ready', width, height}, location.origin);
            },
            async Java_pl_zb3_freej2me_bridge_shell_Shell_waitForAndDispatchEvents(lib, listener) {
                const KeyEvent = await lib.pl.zb3.freej2me.bridge.shell.KeyEvent;
                const PointerEvent = await lib.pl.zb3.freej2me.bridge.shell.PointerEvent;

                const evt = await evtQueue.waitForEvent();
                if (evt.kind == 'keydown') {
                    await listener.keyPressed(await new KeyEvent(...evt.args));
                } else if (evt.kind == 'keyup') {
                    await listener.keyReleased(await new KeyEvent(...evt.args));
                } else if (evt.kind == 'pointerpressed') {
                    await listener.pointerPressed(await new PointerEvent(evt.x, evt.y));
                } else if (evt.kind == 'pointerdragged') {
                    await listener.pointerDragged(await new PointerEvent(evt.x, evt.y));
                } else if (evt.kind == 'pointerreleased') {
                    await listener.pointerReleased(await new PointerEvent(evt.x, evt.y));
                } else if (evt.kind == 'player-eom') {
                    await listener.playerEOM(evt.player);
                } else if (evt.kind == 'player-video-frame') {
                    await listener.playerVideoFrame(evt.player);
                }
            },
            async Java_pl_zb3_freej2me_bridge_shell_Shell_restart(lib) {
                location.reload();
            },
            async Java_pl_zb3_freej2me_bridge_shell_Shell_exit(lib) {
                exitGame();
            },
            async Java_pl_zb3_freej2me_bridge_shell_Shell_sthop(lib) {
                debugger;
            },
            async Java_pl_zb3_freej2me_bridge_shell_Shell_say(lib, sth) {
                console.log('[say]', sth);
            },
            async Java_pl_zb3_freej2me_bridge_shell_Shell_sayObject(lib, label, obj) {
                debugger;
                console.log('[sayobject]', label, obj);
            }
    };

    await cheerpjInit({
        ...initOptions,
        natives: perfEnabled ? instrumentNatives(natives) : natives,
    });

    clearTimeout(slowTimer);

    progress(60, 'Loading the emulator…', 69);
    const lib = await cheerpjRunLibrary(cheerpjWebRoot+"/freej2me-funjar-v3.jar");

    const FreeJ2ME = await lib.org.recompile.freej2me.FreeJ2ME;

    let args;

    if (sp.get('app')) {
        const app = sp.get('app');
        await ensureAppInstalled(lib, app);

        args = ['app', sp.get('app')];
    } else if (sp.get('jarPath')) {
        progress(70, 'Checking the game file…', 81);
        const jarUrl = new URL(sp.get('jarPath'), location.href);
        if (jarUrl.origin !== location.origin) throw new Error('The game JAR must come from this site.');
        const response = await fetch(jarUrl, { method: 'HEAD' });
        if (!response.ok) throw new Error(`Game file not found (${response.status}): ${jarUrl.pathname}`);

        const landscape = sp.get('landscape') === '1';
        const width = Number(sp.get('width'));
        const height = Number(sp.get('height'));
        const hasResolution = Number.isInteger(width) && width > 0 && Number.isInteger(height) && height > 0;
        if (sp.has('landscape') || hasResolution) {
            const MIDletLoader = await lib.org.recompile.mobile.MIDletLoader;
            const File = await lib.java.io.File;
            const appJarPath = decodeURIComponent(jarUrl.pathname);
            const jarFile = await new File('/app' + appJarPath);
            const loader = await MIDletLoader.getMIDletLoader(jarFile);
            const LauncherUtil = await lib.pl.zb3.freej2me.launcher.LauncherUtil;
            let appId = await loader.getAppId();
            if (!appId) {
                await LauncherUtil.ensureAppId(loader, decodeURIComponent(jarUrl.pathname.split('/').pop()));
                appId = await loader.getAppId();
            }

            const HashMap = await lib.java.util.HashMap;
            const settings = await new HashMap();
            await settings.put('rotate', landscape ? 'on' : 'off');
            if (hasResolution) {
                await settings.put('width', String(width));
                await settings.put('height', String(height));
            }
            await LauncherUtil.saveApp(appId, settings, null, null);
        }
        args = ['jar', '/app' + decodeURIComponent(jarUrl.pathname)];
    } else if (sp.get('upload')) {
        // FunJar: a JAR the player added from their own device. It lives in
        // this browser's IndexedDB (see app.js) and is never sent anywhere.
        progress(70, 'Opening your game file…', 81);
        const uploadId = sp.get('upload');
        const record = await readUploadedJar(uploadId);
        if (!record || !record.data) throw new Error('This game file is no longer saved in this browser. Add it again from "My games".');
        const bytes = new Int8Array(record.data instanceof Blob ? await record.data.arrayBuffer() : record.data);

        const File = await lib.java.io.File;
        const LauncherUtil = await lib.pl.zb3.freej2me.launcher.LauncherUtil;
        const MIDletLoader = await lib.org.recompile.mobile.MIDletLoader;
        const safeName = uploadId.replace(/[^a-zA-Z0-9_-]/g, '_');
        const jarPath = '/files/_tmp/funjar-' + safeName + '.jar';
        const jarFile = await new File(jarPath);
        await LauncherUtil.copyJar(bytes, jarFile);

        const loader = await MIDletLoader.getMIDletLoader(jarFile);
        // same name FreeJ2ME's jar mode uses, so both agree on the app id
        await LauncherUtil.ensureAppId(loader, 'funjar-' + safeName + '.jar');
        const appId = await loader.getAppId();

        // screen size: the player's choice, else freej2me's guess, else 240x320
        let width = Number(sp.get('width'));
        let height = Number(sp.get('height'));
        let phoneType = null;
        try {
            const AnalyserUtil = await lib.pl.zb3.freej2me.launcher.AnalyserUtil;
            const analysis = await AnalyserUtil.analyseFile(jarFile, record.fileName || 'game.jar');
            if (!(width > 0 && height > 0) && analysis.screenWidth > 0 && analysis.screenHeight > 0) {
                width = analysis.screenWidth;
                height = analysis.screenHeight;
            }
            phoneType = analysis.phoneType || null;
        } catch (e) {
            console.warn('FunJar: could not analyse the uploaded game', e);
        }
        if (!(Number.isInteger(width) && width > 0 && Number.isInteger(height) && height > 0)) {
            width = 240;
            height = 320;
        }

        const HashMap = await lib.java.util.HashMap;
        const settings = await new HashMap();
        await settings.put('rotate', sp.get('landscape') === '1' ? 'on' : 'off');
        await settings.put('width', String(width));
        await settings.put('height', String(height));
        if (phoneType) await settings.put('phone', phoneType);
        await LauncherUtil.saveApp(appId, settings, null, null);
        window.parent.postMessage({ type: 'funjar-upload-info', id: uploadId, width, height }, location.origin);

        args = ['jar', jarPath];
    } else {
        args = ['jar', cheerpjWebRoot+"/jar/" + (sp.get('jar') || "game.jar")];
    }

    // Sound: usually already on (desktop). On phones it needs one tap here.
    if (!audioRunning() && window.libmidi) {
        await waitFor(audioReady, 800);
        if (!audioRunning()) {
            progress(82, 'Ready!');
            await tapToPlay();
        }
    }
    progress(82, 'Starting the game…', 98);
    await waitFor(audioReady, 3000);
    FreeJ2ME.main(args).catch(e => {
        if (typeof e?.printStackTrace === 'function') e.printStackTrace();
        else console.error(e);
        const message = e?.message || 'The game crashed while starting.';
        document.getElementById('loading').textContent = message;
        window.parent.postMessage({ type: 'funjar-game-error', message }, location.origin);
    });


}

init().catch(error => {
    console.error('Could not start the game', error);
    clearInterval(progressCreep);
    // a stale "files to preload" list must never block the next start
    try { localStorage.removeItem(PRELOAD_KEY); } catch {}
    const message = error?.message || 'The game could not be loaded.';
    document.getElementById('loading').textContent = message;
    window.parent.postMessage({ type: 'funjar-game-error', message }, location.origin);
});
