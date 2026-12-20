'use strict';
const $ = (id) => document.getElementById(id);

let curDir = '/';
let phoneCodeHash = '';
let state = {};
let lastAuth = false;
let lastFileCount = -1;
let lang = localStorage.getItem('td_lang') || (navigator.language.startsWith('ru') ? 'ru' : 'en');

const I18N = {
  en: {
    authTitle: 'Sign in to Telegram', authSub: 'Unlimited encrypted cloud drive backed by your private Telegram channel.',
    genQr: 'Generate QR Code', submit2fa: 'Submit 2FA', sendCode: 'Send Code', signIn: 'Sign In',
    allFiles: 'All Files', trash: 'Trash', cloudsTab: 'Clouds (Sync)', topicsTitle: 'Group Topics', finderMount: 'Finder Mount', open: 'Open',
    connect: 'Connect', disconnect: 'Disconnect', cloudTransfer: 'Cloud Transfer', startTransfer: 'Start', stop: 'Stop',
    e2eeTitle: 'E2EE & Format', applyKey: 'Apply Key', nativeTg: 'Readable in Telegram (<2GB, no E2EE)',
    storageCache: 'Storage & Cache', clearCache: 'Clear Cache', checkUpdate: 'Updates', signOut: 'Sign Out',
    watchTitle: 'Auto-Backup', pickFolder: 'Folder', tipWatch: 'Watches a local folder and uploads new files to /Watch after 4s idle.',
    newFolder: '+ Folder', upload: 'Upload', searchPh: 'Instant search...', encPh: 'Set / change password',
    emptyDir: 'Empty folder — drop files here to upload', save: 'Save', rename: 'Rename', restore: 'Restore', del: 'Delete', toTrash: 'Trash',
    mount: 'Mount', unmount: 'Unmount', mountedAt: 'Mounted at', notMounted: 'Not mounted', autoLaunch: 'Launch at Login',
    encOn: 'Enabled (AES-256-GCM)', encOff: 'Disabled', signInReq: 'Sign in required', connected: 'Connected',
    tipMount: 'Mounts your Telegram drive as ~/TeleDrive in Finder via macOS built-in NFS (no macFUSE needed).',
    tipE2ee: 'Encrypts chunks locally with AES-256-GCM. Leave password empty to disable. Readable mode uploads <2GB files unencrypted with original names.',
    tipCache: 'Local LRU disk cache speeds up streaming and repeat reads. Clearing cache does not delete files from Telegram.',
  },
  ru: {
    authTitle: 'Вход в Telegram', authSub: 'Безлимитное зашифрованное облако на базе вашего приватного канала Telegram.',
    genQr: 'Создать QR-код', submit2fa: 'Подтвердить 2FA', sendCode: 'Отправить код', signIn: 'Войти',
    allFiles: 'Все файлы', trash: 'Корзина', cloudsTab: 'Облака (Перенос)', topicsTitle: 'Разделы группы', finderMount: 'Диск в Finder', open: 'Открыть',
    connect: 'Подключить', disconnect: 'Отключить', cloudTransfer: 'Перенос между облаками', startTransfer: 'Старт', stop: 'Стоп',
    e2eeTitle: 'Шифрование и формат', applyKey: 'Применить ключ', nativeTg: 'Читаемо в Telegram (<2 ГБ, без E2EE)',
    storageCache: 'Хранилище и кэш', clearCache: 'Очистить кэш', checkUpdate: 'Обновления', signOut: 'Выйти',
    watchTitle: 'Автобэкап папки', pickFolder: 'Папка', tipWatch: 'Следит за выбранной папкой и отправляет новые файлы в /Watch через 4 сек после сохранения.',
    newFolder: '+ Папка', upload: 'Загрузить', searchPh: 'Мгновенный поиск...', encPh: 'Задать / сменить пароль',
    emptyDir: 'Папка пуста — перетащите файлы сюда для загрузки', save: 'Скачать', rename: 'Имя', restore: 'Восстановить', del: 'Удалить', toTrash: 'В корзину',
    mount: 'Подключить', unmount: 'Отключить', mountedAt: 'Подключено:', notMounted: 'Не подключено', autoLaunch: 'Автозапуск при входе',
    encOn: 'Включено (AES-256-GCM)', encOff: 'Отключено', signInReq: 'Требуется вход', connected: 'Подключено',
    tipMount: 'Подключает диск в ~/TeleDrive через встроенный NFS macOS (без macFUSE).',
    tipE2ee: 'Шифрует файлы локально (AES-256-GCM). Оставьте пустым, чтобы отключить. Режим «Читаемо в Telegram» грузит файлы <2 ГБ без шифрования с оригинальными именами.',
    tipCache: 'Локальный кэш ускоряет стриминг и повторное открытие. Очистка кэша не удаляет файлы из Telegram.',
  },
};
const t = (k) => (I18N[lang] && I18N[lang][k]) || I18N.en[k] || k;

function applyLang() {
  localStorage.setItem('td_lang', lang);
  $('btnLang').textContent = lang === 'ru' ? 'EN' : 'RU';
  document.querySelectorAll('[data-i18n]').forEach((el) => { el.textContent = t(el.dataset.i18n); });
  document.querySelectorAll('[data-tip]').forEach((el) => { el.title = t(el.dataset.tip); });
  $('searchInput').placeholder = t('searchPh');
  $('encInput').placeholder = t('encPh');
  if (state && state.status) applyState(state);
}

function askInput(title, initial = '') {
  return new Promise((resolve) => {
    $('promptTitle').textContent = title;
    $('promptInput').value = initial;
    $('promptModal').classList.remove('hidden');
    $('promptInput').focus();
    const cleanup = (val) => {
      $('promptModal').classList.add('hidden');
      $('btnOkPrompt').onclick = null;
      $('btnCancelPrompt').onclick = null;
      $('promptInput').onkeydown = null;
      resolve(val);
    };
    $('btnOkPrompt').onclick = () => cleanup($('promptInput').value.trim());
    $('btnCancelPrompt').onclick = () => cleanup(null);
    $('promptInput').onkeydown = (e) => {
      if (e.key === 'Enter') cleanup($('promptInput').value.trim());
      if (e.key === 'Escape') cleanup(null);
    };
  });
}

function fmtBytes(b) {
  if (!b) return '0 B';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(u.length - 1, Math.floor(Math.log(b) / Math.log(1024)));
  return (b / Math.pow(1024, i)).toFixed(i ? 1 : 0) + ' ' + u[i];
}

function renderBreadcrumbs() {
  const parts = curDir.split('/').filter(Boolean);
  let html = `<span data-p="/">Root</span>`;
  let acc = '';
  for (const p of parts) {
    acc += '/' + p;
    html += ` / <span data-p="${acc}">${p}</span>`;
  }
  $('breadcrumbs').innerHTML = html;
  $('breadcrumbs').querySelectorAll('span').forEach((el) => {
    el.onclick = () => { curDir = el.dataset.p; refreshDir(); };
  });
}

async function refreshDir() {
  const q = $('searchInput').value.trim();
  const items = q ? await window.td.search(q) : await window.td.listDir(curDir);
  renderBreadcrumbs();
  const list = $('fileList');
  if (!items.length) {
    list.innerHTML = `<div class="muted" style="padding:24px;text-align:center">${t('emptyDir')}</div>`;
    return;
  }
  list.innerHTML = '';
  for (const it of items) {
    const row = document.createElement('div');
    row.className = 'file-row';
    const icon = it.type === 'dir' ? '📁' : '📄';
    const isTrash = curDir.startsWith('/.Trash');
    row.innerHTML = `
      <span>${icon}</span>
      <span class="file-name">${it.name}</span>
      <span class="file-size">${it.type === 'dir' ? '—' : fmtBytes(it.size)}</span>
      <div class="file-actions"></div>
    `;
    row.querySelector('.file-name').onclick = () => {
      if (it.type === 'dir') { curDir = it.path; $('searchInput').value = ''; refreshDir(); }
      else previewItem(it);
    };
    const act = row.querySelector('.file-actions');
    if (it.type === 'file') {
      const dl = document.createElement('button');
      dl.className = 'btn small'; dl.textContent = t('save');
      dl.onclick = () => window.td.downloadFile(it.path);
      act.appendChild(dl);
    }
    if (!isTrash && it.path !== '/.Trash') {
      const rn = document.createElement('button');
      rn.className = 'btn small'; rn.textContent = t('rename');
      rn.onclick = async () => {
        const next = await askInput(t('rename'), it.name);
        if (!next || next === it.name) return;
        const parent = it.path.slice(0, it.path.lastIndexOf('/')) || '';
        await window.td.rename(it.path, `${parent}/${next.trim()}`);
        refreshDir();
      };
      act.appendChild(rn);
    }
    if (isTrash) {
      const rs = document.createElement('button');
      rs.className = 'btn small'; rs.textContent = t('restore');
      rs.onclick = async () => { await window.td.restore(it.path); refreshDir(); };
      act.appendChild(rs);
    }
    const del = document.createElement('button');
    del.className = 'btn danger small'; del.textContent = isTrash ? t('del') : t('toTrash');
    del.onclick = async () => { await window.td.trash(it.path); refreshDir(); };
    act.appendChild(del);
    list.appendChild(row);
  }
}

async function previewItem(it) {
  const url = await window.td.streamUrl(it.path);
  $('previewTitle').textContent = it.name;
  const body = $('previewBody');
  const ext = (it.name.split('.').pop() || '').toLowerCase();
  if (['mp4', 'mov', 'webm', 'mkv'].includes(ext)) {
    body.innerHTML = `<video src="${url}" controls autoplay></video>`;
  } else if (['mp3', 'wav', 'm4a', 'flac'].includes(ext)) {
    body.innerHTML = `<audio src="${url}" controls autoplay style="width:100%"></audio>`;
  } else if (['png', 'jpg', 'jpeg', 'gif', 'webp'].includes(ext)) {
    body.innerHTML = `<img src="${url}" />`;
  } else {
    body.innerHTML = `<div class="muted">Streaming URL ready. Click Save to download locally.</div>`;
  }
  $('previewModal').classList.remove('hidden');
}

function applyState(s) {
  state = s;
  const authed = s.status === 'connected';
  $('authView').classList.toggle('hidden', authed);
  $('appView').classList.toggle('hidden', !authed);
  $('statusBadge').textContent = authed ? (s.user ? s.user.name : t('connected')) : t('signInReq');
  $('statusBadge').classList.toggle('ok', authed);

  $('mountStatus').textContent = s.mounted ? `${t('mountedAt')} ${s.mountPoint}` : t('notMounted');
  $('btnMount').textContent = s.mounted ? t('unmount') : t('mount');
  $('btnFinder').classList.toggle('hidden', !s.mounted);

  $('encStatus').textContent = s.encrypt ? t('encOn') : t('encOff');
  $('chkNative').checked = !!s.nativeFiles && !s.encrypt;
  $('chkAutoLaunch').checked = !!s.autoLaunch;
  $('watchStatus').textContent = s.watchDir ? s.watchDir.split('/').pop() : 'Off';
  $('btnWatchOff').classList.toggle('hidden', !s.watchDir);
  if (s.stats) {
    $('statsText').textContent = `${s.stats.files} files · ${fmtBytes(s.stats.totalBytes)} · Cache ${fmtBytes(s.cacheBytes)}`;
  }

  const trBox = $('transfers');
  if (s.transfers && s.transfers.length) {
    trBox.classList.remove('hidden');
    trBox.innerHTML = s.transfers.map((t) => `
      <div class="tr-row">
        <span>${t.name}</span>
        <div class="tr-bar"><div class="tr-fill" style="width:${Math.round(t.progress * 100)}%"></div></div>
        <span>${Math.round(t.progress * 100)}%</span>
      </div>`).join('');
  } else {
    trBox.classList.add('hidden');
  }
  if (authed && (!lastAuth || (s.stats && s.stats.files + s.stats.dirs !== lastFileCount))) {
    lastAuth = authed;
    lastFileCount = s.stats ? s.stats.files + s.stats.dirs : 0;
    refreshDir();
    refreshTopics();
  } else {
    lastAuth = authed;
  }
}

// Auth
$('btnQr').onclick = () => {
  $('authErr').textContent = '';
  window.td.loginQR().catch((e) => { $('authErr').textContent = e.message; });
};
window.td.onQr((url) => { $('qrImg').src = url; });
window.td.onNeed2fa((hint) => {
  $('qr2faInput').placeholder = hint ? `2FA Password (${hint})` : '2FA Password';
  $('qr2faInput').classList.remove('hidden');
  $('btnQr2fa').classList.remove('hidden');
  $('qr2faInput').focus();
});
$('btnQr2fa').onclick = () => {
  window.td.submit2fa($('qr2faInput').value);
  $('qr2faInput').classList.add('hidden');
  $('btnQr2fa').classList.add('hidden');
};
$('btnSendCode').onclick = async () => {
  try {
    const res = await window.td.sendCode($('phoneInput').value.trim());
    phoneCodeHash = res.phoneCodeHash;
    $('codeInput').classList.remove('hidden');
    $('passInput').classList.remove('hidden');
    $('btnVerifyCode').classList.remove('hidden');
  } catch (e) { $('authErr').textContent = e.message; }
};
$('btnVerifyCode').onclick = async () => {
  try {
    await window.td.signInPhone({
      phone: $('phoneInput').value.trim(),
      phoneCodeHash,
      code: $('codeInput').value.trim(),
      password: $('passInput').value,
    });
  } catch (e) { $('authErr').textContent = e.message; }
};

// App controls
document.querySelectorAll('.nav-item').forEach((b) => {
  b.onclick = () => {
    document.querySelectorAll('.nav-item').forEach((x) => x.classList.remove('active'));
    b.classList.add('active');
    const isClouds = b.dataset.view === 'clouds';
    $('fileList').classList.toggle('hidden', isClouds);
    $('cloudsView').classList.toggle('hidden', !isClouds);
    if (isClouds) refreshClouds();
    else { curDir = b.dataset.dir; $('searchInput').value = ''; refreshDir(); }
  };
});

async function refreshClouds() {
  const st = await window.td.cloudStatus();
  $('gdStatus').textContent = st.gdrive ? 'Connected' : 'Off';
  $('ydStatus').textContent = st.yadisk ? 'Connected' : 'Off';
  $('btnDiscGd').classList.toggle('hidden', !st.gdrive);
  $('btnDiscYd').classList.toggle('hidden', !st.yadisk);
}
$('btnAuthGd').onclick = () => window.td.cloudAuth('gdrive').then(refreshClouds).catch((e) => alert(e.message));
$('btnAuthYd').onclick = () => window.td.cloudAuth('yadisk').then(refreshClouds).catch((e) => alert(e.message));
$('btnDiscGd').onclick = () => window.td.cloudDisconnect('gdrive').then(refreshClouds);
$('btnDiscYd').onclick = () => window.td.cloudDisconnect('yadisk').then(refreshClouds);
window.td.onCloudLog((line) => {
  const el = $('cloudLog');
  el.textContent += line + '\n';
  el.scrollTop = el.scrollHeight;
});
$('btnCloudStart').onclick = async () => {
  $('cloudLog').textContent = 'Starting transfer...\n';
  $('btnCloudStart').classList.add('hidden');
  $('btnCloudStop').classList.remove('hidden');
  try {
    await window.td.cloudTransfer({
      kind: $('cloudKind').value,
      direction: $('cloudDir').value,
      remotePath: $('cloudRemotePath').value.trim() || '/',
      telePath: $('cloudTelePath').value.trim() || '/',
    });
    $('cloudLog').textContent += 'Done!\n';
    refreshDir();
  } catch (e) {
    $('cloudLog').textContent += 'Error: ' + e.message + '\n';
  } finally {
    $('btnCloudStart').classList.remove('hidden');
    $('btnCloudStop').classList.add('hidden');
  }
};
$('btnCloudStop').onclick = () => window.td.cloudCancel();

async function refreshTopics() {
  const list = await window.td.listTopics().catch(() => []);
  const box = $('topicsList');
  box.innerHTML = '';
  for (const tp of list) {
    if (!tp.title || tp.id === 1) continue;
    const b = document.createElement('button');
    b.className = 'nav-item';
    b.textContent = '# ' + tp.title;
    b.onclick = () => {
      $('fileList').classList.remove('hidden');
      $('cloudsView').classList.add('hidden');
      curDir = '/' + tp.title;
      refreshDir();
    };
    box.appendChild(b);
  }
}
$('btnNewTopic').onclick = async () => {
  const title = await askInput(lang === 'ru' ? 'Название раздела (темы)' : 'Topic name');
  if (!title) return;
  await window.td.createTopic(title).catch((e) => alert(e.message));
  refreshTopics();
};
$('searchInput').oninput = () => refreshDir();
$('btnSyncTg').onclick = async () => {
  $('btnSyncTg').disabled = true;
  try {
    const n = await window.td.syncTelegram();
    refreshDir();
    refreshTopics();
    if (n > 0) alert(lang === 'ru' ? `Добавлено файлов из Telegram: ${n}` : `Synced ${n} file(s) from Telegram`);
  } catch (e) { alert(e.message); }
  finally { $('btnSyncTg').disabled = false; }
};
$('btnNewFolder').onclick = async () => {
  const name = await askInput(lang === 'ru' ? 'Название папки' : 'Folder name');
  if (!name) return;
  await window.td.mkdir((curDir === '/' ? '' : curDir) + '/' + name);
  refreshDir();
};
$('btnUpload').onclick = () => window.td.pickAndUpload(curDir).then(() => refreshDir());
$('btnMount').onclick = () => (state.mounted ? window.td.unmount() : window.td.mount()).catch((e) => alert(e.message));
$('btnFinder').onclick = () => window.td.openFinder();
$('btnSetEnc').onclick = () => window.td.setEncryption($('encInput').value);
$('chkNative').onchange = () => {
  if (state.encrypt) {
    $('chkNative').checked = false;
    alert(lang === 'ru'
      ? 'Сначала отключите шифрование (оставьте пароль пустым и нажмите «Применить ключ»).'
      : 'Disable E2EE first (leave password empty and click Apply Key).');
    return;
  }
  window.td.setNativeFiles($('chkNative').checked);
};
$('chkAutoLaunch').onchange = () => window.td.setAutoLaunch($('chkAutoLaunch').checked);
$('btnClearCache').onclick = () => window.td.clearCache();
let updateUrl = '';
function showUpdate(u) {
  if (!u || !u.hasUpdate) return false;
  updateUrl = u.url;
  $('btnUpdate').textContent = (lang === 'ru' ? 'Обновить v' : 'Update v') + u.latestVersion;
  $('btnUpdate').classList.remove('hidden');
  return true;
}
window.td.onUpdate(showUpdate);
$('btnUpdate').onclick = () => { if (updateUrl) window.td.openExternal(updateUrl); };
$('btnCheckUpdate').onclick = async () => {
  const u = await window.td.checkUpdate();
  if (!showUpdate(u)) alert(lang === 'ru' ? 'Установлена последняя версия.' : 'You are on the latest version.');
};
$('btnLogout').onclick = () => window.td.logout();
$('btnClosePreview').onclick = () => { $('previewBody').innerHTML = ''; $('previewModal').classList.add('hidden'); };

// Drag & Drop
const dz = $('dropZone');
dz.ondragover = (e) => { e.preventDefault(); dz.classList.add('dragover'); };
dz.ondragleave = () => dz.classList.remove('dragover');
dz.ondrop = async (e) => {
  e.preventDefault();
  dz.classList.remove('dragover');
  const files = Array.from(e.dataTransfer.files).map((f) => f.path).filter(Boolean);
  if (files.length) { await window.td.uploadFiles(curDir, files); refreshDir(); }
};

let theme = localStorage.getItem('td_theme') || 'dark';
function applyTheme() {
  document.documentElement.dataset.theme = theme;
  localStorage.setItem('td_theme', theme);
  $('btnTheme').textContent = theme === 'dark' ? '☀️' : '🌙';
}
$('btnTheme').onclick = () => { theme = theme === 'dark' ? 'light' : 'dark'; applyTheme(); };
applyTheme();

$('btnWatchPick').onclick = () => window.td.pickWatchDir();
$('btnWatchOff').onclick = () => window.td.clearWatchDir();
$('btnMenu').onclick = () => document.querySelector('.sidebar').classList.toggle('open');
$('btnLang').onclick = () => { lang = lang === 'ru' ? 'en' : 'ru'; applyLang(); };
applyLang();
window.td.onState(applyState);
window.td.getState().then(applyState);
