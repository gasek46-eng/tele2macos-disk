'use strict';
const $ = (id) => document.getElementById(id);

let curDir = '/';
let phoneCodeHash = '';
let state = {};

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
    list.innerHTML = '<div class="muted" style="padding:24px;text-align:center">Empty folder — drop files here to upload</div>';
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
      dl.className = 'btn small'; dl.textContent = 'Save';
      dl.onclick = () => window.td.downloadFile(it.path);
      act.appendChild(dl);
    }
    if (isTrash) {
      const rs = document.createElement('button');
      rs.className = 'btn small'; rs.textContent = 'Restore';
      rs.onclick = async () => { await window.td.restore(it.path); refreshDir(); };
      act.appendChild(rs);
    }
    const del = document.createElement('button');
    del.className = 'btn danger small'; del.textContent = isTrash ? 'Delete' : 'Trash';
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
  $('statusBadge').textContent = authed ? (s.user ? s.user.name : 'Connected') : 'Sign in required';
  $('statusBadge').classList.toggle('ok', authed);

  $('mountStatus').textContent = s.mounted ? `Mounted at ${s.mountPoint}` : 'Not mounted';
  $('btnMount').textContent = s.mounted ? 'Unmount' : 'Mount';
  $('btnFinder').classList.toggle('hidden', !s.mounted);

  $('encStatus').textContent = s.encrypt ? 'Enabled (AES-256-GCM)' : 'Disabled';
  $('chkNative').checked = !!s.nativeFiles;
  $('chkNative').disabled = !!s.encrypt;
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
  if (authed) refreshDir();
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
    curDir = b.dataset.dir;
    $('searchInput').value = '';
    refreshDir();
  };
});
$('searchInput').oninput = () => refreshDir();
$('btnNewFolder').onclick = async () => {
  const name = prompt('Folder name:');
  if (!name) return;
  await window.td.mkdir((curDir === '/' ? '' : curDir) + '/' + name.trim());
  refreshDir();
};
$('btnUpload').onclick = () => window.td.pickAndUpload(curDir).then(() => refreshDir());
$('btnMount').onclick = () => (state.mounted ? window.td.unmount() : window.td.mount()).catch((e) => alert(e.message));
$('btnFinder').onclick = () => window.td.openFinder();
$('btnSetEnc').onclick = () => window.td.setEncryption($('encInput').value);
$('chkNative').onchange = () => window.td.setNativeFiles($('chkNative').checked);
$('btnClearCache').onclick = () => window.td.clearCache();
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

window.td.onState(applyState);
window.td.getState().then(applyState);
