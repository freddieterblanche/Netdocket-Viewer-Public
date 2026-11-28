// Safe bridge between the renderer (the existing browser app) and the OS.
const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('ndNative', {
  isDesktopApp: true,
  platform: process.platform,
  // Open a File (obtained from a File System Access handle) in the OS default
  // app for its type, e.g. the default PDF app for a .pdf. Edits/comments made
  // there save back to the same file on disk.
  openFile: async (file) => {
    try {
      const p = webUtils.getPathForFile(file);
      if (!p) return { ok: false, reason: 'no-path' };
      return await ipcRenderer.invoke('nd-open-path', p);
    } catch (e) {
      return { ok: false, reason: String((e && e.message) || e) };
    }
  },
  // Open an absolute OS path. Used when a File carries no path (File System Access files).
  openPathAbsolute: (p) => ipcRenderer.invoke('nd-open-path', String(p || '')),
  // Native folder picker that returns the chosen folder's absolute path.
  pickFolderPath: (label) => ipcRenderer.invoke('nd-pick-folder', String(label || ''))
});
