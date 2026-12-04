const path = require('path');
const dotenv = require('dotenv');
dotenv.config({ path: path.join(__dirname, '..', '.env') });

const root = path.join(__dirname, '..');
const abs = (p) => (path.isAbsolute(p) ? p : path.resolve(root, p));
const num = (v, d) => (v !== undefined && v !== '' && !Number.isNaN(Number(v)) ? Number(v) : d);

const QUALITY = { low: 30, medium: 26, high: 22 }; // x264 CRF

const cfg = {
  port: num(process.env.PORT, 3000),
  host: process.env.HOST || '0.0.0.0',
  production: (process.env.NODE_ENV || 'production') === 'production',
  databasePath: abs(process.env.DATABASE_PATH || './data/database.sqlite'),
  jwtSecret: process.env.JWT_SECRET || '',
  adminUsername: process.env.ADMIN_USERNAME || 'admin',
  adminPasswordHash: process.env.ADMIN_PASSWORD_HASH || '',
  telegramToken: process.env.TELEGRAM_BOT_TOKEN || '',
  telegramChannel: process.env.TELEGRAM_CHANNEL_ID || '',
  telegramApiBase: (process.env.TELEGRAM_API_BASE || 'https://api.telegram.org').replace(/\/+$/, ''),
  telegramMaxUploadMb: num(process.env.TELEGRAM_MAX_UPLOAD_MB, 49),
  recordingDir: abs(process.env.RECORDING_DIRECTORY || './recordings'),
  segmentMinutes: num(process.env.MAX_RECORDING_MINUTES, 30),
  videoQuality: (process.env.VIDEO_QUALITY || 'medium').toLowerCase(),
  crf: QUALITY[(process.env.VIDEO_QUALITY || 'medium').toLowerCase()] || 26,
  maxrateKbps: num(process.env.VIDEO_MAXRATE_KBPS, 200),
  uploadRetryLimit: num(process.env.UPLOAD_RETRY_LIMIT, 5),
  uploadRetryDelay: num(process.env.UPLOAD_RETRY_DELAY, 10000),
  deleteAfterUpload: (process.env.DELETE_AFTER_UPLOAD || 'true') === 'true',
  webrtcEnabled: (process.env.WEBRTC_ENABLED || 'true') === 'true',
  ffmpegPath: process.env.FFMPEG_PATH || 'ffmpeg',
  tlsCert: process.env.TLS_CERT_PATH ? abs(process.env.TLS_CERT_PATH) : '',
  tlsKey: process.env.TLS_KEY_PATH ? abs(process.env.TLS_KEY_PATH) : '',
  dashboardDir: path.resolve(root, '..', 'dashboard'),
};

function validate() {
  const problems = [];
  if (!cfg.jwtSecret || cfg.jwtSecret === 'CHANGE_THIS_SECRET' || cfg.jwtSecret.length < 16)
    problems.push('JWT_SECRET set koro (minimum 16 character, random).');
  if (!cfg.adminPasswordHash || cfg.adminPasswordHash === 'CHANGE_THIS_HASH')
    problems.push('ADMIN_PASSWORD_HASH set koro: npm run hash-password -- "tomar-password"');
  return problems;
}

module.exports = { cfg, validate };
