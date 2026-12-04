const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const { cfg } = require('../config');

fs.mkdirSync(path.dirname(cfg.databasePath), { recursive: true });
const db = new Database(cfg.databasePath);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
CREATE TABLE IF NOT EXISTS Devices (
  id TEXT PRIMARY KEY,
  name TEXT,
  computer_name TEXT,
  windows_username TEXT,
  windows_version TEXT,
  ip_address TEXT,
  token_hash TEXT,
  enroll_code TEXT,
  enroll_expires INTEGER,
  first_connected INTEGER,
  last_connected INTEGER,
  last_seen INTEGER,
  status TEXT DEFAULT 'offline',
  sharing INTEGER DEFAULT 0,
  recording INTEGER DEFAULT 0,
  resolution TEXT,
  created_at INTEGER
);
CREATE TABLE IF NOT EXISTS Sessions (
  id TEXT PRIMARY KEY,
  device_id TEXT NOT NULL,
  started_at INTEGER,
  ended_at INTEGER,
  width INTEGER, height INTEGER, fps INTEGER,
  end_reason TEXT
);
CREATE TABLE IF NOT EXISTS Recordings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  device_id TEXT NOT NULL,
  session_id TEXT,
  seq INTEGER,
  file_path TEXT,
  start_time INTEGER,
  end_time INTEGER,
  duration_sec INTEGER,
  size_bytes INTEGER,
  upload_status TEXT DEFAULT 'pending',
  telegram_message_id TEXT,
  telegram_chat TEXT,
  created_at INTEGER
);
CREATE TABLE IF NOT EXISTS TelegramUploads (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  recording_id INTEGER NOT NULL UNIQUE,
  status TEXT DEFAULT 'pending',
  attempts INTEGER DEFAULT 0,
  progress INTEGER DEFAULT 0,
  last_error TEXT,
  next_try INTEGER DEFAULT 0,
  message_id TEXT,
  updated_at INTEGER
);
CREATE TABLE IF NOT EXISTS ActivityLogs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts INTEGER,
  device_id TEXT,
  type TEXT,
  message TEXT
);
CREATE TABLE IF NOT EXISTS AdminUsers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS ServerSettings (
  key TEXT PRIMARY KEY,
  value TEXT
);
CREATE INDEX IF NOT EXISTS idx_rec_device ON Recordings(device_id);
CREATE INDEX IF NOT EXISTS idx_log_ts ON ActivityLogs(ts);
`);

function getSetting(key, fallback = '') {
  const r = db.prepare('SELECT value FROM ServerSettings WHERE key=?').get(key);
  return r && r.value !== null && r.value !== '' ? r.value : fallback;
}
function setSetting(key, value) {
  db.prepare('INSERT INTO ServerSettings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, value);
}

const logListeners = new Set();
function log(type, message, deviceId = null) {
  const row = { ts: Date.now(), device_id: deviceId, type, message };
  db.prepare('INSERT INTO ActivityLogs(ts,device_id,type,message) VALUES(?,?,?,?)').run(row.ts, deviceId, type, message);
  for (const fn of logListeners) { try { fn(row); } catch (_) {} }
  console.log(`[${new Date(row.ts).toISOString()}] ${type}${deviceId ? ' (' + deviceId.slice(0, 8) + ')' : ''}: ${message}`);
}

module.exports = { db, getSetting, setSetting, log, logListeners };
