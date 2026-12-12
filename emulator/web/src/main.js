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
const inFrame = window.parent !== window;

let display = null;
let screenCtx = null;

let fractionScale = sp.get('fractionScale') || (localStorage && localStorage.getItem("pl.zb3.freej2me.fractionScale") === "true");
let scaleSet = false;

const keyRepeatManager = new KeyRepeatManager();

window.evtQueue = evtQueue;

function autoscale() {
    if (!scaleSet) return;

    // FunJar: size the canvas from the real box it lives in, so the same code
    // works for desktop, fullscreen, and the phone layouts (landscape keypad on
    // both sides, or portrait keypad below).
    const area = document.getElementById('screen-area');
    const style = getComputedStyle(area);
    const availWidth = area.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    const availHeight = area.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
    const canvasWidth = screenCtx.canvas.width;
    const canvasHeight = screenCtx.canvas.height;
    if (availWidth <= 0 || availHeight <= 0 || !canvasWidth || !canvasHeight) return;

    let scale = Math.min(availWidth / canvasWidth, availHeight / canvasHeight);

    // Whole-number scaling keeps pixels crisp, but only when it still fits;
    // the old code floored a scale below 1 to 0 and the game vanished on
    // small phone screens.
    if (!fractionScale && !isMobile && scale >= 1) {
        scale = Math.floor(scale);
    }

    display.style.zoom = '';
    display.style.width = `${Math.max(1, Math.floor(canvasWidth * scale))}px`;
    display.style.height = `${Math.max(1, Math.floor(canvasHeight * scale))}px`;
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
                fractionScale = !fractionScale;
                localStorage && localStorage.setItem("pl.zb3.freej2me.fractionScale", fractionScale);
                autoscale();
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

async function init() {
    if (isMobile) document.body.classList.add('mobile');
    document.getElementById("loading").textContent = "Loading CheerpJ...";
    window.parent.postMessage({ type: 'funjar-progress', message: 'Loading the Java runtime…' }, location.origin);

    display = document.getElementById('display');
    screenCtx = display.getContext('2d');

    setListeners();

    window.libmidi = new LibMidi(createUnlockingAudioContext());
    await window.libmidi.init();
    window.libmidi.midiPlayer.addEventListener('end-of-media', e => {
        window.evtQueue.queueEvent({kind: 'player-eom', player: e.target});
    })
    window.libmedia = new LibMedia();

    await cheerpjInit({
        enableDebug: false,
        natives: {
            ...canvasFontNatives,
            ...canvasGraphicsNatives,
            ...gles2Natives,
            ...jsReferenceNatives,
            ...mediaBridgeNatives,
            ...midiBridgeNatives,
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
                    document.getElementById('loading').hidden = true;
                    display.style.display = '';
                    scaleSet = true;
                    display.focus();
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
        }
    });

    document.getElementById("loading").textContent = "Loading...";

    const lib = await cheerpjRunLibrary(cheerpjWebRoot+"/freej2me-funjar.jar");

    const FreeJ2ME = await lib.org.recompile.freej2me.FreeJ2ME;

    let args;

    if (sp.get('app')) {
        const app = sp.get('app');
        await ensureAppInstalled(lib, app);

        args = ['app', sp.get('app')];
    } else if (sp.get('jarPath')) {
        window.parent.postMessage({ type: 'funjar-progress', message: 'Checking the game file…' }, location.origin);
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
        window.parent.postMessage({ type: 'funjar-progress', message: 'Opening your game file…' }, location.origin);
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

    window.parent.postMessage({ type: 'funjar-progress', message: 'Starting the game…' }, location.origin);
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
    const message = error?.message || 'The game could not be loaded.';
    document.getElementById('loading').textContent = message;
    window.parent.postMessage({ type: 'funjar-game-error', message }, location.origin);
});
