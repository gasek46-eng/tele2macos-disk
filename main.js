'use strict';
const { app, BrowserWindow, Tray, Menu, ipcMain, dialog, shell, nativeImage } = require('electron');
const fs = require('fs');
const path = require('path');
const { TeleEngine } = require('./src/engine');
const { DriveServer, guessMime } = require('./src/server');
const { MacMounter } = require('./src/mounter');
const { checkGithubUpdate } = require('./src/updater');
const { CloudSync } = require('./src/clouds');
const { FolderWatcher } = require('./src/watcher');

let win = null;
let tray = null;
let engine = null;
let server = null;
let mounter = null;
let clouds = null;
let watcher = null;

function send(ch, data) {
  if (win && !win.isDestroyed()) win.webContents.send(ch, data);
}

function log(...args) {
  const line = args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ');
  console.log('[TeleDrive]', line);
  send('log', line);
}

function fullState() {
  return {
    ...(engine ? engine.getState() : { status: 'disconnected' }),
    mounted: !!(mounter && mounter.mounted),
    mountPoint: mounter ? mounter.mountPoint : '',
    serverPort: server ? server.port : 0,
    autoLaunch: app.getLoginItemSettings().openAtLogin,
  };
}

function updateTray() {
  if (!tray) return;
  const st = fullState();
  const active = (st.transfers || []).filter((t) => t.status === 'uploading');
  if (active.length) {
    const bps = active.reduce((s, t) => s + (t.speedBps || 0), 0);
    tray.setTitle(` ↑ ${(bps / 1048576).toFixed(1)} MB/s`);
  } else {
    tray.setTitle('');
  }
  const menu = Menu.buildFromTemplate([
    { label: st.user ? `TeleDrive (${st.user.name})` : 'TeleDrive', enabled: false },
    { type: 'separator' },
    st.mounted
      ? { label: 'Open in Finder', click: () => shell.openPath(st.mountPoint) }
      : { label: 'Mount in Finder', enabled: st.status === 'connected', click: () => doMount().catch(() => {}) },
    ...(st.mounted ? [{ label: 'Unmount Drive', click: () => doUnmount() }] : []),
    { label: 'Show TeleDrive Window', click: () => { if (win) { win.show(); win.focus(); } } },
    { type: 'separator' },
    { label: 'Quit', click: () => app.quit() },
  ]);
  tray.setContextMenu(menu);
}

async function doMount() {
  if (!server.port) await server.start();
  await mounter.mount({ port: server.port, token: server.token, cacheSizeGB: engine.config.cacheSizeGB || 5 });
  send('state', fullState());
  updateTray();
}

async function doUnmount() {
  if (mounter) await mounter.unmount();
  send('state', fullState());
  updateTray();
}

function createWindow() {
  win = new BrowserWindow({
    width: 980,
    height: 660,
    minWidth: 420,
    minHeight: 460,
    titleBarStyle: 'hiddenInset',
    vibrancy: 'under-window',
    visualEffectState: 'active',
    backgroundColor: '#111318',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.on('close', (e) => {
    if (!app.isQuitting) { e.preventDefault(); win.hide(); }
  });
}

app.whenReady().then(async () => {
  const dataDir = path.join(app.getPath('userData'), 'data');
  const rclonePath = app.isPackaged
    ? path.join(process.resourcesPath, 'vendor', 'rclone')
    : path.join(__dirname, 'vendor', 'rclone');

  engine = new TeleEngine({ dataDir, log });
  server = new DriveServer(engine, log);
  mounter = new MacMounter({ rclonePath, cacheDir: path.join(dataDir, 'rclone-cache'), log });
  clouds = new CloudSync({ rclonePath, dataDir, log });
  watcher = new FolderWatcher({ engine, guessMime, log });
  if (engine.config.watchDir) watcher.start(engine.config.watchDir);

  engine.on('state', () => { send('state', fullState()); updateTray(); });

  const iconImg = nativeImage.createFromPath(path.join(__dirname, 'assets', 'icon.png')).resize({ width: 18, height: 18 });
  tray = new Tray(iconImg);
  tray.setToolTip('TeleDrive');
  tray.on('click', () => { if (win) { win.show(); win.focus(); } });

  createWindow();
  updateTray();

  await server.start();
  const ok = await engine.init().catch((e) => { log('Init error:', e.message); return false; });
  if (ok && engine.config.autoMount) doMount().catch((e) => log('Auto-mount skipped:', e.message));
  checkGithubUpdate(app.getVersion()).then((u) => { if (u.hasUpdate) send('updateAvailable', u); });
});

app.on('before-quit', async () => {
  app.isQuitting = true;
  if (mounter) await mounter.unmount().catch(() => {});
  if (server) server.stop();
});

app.on('activate', () => { if (win) win.show(); });

let pending2faResolve = null;

function finishAuth(session) {
  engine.saveConfig({ sessionString: session });
  engine.status = 'connected';
  send('state', fullState());
  updateTray();
  engine.tg.ensureChannel()
    .then(() => engine.pullRemoteIndex())
    .then(() => engine.syncFromTelegram())
    .then(() => { send('state', fullState()); updateTray(); })
    .catch((e) => log('Post-auth sync:', e.message));
}

// IPC
ipcMain.handle('getState', () => fullState());
ipcMain.handle('submit2fa', (_, pw) => {
  if (pending2faResolve) {
    const r = pending2faResolve;
    pending2faResolve = null;
    r(pw || '');
  }
});
ipcMain.handle('loginQR', async () => {
  const session = await engine.tg.loginQR(
    (qr) => send('qr', qr),
    (hint) => new Promise((resolve) => {
      pending2faResolve = resolve;
      send('need2fa', hint || '');
    })
  );
  finishAuth(session);
  return true;
});
ipcMain.handle('sendCode', (_, phone) => engine.tg.sendCode(phone));
ipcMain.handle('signInPhone', async (_, { phone, phoneCodeHash, code, password }) => {
  const session = await engine.tg.signInPhone(phone, phoneCodeHash, code, password);
  finishAuth(session);
  return true;
});
ipcMain.handle('logout', async () => {
  await doUnmount();
  engine.saveConfig({ sessionString: '' });
  engine.status = 'auth_required';
  send('state', fullState());
  updateTray();
});
ipcMain.handle('listDir', (_, dir) => engine.index.list(dir || '/'));
ipcMain.handle('search', (_, q) => engine.index.search(q));
ipcMain.handle('mkdir', (_, p) => { engine.index.mkdir(p); engine.scheduleIndexBackup(); send('state', fullState()); });
ipcMain.handle('uploadFiles', async (_, { dir, filePaths }) => {
  const base = dir === '/' ? '' : dir;
  for (const fp of filePaths) {
    if (!fs.existsSync(fp) || fs.statSync(fp).isDirectory()) continue;
    await engine.uploadFilePath(`${base}/${path.basename(fp)}`, fp, guessMime(fp));
  }
  return true;
});
ipcMain.handle('pickAndUpload', async (_, dir) => {
  const res = await dialog.showOpenDialog(win, { properties: ['openFile', 'multiSelections'] });
  if (res.canceled) return false;
  const base = dir === '/' ? '' : dir;
  for (const fp of res.filePaths) {
    await engine.uploadFilePath(`${base}/${path.basename(fp)}`, fp, guessMime(fp));
  }
  return true;
});
ipcMain.handle('downloadFile', async (_, vPath) => {
  const entry = engine.index.get(vPath);
  if (!entry) throw new Error('Not found');
  const res = await dialog.showSaveDialog(win, { defaultPath: path.basename(vPath) });
  if (res.canceled) return false;
  const buf = await engine.readRange(vPath, 0, entry.size - 1);
  fs.writeFileSync(res.filePath, buf);
  return true;
});
ipcMain.handle('trash', (_, p) => {
  const res = engine.index.trash(p);
  if (Array.isArray(res) && res.length) engine.tg.deleteChunks(res).catch(() => {});
  engine.scheduleIndexBackup();
  send('state', fullState());
});
ipcMain.handle('restore', (_, p) => { engine.index.restore(p); engine.scheduleIndexBackup(); send('state', fullState()); });
ipcMain.handle('rename', (_, { from, to }) => { engine.index.move(from, to); engine.scheduleIndexBackup(); send('state', fullState()); });
ipcMain.handle('streamUrl', (_, p) => `http://127.0.0.1:${server.port}/stream?path=${encodeURIComponent(p)}&token=${server.token}`);
ipcMain.handle('mount', () => doMount());
ipcMain.handle('unmount', () => doUnmount());
ipcMain.handle('openFinder', () => { if (mounter && mounter.mounted) shell.openPath(mounter.mountPoint); });
ipcMain.handle('setEncryption', (_, pw) => { engine.setEncryptionPassword(pw); send('state', fullState()); });
ipcMain.handle('setNativeFiles', (_, v) => { engine.setNativeFiles(v); send('state', fullState()); });
ipcMain.handle('setAutoLaunch', (_, v) => { app.setLoginItemSettings({ openAtLogin: !!v }); send('state', fullState()); });
ipcMain.handle('clearCache', () => { engine.cache.clear(); send('state', fullState()); });
ipcMain.handle('checkUpdate', () => checkGithubUpdate(app.getVersion()));
ipcMain.handle('openExternal', (_, url) => { if (/^https:\/\//.test(url)) shell.openExternal(url); });
ipcMain.handle('cloudStatus', () => clouds.getStatus());
ipcMain.handle('cloudAuth', (_, kind) => clouds.authorize(kind));
ipcMain.handle('cloudDisconnect', (_, kind) => { clouds.removeRemote(kind); return clouds.getStatus(); });
ipcMain.handle('cloudList', (_, { kind, path: p }) => clouds.listRemote(kind, p));
ipcMain.handle('cloudTransfer', async (_, opts) => {
  if (!server.port) await server.start();
  return clouds.transfer({ ...opts, port: server.port, token: server.token }, (line) => send('cloudLog', line));
});
ipcMain.handle('cloudCancel', () => clouds.cancel());
ipcMain.handle('listTopics', () => engine.tg.listTopics());
ipcMain.handle('syncTelegram', () => engine.syncFromTelegram());
ipcMain.handle('createTopic', async (_, title) => {
  const t = await engine.tg.createTopic(title);
  engine.index.mkdir('/' + t.title);
  engine.scheduleIndexBackup();
  send('state', fullState());
  return t;
});
ipcMain.handle('pickWatchDir', async () => {
  const res = await dialog.showOpenDialog(win, { properties: ['openDirectory'] });
  if (res.canceled || !res.filePaths[0]) return null;
  const dir = res.filePaths[0];
  engine.saveConfig({ watchDir: dir });
  watcher.start(dir);
  send('state', fullState());
  return dir;
});
ipcMain.handle('clearWatchDir', () => {
  engine.saveConfig({ watchDir: '' });
  watcher.stop();
  send('state', fullState());
});
