'use strict';
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { URL } = require('url');
const { normPath } = require('./index');

const JUNK_RE = /(^|\/)(\.DS_Store|\._.*|\.Spotlight-V100|\.Trashes|\.fseventsd|\.TemporaryItems)(\/|$)/;

const MIME = {
  '.mp4': 'video/mp4', '.mkv': 'video/x-matroska', '.mov': 'video/quicktime', '.webm': 'video/webm',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.flac': 'audio/flac', '.m4a': 'audio/mp4',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
  '.pdf': 'application/pdf', '.txt': 'text/plain; charset=utf-8', '.json': 'application/json',
};

function guessMime(p) {
  const m = String(p).toLowerCase().match(/\.[a-z0-9]+$/);
  return (m && MIME[m[0]]) || 'application/octet-stream';
}

function escXml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function propXml(href, entry) {
  const isDir = entry.type === 'dir';
  const mtime = new Date(entry.mtime || Date.now()).toUTCString();
  return `<D:response>
    <D:href>${escXml(href)}</D:href>
    <D:propstat>
      <D:prop>
        <D:resourcetype>${isDir ? '<D:collection/>' : ''}</D:resourcetype>
        ${isDir ? '' : `<D:getcontentlength>${entry.size || 0}</D:getcontentlength>`}
        <D:getlastmodified>${mtime}</D:getlastmodified>
        <D:getcontenttype>${isDir ? 'httpd/unix-directory' : guessMime(href)}</D:getcontenttype>
      </D:prop>
      <D:status>HTTP/1.1 200 OK</D:status>
    </D:propstat>
  </D:response>`;
}

class DriveServer {
  constructor(engine, log) {
    this.engine = engine;
    this.log = log || (() => {});
    this.token = crypto.randomBytes(16).toString('hex');
    this.port = 0;
    this.server = null;
    this.junkStore = new Map(); // in-memory store for macOS .DS_Store / ._* files
  }

  start() {
    return new Promise((resolve, reject) => {
      this.server = http.createServer((req, res) => this._handle(req, res).catch((e) => {
        this.log('[http]', e.message);
        if (!res.headersSent) res.writeHead(500);
        res.end(e.message);
      }));
      this.server.on('error', reject);
      this.server.listen(0, '127.0.0.1', () => {
        this.port = this.server.address().port;
        resolve(this.port);
      });
    });
  }

  stop() {
    if (this.server) this.server.close();
  }

  _authOk(req, urlObj) {
    const auth = req.headers.authorization || '';
    if (auth === `Bearer ${this.token}`) return true;
    if (urlObj.searchParams.get('token') === this.token) return true;
    return false;
  }

  async _handle(req, res) {
    const urlObj = new URL(req.url, `http://127.0.0.1:${this.port}`);
    if (!this._authOk(req, urlObj)) {
      res.writeHead(401);
      return res.end('Unauthorized');
    }

    const reqPath = urlObj.pathname === '/stream'
      ? normPath(urlObj.searchParams.get('path') || '/')
      : normPath(decodeURIComponent(urlObj.pathname));

    const method = req.method.toUpperCase();

    if (method === 'OPTIONS') {
      res.writeHead(200, { DAV: '1, 2', Allow: 'OPTIONS, GET, HEAD, PUT, DELETE, MKCOL, MOVE, PROPFIND', 'Accept-Ranges': 'bytes' });
      return res.end();
    }

    if (method === 'PROPFIND') {
      if (JUNK_RE.test(reqPath)) {
        const j = this.junkStore.get(reqPath);
        if (!j) { res.writeHead(404); return res.end(); }
        const xml = `<?xml version="1.0" encoding="utf-8"?><D:multistatus xmlns:D="DAV:">${propXml(encodeURI(reqPath), j)}</D:multistatus>`;
        res.writeHead(207, { 'Content-Type': 'application/xml; charset=utf-8' });
        return res.end(xml);
      }
      const entry = this.engine.index.get(reqPath);
      if (!entry) { res.writeHead(404); return res.end(); }
      const depth = req.headers.depth || '1';
      const responses = [propXml(encodeURI(reqPath === '/' ? '/' : reqPath + (entry.type === 'dir' ? '/' : '')), entry)];
      if (entry.type === 'dir' && depth !== '0') {
        for (const child of this.engine.index.list(reqPath)) {
          const href = encodeURI(child.path + (child.type === 'dir' ? '/' : ''));
          responses.push(propXml(href, child));
        }
      }
      const xml = `<?xml version="1.0" encoding="utf-8"?><D:multistatus xmlns:D="DAV:">${responses.join('')}</D:multistatus>`;
      res.writeHead(207, { 'Content-Type': 'application/xml; charset=utf-8' });
      return res.end(xml);
    }

    if (method === 'GET' || method === 'HEAD') {
      if (JUNK_RE.test(reqPath)) {
        const j = this.junkStore.get(reqPath);
        if (!j || j.type !== 'file') { res.writeHead(404); return res.end(); }
        res.writeHead(200, { 'Content-Length': j.buf.length, 'Content-Type': 'application/octet-stream' });
        return res.end(method === 'HEAD' ? undefined : j.buf);
      }
      const entry = this.engine.index.get(reqPath);
      if (!entry || entry.type !== 'file') { res.writeHead(404); return res.end(); }
      const mime = entry.mime || guessMime(reqPath);
      const total = entry.size || 0;
      const range = req.headers.range;

      if (range && total > 0) {
        const m = range.match(/bytes=(\d+)-(\d*)/);
        if (!m) { res.writeHead(416); return res.end(); }
        const start = Number(m[1]);
        const end = m[2] ? Math.min(total - 1, Number(m[2])) : Math.min(total - 1, start + 2 * 1024 * 1024 - 1);
        if (start >= total || start > end) {
          res.writeHead(416, { 'Content-Range': `bytes */${total}` });
          return res.end();
        }
        res.writeHead(206, {
          'Content-Range': `bytes ${start}-${end}/${total}`,
          'Accept-Ranges': 'bytes',
          'Content-Length': end - start + 1,
          'Content-Type': mime,
        });
        if (method === 'HEAD') return res.end();
        const buf = await this.engine.readRange(reqPath, start, end);
        return res.end(buf);
      }

      res.writeHead(200, { 'Content-Length': total, 'Accept-Ranges': 'bytes', 'Content-Type': mime });
      if (method === 'HEAD') return res.end();
      const buf = await this.engine.readRange(reqPath, 0, total - 1);
      return res.end(buf);
    }

    if (method === 'MKCOL') {
      if (JUNK_RE.test(reqPath)) {
        this.junkStore.set(reqPath, { type: 'dir', mtime: Date.now() });
        res.writeHead(201);
        return res.end();
      }
      this.engine.index.mkdir(reqPath);
      this.engine.scheduleIndexBackup();
      this.engine.emitState();
      res.writeHead(201);
      return res.end();
    }

    if (method === 'PUT') {
      if (JUNK_RE.test(reqPath)) {
        const chunks = [];
        for await (const c of req) chunks.push(c);
        const buf = Buffer.concat(chunks);
        this.junkStore.set(reqPath, { type: 'file', size: buf.length, buf, mtime: Date.now() });
        res.writeHead(201);
        return res.end();
      }
      const tmp = path.join(os.tmpdir(), `td_put_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);
      await new Promise((resolve, reject) => {
        const ws = fs.createWriteStream(tmp);
        req.pipe(ws);
        ws.on('finish', resolve);
        ws.on('error', reject);
        req.on('error', reject);
      });
      try {
        await this.engine.uploadFilePath(reqPath, tmp, guessMime(reqPath));
      } finally {
        fs.unlink(tmp, () => {});
      }
      res.writeHead(201);
      return res.end();
    }

    if (method === 'DELETE') {
      if (JUNK_RE.test(reqPath)) {
        this.junkStore.delete(reqPath);
        res.writeHead(204);
        return res.end();
      }
      const ok = this.engine.index.trash(reqPath);
      this.engine.scheduleIndexBackup();
      this.engine.emitState();
      res.writeHead(ok ? 204 : 404);
      return res.end();
    }

    if (method === 'MOVE') {
      const destHeader = req.headers.destination;
      if (!destHeader) { res.writeHead(400); return res.end(); }
      const destPath = normPath(decodeURIComponent(new URL(destHeader).pathname));
      const ok = this.engine.index.move(reqPath, destPath);
      this.engine.scheduleIndexBackup();
      this.engine.emitState();
      res.writeHead(ok ? 201 : 404);
      return res.end();
    }

    res.writeHead(405);
    res.end();
  }
}

module.exports = { DriveServer, guessMime };
