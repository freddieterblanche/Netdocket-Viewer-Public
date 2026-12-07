// NetDockets Viewer - Electron main process
// Loads the renderer (the single-file app) in a desktop window and wires up
// auto-update from GitHub Releases via electron-updater.

const { app, BrowserWindow, shell, dialog, Menu, session, ipcMain, nativeImage, clipboard } = require('electron');
const path = require('path');
const fs = require('fs');
const { autoUpdater } = require('electron-updater');

let mainWindow = null;
let dragIcon = null;
// 1x1 transparent PNG, a guaranteed-valid fallback (startDrag requires a non-empty icon).
const FALLBACK_ICON = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
function getDragIcon() {
  if (dragIcon) return dragIcon;
  try {
    let img = nativeImage.createFromPath(path.join(__dirname, 'build', 'icon.ico'));
    if (img && !img.isEmpty()) { dragIcon = img.resize({ width: 48, height: 48 }); return dragIcon; }
  } catch (_) {}
  try { dragIcon = nativeImage.createFromDataURL(FALLBACK_ICON); } catch (_) {}
  return dragIcon;
}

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

// Open a file in the OS default app by writing a working copy to temp, launching
// it, and watching for the user's saves so they can be written back to the
// original. Avoids needing the (unavailable) real path of a File System Access file.
const ndWatches = new Map();
function ndReadWithRetry(fp, tries) {
  for (let i = 0; i < (tries || 5); i++) {
    try { return fs.readFileSync(fp); } catch (e) { /* file may be briefly locked while saving */ }
    const until = Date.now() + 150; while (Date.now() < until) { /* short spin */ }
  }
  return null;
}
// Print a file. PDFs print directly via a hidden window and the system print
// dialog; other types open in their default app so the user can print there.
ipcMain.handle('nd-print', async (_e, payload) => {
  try {
    const name = String((payload && payload.name) || 'file');
    const data = payload && payload.data;
    if (!data) return { ok: false, reason: 'no-data' };
    const dir = path.join(app.getPath('temp'), 'netdockets-print');
    fs.mkdirSync(dir, { recursive: true });
    const safe = name.replace(/[\\/:*?"<>|]+/g, '_');
    const fp = path.join(dir, Date.now().toString(36) + '__' + safe);
    fs.writeFileSync(fp, Buffer.from(data));
    if (!/\.pdf$/i.test(name)) {
      const err = await shell.openPath(fp);
      return err ? { ok: false, reason: err } : { ok: true, opened: true };
    }
    const w = new BrowserWindow({ show: false, webPreferences: { plugins: true } });
    try {
      await w.loadURL('file://' + fp.replace(/\\/g, '/'));
      await new Promise(r => setTimeout(r, 500));
      await new Promise((resolve) => {
        w.webContents.print({ silent: false, printBackground: true }, () => resolve());
      });
    } finally {
      try { if (!w.isDestroyed()) w.close(); } catch (_) {}
      try { fs.unlinkSync(fp); } catch (_) {}
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, reason: String((e && e.message) || e) };
  }
});

ipcMain.handle('nd-open-external', async (_e, payload) => {
  try {
    const name = String((payload && payload.name) || 'file');
    const data = payload && payload.data;
    if (!data) return { ok: false, reason: 'no-data' };
    const dir = path.join(app.getPath('temp'), 'netdockets-open');
    fs.mkdirSync(dir, { recursive: true });
    const token = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    const safe = name.replace(/[\\/:*?"<>|]+/g, '_');
    const fp = path.join(dir, token + '__' + safe);
    fs.writeFileSync(fp, Buffer.from(data));
    const err = await shell.openPath(fp);
    if (err) { try { fs.unlinkSync(fp); } catch (_) {} return { ok: false, reason: err }; }
    let last = 0; try { last = fs.statSync(fp).mtimeMs; } catch (_) {}
    let timer = null;
    const watcher = fs.watch(fp, () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        let st; try { st = fs.statSync(fp); } catch (_) { return; }
        if (st.mtimeMs === last) return;
        last = st.mtimeMs;
        const buf = ndReadWithRetry(fp, 6);
        if (buf && mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('nd-external-changed', { token: token, name: name, data: new Uint8Array(buf) });
        }
      }, 500);
    });
    ndWatches.set(token, { watcher: watcher, fp: fp });
    return { ok: true, token: token };
  } catch (e) {
    return { ok: false, reason: String((e && e.message) || e) };
  }
});
app.on('before-quit', () => {
  for (const rec of ndWatches.values()) {
    try { rec.watcher.close(); } catch (_) {}
    try { fs.unlinkSync(rec.fp); } catch (_) {}
  }
  ndWatches.clear();
  for (const fp of ndDragFiles) { try { fs.unlinkSync(fp); } catch (_) {} }
  ndDragFiles.clear();
});

// --- Native drag-out: stage a real file, then start an OS drag so the user can
// drop it into other apps (Claude, Explorer, email) exactly like from Explorer.
const ndDragFiles = new Set();
ipcMain.handle('nd-stage-drag', async (_e, payload) => {
  try {
    const name = String((payload && payload.name) || 'file');
    const data = payload && payload.data;
    if (!data) return { ok: false };
    const dir = path.join(app.getPath('temp'), 'netdockets-drag');
    fs.mkdirSync(dir, { recursive: true });
    const safe = name.replace(/[\\/:*?"<>|]+/g, '_');
    const fp = path.join(dir, safe);
    fs.writeFileSync(fp, Buffer.from(data));
    ndDragFiles.add(fp);
    return { ok: true, path: fp };
  } catch (e) {
    return { ok: false, reason: String((e && e.message) || e) };
  }
});
ipcMain.handle('nd-copy-text', (_e, text) => { try { clipboard.writeText(String(text || '')); return { ok: true }; } catch (e) { return { ok: false }; } });

ipcMain.on('nd-start-drag', (e, filePath) => {
  try {
    if (!filePath || !fs.existsSync(filePath)) return;
    const icon = getDragIcon();
    if (!icon) return;
    e.sender.startDrag({ file: filePath, icon: icon });
  } catch (_) { /* drag not possible right now */ }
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

function sendUpdateStatus(state, extra) {
  try {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('nd-update-status', Object.assign({ state: state }, extra || {}));
    }
  } catch (_) { /* window gone */ }
}

autoUpdater.on('checking-for-update', () => sendUpdateStatus('checking'));
autoUpdater.on('update-available', (info) => sendUpdateStatus('available', { version: info && info.version }));
autoUpdater.on('update-not-available', () => sendUpdateStatus('none'));
autoUpdater.on('download-progress', (p) => sendUpdateStatus('downloading', { percent: Math.round((p && p.percent) || 0) }));

autoUpdater.on('update-downloaded', (info) => {
  sendUpdateStatus('downloaded', { version: info && info.version });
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
  sendUpdateStatus('error', { message: String((err && err.message) || err || 'unknown') });
  console.warn('Auto-update error:', err == null ? 'unknown' : (err.message || err));
});

// Manual update controls, driven from the renderer's "Check for updates" button.
ipcMain.handle('nd-check-update', async () => {
  try { await autoUpdater.checkForUpdates(); return { ok: true }; }
  catch (e) { sendUpdateStatus('error', { message: String((e && e.message) || e) }); return { ok: false, reason: String((e && e.message) || e) }; }
});
ipcMain.handle('nd-install-update', () => { try { autoUpdater.quitAndInstall(); } catch (_) {} return { ok: true }; });
ipcMain.handle('nd-app-version', () => app.getVersion());
