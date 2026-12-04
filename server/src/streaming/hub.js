// WebSocket hub: devices (EXE clients) push JPEG frames, dashboards (viewers) receive them.
// Recording runs server-side so Telegram token / ffmpeg never touch the client PC.
const crypto = require('crypto');
const { WebSocketServer } = require('ws');
const { cfg } = require('../config');
const { db, log, logListeners } = require('../database/db');
const { verifyAdminToken, sha256 } = require('../auth/auth');
const { Recorder } = require('../recordings/recorder');
const telegram = require('../telegram/telegram');

const deviceWss = new WebSocketServer({ noServer: true, maxPayload: 8 * 1024 * 1024 });
const viewerWss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });

const live = new Map(); // deviceId -> { ws, session, recorder, frames, bytes, lastTick, fps, kbps }

function deviceRow(id) { return db.prepare('SELECT * FROM Devices WHERE id=?').get(id); }
function publicDevice(d) {
  if (!d) return null;
  const { token_hash, enroll_code, enroll_expires, ...rest } = d;
  return rest;
}
function broadcast(obj) {
  const s = JSON.stringify(obj);
  for (const v of viewerWss.clients) if (v.readyState === 1) v.send(s);
}
function pushDevice(id) { broadcast({ type: 'device', device: publicDevice(deviceRow(id)) }); }
function sendDevice(id, obj) {
  const c = live.get(id);
  if (c && c.ws.readyState === 1) { c.ws.send(JSON.stringify(obj)); return true; }
  return false;
}

function endSession(id, reason) {
  const c = live.get(id);
  if (!c || !c.session) return Promise.resolve();
  const sess = c.session;
  const rec = c.recorder;
  c.session = null; c.recorder = null;
  db.prepare('UPDATE Sessions SET ended_at=?, end_reason=? WHERE id=?').run(Date.now(), reason, sess.id);
  db.prepare('UPDATE Devices SET sharing=0, recording=0 WHERE id=?').run(id);
  log('SharingStopped', `Sharing stopped (${reason})`, id);
  pushDevice(id);
  if (!rec) return Promise.resolve();
  return rec.stop().then(() => log('RecordingCompleted', `Recording session ${sess.id.slice(0, 8)} finalized`, id)).catch((e) => log('RecordingError', e.message, id));
}

function startSession(id, msg) {
  const c = live.get(id);
  if (!c) return;
  if (c.session) endSession(id, 'restarted');
  const sessId = crypto.randomUUID();
  const width = Math.min(8192, Math.max(0, Number(msg.width) | 0));
  const height = Math.min(8192, Math.max(0, Number(msg.height) | 0));
  const fps = Math.min(30, Math.max(1, Number(msg.fps) | 0 || 5));
  db.prepare('INSERT INTO Sessions(id,device_id,started_at,width,height,fps) VALUES(?,?,?,?,?,?)').run(sessId, id, Date.now(), width, height, fps);
  c.session = { id: sessId, width, height, fps };
  c.frames = 0; c.bytes = 0; c.lastTick = Date.now();
  db.prepare('UPDATE Devices SET sharing=1, resolution=? WHERE id=?').run(`${width}x${height}`, id);
  log('SharingStarted', `User started sharing (${width}x${height} @${fps}fps)`, id);

  if (cfg.webrtcEnabled) {
    const recorder = new Recorder({
      deviceId: id, sessionId: sessId, fps,
      onError: (m) => log('RecordingError', m, id),
      onSegment: (seg) => {
        const dur = Math.max(1, Math.round((seg.end - seg.start) / 1000));
        const r = db.prepare('INSERT INTO Recordings(device_id,session_id,seq,file_path,start_time,end_time,duration_sec,size_bytes,upload_status,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)')
          .run(id, sessId, seg.seq, seg.file, seg.start, seg.end, dur, seg.size, 'pending', Date.now());
        telegram.enqueue(r.lastInsertRowid);
        log('RecordingSegmentReady', `Segment #${seg.seq} ready (${(seg.size / 1048576).toFixed(1)} MB), queued for Telegram`, id);
        broadcast({ type: 'recordings_changed' });
      },
    });
    recorder.start();
    c.recorder = recorder;
    db.prepare('UPDATE Devices SET recording=1 WHERE id=?').run(id);
    log('RecordingStarted', 'Recording started', id);
    sendDevice(id, { type: 'recording', state: 'on' });
  }
  pushDevice(id);
}

function onDeviceMessage(id, data, isBinary) {
  const c = live.get(id);
  if (!c) return;
  c.lastSeen = Date.now();
  if (isBinary) {
    if (!c.session) return; // frames without an active, user-approved session are ignored
    if (data.length < 4 || data[0] !== 0xff || data[1] !== 0xd8) return; // JPEG only
    c.frames++; c.bytes += data.length;
    if (c.recorder) c.recorder.write(data);
    if (viewerWss.clients.size) {
      const out = Buffer.concat([Buffer.from(id, 'ascii'), data]);
      for (const v of viewerWss.clients) if (v.readyState === 1 && v.bufferedAmount < 2 * 1024 * 1024) v.send(out, { binary: true });
    }
    return;
  }
  let msg;
  try { msg = JSON.parse(data.toString()); } catch (_) { return; }
  switch (msg.type) {
    case 'hello': {
      db.prepare('UPDATE Devices SET computer_name=?, windows_username=?, windows_version=?, resolution=COALESCE(?,resolution) WHERE id=?')
        .run(String(msg.computerName || '').slice(0, 100), String(msg.username || '').slice(0, 100), String(msg.osVersion || '').slice(0, 100), msg.resolution ? String(msg.resolution).slice(0, 20) : null, id);
      pushDevice(id);
      break;
    }
    case 'share_start': startSession(id, msg); break;
    case 'share_stop': endSession(id, 'user_stopped'); break;
    case 'ping': c.ws.send('{"type":"pong"}'); break;
    default: break;
  }
}

function attach(server) {
  server.on('upgrade', (req, socket, head) => {
    let url;
    try { url = new URL(req.url, 'http://x'); } catch (_) { return socket.destroy(); }
    if (url.pathname === '/ws/device') {
      const id = String(req.headers['x-device-id'] || '');
      const auth = String(req.headers['authorization'] || '');
      const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
      const d = /^[0-9a-f]{32}$/.test(id) ? deviceRow(id) : null;
      if (!d || !d.token_hash || !token || sha256(token) !== d.token_hash) {
        log('UnauthorizedDevice', `Rejected device connection from ${req.socket.remoteAddress}`);
        socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
        return socket.destroy();
      }
      deviceWss.handleUpgrade(req, socket, head, (ws) => { ws.deviceId = id; ws.ip = (req.socket.remoteAddress || '').replace('::ffff:', ''); deviceWss.emit('connection', ws, req); });
    } else if (url.pathname === '/ws/viewer') {
      if (!verifyAdminToken(url.searchParams.get('token') || '')) {
        socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
        return socket.destroy();
      }
      viewerWss.handleUpgrade(req, socket, head, (ws) => viewerWss.emit('connection', ws, req));
    } else socket.destroy();
  });

  deviceWss.on('connection', (ws) => {
    const id = ws.deviceId;
    const old = live.get(id);
    if (old) { try { old.ws.terminate(); } catch (_) {} endSession(id, 'replaced_by_new_connection'); }
    live.set(id, { ws, session: null, recorder: null, frames: 0, bytes: 0, lastTick: Date.now(), lastSeen: Date.now(), alive: true });
    const now = Date.now();
    db.prepare(`UPDATE Devices SET status='online', ip_address=?, last_connected=?, last_seen=?, first_connected=COALESCE(first_connected,?), sharing=0, recording=0 WHERE id=?`).run(ws.ip, now, now, now, id);
    log('DeviceConnected', `Device connected from ${ws.ip}`, id);
    ws.send(JSON.stringify({ type: 'hello_ok', webrtc: cfg.webrtcEnabled }));
    pushDevice(id);
    ws.on('pong', () => { const c = live.get(id); if (c && c.ws === ws) c.alive = true; });
    ws.on('message', (data, isBinary) => { const c = live.get(id); if (c && c.ws === ws) onDeviceMessage(id, data, isBinary); });
    ws.on('close', () => {
      const c = live.get(id);
      if (!c || c.ws !== ws) return; // already replaced
      endSession(id, 'device_disconnected').finally(() => {
        live.delete(id);
        db.prepare(`UPDATE Devices SET status='offline', sharing=0, recording=0, last_seen=? WHERE id=?`).run(Date.now(), id);
        log('DeviceDisconnected', 'Device disconnected', id);
        pushDevice(id);
      });
    });
    ws.on('error', () => {});
  });

  viewerWss.on('connection', (ws) => {
    ws.send(JSON.stringify({ type: 'hello', devices: db.prepare('SELECT * FROM Devices ORDER BY created_at DESC').all().map(publicDevice) }));
    ws.on('error', () => {});
  });

  logListeners.add((row) => broadcast({ type: 'log', log: row }));
  telegram.progressListeners.add((p) => broadcast({ type: 'upload_progress', ...p }));

  // heartbeat + live stats
  setInterval(() => {
    const now = Date.now();
    for (const [id, c] of live) {
      if (!c.alive) { try { c.ws.terminate(); } catch (_) {} continue; }
      c.alive = false;
      try { c.ws.ping(); } catch (_) {}
      db.prepare('UPDATE Devices SET last_seen=? WHERE id=?').run(now, id);
    }
  }, 15000);
  setInterval(() => {
    const now = Date.now();
    for (const [id, c] of live) {
      if (!c.session) continue;
      const dt = Math.max(0.001, (now - c.lastTick) / 1000);
      const fps = c.frames / dt, kbps = (c.bytes * 8) / 1000 / dt;
      c.lastTick = now; c.frames = 0; c.bytes = 0;
      broadcast({ type: 'stats', deviceId: id, fps: Math.round(fps * 10) / 10, kbps: Math.round(kbps), width: c.session.width, height: c.session.height });
    }
  }, 2000);
}

function resetStaleState() {
  db.prepare(`UPDATE Devices SET status='offline', sharing=0, recording=0`).run();
  db.prepare(`UPDATE Sessions SET ended_at=?, end_reason='server_restart' WHERE ended_at IS NULL`).run(Date.now());
}

async function shutdown() {
  const ids = [...live.keys()];
  await Promise.all(ids.map((id) => endSession(id, 'server_shutdown')));
}

function isOnline(id) { return live.has(id); }
function kick(id) { const c = live.get(id); if (c) { try { c.ws.close(1000, 'removed'); } catch (_) {} } }

module.exports = { attach, resetStaleState, sendDevice, isOnline, kick, shutdown, publicDevice, broadcast };
