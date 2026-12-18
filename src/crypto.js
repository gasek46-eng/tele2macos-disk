'use strict';
const crypto = require('crypto');

const ALGO = 'aes-256-gcm';
const IV_LEN = 12;
const TAG_LEN = 16;

function deriveKey(password, saltHex) {
  const salt = saltHex ? Buffer.from(saltHex, 'hex') : crypto.randomBytes(16);
  const key = crypto.pbkdf2Sync(password, salt, 120000, 32, 'sha256');
  return { key, saltHex: salt.toString('hex') };
}

function encryptBuffer(buf, key) {
  if (!key) return buf;
  const iv = crypto.randomBytes(IV_LEN);
  const cipher = crypto.createCipheriv(ALGO, key, iv);
  const enc = Buffer.concat([cipher.update(buf), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, enc]);
}

function decryptBuffer(buf, key) {
  if (!key) return buf;
  if (buf.length < IV_LEN + TAG_LEN) throw new Error('Corrupted encrypted chunk');
  const iv = buf.subarray(0, IV_LEN);
  const tag = buf.subarray(IV_LEN, IV_LEN + TAG_LEN);
  const data = buf.subarray(IV_LEN + TAG_LEN);
  const decipher = crypto.createDecipheriv(ALGO, key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]);
}

function sha256(bufOrStream) {
  return crypto.createHash('sha256').update(bufOrStream).digest('hex');
}

module.exports = { deriveKey, encryptBuffer, decryptBuffer, sha256, OVERHEAD: IV_LEN + TAG_LEN };
