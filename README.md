<p align="center"><a href="https://opencloud-web.onrender.com/"><img src="icon.png" width="88" alt="OpenCloud logo"></a></p>

<h1 align="center">OpenCloud</h1>

<p align="center"><a href="https://opencloud-web.onrender.com/"><strong>▶ Open OpenCloud on the web</strong></a></p>
<p align="center"><a href="https://opencloud-web.onrender.com/">opencloud-web.onrender.com</a></p>
<p align="center"><a href="https://github.com/sebastianmiletic/opencloud/releases/download/firetv-v0.1.17/OpenCloud-FireTV-0.1.17.apk"><strong>Download OpenCloud for Fire TV</strong></a></p>

OpenCloud brings movie and TV discovery, a personal collection, playback progress, and live sports together in one app. Use it on the web, sideload it on Fire TV, or download the Tauri desktop app for macOS, Windows, or Linux.

## What’s in OpenCloud

- **Home** brings featured titles, your most-watched unfinished series, and a movie you can resume into one carousel. Continue Watching shows the season and episode and restores your saved position.
- **Search** updates the page as you type, with large artwork tiles for titles and separate people and game results.
- **Home editing** starts when you press and hold an empty spot on Home. Drag tiles to reorder them or tap × on a Continue Watching tile to hide it. Your layout follows your OpenCloud account.
- **Watch by App** browses Netflix, Disney+, and Prime Video availability for your region, including service-specific search and saved titles. The Prime Video view takes inspiration from [Konseptt’s Prime-inspired catalog demo](https://github.com/Konseptt/amazon-prime-clone).
- **Because you watched** suggests movies and shows based on your viewing. Select the underlined title to choose another starting point.
- **TV mode** uses the remote’s arrows and OK button to navigate. If your browser doesn’t identify itself as a TV, choose **Settings → General → Device Layout → Google TV / Android TV**.
- **My Collection** organizes saved titles into folders, with a featured tile and quick actions on hover or keyboard focus.
- **Sports** has live and upcoming fixtures, league standings, and ESPN highlights that play in the app. Live streams start with sound enabled when the browser permits it. See [Sports coverage and playback](docs/sports.md).

### Movie downloads

Click Download to save the smallest listed movie file. For a series, select a season or episode first. Files are stored on the current device under **My Collection → Downloaded Movies**, where you can play them or use **Save file** to export them to the system Downloads or Files location. After a web download, reopening OpenCloud without a connection opens the offline library in the same browser profile.

To add a film library on the web app, set `MOVIE_DOWNLOAD_CATALOG_URL` to the public HTTPS base URL of your download catalog. Serve one JSON document at `/<TMDB movie ID>.json` for each movie, using the format below. Return HTTP 404 for unlisted titles. For shows, serve `/tv/<TMDB series ID>/season/<number>/episode/<number>.json` with the same fields plus integer `season` and `episode` values. Both the catalog and the file host must allow browser requests from the OpenCloud origin via CORS.

```json
{
  "tmdbId": 10378,
  "credit": "Blender Foundation · CC BY 3.0",
  "creditURL": "https://example.com/licenses/big-buck-bunny",
  "files": [
    { "height": 720, "format": "WebM", "bytes": 168474034, "url": "https://example.com/movies/big-buck-bunny-720.webm" }
  ]
}
```

### Fire TV

Download the [OpenCloud Fire TV 0.1.17 APK](https://github.com/sebastianmiletic/opencloud/releases/download/firetv-v0.1.17/OpenCloud-FireTV-0.1.17.apk) for Fire OS 7 or newer. This development-signed sideload build bundles the OpenCloud interface and uses the hosted service for sign-in, catalog access, and playback through Platinum.

On the Fire TV, go to **Settings → My Fire TV → Developer Options** and enable **ADB Debugging**. If Developer Options is hidden, select the device name seven times in **About**. Find the IP address under **My Fire TV → About → Network**, then use Android SDK Platform-Tools from a computer on the same network.

```bash
adb connect FIRE_TV_IP:5555
# Accept the debugging prompt on the TV.
adb -s FIRE_TV_IP:5555 install -r OpenCloud-FireTV-0.1.17.apk
adb -s FIRE_TV_IP:5555 shell am start -n com.opencloud.firetv/.MainActivity
```

Use the D-pad to browse titles and press Select to open a title. **Watch Now** is focused when the preview opens. During playback, use the on-screen timeline or the remote's seek buttons, Play/Pause to control playback, and Back to exit the player.

[Amazon's Fire TV sideload guide](https://developer.amazon.com/docs/fire-tv/installing-and-running-your-app)

To use OpenCloud in Amazon Silk, open [OpenCloud for Fire TV](https://opencloud-web.onrender.com/?firetv=1). To build the APK from source, install the project’s npm dependencies, JDK 17 or newer, Android SDK Platform 35, and Build Tools 35.0.0, then run `./scripts/build-fire-tv.sh`.

## Screenshots

![OpenCloud Home with featured artwork and Continue Watching](screenshot.png)

![Sports with the featured live match, competition colors, and browse controls](docs/screenshots/sports.png)

![My Collection with a featured title and poster tiles](docs/screenshots/collection.png)

![Continue Watching, Watch By App, and personalized recommendations](docs/screenshots/home-shelves.png)

![Prime Video catalog in Watch By App](docs/screenshots/prime.png)

![Large search result tiles with an artwork-based background](docs/screenshots/search.png)

![Sign-in card over a gallery of movie posters](docs/screenshots/signin.png)

The web screenshots use a demo account and sample fixtures.

![OpenCloud player and timeline on a Fire TV Stick](docs/screenshots/fire-tv.png)

## How to Download & Install

<p align="center">
  <a href="https://github.com/sebastianmiletic/opencloud/releases/latest/download/OpenCloud_3.9.22_universal.dmg"><img src="https://img.shields.io/badge/Download-macOS%20(.dmg)-black?style=for-the-badge&logo=apple&logoColor=white" alt="Download for macOS"></a>&nbsp;&nbsp;<a href="https://github.com/sebastianmiletic/opencloud/releases/latest/download/OpenCloud_3.9.22_x64-setup.exe"><img src="https://img.shields.io/badge/Download-Windows%20x64-black?style=for-the-badge&logo=windows&logoColor=white" alt="Download for Windows x64"></a>&nbsp;&nbsp;<a href="https://github.com/sebastianmiletic/opencloud/releases/latest/download/OpenCloud_3.9.22_arm64-setup.exe"><img src="https://img.shields.io/badge/Download-Windows%20ARM64-black?style=for-the-badge&logo=windows&logoColor=white" alt="Download for Windows ARM64"></a>&nbsp;&nbsp;<a href="https://github.com/sebastianmiletic/opencloud/releases/latest/download/OpenCloud_3.9.22_amd64.AppImage"><img src="https://img.shields.io/badge/Download-Linux%20x64-black?style=for-the-badge&logo=linux&logoColor=white" alt="Download for Linux x64"></a>&nbsp;&nbsp;<a href="https://github.com/sebastianmiletic/opencloud/releases/latest/download/OpenCloud_3.9.22_aarch64.AppImage"><img src="https://img.shields.io/badge/Download-Linux%20ARM64-black?style=for-the-badge&logo=linux&logoColor=white" alt="Download for Linux ARM64"></a>
</p>

<p align="center">
  <a href="https://github.com/sebastianmiletic/opencloud/releases/latest"><strong>View all releases ↗</strong></a>
</p>

---

### macOS (Recommended — DMG)

1. **Download the DMG**
   - Click the **macOS (.dmg)** button above, or go to the [Releases page](https://github.com/sebastianmiletic/opencloud/releases/latest) and download `OpenCloud_3.9.22_universal.dmg`

2. **Install the app**
   - Open the downloaded `OpenCloud.dmg`
   - In the window that appears, **drag** the `OpenCloud.app` icon onto the **Applications** folder shortcut
   - Eject the mounted disk

3. **Launch the app**
   - Open **Finder > Applications** and double-click **OpenCloud**
   - **First launch only:** because the app is unsigned, macOS will show a security warning.   
     Right-click `OpenCloud.app` → **Open** → click **Open** in the dialog.   
     After this one-time step, you can open it normally from **Spotlight** or the Dock.

> **Note:** Spotlight may take a few seconds to index the app after first launch.

---

### Windows (Recommended — EXE)

1. **Download the Installer**
   - Download `OpenCloud_3.9.22_x64-setup.exe` for Intel/AMD PCs or `OpenCloud_3.9.22_arm64-setup.exe` for Windows on ARM.

2. **Run the installer**
   - Double-click the downloaded `OpenCloud.exe`
   - Follow the on-screen setup wizard to complete installation

3. **Launch the app**
   - Once installed, open OpenCloud from your **Desktop** shortcut or the **Start Menu**

---

### Linux (AppImage or Debian package)

1. Download `OpenCloud_3.9.22_amd64.AppImage` for Intel/AMD64 Linux or `OpenCloud_3.9.22_aarch64.AppImage` for ARM64 Linux. Matching `.deb` packages are also available for Debian/Ubuntu.
2. For the AppImage, make it executable and launch it:

   ```bash
   chmod +x OpenCloud_3.9.22_amd64.AppImage
   ./OpenCloud_3.9.22_amd64.AppImage
   ```

   The app uses the desktop's native display scale; no force-scale launch flag is required.

3. On Debian/Ubuntu, install the matching package with `sudo apt install ./OpenCloud_3.9.22_amd64.deb` or `sudo apt install ./OpenCloud_3.9.22_arm64.deb`.

#### OnePlus 6 with Kupfer Linux and Hyprland

Use the ARM64 AppImage above. Open Cloud prefers native Wayland and automatically selects its
WebKitGTK compatibility renderer when the OnePlus 6 (`enchilada`) hardware is detected. The existing
responsive interface is used unchanged, with an ARM64-only minimum window size suitable for the
phone display. The AppImage includes Tauri's GStreamer media framework bundle.

If a future Mesa/WebKitGTK update works better with DMA-BUF on this device, launch with
`OPEN_CLOUD_WEBKIT_RENDERER=accelerated ./OpenCloud_3.9.22_aarch64.AppImage`. For a last-resort CPU
fallback, use `OPEN_CLOUD_WEBKIT_RENDERER=software` instead.

To build Linux packages locally, install the official Tauri Linux prerequisites, run `npm ci`, then run `npm run tauri:build:linux`.

---

### Build from Source (Mac / Linux / Windows)

If you prefer to run the app from code or want to develop:

1. **Download the ZIP**
   - Go to [github.com/sebastianmiletic/opencloud](https://github.com/sebastianmiletic/opencloud)
   - Click the green **<> Code** button → **Download ZIP**

2. **Unzip / extract** the file and open the extracted folder

3. **Install dependencies and start the Tauri app**

   ```bash
   npm install
   npm run tauri:dev
   ```

   Install the platform prerequisites from the [Tauri prerequisites guide](https://v2.tauri.app/start/prerequisites/) first. Use `npm run check` for the complete frontend and Rust test suite, or `npm run electron:dev` only when validating the temporary Electron rollback build.

> **Note:** Create `.env` from `.env.example` when building from a source checkout.

---

## How to Use the App

### Getting Started

1. **Open** the app — it launches in its own desktop window (no browser required)
2. You will see a **Sign In** modal (mandatory — no close button). You must create an account or sign in to use the app
3. **Account creation** requires: a username, an email, and a password (6+ characters)
4. **Email confirmation is OFF** — accounts work immediately

### Home Page
- **Hero carousel** — Featured movies/shows at the top with auto-sliding slides
- **Categories** — "Popular Now", "Recently Released", "Star Wars Saga", and recommendation rows
- **Continue Watching** — Resume the current episode or start the next one after finishing
- **Live Games** — Main senior football directly below Continue Watching, with live matches at left and upcoming fixtures across
- **Search** — Find movies, TV shows, teams, competitions, countries, or matchups such as “India vs Russia”
- **Item Modal** — Click any poster to see details, ratings, synopsis, and options to Watch Now or Add to Collection

### Navigating the App
- **Home** tab — Browse trending content, Continue Watching, and Live Games
- **Collection** tab — Your saved movies/shows with folder support
- **History** tab — Movies and shows you've watched, with posters, ratings, and watch dates

### Live Games
- Real fixtures from **camel1.to**; there is no Sports tab, standalone Sports page, embedded Camel site, or separate Chromium browser
- Main senior competitions only, with youth, U-age, reserve and lower-profile fixtures excluded
- Live scores and Watch actions appear at left; upcoming fixtures scroll horizontally across Home
- Global search combines games with movies and TV. Search by team, provider country, competition, or “country vs country”
- Only provider data is shown. Missing scores stay missing and failed refreshes clearly mark stale or unavailable data
- Inline HLS playback includes source fallback, expiring-token renewal, fullscreen, pause/resume, and one-click sound
- Video starts muted for reliable autoplay. Unavailable streams show an honest error with **Try again**
- Closing the player or leaving Home releases playback. Games do not change movie history, collections, or saved progress
- See [Live Games integration and rollback](docs/sports.md) for details

### Player
- Click **Watch Now** on any item to open the inline player
- The current video source is shown in the top left of the player
- **Next Episode** button — Automatically skips to the next TV episode
- **Episodes** button — Opens a popover to choose any season/episode
- TV episodes auto-resume from where you left off
- **Watch History** — Items are automatically added to your History when you open the player

### Account Dropdown (top-right avatar)
- **Settings** — Opens the settings modal
- **Check for Updates** — Opens an update modal showing if there's a new version and what changed
- **Sign Out** — Log out and return to the sign-in screen

---

## Project Structure

```
Open Cloud/
├── index.html          # Main app shell with all modals
├── styles.css          # Main black-and-white theme styles
├── vite.config.js      # Tauri frontend development and production build
├── .env                # Local API configuration (never commit real secrets)
├── .env.example        # Template for custom .env keys
├── version.json        # App version metadata
├── icon.png            # App icon (cloud, transparent background)
├── icon.icns           # macOS app icon
├── icon.ico            # Windows app icon
├── js/
│   ├── main.js         # App entry point, auth, init
│   ├── bootstrap.js    # Loads local dependencies and desktop configuration
│   ├── desktop.js      # Shared Tauri/Electron desktop bridge
│   ├── updater.js      # Signed Tauri update UI and restart flow
│   ├── auth.js         # Supabase authentication (sign in / up / out / password)
│   ├── api.js          # TMDB + OMDB fetch helpers
│   ├── ui.js           # Home, search, item modals, collection, history
│   ├── player.js       # Inline iframe player, episode picker, progress, history tracking
│   ├── config.js       # API keys, providers, settings sync
│   ├── settings.js     # Settings modal logic (general / themes / sources / blocker / stats / account)
│   ├── dev-panel.js    # Owner-only Dev workspace, presence, and access enforcement
│   ├── storage.js      # Supabase-backed storage with in-memory caching
│   ├── sync.js         # Supabase database CRUD and authenticated RPC calls
│   ├── state.js        # Central reactive state module
│   ├── hero.js         # Hero carousel auto-slide + click handling
│   ├── blocker.js      # Blocker settings UI and native policy synchronization
│   ├── utils.js        # Toast, scroll lock, confirm dialog
│   ├── accounts.js     # User avatar/name initializer
│   └── supabase.js     # Watch sessions and stats aggregation
├── src-tauri/          # Primary Tauri/Rust desktop shell
│   ├── src/lib.rs      # Window lifecycle, blocker policy, migration, updater
│   ├── src/blocker_init.js # All-frame popup/link/form/unload interception
│   └── tauri.conf.json # CSP, bundles, signing key, updater endpoint
├── electron/           # Temporary rollback and local-data export shell
│   ├── main.js         # Electron lifecycle, migration export, legacy blocker
│   └── preload.js      # Narrow Electron bridge
├── docs/
│   ├── supabase_schema.sql   # SQL for creating Supabase tables
│   ├── SUPABASE_SETUP.md     # Step-by-step Supabase setup guide
│   ├── MIGRATION.md          # Existing data migration notes
│   └── TAURI_MIGRATION.md    # Architecture, release signing, parity checklist
└── README.md           # This file
```

---

## Features

### Core Streaming
- **Search** — Movies and TV shows via TMDB API
- **Inline Player** — Watch content with 7 different providers
- **Netflix UI** — Splash screen, hero carousel, smooth animations
- **Ad/Popup Blocker** — Rust-owned policy plus all-frame protection that blocks popups, untrusted navigation, popup links/forms, JavaScript URLs, and unload traps
- **Continue Watching** — Auto-saves TV progress by season/episode
- **History** — Auto-tracks every movie and show you open in the player, with poster, rating, and year
- **Collections** — Save items and organize with folders

### Authentication
- **Supabase Auth** — Email/password with session persistence
- **One Account Per Email** — Strictly enforced
- **Usernames** — Choose a display name during signup
- **Account Actions** — Change password, change email, delete account
- **Owner Dev Workspace** — Server-authorized account, installation, version, platform, and live-presence overview
- **Access Control** — Reversible suspension, forced sign-out, and an immutable access audit trail
- **Private Profiles** — Users can read only their own profile; owner views use restricted database functions
- **Online Authorization** — Signed-in clients revalidate access and report minimal installation presence

### Settings Tabs
- **General** — Device layout (laptop / TV / phone), auto-play toggle
- **Video Sources** — Pick from 8 providers with available capability information
- **Blocker** — Toggle protection, configure rules, view block logs
- **Stats** — Watch heatmap, hours watched, movies/episodes count, current streak
- **Account** — Avatar upload, color presets, display name, email, password, account deletion

### Updates
- **Manual Update Check** — Click "Check for Updates" in the account dropdown
- **Cryptographically signed** — Tauri verifies release signatures before installation
- **Native install and restart** — Download progress is shown in the existing modal, then the app installs and relaunches

---

## Video Providers

| Name | Source | Quality | Subtitles |
|------|--------|---------|-----------|
| Plasma | vsembed.ru | Not specified | Not specified |
| Titan | cdn.vidspark.to | 1080p | Yes |
| Platinum | cinesrc.st | 1080p | Yes |

---

## Supabase Setup (for custom hosting)

If you want to use your own Supabase project instead of the bundled one:

1. Create a free project at [supabase.com](https://supabase.com)
2. Go to **Authentication > Providers > Email** and enable it
3. Turn **Confirm email** OFF
4. Run `docs/supabase_schema.sql`, then every migration in `supabase/migrations/` in filename order
5. Provision the sole Dev owner from the SQL Editor with `select private.provision_dev_owner('<owner email>');`
6. Copy your project URL and anon key into `.env`
7. Restart the app

The owner email is production configuration. Do not commit it, a service-role key, or a user ID to the repository.

---

## License

Private project.
