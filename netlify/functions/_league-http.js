// Shared request handling for the league functions.

const crypto = require('crypto');
const shared = require('./_shared');
const league = require('./_league');
const store = require('./_league-store');

const PIN_COOKIE = 'al308_league';
const PIN_DAYS = 30;
const MAX_IP_FAILS = 5;
const MAX_GLOBAL_FAILS = 40;
const LOCK_MS = 15 * 60 * 1000;

function json(status, obj, extra) {
  return new Response(JSON.stringify(obj), {
    status: status,
    headers: Object.assign({
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
    }, extra || {}),
  });
}

function requestHost(req) {
  const url = new URL(req.url);
  return url.host;
}

function originOk(req) {
  if (req.method === 'GET' || req.method === 'HEAD') return true;
  const origin = req.headers.get('origin');
  const referer = req.headers.get('referer');
  const host = requestHost(req);
  const check = (value) => {
    if (!value) return false;
    try {
      return new URL(value).host === host;
    } catch (e) {
      return false;
    }
  };
  if (origin) return check(origin);
  if (referer) return check(referer);
  // Same-origin browser requests send Origin. A missing Origin on a write
  // is refused.
  return false;
}

function clientIp(req) {
  return req.headers.get('x-nf-client-connection-ip') ||
    req.headers.get('x-forwarded-for') ||
    'unknown';
}

function leagueCookie(pinVersion) {
  const token = shared.sign(
    { purpose: 'league', pinVersion: pinVersion, exp: Date.now() + PIN_DAYS * 24 * 60 * 60 * 1000 },
    shared.ENV.sessionSecret()
  );
  return PIN_COOKIE + '=' + token +
    '; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=' + PIN_DAYS * 24 * 60 * 60;
}

function clearLeagueCookie() {
  return PIN_COOKIE + '=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0';
}

function readLeagueCookie(req) {
  const cookies = shared.parseCookies(req.headers.get('cookie') || '');
  const data = shared.verify(cookies[PIN_COOKIE], shared.ENV.sessionSecret());
  if (!data || data.purpose !== 'league') return null;
  return data;
}

function eventFromRequest(req) {
  const headers = {};
  req.headers.forEach((value, key) => { headers[key] = value; });
  return { headers: headers, httpMethod: req.method };
}

async function adminSession(req) {
  try {
    const session = await shared.requireActiveSession(eventFromRequest(req));
    if (!session) return null;
    if (!process.env.ADMIN_EMAILS) return null;
    if (!shared.isAdmin(session.email)) return null;
    return session;
  } catch (e) {
    console.error('[league] admin session failed:', e.message);
    return null;
  }
}

async function previewAdminSession(req) {
  if (!store.isPreview()) return null;
  const cookies = shared.parseCookies(req.headers.get('cookie') || '');
  const data = shared.verify(cookies.al308_preview_admin, shared.ENV.sessionSecret());
  if (!data || data.purpose !== 'preview-admin') return null;
  const auth = await store.getRecord('preview-admin');
  if (!auth || !auth.data || data.version !== auth.data.version) return null;
  return { email: 'preview-admin', preview: true };
}

function previewAdminCookie(version) {
  const token = shared.sign(
    { purpose: 'preview-admin', version: version, exp: Date.now() + PIN_DAYS * 24 * 60 * 60 * 1000 },
    shared.ENV.sessionSecret()
  );
  return 'al308_preview_admin=' + token +
    '; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=' + PIN_DAYS * 24 * 60 * 60;
}

function randomPin() {
  return String(crypto.randomInt(0, 10000)).padStart(4, '0');
}

function validPin(pin) {
  return /^\d{3,8}$/.test(String(pin || ''));
}

function randomPassword() {
  return crypto.randomBytes(9).toString('base64url');
}

async function ensureAuth() {
  let auth = await store.getRecord('auth');
  if (auth && auth.data && auth.data.pinHash) return auth;

  const envPin = String(process.env.LEAGUE_PIN || '').trim();
  let pin = envPin;
  let generated = false;
  if (!validPin(pin)) {
    if (store.isProduction()) {
      const err = new Error('LEAGUE_PIN is not set');
      err.code = 'pin_unset';
      throw err;
    }
    pin = randomPin();
    generated = true;
  }

  const record = {
    pinHash: shared.hashPassword(pin),
    pinVersion: 1,
    updatedAt: new Date().toISOString(),
  };
  const wrote = await store.putRecord('auth', record, { onlyIfNew: true });
  if (!wrote.modified) {
    auth = await store.getRecord('auth');
    if (auth && auth.data && auth.data.pinHash) return auth;
    throw new Error('Could not initialize league PIN');
  }

  if (generated || store.isPreview()) {
    const handoff = {
      pin: pin,
      createdAt: new Date().toISOString(),
    };
    if (store.isPreview()) {
      const password = randomPassword();
      const adminRec = {
        passwordHash: shared.hashPassword(password),
        version: 1,
        updatedAt: new Date().toISOString(),
      };
      await store.putRecord('preview-admin', adminRec, { onlyIfNew: true });
      handoff.adminEmail = 'preview-admin';
      handoff.adminPassword = password;
    }
    await store.putRecord('preview-handoff', handoff, { onlyIfNew: true });
  }
  return { data: record, etag: wrote.etag };
}

async function ensureSeed() {
  let index = await store.getRecord('index');
  if (!index) {
    const catalog = { courses: league.COURSES };
    await store.putRecord('catalog', catalog, { onlyIfNew: true });
    const session = league.seedSession();
    await store.putRecord('session/' + session.id, session, { onlyIfNew: true });
    const created = await store.putRecord('index', league.seedIndex(), { onlyIfNew: true });
    if (!created.modified) index = await store.getRecord('index');
    else index = { data: league.seedIndex(), etag: created.etag };
  }
  let catalog = await store.getRecord('catalog');
  if (!catalog) {
    await store.putRecord('catalog', { courses: league.COURSES }, { onlyIfNew: true });
    catalog = await store.getRecord('catalog');
  }
  await ensureAuth();
  return { index: index, catalog: catalog };
}

async function loadSession(id) {
  const indexRec = await store.getRecord('index');
  if (!indexRec) return null;
  const sessionId = id || indexRec.data.activeSessionId;
  const rec = await store.getRecord('session/' + sessionId);
  if (!rec) return null;
  if (league.dropNineFlight(rec.data)) {
    const saved = await saveSession(sessionId, rec.data, rec.etag);
    if (saved.modified) {
      const again = await store.getRecord('session/' + sessionId);
      if (again) return { index: indexRec.data, session: again.data, etag: again.etag, sessionId: sessionId };
    }
  }
  return { index: indexRec.data, session: rec.data, etag: rec.etag, sessionId: sessionId };
}

async function saveSession(sessionId, session, etag) {
  session.revision = (session.revision || 0) + 1;
  const wrote = await store.putRecord('session/' + sessionId, session, { onlyIfMatch: etag });
  return wrote;
}

async function withSessionWrite(sessionId, mutator) {
  for (let i = 0; i < 5; i++) {
    const loaded = await loadSession(sessionId);
    if (!loaded) return { error: json(404, { error: 'no_session' }) };
    const session = JSON.parse(JSON.stringify(loaded.session));
    const result = await mutator(session, loaded);
    if (result && result.error) return result;
    const wrote = await saveSession(loaded.sessionId, session, loaded.etag);
    if (wrote.modified) return { session: session, result: result };
  }
  return { error: json(409, { error: 'conflict', message: 'The league changed. Try again.' }) };
}

function audit(session, actor, action, target, before, after) {
  session.audit = session.audit || [];
  session.audit.push({
    at: new Date().toISOString(),
    actor: actor,
    action: action,
    target: target,
    before: before,
    after: after,
  });
  if (session.audit.length > 400) session.audit = session.audit.slice(-400);
}

function validGross(n) {
  return Number.isInteger(n) && n >= 1 && n <= 200;
}

async function throttleState(ip) {
  const ipKey = 'throttle/ip/' + crypto.createHash('sha256').update(String(ip)).digest('hex');
  const globalKey = 'throttle/global';
  const ipRec = (await store.getRecord(ipKey)) || { data: { fails: 0, until: 0 }, etag: null };
  const gRec = (await store.getRecord(globalKey)) || { data: { fails: 0, until: 0 }, etag: null };
  return { ipKey, globalKey, ipRec, gRec };
}

async function notePinFail(ip) {
  const t = await throttleState(ip);
  const now = Date.now();
  const ipFails = (t.ipRec.data.until && t.ipRec.data.until > now ? t.ipRec.data.fails : t.ipRec.data.fails || 0) + 1;
  const gFails = (t.gRec.data.fails || 0) + 1;
  await store.putRecord(t.ipKey, { fails: ipFails, until: ipFails >= MAX_IP_FAILS ? now + LOCK_MS : 0 });
  await store.putRecord(t.globalKey, { fails: gFails, until: gFails >= MAX_GLOBAL_FAILS ? now + LOCK_MS : 0 });
}

async function pinLocked(ip) {
  const t = await throttleState(ip);
  const now = Date.now();
  return (t.ipRec.data.until && t.ipRec.data.until > now) || (t.gRec.data.until && t.gRec.data.until > now);
}

async function clearPinFails(ip) {
  const t = await throttleState(ip);
  await store.putRecord(t.ipKey, { fails: 0, until: 0 });
}

function catalogCourses(catalogRec) {
  return (catalogRec && catalogRec.data && catalogRec.data.courses) || league.COURSES;
}

async function leagueState(req, sessionId) {
  await ensureSeed();
  const loaded = await loadSession(sessionId);
  const catalog = await store.getRecord('catalog');
  const auth = await store.getRecord('auth');
  const cookie = readLeagueCookie(req);
  const admin = (await adminSession(req)) || (await previewAdminSession(req));
  const pinOk = !!(cookie && auth && auth.data && cookie.pinVersion === auth.data.pinVersion);
  if (!pinOk && !admin) {
    const open = league.publicCourseList(loaded.session, catalogCourses(catalog));
    open.public = true;
    open.pinOk = false;
    open.needsPin = false;
    return json(200, open);
  }
  const view = league.publicSession(loaded.session, catalogCourses(catalog), new Date(), store.isPreview());
  view.needsPin = false;
  view.pinOk = pinOk || !!admin;
  view.admin = !!admin;
  view.pinVersion = auth && auth.data ? auth.data.pinVersion : 0;
  if (admin) view.audit = loaded.session.audit || [];
  return json(200, view);
}

module.exports = {
  json,
  originOk,
  clientIp,
  leagueCookie,
  clearLeagueCookie,
  readLeagueCookie,
  adminSession,
  previewAdminSession,
  previewAdminCookie,
  ensureSeed,
  ensureAuth,
  loadSession,
  saveSession,
  withSessionWrite,
  audit,
  validGross,
  validPin,
  pinLocked,
  notePinFail,
  clearPinFails,
  catalogCourses,
  leagueState,
  store,
  league,
  shared,
};
