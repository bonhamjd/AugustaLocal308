// Offline league checks. Called from smoke.js, or run alone:
//   node test/league.js

process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test-secret-value';
process.env.ADMIN_EMAILS = process.env.ADMIN_EMAILS || 'bonham.jd@gmail.com';
process.env.MEMBER_ALLOWLIST = process.env.MEMBER_ALLOWLIST || 'bonham.jd@gmail.com';
process.env.AL308_MEMORY_STORE = '1';
process.env.CONTEXT = 'dev';
process.env.BRANCH = 'test';
process.env.LEAGUE_PIN = '2468';

const assert = require('assert');
const league = require('../netlify/functions/_league');
const store = require('../netlify/functions/_league-store');
const shared = require('../netlify/functions/_shared');

let passed = 0;
let failed = 0;

async function check(label, fn) {
  try {
    await fn();
    passed++;
    console.log('  ok   ' + label);
  } catch (e) {
    failed++;
    console.log('  FAIL ' + label + ' :: ' + e.message);
    process.exitCode = 1;
  }
}

function cookieFor(email) {
  return shared.sessionCookie(email).split(';')[0];
}

async function loadHandlers() {
  const leagueFn = await import('../netlify/functions/league.mjs');
  const adminFn = await import('../netlify/functions/league-admin.mjs');
  return { leagueFn: leagueFn.default, adminFn: adminFn.default };
}

function req(path, opts) {
  const o = opts || {};
  const headers = Object.assign({ origin: 'http://league.test', 'content-type': 'application/json' }, o.headers || {});
  return new Request('http://league.test' + path, {
    method: o.method || 'GET',
    headers: headers,
    body: o.body ? JSON.stringify(o.body) : undefined,
  });
}

async function read(res) {
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch (e) { data = { raw: text }; }
  data._status = res.status;
  data._cookie = res.headers.get('set-cookie');
  return data;
}

async function run() {
  console.log('\nleague schedule');
  const session = league.seedSession();
  await check('18 Hole tee is the confirmed tee nearest 6,000 yards', () => {
    const view = league.publicSession(session, league.COURSES, new Date('2027-01-05T18:00:00Z'), false);
    assert.strictEqual(view.weeks[0].tee18.name, 'White');
    assert.strictEqual(view.weeks[0].tee18.yards, 6026);
    assert.strictEqual(session.teams.length, 5);
    assert.ok(!session.teams.some(function (t) { return t.flightId === '9'; }));
  });
  await check('week 1 is Whistler Nicklaus North', () => {
    assert.strictEqual(session.weeks[0].courseId, 'whistler');
    assert.strictEqual(league.COURSES[0].name, 'Whistler Nicklaus North');
  });
  await check('course order stays as confirmed', () => {
    assert.deepStrictEqual(session.weeks.map((w) => w.courseId), league.WEEK_COURSES);
  });
  await check('18 Hole week 1 matches the published pairings', () => {
    const m = session.matches.filter((x) => x.flightId === '18' && x.week === 1);
    const bye = m.find((x) => !x.teamB);
    assert.strictEqual(bye.teamA, 'bryan-jd');
    const pairs = m.filter((x) => x.teamB).map((x) => [x.teamA, x.teamB].sort().join('|')).sort();
    assert.deepStrictEqual(pairs, ['erik-brandon|shane-todd', 'isaak-levi|ryan-dean']);
  });
  await check('every team appears once each week, including byes', () => {
    session.weeks.forEach((w) => {
      ['18'].forEach((fid) => {
        const ids = session.teams.filter((t) => t.flightId === fid).map((t) => t.id).sort();
        const seen = [];
        session.matches.filter((m) => m.week === w.number && m.flightId === fid).forEach((m) => {
          seen.push(m.teamA);
          if (m.teamB) seen.push(m.teamB);
        });
        assert.deepStrictEqual(seen.sort(), ids);
      });
    });
  });

  console.log('\nleague handicaps and points');
  await check('first-two handicap uses over par, including negatives', () => {
    const s = league.seedSession();
    s.cards['bryan-jd:1'] = { teamId: 'bryan-jd', week: 1, gross: 68, status: 'complete', snapshot: { par: 71 }, version: 1 };
    s.cards['bryan-jd:2'] = { teamId: 'bryan-jd', week: 2, gross: 70, status: 'complete', snapshot: { par: 72 }, version: 1 };
    const h = league.handicapFor(s, league.COURSES, 'bryan-jd', 3);
    assert.strictEqual(h.value, -2.5);
    assert.strictEqual(h.provisional, false);
    assert.strictEqual(68 - h.value, 70.5);
  });
  await check('one earlier round stays provisional', () => {
    const s = league.seedSession();
    s.cards['bryan-jd:1'] = { teamId: 'bryan-jd', week: 1, gross: 68, status: 'complete', snapshot: { par: 71 }, version: 1 };
    const h = league.handicapFor(s, league.COURSES, 'bryan-jd', 3);
    assert.strictEqual(h.value, -3);
    assert.strictEqual(h.provisional, true);
  });
  await check('rolling80 averages the best two of the last four at 80%', () => {
    const s = league.seedSession();
    s.handicapMode = 'rolling80';
    [[1, 74, 71], [2, 76, 72], [3, 70, 72], [4, 78, 72]].forEach((row) => {
      s.cards['bryan-jd:' + row[0]] = { teamId: 'bryan-jd', week: row[0], gross: row[1], status: 'complete', snapshot: { par: row[2] }, version: 1 };
    });
    const h = league.handicapFor(s, league.COURSES, 'bryan-jd', 5);
    // overs: 3, 4, -2, 6. Best two: -2 and 3. Average 0.5. 80% = 0.4, nearest half = 0.5.
    assert.strictEqual(h.value, 0.5);
  });
  await check('weeks 1 and 2 award no match points', () => {
    const s = league.seedSession();
    s.cards['erik-brandon:1'] = { teamId: 'erik-brandon', week: 1, gross: 70, status: 'complete', snapshot: { par: 71 }, version: 1 };
    s.cards['shane-todd:1'] = { teamId: 'shane-todd', week: 1, gross: 74, status: 'complete', snapshot: { par: 71 }, version: 1 };
    const match = s.matches.find((m) => m.week === 1 && m.flightId === '18' && m.teamB && (m.teamA === 'erik-brandon' || m.teamB === 'erik-brandon'));
    const result = league.matchResult(s, league.COURSES, match, new Date('2027-01-06T18:00:00Z'));
    assert.strictEqual(result.points['erik-brandon'], 0);
    assert.strictEqual(result.outcome['erik-brandon'], 'qualifying');
  });
  await check('from week 3 a lower net wins 2, a tie is 1, a bye is 1', () => {
    const s = league.seedSession();
    s.cards['bryan-jd:1'] = { teamId: 'bryan-jd', week: 1, gross: 71, status: 'complete', snapshot: { par: 71 }, version: 1 };
    s.cards['bryan-jd:2'] = { teamId: 'bryan-jd', week: 2, gross: 72, status: 'complete', snapshot: { par: 72 }, version: 1 };
    s.cards['ryan-dean:1'] = { teamId: 'ryan-dean', week: 1, gross: 73, status: 'complete', snapshot: { par: 71 }, version: 1 };
    s.cards['ryan-dean:2'] = { teamId: 'ryan-dean', week: 2, gross: 74, status: 'complete', snapshot: { par: 72 }, version: 1 };
    const match = s.matches.find((m) => m.week === 3 && ((m.teamA === 'bryan-jd' && m.teamB === 'ryan-dean') || (m.teamB === 'bryan-jd' && m.teamA === 'ryan-dean')));
    assert.ok(match, 'week 3 pairing missing');
    s.cards['bryan-jd:3'] = { teamId: 'bryan-jd', week: 3, gross: 70, status: 'complete', snapshot: { par: 72 }, version: 1 };
    s.cards['ryan-dean:3'] = { teamId: 'ryan-dean', week: 3, gross: 74, status: 'complete', snapshot: { par: 72 }, version: 1 };
    const win = league.matchResult(s, league.COURSES, match, new Date('2027-01-20T18:00:00Z'));
    assert.strictEqual(win.points['bryan-jd'], 2);
    assert.strictEqual(win.points['ryan-dean'], 0);
    s.cards['ryan-dean:3'].gross = 72;
    const tie = league.matchResult(s, league.COURSES, match, new Date('2027-01-20T18:00:00Z'));
    assert.strictEqual(tie.points['bryan-jd'], 1);
    const bye = s.matches.find((m) => m.week === 3 && m.flightId === '18' && !m.teamB);
    const byeResult = league.matchResult(s, league.COURSES, bye, new Date('2027-01-20T18:00:00Z'));
    assert.strictEqual(byeResult.points[bye.teamA], 1);
  });
  await check('a closed week with one card awards the forfeit', () => {
    const s = league.seedSession();
    const match = s.matches.find((m) => m.week === 3 && m.flightId === '18' && m.teamB);
    s.cards[match.teamA + ':3'] = { teamId: match.teamA, week: 3, gross: 72, status: 'complete', snapshot: { par: 72 }, version: 1 };
    const open = league.matchResult(s, league.COURSES, match, new Date('2027-01-20T18:00:00Z'));
    assert.strictEqual(open.pending, true);
    const closed = league.matchResult(s, league.COURSES, match, new Date('2027-01-25T18:00:00Z'));
    assert.strictEqual(closed.points[match.teamA], 2);
    assert.strictEqual(closed.points[match.teamB], 0);
  });
  await check('unlocked cards drop out of handicaps', () => {
    const s = league.seedSession();
    s.cards['bryan-jd:1'] = { teamId: 'bryan-jd', week: 1, gross: 68, status: 'unlocked', snapshot: { par: 71 }, version: 2 };
    s.cards['bryan-jd:2'] = { teamId: 'bryan-jd', week: 2, gross: 70, status: 'complete', snapshot: { par: 72 }, version: 1 };
    const h = league.handicapFor(s, league.COURSES, 'bryan-jd', 3);
    assert.strictEqual(h.value, -2);
  });

  console.log('\nleague mid-season changes');
  await check('adding a sixth 18 Hole team keeps earlier weeks and removes later byes', () => {
    const s = league.seedSession();
    const before = JSON.stringify(s.matches.filter((m) => m.flightId === '18' && m.week < 5));
    s.teams.push({ id: 'new-team', name: 'Pat & Sam', players: ['Pat', 'Sam'], flightId: '18', startWeek: 5, endWeek: null, active: true, startingHandicap: null });
    league.rebuildFlightFrom(s, '18', 5);
    assert.strictEqual(JSON.stringify(s.matches.filter((m) => m.flightId === '18' && m.week < 5)), before);
    const week5 = s.matches.filter((m) => m.week === 5 && m.flightId === '18');
    assert.ok(week5.every((m) => m.teamB), 'bye remained after the flight became even');
    assert.ok(!s.matches.some((m) => m.flightId === '9'), 'a 9 Hole match remained');
  });
  await check('a week that already has a card is left alone', () => {
    const s = league.seedSession();
    s.cards['bryan-jd:6'] = { teamId: 'bryan-jd', week: 6, gross: 71, status: 'complete', snapshot: { par: 71 }, version: 1 };
    const before = JSON.stringify(s.matches.filter((m) => m.week === 6 && m.flightId === '18'));
    s.teams.push({ id: 'late-team', name: 'A & B', players: ['A', 'B'], flightId: '18', startWeek: 5, endWeek: null, active: true, startingHandicap: null });
    league.rebuildFlightFrom(s, '18', 5);
    assert.strictEqual(JSON.stringify(s.matches.filter((m) => m.week === 6 && m.flightId === '18')), before);
  });

  console.log('\nleague API locks');
  store.resetMemory();
  const handlers = await loadHandlers();
  await check('PINs from 3 to 8 digits are accepted', () => {
    const http = require('../netlify/functions/_league-http');
    assert.strictEqual(http.validPin('417'), true);
    assert.strictEqual(http.validPin('2468'), true);
    assert.strictEqual(http.validPin('12345678'), true);
    assert.strictEqual(http.validPin('12'), false);
    assert.strictEqual(http.validPin('123456789'), false);
    assert.strictEqual(http.validPin('12a4'), false);
  });
  await check('the public course list is visible before the PIN', async () => {
    const d = await read(await handlers.leagueFn(req('/api/league')));
    assert.strictEqual(d._status, 200);
    assert.strictEqual(d.public, true);
    assert.strictEqual(d.pinOk, false);
    assert.strictEqual(d.teams, undefined);
    assert.strictEqual(d.cards, undefined);
    assert.strictEqual(d.standings, undefined);
    assert.strictEqual(d.weeks[0].courseName, 'Whistler Nicklaus North');
    assert.strictEqual(d.weeks[0].tee.name, 'White');
  });
  await check('saving a score still requires the PIN', async () => {
    const d = await read(await handlers.leagueFn(req('/api/league', {
      method: 'POST',
      body: { action: 'complete', teamId: 'bryan-jd', week: 1, gross: 70, version: 0 },
    })));
    assert.strictEqual(d._status, 401);
  });
  let leagueCookie = '';
  await check('the league PIN opens a signed cookie', async () => {
    const d = await read(await handlers.leagueFn(req('/api/league', { method: 'POST', body: { action: 'pin', pin: '2468' } })));
    assert.strictEqual(d._status, 200);
    assert.ok(d._cookie && d._cookie.indexOf('al308_league=') === 0);
    assert.ok(d._cookie.indexOf('HttpOnly') !== -1);
    leagueCookie = d._cookie.split(';')[0];
  });
  await check('a wrong PIN is refused', async () => {
    const d = await read(await handlers.leagueFn(req('/api/league', { method: 'POST', body: { action: 'pin', pin: '0000' } })));
    assert.strictEqual(d._status, 401);
  });
  await check('preview entry can complete and then lock a card', async () => {
    const save = await read(await handlers.leagueFn(req('/api/league', {
      method: 'POST',
      headers: { cookie: leagueCookie },
      body: { action: 'complete', teamId: 'bryan-jd', week: 1, gross: 69, version: 0 },
    })));
    assert.strictEqual(save._status, 200, save.message || save.error);
    assert.strictEqual(save.card.status, 'complete');
    const again = await read(await handlers.leagueFn(req('/api/league', {
      method: 'POST',
      headers: { cookie: leagueCookie },
      body: { action: 'save', teamId: 'bryan-jd', week: 1, gross: 70, version: save.card.version },
    })));
    assert.strictEqual(again._status, 409);
    assert.strictEqual(again.error, 'locked');
  });
  await check('a PIN user cannot unlock a card', async () => {
    const d = await read(await handlers.adminFn(req('/api/league-admin', {
      method: 'POST',
      headers: { cookie: leagueCookie },
      body: { action: 'unlock', teamId: 'bryan-jd', week: 1 },
    })));
    assert.strictEqual(d._status, 404);
  });
  await check('admin can unlock, then the PIN user can complete again', async () => {
    const adminCookie = cookieFor('bonham.jd@gmail.com');
    const unlocked = await read(await handlers.adminFn(req('/api/league-admin', {
      method: 'POST',
      headers: { cookie: adminCookie },
      body: { action: 'unlock', teamId: 'bryan-jd', week: 1 },
    })));
    assert.strictEqual(unlocked._status, 200, unlocked.message || unlocked.error);
    assert.strictEqual(unlocked.card.status, 'unlocked');
    const done = await read(await handlers.leagueFn(req('/api/league', {
      method: 'POST',
      headers: { cookie: leagueCookie },
      body: { action: 'complete', teamId: 'bryan-jd', week: 1, gross: 68, version: unlocked.card.version },
    })));
    assert.strictEqual(done._status, 200, done.message || done.error);
    assert.strictEqual(done.card.gross, 68);
    assert.strictEqual(done.card.status, 'complete');
  });
  await check('standings and handicaps update from completed cards', async () => {
    const d = await read(await handlers.leagueFn(req('/api/league', { headers: { cookie: leagueCookie } })));
    const row = d.standings['18'].rows.find((r) => r.teamId === 'bryan-jd');
    assert.ok(row.rounds.length >= 1);
    assert.strictEqual(row.rounds[0].gross, 68);
  });
  await check('a stale card version is rejected', async () => {
    const adminCookie = cookieFor('bonham.jd@gmail.com');
    await handlers.adminFn(req('/api/league-admin', {
      method: 'POST', headers: { cookie: adminCookie },
      body: { action: 'unlock', teamId: 'bryan-jd', week: 1 },
    }));
    const d = await read(await handlers.leagueFn(req('/api/league', {
      method: 'POST',
      headers: { cookie: leagueCookie },
      body: { action: 'save', teamId: 'bryan-jd', week: 1, gross: 71, version: 1 },
    })));
    assert.strictEqual(d._status, 409);
  });
  await check('concurrent writes keep one winner', async () => {
    store.resetMemory();
    await store.putRecord('race', { n: 1 }, { onlyIfNew: true });
    const first = await store.getRecord('race');
    const a = store.putRecord('race', { n: 2 }, { onlyIfMatch: first.etag });
    const b = store.putRecord('race', { n: 3 }, { onlyIfMatch: first.etag });
    const results = await Promise.all([a, b]);
    assert.strictEqual(results.filter((r) => r.modified).length, 1);
  });
  await check('writes without a matching origin are refused', async () => {
    const d = await read(await handlers.leagueFn(new Request('http://league.test/api/league', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'pin', pin: '2468' }),
    })));
    assert.strictEqual(d._status, 403);
  });
  await check('members data stays hidden until the PIN', async () => {
    const d = await read(await handlers.leagueFn(req('/api/league')));
    assert.strictEqual(d.matches, undefined);
    const open = await read(await handlers.leagueFn(req('/api/league', { headers: { cookie: leagueCookie } })));
    assert.ok(open.teams && open.teams.length === 5);
    assert.ok(open.matches && open.matches.length > 0);
  });
  await check('admin can clear preview scores', async () => {
    const adminCookie = cookieFor('bonham.jd@gmail.com');
    const d = await read(await handlers.adminFn(req('/api/league-admin', {
      method: 'POST',
      headers: { cookie: adminCookie },
      body: { action: 'clear-cards' },
    })));
    assert.strictEqual(d._status, 200);
    const view = await read(await handlers.leagueFn(req('/api/league', { headers: { cookie: leagueCookie } })));
    assert.deepStrictEqual(view.cards, {});
  });

  console.log('\n' + passed + ' league checks passed' + (failed ? ', ' + failed + ' FAILED' : ''));
  return { passed: passed, failed: failed };
}

if (require.main === module) {
  run();
}

module.exports = { run };
