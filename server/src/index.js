const fs = require('fs');
const http = require('http');
const https = require('https');
const express = require('express');
const { cfg, validate } = require('./config');

const problems = validate();
if (problems.length) {
  console.error('\n❌ Configuration problem:\n - ' + problems.join('\n - ') + '\n\nserver/.env file thik koro (server/.env.example dekho).\n');
  process.exit(1);
}

const { syncAdmin } = require('./auth/auth');
const routes = require('./api/routes');
const hub = require('./streaming/hub');
const telegram = require('./telegram/telegram');
const { db, log } = require('./database/db');

fs.mkdirSync(cfg.recordingDir, { recursive: true });
syncAdmin();
hub.resetStaleState();

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' blob: data:; connect-src 'self' ws: wss:; style-src 'self' 'unsafe-inline'; script-src 'self'");
  next();
});
app.use(express.json({ limit: '200kb' }));
app.get('/health', (req, res) => res.json({ ok: true }));
app.use('/api', routes);
app.use(express.static(cfg.dashboardDir));
app.use((err, req, res, next) => { console.error(err); res.status(500).json({ error: 'Server error' }); });

let server;
let scheme = 'http';
if (cfg.tlsCert && cfg.tlsKey) {
  server = https.createServer({ cert: fs.readFileSync(cfg.tlsCert), key: fs.readFileSync(cfg.tlsKey) }, app);
  scheme = 'https';
} else {
  server = http.createServer(app);
}
hub.attach(server);
telegram.startWorker();

server.listen(cfg.port, cfg.host, () => {
  console.log(`\n✅ Server chalu: ${scheme}://localhost:${cfg.port}  (Dashboard)`);
  console.log(`   WebSocket: ${scheme === 'https' ? 'wss' : 'ws'}://<server>:${cfg.port}/ws/device`);
  if (scheme === 'http') console.log('   ⚠ HTTPS/WSS nai. Internet e use korte hole Caddy/Cloudflare Tunnel ba TLS_CERT_PATH set koro.');
  log('ServerStarted', `Server started on port ${cfg.port}`);
});

let closing = false;
async function stop() {
  if (closing) return; closing = true;
  console.log('\nShutting down, finalizing recordings...');
  await hub.shutdown();
  try { db.close(); } catch (_) {}
  process.exit(0);
}
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
