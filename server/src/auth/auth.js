const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const { cfg } = require('../config');
const { db, log } = require('../database/db');

// Sync admin from .env into AdminUsers table
function syncAdmin() {
  if (!cfg.adminPasswordHash || cfg.adminPasswordHash === 'CHANGE_THIS_HASH') return;
  db.prepare(
    'INSERT INTO AdminUsers(username,password_hash) VALUES(?,?) ON CONFLICT(username) DO UPDATE SET password_hash=excluded.password_hash'
  ).run(cfg.adminUsername, cfg.adminPasswordHash);
}

// very small in-memory login rate limit
const attempts = new Map();
function rateLimited(ip) {
  const now = Date.now();
  const a = (attempts.get(ip) || []).filter((t) => now - t < 15 * 60 * 1000);
  attempts.set(ip, a);
  return a.length >= 8;
}

async function login(req, res) {
  const ip = req.ip;
  if (rateLimited(ip)) return res.status(429).json({ error: 'Onek beshi chesta. 15 minute pore abar try koro.' });
  const { username, password } = req.body || {};
  const user = db.prepare('SELECT * FROM AdminUsers WHERE username=?').get(String(username || ''));
  const ok = user && bcrypt.compareSync(String(password || ''), user.password_hash);
  if (!ok) {
    attempts.get(ip).push(Date.now());
    log('AdminLoginFailed', `Failed admin login from ${ip}`);
    return res.status(401).json({ error: 'Username ba password vul.' });
  }
  const token = jwt.sign({ sub: user.username, role: 'admin' }, cfg.jwtSecret, { expiresIn: '12h' });
  log('AdminLogin', `Admin ${user.username} logged in from ${ip}`);
  res.json({ token, username: user.username });
}

function verifyAdminToken(token) {
  try {
    const p = jwt.verify(token, cfg.jwtSecret);
    return p && p.role === 'admin' ? p : null;
  } catch (_) {
    return null;
  }
}

function requireAdmin(req, res, next) {
  const h = req.headers.authorization || '';
  const p = h.startsWith('Bearer ') ? verifyAdminToken(h.slice(7)) : null;
  if (!p) return res.status(401).json({ error: 'Unauthorized' });
  req.admin = p;
  next();
}

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const newToken = () => crypto.randomBytes(32).toString('hex');

module.exports = { syncAdmin, login, verifyAdminToken, requireAdmin, sha256, newToken };
