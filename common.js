// MyCo core: one sign-in shared by every app inside MyCo (MB Collect now, Pokellect later).
// Loaded after config.js on every page. Exposes window.MyCo.
(function () {
  const { SUPABASE_URL, SUPABASE_ANON_KEY } = window.APP_CONFIG;
  const SESSION_KEY = 'myco_session';
  const OLD_SESSION_KEY = 'mbcollect_session'; // from the standalone MB Collect app, if it ran on this address
  // Supabase needs an email and a 6+ character password, so the username and PIN are turned into those
  // behind the scenes. Nobody is emailed anything. Existing accounts use this domain: do not change it.
  const LOGIN_DOMAIN = 'mbcollect.app';

  function read() {
    try { return JSON.parse(localStorage.getItem(SESSION_KEY) || localStorage.getItem(OLD_SESSION_KEY) || 'null'); }
    catch { return null; }
  }
  let session = read();
  const outHandlers = [];
  let swReg = null;

  function write(s) {
    session = s;
    try {
      if (s) localStorage.setItem(SESSION_KEY, JSON.stringify(s));
      else { localStorage.removeItem(SESSION_KEY); localStorage.removeItem(OLD_SESSION_KEY); }
    } catch {}
  }
  // Each app keeps its offline copy under a key that ends with the person's id, so signing out can clear them all.
  function clearUserCaches(id) {
    try { for (const k of Object.keys(localStorage)) if (id && k.endsWith(id)) localStorage.removeItem(k); } catch {}
  }
  function fireSignedOut() { outHandlers.forEach(f => { try { f(); } catch {} }); }
  function endSession() {
    if (session) clearUserCaches(session.user.id);
    write(null);
    fireSignedOut();
  }

  async function authCall(path, body, bearer) {
    const headers = { apikey: SUPABASE_ANON_KEY, 'Content-Type': 'application/json' };
    if (bearer) headers.Authorization = 'Bearer ' + bearer;
    const r = await fetch(`${SUPABASE_URL}/auth/v1/${path}`, { method: 'POST', headers, body: JSON.stringify(body || {}) });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) {
      const e = new Error(data.msg || data.error_description || data.message || ('Error ' + r.status));
      e.status = r.status; throw e;
    }
    return data;
  }
  const sessionFrom = d => ({
    access_token: d.access_token, refresh_token: d.refresh_token,
    expires_at: d.expires_at || Math.floor(Date.now() / 1000) + d.expires_in,
    user: { id: d.user.id, email: d.user.email, name: (d.user.email || '').split('@')[0] },
  });

  let refreshing = null;
  function refreshSession() {
    if (!session) return Promise.resolve(false);
    if (!refreshing) {
      refreshing = authCall('token?grant_type=refresh_token', { refresh_token: session.refresh_token })
        .then(d => { write(sessionFrom(d)); return true; })
        .catch(e => { if (e.status >= 400 && e.status < 500) { endSession(); return false; } throw e; })
        .finally(() => { refreshing = null; });
    }
    return refreshing;
  }
  async function token() {
    if (!session) return null;
    if (session.expires_at - 60 < Date.now() / 1000) { try { await refreshSession(); } catch {} }
    return session?.access_token || null;
  }

  // Every database call goes through here so it carries the signed-in person's token.
  async function api(path, opts = {}, retry = true) {
    const t = await token();
    if (!t) throw new Error('signed out');
    const r = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, { ...opts, cache: 'no-store',
      headers: { apikey: SUPABASE_ANON_KEY, Authorization: 'Bearer ' + t, ...(opts.headers || {}) } });
    if (r.status === 401 && retry && await refreshSession()) return api(path, opts, false);
    return r;
  }

  async function signIn(username, pin) {
    username = String(username || '').trim().toLowerCase();
    if (!/^[a-z0-9._-]{3,20}$/.test(username)) throw new Error('Username: 3 to 20 letters, numbers, dot, dash or underscore.');
    if (!/^[0-9]{4,8}$/.test(pin || '')) throw new Error('PIN: 4 to 8 digits.');
    try {
      const d = await authCall('token?grant_type=password', { email: username + '@' + LOGIN_DOMAIN, password: 'pin-' + pin });
      write(sessionFrom(d));
    } catch (e) {
      throw new Error(!e.status ? 'Could not reach the server. Check your connection.'
        : /invalid login/i.test(e.message) ? 'Wrong username or PIN.' : e.message);
    }
  }
  function signOut() {
    const t = session?.access_token;
    endSession();
    if (t) authCall('logout', {}, t).catch(() => {});
  }

  // Signing out (or a rejected session) in one tab or app signs out the others.
  window.addEventListener('storage', e => {
    if (e.key !== SESSION_KEY && e.key !== null) return;
    const s = read();
    const wasIn = !!session;
    session = s;
    if (wasIn && !s) fireSignedOut();
  });

  // One service worker for all of MyCo. Pass the path to sw.js from the current page.
  function registerSW(path, opts = {}) {
    if (!('serviceWorker' in navigator)) return;
    const hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.register(path, { updateViaCache: 'none' }).then(r => { swReg = r; }).catch(() => {});
    // A newer version was installed: use it right away (the page decides how to do that safely).
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController) return;
      opts.onNewVersion ? opts.onNewVersion() : location.reload();
    });
  }
  const checkUpdate = () => { swReg?.update().catch(() => {}); };

  window.MyCo = {
    get session() { return session; },
    signIn, signOut, api, token, registerSW, checkUpdate,
    onSignedOut: f => outHandlers.push(f),
    supabaseUrl: SUPABASE_URL,
  };
})();
