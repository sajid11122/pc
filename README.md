# Screen Share System (Windows EXE + Web Dashboard + Telegram Archive)

Consent-based screen sharing: user nijer icchay **Start Sharing** chape, screen e lal indicator thake, jekono shomoy **Stop** kora jay.

```
Windows EXE (C# .NET 8, Windows Graphics Capture)
   | JPEG frames over WSS (per-device token)
   v
Node.js server (Express + ws + SQLite) ---> Dashboard (Live Monitor, Devices, Recordings, ...)
   | ffmpeg: H.264, 30-minute MP4 segments
   v
Telegram Bot API ---> Private Telegram Channel (archive)   (metadata + message_id in SQLite)
```

## Quick start
| Kaj | Command / File |
|---|---|
| Server setup (ekbar) | `powershell -ExecutionPolicy Bypass -File scripts\setup.ps1` |
| Server chalu | `scripts\start-server.ps1`  (ba `cd server && npm start`) |
| Dashboard | browser: `http://localhost:3000` |
| EXE build | `powershell -ExecutionPolicy Bypass -File scripts\build-exe.ps1` -> `dist\client\ScreenShareClient.exe` |
| Installer | `scripts\build-exe.ps1 -Installer` (Inno Setup 6 lagbe) |
| EXE auto-build (PC te .NET na thakle) | GitHub Actions: `.github/workflows/build-windows-client.yml` |

Details: **INSTALLATION_BANGLA.md**

## Design decisions (spec theke jeta alada)
* **Transport:** frames WebSocket (WSS) diye JPEG hishebe jay, WebRTC na. Karon: WebRTC video encoder .NET e production-grade pawa kothin; WebSocket+JPEG simple, firewall/proxy friendly, ar server ke exact frame diye recording korte dey. (`WEBRTC_ENABLED` env eta server-side recording on/off kore.)
* **Recording server-side:** ffmpeg server e chole, client e na. Tai Telegram token kokhono client PC te jay na, ar "Telegram upload confirm na hole local file delete hobe na" rule server e enforce hoy.
* **Capture:** Windows Graphics Capture (Direct3D11). Init fail korle GDI fallback.
* **Security:** admin login (bcrypt + JWT), per-device token (DPAPI te encrypted, server e sudhu SHA-256 hash), one-time enrollment code, login rate-limit, unauthorized device reject, token Frontend e kokhono jay na.

## Limits (honest)
* Telegram cloud Bot API: max **50 MB** per file. 30 min video ~200 kbps cap korle ~45 MB hoy; beshi hole auto-compress, tarpor-o beshi hole "failed" (retry button).
* Per-frame latency/FPS ~5 FPS default (screen monitoring er jonno), cinema-grade video na.
* HTTPS/WSS: Caddy / Cloudflare Tunnel / `TLS_CERT_PATH` -- INSTALLATION_BANGLA.md dekho.
