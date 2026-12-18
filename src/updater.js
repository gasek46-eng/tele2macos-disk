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

function checkGithubUpdate(currentVersion) {
  return new Promise((resolve) => {
    const req = https.get(
      `https://api.github.com/repos/${REPO}/releases/latest`,
      { headers: { 'User-Agent': 'TeleDrive-Updater', Accept: 'application/vnd.github+json' }, timeout: 8000 },
      (res) => {
        if (res.statusCode !== 200) { res.resume(); return resolve({ hasUpdate: false }); }
        let raw = '';
        res.on('data', (c) => (raw += c));
        res.on('end', () => {
          try {
            const rel = JSON.parse(raw);
            const latest = String(rel.tag_name || '').replace(/^v/, '');
            const hasUpdate = latest && cmpVer(latest, currentVersion) > 0;
            const arch = process.arch === 'arm64' ? 'arm64' : 'x64';
            const asset = (rel.assets || []).find((a) => a.name.endsWith('.dmg') && a.name.includes(arch))
              || (rel.assets || []).find((a) => a.name.endsWith('.dmg'));
            resolve({
              hasUpdate,
              currentVersion,
              latestVersion: latest || currentVersion,
              url: (asset && asset.browser_download_url) || rel.html_url || `https://github.com/${REPO}/releases/latest`,
            });
          } catch {
            resolve({ hasUpdate: false });
          }
        });
      }
    );
    req.on('error', () => resolve({ hasUpdate: false }));
    req.on('timeout', () => { req.destroy(); resolve({ hasUpdate: false }); });
  });
}

module.exports = { checkGithubUpdate, cmpVer };
