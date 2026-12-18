'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { deriveKey, encryptBuffer, decryptBuffer, sha256 } = require('../src/crypto');
const { FileIndex } = require('../src/index');
const { DriveServer } = require('../src/server');

async function run() {
  // 1. Crypto tests
  const { key, saltHex } = deriveKey('secret-pass');
  const plain = Buffer.from('TeleDrive E2EE test payload 1234567890');
  const enc = encryptBuffer(plain, key);
  assert.notDeepStrictEqual(enc, plain);
  assert.deepStrictEqual(decryptBuffer(enc, key), plain);
  const { key: wrongKey } = deriveKey('wrong-pass', saltHex);
  assert.throws(() => decryptBuffer(enc, wrongKey));

  // 2. Index & Trash & Search tests
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-test-'));
  const idx = new FileIndex(path.join(tmpDir, 'index.json'));
  idx.mkdir('/Movies/SciFi');
  idx.putFile('/Movies/SciFi/demo.mp4', { size: 100, sha256: sha256(plain), chunks: [{ msgId: 1, size: 100 }] });
  assert.strictEqual(idx.search('demo').length, 1);
  assert.ok(idx.trash('/Movies/SciFi/demo.mp4'));
  assert.strictEqual(idx.search('demo').length, 0);
  assert.ok(idx.restore('/.Trash/demo.mp4'));
  assert.strictEqual(idx.search('demo').length, 1);

  // 3. Server WebDAV + Range Streaming tests
  const fakeEngine = {
    index: idx,
    scheduleIndexBackup: () => {},
    emitState: () => {},
    readRange: async (_, s, e) => Buffer.from('0123456789'.repeat(10).slice(s, e + 1)),
  };
  const srv = new DriveServer(fakeEngine);
  const port = await srv.start();

  const res = await new Promise((resolve, reject) => {
    const req = http.request({
      hostname: '127.0.0.1',
      port,
      path: '/Movies/SciFi/demo.mp4',
      headers: { Authorization: `Bearer ${srv.token}`, Range: 'bytes=5-14' },
    }, (r) => {
      const bufs = [];
      r.on('data', (c) => bufs.push(c));
      r.on('end', () => resolve({ status: r.statusCode, body: Buffer.concat(bufs).toString() }));
    });
    req.on('error', reject);
    req.end();
  });

  assert.strictEqual(res.status, 206);
  assert.strictEqual(res.body, '5678901234');
  srv.stop();
  fs.rmSync(tmpDir, { recursive: true, force: true });
  console.log('ALL TESTS PASSED');
}

run().catch((e) => { console.error(e); process.exit(1); });
