'use strict';
const https = require('https');

const REPO = 'gasek46-eng/tele2macos-disk';

function cmpVer(a, b) {
  const pa = String(a).replace(/^v/, '').split('.').map(Number);
  const pb = String(b).replace(/^v/, '').split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    const diff = (pa[i] || 0) - (pb[i] || 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

function fetchJson(url) {
  return new Promise((resolve) => {
    const req = https.get(
      url,
      { headers: { 'User-Agent': 'TeleDrive-Updater', Accept: 'application/vnd.github+json' }, timeout: 8000 },
      (res) => {
        if (res.statusCode !== 200) { res.resume(); return resolve(null); }
        let raw = '';
        res.on('data', (c) => (raw += c));
        res.on('end', () => { try { resolve(JSON.parse(raw)); } catch { resolve(null); } });
      }
    );
    req.on('error', () => resolve(null));
    req.on('timeout', () => { req.destroy(); resolve(null); });
  });
}

async function checkGithubUpdate(currentVersion) {
  const rel = await fetchJson(`https://api.github.com/repos/${REPO}/releases/latest`);
  if (rel && rel.tag_name) {
    const latest = String(rel.tag_name).replace(/^v/, '');
    const arch = process.arch === 'arm64' ? 'arm64' : 'x64';
    const asset = (rel.assets || []).find((a) => a.name.endsWith('.dmg') && a.name.includes(arch))
      || (rel.assets || []).find((a) => a.name.endsWith('.dmg'));
    return {
      hasUpdate: cmpVer(latest, currentVersion) > 0,
      currentVersion,
      latestVersion: latest,
      url: (asset && asset.browser_download_url) || rel.html_url || `https://github.com/${REPO}/releases/latest`,
    };
  }
  const tags = await fetchJson(`https://api.github.com/repos/${REPO}/tags?per_page=1`);
  if (Array.isArray(tags) && tags[0] && tags[0].name) {
    const latest = String(tags[0].name).replace(/^v/, '');
    return {
      hasUpdate: cmpVer(latest, currentVersion) > 0,
      currentVersion,
      latestVersion: latest,
      url: `https://github.com/${REPO}/releases`,
    };
  }
  return { hasUpdate: false };
}

module.exports = { checkGithubUpdate, cmpVer };
