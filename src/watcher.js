'use strict';
const fs = require('fs');
const path = require('path');

const IGNORE_RE = /(^|\/)(\.DS_Store|\._.*|\.git|node_modules|.*\.tmp|~\$.*)$/i;

class FolderWatcher {
  constructor({ engine, guessMime, log }) {
    this.engine = engine;
    this.guessMime = guessMime;
    this.log = log || (() => {});
    this.watcher = null;
    this.dir = '';
    this.timers = new Map();
    this.queue = [];
    this.running = false;
  }

  start(dir) {
    this.stop();
    if (!dir || !fs.existsSync(dir)) return;
    this.dir = dir;
    try {
      this.watcher = fs.watch(dir, { recursive: true }, (_, rel) => {
        if (!rel) return;
        const norm = String(rel).replace(/\\/g, '/');
        if (IGNORE_RE.test(norm)) return;
        const full = path.join(dir, rel);
        clearTimeout(this.timers.get(full));
        this.timers.set(full, setTimeout(() => {
          this.timers.delete(full);
          this._enqueue(full, norm);
        }, 4000));
      });
      this.log('Watching folder:', dir);
    } catch (e) {
      this.log('Watch error:', e.message);
    }
  }

  stop() {
    if (this.watcher) { try { this.watcher.close(); } catch {} this.watcher = null; }
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
    this.dir = '';
  }

  _enqueue(full, rel) {
    if (!fs.existsSync(full)) return;
    try { if (fs.statSync(full).isDirectory()) return; } catch { return; }
    if (!this.queue.some((q) => q.full === full)) this.queue.push({ full, rel });
    this._drain();
  }

  async _drain() {
    if (this.running || this.engine.status !== 'connected') return;
    this.running = true;
    while (this.queue.length) {
      const item = this.queue.shift();
      try {
        if (!fs.existsSync(item.full)) continue;
        await this.engine.uploadFilePath(`/Watch/${item.rel}`, item.full, this.guessMime(item.full));
      } catch (e) {
        this.log('[watch-upload]', e.message);
      }
    }
    this.running = false;
  }
}

module.exports = { FolderWatcher };
