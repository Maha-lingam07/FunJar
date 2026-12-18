<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/funjar-logo-light.svg" />
  <img src="assets/funjar-logo.svg" alt="FunJar" width="360" />
</picture>

### Old Java games, replayed. Right in your browser.

No installs. No sign-ups. Just pick a game and press **OK**.

![Games](https://img.shields.io/badge/games-16-ED6431?style=for-the-badge)
![Platform](https://img.shields.io/badge/runs%20on-PC%20%7C%20phone-43c46b?style=for-the-badge)
![Engine](https://img.shields.io/badge/engine-freej2me--web%20%2B%20CheerpJ-4fa3e0?style=for-the-badge)
![PRs welcome](https://img.shields.io/badge/PRs-welcome-b46be0?style=for-the-badge)

[Features](#-features) · [Games](#-game-library) · [Controls](#-controls) · [Run locally](#-run-locally) · [Deploy](#-deploy-on-vercel) · [Contribute](#-contributing)

</div>

---

## 🕹️ What is FunJar?

Remember the J2ME games on keypad phones? **FunJar** brings them back as a pixel-styled web arcade. It runs the original `.jar` files with the [freej2me-web](https://github.com/zb3/freej2me-web) emulator on [CheerpJ](https://cheerpj.com/), which runs Java in the browser. Everything happens on the player's device: no plugins and no game streaming.

## ✨ Features

| | |
| --- | --- |
| 👾 **Pixel-art UI** | A retro arcade look with self-hosted pixel fonts and a game library with icons taken from each JAR. |
| ⌨️ **Remappable PC keys** | Every phone key can have two keyboard keys. Change them in **Customize keys**, and the layout is saved in your browser. |
| 📱 **Phone mode** | On touch screens the game opens in landscape with soft keys, a D-pad, OK and a 3×4 keypad, just like an old phone. You can slide your finger between directions. |
| 🔄 **Rotate prompt** | If you open a game holding your phone upright, FunJar asks you to rotate it, or on Android locks landscape and goes fullscreen for you. |
| ♥ **Favourites** | Tap the heart on a game card and the game shows up in its own **Favourites** section. |
| 📦 **Play your own JARs** | Drop in any `.jar` (up to 20 MB). It is stored in **your browser only** (IndexedDB) and never uploaded to a server. |
| 💾 **Saves that stick** | Game progress (RMS data) is kept in your browser profile. |
| ⚡ **Fast repeat visits** | A service worker caches the app shell, so the site loads quickly the next time. |
| 🛠️ **Freeze fixes** | Engine patches for stuck keys, input backlogs, muted audio and busy-loop games (see [Engine fixes](#-engine-fixes)). |

## 🎮 Game library

| | | |
| --- | --- | --- |
| Asphalt Nitro | Assassin's Creed III | Bounce Tales |
| Cars RS 500 | Crazy Penguin Catapult | Danger Dash |
| Diamond Rush | Enthiran | ICC Cricket World Cup 2011 |
| Ice Age Village | IPL T20 Cricket | Modern Combat 4: Zero Hour |
| Prince of Persia: The Sands of Time | Snake III | The Amazing Spider-Man |
| Thor: The Dark World | | |

> Got a game you love that isn't here? See [Contributing](#-contributing).

## 🎯 Controls

### On a computer

| Phone key | Keyboard |
| --- | --- |
| Up / Down / Left / Right | <kbd>↑</kbd> <kbd>↓</kbd> <kbd>←</kbd> <kbd>→</kbd> or <kbd>W</kbd> <kbd>S</kbd> <kbd>A</kbd> <kbd>D</kbd> |
| OK / Fire | <kbd>Enter</kbd> or <kbd>Space</kbd> |
| Left soft key | <kbd>Q</kbd> or <kbd>F1</kbd> |
| Right soft key | <kbd>E</kbd> or <kbd>F2</kbd> |
| 0–9 | Number row or numpad |
| <kbd>*</kbd> / <kbd>#</kbd> | <kbd>Z</kbd> / <kbd>X</kbd>, or <kbd>Num *</kbd> / <kbd>Num /</kbd> |
| Emulator menu | <kbd>F9</kbd> or <kbd>Esc</kbd> |

Click the ⚙ gear (or **Keys** in the player) to remap anything. Only mapped keys reach the game. <kbd>Ctrl</kbd>, <kbd>Alt</kbd> and <kbd>Win</kbd>/<kbd>Cmd</kbd> can't be bound because the browser uses them for shortcuts.

### On a phone or tablet

- **Left side:** soft keys and a round D-pad with **OK** in the middle.
- **Centre:** the game screen.
- **Right side:** the 3×4 number pad with <kbd>*</kbd> and <kbd>#</kbd>.
- **◀** goes back to the library and **⚙** opens the emulator menu. Your phone's back button closes the game too.

The game fills the screen; the **⤢** button (or **Stretch** on a computer) stretches it to fill every pixel. Touch-screen games (`t: 1` in the config) hide the keypad and use the whole screen.

Add `?touch=1` or `?touch=0` to the URL to force the phone layout on or off.

## 🚀 Run locally

You need [Node.js](https://nodejs.org/). There's no `npm install`, because the server uses only Node's standard library.

```bash
git clone https://github.com/Maha-lingam07/FunJar.git
cd FunJar
node server.js
```

Then open **http://localhost:4173**.

> The first launch downloads the CheerpJ runtime, so you need an internet connection. Opening `index.html` directly as a file won't work, because the emulator needs a real web server with byte-range support.

## ▲ Deploy on Vercel

FunJar is fully static, so it runs on Vercel or any HTTPS host that supports byte-range requests. `server.js` is only for local use.

1. Push the repo to GitHub.
2. In Vercel, click **Add New → Project** and import the repo.
3. Choose **Framework preset: Other**, leave **Build command** empty, and keep the **Output directory** as the project root.
4. Deploy. 🎉

Or run `npx vercel` from the project folder.

`vercel.json` sets the right content types and caching: pages revalidate on every visit, JARs are cached for a day and fonts are cached long-term. `.vercelignore` keeps build sources and backups out of the upload.

## 🗂️ Project structure

```
FunJar/
├── index.html            # Library, favourites, My games, controls
├── styles.css            # Pixel theme
├── app.js                # Game list, favourites, uploads, key mapping, player
├── service-worker.js     # App-shell caching
├── server.js             # Local dev server (Node, no dependencies)
├── vercel.json           # Vercel headers and routes
├── assets/               # Logos, icons, pixel fonts
├── Jars/
│   ├── config.txt        # Game list and screen sizes
│   └── *.jar             # The games
└── emulator/             # freej2me-web runtime (GPL)
    └── web/run.html      # Emulator page with the phone keypad layout
```

### `Jars/config.txt`

```
w = 240
h = 320

[
{'name':'snake_iii_244454','l':0},
{'name':'ice_age_village_260978','l':1,'w':480,'h':800,'t':1}
]
```

- The top `w` and `h` lines set the default screen size.
- `name` is the JAR file name without `.jar`.
- `l: 1` turns on FreeJ2ME's screen rotation for that game.
- `t: 1` marks a touch-screen game: on phones it gets the whole screen and no on-screen keypad.
- `w` and `h` inside an entry override the default size for that game only.

Each game's thumbnail comes from the MIDlet icon inside its JAR.

## 🔧 Engine fixes

These changes in `emulator/web/src` and the emulator's Java code stop games from freezing:

- **Stuck keys:** all keys are released when the game loses focus or the tab is hidden.
- **Input backlog:** key auto-repeat is skipped while the game is still busy with the last press.
- **Event queue race:** queued events are handed to the game straight away.
- **Invisible screen:** scaling always fits the available area instead of dropping to zero on small screens.
- **Silent hangs:** audio is resumed on every input, so games waiting for a sound to end don't stall.
- **Busy loops (games like Prince of Persia):** every Java thread shares the browser's single thread, so a game spinning in `while (true)` froze the tab. The emulator now rewrites game code as it loads: `Thread.yield()` becomes a 1 ms sleep, and any loop that runs for more than 20 ms without pausing takes a 1 ms break. Normal `Thread.sleep()` and `wait()` calls count as pauses, so games that already pause every frame are never interrupted mid-frame. The patched runtime is `emulator/web/freej2me-funjar-v3.jar`, and the original `freej2me-web.jar` is left untouched.
- **Smoother play on phones:** drawing calls (`fillRect`, `drawImage`, text…) go straight to the canvas instead of waiting on a promise each time, flipped or rotated sprites and rotated games are drawn with a canvas transform instead of building a new image on every frame, the scratch canvas is no longer re-created on every pixel read, and the library page stops animating while a game is open. Add `?perf=1` to the FunJar page to see frames per second and calls per frame in the player, and `?syncgfx=0` to compare with the old drawing path.
- **Double key presses:** keys now take a single path into the emulator.
- **Touch on rotated games:** with `l: 1`, taps and drags were mirrored (up/down inverted, taps missed). They now land where you touch.
- **Stuck at "Loading the Java runtime" on phones:** sound used to start first and wait for audio, which phones keep off until you tap the game. Sound now starts alongside Java, and a **Tap to play** button appears when a phone needs it.
- **Faster start:** Java and sound load in parallel, the player's files are fetched while you browse the library, and after the first game FunJar remembers which Java files were needed so the next start downloads them all at once (with a real percentage).

## 🙏 Credits and licences

- **[freej2me](https://github.com/hex007/freej2me)** and **[freej2me-web](https://github.com/zb3/freej2me-web)**, the J2ME emulator, under the **GNU GPL** (see `emulator/LICENSE`). FunJar's changes to the emulator are published in this repo under the same licence.
- **[CheerpJ](https://cheerpj.com/)** by Leaning Technologies runs Java in the browser. It is loaded from their hosted CDN and is subject to its own terms.
- **[Press Start 2P](https://fonts.google.com/specimen/Press+Start+2P)** and **[Pixelify Sans](https://fonts.google.com/specimen/Pixelify+Sans)** fonts, under the SIL Open Font License (see `assets/fonts/LICENSE-fonts.txt`).
- The games belong to their original publishers and developers. FunJar is a non-commercial fan project to keep them playable. If you own a game here and want it removed, please open an issue.

## 🤝 Contributing

Contributions are very welcome! There are two ways to help.

### 1. Add a game

Upload `.jar` files for games that aren't already on the website.

- **Check that it works.** Play it in FunJar first and make sure it runs properly.
- **Check the screen resolution.** The game should fit the screen correctly, with nothing cut off or stretched.
- **Keypad games are preferred** over touch-screen games, since they work with the PC keys and the on-screen keypad.
- **Update the config.** Put the JAR in the `Jars/` folder and add an entry for it in `Jars/config.txt` (with `w` and `h` if it doesn't use 240×320).

### 2. Improve the code

Code contributions are welcome too. Some ideas:

- Sorting games by name, play count and so on.
- A visitor counter for the website.
- Any other improvement, fix or feature is welcome.

**How to send a contribution:** fork the repo, make your changes on a new branch, test them with `node server.js`, and open a pull request describing what you changed.

<div align="center">

---

Made with 💖 by [Maha-lingam07](https://github.com/Maha-lingam07/) · [Contribute](https://github.com/Maha-lingam07/FunJar.git)

⭐ If FunJar brought back memories, give the repo a star!

</div>
