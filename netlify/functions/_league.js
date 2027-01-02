// Winter league rules: schedule, handicaps, nets, points, standings.
// The server recalculates from completed cards every time. Nothing here
// stores a duplicate total.

const COURSES = [
  { id: 'whistler', name: 'Whistler Nicklaus North', tee: 'White', yards: 6026, par: 71, alternate: false },
  { id: 'greywolf', name: 'Greywolf Golf Course', tee: 'White', yards: 6046, par: 72, alternate: false },
  { id: 'dpc-pebble', name: 'DPC Pebble', tee: 'White', yards: 6060, par: 72, alternate: false },
  { id: 'quintero', name: 'Quintero Golf Club', tee: 'Yellow', yards: 5851, par: 72, alternate: false },
  { id: 'crystal-downs', name: 'Crystal Downs', tee: 'Green', yards: 5999, par: 70, alternate: false },
  { id: 'trump-la', name: 'Trump National Golf Club - Los Angeles', tee: 'White', yards: 5803, par: 71, alternate: false },
  { id: 'harbour-town', name: 'Harbour Town Golf Links at Sea Pines', tee: 'Yellow', yards: 5859, par: 71, alternate: false },
  { id: 'riviera', name: 'Riviera', tee: 'Green', yards: 6010, par: 71, alternate: false },
  { id: 'wildflower', name: 'Wildflower Golf Course (Detroit Lakes, MN)', tee: 'Yellow', yards: 6116, par: 72, alternate: false },
  { id: 'carnoustie', name: 'Carnoustie', tee: 'White', yards: 6101, par: 71, alternate: false },
  { id: 'sand-valley', name: 'Sand Valley', tee: 'White', yards: 6049, par: 72, alternate: false },
  { id: 'bandon', name: 'Bandon Dunes', tee: 'White', yards: 6026, par: 72, alternate: false },
  { id: 'ledges', name: 'The Ledges of St. George', tee: 'White', yards: 6189, par: 72, alternate: true },
  { id: 'ocean-dunes', name: 'Ocean Dunes', tee: 'Blue', yards: 6016, par: 72, alternate: true },
  { id: 'kingsley', name: 'Kingsley Club', tee: 'White', yards: 5893, par: 71, alternate: true },
].map((c) => Object.assign({}, c, {
  tees: [{ name: c.tee, yards: c.yards }],
  nine: { side: 'front', tee: null, yards: null, par: null },
}));

const WEEK_COURSES = [
  'whistler', 'greywolf', 'dpc-pebble', 'quintero', 'crystal-downs', 'trump-la',
  'harbour-town', 'riviera', 'wildflower', 'carnoustie', 'sand-valley', 'bandon',
];

const SEED_TEAMS = [
  { id: 'bryan-jd', players: ['Bryan', 'JD'], flightId: '18' },
  { id: 'erik-brandon', players: ['Erik', 'Brandon'], flightId: '18' },
  { id: 'isaak-levi', players: ['Isaak', 'Levi'], flightId: '18' },
  { id: 'ryan-dean', players: ['Ryan', 'Dean Weiss'], flightId: '18' },
  { id: 'shane-todd', players: ['Shane', 'Todd Siel'], flightId: '18' },
];

function teamName(players) {
  return players[0] + ' & ' + players[1];
}

function addDays(iso, days) {
  const d = new Date(iso + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function chicagoDate(now) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Chicago',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now || new Date());
}

function buildWeeks(startDate, weekCount, courseIds) {
  const weeks = [];
  for (let i = 0; i < weekCount; i++) {
    const start = addDays(startDate, i * 7);
    weeks.push({
      number: i + 1,
      startDate: start,
      endDate: addDays(start, 6),
      courseId: courseIds[i] || courseIds[courseIds.length - 1],
    });
  }
  return weeks;
}

function courseById(catalog, id) {
  return (catalog || COURSES).find((c) => c.id === id) || null;
}

function flightById(session, id) {
  return session.flights.find((f) => f.id === id) || null;
}

function teamById(session, id) {
  return session.teams.find((t) => t.id === id) || null;
}

function cardKey(teamId, week) {
  return teamId + ':' + week;
}

function teamActiveInWeek(team, week) {
  if (!team) return false;
  if (week < team.startWeek) return false;
  if (team.endWeek != null && week > team.endWeek) return false;
  return true;
}

function weekCourse(session, catalog, weekNumber) {
  const week = session.weeks.find((w) => w.number === weekNumber);
  if (!week) return null;
  return courseById(catalog, week.courseId);
}

function parFor(session, catalog, flightId, weekNumber, card) {
  if (card && card.snapshot && card.snapshot.par != null) return card.snapshot.par;
  const course = weekCourse(session, catalog, weekNumber);
  const flight = flightById(session, flightId);
  if (!course || !flight) return null;
  if (flight.holes === 9) return course.nine && course.nine.par != null ? course.nine.par : null;
  return course.par;
}

function snapshotFor(session, catalog, flightId, weekNumber) {
  const course = weekCourse(session, catalog, weekNumber);
  const flight = flightById(session, flightId);
  if (!course || !flight) return null;
  if (flight.holes === 9) {
    return {
      courseId: course.id,
      holes: 9,
      par: course.nine && course.nine.par != null ? course.nine.par : null,
      tee: (course.nine && course.nine.tee) || null,
      yards: course.nine && course.nine.yards != null ? course.nine.yards : null,
      side: (course.nine && course.nine.side) || 'front',
    };
  }
  return {
    courseId: course.id,
    holes: 18,
    par: course.par,
    tee: course.tee,
    yards: course.yards,
    side: null,
  };
}

// Circle method. Fix the first entry, pair inward, rotate the rest.
// A bye is a null partner. Team order is the seed order so week 1 matches
// the published pairings.
function circleRounds(teamIds) {
  const ids = teamIds.slice();
  if (ids.length % 2 === 1) ids.push(null);
  if (ids.length < 2) return [];
  const n = ids.length;
  const fixed = ids[0];
  let rot = ids.slice(1);
  const rounds = [];
  for (let r = 0; r < n - 1; r++) {
    const arr = [fixed].concat(rot);
    const pairs = [];
    for (let i = 0; i < n / 2; i++) pairs.push([arr[i], arr[n - 1 - i]]);
    rounds.push(pairs);
    rot = [rot[rot.length - 1]].concat(rot.slice(0, -1));
  }
  return rounds;
}

function flightTeamsForWeek(session, flightId, week) {
  return session.teams
    .filter((t) => t.flightId === flightId && teamActiveInWeek(t, week))
    .sort((a, b) => a.id.localeCompare(b.id));
}

function seedOrder(session, flightId) {
  const seed = SEED_TEAMS.filter((t) => t.flightId === flightId).map((t) => t.id);
  const extra = session.teams
    .filter((t) => t.flightId === flightId && seed.indexOf(t.id) === -1)
    .map((t) => t.id)
    .sort();
  return seed.filter((id) => session.teams.some((t) => t.id === id)).concat(extra);
}

function matchesFromPairs(week, flightId, pairs) {
  return pairs.map((pair, i) => {
    const a = pair[0];
    const b = pair[1];
    if (a == null || b == null) {
      return { id: flightId + '-w' + week + '-' + i, week: week, flightId: flightId, teamA: a || b, teamB: null };
    }
    return { id: flightId + '-w' + week + '-' + i, week: week, flightId: flightId, teamA: a, teamB: b };
  });
}

function generateFlightSchedule(session, flightId, fromWeek, toWeek) {
  const order = seedOrder(session, flightId);
  const active = order.filter((id) => {
    const team = teamById(session, id);
    return team && team.startWeek <= (fromWeek || 1);
  });
  // Initial generation uses every team that starts in week 1, in seed order.
  const starters = order.filter((id) => {
    const team = teamById(session, id);
    return team && team.startWeek === 1 && team.active !== false;
  });
  const rounds = circleRounds(starters.length ? starters : active);
  const matches = [];
  const start = fromWeek || 1;
  const end = toWeek || session.weekCount;
  for (let week = start; week <= end; week++) {
    const teams = flightTeamsForWeek(session, flightId, week).map((t) => t.id);
    const sameAsStart = teams.length === starters.length && teams.every((id) => starters.indexOf(id) !== -1);
    if (sameAsStart && rounds.length) {
      const pairs = rounds[(week - 1) % rounds.length];
      matches.push.apply(matches, matchesFromPairs(week, flightId, pairs));
    } else {
      matches.push.apply(matches, rebuildWeek(session, flightId, week, matches));
    }
  }
  return matches;
}

function generateSchedule(session) {
  const matches = [];
  session.flights.forEach((flight) => {
    matches.push.apply(matches, generateFlightSchedule(session, flight.id, 1, session.weekCount));
  });
  return matches;
}

function meetingsBefore(matches, week, flightId) {
  const counts = {};
  matches.forEach((m) => {
    if (m.flightId !== flightId || m.week >= week || !m.teamB) return;
    const key = [m.teamA, m.teamB].sort().join('|');
    counts[key] = (counts[key] || 0) + 1;
  });
  return counts;
}

function lastOpponent(matches, week, flightId, teamId) {
  const prev = matches.find((m) => m.flightId === flightId && m.week === week - 1 && (m.teamA === teamId || m.teamB === teamId));
  if (!prev || !prev.teamB) return null;
  return prev.teamA === teamId ? prev.teamB : prev.teamA;
}

function byeShare(session, matches, flightId, teamId, beforeWeek) {
  const team = teamById(session, teamId);
  let active = 0;
  let byes = 0;
  for (let w = 1; w < beforeWeek; w++) {
    if (!teamActiveInWeek(team, w)) continue;
    active++;
    const m = matches.find((x) => x.flightId === flightId && x.week === w && (x.teamA === teamId || x.teamB === teamId));
    if (m && !m.teamB) byes++;
  }
  return active ? byes / active : 0;
}

function hadByeLastWeek(matches, flightId, teamId, week) {
  const prev = matches.find((m) => m.flightId === flightId && m.week === week - 1 && (m.teamA === teamId || m.teamB === teamId));
  return !!(prev && !prev.teamB);
}

function rebuildWeek(session, flightId, week, priorMatches) {
  const teams = flightTeamsForWeek(session, flightId, week).map((t) => t.id);
  if (!teams.length) return [];
  const odd = teams.length % 2 === 1;
  const meet = meetingsBefore(priorMatches, week, flightId);
  let best = null;

  function scorePairing(pairs) {
    let consecutive = 0;
    let rematch = 0;
    let repeatLast = 0;
    let byePenalty = 0;
    pairs.forEach((pair) => {
      if (!pair[1]) {
        if (hadByeLastWeek(priorMatches, flightId, pair[0], week)) consecutive++;
        byePenalty += byeShare(session, priorMatches, flightId, pair[0], week);
        return;
      }
      const key = [pair[0], pair[1]].sort().join('|');
      rematch += meet[key] || 0;
      if (lastOpponent(priorMatches, week, flightId, pair[0]) === pair[1]) repeatLast++;
    });
    return [consecutive, byePenalty, rematch, repeatLast];
  }

  function better(a, b) {
    for (let i = 0; i < a.length; i++) {
      if (a[i] < b[i]) return true;
      if (a[i] > b[i]) return false;
    }
    return false;
  }

  function search(remaining, pairs) {
    if (!remaining.length) {
      const scored = scorePairing(pairs);
      if (!best || better(scored, best.score)) best = { score: scored, pairs: pairs.map((p) => p.slice()) };
      return;
    }
    const first = remaining[0];
    for (let i = 1; i < remaining.length; i++) {
      const next = remaining.slice(1, i).concat(remaining.slice(i + 1));
      search(next, pairs.concat([[first, remaining[i]]]));
    }
    if (odd && remaining.length % 2 === 1) {
      // Bye is assigned by trying each team as the leftover after pairing.
    }
  }

  if (!odd) {
    search(teams, []);
  } else {
    teams.forEach((byeTeam, idx) => {
      const rest = teams.slice(0, idx).concat(teams.slice(idx + 1));
      const localBestStart = best;
      best = null;
      search(rest, [[byeTeam, null]]);
      if (best) {
        best.byeTeam = byeTeam;
        if (!localBestStart || better(best.score, localBestStart.score) ||
            (!better(localBestStart.score, best.score) && byeTeam < (localBestStart.byeTeam || 'zzz'))) {
          // keep best
        } else {
          best = localBestStart;
        }
      } else {
        best = localBestStart;
      }
    });
  }

  const pairs = (best && best.pairs) || [];
  return matchesFromPairs(week, flightId, pairs);
}

function weekHasCard(session, flightId, week) {
  return session.teams.some((t) => t.flightId === flightId && session.cards[cardKey(t.id, week)]);
}

function rebuildFlightFrom(session, flightId, startWeek) {
  const kept = session.matches.filter((m) => m.flightId !== flightId || m.week < startWeek || weekHasCard(session, flightId, m.week));
  const rebuilt = [];
  const prior = kept.filter((m) => m.flightId === flightId);
  for (let week = startWeek; week <= session.weekCount; week++) {
    if (weekHasCard(session, flightId, week)) continue;
    const weekMatches = rebuildWeek(session, flightId, week, prior.concat(rebuilt));
    rebuilt.push.apply(rebuilt, weekMatches);
  }
  session.matches = kept.filter((m) => !(m.flightId === flightId && m.week >= startWeek && !weekHasCard(session, flightId, m.week))).concat(rebuilt);
  session.matches.sort((a, b) => a.week - b.week || a.flightId.localeCompare(b.flightId) || a.id.localeCompare(b.id));
  return session.matches.filter((m) => m.flightId === flightId && m.week >= startWeek);
}

function completedCards(session, teamId, beforeWeek) {
  const out = [];
  for (let w = 1; w < beforeWeek; w++) {
    const card = session.cards[cardKey(teamId, w)];
    if (card && card.status === 'complete') out.push(card);
  }
  return out;
}

function overPar(card, par) {
  if (!card || par == null) return null;
  return card.gross - par;
}

function median(values) {
  if (!values.length) return 0;
  const s = values.slice().sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

function roundHalfAway(n) {
  return Math.sign(n) * Math.round(Math.abs(n) * 2) / 2;
}

// first2: JD's 2026 2-man sheet. 100% of the average over par from the
// first two completed rounds, then fixed. rolling80 stays available.
function handicapFor(session, catalog, teamId, week, skipFallback) {
  const team = teamById(session, teamId);
  if (!team) return { value: 0, provisional: true, source: 'missing' };
  const mode = session.handicapMode || 'first2';
  const earlier = completedCards(session, teamId, week);

  if (mode === 'rolling80') {
    if (week <= 2) return { value: team.startingHandicap != null ? team.startingHandicap : 0, provisional: true, source: 'qualifying' };
    const last = earlier.slice(-4);
    const diffs = last.map((c) => overPar(c, parFor(session, catalog, team.flightId, c.week, c))).filter((d) => d != null);
    if (!diffs.length) return skipFallback ? { value: 0, provisional: true, source: 'none' } : fallbackHandicap(session, catalog, team, week);
    const best = diffs.slice().sort((a, b) => a - b).slice(0, Math.min(2, diffs.length));
    const avg = best.reduce((s, d) => s + d, 0) / best.length;
    return { value: roundHalfAway(avg * 0.8), provisional: diffs.length < 2, source: 'rolling80' };
  }

  if (week <= 2) {
    return { value: team.startingHandicap != null ? team.startingHandicap : 0, provisional: true, source: 'qualifying' };
  }
  const firstTwo = earlier.slice(0, 2);
  if (firstTwo.length === 2) {
    const d1 = overPar(firstTwo[0], parFor(session, catalog, team.flightId, firstTwo[0].week, firstTwo[0]));
    const d2 = overPar(firstTwo[1], parFor(session, catalog, team.flightId, firstTwo[1].week, firstTwo[1]));
    if (d1 == null || d2 == null) return skipFallback ? { value: 0, provisional: true, source: 'none' } : fallbackHandicap(session, catalog, team, week);
    return { value: (d1 + d2) / 2, provisional: false, source: 'first2' };
  }
  if (firstTwo.length === 1) {
    const d1 = overPar(firstTwo[0], parFor(session, catalog, team.flightId, firstTwo[0].week, firstTwo[0]));
    if (d1 == null) return skipFallback ? { value: 0, provisional: true, source: 'none' } : fallbackHandicap(session, catalog, team, week);
    return { value: d1, provisional: true, source: 'one-round' };
  }
  return skipFallback ? { value: 0, provisional: true, source: 'none' } : fallbackHandicap(session, catalog, team, week);
}

function fallbackHandicap(session, catalog, team, week) {
  if (team.startingHandicap != null) return { value: team.startingHandicap, provisional: true, source: 'starting' };
  const established = [];
  session.teams.forEach((other) => {
    if (other.flightId !== team.flightId || other.id === team.id) return;
    const h = handicapFor(session, catalog, other.id, week, true);
    if (!h.provisional) established.push(h.value);
  });
  if (established.length) return { value: median(established), provisional: true, source: 'median' };
  return { value: 0, provisional: true, source: 'zero' };
}

function netFor(session, catalog, card) {
  if (!card || card.status !== 'complete') return null;
  const team = teamById(session, card.teamId);
  if (!team) return null;
  const h = handicapFor(session, catalog, team.id, card.week);
  return card.gross - h.value;
}

function currentWeekNumber(session, now) {
  const today = chicagoDate(now);
  if (!session.weeks.length) return 1;
  if (today < session.weeks[0].startDate) return 1;
  const last = session.weeks[session.weeks.length - 1];
  if (today > last.endDate) return last.number;
  const found = session.weeks.find((w) => today >= w.startDate && today <= w.endDate);
  return found ? found.number : 1;
}

function weekClosed(session, weekNumber, now) {
  const week = session.weeks.find((w) => w.number === weekNumber);
  if (!week) return true;
  return chicagoDate(now) > week.endDate;
}

function seasonStarted(session, now) {
  return chicagoDate(now) >= session.startDate;
}

function entryOpen(session, weekNumber, now, preview) {
  if (preview && weekNumber === 1 && !seasonStarted(session, now)) return true;
  if (!seasonStarted(session, now)) return false;
  if (weekClosed(session, weekNumber, now)) return false;
  return weekNumber === currentWeekNumber(session, now);
}

function matchSettled(session, match, now) {
  if (!match.teamB) return true;
  const a = session.cards[cardKey(match.teamA, match.week)];
  const b = session.cards[cardKey(match.teamB, match.week)];
  const aDone = a && a.status === 'complete';
  const bDone = b && b.status === 'complete';
  if (aDone && bDone) return true;
  return weekClosed(session, match.week, now);
}

function matchResult(session, catalog, match, now) {
  const week = match.week;
  const pointsStart = week >= 3;
  if (!match.teamB) {
    return {
      settled: true,
      pending: false,
      bye: true,
      points: { [match.teamA]: pointsStart ? 1 : 0 },
      outcome: { [match.teamA]: pointsStart ? 'bye' : 'qualifying' },
    };
  }
  const a = session.cards[cardKey(match.teamA, match.week)];
  const b = session.cards[cardKey(match.teamB, match.week)];
  const aDone = a && a.status === 'complete';
  const bDone = b && b.status === 'complete';
  const closed = weekClosed(session, week, now);
  if (!aDone && !bDone) {
    return {
      settled: closed,
      pending: !closed,
      points: { [match.teamA]: 0, [match.teamB]: 0 },
      outcome: { [match.teamA]: closed ? 'none' : 'pending', [match.teamB]: closed ? 'none' : 'pending' },
    };
  }
  if (aDone !== bDone) {
    if (!closed) {
      return {
        settled: false,
        pending: true,
        points: { [match.teamA]: 0, [match.teamB]: 0 },
        outcome: { [match.teamA]: 'pending', [match.teamB]: 'pending' },
      };
    }
    const winner = aDone ? match.teamA : match.teamB;
    const loser = aDone ? match.teamB : match.teamA;
    return {
      settled: true,
      pending: false,
      points: { [winner]: pointsStart ? 2 : 0, [loser]: 0 },
      outcome: { [winner]: pointsStart ? 'win' : 'qualifying', [loser]: pointsStart ? 'loss' : 'qualifying' },
    };
  }
  const netA = netFor(session, catalog, a);
  const netB = netFor(session, catalog, b);
  let outcomeA = 'tie';
  let outcomeB = 'tie';
  let ptsA = 1;
  let ptsB = 1;
  if (netA < netB) { outcomeA = 'win'; outcomeB = 'loss'; ptsA = 2; ptsB = 0; }
  else if (netB < netA) { outcomeA = 'loss'; outcomeB = 'win'; ptsA = 0; ptsB = 2; }
  if (!pointsStart) {
    ptsA = 0; ptsB = 0;
    outcomeA = 'qualifying';
    outcomeB = 'qualifying';
  }
  return {
    settled: true,
    pending: false,
    points: { [match.teamA]: ptsA, [match.teamB]: ptsB },
    outcome: { [match.teamA]: outcomeA, [match.teamB]: outcomeB },
    net: { [match.teamA]: netA, [match.teamB]: netB },
  };
}

function standingsFor(session, catalog, flightId, now) {
  const weekNow = currentWeekNumber(session, now);
  const qualifying = weekNow <= 2 && !weekClosed(session, 2, now) && chicagoDate(now) <= session.weeks[1].endDate;
  const teams = session.teams.filter((t) => t.flightId === flightId);
  const rows = teams.map((team) => {
    let w = 0, t = 0, l = 0, pts = 0, settled = 0, byes = 0;
    const rounds = [];
    session.weeks.forEach((week) => {
      if (!teamActiveInWeek(team, week.number)) return;
      const card = session.cards[cardKey(team.id, week.number)];
      const h = handicapFor(session, catalog, team.id, week.number);
      const par = parFor(session, catalog, flightId, week.number, card);
      const match = session.matches.find((m) => m.week === week.number && m.flightId === flightId && (m.teamA === team.id || m.teamB === team.id));
      const result = match ? matchResult(session, catalog, match, now) : null;
      if (card && card.status === 'complete') {
        rounds.push({
          week: week.number,
          gross: card.gross,
          par: par,
          handicap: h.value,
          net: card.gross - h.value,
          over: par != null ? card.gross - par : null,
        });
      }
      if (week.number >= 3 && result && result.settled && match) {
        settled++;
        const p = result.points[team.id] || 0;
        pts += p;
        const outcome = result.outcome[team.id];
        if (outcome === 'win') w++;
        else if (outcome === 'tie') t++;
        else if (outcome === 'loss') l++;
        else if (outcome === 'bye') byes++;
      }
    });
    const hNow = handicapFor(session, catalog, team.id, Math.max(3, weekNow));
    const avgNetOver = rounds.length
      ? rounds.reduce((s, r) => s + (r.par != null ? r.net - r.par : 0), 0) / rounds.length
      : 0;
    return {
      teamId: team.id,
      name: team.name,
      active: team.active !== false,
      w: w, t: t, l: l, pts: pts, byes: byes,
      settled: settled,
      ptsPerWeek: settled ? pts / settled : 0,
      handicap: hNow.value,
      handicapProvisional: hNow.provisional,
      rounds: rounds,
      avgGross: rounds.length ? rounds.reduce((s, r) => s + r.gross, 0) / rounds.length : null,
      avgNetOver: avgNetOver,
      record: w + '-' + t + '-' + l,
    };
  });

  function headToHead(a, b) {
    let ap = 0, bp = 0, n = 0;
    session.matches.forEach((m) => {
      if (m.flightId !== flightId || m.week < 3 || !m.teamB) return;
      const pair = (m.teamA === a.teamId && m.teamB === b.teamId) || (m.teamA === b.teamId && m.teamB === a.teamId);
      if (!pair) return;
      const result = matchResult(session, catalog, m, now);
      if (!result.settled) return;
      ap += result.points[a.teamId] || 0;
      bp += result.points[b.teamId] || 0;
      n++;
    });
    return n ? (bp - ap) : 0;
  }

  rows.sort((a, b) => {
    if (qualifying) {
      const ag = a.avgGross == null ? 999 : a.avgGross;
      const bg = b.avgGross == null ? 999 : b.avgGross;
      return ag - bg || a.name.localeCompare(b.name);
    }
    if (b.ptsPerWeek !== a.ptsPerWeek) return b.ptsPerWeek - a.ptsPerWeek;
    const hh = headToHead(a, b);
    if (hh) return hh;
    if (a.avgNetOver !== b.avgNetOver) return a.avgNetOver - b.avgNetOver;
    return a.name.localeCompare(b.name);
  });

  let rank = 1;
  rows.forEach((row, i) => {
    if (i > 0) {
      const prev = rows[i - 1];
      const tied = !qualifying &&
        prev.ptsPerWeek === row.ptsPerWeek &&
        headToHead(prev, row) === 0 &&
        prev.avgNetOver === row.avgNetOver;
      rank = tied ? prev.rank : i + 1;
    }
    row.rank = qualifying ? null : rank;
  });

  const seasonOver = chicagoDate(now) > session.weeks[session.weeks.length - 1].endDate;
  return { qualifying: qualifying, seasonOver: seasonOver, rows: rows, winner: seasonOver && rows[0] ? rows[0].name : null };
}

function pickTee(tees, target, min, max) {
  const list = (tees || []).filter((t) => t && t.name && t.yards != null);
  if (!list.length) return { name: '', yards: null };
  const inRange = min != null ? list.filter((t) => t.yards >= min && t.yards <= max) : list;
  const pool = inRange.length ? inRange : list;
  return pool.slice().sort((a, b) => Math.abs(a.yards - target) - Math.abs(b.yards - target) || a.yards - b.yards)[0];
}

function teeForWeek(session, catalog, week, flightId) {
  const override = week && week.tees && week.tees[flightId];
  if (override && (override.name || override.yards != null)) {
    return { name: override.name || '', yards: override.yards == null ? null : override.yards };
  }
  const course = courseById(catalog, week.courseId);
  if (!course) return { name: '', yards: null };
  if (flightId === '9') {
    const candidates = (course.tees || []).filter((t) => t.yards >= 4800 && t.yards <= 5600);
    const chosen = candidates.length ? pickTee(candidates, 5200) : { name: '' };
    return {
      name: (course.nine && course.nine.tee) || chosen.name || '',
      yards: course.nine && course.nine.yards != null ? course.nine.yards : null,
    };
  }
  if (course.tees && course.tees.length) return pickTee(course.tees, 6000, 5800, 6200);
  return { name: course.tee || '', yards: course.yards == null ? null : course.yards };
}

function dropNineFlight(session) {
  const nineIds = {};
  (session.teams || []).forEach((t) => {
    if (t.flightId === '9') nineIds[t.id] = true;
  });
  const hadNine = (session.flights || []).some((f) => f.id === '9') || Object.keys(nineIds).length > 0;
  if (!hadNine) return false;
  session.flights = (session.flights || []).filter((f) => f.id !== '9');
  session.teams = (session.teams || []).filter((t) => t.flightId !== '9');
  session.matches = (session.matches || []).filter((m) => m.flightId !== '9');
  Object.keys(session.cards || {}).forEach((key) => {
    const teamId = key.split(':')[0];
    if (nineIds[teamId]) delete session.cards[key];
  });
  return true;
}

function publicCourseList(session, catalog) {
  return {
    id: session.id,
    name: session.name,
    startDate: session.startDate,
    endDate: session.weeks.length ? session.weeks[session.weeks.length - 1].endDate : session.startDate,
    weekCount: session.weekCount,
    weeks: session.weeks.map((w) => {
      const course = courseById(catalog, w.courseId);
      return {
        number: w.number,
        startDate: w.startDate,
        endDate: w.endDate,
        courseName: course ? course.name : '',
        tee: teeForWeek(session, catalog, w, '18'),
      };
    }),
  };
}

function publicSession(session, catalog, now, preview) {
  const weekNumber = currentWeekNumber(session, now);
  const flights = {};
  session.flights.forEach((flight) => {
    flights[flight.id] = standingsFor(session, catalog, flight.id, now);
  });
  return {
    id: session.id,
    name: session.name,
    startDate: session.startDate,
    weekCount: session.weekCount,
    status: session.status,
    handicapMode: session.handicapMode,
    currentWeek: weekNumber,
    seasonStarted: seasonStarted(session, now),
    entryOpen: entryOpen(session, weekNumber, now, preview),
    preview: !!preview,
    flights: session.flights,
    teams: session.teams,
    weeks: session.weeks.map((w) => {
      const course = courseById(catalog, w.courseId);
      return Object.assign({}, w, {
        course: course,
        tee18: teeForWeek(session, catalog, w, '18'),
        tee9: teeForWeek(session, catalog, w, '9'),
      });
    }),
    matches: session.matches,
    cards: session.cards,
    standings: flights,
    missingNinePars: session.weeks.filter((w) => {
      const c = courseById(catalog, w.courseId);
      return !c || !c.nine || c.nine.par == null;
    }).map((w) => w.number),
  };
}

function makeTeam(id, players, flightId, startWeek) {
  return {
    id: id,
    name: teamName(players),
    players: players,
    flightId: flightId,
    startWeek: startWeek || 1,
    endWeek: null,
    active: true,
    startingHandicap: null,
  };
}

function seedSession(now) {
  const startDate = '2027-01-04';
  const session = {
    id: 'winter-2027',
    name: 'Winter 2027',
    startDate: startDate,
    weekCount: 12,
    status: 'active',
    timezone: 'America/Chicago',
    handicapMode: 'first2',
    flights: [
      { id: '18', name: '18 Hole', holes: 18, targetYards: 6000, gimmeFeet: 6, mulligans: 'glitches only' },
    ],
    teams: SEED_TEAMS.map((t) => makeTeam(t.id, t.players, t.flightId, 1)),
    weeks: buildWeeks(startDate, 12, WEEK_COURSES),
    matches: [],
    cards: {},
    audit: [],
    revision: 1,
  };
  session.matches = generateSchedule(session);
  session.createdAt = (now || new Date()).toISOString();
  return session;
}

function seedIndex() {
  return {
    schemaVersion: 1,
    activeSessionId: 'winter-2027',
    sessions: [{ id: 'winter-2027', name: 'Winter 2027', startDate: '2027-01-04', status: 'active' }],
  };
}

function slugId(players) {
  return players.join('-').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'team';
}

function csvEscape(v) {
  const s = String(v == null ? '' : v);
  if (/[",\n]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
  return s;
}

function exportCsv(session, catalog, now) {
  const lines = ['flight,team,week,course,gross,handicap,net,result,points'];
  session.flights.forEach((flight) => {
    const table = standingsFor(session, catalog, flight.id, now);
    table.rows.forEach((row) => {
      session.weeks.forEach((week) => {
        const card = session.cards[cardKey(row.teamId, week.number)];
        if (!card || card.status !== 'complete') return;
        const course = courseById(catalog, week.courseId);
        const h = handicapFor(session, catalog, row.teamId, week.number);
        const match = session.matches.find((m) => m.week === week.number && (m.teamA === row.teamId || m.teamB === row.teamId));
        const result = match ? matchResult(session, catalog, match, now) : null;
        lines.push([
          flight.name, row.name, week.number, course ? course.name : '',
          card.gross, h.value, card.gross - h.value,
          result ? result.outcome[row.teamId] : '',
          result ? result.points[row.teamId] : '',
        ].map(csvEscape).join(','));
      });
    });
  });
  return lines.join('\n');
}

module.exports = {
  COURSES,
  WEEK_COURSES,
  SEED_TEAMS,
  teamName,
  addDays,
  chicagoDate,
  buildWeeks,
  courseById,
  flightById,
  teamById,
  cardKey,
  teamActiveInWeek,
  parFor,
  snapshotFor,
  circleRounds,
  generateSchedule,
  generateFlightSchedule,
  rebuildFlightFrom,
  weekHasCard,
  handicapFor,
  netFor,
  currentWeekNumber,
  weekClosed,
  seasonStarted,
  entryOpen,
  matchResult,
  standingsFor,
  pickTee,
  teeForWeek,
  dropNineFlight,
  publicCourseList,
  publicSession,
  seedSession,
  seedIndex,
  slugId,
  exportCsv,
  roundHalfAway,
};
