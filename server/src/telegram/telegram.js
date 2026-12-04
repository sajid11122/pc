const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { cfg } = require('../config');
const { db, getSetting, setSetting, log } = require('../database/db');

const S = {
  token: () => getSetting('telegram_token', cfg.telegramToken),
  channel: () => getSetting('telegram_channel', cfg.telegramChannel),
  base: () => getSetting('telegram_api_base', cfg.telegramApiBase).replace(/\/+$/, ''),
  maxBytes: () => Math.floor(Number(getSetting('telegram_max_mb', String(cfg.telegramMaxUploadMb))) * 1024 * 1024),
};

function configured() { return !!(S.token() && S.channel() && S.token() !== 'YOUR_BOT_TOKEN'); }

async function api(method, payload) {
  const res = await fetch(`${S.base()}/bot${S.token()}/${method}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload || {}), signal: AbortSignal.timeout(30000),
  });
  const j = await res.json().catch(() => ({}));
  if (!j.ok) throw new Error(j.description || `HTTP ${res.status}`);
  return j.result;
}

async function testConnection() {
  if (!configured()) throw new Error('Bot token ba Channel ID set kora nei.');
  const me = await api('getMe');
  const chat = await api('getChat', { chat_id: S.channel() });
  const member = await api('getChatMember', { chat_id: S.channel(), user_id: me.id });
  const canPost = member.status === 'administrator' || member.status === 'creator';
  if (!canPost) throw new Error(`Bot channel er admin na (status: ${member.status}). Bot ke Admin banao (Post Messages permission soho).`);
  const msg = await api('sendMessage', { chat_id: S.channel(), text: '✅ Screen Share System: connection test OK' });
  return { bot: me.username, channel: chat.title || String(chat.id), channelType: chat.type, messageId: msg.message_id };
}

function postMultipart(urlStr, fields, file, onProgress) {
  return new Promise((resolve, reject) => {
    const u = new URL(urlStr);
    const lib = u.protocol === 'https:' ? https : http;
    const boundary = '----ss' + crypto.randomBytes(12).toString('hex');
    let pre = '';
    for (const [k, v] of Object.entries(fields)) pre += `--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`;
    pre += `--${boundary}\r\nContent-Disposition: form-data; name="${file.field}"; filename="${file.name}"\r\nContent-Type: ${file.type}\r\n\r\n`;
    const preBuf = Buffer.from(pre, 'utf8');
    const postBuf = Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8');
    const size = fs.statSync(file.path).size;
    const req = lib.request({
      method: 'POST', hostname: u.hostname, port: u.port || undefined, path: u.pathname + u.search,
      headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}`, 'Content-Length': preBuf.length + size + postBuf.length },
    }, (res) => {
      let d = '';
      res.on('data', (c) => (d += c));
      res.on('end', () => { try { resolve(JSON.parse(d)); } catch (_) { reject(new Error(`Telegram bad response (${res.statusCode}): ${d.slice(0, 160)}`)); } });
    });
    req.on('error', reject);
    req.setTimeout(45 * 60 * 1000, () => req.destroy(new Error('Upload timeout')));
    req.write(preBuf);
    let sent = 0;
    const rs = fs.createReadStream(file.path);
    rs.on('data', (c) => { sent += c.length; onProgress && onProgress(sent, size); });
    rs.on('error', (e) => req.destroy(e));
    rs.on('end', () => req.end(postBuf));
    rs.pipe(req, { end: false });
  });
}

function fmtDur(s) {
  s = Math.max(0, Math.round(s));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
  return `${h ? h + 'h ' : ''}${m}m ${x}s`;
}
const pad = (n) => String(n).padStart(2, '0');
const fmtDate = (t) => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const fmtTime = (t) => { const d = new Date(t); return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`; };

function caption(rec, dev) {
  return [
    `🖥 PC: ${dev.computer_name || dev.name || 'Unknown'}`,
    `🆔 Device ID: ${dev.id}`,
    `👤 Windows User: ${dev.windows_username || '-'}`,
    `📅 Date: ${fmtDate(rec.start_time)}`,
    `▶️ Start: ${fmtTime(rec.start_time)}`,
    `⏹ End: ${fmtTime(rec.end_time)}`,
    `⏱ Duration: ${fmtDur(rec.duration_sec)}`,
    `🎞 Recording #${String(rec.seq).padStart(3, '0')}`,
  ].join('\n').slice(0, 1000);
}

function compress(input, output, kbps) {
  return new Promise((resolve, reject) => {
    const p = spawn(cfg.ffmpegPath, ['-y', '-hide_banner', '-loglevel', 'error', '-i', input, '-c:v', 'libx264', '-preset', 'slow',
      '-b:v', `${kbps}k`, '-maxrate', `${kbps}k`, '-bufsize', `${kbps * 2}k`, '-pix_fmt', 'yuv420p', '-an', '-movflags', '+faststart', output], { windowsHide: true });
    let err = '';
    p.stderr.on('data', (d) => (err += d));
    p.on('error', reject);
    p.on('close', (c) => (c === 0 ? resolve() : reject(new Error('compress failed: ' + err.slice(-200)))));
  });
}

// ---------- queue ----------
function enqueue(recId) {
  db.prepare('INSERT OR IGNORE INTO TelegramUploads(recording_id,status,attempts,next_try,updated_at) VALUES(?,?,?,?,?)').run(recId, 'pending', 0, 0, Date.now());
}

let busy = false;
const progressListeners = new Set();

async function processOne(up) {
  const rec = db.prepare('SELECT * FROM Recordings WHERE id=?').get(up.recording_id);
  const dev = db.prepare('SELECT * FROM Devices WHERE id=?').get(rec.device_id) || { id: rec.device_id };
  const setUp = (st, extra = {}) => {
    db.prepare('UPDATE TelegramUploads SET status=?, updated_at=? WHERE id=?').run(st, Date.now(), up.id);
    for (const [k, v] of Object.entries(extra)) db.prepare(`UPDATE TelegramUploads SET ${k}=? WHERE id=?`).run(v, up.id);
    db.prepare('UPDATE Recordings SET upload_status=? WHERE id=?').run(st, rec.id);
  };
  const attempt = up.attempts + 1;
  db.prepare('UPDATE TelegramUploads SET attempts=? WHERE id=?').run(attempt, up.id);
  try {
    if (!configured()) throw new Error('Telegram configure kora nei (Dashboard > Telegram Settings).');
    if (!fs.existsSync(rec.file_path)) throw new Error('Local file paowa jai nai: ' + rec.file_path);
    setUp('uploading', { progress: 0, last_error: null });
    let file = rec.file_path;
    let size = fs.statSync(file).size;
    const limit = S.maxBytes();
    if (size > limit) {
      const kbps = Math.floor((limit * 8 * 0.9) / Math.max(1, rec.duration_sec) / 1000);
      if (kbps < 40) throw new Error(`File (${(size / 1048576).toFixed(1)} MB) limit (${(limit / 1048576).toFixed(0)} MB) er beshi; compress korleo quality onek kharap hobe. MAX_RECORDING_MINUTES kom koro ba VIDEO_MAXRATE_KBPS kom koro.`);
      log('TelegramCompress', `Recording #${rec.id} compressing ${(size / 1048576).toFixed(1)}MB -> target ${kbps}kbps`, rec.device_id);
      const out = file.replace(/\.mp4$/, '_c.mp4');
      await compress(file, out, kbps);
      size = fs.statSync(out).size;
      if (size > limit) throw new Error(`Compress er pore o file ${(size / 1048576).toFixed(1)} MB (limit ${(limit / 1048576).toFixed(0)} MB).`);
      file = out;
    }
    let lastPct = -1;
    const j = await postMultipart(`${S.base()}/bot${S.token()}/sendVideo`, {
      chat_id: S.channel(), caption: caption(rec, dev), supports_streaming: 'true', duration: String(rec.duration_sec),
    }, { field: 'video', name: `${(dev.computer_name || 'PC').replace(/[^\w.-]/g, '_')}_rec${String(rec.seq).padStart(3, '0')}_${fmtDate(rec.start_time)}.mp4`, type: 'video/mp4', path: file }, (s, t) => {
      const pct = Math.floor((s / t) * 100);
      if (pct !== lastPct && pct % 5 === 0) {
        lastPct = pct;
        db.prepare('UPDATE TelegramUploads SET progress=? WHERE id=?').run(pct, up.id);
        for (const fn of progressListeners) fn({ recordingId: rec.id, progress: pct });
      }
    });
    if (!j.ok) throw new Error(j.description || 'Telegram returned ok=false');
    const mid = j.result && j.result.message_id;
    if (!mid) throw new Error('Telegram response e message_id nai - success dhora jabe na.');
    db.prepare('UPDATE Recordings SET telegram_message_id=?, telegram_chat=? WHERE id=?').run(String(mid), String(j.result.chat && (j.result.chat.title || j.result.chat.id)), rec.id);
    setUp('uploaded', { message_id: String(mid), progress: 100, last_error: null });
    log('TelegramUploadCompleted', `Recording #${rec.id} uploaded (message ${mid})`, rec.device_id);
    if (cfg.deleteAfterUpload) { // only AFTER confirmed success
      for (const f of new Set([rec.file_path, file])) { try { fs.unlinkSync(f); } catch (_) {} }
    }
  } catch (e) {
    const exhausted = attempt >= cfg.uploadRetryLimit;
    const delay = cfg.uploadRetryDelay * Math.min(attempt, 6);
    setUp(exhausted ? 'failed' : 'retrying', { last_error: String(e.message).slice(0, 500), next_try: Date.now() + delay });
    log('TelegramUploadFailed', `Recording #${rec.id} attempt ${attempt}/${cfg.uploadRetryLimit}: ${e.message}`, rec.device_id);
  }
}

async function tick() {
  if (busy) return;
  busy = true;
  try {
    const up = db.prepare(`SELECT * FROM TelegramUploads WHERE status IN ('pending','retrying') AND next_try<=? ORDER BY id LIMIT 1`).get(Date.now());
    if (up) await processOne(up);
  } catch (e) { console.error('upload worker', e); }
  busy = false;
}

function startWorker() {
  // crash recovery: uploads interrupted mid-way go back to pending
  db.prepare(`UPDATE TelegramUploads SET status='pending' WHERE status='uploading'`).run();
  db.prepare(`UPDATE Recordings SET upload_status='pending' WHERE upload_status='uploading'`).run();
  setInterval(tick, 3000);
}

function retry(recId) {
  const r = db.prepare('UPDATE TelegramUploads SET status=?, attempts=0, next_try=0, last_error=NULL WHERE recording_id=?').run('pending', recId);
  db.prepare('UPDATE Recordings SET upload_status=? WHERE id=?').run('pending', recId);
  return r.changes > 0;
}

function maskedSettings() {
  const t = S.token();
  return {
    tokenSet: !!t && t !== 'YOUR_BOT_TOKEN',
    tokenMasked: t && t !== 'YOUR_BOT_TOKEN' ? t.slice(0, 4) + '…' + t.slice(-4) : '',
    channel: S.channel(), apiBase: S.base(), maxMb: Math.round(S.maxBytes() / 1048576),
    retryLimit: cfg.uploadRetryLimit, retryDelayMs: cfg.uploadRetryDelay,
  };
}

function saveSettings({ token, channel, apiBase, maxMb }) {
  if (typeof token === 'string' && token.trim()) setSetting('telegram_token', token.trim());
  if (typeof channel === 'string') setSetting('telegram_channel', channel.trim());
  if (typeof apiBase === 'string' && /^https?:\/\//.test(apiBase.trim())) setSetting('telegram_api_base', apiBase.trim());
  if (maxMb && Number(maxMb) > 0 && Number(maxMb) <= 2000) setSetting('telegram_max_mb', String(Number(maxMb)));
}

module.exports = { startWorker, enqueue, retry, testConnection, maskedSettings, saveSettings, configured, progressListeners };
