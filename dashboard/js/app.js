(() => {
  const $app = document.getElementById('app');
  const state = { devices: new Map(), stats: new Map(), ws: null, page: 'overview', bigTile: null, uploadProg: new Map() };
  const PAGES = [['overview', 'Overview'], ['devices', 'Devices'], ['live', 'Live Monitor'], ['recordings', 'Recordings'], ['telegram', 'Telegram Settings'], ['logs', 'Activity Logs']];

  // ---------- tiny DOM helper (always escapes text) ----------
  function h(tag, attrs, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === 'class') e.className = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else if (v !== false && v != null) e.setAttribute(k, v);
    }
    for (const k of kids.flat()) if (k != null && k !== false) e.append(k.nodeType ? k : document.createTextNode(String(k)));
    return e;
  }
  const fmtT = (t) => (t ? new Date(t).toLocaleString() : '-');
  const fmtD = (s) => { s = Math.round(s || 0); return `${Math.floor(s / 60)}m ${s % 60}s`; };
  const pill = (txt, cls) => h('span', { class: 'pill ' + (cls || '') }, txt);
  const statusPill = (d) => d.sharing ? pill('● SHARING', 'live') : d.status === 'online' ? pill('online', 'ok') : pill('offline', 'bad');
  const upPill = (s) => pill(s, s === 'uploaded' ? 'ok' : s === 'failed' ? 'bad' : 'warn');

  // ---------- login ----------
  function showLogin(msg) {
    const u = h('input', { type: 'text', placeholder: 'Username', autocomplete: 'username' });
    const p = h('input', { type: 'password', placeholder: 'Password', autocomplete: 'current-password' });
    const err = h('div', { class: 'err' }, msg || '');
    const go = async () => {
      try {
        const r = await Api.post('/login', { username: u.value, password: p.value });
        Api.setToken(r.token); start();
      } catch (e) { err.textContent = e.message; }
    };
    p.addEventListener('keydown', (e) => e.key === 'Enter' && go());
    $app.replaceChildren(h('div', { class: 'login' }, h('div', { class: 'card' },
      h('h1', {}, '🖥 Screen Share Dashboard'), h('label', {}, 'Username'), u, h('label', {}, 'Password'), p,
      h('div', { style: 'margin-top:16px' }, h('button', { class: 'btn pri', onclick: go }, 'Login')), err)));
  }

  // ---------- shell ----------
  function shell() {
    const nav = h('div', { class: 'nav' }, PAGES.map(([id, label]) => h('a', { 'data-p': id, onclick: () => { location.hash = id; } }, label)));
    const main = h('div', { class: 'main', id: 'main' });
    $app.replaceChildren(h('div', { class: 'layout' }, h('div', { class: 'side' },
      h('div', { class: 'brand' }, 'Screen Share', h('small', {}, 'Consent-based monitor')), nav, h('div', { class: 'grow' }),
      h('a', { class: 'btn', onclick: () => { Api.clear(); location.reload(); } }, 'Logout')), main));
  }
  async function render() {
    const id = (location.hash || '#overview').slice(1);
    state.page = PAGES.some((p) => p[0] === id) ? id : 'overview';
    document.querySelectorAll('.nav a').forEach((a) => a.classList.toggle('on', a.dataset.p === state.page));
    const main = document.getElementById('main');
    if (!main) return;
    try { await pages[state.page](main); } catch (e) { main.replaceChildren(h('div', { class: 'card err' }, e.message)); }
  }

  // ---------- pages ----------
  const pages = {
    async overview(m) {
      const o = await Api.get('/overview');
      const st = (n, l) => h('div', { class: 'card stat' }, h('div', { class: 'n' }, n), h('div', { class: 'l' }, l));
      m.replaceChildren(h('h1', {}, 'Overview'), h('div', { class: 'grid cards' },
        st(o.totalDevices, 'Total Devices'), st(o.online, 'Online Devices'), st(o.offline, 'Offline Devices'),
        st(o.sharing, 'Currently Sharing'), st(o.totalRecordings, 'Total Recordings'),
        st(`${o.uploads.uploaded} ✔ / ${o.uploads.pending} ⏳ / ${o.uploads.failed} ✖`, 'Telegram Uploads (done / pending / failed)')),
        o.telegramConfigured ? null : h('div', { class: 'card', style: 'margin-top:14px;border-color:#6a5420' }, '⚠ Telegram ekhono configure kora hoy nai. "Telegram Settings" page e jao.'));
    },

    async devices(m) {
      const list = await Api.get('/devices');
      list.forEach((d) => state.devices.set(d.id, d));
      const add = async () => {
        const name = prompt('PC er naam (e.g. PC-01):');
        if (!name) return;
        const r = await Api.post('/devices', { name });
        modal('Notun Device', h('div', {}, h('p', {}, 'Ei PC te EXE chalu kore ei Enrollment Code ta boshao (24 ghontar moddhe, ekbar use kora jabe):'),
          h('p', {}, h('code', { style: 'font-size:22px;letter-spacing:3px' }, r.enrollCode)), h('p', { class: 'muted' }, 'Device ID: ' + r.deviceId)), render);
      };
      const rows = list.map((d) => h('tr', {},
        h('td', {}, d.computer_name || d.name || '-'), h('td', {}, d.windows_username || '-'), h('td', {}, h('code', {}, d.id.slice(0, 8) + '…')),
        h('td', {}, d.ip_address || '-'), h('td', {}, statusPill(d)), h('td', {}, d.recording ? pill('REC', 'live') : '-'),
        h('td', {}, d.windows_version || '-'), h('td', {}, fmtT(d.first_connected)), h('td', {}, d.status === 'online' ? 'now' : fmtT(d.last_seen)),
        h('td', {}, h('div', { class: 'row', style: 'margin:0' },
          d.sharing ? h('button', { class: 'btn sm', onclick: async () => { await Api.post(`/devices/${d.id}/stop`); } }, 'Stop') : null,
          h('button', { class: 'btn sm', title: 'Notun enrollment code (purono credential bondho hobe)', onclick: async () => { if (!confirm('Notun code toiri korle ei PC er purono credential bondho hobe. Continue?')) return; const r = await Api.post(`/devices/${d.id}/new-code`); modal('Notun Code', h('code', { style: 'font-size:22px' }, r.enrollCode), render); } }, 'New code'),
          h('button', { class: 'btn sm dng', onclick: async () => { if (confirm('Device remove korbe?')) { await Api.del('/devices/' + d.id); render(); } } }, 'Remove')))));
      m.replaceChildren(h('h1', {}, 'Devices'), h('div', { class: 'row' }, h('button', { class: 'btn pri', onclick: add }, '+ Add device')),
        h('div', { class: 'tw' }, h('table', {}, h('thead', {}, h('tr', {}, ['PC Name', 'Username', 'Device ID', 'IP', 'Status', 'Recording', 'Windows', 'First connected', 'Last seen', ''].map((x) => h('th', {}, x)))), h('tbody', {}, rows))));
    },

    async live(m) {
      const list = await Api.get('/devices');
      list.forEach((d) => state.devices.set(d.id, d));
      const grid = h('div', { class: 'grid live-grid', id: 'livegrid' });
      m.replaceChildren(h('h1', {}, 'Live Monitor'), h('div', { class: 'muted', style: 'margin-bottom:12px' }, 'Shudhu jara nijer icchay Start Sharing koreche tader screen ekhane dekha jay. Tile e click korle boro hoy.'), grid);
      drawLive();
    },

    async recordings(m) {
      const q = h('input', { type: 'search', placeholder: 'Search: PC name, device ID, status, Telegram message ID…' });
      const box = h('div', { class: 'tw' });
      const load = async () => {
        const rows = await Api.get('/recordings?q=' + encodeURIComponent(q.value));
        box.replaceChildren(h('table', {}, h('thead', {}, h('tr', {}, ['PC', '#', 'Start', 'End', 'Duration', 'Size', 'Upload', 'Telegram msg', 'Channel', ''].map((x) => h('th', {}, x)))),
          h('tbody', {}, rows.map((r) => h('tr', { 'data-rid': r.id },
            h('td', {}, r.computer_name || r.device_name || r.device_id.slice(0, 8)), h('td', {}, String(r.seq).padStart(3, '0')), h('td', {}, fmtT(r.start_time)), h('td', {}, fmtT(r.end_time)),
            h('td', {}, fmtD(r.duration_sec)), h('td', {}, (r.size_bytes / 1048576).toFixed(1) + ' MB'),
            h('td', {}, upPill(r.upload_status), r.upload_status === 'uploading' ? h('div', { class: 'bar-prog' }, h('i', { style: `width:${r.progress || 0}%` })) : null, r.last_error ? h('div', { class: 'muted', style: 'font-size:11px;max-width:260px' }, r.last_error) : null),
            h('td', {}, r.telegram_message_id || '-'), h('td', {}, r.telegram_chat || '-'),
            h('td', {}, ['failed', 'retrying'].includes(r.upload_status) ? h('button', { class: 'btn sm', onclick: async () => { await Api.post(`/recordings/${r.id}/retry`); load(); } }, 'Retry') : null))))));
      };
      q.addEventListener('input', () => { clearTimeout(q._t); q._t = setTimeout(load, 300); });
      m.replaceChildren(h('h1', {}, 'Recordings'), h('div', { class: 'row' }, q), box);
      state.reloadRecordings = load;
      await load();
    },

    async telegram(m) {
      const s = await Api.get('/settings/telegram');
      const tok = h('input', { type: 'password', placeholder: s.tokenSet ? `Set (${s.tokenMasked}) — notun dile replace hobe` : '123456:ABC…', autocomplete: 'off' });
      const ch = h('input', { type: 'text', value: s.channel, placeholder: '-100xxxxxxxxxx' });
      const base = h('input', { type: 'text', value: s.apiBase });
      const mx = h('input', { type: 'number', value: s.maxMb, min: 1, max: 2000 });
      const out = h('div', { class: 'err', style: 'color:var(--text)' });
      const save = async () => { await Api.put('/settings/telegram', { token: tok.value, channel: ch.value, apiBase: base.value, maxMb: mx.value }); tok.value = ''; out.textContent = '✔ Saved'; };
      const test = async () => { out.textContent = 'Testing…'; try { await save(); const r = await Api.post('/settings/telegram/test'); out.textContent = `✔ OK — Bot @${r.bot}, Channel "${r.channel}" (${r.channelType}). Channel e test message pathano hoyeche.`; } catch (e) { out.textContent = '✖ ' + e.message; } };
      m.replaceChildren(h('h1', {}, 'Telegram Settings'), h('div', { class: 'card form' },
        h('label', {}, 'Bot Token (server e rakha hoy, kokhono browser e fire ashe na)'), tok,
        h('label', {}, 'Channel ID'), ch, h('label', {}, 'Bot API Base URL (local Bot API server hole http://127.0.0.1:8081)'), base,
        h('label', {}, 'Max upload size (MB) — cloud Bot API: 50 MB er niche (49 rakho)'), mx,
        h('div', { class: 'row', style: 'margin-top:16px' }, h('button', { class: 'btn pri', onclick: save }, 'Save'), h('button', { class: 'btn', onclick: test }, 'Save & Test connection')), out,
        h('p', { class: 'muted' }, `Retry limit: ${s.retryLimit}, delay: ${s.retryDelayMs / 1000}s (server .env theke). Failed upload "Recordings" page theke Retry kora jay.`)));
    },

    async logs(m) {
      const rows = await Api.get('/logs');
      const body = h('tbody', {}, rows.map(logRow));
      state.logBody = body;
      m.replaceChildren(h('h1', {}, 'Activity Logs'), h('div', { class: 'tw' }, h('table', {}, h('thead', {}, h('tr', {}, ['Time', 'Event', 'Device', 'Details'].map((x) => h('th', {}, x)))), body)));
    },
  };
  const logRow = (r) => h('tr', {}, h('td', {}, fmtT(r.ts)), h('td', {}, pill(r.type, /Failed|Error|Unauthorized/.test(r.type) ? 'bad' : /Completed|Connected|Started/.test(r.type) ? 'ok' : '')), h('td', {}, r.device_id ? r.device_id.slice(0, 8) : '-'), h('td', {}, r.message));

  function modal(title, body, onClose) {
    const close = () => { mm.remove(); onClose && onClose(); };
    const mm = h('div', { class: 'modal' }, h('div', { class: 'card' }, h('h1', {}, title), body, h('div', { style: 'margin-top:16px' }, h('button', { class: 'btn pri', onclick: close }, 'OK'))));
    document.body.append(mm);
  }

  // ---------- live tiles ----------
  function drawLive() {
    const grid = document.getElementById('livegrid');
    if (!grid) return;
    const sharing = [...state.devices.values()].filter((d) => d.sharing);
    const keep = new Set(sharing.map((d) => d.id));
    [...grid.children].forEach((c) => { if (!keep.has(c.dataset.id)) c.remove(); });
    if (!sharing.length && !grid.querySelector('.empty')) grid.append(h('div', { class: 'card muted empty' }, 'Ekhon kono PC screen share korche na.'));
    if (sharing.length) grid.querySelector('.empty')?.remove();
    for (const d of sharing) {
      let t = grid.querySelector(`[data-id="${d.id}"]`);
      if (!t) {
        t = h('div', { class: 'tile', 'data-id': d.id, onclick: () => { state.bigTile = state.bigTile === d.id ? null : d.id; drawLive(); } },
          h('div', { class: 'vid' }, h('img', { alt: '' })), h('div', { class: 'bar' }, h('b', { class: 'nm' }), h('span', { class: 'q' }), h('span', { class: 'rs' }), h('span', {}, pill('● SHARING', 'live'))));
        grid.append(t);
      }
      t.classList.toggle('big', state.bigTile === d.id);
      t.querySelector('.nm').textContent = d.computer_name || d.name || d.id.slice(0, 8);
      updateTileStats(d.id);
    }
  }
  function updateTileStats(id) {
    const t = document.querySelector(`#livegrid [data-id="${id}"]`);
    if (!t) return;
    const s = state.stats.get(id);
    const q = s ? (s.fps >= 3.5 ? 'Good' : s.fps >= 1.5 ? 'Fair' : 'Poor') : '-';
    t.querySelector('.q').textContent = s ? `Quality: ${q} · ${s.fps} FPS · ${s.kbps} kbps` : 'waiting…';
    t.querySelector('.rs').textContent = s ? `${s.width}x${s.height}` : '';
  }

  // ---------- websocket ----------
  function connectWs() {
    clearTimeout(state.wsTimer);
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${proto}://${location.host}/ws/viewer?token=${encodeURIComponent(Api.getToken())}`);
    ws.binaryType = 'arraybuffer';
    state.ws = ws;
    ws.onmessage = (ev) => {
      if (typeof ev.data !== 'string') {
        const id = new TextDecoder().decode(new Uint8Array(ev.data, 0, 32));
        const img = document.querySelector(`#livegrid [data-id="${id}"] img`);
        if (!img) return;
        const url = URL.createObjectURL(new Blob([ev.data.slice(32)], { type: 'image/jpeg' }));
        const old = img.src;
        img.onload = () => { if (old.startsWith('blob:')) URL.revokeObjectURL(old); };
        img.src = url;
        return;
      }
      const m = JSON.parse(ev.data);
      if (m.type === 'hello') m.devices.forEach((d) => state.devices.set(d.id, d));
      else if (m.type === 'device' && m.device) {
        state.devices.set(m.device.id, m.device);
        if (!m.device.sharing) state.stats.delete(m.device.id);
        if (state.page === 'live') drawLive();
        else if (['overview', 'devices'].includes(state.page)) { clearTimeout(state.rt); state.rt = setTimeout(render, 400); }
      } else if (m.type === 'stats') { state.stats.set(m.deviceId, m); updateTileStats(m.deviceId); }
      else if (m.type === 'log' && state.page === 'logs' && state.logBody) state.logBody.prepend(logRow(m.log));
      else if (m.type === 'recordings_changed' && state.page === 'recordings' && state.reloadRecordings) state.reloadRecordings();
      else if (m.type === 'upload_progress') {
        const bar = document.querySelector(`tr[data-rid="${m.recordingId}"] .bar-prog i`);
        if (bar) bar.style.width = m.progress + '%';
      }
    };
    ws.onclose = () => { state.wsTimer = setTimeout(() => Api.getToken() && connectWs(), 3000); };
  }

  function start() {
    shell();
    window.addEventListener('hashchange', render);
    connectWs();
    render();
  }
  if (Api.getToken()) start(); else showLogin();
})();
