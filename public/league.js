(function () {
  'use strict';

  var state = {
    data: null,
    flight: '18',
    view: 'public',
    teamId: null,
    openMatch: null,
    pendingMatch: null,
  };
  var app = document.getElementById('main');

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function fmtH(n) {
    if (n == null || n === '') return '—';
    var v = Number(n);
    var s = (Math.round(v * 10) / 10).toFixed(Math.abs(v % 1) < 0.001 ? 0 : 1);
    return (v > 0 ? '+' : '') + s;
  }
  function fmtNet(n) {
    if (n == null) return '—';
    var v = Math.round(Number(n) * 10) / 10;
    return String(v);
  }
  function fmtDate(iso) {
    var d = new Date(iso + 'T12:00:00');
    return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  }
  function api(path, opts) {
    return fetch(path, Object.assign({ credentials: 'same-origin', headers: { 'Content-Type': 'application/json' } }, opts || {}))
      .then(function (r) { return r.json().then(function (d) { d._status = r.status; return d; }); });
  }
  function team(id) {
    return (state.data.teams || []).find(function (t) { return t.id === id; });
  }
  function card(teamId, week) {
    return state.data.cards[teamId + ':' + week] || null;
  }
  function flight() {
    return (state.data.flights || []).find(function (f) { return f.id === '18'; }) || { name: '18 Hole', gimmeFeet: 6 };
  }
  function roundOf(teamId, week) {
    var row = state.data.standings[state.flight].rows.find(function (r) { return r.teamId === teamId; });
    return row && row.rounds.find(function (x) { return x.week === week; });
  }
  function chicagoToday() {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit'
    }).format(new Date());
  }
  function weekByDate() {
    var today = chicagoToday();
    var found = state.data.weeks.find(function (w) { return today >= w.startDate && today <= w.endDate; });
    return found ? found.number : null;
  }
  function flightTeams(week) {
    return state.data.teams.filter(function (t) {
      if (t.flightId !== state.flight) return false;
      if (week < t.startWeek) return false;
      if (t.endWeek != null && week > t.endWeek) return false;
      return t.active !== false || (t.endWeek != null && week <= t.endWeek);
    });
  }
  function weekPlayed(w) {
    if (chicagoToday() > w.endDate) return true;
    var teams = flightTeams(w.number);
    if (!teams.length) return false;
    return teams.every(function (t) {
      var c = card(t.id, w.number);
      return c && c.status === 'complete';
    });
  }
  function canEnter(week) {
    if (state.data.admin) return true;
    if (state.data.preview && !state.data.seasonStarted) return week === 1;
    return !!state.data.entryOpen && week === state.data.currentWeek;
  }
  function chip(kind, label) {
    return '<span class="chip ' + kind + '">' + esc(label) + '</span>';
  }
  function resultChip(match, week) {
    if (!match.teamB) return '';
    var a = roundOf(match.teamA, week);
    var b = roundOf(match.teamB, week);
    if (!a || !b) return '';
    if (a.net < b.net) return chip('win', 'Win');
    if (b.net < a.net) return chip('loss', 'Loss');
    return chip('tie', 'Tie');
  }

  function markFlights() {
    var members = !!(state.data && state.data.pinOk);
    document.getElementById('members-btn').hidden = members;
    document.getElementById('results-btn').hidden = !members;
    document.getElementById('results-btn').textContent = state.view === 'results' ? 'Schedule' : 'Results';
  }

  function renderPublic() {
    var html = '<h1>Winter League</h1>';
    html += '<p class="meta">Jan 4 to Mar 28, 2027. Weekly windows run Monday to Sunday.</p>';
    html += '<p class="meta">2-man scramble. Fixed partners. Play on your own time.</p>';
    state.data.weeks.forEach(function (w) {
      html += '<section class="week-block">';
      html += '<p class="kicker">Week ' + w.number + '</p>';
      html += '<h2 class="course-title">' + esc(w.courseName || (w.course && w.course.name) || '') + '</h2>';
      html += '<p class="meta">' + esc(fmtDate(w.startDate) + ' to ' + fmtDate(w.endDate)) + '</p>';
      html += teeLine(w);
      html += '</section>';
    });
    app.innerHTML = html;
  }

  function teamLine(teamId, week, match) {
    var t = team(teamId);
    var c = card(teamId, week);
    var round = roundOf(teamId, week);
    var posted = c && c.status === 'complete' && round;
    var nums = posted
      ? ('Gross ' + round.gross + ' · Net ' + fmtNet(round.net))
      : (c && c.status === 'draft' ? 'Draft ' + c.gross : 'Not played');
    var html = '<div class="teamrow">';
    html += '<button type="button" class="name" data-open="' + esc(match.id) + '">' + esc(t.name) + '</button>';
    html += '<span class="nums">' + esc(nums) + '</span>';
    html += '</div>';
    return html;
  }

  function scorePanel(match, week) {
    if (state.openMatch !== match.id) return '';
    var ids = match.teamB ? [match.teamA, match.teamB] : [match.teamA];
    var html = '<div class="scorepanel">';
    ids.forEach(function (id) {
      var t = team(id);
      var c = card(id, week);
      var locked = c && c.status === 'complete';
      html += '<div class="panel"><div class="teamrow"><span>' + esc(t.name) + '</span><span class="muted">HCP ' + fmtH(roundOf(id, week) ? roundOf(id, week).handicap : null) + '</span></div>';
      if (locked) {
        html += '<p class="nums" style="text-align:left">Gross ' + esc(c.gross) + ' · Locked</p>';
        if (state.data.admin) html += '<div class="btn-row"><button class="btn-ghost" type="button" data-unlock="' + esc(id) + '" data-week="' + week + '">Unlock</button></div>';
      } else if (canEnter(week) || state.data.admin) {
        html += '<label class="label" for="g-' + esc(id) + '">Score</label>';
        html += '<input class="field" id="g-' + esc(id) + '" inputmode="numeric" value="' + (c ? esc(c.gross) : '') + '">';
        html += '<div class="btn-row"><button class="btn-ghost" type="button" data-save="' + esc(id) + '" data-week="' + week + '">Save</button>';
        html += '<button class="btn" type="button" data-complete="' + esc(id) + '" data-week="' + week + '">Complete</button></div>';
      } else {
        html += '<p class="meta">Entry is closed.</p>';
      }
      html += '<p class="err hidden" id="e-' + esc(id) + '"></p></div>';
    });
    html += '<button class="btn-ghost" type="button" id="close-panel">Close</button></div>';
    return html;
  }

  function teeLine(week) {
    var tee = week.tee || week.tee18;
    if (!tee || (!tee.name && tee.yards == null)) return '<p class="tee muted">Tee not set</p>';
    var color = String(tee.name || '').toLowerCase().split(/[^a-z]+/)[0];
    var yards = tee.yards == null ? '' : ' · ' + Number(tee.yards).toLocaleString('en-US') + ' yds';
    return '<p class="tee"><span class="dot ' + esc(color) + '"></span> ' + esc(tee.name || 'Tee') + yards + '</p>';
  }

  function matchBlock(match, week) {
    var html = '<div class="match">';
    html += teamLine(match.teamA, week, match);
    if (match.teamB) html += teamLine(match.teamB, week, match);
    else html += '<div class="meta">Bye</div>';
    var chipHtml = resultChip(match, week);
    html += '<div class="scoreline"><span>' + (chipHtml || '') + '</span>';
    if (canEnter(week) || state.data.admin) {
      html += '<button type="button" class="enter-btn" data-open="' + esc(match.id) + '">Enter scores</button>';
    }
    html += '</div>';
    html += scorePanel(match, week);
    html += '</div>';
    return html;
  }

  function weekMatches(week) {
    var html = '';
    state.data.matches.filter(function (m) { return m.week === week && m.flightId === state.flight; }).forEach(function (m) {
      html += matchBlock(m, week);
    });
    return html;
  }

  function openWeek(w, label) {
    var current = weekByDate() === w.number;
    var html = '<section class="week-block' + (current ? ' current' : '') + '">';
    html += '<p class="kicker">' + esc(label) + ' · Week ' + w.number + '</p>';
    html += '<h2 class="course-title">' + esc((w.course && w.course.name) || '') + '</h2>';
    html += '<p class="meta">' + esc(fmtDate(w.startDate) + ' to ' + fmtDate(w.endDate)) + '</p>';
    html += teeLine(w);
    html += weekMatches(w.number);
    html += '</section>';
    return html;
  }

  function renderSchedule() {
    var dated = weekByDate();
    var openWeeks = [];
    var played = [];
    state.data.weeks.forEach(function (w) {
      if (weekPlayed(w)) played.push(w);
      else openWeeks.push(w);
    });
    openWeeks.sort(function (a, b) {
      if (dated && a.number === dated) return -1;
      if (dated && b.number === dated) return 1;
      return a.number - b.number;
    });
    var html = '<h1>Schedule</h1>';
    if (state.data.preview && !state.data.seasonStarted) html += '<p class="meta">Preview entry is open.</p>';
    openWeeks.forEach(function (w) {
      var label = dated === w.number ? 'This week' : (dated == null && w.number === openWeeks[0].number ? 'Next' : 'Upcoming');
      html += openWeek(w, label);
    });
    if (played.length) {
      html += '<div class="played"><h2>Played</h2>';
      played.forEach(function (w) {
        html += '<details class="week"><summary><span>Week ' + w.number + (dated === w.number ? ' · This week' : '') + '</span><span class="when">' + esc(fmtDate(w.startDate) + ' to ' + fmtDate(w.endDate)) + '</span></summary>';
        html += '<p class="course-title">' + esc((w.course && w.course.name) || '') + '</p>';
        html += teeLine(w);
        html += weekMatches(w.number);
        html += '</details>';
      });
      html += '</div>';
    }
    app.innerHTML = html;
    wireSchedule();
  }

  function renderResults() {
    if (state.teamId) return renderTeam(state.teamId);
    var table = state.data.standings[state.flight];
    var html = '<p><button class="btn-ghost" type="button" id="back-schedule">Back</button></p>';
    html += '<h1>Results</h1><p class="meta">' + esc(flight().name) + '</p>';
    if (table.winner) html += '<p class="course">' + esc(table.winner) + '</p>';
    if (table.qualifying) {
      html += '<p class="meta">Handicap weeks. Ranks start in week 3.</p>';
      html += '<table><thead><tr><th>Team</th><th class="num">Gross</th><th class="num">HCP</th></tr></thead><tbody>';
      table.rows.forEach(function (r, i) {
        var lead = i === 0 && r.avgGross != null ? ' class="leader"' : '';
        html += '<tr' + lead + '><td><button class="teamlink" data-team="' + esc(r.teamId) + '">' + esc(r.name) + '</button></td>';
        html += '<td class="num">' + (r.avgGross == null ? '—' : r.avgGross.toFixed(1)) + '</td>';
        html += '<td class="num">' + fmtH(r.handicap) + '</td></tr>';
      });
      html += '</tbody></table>';
    } else {
      html += '<table><thead><tr><th>#</th><th>Team</th><th class="num">W-T-L</th><th class="num">Pts</th><th class="num">HCP</th></tr></thead><tbody>';
      table.rows.forEach(function (r) {
        var lead = r.rank === 1 ? ' class="leader"' : '';
        html += '<tr' + lead + '><td class="num">' + esc(r.rank) + '</td><td><button class="teamlink" data-team="' + esc(r.teamId) + '">' + esc(r.name) + '</button></td>';
        html += '<td class="num"><span class="chips">' + chip('win', r.w + ' W') + chip('tie', r.t + ' T') + chip('loss', r.l + ' L') + '</span></td>';
        html += '<td class="num">' + esc(r.pts) + '</td><td class="num">' + fmtH(r.handicap) + '</td></tr>';
      });
      html += '</tbody></table>';
    }
    app.innerHTML = html;
    document.getElementById('back-schedule').onclick = function () {
      state.view = 'schedule';
      state.teamId = null;
      render();
    };
  }

  function renderTeam(teamId) {
    var row = state.data.standings[state.flight].rows.find(function (r) { return r.teamId === teamId; });
    var html = '<p><button class="btn-ghost" type="button" id="back-results">Back</button></p>';
    html += '<h1>' + esc(row.name) + '</h1>';
    html += '<p class="meta">HCP ' + fmtH(row.handicap) + '</p>';
    html += '<table><thead><tr><th>Week</th><th class="num">Gross</th><th class="num">Net</th></tr></thead><tbody>';
    state.data.weeks.forEach(function (w) {
      var round = row.rounds.find(function (x) { return x.week === w.number; });
      html += '<tr><td>' + w.number + '</td><td class="num">' + (round ? round.gross : '—') + '</td><td class="num">' + (round ? fmtNet(round.net) : '—') + '</td></tr>';
    });
    html += '</tbody></table>';
    app.innerHTML = html;
    document.getElementById('back-results').onclick = function () { state.teamId = null; render(); };
  }

  function findMatch(id) {
    return state.data.matches.find(function (m) { return m.id === id; });
  }

  function requestOpen(matchId) {
    if (state.data.pinOk || state.data.admin) {
      state.openMatch = matchId;
      render();
      return;
    }
    state.pendingMatch = matchId;
    document.getElementById('pin').value = '';
    document.getElementById('pin-err').hidden = true;
    document.getElementById('pin-sheet').showModal();
  }

  function wireSchedule() {
    app.querySelectorAll('[data-open]').forEach(function (btn) {
      btn.onclick = function () { requestOpen(btn.getAttribute('data-open')); };
    });
    app.querySelectorAll('[data-save]').forEach(function (btn) {
      btn.onclick = function () { save(btn.getAttribute('data-save'), Number(btn.getAttribute('data-week')), false); };
    });
    app.querySelectorAll('[data-complete]').forEach(function (btn) {
      btn.onclick = function () { confirmComplete(btn.getAttribute('data-complete'), Number(btn.getAttribute('data-week'))); };
    });
    app.querySelectorAll('[data-unlock]').forEach(function (btn) {
      btn.onclick = function () {
        api('/api/league-admin', {
          method: 'POST',
          body: JSON.stringify({ action: 'unlock', teamId: btn.getAttribute('data-unlock'), week: Number(btn.getAttribute('data-week')) }),
        }).then(load);
      };
    });
    var close = document.getElementById('close-panel');
    if (close) close.onclick = function () { state.openMatch = null; render(); };
  }

  function confirmComplete(teamId, week) {
    var dialog = document.getElementById('confirm');
    document.getElementById('confirm-text').textContent = team(teamId).name + ' will lock after Complete.';
    dialog.showModal();
    document.getElementById('confirm-yes').onclick = function () { dialog.close(); save(teamId, week, true); };
    document.getElementById('confirm-no').onclick = function () { dialog.close(); };
  }

  function save(teamId, week, complete) {
    var input = document.getElementById('g-' + teamId);
    var err = document.getElementById('e-' + teamId);
    var gross = Number(input.value);
    var c = card(teamId, week);
    api('/api/league', {
      method: 'POST',
      body: JSON.stringify({ action: complete ? 'complete' : 'save', teamId: teamId, week: week, gross: gross, version: c ? c.version : 0 }),
    }).then(function (d) {
      if (d._status === 401) {
        state.data.pinOk = false;
        requestOpen(state.openMatch);
        return;
      }
      if (d._status !== 200) {
        err.hidden = false;
        err.textContent = d.message || 'Could not save.';
        if (d.card) load();
        return;
      }
      load();
    });
  }

  function render() {
    if (!state.data) return;
    markFlights();
    if (!state.data.pinOk) renderPublic();
    else if (state.view === 'results') renderResults();
    else renderSchedule();
  }

  function load() {
    return api('/api/league').then(function (d) {
      if (d._status !== 200 || !d.weeks) throw new Error('unavailable');
      state.data = d;
      if (d.pinOk && state.view === 'public') state.view = 'schedule';
      if (!d.pinOk) state.view = 'public';
      var sel = document.getElementById('session');
      sel.innerHTML = '<option>' + esc(d.name) + '</option>';
      render();
    }).catch(function () {
      app.innerHTML = '<p class="err">League is unavailable.</p>';
    });
  }

  var keys = document.getElementById('keys');
  ['1','2','3','4','5','6','7','8','9','','0','⌫'].forEach(function (k) {
    var b = document.createElement('button');
    b.type = 'button';
    b.textContent = k || '';
    b.disabled = !k;
    b.onclick = function () {
      var pin = document.getElementById('pin');
      if (k === '⌫') pin.value = pin.value.slice(0, -1);
      else if (pin.value.length < 8) pin.value += k;
    };
    keys.appendChild(b);
  });

  document.getElementById('pin-form').onsubmit = function (e) {
    e.preventDefault();
    var pin = document.getElementById('pin').value;
    api('/api/league', { method: 'POST', body: JSON.stringify({ action: 'pin', pin: pin }) }).then(function (d) {
      if (d._status !== 200) {
        document.getElementById('pin-err').hidden = false;
        document.getElementById('pin-err').textContent = d.message || 'That PIN did not match.';
        return;
      }
      document.getElementById('pin-sheet').close();
      var matchId = state.pendingMatch;
      state.pendingMatch = null;
      load().then(function () {
        if (matchId) {
          state.openMatch = matchId;
          render();
        }
      });
    });
  };
  document.getElementById('pin-cancel').onclick = function () {
    state.pendingMatch = null;
    document.getElementById('pin-sheet').close();
  };

  document.getElementById('members-btn').onclick = function () {
    if (state.data && state.data.pinOk) {
      state.view = 'schedule';
      render();
      return;
    }
    state.pendingMatch = null;
    document.getElementById('pin').value = '';
    document.getElementById('pin-err').hidden = true;
    document.getElementById('pin-sheet').showModal();
  };
  document.getElementById('results-btn').onclick = function () {
    state.view = state.view === 'results' ? 'schedule' : 'results';
    state.teamId = null;
    state.openMatch = null;
    render();
  };
  app.addEventListener('click', function (e) {
    var btn = e.target.closest('[data-team]');
    if (btn) {
      state.teamId = btn.getAttribute('data-team');
      render();
    }
  });
  load();
})();
