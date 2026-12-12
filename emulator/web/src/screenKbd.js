// On-screen phone keypad (FunJar mobile layout).
//
// Uses pointer events so it works for touch, pen and mouse, supports several
// fingers at once, and lets a finger slide from one key to another (rolling
// on the D-pad from UP to RIGHT works like on a real phone).
// The round D-pad is resolved by angle and distance from its centre, so the
// whole disc is touchable, not only the small arrow glyphs.

const activePointers = new Map(); // pointerId -> key element
let handleKey = null;

function dpadKeyAt(dpad, x, y) {
    const rect = dpad.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const dx = x - cx;
    const dy = y - cy;
    const radius = rect.width / 2;
    const dist = Math.hypot(dx, dy);
    if (dist > radius * 1.08) return null; // outside the disc
    const ok = dpad.querySelector('.key[data-key="Enter"]');
    const okRadius = ok ? ok.getBoundingClientRect().width / 2 : radius * 0.36;
    if (dist <= okRadius * 1.05) return ok;
    let code;
    if (Math.abs(dx) > Math.abs(dy)) code = dx > 0 ? 'ArrowRight' : 'ArrowLeft';
    else code = dy > 0 ? 'ArrowDown' : 'ArrowUp';
    return dpad.querySelector(`.key[data-key="${code}"]`);
}

function getKeyAtPoint(x, y) {
    const el = document.elementFromPoint(x, y);
    if (!el) return null;
    const dpad = el.closest('.dpad');
    if (dpad) return dpadKeyAt(dpad, x, y);
    return el.closest('.key');
}

function activateKey(key) {
    if (key && !key.classList.contains('active')) {
        key.classList.add('active');
        if (navigator.vibrate) {
            try { navigator.vibrate(8); } catch {}
        }
        if (handleKey) {
            handleKey(true, key.dataset.key);
        }
    }
}

function deactivateKey(key) {
    if (!key || !key.classList.contains('active')) return;
    // another finger may still hold the same key
    for (const held of activePointers.values()) {
        if (held === key) return;
    }
    key.classList.remove('active');
    if (handleKey) {
        handleKey(false, key.dataset.key);
    }
}

function onPointerDown(e) {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    const key = getKeyAtPoint(e.clientX, e.clientY);
    if (!key) return;
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch {}
    activePointers.set(e.pointerId, key);
    activateKey(key);
}

function onPointerMove(e) {
    if (!activePointers.has(e.pointerId)) return;
    e.preventDefault();
    const previousKey = activePointers.get(e.pointerId);
    const currentKey = getKeyAtPoint(e.clientX, e.clientY);
    if (currentKey === previousKey) return;

    if (currentKey) {
        activePointers.set(e.pointerId, currentKey);
    } else {
        activePointers.delete(e.pointerId);
    }
    deactivateKey(previousKey);
    if (currentKey) activateKey(currentKey);
}

function onPointerEnd(e) {
    const key = activePointers.get(e.pointerId);
    if (!key) return;
    e.preventDefault();
    activePointers.delete(e.pointerId);
    deactivateKey(key);
}

export function releaseAllKeys() {
    const keys = new Set(activePointers.values());
    activePointers.clear();
    for (const key of keys) deactivateKey(key);
}

export function initKbdListeners() {
    const keypads = document.querySelectorAll('.keypad-part');
    keypads.forEach(keypad => {
        keypad.addEventListener('pointerdown', onPointerDown);
        keypad.addEventListener('pointermove', onPointerMove);
        keypad.addEventListener('pointerup', onPointerEnd);
        keypad.addEventListener('pointercancel', onPointerEnd);
        keypad.addEventListener('lostpointercapture', onPointerEnd);
        keypad.addEventListener('contextmenu', e => e.preventDefault());
        // keep keyboard focus on the game screen when keys are clicked with a mouse
        keypad.addEventListener('mousedown', e => e.preventDefault());
        // stop iOS double-tap zoom / long-press callouts on the keys
        keypad.addEventListener('touchstart', e => e.preventDefault(), { passive: false });
    });
}

export function setKbdHandler(handler) {
    handleKey = handler;
}
