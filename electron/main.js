const { app, BrowserWindow, ipcMain, session, shell, webFrameMain } = require('electron');
const fs = require('fs/promises');
const path = require('path');
const { createOpenCloudServer } = require('./server');

const APP_DIR = app.getAppPath();
const LOCAL_HOST = '127.0.0.1';
const LOCAL_PORT = Number(process.env.OPENCLOUD_ELECTRON_PORT || 38475);
const UI_ZOOM_FACTOR = Number(process.env.OPENCLOUD_UI_ZOOM_FACTOR || 1.25);

/* Hosts the Electron app is allowed to open (everything else = deny) */
const ALLOWED_HOSTS = new Set([
  'localhost', '127.0.0.1',
  'vidsrc.cc', 'vsembed.ru', 'cloudorchestranova.com', 'stellarconductornexus.com', 'vidsrc.me', 'vidsrc.to',
  'moviesapi.club', 'embedmaster.link', 'embdmstrplayer.com',
  'vixsrc.to', 'moviesapi.to', 'vidsrc.sh', 'vidfast.pro', 'vidfast.vc',
  'vidlink.pro', 'player.moviesapi.vip',
  'cinesrc.st', 'a.cineflix.st', 'a2.cineflix.st', 'fembox.aether.bar',
  '1414.hexa.su', 'play.xpass.top', 'vidlux.top', 'vidlux.xyz', 'vidlux.online', 'vidsrc.mov',
  'vidzee.wtf', 'player.vidzee.wtf', 'vidnest.fun', 'player.vidplus.to', 'player.smashy.stream',
  'rivestream.net', 'spencerdevs.xyz', 'www.2embed.cc', 'www.2embed.skin', 'vidsrcme.ru',
  'vidsrc-me.ru', 'vidsrc-embed.ru', 'vsrc.su', 'multiembed.mov', 'movish.to',
  'vidcore.liveblog365.com', 'ji1pfnerysxkina0.fstream.app',
  'image.tmdb.org', 'www.themoviedb.org', 'api.themoviedb.org', 'www.omdbapi.com',
]);

function isAppUrl(urlStr) {
  try {
    const parsed = new URL(urlStr);
    return parsed.protocol === 'http:' && (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1');
  } catch {
    return false;
  }
}

function shouldAllowUrl(urlStr) {
  try {
    const parsed = new URL(urlStr);
    if (isAppUrl(urlStr)) return true;
    if (parsed.protocol === 'https:' && ALLOWED_HOSTS.has(parsed.hostname)) return true;
    return false;
  } catch {
    return false;
  }
}

let mainWindow = null;
let localServer = null;
let localServerPort = null;

const SESSION_FILE = path.join(app.getPath('userData'), 'supabase-session.json');

async function loadSavedSession() {
  try {
    const raw = await fs.readFile(SESSION_FILE, 'utf8');
    return JSON.parse(raw);
  } catch (e) {
    return null;
  }
}

async function saveSessionToDisk(data) {
  try {
    await fs.writeFile(SESSION_FILE, JSON.stringify(data, null, 2), { mode: 0o600 });
  } catch (e) {
    console.error('[Session] Failed to save session:', e.message);
  }
}

function registerDesktopBridge() {
  ipcMain.handle('opencloud:export-migration', async (_event, payload) => {
    if (!payload || payload.version !== 1 || typeof payload.storage !== 'object') {
      throw new Error('Invalid Open Cloud migration payload');
    }
    const safeStorage = {};
    for (const [key, value] of Object.entries(payload.storage)) {
      if (typeof key !== 'string' || typeof value !== 'string') continue;
      if (key === 'oc_is_admin' || key.startsWith('sb-')) continue;
      safeStorage[key.slice(0, 256)] = value;
    }
    const migration = {
      version: 1,
      exportedAt: new Date().toISOString(),
      storage: safeStorage
    };
    const destination = path.join(app.getPath('userData'), 'tauri-migration-v1.json');
    const temporary = `${destination}.tmp`;
    const serialized = JSON.stringify(migration, null, 2);
    if (Buffer.byteLength(serialized, 'utf8') > 15 * 1024 * 1024) {
      throw new Error('Migration payload is larger than 15 MB');
    }
    await fs.mkdir(path.dirname(destination), { recursive: true });
    await fs.writeFile(temporary, serialized, { encoding: 'utf8', mode: 0o600 });
    await fs.rename(temporary, destination);
    return { path: destination };
  });

  ipcMain.handle('opencloud:save-session', async (_event, data) => {
    await saveSessionToDisk(data);
    return true;
  });

  ipcMain.handle('opencloud:load-session', async () => {
    return loadSavedSession();
  });

  ipcMain.handle('opencloud:open-external', async (_event, url) => {
    const parsed = new URL(String(url));
    const espnClip = parsed.hostname === 'www.espn.com' && /^\/video\/clip\/_\/id\/\d+(?:\/|$)/.test(parsed.pathname);
    const espnReplay = parsed.hostname === 'www.espn.com' &&
      /^\/watch\/player\/_\/(?:eventCalendarId\/\d{1,20}|id\/[a-f0-9-]{36})\/?$/i.test(parsed.pathname);
    const { isSportsGuideUrl } = await import('../js/sports-catalog.js');
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port ||
        (!['www.themoviedb.org', 'github.com'].includes(parsed.hostname) && !espnClip && !espnReplay &&
          parsed.href !== 'https://www.febbox.com/console' && !isSportsGuideUrl(parsed.href))) {
      throw new Error('External URL is outside the Open Cloud allowlist');
    }
    await shell.openExternal(parsed.toString());
  });
}

/* ── 1. Start Node.js HTTP server (in-process, no external Python) ── */
async function startServer() {
  const server = createOpenCloudServer({ baseDir: APP_DIR, host: LOCAL_HOST, port: LOCAL_PORT });
  const started = await server.listen();
  localServer = started;
  localServerPort = started.port;
  return started.port;
}

/* ── 2. Renderer-side injection ── */
function injectBlocker(win) {
  if (!win || win.isDestroyed()) return;
  win.webContents.executeJavaScript(`
    (function() {
      if (window.__electronBlockerInstalled) return;
      window.__electronBlockerInstalled = true;
      const _origOpen = window.open;
      window.open = function(url, target) {
        if (target === '_blank' || target === '_new' || target === 'popup' || !target) {
          console.log('[RendererBlocker] BLOCKED window.open:', url);
          return null;
        }
        return _origOpen.apply(window, arguments);
      };
    })();
  `).catch(() => {});
}

/* ── 3. Create main window ── */
async function createMainWindow(port) {
  const url = `http://${LOCAL_HOST}:${port}`;
  const uiZoomFactor = Number.isFinite(UI_ZOOM_FACTOR) && UI_ZOOM_FACTOR > 0
    ? UI_ZOOM_FACTOR
    : 1.25;

  mainWindow = new BrowserWindow({
    width: 1480, height: 920, minWidth: 1024, minHeight: 640,
    title: 'Open Cloud', backgroundColor: '#000000',
    autoHideMenuBar: true,
    icon: path.join(APP_DIR, process.platform === 'win32' ? 'icon.ico' : (process.platform === 'darwin' ? 'icon.icns' : 'icon.png')),
    webPreferences: {
      nodeIntegration: false, contextIsolation: true,
      preload: path.join(__dirname, 'preload.js'),
      sandbox: true, webSecurity: true, allowRunningInsecureContent: false,
      devTools: !app.isPackaged,
      // Scale content like Spotify without altering the native Wayland surface.
      zoomFactor: uiZoomFactor
    },
    show: false
  });

  /* 1️⃣  Block popups / new windows */
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    console.log('[ElectronBlocker] BLOCKED popup:', url);
    return { action: 'deny' };
  });

  /* 2️⃣  Never let a provider replace the OpenCloud application frame. */
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!isAppUrl(url)) {
      console.log('[ElectronBlocker] BLOCKED top-level navigation:', url);
      event.preventDefault();
    }
  });

  /* 3️⃣  Block iframe redirects to untrusted hosts */
  mainWindow.webContents.on('will-frame-navigate', (details) => {
    if (details.frame === mainWindow.webContents.mainFrame) return;
    const internalFrameUrl = /^(about:blank|data:|blob:)/.test(details.url);
    if (!internalFrameUrl && !shouldAllowUrl(details.url)) {
      console.log('[ElectronBlocker] BLOCKED iframe nav:', details.url);
      details.preventDefault();
    }
  });

  /* 4️⃣  Block beforeunload traps */
  mainWindow.webContents.on('will-prevent-unload', (event) => {
    event.preventDefault();
    console.log('[ElectronBlocker] BLOCKED beforeunload trap');
  });

  /* 5️⃣  Inject JS-level protections on every dom-ready */
  mainWindow.webContents.on('dom-ready', () => injectBlocker(mainWindow));
  mainWindow.webContents.on('did-frame-finish-load', (_event, isMainFrame, processId, routingId) => {
    if (isMainFrame) return;
    const frame = webFrameMain.fromId(processId, routingId);
    if (!frame || !/^https:\/\/cinesrc\.st\/embed\/(movie|tv)\//.test(frame.url)) return;
    void fs.readFile(path.join(APP_DIR, 'js', 'native-audio.js'), 'utf8')
      .then(script => frame.executeJavaScript(script))
      .catch(error => console.warn('[Player] Could not select audio:', error.message));
    if (!frame.url.startsWith('https://cinesrc.st/embed/movie/')) return;
    void fs.readFile(path.join(APP_DIR, 'js', 'native-movie-controls.js'), 'utf8')
      .then(script => frame.executeJavaScript(script))
      .catch(error => console.warn('[Player] Could not apply movie controls:', error.message));
  });

  mainWindow.setMenu(null);
  mainWindow.removeMenu();
  if (process.platform === 'linux') mainWindow.maximize();

  // Restore Supabase session before the page loads so auth persists
  const savedSession = await loadSavedSession();
  if (savedSession && typeof savedSession === 'object') {
    const injectScript = Object.entries(savedSession)
      .map(([k, v]) => `localStorage.setItem(${JSON.stringify(k)}, ${JSON.stringify(v)});`)
      .join('');
    mainWindow.webContents.on('did-start-loading', () => {
      try {
        mainWindow.webContents.executeJavaScript(injectScript, true);
      } catch (e) {
        console.error('[Session] inject failed:', e.message);
      }
    });
  }

  mainWindow.loadURL(url);

  mainWindow.once('ready-to-show', () => { mainWindow.show(); mainWindow.focus(); });
  mainWindow.on('closed', () => { mainWindow = null; });
}

/* ── 4. App lifecycle ── */
app.whenReady().then(async () => {
  try {
    session.defaultSession.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false));
    session.defaultSession.setPermissionCheckHandler(() => false);
    registerDesktopBridge();
    const port = await startServer();
    createMainWindow(port);
  } catch (err) {
    console.error('Failed to start:', err.message);
    app.quit();
  }
});

app.on('window-all-closed', () => {
  app.quit();
});

app.on('before-quit', async () => {
  if (localServer) {
    try {
      await localServer.close();
    } catch (error) {
      console.error('Failed to stop local server:', error.message);
    }
    localServer = null;
    localServerPort = null;
  }
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    if (localServerPort) createMainWindow(localServerPort);
  }
});
