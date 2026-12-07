const { app, BrowserWindow, dialog, Menu, net, protocol } = require('electron');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const scheme = 'yellowplayer';
const indexUrl = `${scheme}://app/index.html`;
const playerRoot = path.join(__dirname, '../dist');
const mediaInput = '#yellow-player-media-input';
const pendingFiles = [];
let mainWindow;
let openTimer;
let opening = false;

protocol.registerSchemesAsPrivileged([{
  scheme,
  privileges: { standard: true, secure: true, supportFetchAPI: true, allowServiceWorkers: true, stream: true },
}]);

app.on('open-file', (event, file) => {
  event.preventDefault();
  pendingFiles.push(file);
  if (app.isReady()) {
    showPlayer();
    scheduleOpen();
  }
});

function showPlayer() {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
    return;
  }

  const window = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 650,
    minHeight: 500,
    backgroundColor: '#151617',
    title: 'Yellow Player',
    webPreferences: {
      autoplayPolicy: 'no-user-gesture-required',
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  mainWindow = window;
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event, url) => {
    if (url !== indexUrl) event.preventDefault();
  });
  window.webContents.on('did-finish-load', scheduleOpen);
  window.on('closed', () => { mainWindow = undefined; });
  window.loadURL(indexUrl).catch(error => {
    if (!window.isDestroyed()) dialog.showErrorBox('Yellow Player could not start', error.message);
  });
}

function scheduleOpen() {
  clearTimeout(openTimer);
  openTimer = setTimeout(openPendingFiles, 60);
}

async function openPendingFiles() {
  const contents = mainWindow?.webContents;
  if (opening || !pendingFiles.length || contents?.getURL() !== indexUrl || contents.isLoadingMainFrame()) return;

  opening = true;
  const files = pendingFiles.splice(0);
  const debuggerClient = contents.debugger;
  let attached = false;
  try {
    // Let Chromium create its own disk-backed File objects for playback and subtitle extraction.
    await contents.executeJavaScript(`new Promise((resolve, reject) => {
      const selector = ${JSON.stringify(mediaInput)};
      if (document.querySelector(selector)) { resolve(); return; }
      const observer = new MutationObserver(() => {
        if (!document.querySelector(selector)) return;
        observer.disconnect();
        clearTimeout(timeout);
        resolve();
      });
      observer.observe(document.documentElement, { childList: true, subtree: true });
      const timeout = setTimeout(() => {
        observer.disconnect();
        reject(new Error('The player did not finish loading.'));
      }, 5000);
    })`);
    debuggerClient.attach();
    attached = true;
    const { root } = await debuggerClient.sendCommand('DOM.getDocument');
    const { nodeId } = await debuggerClient.sendCommand('DOM.querySelector', {
      nodeId: root.nodeId,
      selector: mediaInput,
    });
    await debuggerClient.sendCommand('DOM.setFileInputFiles', { nodeId, files });
  } catch (error) {
    if (!contents.isDestroyed()) dialog.showErrorBox('Could not open media', error.message);
  } finally {
    if (attached && !contents.isDestroyed() && debuggerClient.isAttached()) debuggerClient.detach();
    opening = false;
    if (pendingFiles.length) scheduleOpen();
  }
}

app.whenReady().then(() => {
  const contentPolicy = [
    "default-src 'self'",
    "script-src 'self' 'wasm-unsafe-eval'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' blob: data:",
    "media-src 'self' blob: https: http:",
    "connect-src 'self' blob: https: http:",
    "worker-src 'self' blob:",
    "font-src 'self' blob: data:",
    "object-src 'none'",
    "frame-src 'none'",
  ].join('; ');
  protocol.handle(scheme, async request => {
    const url = new URL(request.url);
    const file = path.resolve(playerRoot, `.${decodeURIComponent(url.pathname)}`);
    if (url.host !== 'app' || !file.startsWith(playerRoot + path.sep)) {
      return new Response(null, { status: 404 });
    }

    const response = await net.fetch(pathToFileURL(file).href);
    const headers = new Headers(response.headers);
    headers.set('Content-Security-Policy', contentPolicy);
    return new Response(response.body, { status: response.status, headers });
  });

  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { role: 'appMenu' },
    {
      label: 'File',
      submenu: [{
        label: 'Open File…',
        accelerator: 'Command+O',
        click: () => {
          showPlayer();
          const contents = mainWindow.webContents;
          function chooseFile() {
            void contents.executeJavaScript(
              `document.querySelector(${JSON.stringify(mediaInput)})?.click()`, true,
            ).catch(() => {});
          }
          if (contents.isLoadingMainFrame()) contents.once('did-finish-load', chooseFile);
          else chooseFile();
        },
      }, { role: 'close' }],
    },
    { role: 'editMenu' },
    { role: 'windowMenu' },
  ]));
  showPlayer();
});

app.on('activate', showPlayer);
