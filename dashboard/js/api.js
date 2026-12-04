const Api = (() => {
  const KEY = 'ss_admin_token';
  const getToken = () => sessionStorage.getItem(KEY) || '';
  async function req(method, url, body) {
    const r = await fetch('/api' + url, {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + getToken() },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (r.status === 401 && url !== '/login') { sessionStorage.removeItem(KEY); location.reload(); throw new Error('Session expire'); }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || 'Request failed (' + r.status + ')');
    return j;
  }
  return {
    getToken,
    setToken: (t) => sessionStorage.setItem(KEY, t),
    clear: () => sessionStorage.removeItem(KEY),
    get: (u) => req('GET', u),
    post: (u, b) => req('POST', u, b || {}),
    put: (u, b) => req('PUT', u, b || {}),
    del: (u) => req('DELETE', u),
  };
})();
