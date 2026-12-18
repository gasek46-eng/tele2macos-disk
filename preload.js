'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('td', {
  getState: () => ipcRenderer.invoke('getState'),
  loginQR: () => ipcRenderer.invoke('loginQR'),
  sendCode: (phone) => ipcRenderer.invoke('sendCode', phone),
  signInPhone: (args) => ipcRenderer.invoke('signInPhone', args),
  logout: () => ipcRenderer.invoke('logout'),
  listDir: (dir) => ipcRenderer.invoke('listDir', dir),
  search: (q) => ipcRenderer.invoke('search', q),
  mkdir: (p) => ipcRenderer.invoke('mkdir', p),
  uploadFiles: (dir, filePaths) => ipcRenderer.invoke('uploadFiles', { dir, filePaths }),
  pickAndUpload: (dir) => ipcRenderer.invoke('pickAndUpload', dir),
  downloadFile: (p) => ipcRenderer.invoke('downloadFile', p),
  trash: (p) => ipcRenderer.invoke('trash', p),
  restore: (p) => ipcRenderer.invoke('restore', p),
  rename: (from, to) => ipcRenderer.invoke('rename', { from, to }),
  streamUrl: (p) => ipcRenderer.invoke('streamUrl', p),
  mount: () => ipcRenderer.invoke('mount'),
  unmount: () => ipcRenderer.invoke('unmount'),
  openFinder: () => ipcRenderer.invoke('openFinder'),
  setEncryption: (pw) => ipcRenderer.invoke('setEncryption', pw),
  clearCache: () => ipcRenderer.invoke('clearCache'),
  onState: (cb) => ipcRenderer.on('state', (_, s) => cb(s)),
  onQr: (cb) => ipcRenderer.on('qr', (_, dataUrl) => cb(dataUrl)),
  onLog: (cb) => ipcRenderer.on('log', (_, msg) => cb(msg)),
});
