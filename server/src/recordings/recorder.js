// One Recorder per sharing session. Receives JPEG frames, encodes H.264 with ffmpeg,
// and cuts a new MP4 every MAX_RECORDING_MINUTES (default 30).
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { cfg } = require('../config');

class Recorder {
  /**
   * @param {{deviceId:string, sessionId:string, fps:number, onSegment:(seg:object)=>void, onError:(msg:string)=>void}} o
   */
  constructor(o) {
    this.o = o;
    this.segSec = Math.max(1, Math.round(cfg.segmentMinutes * 60));
    this.dir = path.join(cfg.recordingDir, o.deviceId, o.sessionId);
    this.startedAt = 0;
    this.emitted = new Set();
    this.proc = null;
    this.closed = null;
    this.stderrTail = '';
    this.framesIn = 0;
  }

  start() {
    fs.mkdirSync(this.dir, { recursive: true });
    const fps = Math.min(30, Math.max(1, this.o.fps || 5));
    const rate = cfg.maxrateKbps;
    const args = [
      '-hide_banner', '-loglevel', 'warning',
      '-f', 'image2pipe', '-use_wallclock_as_timestamps', '1', '-c:v', 'mjpeg', '-i', 'pipe:0',
      '-vf', `fps=${fps},scale=trunc(iw/2)*2:trunc(ih/2)*2`,
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', String(cfg.crf),
      '-maxrate', `${rate}k`, '-bufsize', `${rate * 2}k`, '-pix_fmt', 'yuv420p',
      '-force_key_frames', `expr:gte(t,n_forced*${this.segSec})`,
      '-f', 'segment', '-segment_time', String(this.segSec), '-segment_format', 'mp4',
      '-segment_format_options', 'movflags=+faststart', '-reset_timestamps', '1',
      path.join(this.dir, 'seg_%03d.mp4'),
    ];
    this.startedAt = Date.now();
    this.proc = spawn(cfg.ffmpegPath, args, { stdio: ['pipe', 'ignore', 'pipe'], windowsHide: true });
    this.proc.stdin.on('error', () => {});
    this.proc.stderr.on('data', (d) => { this.stderrTail = (this.stderrTail + d.toString()).slice(-800); });
    this.closed = new Promise((resolve) => {
      this.proc.on('error', (e) => { this.o.onError(`ffmpeg start failed: ${e.message}`); resolve(); });
      this.proc.on('close', (code) => {
        if (code !== 0 && this.stderrTail) this.o.onError(`ffmpeg exit ${code}: ${this.stderrTail.trim().slice(-300)}`);
        resolve();
      });
    });
    this.timer = setInterval(() => this.scan(false), 3000);
  }

  write(buf) {
    if (!this.proc || !this.proc.stdin.writable) return;
    if (this.proc.stdin.writableLength > 25 * 1024 * 1024) return; // overloaded: drop frame, never block server
    this.framesIn++;
    this.proc.stdin.write(buf);
  }

  segFiles() {
    try {
      return fs.readdirSync(this.dir).filter((f) => /^seg_\d+\.mp4$/.test(f)).sort();
    } catch (_) { return []; }
  }

  // finished = true: ffmpeg is closed so every file is complete.
  scan(finished) {
    const files = this.segFiles();
    files.forEach((f, i) => {
      if (this.emitted.has(f)) return;
      const isLast = i === files.length - 1;
      if (isLast && !finished) return; // newest file is still being written
      const full = path.join(this.dir, f);
      let size = 0;
      try { size = fs.statSync(full).size; } catch (_) { return; }
      this.emitted.add(f);
      if (size < 1024) { try { fs.unlinkSync(full); } catch (_) {} return; }
      const seq = parseInt(f.match(/\d+/)[0], 10);
      const start = this.startedAt + seq * this.segSec * 1000;
      const end = isLast ? Math.max(start + 1000, this.endedAt || Date.now()) : start + this.segSec * 1000;
      this.o.onSegment({ file: full, seq: seq + 1, start, end, size });
    });
  }

  async stop() {
    this.endedAt = Date.now();
    clearInterval(this.timer);
    try { this.proc.stdin.end(); } catch (_) {}
    const t = setTimeout(() => { try { this.proc.kill('SIGKILL'); } catch (_) {} }, 20000);
    await this.closed;
    clearTimeout(t);
    this.scan(true);
  }
}

module.exports = { Recorder };
