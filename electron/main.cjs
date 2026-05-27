// Electron main process — spawns the Node server, opens a window
const { app, BrowserWindow, Menu, shell, dialog } = require('electron');
const { spawn } = require('child_process');
const path = require('path');
const http = require('http');
const net = require('net');
const fs = require('fs');

let serverProc = null;
let mainWindow = null;
let serverPort = 0;

function findFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const port = srv.address().port;
      srv.close(() => resolve(port));
    });
  });
}

function waitForServer(port, timeoutMs = 10000) {
  const url = `http://127.0.0.1:${port}/api/health`;
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const tick = () => {
      const req = http.get(url, (res) => {
        res.resume();
        if (res.statusCode === 200) return resolve();
        retry();
      });
      req.on('error', retry);
      req.setTimeout(500, () => req.destroy());
    };
    const retry = () => {
      if (Date.now() - start > timeoutMs) return reject(new Error('Server did not start in time'));
      setTimeout(tick, 150);
    };
    tick();
  });
}

function resolveServerEntry() {
  // When running from source: electron/../server.js
  // When packaged by electron-builder (asar): app/server.js
  const candidates = [
    path.join(__dirname, '..', 'server.js'),
    path.join(process.resourcesPath || '', 'app.asar', 'server.js'),
    path.join(process.resourcesPath || '', 'app', 'server.js'),
  ];
  for (const c of candidates) {
    try { if (fs.existsSync(c)) return c; } catch {}
  }
  return candidates[0];
}

async function startServer() {
  serverPort = await findFreePort();
  const entry = resolveServerEntry();
  const env = { ...process.env, PORT: String(serverPort), OPEN_BROWSER: '0' };

  // Use Electron's bundled Node (process.execPath) with ELECTRON_RUN_AS_NODE
  serverProc = spawn(process.execPath, [entry], {
    env: { ...env, ELECTRON_RUN_AS_NODE: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  serverProc.stdout.on('data', (b) => process.stdout.write('[server] ' + b));
  serverProc.stderr.on('data', (b) => process.stderr.write('[server!] ' + b));
  serverProc.on('exit', (code) => {
    serverProc = null;
    if (mainWindow) {
      dialog.showErrorBox('Server stopped', `The session server exited (code ${code}).`);
    }
  });

  await waitForServer(serverPort);
}

function buildMenu() {
  const isMac = process.platform === 'darwin';
  const template = [
    ...(isMac ? [{ role: 'appMenu' }] : []),
    {
      label: 'File',
      submenu: [
        { label: 'Reload', accelerator: 'CmdOrCtrl+R', click: () => mainWindow?.reload() },
        { type: 'separator' },
        { role: isMac ? 'close' : 'quit' },
      ],
    },
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [
        { role: 'togglefullscreen' },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
      ],
    },
    {
      role: 'help',
      submenu: [
        {
          label: 'Open data folder',
          click: () => shell.openPath(path.join(process.env.LOCALAPPDATA || '', 'copilot-sessions')),
        },
        {
          label: 'About',
          click: () => dialog.showMessageBox({
            type: 'info',
            title: 'Copilot Sessions',
            message: 'Copilot Sessions',
            detail: 'Local browser for VS Code Copilot Chat history.\nLocal-only · No telemetry · MIT.',
          }),
        },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

async function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 900,
    minHeight: 600,
    backgroundColor: '#0d1117',
    title: 'Copilot Sessions',
    autoHideMenuBar: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.on('closed', () => { mainWindow = null; });
  // Open external links in the default browser, never inside the app
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });

  await mainWindow.loadURL(`http://127.0.0.1:${serverPort}/`);
}

app.whenReady().then(async () => {
  buildMenu();
  try {
    await startServer();
    await createWindow();
  } catch (err) {
    dialog.showErrorBox('Failed to start', String(err));
    app.quit();
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('will-quit', () => {
  if (serverProc && !serverProc.killed) {
    try { serverProc.kill(); } catch {}
  }
});
