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
    this.topics = new Map(); // title -> id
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
      if ((d.isChannel || d.isGroup) && d.title === CHANNEL_TITLE && d.entity && d.entity.creator && d.entity.megagroup) {
        this.channel = d.entity;
        if (!this.channel.forum) {
          await this.client.invoke(new Api.channels.ToggleForum({ channel: this.channel, enabled: true })).catch(() => {});
        }
        return this.channel;
      }
    }
    const res = await this.client.invoke(new Api.channels.CreateChannel({
      title: CHANNEL_TITLE,
      about: 'TeleDrive cloud storage group',
      megagroup: true,
    }));
    this.channel = res.chats[0];
    await this.client.invoke(new Api.channels.ToggleForum({ channel: this.channel, enabled: true })).catch(() => {});
    this.log('Created private forum group:', CHANNEL_TITLE);
    return this.channel;
  }

  async listTopics() {
    await this.ensureChannel();
    if (!this.channel.megagroup) return [];
    try {
      const res = await this.client.invoke(new Api.channels.GetForumTopics({
        channel: this.channel,
        offsetDate: 0,
        offsetId: 0,
        offsetTopic: 0,
        limit: 100,
      }));
      const list = (res.topics || []).map((t) => ({ id: t.id, title: t.title }));
      this.topics.clear();
      for (const t of list) this.topics.set(t.title, t.id);
      return list;
    } catch {
      return [];
    }
  }

  async createTopic(title) {
    await this.ensureChannel();
    if (!this.channel.megagroup) throw new Error('Current storage is a channel, not a forum group');
    const clean = String(title || '').trim();
    if (!clean) throw new Error('Empty topic title');
    if (this.topics.has(clean)) return { id: this.topics.get(clean), title: clean };
    const res = await this.client.invoke(new Api.channels.CreateForumTopic({
      channel: this.channel,
      title: clean,
    }));
    let id = null;
    for (const u of res.updates || []) {
      if (u.message && u.message.id) { id = u.message.id; break; }
    }
    if (id) this.topics.set(clean, id);
    else await this.listTopics();
    return { id: this.topics.get(clean) || id, title: clean };
  }

  async ensureTopicForPath(vPath) {
    await this.ensureChannel();
    if (!this.channel.megagroup) return undefined;
    const parts = String(vPath || '').split('/').filter(Boolean);
    if (parts.length <= 1) return 1; // General topic
    const top = parts[0];
    if (top === '.Trash') return 1;
    if (!this.topics.size) await this.listTopics();
    if (this.topics.has(top)) return this.topics.get(top);
    const created = await this.createTopic(top).catch(() => null);
    return (created && created.id) || 1;
  }

  async uploadChunk(buf, name, onProgress, topicId) {
    await this.ensureChannel();
    const file = new CustomFile(name, buf.length, '', buf);
    const opts = {
      file,
      forceDocument: true,
      progressCallback: (p) => { if (onProgress) onProgress(p); },
    };
    if (topicId && this.channel.megagroup) opts.replyTo = topicId;
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        const msg = await this.client.sendFile(this.channel, opts);
        return msg.id;
      } catch (e) {
        const m = String(e.errorMessage || e.message || '').match(/FLOOD_WAIT_(\d+)/);
        const sec = e.seconds || (m && Number(m[1]));
        if (sec && attempt < 3) {
          this.log(`FloodWait ${sec}s — pausing...`);
          await new Promise((r) => setTimeout(r, (sec + 2) * 1000));
          continue;
        }
        throw e;
      }
    }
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

  async scanIncomingMedia(knownMsgIds, limit = 100) {
    await this.ensureChannel();
    if (this.channel.megagroup && !this.topics.size) await this.listTopics();
    const idToTopic = new Map();
    for (const [title, id] of this.topics.entries()) idToTopic.set(id, title);

    const msgs = await this.client.getMessages(this.channel, { limit });
    const found = [];
    for (const m of msgs) {
      if (!m || !m.media || knownMsgIds.has(m.id)) continue;
      if (m.message && m.message.includes('#TELED_INDEX')) continue;

      let name = '';
      let size = 0;
      let mime = 'application/octet-stream';
      if (m.document) {
        size = Number(m.document.size || 0);
        mime = m.document.mimeType || mime;
        const attr = (m.document.attributes || []).find((a) => a.fileName);
        if (attr && attr.fileName) name = attr.fileName;
      } else if (m.photo) {
        name = `photo_${m.id}.jpg`;
        mime = 'image/jpeg';
        const sizes = m.photo.sizes || [];
        const last = sizes[sizes.length - 1];
        if (last && last.size) size = Number(last.size);
      }
      if (!name) name = `tg_${m.id}`;
      if (/^td_[0-9a-f]+_\d+\.bin$/i.test(name)) continue;

      let topicTitle = '';
      if (this.channel.megagroup && m.replyTo && m.replyTo.forumTopic) {
        const tid = m.replyTo.replyToTopId || m.replyTo.replyToMsgId;
        if (tid && tid !== 1 && idToTopic.has(tid)) topicTitle = idToTopic.get(tid);
      }
      found.push({ msgId: m.id, name, size, mime, topicTitle, date: (m.date || 0) * 1000 });
    }
    return found;
  }
}

module.exports = { TgStorage };
