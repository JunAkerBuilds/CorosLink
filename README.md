<p align="center">
  <img src="build/icon.png" alt="CorosLink" width="100" />
</p>

<h1 align="center">CorosLink</h1>

<p align="center">
  <em>Your COROS watch companion — music, maps, watch faces, and training analytics on desktop.</em>
</p>

<p align="center">
  <a href="https://github.com/JunAkerBuilds/CorosLink/releases"><strong>Download</strong></a> ·
  <a href="https://coroslink.com/">Website</a> ·
  <a href="https://docs.coroslink.com/">Docs</a> ·
  <a href="https://github.com/sponsors/Akerrules">Sponsor</a> ·
  <a href="https://www.buymeacoffee.com/addridoa">Buy me a coffee</a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/platform-macOS%20%7C%20Windows%20%7C%20Linux-2d9a74?style=flat-square" alt="Platform" />
  <img src="https://img.shields.io/badge/data-local--first-6e6e73?style=flat-square" alt="Local-first" />
  <img src="https://img.shields.io/badge/Electron-42-47848F?style=flat-square&logo=electron&logoColor=white" alt="Electron" />
  <img src="https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=black" alt="React" />
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/training-light.webp" />
    <img src="docs/screenshots/training-dark.webp" alt="CorosLink Training Hub" width="900" />
  </picture>
</p>

<p align="center">
  <sub>Unofficial desktop app for COROS watch owners. Not affiliated with or endorsed by COROS.</sub>
</p>

---

## Features

The desktop interface supports English, German, Spanish, French, Portuguese, Vietnamese and Simplified Chinese. Choose a language in **Settings → App language** to switch immediately. Dates and numbers follow the selected language. See the [localization guide](src/i18n/README.md) to contribute another language.

### Training Hub & Coach

Sign in with your COROS account to see recovery, training load, HRV, sleep, EvoLab scores, race predictions, and full activity detail — then ask the **Coach** about it.

- Coach runs on ChatGPT, Claude Code, OpenRouter, or any OpenAI-compatible API (Ollama, LM Studio, or a hosted provider)
- Draws charts on request and pins them to the Training Hub, where they refresh with live data
- Deep analysis from a local FIT-file index: splits, power curve, best efforts, route comparisons
- Drafts workouts and multi-week plans — nothing is written to COROS until you confirm
- Bulk-export your activities (FIT, GPX, TCX, KML, CSV) or import from intervals.icu

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/coach-light.webp" />
    <img src="docs/screenshots/coach-dark.webp" alt="Coach drafting a week of workouts" width="900" />
  </picture>
</p>

### Local-Only Mode (experimental)

Keep your data off COROS. CorosLink syncs activities, sleep, heart rate, HRV and stress from a PACE 4, PACE 4 Pro, PACE Pro, PACE 3 or APEX 4 over Bluetooth to this computer and uploads nothing to COROS. Turn it on in **Settings → Privacy & local data**. Tested on PACE 4 with macOS; other models are in beta. You sign in to COROS once so CorosLink can save the watch key it needs to connect.

### Training Library & Calendar

Build, schedule, and reuse training — from one structured workout to a full multi-week plan.

- Workout library with a sport-aware builder, tags, collections, and step previews
- Local training plans with drag-and-drop weeks, phases, templates, and plan comparison
- Planned-vs-completed adherence with automatic activity matching
- Month/week calendar with drag-to-reschedule, synced to **Google** or **Apple Calendar** ([Google](docs/google-calendar-sync.md), [Apple](docs/apple-calendar-sync.md))

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/library-light.webp" />
    <img src="docs/screenshots/library-dark.webp" alt="Training Library" width="445" />
  </picture>
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/calendar-light.webp" />
    <img src="docs/screenshots/calendar-dark.webp" alt="Calendar" width="445" />
  </picture>
</p>

### Strength

A rotatable 3D muscle map that shades each muscle by how hard you've worked it, plus weekly volume trends, push/pull/legs balance, per-exercise PRs and estimated 1RM. Optional **Hevy** sync merges your Hevy workouts with COROS strength history.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/strength-light.webp" />
    <img src="docs/screenshots/strength-dark.webp" alt="Strength muscle map and coverage" width="900" />
  </picture>
</p>

### Watch Face Studio (experimental)

Design custom COROS watch faces in a layer-based editor — fonts, colors, artwork, live metrics, and an always-on variant — then hand it off to the COROS app via QR. Browse and remix community faces, or let the built-in AI make edits for you. See the [Watch Face Studio guide](docs/watch-face-studio.md) for everything the editor offers.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/studio-light.webp" />
    <img src="docs/screenshots/studio-dark.webp" alt="Watch Face Studio editor" width="900" />
  </picture>
</p>

### Maps & Routes (beta)

- Download official COROS Landscape/Topo map regions and install them over USB
- Pick map areas on a grid and copy just those over USB (the watch never goes online), or have the watch download them over its Wi-Fi
- Generate loop or point-to-point routes (OpenRouteService), or import GPX from Strava, Komoot, etc.
- Elevation profile, pace estimates, GPX export, and QR share to the COROS phone app

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/routes-light.webp" />
    <img src="docs/screenshots/routes-dark.webp" alt="Route Studio" width="900" />
  </picture>
</p>

### Music & Podcasts

Get MP3s onto your watch over USB from **YouTube**, **Spotify**, **YouTube Music**, **Apple Music**, **YouTube playlists**, or public **Apple Podcasts** episodes. Streaming-service tracks are matched on YouTube and downloaded with yt-dlp + ffmpeg. See [music integrations setup](docs/music-integrations.md).

With Bluetooth connected, **Media → Library → Send audio over Wi-Fi** can send local MP3s to the watch's Podcasts library. The **NetEase playlist** destination puts your own MP3s into a named playlist in the watch's NetEase player, so they play there like any other playlist. Its playlists open from NetEase Music in the watch's Toolbox; if NetEase isn't there, **Show NetEase on watch** turns on the watch's NetEase feature switch (the COROS app may turn it off again when it syncs). **Send all** and **Send selected** automatically split larger selections into batches of up to 20, keeping all NetEase batches in one playlist and showing overall progress. A queue accepts up to 500 tracks and 1 GB total; cancelling or a failure stops the remaining batches. Both devices must share a Wi-Fi network. Import a download-settings backup once; CorosLink reuses it for that watch and account without a daily expiry. Update it after changing your COROS account, region or watch download settings, because each batch restores the saved settings packet. NetEase transfer and playback were verified on a PACE Pro (W332, 3.2008.0).

CorosLink only moves audio files you already have from your computer to your watch. It doesn't connect to NetEase, download anything from its catalogue, or unlock NetEase membership features. Only send audio you have the right to use.

For NetEase, the watch uses the CorosLink HTTPS relay to look up each local download address. The relay receives the computer's private network address and temporary transfer identifiers; the watch also sends its device identifier in the lookup request. The original COROS access token is replaced temporarily and is not sent to the relay. The relay does not receive audio, and the watch downloads the MP3 directly from the computer over local Wi-Fi. Lookup records expire after 35 minutes and are removed when the transfer ends when possible.

The Bluetooth reader queries both local MP3s and the watch's separate podcast inventory, so downloaded podcasts count even when the Music folder is empty. Older uploads may display watch file IDs when titles are unavailable; CorosLink saves original filenames locally for new transfers. Presence and counts always come from a fresh watch query. Local MP3s and podcasts can be deleted individually or with Delete all after confirmation; bulk deletion stops on the first failure and reports the number removed. Podcast deletion checks the inventory afterward and has not yet been verified on physical hardware. CorosLink waits up to 30 seconds for a busy-screen flag to clear before starting an audio download; keep the watch awake during the transfer.

**Audiobooks** — import a DRM-free `.m4b`, `.m4a`, `.mp3`, or similar file (or several files to join them) and CorosLink splits it into mono MP3 parts named in play order: about every N minutes (10 by default, 3 at least), ending each part at a pause in the speech near the mark, or at the book's chapter marks, using each file as a chapter when joining files that have no chapter marks. Each part's name starts with its number (`012 Dune.mp3`), because long names scroll on the watch. COROS watches play MP3 only. They keep your place inside a track, but lose it whenever the watch restarts or is plugged in over USB, even if nothing changes, so short parts limit how much a sync costs you and turn the skip button into a jump to the next part. The watch adds about 3 seconds of silence between tracks. Parts are copied one at a time, first to last, because the watch plays files in the order they were copied (not by name), across `Music` and its subfolders, and wraps to the first track after the last. Before plugging in after a run, open the book's parts and choose **I'm here** on the part you're on: the parts before it come off the watch, aren't sent again, and whatever you send next plays after the book. No audiobook handy? **Free classics** browses and downloads public-domain [LibriVox](https://librivox.org) recordings from the Internet Archive, each file checked against its published SHA-1 before conversion.

**Podcast episodes as parts** — in **Apple Podcasts**, the scissors button next to an episode downloads it from the show's public feed and splits it like an audiobook, so a long episode reaches the watch as short parts. It then appears in **Audiobooks → Your books**, ready to send.

**On the watch** — files named `*.MP3` (capital letters) never play, so CorosLink always copies with a lowercase `.mp3` and flags any other `.MP3` file on the watch with a one-click rename. When everything is copied, **Eject** in the Media guide safely unmounts the watch. After you unplug it, the watch shows a loading icon for about a minute while it reads the new files, and Music appears once headphones are connected. If the watch charges but doesn't show up as a drive, try another USB port, hub or dock. Watch behaviour above was measured on a PACE 4 (firmware 3.2008.0).

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/media-light.webp" />
    <img src="docs/screenshots/media-dark.webp" alt="Music library and watch sync" width="900" />
  </picture>
</p>

---

## Install

Grab the latest installer from **[GitHub Releases](https://github.com/JunAkerBuilds/CorosLink/releases)**. After that, updates arrive in-app.

| Platform              | File                          |
| --------------------- | ----------------------------- |
| macOS (Apple Silicon) | `CorosLink-*-arm64.dmg`       |
| macOS (Intel)         | `CorosLink-*-x64.dmg`         |
| Windows               | `CorosLink Setup *.exe`       |
| Linux (x64)           | `CorosLink-*.AppImage`        |
| Debian / Ubuntu (x64) | `CorosLink-*.deb`             |

- **macOS** builds are signed and notarized. If an older or self-built copy says it's damaged, run `xattr -cr "/Applications/CorosLink.app"`.
- **Windows** may show SmartScreen — click **More info → Run anyway**.
- **Linux**: `chmod +x CorosLink-*.AppImage`, then run it. On Debian or Ubuntu you can install the deb instead: `sudo apt install ./CorosLink-*.deb`. Both update in-app; the deb asks for your password to install an update.

Everything beyond USB music/map sync is optional and needs only what you use: a COROS account (Training Hub, Coach), an OpenRouteService key (routes), an OpenRouter key or local LLM (Coach), Spotify/Google OAuth apps, or Python 3.10+ with `ytmusicapi` (YouTube Music).

---

## Privacy

CorosLink is local-first and runs no backend of its own.

- Music, maps, activity caches, and settings live on your machine (SQLite + files on disk).
- Tokens and passwords are stored locally; sensitive ones are encrypted with the OS keychain.
- Data only leaves your machine for the service you're using: COROS (training data), Spotify/Google/Apple (your library or calendar), OpenRouteService (routes), or the AI provider you pick for Coach.
- Watch recordings come from your COROS account, or straight from the watch in Local-Only Mode.

> Only download media you have the rights or permission to download.

---

## Development

```sh
git clone https://github.com/JunAkerBuilds/CorosLink.git
cd CorosLink
npm install
npm run rebuild   # native SQLite bindings for Electron
npm run dev       # Vite on :5173 + Electron; fetches yt-dlp/ffmpeg on first run
```

- Test watch detection without hardware: `COROS_WATCH_PATH=/path/to/mock-watch` (with a `Music` folder) or `npm run smoke:watch`.
- Icon source is `build/icon.svg`; regenerate with `npm run icons:generate`.
- Build installers with `npm run dist:mac` / `dist:win` / `dist:linux` (on the matching OS). Packaging and release steps are in [docs/releasing.md](docs/releasing.md).

---

<p align="center">
  Built with Electron, React, and Vite · CorosLink Contributors
</p>
