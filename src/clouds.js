'use strict';
const { spawn, execFile } = require('child_process');
const fs = require('fs');
const path = require('path');

class CloudSync {
  constructor({ rclonePath, dataDir, log }) {
    this.rclonePath = rclonePath;
    this.confPath = path.join(dataDir, 'rclone-clouds.conf');
    this.log = log || (() => {});
    this.activeProc = null;
  }

  _readConf() {
    try { return fs.existsSync(this.confPath) ? fs.readFileSync(this.confPath, 'utf8') : ''; }
    catch { return ''; }
  }

  _writeSection(name, kv) {
    let txt = this._readConf();
    const re = new RegExp(`\\[${name}\\][\\s\\S]*?(?=\\n\\[|$)`, 'g');
    txt = txt.replace(re, '').trim();
    const lines = [`[${name}]`, ...Object.entries(kv).map(([k, v]) => `${k} = ${v}`)];
    const next = (txt ? txt + '\n\n' : '') + lines.join('\n') + '\n';
    fs.mkdirSync(path.dirname(this.confPath), { recursive: true });
    fs.writeFileSync(this.confPath, next);
  }

  removeRemote(name) {
    const txt = this._readConf().replace(new RegExp(`\\[${name}\\][\\s\\S]*?(?=\\n\\[|$)`, 'g'), '').trim();
    fs.writeFileSync(this.confPath, txt ? txt + '\n' : '');
  }

  getStatus() {
    const txt = this._readConf();
    return {
      gdrive: /\[gdrive\]/.test(txt),
      yadisk: /\[yadisk\]/.test(txt),
      busy: !!this.activeProc,
    };
  }

  authorize(kind) {
    const rcloneType = kind === 'gdrive' ? 'drive' : 'yandex';
    return new Promise((resolve, reject) => {
      const p = spawn(this.rclonePath, ['authorize', rcloneType], { stdio: ['ignore', 'pipe', 'pipe'] });
      let out = '', err = '';
      p.stdout.on('data', (d) => (out += d.toString()));
      p.stderr.on('data', (d) => (err += d.toString()));
      p.on('exit', (code) => {
        if (code !== 0) return reject(new Error(err || `Authorize exited ${code}`));
        const m = out.match(/\{[\s\S]*"access_token"[\s\S]*?\}/);
        if (!m) return reject(new Error('Token not found in rclone output'));
        const kv = kind === 'gdrive'
          ? { type: 'drive', scope: 'drive', token: m[0].replace(/\s+/g, ' ') }
          : { type: 'yandex', token: m[0].replace(/\s+/g, ' ') };
        this._writeSection(kind, kv);
        resolve(this.getStatus());
      });
    });
  }

  listRemote(kind, remotePath = '/') {
    const p = remotePath === '/' ? '' : remotePath.replace(/^\/+/, '');
    return new Promise((resolve, reject) => {
      execFile(this.rclonePath, ['lsjson', `${kind}:${p}`, '--config', this.confPath], (err, stdout, stderr) => {
        if (err) return reject(new Error(stderr || err.message));
        try {
          const items = JSON.parse(stdout || '[]');
          resolve(items.map((x) => ({ name: x.Name, isDir: !!x.IsDir, size: x.Size || 0 })));
        } catch (e) {
          reject(e);
        }
      });
    });
  }

  transfer({ direction, kind, remotePath, telePath, port, token }, onProgress) {
    if (this.activeProc) return Promise.reject(new Error('Transfer already in progress'));
    this._writeSection('teledrive', {
      type: 'webdav',
      url: `http://127.0.0.1:${port}/`,
      vendor: 'other',
      bearer_token: token,
    });
    const rPath = remotePath === '/' ? '' : remotePath.replace(/^\/+/, '');
    const tPath = telePath === '/' ? '' : telePath.replace(/^\/+/, '');
    const src = direction === 'import' ? `${kind}:${rPath}` : `teledrive:${tPath}`;
    const dst = direction === 'import' ? `teledrive:${tPath}` : `${kind}:${rPath}`;

    return new Promise((resolve, reject) => {
      const args = ['copy', src, dst, '--config', this.confPath, '--transfers=2', '--stats=1s', '--stats-one-line', '-v'];
      const p = spawn(this.rclonePath, args, { stdio: ['ignore', 'pipe', 'pipe'] });
      this.activeProc = p;
      const onLine = (d) => {
        for (const s of d.toString().split(/\r?\n/).map((x) => x.trim()).filter(Boolean)) {
          if (onProgress) onProgress(s);
        }
      };
      p.stdout.on('data', onLine);
      p.stderr.on('data', onLine);
      p.on('exit', (code) => {
        this.activeProc = null;
        if (code === 0) resolve(true);
        else reject(new Error(`Transfer failed (code ${code})`));
      });
    });
  }

  cancel() {
    if (this.activeProc) {
      try { this.activeProc.kill('SIGTERM'); } catch {}
      this.activeProc = null;
    }
  }
}

module.exports = { CloudSync };
