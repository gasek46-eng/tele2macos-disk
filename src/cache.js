'use strict';
const fs = require('fs');
const path = require('path');

class ChunkCache {
  constructor(dir, maxGB = 5) {
    this.dir = dir;
    this.maxBytes = maxGB * 1024 * 1024 * 1024;
    fs.mkdirSync(dir, { recursive: true });
  }

  _path(msgId) {
    return path.join(this.dir, `${msgId}.chk`);
  }

  get(msgId) {
    const p = this._path(msgId);
    if (!fs.existsSync(p)) return null;
    try {
      const now = new Date();
      fs.utimesSync(p, now, now);
      return fs.readFileSync(p);
    } catch {
      return null;
    }
  }

  put(msgId, buf) {
    try {
      fs.writeFileSync(this._path(msgId), buf);
      this._evictIfNeeded();
    } catch {}
  }

  clear() {
    try {
      for (const f of fs.readdirSync(this.dir)) {
        if (f.endsWith('.chk')) fs.unlinkSync(path.join(this.dir, f));
      }
    } catch {}
  }

  usageBytes() {
    let total = 0;
    try {
      for (const f of fs.readdirSync(this.dir)) {
        if (!f.endsWith('.chk')) continue;
        total += fs.statSync(path.join(this.dir, f)).size;
      }
    } catch {}
    return total;
  }

  _evictIfNeeded() {
    if (this.maxBytes <= 0) return;
    try {
      const entries = [];
      let total = 0;
      for (const f of fs.readdirSync(this.dir)) {
        if (!f.endsWith('.chk')) continue;
        const p = path.join(this.dir, f);
        const st = fs.statSync(p);
        total += st.size;
        entries.push({ p, size: st.size, atime: st.atimeMs || st.mtimeMs });
      }
      if (total <= this.maxBytes) return;
      entries.sort((a, b) => a.atime - b.atime);
      for (const e of entries) {
        if (total <= this.maxBytes * 0.85) break;
        fs.unlinkSync(e.p);
        total -= e.size;
      }
    } catch {}
  }
}

module.exports = { ChunkCache };
