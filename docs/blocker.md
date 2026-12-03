# Ad/Popup Blocker

OpenCloud blocks popup attempts in the app and uses browser sandboxing for embedded players when popup blocking is enabled.

## Why Built-In?

Embedded providers run in separate origins. OpenCloud relies on browser iframe restrictions to stop popups and redirects from those frames, and uses native new-window controls in the desktop apps.

## How It Works

### 1. Window.Open Override
Replaces `window.open` with a guarded version that checks rules before allowing the popup.

### 2. Link Click Interceptor
Captures clicks on links with `target="_blank"` or `target="_new"` and applies blocking rules.

### 3. JavaScript Link Blocking
Blocks `javascript:` scheme links when blocker is enabled.

### 4. BeforeUnload Trap Prevention
Prevents sites from showing "Are you sure you want to leave?" dialogs when aggressive blocking is on.

### 5. Iframe Restrictions
The player iframe omits popup and top-level navigation permissions while popup blocking is active. The JavaScript blocker also observes same-origin frames.

## Settings

| Setting | Default | Description |
|---------|---------|-------------|
| Enabled | true | Master switch |
| Block all new tabs | true | Blocks all `target="_blank"` links |
| Block all new windows | true | Blocks `window.open` calls |
| Allow same-site tabs | false | Allows popups to same domain |
| Allow extension pages | false | Allows chrome-extension URLs |

## Counter & Logs

- **Counter**: Total number of blocked popups (persisted)
- **Logs**: Last 500 blocked events with timestamp, URL, source, and reason
- Both are stored in `openccloud_blocker_settings`

## Limitations

- The sandbox stops new tabs and top-level redirects. It cannot remove ads rendered inside a provider or embedded in the video stream.
- Providers that require an external popup to start playback may be incompatible with popup blocking.

## UI

Full Blocker tab in Settings with:
- Master toggle switch
- Individual rule toggles
- Live counter display
- Block log viewer with Clear button
- Reset counter button
