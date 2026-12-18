'use strict';
const { spawn, execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class MacMounter {
  constructor({ rclonePath, cacheDir, log }) {
    this.rclonePath = rclonePath;
    this.cacheDir = cacheDir;
    this.log = log || (() => {});
    this.mountPoint = path.join(os.homedir(), 'TeleDrive');
    this.proc = null;
    this.mounted = false;
  }

  _emptyConf() {
    fs.mkdirSync(this.cacheDir, { recursive: true });
    const p = path.join(this.cacheDir, 'rclone-empty.conf');
    if (!fs.existsSync(p)) fs.writeFileSync(p, '');
    return p;
  }

  _isMounted() {
    return new Promise((resolve) => {
      execFile('mount', [], (err, stdout) => {
        if (err) return resolve(false);
        resolve(stdout.includes(this.mountPoint));
      });
    });
  }

  async mount({ port, token, cacheSizeGB = 5 }) {
    if (!fs.existsSync(this.rclonePath)) throw new Error('rclone binary not found in vendor/rclone');
    if (await this._isMounted()) await this.unmount();
    try { fs.mkdirSync(this.mountPoint, { recursive: true }); } catch {}

    const args = [
      'nfsmount',
      ':webdav:',
      this.mountPoint,
      `--webdav-url=http://127.0.0.1:${port}/`,
      `--webdav-bearer-token=${token}`,
      '--webdav-vendor=other',
      '--vfs-cache-mode=writes',
      `--vfs-cache-max-size=${cacheSizeGB}G`,
      '--dir-cache-time=10s',
      '--no-checksum',
      `--cache-dir=${path.join(this.cacheDir, 'rclone')}`,
      `--config=${this._emptyConf()}`,
      '--log-level=NOTICE',
    ];

    this.log('Mounting via rclone nfsmount at', this.mountPoint);
    const proc = spawn(this.rclonePath, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    this.proc = proc;

    let lastErr = '';
    const onOut = (d) => {
      for (const line of d.toString().split(/\r?\n/).map((s) => s.trim()).filter(Boolean)) {
        lastErr = line;
        this.log('[rclone]', line);
      }
    };
    proc.stdout.on('data', onOut);
    proc.stderr.on('data', onOut);

    let exited = false;
    proc.on('error', (e) => { exited = true; lastErr = e.message; });
    proc.on('exit', (code) => {
      exited = true;
      if (this.proc === proc) {
        this.proc = null;
        this.mounted = false;
      }
      this.log('rclone exited with code', code);
    });

    for (let i = 0; i < 40; i++) {
      if (exited) throw new Error('Mount failed: ' + lastErr);
      if (await this._isMounted()) {
        this.mounted = true;
        return this.mountPoint;
      }
      await sleep(250);
    }

    await this.unmount();
    throw new Error('Timed out waiting for NFS mount: ' + lastErr);
  }

  async unmount() {
    if (this.proc) {
      try { this.proc.kill('SIGTERM'); } catch {}
      this.proc = null;
    }
    this.mounted = false;
    await new Promise((resolve) => {
      execFile('umount', ['-f', this.mountPoint], { timeout: 3000 }, () => resolve());
    });
  }
}

module.exports = { MacMounter };
