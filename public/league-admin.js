(function () {
  'use strict';

  var data = null;
  var pane = 'scores';

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function api(path, opts) {
    return fetch(path, Object.assign({ credentials: 'same-origin', headers: { 'Content-Type': 'application/json' } }, opts || {}))
      .then(function (r) { return r.text().then(function (t) {
        var d = {};
        try { d = JSON.parse(t); } catch (e) { d = { raw: t }; }
        d._status = r.status;
        return d;
      }); });
  }
  function post(body) {
    return api('/api/league-admin', { method: 'POST', body: JSON.stringify(body) }).then(function (d) {
      if (d._status !== 200) {
        alert(d.message || 'Could not save.');
        return d;
      }
      return load();
    });
  }
  function teamName(id) {
    var t = (data.teams || []).find(function (x) { return x.id === id; });
    return t ? t.name : id;
  }

  function showLogin(msg) {
    document.getElementById('login').hidden = false;
    document.getElementById('admin').hidden = true;
    if (msg) {
      document.getElementById('login-err').hidden = false;
      document.getElementById('login-err').textContent = msg;
    }
  }

  function render() {
    document.getElementById('login').hidden = true;
    document.getElementById('admin').hidden = false;
    document.querySelectorAll('#admin-tabs button').forEach(function (b) {
      b.setAttribute('aria-pressed', b.getAttribute('data-pane') === pane ? 'true' : 'false');
    });
    var el = document.getElementById('pane');
    if (pane === 'scores') el.innerHTML = scoresHtml();
    if (pane === 'teams') el.innerHTML = teamsHtml();
    if (pane === 'schedule') el.innerHTML = scheduleHtml();
    if (pane === 'sessions') el.innerHTML = sessionsHtml();
    wire();
  }

  function scoresHtml() {
    var html = '<h1>Scores</h1>';
    if (data.missingNinePars && data.missingNinePars.length) {
      html += '<p class="err">9-hole par missing for week ' + data.missingNinePars.join(', ') + '.</p>';
    }
    data.weeks.forEach(function (w) {
      html += '<h2 style="margin-top:18px">Week ' + w.number + '</h2>';
      data.teams.forEach(function (t) {
        var c = data.cards[t.id + ':' + w.number];
        html += '<div class="rowline"><div><div>' + esc(t.name) + '</div><div class="muted">' + (c ? esc(c.status + ' · ' + c.gross) : 'No card') + '</div></div><div class="btn-row" style="margin:0">';
        html += '<button class="btn-ghost" data-fix="' + esc(t.id) + '" data-week="' + w.number + '">Fix score</button>';
        if (c && c.status === 'complete') html += '<button class="btn-ghost" data-unlock="' + esc(t.id) + '" data-week="' + w.number + '">Unlock</button>';
        if (c && c.status === 'unlocked') html += '<button class="btn-ghost" data-relock="' + esc(t.id) + '" data-week="' + w.number + '">Relock</button>';
        if (c) html += '<button class="btn-ghost" data-del="' + esc(t.id) + '" data-week="' + w.number + '">Delete</button>';
        html += '</div></div>';
      });
    });
    html += '<h2 style="margin-top:22px">History</h2>';
    (data.audit || []).slice().reverse().slice(0, 30).forEach(function (a) {
      html += '<p class="meta">' + esc(a.at) + ' · ' + esc(a.actor) + ' · ' + esc(a.action) + ' · ' + esc(a.target) + '</p>';
    });
    if (data.preview) html += '<div class="btn-row"><button class="btn-ghost" id="clear-cards">Clear preview scores</button></div>';
    return html;
  }

  function teamsHtml() {
    var html = '<h1>Teams</h1>';
    ['18'].forEach(function (fid) {
      html += '<h2 style="margin-top:16px">Teams</h2>';
      data.teams.filter(function (t) { return t.flightId === fid; }).forEach(function (t) {
        html += '<div class="rowline"><div><div>' + esc(t.name) + '</div><div class="muted">' + (t.active === false ? 'Inactive' : 'HCP ' + (t.startingHandicap == null ? 'auto' : t.startingHandicap)) + '</div></div>';
        html += '<button class="btn-ghost" data-edit="' + esc(t.id) + '">Edit</button></div>';
      });
    });
    html += '<h2 style="margin-top:22px">Add team</h2><div class="stack">';
    html += '<input class="field" id="p1" placeholder="Player 1"><input class="field" id="p2" placeholder="Player 2">';
    html += '<input type="hidden" id="flight" value="18">';
    html += '<select class="field" id="start">';
    data.weeks.forEach(function (w) { html += '<option value="' + w.number + '">Week ' + w.number + '</option>'; });
    html += '</select><button class="btn-ghost" id="preview-team">Preview schedule</button><div id="preview-out"></div>';
    html += '<button class="btn" id="add-team" hidden>Save team</button></div>';
    return html;
  }

  function scheduleHtml() {
    var html = '<h1>Schedule</h1>';
    html += '<p class="meta">Handicap method</p><select class="field" id="hmode"><option value="first2">First two rounds</option><option value="rolling80">Rolling 80%</option></select>';
    data.weeks.forEach(function (w) {
      var c = w.course || {};
      html += '<div class="panel"><strong>Week ' + w.number + '</strong><p class="meta">' + esc(c.name || '') + '</p>';
      var tee = w.tee18 || {};
      html += '<label class="label">Tee</label>';
      html += '<input class="field" data-tee-name="' + w.number + '" value="' + esc(tee.name || '') + '" placeholder="Tee">';
      html += '<input class="field" data-tee-yards="' + w.number + '" inputmode="numeric" value="' + (tee.yards == null ? '' : esc(tee.yards)) + '" placeholder="Yards">';
      html += '<div class="btn-row"><button class="btn-ghost" data-save-tee="' + w.number + '">Save tee</button></div>';
      data.matches.filter(function (m) { return m.week === w.number; }).forEach(function (m) {
        html += '<p class="meta">' + esc(teamName(m.teamA)) + (m.teamB ? ' vs. ' + esc(teamName(m.teamB)) : ' bye') + '</p>';
      });
      html += '</div>';
    });
    return html;
  }

  function sessionsHtml() {
    var html = '<h1>Sessions</h1>';
    (data.index.sessions || []).forEach(function (s) {
      html += '<div class="rowline"><div>' + esc(s.name) + '<div class="muted">' + esc(s.status) + '</div></div>';
      html += '<button class="btn-ghost" data-activate="' + esc(s.id) + '">Use</button></div>';
    });
    html += '<h2 style="margin-top:18px">New session</h2><div class="stack">';
    html += '<input class="field" id="sname" placeholder="Name"><input class="field" id="sdate" type="date">';
    html += '<input class="field" id="sweeks" inputmode="numeric" value="12">';
    html += '<label class="meta"><input type="checkbox" id="scopy" checked> Copy teams</label>';
    html += '<button class="btn" id="create-session">Create</button></div>';
    html += '<h2 style="margin-top:18px">League PIN</h2><div class="stack"><input class="field" id="newpin" maxlength="8" inputmode="numeric" placeholder="3 to 8 digits"><button class="btn" id="set-pin">Change PIN</button></div>';
    html += '<div class="btn-row"><a class="btn-ghost" href="/api/league-admin?export=csv">Export CSV</a><a class="btn-ghost" href="/api/league-admin?export=json">JSON backup</a></div>';
    return html;
  }

  function wire() {
    document.querySelectorAll('[data-fix]').forEach(function (btn) {
      btn.onclick = function () {
        var gross = prompt('Corrected score');
        if (!gross) return;
        post({ action: 'fix', teamId: btn.getAttribute('data-fix'), week: Number(btn.getAttribute('data-week')), gross: Number(gross) });
      };
    });
    document.querySelectorAll('[data-unlock]').forEach(function (btn) {
      btn.onclick = function () { post({ action: 'unlock', teamId: btn.getAttribute('data-unlock'), week: Number(btn.getAttribute('data-week')) }); };
    });
    document.querySelectorAll('[data-relock]').forEach(function (btn) {
      btn.onclick = function () { post({ action: 'relock', teamId: btn.getAttribute('data-relock'), week: Number(btn.getAttribute('data-week')) }); };
    });
    document.querySelectorAll('[data-del]').forEach(function (btn) {
      btn.onclick = function () {
        if (!confirm('Delete this card?')) return;
        post({ action: 'delete-card', teamId: btn.getAttribute('data-del'), week: Number(btn.getAttribute('data-week')) });
      };
    });
    var clear = document.getElementById('clear-cards');
    if (clear) clear.onclick = function () { if (confirm('Clear all preview scores?')) post({ action: 'clear-cards' }); };
    document.querySelectorAll('[data-edit]').forEach(function (btn) {
      btn.onclick = function () {
        var t = data.teams.find(function (x) { return x.id === btn.getAttribute('data-edit'); });
        var p1 = prompt('Player 1', t.players[0]);
        var p2 = prompt('Player 2', t.players[1]);
        if (!p1 || !p2) return;
        post({ action: 'rename-team', teamId: t.id, player1: p1, player2: p2 }).then(function () {
          var h = prompt('Starting handicap, blank to clear', t.startingHandicap == null ? '' : t.startingHandicap);
          if (h === null) return;
          post({ action: 'set-starting-handicap', teamId: t.id, handicap: h });
        });
      };
    });
    var previewBtn = document.getElementById('preview-team');
    if (previewBtn) previewBtn.onclick = function () {
      api('/api/league-admin', { method: 'POST', body: JSON.stringify({
        action: 'preview-team', player1: document.getElementById('p1').value, player2: document.getElementById('p2').value,
        flightId: document.getElementById('flight').value, startWeek: Number(document.getElementById('start').value),
      }) }).then(function (d) {
        if (d._status !== 200) { alert(d.message || 'Could not preview.'); return; }
        document.getElementById('preview-out').innerHTML = (d.matches || []).map(function (m) {
          return '<p class="meta">Week ' + m.week + ': ' + esc(teamName(m.teamA) === m.teamA ? m.teamA : teamName(m.teamA)) + (m.teamB ? ' vs ' + esc(m.teamB) : ' bye') + '</p>';
        }).join('');
        document.getElementById('add-team').hidden = false;
      });
    };
    var addBtn = document.getElementById('add-team');
    if (addBtn) addBtn.onclick = function () {
      post({ action: 'add-team', player1: document.getElementById('p1').value, player2: document.getElementById('p2').value, flightId: document.getElementById('flight').value, startWeek: Number(document.getElementById('start').value) });
    };
    var hmode = document.getElementById('hmode');
    if (hmode) {
      hmode.value = data.handicapMode || 'first2';
      hmode.onchange = function () { post({ action: 'set-handicap-mode', mode: hmode.value }); };
    }
    document.querySelectorAll('[data-save-tee]').forEach(function (btn) {
      btn.onclick = function () {
        var week = btn.getAttribute('data-save-tee');
        post({
          action: 'set-week-tee',
          week: Number(week),
          flightId: '18',
          tee: document.querySelector('[data-tee-name="' + week + '"]').value,
          yards: document.querySelector('[data-tee-yards="' + week + '"]').value,
        });
      };
    });
    document.querySelectorAll('[data-save-nine]').forEach(function (btn) {
      btn.onclick = function () {
        var week = Number(btn.getAttribute('data-save-nine'));
        var input = document.querySelector('[data-nine="' + week + '"]');
        var body = { action: 'set-nine-par', week: week, par: input.value, side: 'front' };
        api('/api/league-admin', { method: 'POST', body: JSON.stringify(body) }).then(function (d) {
          if (d.error === 'confirm' && confirm(d.message)) {
            body.confirm = true;
            return post(body);
          }
          if (d._status !== 200) alert(d.message || 'Could not save.');
          else load();
        });
      };
    });
    var create = document.getElementById('create-session');
    if (create) create.onclick = function () {
      post({ action: 'create-session', name: document.getElementById('sname').value, startDate: document.getElementById('sdate').value, weekCount: Number(document.getElementById('sweeks').value), copyTeams: document.getElementById('scopy').checked });
    };
    document.querySelectorAll('[data-activate]').forEach(function (btn) {
      btn.onclick = function () { post({ action: 'activate-session', sessionId: btn.getAttribute('data-activate') }); };
    });
    var setPin = document.getElementById('set-pin');
    if (setPin) setPin.onclick = function () { post({ action: 'set-pin', pin: document.getElementById('newpin').value }); };
  }

  function load() {
    return api('/api/league-admin').then(function (d) {
      if (d._status !== 200) { showLogin(); return; }
      data = d;
      render();
    });
  }

  document.getElementById('login-form').onsubmit = function (e) {
    e.preventDefault();
    var email = document.getElementById('email').value;
    var password = document.getElementById('password').value;
    fetch('/.netlify/functions/login', {
      method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: email, password: password }),
    }).then(function (r) { return r.json().then(function (d) { return { ok: r.ok, d: d }; }); })
      .then(function (res) {
        if (res.ok) return load();
        return api('/api/league-admin', { method: 'POST', body: JSON.stringify({ action: 'preview-login', password: password }) }).then(function (d) {
          if (d._status === 200) return load();
          showLogin(res.d.message || 'That login did not match.');
        });
      });
  };

  document.querySelectorAll('#admin-tabs button').forEach(function (btn) {
    btn.onclick = function () { pane = btn.getAttribute('data-pane'); render(); };
  });

  load();
})();
