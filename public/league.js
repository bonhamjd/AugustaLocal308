(function () {
  'use strict';

  var state = { data: null, flight: localStorage.getItem('al308_flight') || '18', tab: 'week', teamId: null };
  var app = document.getElementById('main');
  var gate = document.getElementById('gate');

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
  function weekInfo(n) {
    return state.data.weeks.find(function (w) { return w.number === n; });
  }
  function flight() {
    return state.data.flights.find(function (f) { return f.id === state.flight; });
  }
  function hcp(teamId, week) {
    var rows = state.data.standings[state.flight].rows;
    var row = rows.find(function (r) { return r.teamId === teamId; });
    if (week && week <= 2) return null;
    return row ? row.handicap : null;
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
  function chip(kind, label) {
    return '<span class="chip ' + kind + '">' + esc(label) + '</span>';
  }
  function matchChips(match, week) {
    if (!match.teamB) return chip('bye', 'Bye');
    var a = card(match.teamA, week);
    var b = card(match.teamB, week);
    if (!a || !b || a.status !== 'complete' || b.status !== 'complete') return '';
    var rowA = state.data.standings[state.flight].rows.find(function (r) { return r.teamId === match.teamA; });
    var roundA = rowA && rowA.rounds.find(function (x) { return x.week === week; });
    var rowB = state.data.standings[state.flight].rows.find(function (r) { return r.teamId === match.teamB; });
    var roundB = rowB && rowB.rounds.find(function (x) { return x.week === week; });
    if (!roundA || !roundB) return '';
    if (roundA.net < roundB.net) return chip('win', team(match.teamA).name);
    if (roundB.net < roundA.net) return chip('win', team(match.teamB).name);
    return chip('tie', 'Tie');
  }

  function setChrome(on) {
    document.getElementById('flights').hidden = !on;
    document.getElementById('tabs').hidden = !on;
    document.getElementById('bottom').hidden = !on;
    document.getElementById('foot').hidden = !on;
    document.getElementById('session').hidden = !on;
    gate.hidden = on;
    app.hidden = !on;
  }

  function markTabs() {
    document.querySelectorAll('[data-tab]').forEach(function (btn) {
      if (btn.getAttribute('data-tab') === state.tab) btn.setAttribute('aria-current', 'page');
      else btn.removeAttribute('aria-current');
    });
    document.querySelectorAll('[data-flight]').forEach(function (btn) {
      btn.setAttribute('aria-pressed', btn.getAttribute('data-flight') === state.flight ? 'true' : 'false');
    });
  }

  function scoreLabel(c, open) {
    if (c && c.status === 'complete') return '<span class="score">' + esc(c.gross) + '</span>';
    if (c && c.status === 'draft') return '<span class="wait">Draft ' + esc(c.gross) + '</span>';
    if (c && c.status === 'unlocked') return '<span class="wait">Unlocked</span>';
    if (!open) return '<span class="wait">—</span>';
    return '<span class="enter">Enter</span>';
  }

  function renderWeek() {
    var n = state.data.currentWeek;
    var w = weekInfo(n);
    var course = w.course || {};
    var f = flight();
    var nine = f.holes === 9;
    var tee = nine ? ((course.nine && course.nine.tee) || 'Front 9') : (course.tee + ' tees');
    var yards = nine ? (course.nine && course.nine.yards) : course.yards;
    var par = nine ? (course.nine && course.nine.par) : course.par;
    var dated = weekByDate();
    var html = '<div class="week-block current">';
    html += '<p class="kicker">' + (dated === n ? 'This week' : 'Next') + ' · Week ' + n + (n <= 2 ? ' · Handicap week' : '') + '</p>';
    html += '<h1>' + esc(fmtDate(w.startDate) + ' to ' + fmtDate(w.endDate)) + '</h1>';
    html += '<p class="course">' + esc(course.name || '') + '</p>';
    html += '<p class="meta">' + esc(tee) + (yards ? ' · ' + yards + ' yds' : '') + (par ? ' · Par ' + par : ' · Par not set') + ' · ' + f.gimmeFeet + ' ft gimmes</p>';
    if (!state.data.seasonStarted && !state.data.preview) html += '<p class="meta">Entry opens Jan 4.</p>';
    if (state.data.preview && !state.data.seasonStarted) html += '<p class="meta">Preview entry is open.</p>';

    var matches = state.data.matches.filter(function (m) { return m.week === n && m.flightId === state.flight; });
    matches.forEach(function (m) {
      var a = team(m.teamA);
      var b = m.teamB ? team(m.teamB) : null;
      var ca = card(m.teamA, n);
      var cb = m.teamB ? card(m.teamB, n) : null;
      html += '<div class="match">';
      if (!b) {
        html += '<a href="#enter/' + esc(m.teamA) + '" style="text-decoration:none;color:inherit">';
        html += '<div class="side"><span class="name">Bye: ' + esc(a.name) + '</span>' + scoreLabel(ca, state.data.entryOpen) + '</div>';
        html += '</a>';
      } else {
        html += '<a href="#enter/' + esc(m.teamA) + '/' + esc(m.teamB) + '" style="text-decoration:none;color:inherit">';
        html += '<div class="side"><span class="name">' + esc(a.name) + '</span>' + scoreLabel(ca, state.data.entryOpen) + '</div>';
        html += '<div class="side"><span class="name">' + esc(b.name) + '</span>' + scoreLabel(cb, state.data.entryOpen) + '</div>';
        html += '</a>';
        var chips = matchChips(m, n);
        html += '<div class="result">' + (chips || '<span class="wait">Waiting</span>') + '</div>';
      }
      html += '</div>';
    });
    html += '</div>';
    app.innerHTML = html;
  }

  function matchLines(week) {
    var html = '';
    state.data.matches.filter(function (m) { return m.week === week && m.flightId === state.flight; }).forEach(function (m) {
      var a = team(m.teamA);
      html += '<div class="pair">';
      if (!m.teamB) html += 'Bye: ' + esc(a.name);
      else html += esc(a.name) + ' vs. ' + esc(team(m.teamB).name);
      var chips = matchChips(m, week);
      if (chips) html += ' ' + chips;
      html += '</div>';
    });
    return html;
  }

  function openWeek(w, label) {
    var current = weekByDate() === w.number;
    var html = '<section class="week-block' + (current ? ' current' : '') + '">';
    html += '<p class="kicker">' + esc(label) + '</p>';
    html += '<h2>Week ' + w.number + '</h2>';
    html += '<p class="meta">' + esc(fmtDate(w.startDate) + ' to ' + fmtDate(w.endDate)) + ' · ' + esc((w.course && w.course.name) || '') + '</p>';
    html += matchLines(w.number);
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
    openWeeks.forEach(function (w) {
      var label = dated === w.number ? 'This week' : (dated == null && w.number === openWeeks[0].number ? 'Next' : 'Upcoming');
      html += openWeek(w, label);
    });
    if (played.length) {
      html += '<div class="played"><h2>Played</h2>';
      played.forEach(function (w) {
        html += '<details class="week"><summary><span>Week ' + w.number + (dated === w.number ? ' · This week' : '') + '</span><span class="when">' + esc(fmtDate(w.startDate) + ' to ' + fmtDate(w.endDate)) + '</span></summary>';
        html += '<p class="meta">' + esc((w.course && w.course.name) || '') + '</p>';
        html += matchLines(w.number);
        html += '</details>';
      });
      html += '</div>';
    }
    app.innerHTML = html;
  }

  function renderStandings() {
    var table = state.data.standings[state.flight];
    if (state.teamId) return renderTeam(state.teamId);
    var html = '<h1>Standings</h1><p class="meta">' + esc(flight().name) + '</p>';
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
    html += '<div class="btn-row"><button class="btn-ghost" type="button" id="toggle-grid">Weekly scores</button></div>';
    html += '<div class="gridwrap hidden" id="grid"></div>';
    app.innerHTML = html;
    document.getElementById('toggle-grid').onclick = function () {
      var grid = document.getElementById('grid');
      grid.classList.toggle('hidden');
      if (!grid.classList.contains('hidden')) grid.innerHTML = weeklyGrid(table);
    };
  }

  function weeklyGrid(table) {
    var html = '<table><thead><tr><th>Team</th>';
    state.data.weeks.forEach(function (w) { html += '<th class="num">W' + w.number + '</th>'; });
    html += '</tr></thead><tbody>';
    table.rows.forEach(function (r) {
      html += '<tr><td>' + esc(r.name) + '</td>';
      state.data.weeks.forEach(function (w) {
        var c = card(r.teamId, w.number);
        var round = r.rounds.find(function (x) { return x.week === w.number; });
        html += '<td class="num">' + (round ? round.gross + ' / ' + round.net : (c ? c.gross : '—')) + '</td>';
      });
      html += '</tr>';
    });
    return html + '</tbody></table>';
  }

  function renderTeam(teamId) {
    var row = state.data.standings[state.flight].rows.find(function (r) { return r.teamId === teamId; });
    var html = '<p><button class="btn-ghost" type="button" id="back-standings">Back</button></p>';
    html += '<h1>' + esc(row.name) + '</h1>';
    html += '<p class="meta">HCP ' + fmtH(row.handicap) + (row.settled ? ' · ' + row.ptsPerWeek.toFixed(2) + ' pts/week' : '') + '</p>';
    html += '<table><thead><tr><th>Week</th><th>Course</th><th class="num">Gross</th><th class="num">Net</th></tr></thead><tbody>';
    state.data.weeks.forEach(function (w) {
      var round = row.rounds.find(function (x) { return x.week === w.number; });
      html += '<tr><td>' + w.number + '</td><td>' + esc((w.course && w.course.name) || '') + '</td>';
      html += '<td class="num">' + (round ? round.gross : '—') + '</td><td class="num">' + (round ? round.net : '—') + '</td></tr>';
    });
    html += '</tbody></table>';
    app.innerHTML = html;
    document.getElementById('back-standings').onclick = function () { state.teamId = null; render(); };
  }

  function renderEnter(ids) {
    var n = state.data.currentWeek;
    var w = weekInfo(n);
    var html = '<p><a href="#week">Back</a></p>';
    html += '<p class="kicker">Week ' + n + ' · ' + esc(flight().name) + '</p>';
    html += '<h1>' + esc((w.course && w.course.name) || '') + '</h1>';
    ids.forEach(function (id) {
      var t = team(id);
      var c = card(id, n);
      var locked = c && c.status === 'complete';
      html += '<div class="panel"><div class="side"><span class="name">' + esc(t.name) + '</span><span class="muted">HCP ' + fmtH(hcp(id, n)) + '</span></div>';
      if (locked) {
        html += '<p class="score">' + esc(c.gross) + '</p><p class="meta">Locked</p>';
        if (state.data.admin) {
          html += '<div class="btn-row"><button class="btn-ghost" data-unlock="' + esc(id) + '">Unlock</button></div>';
        }
      } else {
        html += '<label class="label" for="g-' + esc(id) + '">Score</label>';
        html += '<input class="field" id="g-' + esc(id) + '" inputmode="numeric" value="' + (c ? esc(c.gross) : '') + '">';
        html += '<div class="btn-row"><button class="btn-ghost" data-save="' + esc(id) + '">Save draft</button><button class="btn" data-complete="' + esc(id) + '">Complete</button></div>';
      }
      html += '<p class="err hidden" id="e-' + esc(id) + '"></p></div>';
    });
    app.innerHTML = html;
    app.querySelectorAll('[data-save]').forEach(function (btn) {
      btn.onclick = function () { save(btn.getAttribute('data-save'), false); };
    });
    app.querySelectorAll('[data-complete]').forEach(function (btn) {
      btn.onclick = function () { confirmComplete(btn.getAttribute('data-complete')); };
    });
    app.querySelectorAll('[data-unlock]').forEach(function (btn) {
      btn.onclick = function () {
        api('/api/league-admin', { method: 'POST', body: JSON.stringify({ action: 'unlock', teamId: btn.getAttribute('data-unlock'), week: n }) })
          .then(load);
      };
    });
  }

  function renderRules() {
    app.innerHTML = '<h1>Rules</h1>' +
      '<p class="meta">Two-person scramble. Play the week’s course any time Monday through Sunday.</p>' +
      '<p class="meta">18 Hole: tees near 6,000 yards, 6 ft gimmes. 9 Hole: front 9, 16 ft gimmes.</p>' +
      '<p class="meta">Weeks 1 and 2 set handicaps. From week 3, lower net wins. Mulligans only for machine glitches.</p>' +
      '<p><a href="#week">Back</a></p>';
  }

  function confirmComplete(teamId) {
    var n = state.data.currentWeek;
    var dialog = document.getElementById('confirm');
    document.getElementById('confirm-text').textContent = team(teamId).name + ' will lock after Complete.';
    dialog.showModal();
    document.getElementById('confirm-yes').onclick = function () { dialog.close(); save(teamId, true); };
    document.getElementById('confirm-no').onclick = function () { dialog.close(); };
  }

  function save(teamId, complete) {
    var n = state.data.currentWeek;
    var input = document.getElementById('g-' + teamId);
    var err = document.getElementById('e-' + teamId);
    var gross = Number(input.value);
    var c = card(teamId, n);
    api('/api/league', {
      method: 'POST',
      body: JSON.stringify({ action: complete ? 'complete' : 'save', teamId: teamId, week: n, gross: gross, version: c ? c.version : 0 }),
    }).then(function (d) {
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
    if (!state.data || state.data.needsPin) return;
    markTabs();
    var hash = location.hash.replace(/^#/, '') || 'week';
    if (hash === 'rules') return renderRules();
    if (hash.indexOf('enter/') === 0) {
      state.tab = 'week';
      markTabs();
      return renderEnter(hash.split('/').slice(1));
    }
    if (hash.indexOf('team/') === 0) {
      state.tab = 'standings';
      state.teamId = hash.split('/')[1];
      markTabs();
      return renderStandings();
    }
    state.tab = hash === 'schedule' || hash === 'standings' ? hash : 'week';
    state.teamId = null;
    markTabs();
    if (state.tab === 'schedule') renderSchedule();
    else if (state.tab === 'standings') renderStandings();
    else renderWeek();
  }

  function load() {
    return api('/api/league').then(function (d) {
      if (d.needsPin) {
        state.data = null;
        setChrome(false);
        return;
      }
      state.data = d;
      setChrome(true);
      var sel = document.getElementById('session');
      sel.innerHTML = '<option>' + esc(d.name) + '</option>';
      render();
    }).catch(function () {
      gate.hidden = false;
      document.getElementById('pin-err').hidden = false;
      document.getElementById('pin-err').textContent = 'League is unavailable.';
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
      else if (pin.value.length < 4) pin.value += k;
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
      load();
    });
  };

  document.querySelectorAll('[data-flight]').forEach(function (btn) {
    btn.onclick = function () {
      state.flight = btn.getAttribute('data-flight');
      localStorage.setItem('al308_flight', state.flight);
      render();
    };
  });
  document.querySelectorAll('[data-tab]').forEach(function (btn) {
    btn.onclick = function () { location.hash = btn.getAttribute('data-tab'); };
  });
  document.getElementById('signout').onclick = function () {
    api('/api/league', { method: 'POST', body: JSON.stringify({ action: 'logout' }) }).then(function () {
      location.hash = '';
      load();
    });
  };
  app.addEventListener('click', function (e) {
    var btn = e.target.closest('[data-team]');
    if (btn) location.hash = 'team/' + btn.getAttribute('data-team');
  });
  window.addEventListener('hashchange', render);
  load();
})();
