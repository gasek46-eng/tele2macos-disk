'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const EventEmitter = require('events');
const { TgStorage } = require('./telegram');
const { FileIndex, normPath } = require('./index');
const { ChunkCache } = require('./cache');
const { deriveKey, encryptBuffer, decryptBuffer, sha256 } = require('./crypto');

const CHUNK_SIZE = 16 * 1024 * 1024; // 16 MB chunks for fast seekable streaming

class TeleEngine extends EventEmitter {
  constructor({ dataDir, log }) {
    super();
    this.dataDir = dataDir;
    this.log = log || (() => {});
    this.configPath = path.join(dataDir, 'config.json');
    this.config = this._loadConfig();
    this.index = new FileIndex(path.join(dataDir, 'index.json'));
    this.cache = new ChunkCache(path.join(dataDir, 'cache'), this.config.cacheSizeGB || 5);
    this.tg = new TgStorage({
      apiId: this.config.apiId,
      apiHash: this.config.apiHash,
      sessionString: this.config.sessionString,
      log: this.log,
    });
    this.encKey = null;
    if (this.config.encPassword && this.index.data.salt) {
      this.encKey = deriveKey(this.config.encPassword, this.index.data.salt).key;
    }
    this.transfers = new Map(); // id -> { id, name, type, progress, bytes, total, status }
    this.status = 'disconnected';
    this._syncTimer = null;
    this._lastEmit = 0;
    this.resumePath = path.join(dataDir, 'resume.json');
  }

  _loadResume() {
    try { return fs.existsSync(this.resumePath) ? JSON.parse(fs.readFileSync(this.resumePath, 'utf8')) : {}; }
    catch { return {}; }
  }
  _saveResume(data) {
    try { fs.writeFileSync(this.resumePath, JSON.stringify(data)); } catch {}
  }

  _loadConfig() {
    try {
      if (fs.existsSync(this.configPath)) return JSON.parse(fs.readFileSync(this.configPath, 'utf8'));
    } catch {}
    return { cacheSizeGB: 5, encrypt: false, autoMount: true };
  }

  saveConfig(patch = {}) {
    Object.assign(this.config, patch);
    fs.mkdirSync(this.dataDir, { recursive: true });
    fs.writeFileSync(this.configPath, JSON.stringify(this.config, null, 2));
  }

  setEncryptionPassword(password) {
    if (!password) {
      this.encKey = null;
      this.saveConfig({ encrypt: false, encPassword: '' });
      return;
    }
    const { key, saltHex } = deriveKey(password, this.index.data.salt);
    this.index.data.salt = saltHex;
    this.index.save();
    this.encKey = key;
    this.saveConfig({ encrypt: true, encPassword: password });
  }

  setNativeFiles(enabled) {
    this.saveConfig({ nativeFiles: !!enabled });
    this.emitState();
  }

  async init() {
    const ok = await this.tg.isAuthorized();
    if (ok) {
      this.status = 'connected';
      await this.pullRemoteIndex().catch(() => {});
      this.syncFromTelegram().catch(() => {});
    } else {
      this.status = 'auth_required';
    }
    this.emitState();
    return ok;
  }

  async syncFromTelegram() {
    if (this.status !== 'connected') return 0;
    const known = new Set();
    for (const e of Object.values(this.index.data.entries)) {
      for (const c of e.chunks || []) known.add(c.msgId);
    }
    const items = await this.tg.scanIncomingMedia(known, 100);
    let added = 0;
    for (const it of items) {
      const dir = it.topicTitle ? `/${it.topicTitle}` : '';
      let vPath = `${dir}/${it.name}`;
      if (this.index.get(vPath)) vPath = `${dir}/${it.msgId}_${it.name}`;
      this.index.putFile(vPath, {
        size: it.size,
        chunks: [{ msgId: it.msgId, size: it.size, encSize: it.size }],
        mime: it.mime,
        mtime: it.date || Date.now(),
        native: true,
      });
      added++;
    }
    if (added > 0) {
      this.scheduleIndexBackup();
      this.emitState();
    }
    return added;
  }

  async pullRemoteIndex() {
    const buf = await this.tg.loadIndexSnapshot();
    if (!buf) return;
    try {
      const plain = this.encKey ? decryptBuffer(buf, this.encKey) : buf;
      const remote = JSON.parse(plain.toString('utf8'));
      if (remote && remote.entries && Object.keys(remote.entries).length > Object.keys(this.index.data.entries).length) {
        this.index.data = remote;
        this.index.save();
        this.emitState();
      }
    } catch {}
  }

  async pushRemoteIndex() {
    if (this.status !== 'connected') return;
    const raw = Buffer.from(JSON.stringify(this.index.data), 'utf8');
    const payload = this.encKey ? encryptBuffer(raw, this.encKey) : raw;
    const newId = await this.tg.saveIndexSnapshot(payload, this.config.lastIndexMsgId).catch((e) => {
      this.log('Index backup error:', e.message);
      return null;
    });
    if (newId) this.saveConfig({ lastIndexMsgId: newId });
  }

  scheduleIndexBackup() {
    clearTimeout(this._syncTimer);
    this._syncTimer = setTimeout(() => this.pushRemoteIndex(), 5000);
  }

  emitState(throttled = false) {
    const now = Date.now();
    if (throttled && now - this._lastEmit < 250) return;
    this._lastEmit = now;
    this.emit('state', this.getState());
  }

  getState() {
    return {
      status: this.status,
      user: this.tg.user ? { id: String(this.tg.user.id), name: this.tg.user.firstName || this.tg.user.username || 'User' } : null,
      encrypt: !!this.encKey,
      nativeFiles: !!this.config.nativeFiles,
      watchDir: this.config.watchDir || '',
      stats: this.index.stats(),
      cacheBytes: this.cache.usageBytes(),
      cacheMaxGB: this.config.cacheSizeGB || 5,
      transfers: Array.from(this.transfers.values()),
    };
  }

  async uploadBuffer(virtualPath, buf, mime) {
    const vPath = normPath(virtualPath);
    const hash = sha256(buf);
    const existing = this.index.data.hashes[hash];
    const useNative = !!(this.config.nativeFiles && !this.encKey && buf.length <= 1900 * 1024 * 1024);
    if (existing && existing.chunks && existing.chunks.length && Boolean(existing.native) === useNative) {
      this.log('Dedup hit for', vPath);
      this.index.putFile(vPath, { size: buf.length, sha256: hash, chunks: existing.chunks, mime, native: useNative });
      this.scheduleIndexBackup();
      this.emitState();
      return;
    }

    const id = 'up_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
    const tr = { id, name: path.basename(vPath), type: 'upload', progress: 0, bytes: 0, total: buf.length, speedBps: 0, status: 'uploading' };
    this.transfers.set(id, tr);
    const t0 = Date.now();
    this.emitState();

    try {
      const topicId = await this.tg.ensureTopicForPath(vPath).catch(() => undefined);
      const chunkSz = useNative ? Math.max(1, buf.length) : CHUNK_SIZE;
      const chunks = [];
      const totalChunks = Math.max(1, Math.ceil(buf.length / chunkSz));
      for (let i = 0; i < totalChunks; i++) {
        const start = i * chunkSz;
        const end = Math.min(buf.length, start + chunkSz);
        const slice = buf.subarray(start, end);
        const enc = this.encKey ? encryptBuffer(slice, this.encKey) : slice;
        const chunkName = useNative ? path.basename(vPath) : `td_${hash.slice(0, 12)}_${i}.bin`;
        const msgId = await this.tg.uploadChunk(enc, chunkName, (p) => {
          tr.progress = Math.min(0.99, (i + p) / totalChunks);
          tr.bytes = Math.round(tr.progress * buf.length);
          const dt = Math.max(0.2, (Date.now() - t0) / 1000);
          tr.speedBps = Math.round(tr.bytes / dt);
          this.emitState(true);
        }, topicId);
        this.cache.put(msgId, slice);
        chunks.push({ msgId, size: slice.length, encSize: enc.length });
      }
      this.index.putFile(vPath, { size: buf.length, sha256: hash, chunks, mime, native: useNative });
      tr.progress = 1;
      tr.bytes = buf.length;
      tr.status = 'done';
      this.scheduleIndexBackup();
      this.emitState();
      setTimeout(() => { this.transfers.delete(id); this.emitState(); }, 3000);
    } catch (e) {
      tr.status = 'error';
      tr.error = e.message;
      this.emitState();
      throw e;
    }
  }

  async uploadFilePath(virtualPath, localPath, mime) {
    const vPath = normPath(virtualPath);
    const st = fs.statSync(localPath);
    const totalSize = st.size;

    const hash = await new Promise((resolve, reject) => {
      const h = crypto.createHash('sha256');
      const rs = fs.createReadStream(localPath, { highWaterMark: 4 * 1024 * 1024 });
      rs.on('data', (c) => h.update(c));
      rs.on('end', () => resolve(h.digest('hex')));
      rs.on('error', reject);
    });

    const existing = this.index.data.hashes[hash];
    const useNative = !!(this.config.nativeFiles && !this.encKey && totalSize <= 1900 * 1024 * 1024);
    if (existing && existing.chunks && existing.chunks.length && Boolean(existing.native) === useNative) {
      this.log('Dedup hit for', vPath);
      this.index.putFile(vPath, { size: totalSize, sha256: hash, chunks: existing.chunks, mime, native: useNative });
      this.scheduleIndexBackup();
      this.emitState();
      return;
    }

    const id = 'up_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
    const tr = { id, name: path.basename(vPath), type: 'upload', progress: 0, bytes: 0, total: totalSize, speedBps: 0, status: 'uploading' };
    this.transfers.set(id, tr);
    const t0 = Date.now();
    this.emitState();

    const fh = await fs.promises.open(localPath, 'r');
    try {
      const topicId = await this.tg.ensureTopicForPath(vPath).catch(() => undefined);
      const largeChunk = totalSize > 1024 * 1024 * 1024 ? 64 * 1024 * 1024 : CHUNK_SIZE;
      const chunkSz = useNative ? Math.max(1, totalSize) : largeChunk;
      const resumeKey = `${hash}_${chunkSz}_${!!this.encKey}`;
      const resumeMap = this._loadResume();
      const chunks = Array.isArray(resumeMap[resumeKey]) ? resumeMap[resumeKey] : [];
      const totalChunks = Math.max(1, Math.ceil(totalSize / chunkSz));
      for (let i = chunks.length; i < totalChunks; i++) {
        const start = i * chunkSz;
        const len = Math.min(chunkSz, totalSize - start);
        const slice = Buffer.allocUnsafe(len);
        if (len > 0) await fh.read(slice, 0, len, start);
        const enc = this.encKey ? encryptBuffer(slice, this.encKey) : slice;
        const chunkName = useNative ? path.basename(vPath) : `td_${hash.slice(0, 12)}_${i}.bin`;
        const msgId = await this.tg.uploadChunk(enc, chunkName, (p) => {
          tr.progress = Math.min(0.99, (i + p) / totalChunks);
          tr.bytes = Math.round(tr.progress * totalSize);
          const dt = Math.max(0.2, (Date.now() - t0) / 1000);
          tr.speedBps = Math.round(tr.bytes / dt);
          this.emitState(true);
        }, topicId);
        this.cache.put(msgId, slice);
        chunks.push({ msgId, size: slice.length, encSize: enc.length });
        resumeMap[resumeKey] = chunks;
        this._saveResume(resumeMap);
      }
      delete resumeMap[resumeKey];
      this._saveResume(resumeMap);
      this.index.putFile(vPath, { size: totalSize, sha256: hash, chunks, mime, native: useNative });
      tr.progress = 1;
      tr.bytes = totalSize;
      tr.status = 'done';
      this.scheduleIndexBackup();
      this.emitState();
      setTimeout(() => { this.transfers.delete(id); this.emitState(); }, 3000);
    } catch (e) {
      tr.status = 'error';
      tr.error = e.message;
      this.emitState();
      throw e;
    } finally {
      await fh.close().catch(() => {});
    }
  }

  async readRange(virtualPath, start, end) {
    const entry = this.index.get(virtualPath);
    if (!entry || entry.type !== 'file') throw new Error('File not found');
    if (entry.size === 0 || !entry.chunks.length) return Buffer.alloc(0);

    const s = Math.max(0, start);
    const e = Math.min(entry.size - 1, end);
    if (s > e) return Buffer.alloc(0);

    const outParts = [];
    let offset = 0;
    for (const chk of entry.chunks) {
      const chkEnd = offset + chk.size - 1;
      if (chkEnd >= s && offset <= e) {
        let plain = this.cache.get(chk.msgId);
        if (!plain) {
          const raw = await this.tg.downloadChunk(chk.msgId);
          plain = this.encKey ? decryptBuffer(raw, this.encKey) : raw;
          this.cache.put(chk.msgId, plain);
        }
        const relStart = Math.max(0, s - offset);
        const relEnd = Math.min(chk.size, e - offset + 1);
        outParts.push(plain.subarray(relStart, relEnd));
      }
      offset += chk.size;
      if (offset > e) break;
    }
    return Buffer.concat(outParts);
  }
}

module.exports = { TeleEngine, CHUNK_SIZE };
