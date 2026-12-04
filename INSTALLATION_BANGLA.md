# Installation Guide (বাংলা)

> এই সিস্টেম শুধু **ব্যবহারকারীর সম্মতিতে** স্ক্রিন শেয়ার করে। EXE চালু হলে ব্যবহারকারী নিজে **Start Sharing** চাপেন, অনুমতির ডায়ালগে **Yes** দেন, শেয়ারিং চলাকালে স্ক্রিনের উপরে লাল Indicator থাকে এবং যেকোনো সময় **Stop** করা যায়। এটি লুকানো/গোপন নজরদারির জন্য নয়।

## ১. কী কী Software Install করতে হবে

**Server PC (যেখানে Dashboard চলবে):**
- Node.js **20 LTS বা নতুন** — https://nodejs.org
- FFmpeg — https://www.gyan.dev/ffmpeg/builds/ (ডাউনলোড করে `bin` ফোল্ডার PATH-এ দাও; অথবা `.env`-এ `FFMPEG_PATH=C:\ffmpeg\bin\ffmpeg.exe`)

**EXE Build করার PC:**
- .NET **8 SDK** — https://dotnet.microsoft.com/download/dotnet/8.0
- (ঐচ্ছিক) Visual Studio 2022 অথবা Build Tools — `dotnet` CLI-ই যথেষ্ট
- (ঐচ্ছিক) Inno Setup 6 — Installer বানাতে https://jrsoftware.org/isdl.php

> **.NET SDK না থাকলে:** প্রজেক্টটি GitHub-এ (Private repo) আপলোড করো → Actions ট্যাব → **Build Windows EXE** → Run workflow → শেষে Artifacts থেকে `ScreenShareClient.exe` ডাউনলোড করো। (`.env`, token কিছু আপলোড হবে না — `.gitignore` আটকাবে।)

## ২. Windows Graphics Capture API
আলাদা কিছু ইনস্টল করতে হয় না। এটি Windows 10 (1903+) / Windows 11-এর ভেতরেই আছে। প্রজেক্ট `net8.0-windows10.0.19041.0` টার্গেটে বিল্ড হয় এবং Windows SDK projection স্বয়ংক্রিয়ভাবে NuGet থেকে আসে। Windows ক্যাপচার করা মনিটরের চারপাশে হলুদ বর্ডার দেখায় — এটিও একটি অতিরিক্ত দৃশ্যমান ইন্ডিকেটর। কোনো কারণে WGC চালু না হলে GDI fallback ব্যবহার হয়।

## ৩. Telegram Bot তৈরি
1. Telegram-এ **@BotFather** → `/newbot` → নাম ও username দাও।
2. যে **Bot Token** দেবে সেটি কপি করো (কাউকে দেখাবে না)।

## ৪. Private Channel তৈরি
Telegram → New Channel → **Private** বেছে নাও।

## ৫. Bot-কে Channel Admin বানানো
Channel → Administrators → Add Administrator → তোমার Bot → **Post Messages** চালু রাখো → Save।

## ৬. Channel ID সংগ্রহ
1. Channel-এ যেকোনো একটি মেসেজ পাঠাও।
2. ব্রাউজারে খোলো: `https://api.telegram.org/bot<BOT_TOKEN>/getUpdates`
3. রেজাল্টে `"chat":{"id":-100xxxxxxxxxx` — এই `-100...` নম্বরটিই Channel ID।

## ৭. ENV Configuration
সবচেয়ে সহজ: `scripts\setup.ps1` চালালে সে নিজেই `server\.env` বানায় (র‍্যান্ডম JWT secret + তোমার admin password-এর hash)।

হাতে করতে চাইলে:
```powershell
cd server
copy .env.example .env
$env:SS_PW="তোমার-পাসওয়ার্ড"; node src/tools/hash-password.js     # হ্যাশ কপি করে ADMIN_PASSWORD_HASH-এ বসাও
```
`.env`-এ `JWT_SECRET` (লম্বা random), `ADMIN_PASSWORD_HASH`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHANNEL_ID` বসাও। Token/Channel পরে Dashboard → Telegram Settings থেকেও দেওয়া যায়।

Client-এর জন্য `windows-client\.env.client.example` → EXE-র পাশে `.env` নামে কপি করে `SERVER_URL` বসাও (Installer এটি নিজেই লিখে দেয়)। `DEVICE_ID=AUTO` মানে Device ID সার্ভার প্রথম enroll-এর সময় বানিয়ে দেয়।

## ৮. Server চালু করা
```powershell
powershell -ExecutionPolicy Bypass -File scripts\setup.ps1     # একবার
powershell -ExecutionPolicy Bypass -File scripts\start-server.ps1
```
ফাইল: **`server/src/index.js`** (start-server.ps1 এটাই চালায়)।

### HTTPS / WSS (ইন্টারনেটে ব্যবহার করলে বাধ্যতামূলক)
- **সবচেয়ে সহজ (টেস্ট):** `cloudflared tunnel --url http://localhost:3000` — একটি `https://....trycloudflare.com` ঠিকানা দেবে।
- **নিজের ডোমেইন:** Caddy ইনস্টল করে `Caddyfile`-এ লেখো:
  ```
  your-domain.com {
      reverse_proxy localhost:3000
  }
  ```
  Caddy নিজেই HTTPS + WSS সামলায়।
- অথবা `.env`-এ `TLS_CERT_PATH` ও `TLS_KEY_PATH` দাও।
- শুধু LAN-এ টেস্ট করলে `http://192.168.x.x:3000` চলবে (client-এ private IP-র জন্য http অনুমোদিত)।

## ৯. Dashboard খোলা
ব্রাউজারে `http://localhost:3000` (বা তোমার HTTPS ঠিকানা) → `.env`-এর `ADMIN_USERNAME` ও তোমার password দিয়ে Login।
প্রথমে **Telegram Settings** → Token + Channel ID → **Save & Test connection** (চ্যানেলে একটি test মেসেজ যাবে)।

## ১০. EXE Build করা
```powershell
powershell -ExecutionPolicy Bypass -File scripts\build-exe.ps1
```
ফাইল: **`scripts/build-exe.ps1`** → আউটপুট `dist\client\ScreenShareClient.exe` (Self-contained, আলাদা .NET Runtime লাগে না)।
Installer (Setup.exe) চাইলে: `scripts\build-exe.ps1 -Installer` → `dist\installer\ScreenShareClient-Setup.exe`।

বিল্ড error হলে পুরো error টেক্সট কপি করে আমাকে পাঠাও, ঠিক করে দেব।

## ১১. অন্য Windows PC-তে EXE ইনস্টল/চালানো
1. Dashboard → **Devices → Add device** → PC-র নাম দাও → **Enrollment Code** পাবে (২৪ ঘণ্টা, একবার ব্যবহারযোগ্য)।
2. ওই PC-তে `ScreenShareClient-Setup.exe` চালাও (বা শুধু `ScreenShareClient.exe` + `.env`)। Setup-এ Server URL দাও।
3. App খোলো → Server URL ঠিক আছে কিনা দেখো → **Enrollment Code** বসাও → **Connect**। (শুধু প্রথমবার; পরে credential Windows DPAPI দিয়ে এনক্রিপ্ট হয়ে সেভ থাকে।)
4. **Start Sharing** → অনুমতি ডায়ালগে **Yes** → লাল Indicator আসবে → Dashboard → **Live Monitor**-এ স্ক্রিন দেখা যাবে।
5. **Stop** চাপলে ক্যাপচার, স্ট্রিম ও রেকর্ডিং সাথে সাথে বন্ধ হয়।

## ১২. একাধিক PC Connect
প্রতিটি PC-র জন্য আলাদা **Add device** → আলাদা Enrollment Code → আলাদা Device ID ও token। Live Monitor-এ একসাথে সব sharing PC-র tile দেখা যায়।

## Recording ও Telegram — কীভাবে কাজ করে
- Sharing শুরু হলে সার্ভারে ffmpeg চালু হয়; প্রতি **৩০ মিনিটে** (`MAX_RECORDING_MINUTES`) নতুন MP4 সেগমেন্ট।
- সেগমেন্ট শেষ হলে Telegram queue-তে যায়; ক্যাপশনে PC Name, Device ID, Windows Username, তারিখ, Start/End, Duration থাকে।
- Telegram cloud Bot API-র সীমা **৫০ MB**। ফাইল বড় হলে সার্ভার নিজে compress করে; তবুও বড় হলে **failed** দেখায় (কখনো মিথ্যা success নয়) — Recordings পেজ থেকে Retry করা যায়।
- বড় ফাইল দরকার হলে নিজের Telegram Bot API server চালিয়ে `TELEGRAM_API_BASE` ও `TELEGRAM_MAX_UPLOAD_MB` বদলাও।
- Upload সফল হওয়ার (message_id পাওয়ার) **আগে** লোকাল ফাইল মোছা হয় না।
- সার্ভার ক্র্যাশ করলে অসমাপ্ত upload আবার pending হয়ে চলতে থাকে।

## সমস্যা সমাধান
| সমস্যা | সমাধান |
|---|---|
| `Configuration problem` | `server\.env`-এ JWT_SECRET ও ADMIN_PASSWORD_HASH ঠিক করো |
| `npm install` এ better-sqlite3 error | Node 20/22 **LTS** ব্যবহার করো |
| Recording হচ্ছে না | `ffmpeg -version` চালিয়ে দেখো PATH-এ আছে কিনা; Activity Logs-এ `RecordingError` দেখো |
| Telegram test fail: "not admin" | Bot-কে Channel Admin করো (Post Messages) |
| EXE: "credential expired" | Dashboard → Devices → **New code** → EXE-তে আবার Connect |
| Dashboard-এ frame আসে না | Reverse proxy-তে WebSocket upgrade চালু আছে কিনা দেখো |
