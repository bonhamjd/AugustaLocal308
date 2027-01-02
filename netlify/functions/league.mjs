// Player-facing league API. Modern Netlify Function so Blobs can use
// strong consistency and conditional writes.

import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const http = require('./_league-http.js');

export const config = {
  path: ['/api/league', '/api/league/*'],
};

function now() {
  return new Date();
}

async function readBody(req) {
  try {
    return await req.json();
  } catch (e) {
    return null;
  }
}

async function saveCard(req, body, admin) {
  const teamId = String(body.teamId || '');
  const week = Number(body.week);
  const gross = Number(body.gross);
  const complete = !!body.complete;
  const version = body.version == null ? 0 : Number(body.version);
  if (!http.validGross(gross)) {
    return http.json(400, { error: 'bad_score', message: 'Enter a whole number from 1 to 200.' });
  }

  const loaded = await http.loadSession(body.sessionId);
  if (!loaded) return http.json(404, { error: 'no_session' });
  const catalog = await http.store.getRecord('catalog');
  const courses = http.catalogCourses(catalog);
  const team = http.league.teamById(loaded.session, teamId);
  if (!team) return http.json(404, { error: 'no_team' });

  const preview = http.store.isPreview();
  if (!admin && !http.league.entryOpen(loaded.session, week, now(), preview)) {
    return http.json(403, { error: 'closed', message: 'Score entry is closed for this week.' });
  }
  if (!admin && week !== http.league.currentWeekNumber(loaded.session, now()) && !(preview && week === 1)) {
    return http.json(403, { error: 'closed', message: 'Only the current week can be entered.' });
  }

  const snap = http.league.snapshotFor(loaded.session, courses, team.flightId, week);
  if (complete && (!snap || snap.par == null)) {
    return http.json(400, { error: 'par_missing', message: 'This week needs a par before the card can be completed.' });
  }

  const key = http.league.cardKey(teamId, week);
  const existing = loaded.session.cards[key];
  if (existing && existing.status === 'complete' && !admin) {
    return http.json(409, { error: 'locked', message: 'This card is locked.', card: existing });
  }
  if (existing && version && existing.version !== version) {
    return http.json(409, { error: 'stale', message: 'This card changed.', card: existing });
  }

  const wrote = await http.withSessionWrite(loaded.sessionId, async (session) => {
    const current = session.cards[key];
    if (current && current.status === 'complete' && !admin) {
      return { error: http.json(409, { error: 'locked', message: 'This card is locked.', card: current }) };
    }
    if (current && version && current.version !== version) {
      return { error: http.json(409, { error: 'stale', message: 'This card changed.', card: current }) };
    }
    const next = {
      teamId: teamId,
      week: week,
      gross: gross,
      status: complete ? 'complete' : (current && current.status === 'unlocked' ? 'unlocked' : 'draft'),
      snapshot: snap,
      version: (current && current.version ? current.version : 0) + 1,
      updatedAt: new Date().toISOString(),
      completedAt: complete ? new Date().toISOString() : null,
    };
    if (complete) next.status = 'complete';
    session.cards[key] = next;
    http.audit(session, admin ? 'admin' : 'league', complete ? 'complete' : 'save', key, current || null, next);
    return { card: next };
  });
  if (wrote.error) return wrote.error;
  return http.json(200, { ok: true, card: wrote.result.card, revision: wrote.session.revision });
}

export default async (req) => {
  try {
    http.store.noteRequest(req);
    if (!http.originOk(req)) return http.json(403, { error: 'origin' });
    if (!http.shared.ENV.sessionSecret()) return http.json(503, { error: 'unavailable' });

    const url = new URL(req.url);
    if (req.method === 'GET') {
      return await http.leagueState(req, url.searchParams.get('session'));
    }
    if (req.method !== 'POST') return http.json(405, { error: 'method' });

    const body = await readBody(req);
    if (!body || !body.action) return http.json(400, { error: 'bad_request' });

    await http.ensureSeed();

    if (body.action === 'pin') {
      const ip = http.clientIp(req);
      if (await http.pinLocked(ip)) {
        return http.json(429, { error: 'locked_out', message: 'Too many tries. Wait fifteen minutes.' });
      }
      const pin = String(body.pin || '');
      const auth = await http.store.getRecord('auth');
      if (!http.validPin(pin) || !auth || !auth.data || !http.shared.verifyPassword(pin, auth.data.pinHash)) {
        await http.notePinFail(ip);
        return http.json(401, { error: 'bad_pin', message: 'That PIN did not match.' });
      }
      await http.clearPinFails(ip);
      return http.json(200, { ok: true }, { 'Set-Cookie': http.leagueCookie(auth.data.pinVersion) });
    }

    if (body.action === 'logout') {
      return http.json(200, { ok: true }, { 'Set-Cookie': http.clearLeagueCookie() });
    }

    const cookie = http.readLeagueCookie(req);
    const auth = await http.store.getRecord('auth');
    const admin = (await http.adminSession(req)) || (await http.previewAdminSession(req));
    const pinOk = !!(cookie && auth && auth.data && cookie.pinVersion === auth.data.pinVersion);
    if (!pinOk && !admin) return http.json(401, { error: 'pin_required' });

    if (body.action === 'save' || body.action === 'complete') {
      body.complete = body.action === 'complete';
      return await saveCard(req, body, admin);
    }

    return http.json(400, { error: 'unknown_action' });
  } catch (e) {
    console.error('[league]', e && e.message);
    if (e && e.code === 'pin_unset') return http.json(503, { error: 'unavailable', message: 'League PIN is not set.' });
    return http.json(503, { error: 'unavailable' });
  }
};
