// League admin API. Reuses the existing member session and ADMIN_EMAILS.
// Preview deploys can also accept a generated preview admin, stored only
// in the preview league store.

import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const http = require('./_league-http.js');

export const config = {
  path: ['/api/league-admin', '/api/league-admin/*'],
};

async function readBody(req) {
  try { return await req.json(); } catch (e) { return null; }
}

async function requireAdmin(req) {
  return (await http.adminSession(req)) || (await http.previewAdminSession(req));
}

function cleanName(s) {
  return String(s || '').trim().replace(/\s+/g, ' ').slice(0, 40);
}

export default async (req) => {
  try {
    http.store.noteRequest(req);
    if (!http.originOk(req)) return http.json(403, { error: 'origin' });
    if (!http.shared.ENV.sessionSecret()) return http.json(503, { error: 'unavailable' });
    await http.ensureSeed();

    const url = new URL(req.url);

    if (req.method === 'GET' && url.searchParams.get('handoff') === '1' && http.store.isPreview()) {
      const rec = await http.store.getRecord('preview-handoff');
      if (!rec || !rec.data) return http.json(404, { error: 'gone' });
      await http.store.deleteRecord('preview-handoff');
      return http.json(200, rec.data);
    }

    const body = req.method === 'POST' ? await readBody(req) : null;
    if (req.method === 'POST' && body && body.action === 'preview-login' && http.store.isPreview()) {
      const rec = await http.store.getRecord('preview-admin');
      if (!rec || !http.shared.verifyPassword(String(body.password || ''), rec.data.passwordHash)) {
        return http.json(401, { error: 'bad_login', message: 'That login did not match.' });
      }
      return http.json(200, { ok: true }, { 'Set-Cookie': http.previewAdminCookie(rec.data.version) });
    }

    const admin = await requireAdmin(req);
    if (!admin) return http.json(404, { error: 'not_found' });

    if (req.method === 'GET') {
      const loaded = await http.loadSession(url.searchParams.get('session'));
      const catalog = await http.store.getRecord('catalog');
      const index = await http.store.getRecord('index');
      const view = http.league.publicSession(loaded.session, http.catalogCourses(catalog), new Date(), http.store.isPreview());
      view.admin = true;
      view.audit = loaded.session.audit || [];
      view.index = index.data;
      view.catalog = http.catalogCourses(catalog);
      view.preview = http.store.isPreview();
      if (url.searchParams.get('export') === 'csv') {
        const csv = http.league.exportCsv(loaded.session, http.catalogCourses(catalog), new Date());
        return new Response(csv, { status: 200, headers: { 'Content-Type': 'text/csv', 'Cache-Control': 'no-store' } });
      }
      if (url.searchParams.get('export') === 'json') {
        return http.json(200, { index: index.data, catalog: catalog.data, session: loaded.session });
      }
      return http.json(200, view);
    }

    if (req.method !== 'POST') return http.json(405, { error: 'method' });
    if (!body || !body.action) return http.json(400, { error: 'bad_request' });

    if (body.action === 'set-pin') {
      const pin = String(body.pin || '');
      if (!http.validPin(pin)) return http.json(400, { error: 'bad_pin', message: 'Use 3 to 8 digits.' });
      const auth = await http.store.getRecord('auth');
      const next = {
        pinHash: http.shared.hashPassword(pin),
        pinVersion: ((auth && auth.data && auth.data.pinVersion) || 0) + 1,
        updatedAt: new Date().toISOString(),
      };
      const wrote = auth && auth.etag
        ? await http.store.putRecord('auth', next, { onlyIfMatch: auth.etag })
        : await http.store.putRecord('auth', next, { onlyIfNew: true });
      if (!wrote.modified) return http.json(409, { error: 'conflict' });
      return http.json(200, { ok: true, pinVersion: next.pinVersion });
    }

    const sessionId = body.sessionId;
    const catalogRec = await http.store.getRecord('catalog');

    if (body.action === 'fix' || body.action === 'unlock' || body.action === 'relock' || body.action === 'delete-card') {
      const key = http.league.cardKey(body.teamId, Number(body.week));
      const wrote = await http.withSessionWrite(sessionId, async (session) => {
        const current = session.cards[key];
        if (!current && body.action !== 'fix') return { error: http.json(404, { error: 'no_card' }) };
        if (body.action === 'delete-card') {
          delete session.cards[key];
          http.audit(session, 'admin', 'delete-card', key, current, null);
          return { ok: true };
        }
        if (body.action === 'unlock') {
          const next = Object.assign({}, current, { status: 'unlocked', completedAt: null, version: current.version + 1, updatedAt: new Date().toISOString() });
          session.cards[key] = next;
          http.audit(session, 'admin', 'unlock', key, current, next);
          return { card: next };
        }
        if (body.action === 'relock') {
          if (!current) return { error: http.json(404, { error: 'no_card' }) };
          const next = Object.assign({}, current, { status: 'complete', completedAt: new Date().toISOString(), version: current.version + 1, updatedAt: new Date().toISOString() });
          session.cards[key] = next;
          http.audit(session, 'admin', 'relock', key, current, next);
          return { card: next };
        }
        const gross = Number(body.gross);
        if (!http.validGross(gross)) return { error: http.json(400, { error: 'bad_score' }) };
        const team = http.league.teamById(session, body.teamId);
        const snap = current && current.snapshot
          ? current.snapshot
          : http.league.snapshotFor(session, http.catalogCourses(catalogRec), team.flightId, Number(body.week));
        if (!snap || snap.par == null) return { error: http.json(400, { error: 'par_missing' }) };
        const next = {
          teamId: body.teamId,
          week: Number(body.week),
          gross: gross,
          status: 'complete',
          snapshot: snap,
          version: (current && current.version ? current.version : 0) + 1,
          updatedAt: new Date().toISOString(),
          completedAt: new Date().toISOString(),
        };
        session.cards[key] = next;
        http.audit(session, 'admin', 'fix', key, current || null, next);
        return { card: next };
      });
      if (wrote.error) return wrote.error;
      return http.json(200, { ok: true, card: wrote.result.card });
    }

    if (body.action === 'clear-cards' && http.store.isPreview()) {
      const wrote = await http.withSessionWrite(sessionId, async (session) => {
        const before = session.cards;
        session.cards = {};
        http.audit(session, 'admin', 'clear-cards', session.id, before, {});
        return { ok: true };
      });
      if (wrote.error) return wrote.error;
      return http.json(200, { ok: true });
    }

    if (body.action === 'set-handicap-mode') {
      const mode = body.mode === 'rolling80' ? 'rolling80' : 'first2';
      const wrote = await http.withSessionWrite(sessionId, async (session) => {
        const before = session.handicapMode;
        session.handicapMode = mode;
        http.audit(session, 'admin', 'handicap-mode', session.id, before, mode);
        return { ok: true };
      });
      if (wrote.error) return wrote.error;
      return http.json(200, { ok: true });
    }

    if (body.action === 'rename-team' || body.action === 'set-starting-handicap' || body.action === 'deactivate-team') {
      const wrote = await http.withSessionWrite(sessionId, async (session) => {
        const team = http.league.teamById(session, body.teamId);
        if (!team) return { error: http.json(404, { error: 'no_team' }) };
        const before = JSON.parse(JSON.stringify(team));
        if (body.action === 'rename-team') {
          const p1 = cleanName(body.player1);
          const p2 = cleanName(body.player2);
          if (!p1 || !p2) return { error: http.json(400, { error: 'bad_name' }) };
          team.players = [p1, p2];
          team.name = http.league.teamName(team.players);
        }
        if (body.action === 'set-starting-handicap') {
          team.startingHandicap = body.handicap === '' || body.handicap == null ? null : Number(body.handicap);
        }
        if (body.action === 'deactivate-team') {
          const start = Number(body.startWeek) || http.league.currentWeekNumber(session, new Date());
          team.active = false;
          team.endWeek = start - 1;
          http.league.rebuildFlightFrom(session, team.flightId, start);
        }
        http.audit(session, 'admin', body.action, team.id, before, team);
        return { team: team, matches: session.matches };
      });
      if (wrote.error) return wrote.error;
      return http.json(200, { ok: true, team: wrote.result.team });
    }

    if (body.action === 'preview-team' || body.action === 'add-team') {
      const p1 = cleanName(body.player1);
      const p2 = cleanName(body.player2);
      const flightId = body.flightId === '9' ? '9' : '18';
      if (!p1 || !p2) return http.json(400, { error: 'bad_name', message: 'Enter both players.' });
      const loaded = await http.loadSession(sessionId);
      const current = http.league.currentWeekNumber(loaded.session, new Date());
      const defaultStart = http.league.seasonStarted(loaded.session, new Date()) ? Math.min(loaded.session.weekCount, current + 1) : 1;
      const startWeek = Number(body.startWeek) || defaultStart;
      const draft = JSON.parse(JSON.stringify(loaded.session));
      let id = http.league.slugId([p1, p2]);
      if (draft.teams.some((t) => t.id === id)) id = id + '-' + Date.now().toString(36);
      draft.teams.push({
        id: id,
        name: http.league.teamName([p1, p2]),
        players: [p1, p2],
        flightId: flightId,
        startWeek: startWeek,
        endWeek: null,
        active: true,
        startingHandicap: body.startingHandicap == null || body.startingHandicap === '' ? null : Number(body.startingHandicap),
      });
      const proposed = http.league.rebuildFlightFrom(draft, flightId, startWeek);
      if (body.action === 'preview-team') {
        return http.json(200, { ok: true, teamId: id, startWeek: startWeek, matches: proposed, teams: draft.teams });
      }
      const wrote = await http.withSessionWrite(sessionId, async (session) => {
        if (session.teams.some((t) => t.id === id)) return { error: http.json(409, { error: 'exists' }) };
        session.teams.push(draft.teams[draft.teams.length - 1]);
        http.league.rebuildFlightFrom(session, flightId, startWeek);
        http.audit(session, 'admin', 'add-team', id, null, session.teams[session.teams.length - 1]);
        return { team: session.teams[session.teams.length - 1] };
      });
      if (wrote.error) return wrote.error;
      return http.json(200, { ok: true, team: wrote.result.team });
    }

    if (body.action === 'set-week-tee') {
      const week = Number(body.week);
      const flightId = body.flightId === '9' ? '9' : '18';
      const wrote = await http.withSessionWrite(sessionId, async (session) => {
        const row = session.weeks.find((w) => w.number === week);
        if (!row) return { error: http.json(404, { error: 'no_week' }) };
        row.tees = row.tees || {};
        const before = row.tees[flightId] || null;
        row.tees[flightId] = {
          name: String(body.tee || '').trim().slice(0, 20),
          yards: body.yards === '' || body.yards == null ? null : Number(body.yards),
        };
        http.audit(session, 'admin', 'set-week-tee', 'week-' + week + '-' + flightId, before, row.tees[flightId]);
        return { ok: true };
      });
      if (wrote.error) return wrote.error;
      return http.json(200, { ok: true });
    }

    if (body.action === 'set-nine-par' || body.action === 'edit-course') {
      const week = Number(body.week);
      const loaded = await http.loadSession(sessionId);
      const weekRow = loaded.session.weeks.find((w) => w.number === week);
      if (!weekRow) return http.json(404, { error: 'no_week' });
      const hasCards = loaded.session.teams.some((t) => loaded.session.cards[http.league.cardKey(t.id, week)]);
      if (hasCards && !body.confirm) {
        return http.json(409, { error: 'confirm', message: 'Cards already exist for this week. Confirm to update their snapshots.' });
      }
      const catalog = JSON.parse(JSON.stringify(catalogRec.data));
      const course = catalog.courses.find((c) => c.id === (body.courseId || weekRow.courseId));
      if (!course) return http.json(404, { error: 'no_course' });
      const before = JSON.parse(JSON.stringify(course));
      if (body.action === 'set-nine-par') {
        course.nine = course.nine || { side: 'front', tee: null, yards: null, par: null };
        course.nine.side = body.side === 'back' ? 'back' : 'front';
        course.nine.par = body.par == null || body.par === '' ? null : Number(body.par);
        course.nine.tee = body.tee ? String(body.tee).slice(0, 20) : course.nine.tee;
        course.nine.yards = body.yards == null || body.yards === '' ? course.nine.yards : Number(body.yards);
      } else {
        if (body.courseId) weekRow.courseId = body.courseId;
        if (body.tee) course.tee = String(body.tee).slice(0, 20);
        if (body.yards) course.yards = Number(body.yards);
        if (body.par) course.par = Number(body.par);
      }
      const catWrite = await http.store.putRecord('catalog', catalog, { onlyIfMatch: catalogRec.etag });
      if (!catWrite.modified) return http.json(409, { error: 'conflict' });
      const wrote = await http.withSessionWrite(sessionId, async (session) => {
        if (body.courseId && body.action === 'edit-course') {
          const w = session.weeks.find((x) => x.number === week);
          w.courseId = body.courseId;
        }
        session.teams.forEach((team) => {
          const key = http.league.cardKey(team.id, week);
          const card = session.cards[key];
          if (!card) return;
          card.snapshot = http.league.snapshotFor(session, catalog.courses, team.flightId, week);
        });
        http.audit(session, 'admin', body.action, 'week-' + week, before, course);
        return { ok: true };
      });
      if (wrote.error) return wrote.error;
      return http.json(200, { ok: true });
    }

    if (body.action === 'edit-match') {
      const wrote = await http.withSessionWrite(sessionId, async (session) => {
        const match = session.matches.find((m) => m.id === body.matchId);
        if (!match) return { error: http.json(404, { error: 'no_match' }) };
        if (http.league.weekHasCard(session, match.flightId, match.week) && !body.confirm) {
          return { error: http.json(409, { error: 'confirm', message: 'This week already has a card.' }) };
        }
        const before = JSON.parse(JSON.stringify(match));
        match.teamA = body.teamA;
        match.teamB = body.teamB || null;
        http.audit(session, 'admin', 'edit-match', match.id, before, match);
        return { match: match };
      });
      if (wrote.error) return wrote.error;
      return http.json(200, { ok: true });
    }

    if (body.action === 'create-session') {
      const name = cleanName(body.name) || 'New session';
      const startDate = String(body.startDate || '');
      const weekCount = Math.max(1, Math.min(20, Number(body.weekCount) || 12));
      if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate)) return http.json(400, { error: 'bad_date' });
      const id = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') + '-' + startDate;
      const prev = body.copyTeams ? await http.loadSession() : null;
      const session = http.league.seedSession();
      session.id = id;
      session.name = name;
      session.startDate = startDate;
      session.weekCount = weekCount;
      session.status = 'draft';
      session.weeks = http.league.buildWeeks(startDate, weekCount, http.league.WEEK_COURSES);
      session.cards = {};
      session.audit = [];
      session.revision = 1;
      if (prev && body.copyTeams) {
        session.teams = prev.session.teams.map((t) => Object.assign({}, t, { startWeek: 1, endWeek: null, active: true, startingHandicap: null }));
        session.flights = prev.session.flights;
      } else {
        session.teams = [];
      }
      session.matches = session.teams.length ? http.league.generateSchedule(session) : [];
      const created = await http.store.putRecord('session/' + id, session, { onlyIfNew: true });
      if (!created.modified) return http.json(409, { error: 'exists' });
      const indexRec = await http.store.getRecord('index');
      const index = JSON.parse(JSON.stringify(indexRec.data));
      index.sessions.push({ id: id, name: name, startDate: startDate, status: 'draft' });
      index.activeSessionId = id;
      const idxWrite = await http.store.putRecord('index', index, { onlyIfMatch: indexRec.etag });
      if (!idxWrite.modified) return http.json(409, { error: 'conflict' });
      return http.json(200, { ok: true, id: id });
    }

    if (body.action === 'archive-session' || body.action === 'activate-session') {
      const indexRec = await http.store.getRecord('index');
      const index = JSON.parse(JSON.stringify(indexRec.data));
      const row = index.sessions.find((s) => s.id === body.sessionId);
      if (!row) return http.json(404, { error: 'no_session' });
      row.status = body.action === 'archive-session' ? 'archived' : 'active';
      if (body.action === 'activate-session') index.activeSessionId = row.id;
      const wrote = await http.store.putRecord('index', index, { onlyIfMatch: indexRec.etag });
      if (!wrote.modified) return http.json(409, { error: 'conflict' });
      await http.withSessionWrite(row.id, async (session) => {
        session.status = row.status;
        return { ok: true };
      });
      return http.json(200, { ok: true });
    }

    return http.json(400, { error: 'unknown_action' });
  } catch (e) {
    console.error('[league-admin]', e && e.message);
    return http.json(503, { error: 'unavailable' });
  }
};
