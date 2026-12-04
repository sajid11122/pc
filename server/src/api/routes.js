const express = require('express');
const crypto = require('crypto');
const { db, log } = require('../database/db');
const { login, requireAdmin, sha256, newToken } = require('../auth/auth');
const telegram = require('../telegram/telegram');
const hub = require('../streaming/hub');

const router = express.Router();
const rateEnroll = new Map();

router.post('/login', login);

// ---- Device enrollment (no admin auth; needs one-time code created by admin) ----
router.post('/enroll', (req, res) => {
  const ip = req.ip;
  const now = Date.now();
  const hits = (rateEnroll.get(ip) || []).filter((t) => now - t < 10 * 60 * 1000);
  if (hits.length >= 10) return res.status(429).json({ error: 'Too many attempts' });
  hits.push(now); rateEnroll.set(ip, hits);

  const { code, computerName, username, osVersion } = req.body || {};
  const c = String(code || '').trim().toUpperCase();
  const d = c ? db.prepare('SELECT * FROM Devices WHERE enroll_code=? AND enroll_expires>?').get(c, now) : null;
  if (!d) return res.status(400).json({ error: 'Enrollment code vul ba expire hoye geche.' });
  const token = newToken();
  db.prepare('UPDATE Devices SET token_hash=?, enroll_code=NULL, enroll_expires=NULL, computer_name=?, windows_username=?, windows_version=?, ip_address=? WHERE id=?')
    .run(sha256(token), String(computerName || '').slice(0, 100), String(username || '').slice(0, 100), String(osVersion || '').slice(0, 100), (req.socket.remoteAddress || '').replace('::ffff:', ''), d.id);
  log('DeviceEnrolled', `Device enrolled: ${computerName || d.name}`, d.id);
  res.json({ deviceId: d.id, deviceToken: token });
});

// ---- Everything below needs admin JWT ----
router.use(requireAdmin);

router.get('/overview', (req, res) => {
  const q = (sql) => db.prepare(sql).get().n;
  res.json({
    totalDevices: q('SELECT COUNT(*) n FROM Devices'),
    online: q(`SELECT COUNT(*) n FROM Devices WHERE status='online'`),
    offline: q(`SELECT COUNT(*) n FROM Devices WHERE status!='online'`),
    sharing: q('SELECT COUNT(*) n FROM Devices WHERE sharing=1'),
    totalRecordings: q('SELECT COUNT(*) n FROM Recordings'),
    uploads: {
      uploaded: q(`SELECT COUNT(*) n FROM TelegramUploads WHERE status='uploaded'`),
      pending: q(`SELECT COUNT(*) n FROM TelegramUploads WHERE status IN ('pending','retrying','uploading')`),
      failed: q(`SELECT COUNT(*) n FROM TelegramUploads WHERE status='failed'`),
    },
    telegramConfigured: telegram.configured(),
  });
});

router.get('/devices', (req, res) => {
  res.json(db.prepare('SELECT * FROM Devices ORDER BY created_at DESC').all().map(hub.publicDevice));
});

router.post('/devices', (req, res) => {
  const name = String((req.body && req.body.name) || '').trim().slice(0, 60) || 'PC';
  const id = crypto.randomBytes(16).toString('hex');
  const code = crypto.randomBytes(4).toString('hex').toUpperCase();
  const now = Date.now();
  db.prepare('INSERT INTO Devices(id,name,enroll_code,enroll_expires,status,created_at) VALUES(?,?,?,?,?,?)').run(id, name, code, now + 24 * 3600 * 1000, 'offline', now);
  log('DeviceCreated', `Device slot created: ${name}`, id);
  res.json({ deviceId: id, enrollCode: code, expiresInHours: 24 });
});

router.post('/devices/:id/new-code', (req, res) => {
  const code = crypto.randomBytes(4).toString('hex').toUpperCase();
  const r = db.prepare('UPDATE Devices SET enroll_code=?, enroll_expires=?, token_hash=NULL WHERE id=?').run(code, Date.now() + 24 * 3600 * 1000, req.params.id);
  if (!r.changes) return res.status(404).json({ error: 'Not found' });
  hub.kick(req.params.id);
  res.json({ enrollCode: code, expiresInHours: 24 });
});

router.post('/devices/:id/stop', (req, res) => {
  const ok = hub.sendDevice(req.params.id, { type: 'stop_request' });
  res.json({ sent: ok });
});

router.delete('/devices/:id', (req, res) => {
  hub.kick(req.params.id);
  db.prepare('DELETE FROM Devices WHERE id=?').run(req.params.id);
  log('DeviceRemoved', 'Device removed by admin', req.params.id);
  res.json({ ok: true });
});

router.get('/recordings', (req, res) => {
  const q = String(req.query.q || '').trim();
  const like = `%${q}%`;
  const rows = db.prepare(`
    SELECT r.*, d.computer_name, d.name AS device_name, d.windows_username, u.progress, u.attempts, u.last_error
    FROM Recordings r
    LEFT JOIN Devices d ON d.id=r.device_id
    LEFT JOIN TelegramUploads u ON u.recording_id=r.id
    WHERE (?='' OR d.computer_name LIKE ? OR d.name LIKE ? OR r.device_id LIKE ? OR r.telegram_message_id LIKE ? OR r.upload_status LIKE ? OR d.windows_username LIKE ?)
    ORDER BY r.start_time DESC LIMIT 500`).all(q, like, like, like, like, like, like);
  res.json(rows.map(({ file_path, ...r }) => r)); // never expose server paths
});

router.post('/recordings/:id/retry', (req, res) => {
  res.json({ ok: telegram.retry(Number(req.params.id)) });
});

router.get('/logs', (req, res) => {
  const type = String(req.query.type || '');
  const rows = type
    ? db.prepare('SELECT * FROM ActivityLogs WHERE type=? ORDER BY id DESC LIMIT 300').all(type)
    : db.prepare('SELECT * FROM ActivityLogs ORDER BY id DESC LIMIT 300').all();
  res.json(rows);
});

router.get('/settings/telegram', (req, res) => res.json(telegram.maskedSettings())); // token never returned
router.put('/settings/telegram', (req, res) => {
  telegram.saveSettings(req.body || {});
  log('TelegramSettingsChanged', 'Telegram settings updated by admin');
  res.json(telegram.maskedSettings());
});
router.post('/settings/telegram/test', async (req, res) => {
  try { res.json({ ok: true, ...(await telegram.testConnection()) }); }
  catch (e) { res.status(400).json({ ok: false, error: e.message }); }
});

module.exports = router;
