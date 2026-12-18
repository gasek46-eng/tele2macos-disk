'use strict';
const { TelegramClient, Api } = require('telegram');
const { StringSession } = require('telegram/sessions');
const { CustomFile } = require('telegram/client/uploads');
const QRCode = require('qrcode');

// Public Telegram Desktop API credentials (user can override in Settings)
const DEFAULT_API_ID = 2040;
const DEFAULT_API_HASH = 'b18441a1ff607e10a989891a5462e627';
const CHANNEL_TITLE = 'TeleDrive';

class TgStorage {
  constructor({ apiId, apiHash, sessionString, log }) {
    this.apiId = Number(apiId) || DEFAULT_API_ID;
    this.apiHash = apiHash || DEFAULT_API_HASH;
    this.session = new StringSession(sessionString || '');
    this.log = log || (() => {});
    this.client = null;
    this.channel = null;
    this.user = null;
  }

  async connect() {
    if (this.client && this.client.connected) return;
    this.client = new TelegramClient(this.session, this.apiId, this.apiHash, {
      connectionRetries: 5,
      useWSS: false,
    });
    this.client.setLogLevel('none');
    await this.client.connect();
  }

  async isAuthorized() {
    await this.connect();
    try {
      const ok = await this.client.checkAuthorization();
      if (ok) {
        this.user = await this.client.getMe();
        await this.ensureChannel();
      }
      return ok;
    } catch {
      return false;
    }
  }

  getSessionString() {
    return this.client ? this.client.session.save() : '';
  }

  async loginQR(onQrDataUrl, onNeedPassword) {
    await this.connect();
    const user = await this.client.signInUserWithQrCode(
      { apiId: this.apiId, apiHash: this.apiHash },
      {
        qrCode: async (code) => {
          const url = `tg://login?token=${code.token.toString('base64url')}`;
          const dataUrl = await QRCode.toDataURL(url, { width: 220, margin: 1 });
          onQrDataUrl(dataUrl);
        },
        password: async (hint) => onNeedPassword(hint),
        onError: (err) => this.log('[tg-qr]', err.message),
      }
    );
    this.user = user;
    return this.getSessionString();
  }

  async sendCode(phone) {
    await this.connect();
    return this.client.sendCode({ apiId: this.apiId, apiHash: this.apiHash }, phone);
  }

  async signInPhone(phone, phoneCodeHash, code, password) {
    await this.connect();
    try {
      await this.client.invoke(new Api.auth.SignIn({ phoneNumber: phone, phoneCodeHash, phoneCode: code }));
    } catch (e) {
      if (e.errorMessage === 'SESSION_PASSWORD_NEEDED' && password) {
        await this.client.signInWithPassword(
          { apiId: this.apiId, apiHash: this.apiHash },
          { password: async () => password, onError: (err) => { throw err; } }
        );
      } else {
        throw e;
      }
    }
    this.user = await this.client.getMe();
    return this.getSessionString();
  }

  async ensureChannel() {
    if (this.channel) return this.channel;
    const dialogs = await Promise.race([
      this.client.getDialogs({ limit: 100 }),
      new Promise((_, rej) => setTimeout(() => rej(new Error('Timed out loading dialogs')), 15000)),
    ]);
    for (const d of dialogs) {
      if (d.isChannel && d.title === CHANNEL_TITLE && d.entity && d.entity.creator) {
        this.channel = d.entity;
        return this.channel;
      }
    }
    const res = await this.client.invoke(new Api.channels.CreateChannel({
      title: CHANNEL_TITLE,
      about: 'TeleDrive encrypted cloud storage',
      broadcast: true,
    }));
    this.channel = res.chats[0];
    this.log('Created private channel:', CHANNEL_TITLE);
    return this.channel;
  }

  async uploadChunk(buf, name, onProgress) {
    await this.ensureChannel();
    const file = new CustomFile(name, buf.length, '', buf);
    const msg = await this.client.sendFile(this.channel, {
      file,
      forceDocument: true,
      progressCallback: (p) => { if (onProgress) onProgress(p); },
    });
    return msg.id;
  }

  async downloadChunk(msgId) {
    await this.ensureChannel();
    const msgs = await this.client.getMessages(this.channel, { ids: [msgId] });
    if (!msgs || !msgs[0] || !msgs[0].media) throw new Error(`Chunk message ${msgId} not found`);
    return this.client.downloadMedia(msgs[0], {});
  }

  async deleteChunks(msgIds) {
    if (!msgIds || !msgIds.length) return;
    await this.ensureChannel();
    await this.client.deleteMessages(this.channel, msgIds, { revoke: true }).catch(() => {});
  }

  async saveIndexSnapshot(buf, prevMsgId) {
    await this.ensureChannel();
    const file = new CustomFile('teledrive.index.enc', buf.length, '', buf);
    const msg = await this.client.sendFile(this.channel, {
      file,
      caption: '#TELED_INDEX',
      forceDocument: true,
    });
    await this.client.pinMessage(this.channel, msg.id, { notify: false }).catch(() => {});
    if (prevMsgId && prevMsgId !== msg.id) {
      await this.deleteChunks([prevMsgId]);
    }
    return msg.id;
  }

  async loadIndexSnapshot() {
    await this.ensureChannel();
    const msgs = await this.client.getMessages(this.channel, { search: '#TELED_INDEX', limit: 5 });
    const latest = msgs.find((m) => m && m.media);
    if (!latest) return null;
    return this.client.downloadMedia(latest, {});
  }
}

module.exports = { TgStorage };
