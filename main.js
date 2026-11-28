// NetDockets Viewer - Electron main process
// Loads the renderer (the single-file app) in a desktop window and wires up
// auto-update from GitHub Releases via electron-updater.

const { app, BrowserWindow, shell, dialog, Menu, session, ipcMain } = require('electron');
const path = require('path');
const { autoUpdater } = require('electron-updater');

let mainWindow = null;

// Open a file on disk in the OS default app (e.g. the default PDF app), so the
// user can edit or comment and have it save back to the same file.
ipcMain.handle('nd-open-path', async (_e, p) => {
  try {
    const err = await shell.openPath(String(p || ''));
    return { ok: !err, reason: err || '' };
  } catch (e) {
    return { ok: false, reason: String((e && e.message) || e) };
  }
});

// Native folder picker, returns the chosen folder's absolute path (or '').
ipcMain.handle('nd-pick-folder', async (_e, label) => {
  try {
    const r = await dialog.showOpenDialog(mainWindow, {
      title: label ? ('Select the folder you opened in NetDockets: ' + label) : 'Select the folder you opened in NetDockets',
      properties: ['openDirectory']
    });
    return (r && !r.canceled && r.filePaths && r.filePaths[0]) ? r.filePaths[0] : '';
  } catch (e) {
    return '';
  }
});

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 1024,
    minHeight: 640,
    backgroundColor: '#F4F6F8',
    title: 'NetDockets Viewer',
    icon: path.join(__dirname, 'build', 'icon.ico'),
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      preload: path.join(__dirname, 'preload.js'),
      spellcheck: false
    }
  });

  // No application menu bar: this is a focused single-screen tool.
  Menu.setApplicationMenu(null);

  // Open maximized (fills the screen) by default.
  mainWindow.maximize();

  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  // Open any http/https link (e.g. support pages) in the OS browser, not in-app.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) { shell.openExternal(url); return { action: 'deny' }; }
    return { action: 'allow' };
  });

  mainWindow.on('closed', () => { mainWindow = null; });
}

app.whenReady().then(() => {
  // Allow opening folders that Chromium's File System Access layer would otherwise
  // block (Downloads and other protected Windows locations). The user picks the
  // folder in the native dialog, so honour that choice instead of refusing it.
  try {
    session.defaultSession.on('file-system-access-restricted', (e, details, callback) => {
      callback('allow');
    });
  } catch (_) { /* older runtimes lack this event; harmless */ }

  createWindow();

  // Check GitHub Releases for a newer version. Silent and harmless when offline
  // or when running an unpackaged dev build.
  try { autoUpdater.checkForUpdatesAndNotify(); } catch (_) { /* offline is fine */ }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

// ---- Auto-update behaviour ----
autoUpdater.autoDownload = true;          // fetch the update in the background
autoUpdater.autoInstallOnAppQuit = true;  // and install it on next quit if not restarted

autoUpdater.on('update-downloaded', (info) => {
  if (!mainWindow) return;
  dialog.showMessageBox(mainWindow, {
    type: 'info',
    buttons: ['Restart now', 'Later'],
    defaultId: 0,
    cancelId: 1,
    title: 'Update ready',
    message: 'A new version of NetDockets Viewer is ready (' + (info && info.version ? info.version : 'latest') + ').',
    detail: 'Restart to apply it. Your matter folders and their contents are not affected.'
  }).then((r) => {
    if (r.response === 0) { autoUpdater.quitAndInstall(); }
  });
});

autoUpdater.on('error', (err) => {
  // Never block the app on an update problem; just log it.
  console.warn('Auto-update error:', err == null ? 'unknown' : (err.message || err));
});
