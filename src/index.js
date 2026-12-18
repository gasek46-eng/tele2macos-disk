'use strict';
const fs = require('fs');
const path = require('path');

function normPath(p) {
  if (!p || p === '/') return '/';
  const parts = String(p).replace(/\\/g, '/').split('/').filter(Boolean);
  return '/' + parts.join('/');
}

function parentOf(p) {
  const n = normPath(p);
  if (n === '/') return '/';
  const idx = n.lastIndexOf('/');
  return idx <= 0 ? '/' : n.slice(0, idx);
}

function nameOf(p) {
  const n = normPath(p);
  if (n === '/') return '/';
  return n.slice(n.lastIndexOf('/') + 1);
}

class FileIndex {
  constructor(filePath) {
    this.filePath = filePath;
    this.data = {
      version: 1,
      salt: null,
      entries: {
        '/': { type: 'dir', mtime: Date.now(), ctime: Date.now() },
        '/.Trash': { type: 'dir', mtime: Date.now(), ctime: Date.now() },
      },
      hashes: {}, // sha256 -> { size, chunks: [{ msgId, size, encSize }] }
    };
    this.load();
  }

  load() {
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
        if (raw && raw.entries) this.data = raw;
      }
    } catch {}
    if (!this.data.entries['/']) this.data.entries['/'] = { type: 'dir', mtime: Date.now(), ctime: Date.now() };
    if (!this.data.entries['/.Trash']) this.data.entries['/.Trash'] = { type: 'dir', mtime: Date.now(), ctime: Date.now() };
    if (!this.data.hashes) this.data.hashes = {};
  }

  save() {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    const tmp = this.filePath + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.data));
    fs.renameSync(tmp, this.filePath);
  }

  get(p) {
    return this.data.entries[normPath(p)] || null;
  }

  list(dirPath) {
    const dir = normPath(dirPath);
    const prefix = dir === '/' ? '/' : dir + '/';
    const items = [];
    for (const [k, v] of Object.entries(this.data.entries)) {
      if (k === dir || !k.startsWith(prefix)) continue;
      const rest = k.slice(prefix.length);
      if (!rest.includes('/')) items.push({ path: k, name: rest, ...v });
    }
    return items.sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : a.type === 'dir' ? -1 : 1));
  }

  mkdir(p) {
    const n = normPath(p);
    const parts = n.split('/').filter(Boolean);
    let cur = '';
    for (const part of parts) {
      cur += '/' + part;
      if (!this.data.entries[cur]) {
        const now = Date.now();
        this.data.entries[cur] = { type: 'dir', mtime: now, ctime: now };
      }
    }
    this.save();
  }

  putFile(p, meta) {
    const n = normPath(p);
    this.mkdir(parentOf(n));
    const now = Date.now();
    this.data.entries[n] = {
      type: 'file',
      size: meta.size,
      sha256: meta.sha256 || null,
      chunks: meta.chunks || [],
      mime: meta.mime || 'application/octet-stream',
      pinned: !!meta.pinned,
      mtime: meta.mtime || now,
      ctime: (this.data.entries[n] && this.data.entries[n].ctime) || now,
    };
    if (meta.sha256 && meta.chunks && meta.chunks.length) {
      this.data.hashes[meta.sha256] = { size: meta.size, chunks: meta.chunks, native: !!meta.native };
    }
    this.save();
  }

  move(fromPath, toPath) {
    const src = normPath(fromPath);
    const dst = normPath(toPath);
    if (src === '/' || src === '/.Trash' || !this.data.entries[src]) return false;
    this.mkdir(parentOf(dst));
    const entry = this.data.entries[src];
    if (entry.type === 'file') {
      this.data.entries[dst] = { ...entry, mtime: Date.now() };
      delete this.data.entries[src];
    } else {
      const prefix = src + '/';
      const moves = [[src, dst]];
      for (const k of Object.keys(this.data.entries)) {
        if (k.startsWith(prefix)) moves.push([k, dst + k.slice(src.length)]);
      }
      for (const [oldK, newK] of moves) {
        this.data.entries[newK] = { ...this.data.entries[oldK], mtime: Date.now() };
        delete this.data.entries[oldK];
      }
    }
    this.save();
    return true;
  }

  trash(p) {
    const src = normPath(p);
    if (src === '/' || src === '/.Trash' || !this.data.entries[src]) return false;
    if (src.startsWith('/.Trash/')) return this.purge(src);
    const base = nameOf(src);
    let target = `/.Trash/${base}`;
    if (this.data.entries[target]) target = `/.Trash/${Date.now()}_${base}`;
    this.data.entries[src].originalPath = src;
    return this.move(src, target);
  }

  restore(trashPath) {
    const src = normPath(trashPath);
    const entry = this.data.entries[src];
    if (!entry || !src.startsWith('/.Trash/')) return false;
    const target = entry.originalPath || '/' + nameOf(src);
    delete entry.originalPath;
    return this.move(src, target);
  }

  purge(p) {
    const n = normPath(p);
    if (n === '/' || n === '/.Trash') return [];
    const entry = this.data.entries[n];
    if (!entry) return [];
    const removed = [];
    if (entry.type === 'file') {
      removed.push(entry);
      delete this.data.entries[n];
    } else {
      const prefix = n + '/';
      for (const k of Object.keys(this.data.entries)) {
        if (k === n || k.startsWith(prefix)) {
          if (this.data.entries[k].type === 'file') removed.push(this.data.entries[k]);
          delete this.data.entries[k];
        }
      }
    }
    const usedHashes = new Set(Object.values(this.data.entries).map((e) => e.sha256).filter(Boolean));
    const orphanMsgIds = [];
    for (const r of removed) {
      if (r.sha256 && !usedHashes.has(r.sha256)) {
        delete this.data.hashes[r.sha256];
        for (const c of r.chunks || []) orphanMsgIds.push(c.msgId);
      } else if (!r.sha256) {
        for (const c of r.chunks || []) orphanMsgIds.push(c.msgId);
      }
    }
    this.save();
    return orphanMsgIds;
  }

  search(query) {
    const q = String(query || '').trim().toLowerCase();
    if (!q) return [];
    const out = [];
    for (const [k, v] of Object.entries(this.data.entries)) {
      if (k === '/' || k === '/.Trash' || k.startsWith('/.Trash/')) continue;
      if (k.toLowerCase().includes(q)) out.push({ path: k, name: nameOf(k), ...v });
    }
    return out.slice(0, 200);
  }

  stats() {
    let files = 0, dirs = 0, totalBytes = 0, trashFiles = 0;
    for (const [k, v] of Object.entries(this.data.entries)) {
      if (k === '/' || k === '/.Trash') continue;
      if (k.startsWith('/.Trash/')) { if (v.type === 'file') trashFiles++; continue; }
      if (v.type === 'file') { files++; totalBytes += v.size || 0; }
      else dirs++;
    }
    return { files, dirs, totalBytes, trashFiles, uniqueHashes: Object.keys(this.data.hashes).length };
  }
}

module.exports = { FileIndex, normPath, parentOf, nameOf };
