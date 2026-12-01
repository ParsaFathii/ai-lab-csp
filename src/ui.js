/* CSP Lab — UI layer. Builds the DOM, paints the three problem views
 * (map / queens / sudoku) on one canvas, replays the solver trace event by
 * event and keeps everything bilingual (fa/rtl default, en/ltr toggle).
 * Depends only on LabCore and the embedded meta. */
(function (global) {
  'use strict';

  /* ---------------- tiny runtime ---------------- */
  var meta = global.LAB_META;
  var LANG_KEY = meta.slug + ':lang', THEME_KEY = meta.slug + ':theme', SET_KEY = meta.slug + ':settings';
  var lang = 'fa';
  var strings = {};

  function t(key, params) {
    var s = (strings[lang] && strings[lang][key] !== undefined) ? strings[lang][key] : key;
    if (params) {
      Object.keys(params).forEach(function (k) {
        s = s.split('{' + k + '}').join(String(params[k]));
      });
    }
    return s;
  }
  function store(k, v) {
    try { if (v === undefined) { return JSON.parse(localStorage.getItem(k)); } localStorage.setItem(k, JSON.stringify(v)); } catch (e) { return null; }
  }
  function el(tag, attrs, children) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === 'class') { node.className = attrs[k]; }
        else if (k === 'text') { node.textContent = attrs[k]; }
        else if (k.indexOf('on') === 0) { node.addEventListener(k.slice(2), attrs[k]); }
        else if (attrs[k] !== null && attrs[k] !== undefined) { node.setAttribute(k, attrs[k]); }
      });
    }
    (children || []).forEach(function (c) {
      if (c === null || c === undefined) { return; }
      node.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
    });
    return node;
  }
  function seg(options, getValue, setValue) {
    var wrap = el('div', { class: 'seg' });
    var btns = options.map(function (opt) {
      var b = el('button', {
        type: 'button', text: opt.label, 'aria-pressed': String(opt.value === getValue()),
        onclick: function () { setValue(opt.value); btns.forEach(function (x) { x.setAttribute('aria-pressed', String(x === b)); }); }
      });
      return b;
    });
    btns.forEach(function (b) { wrap.appendChild(b); });
    return wrap;
  }

  /* ---------------- state ---------------- */
  var S = {
    problem: meta.defaultProblem, size: meta.defaultSize, puzzle: meta.defaultPuzzle,
    method: meta.defaultMethod, speed: meta.defaultSpeed
  };
  function saveSettings() {
    store(SET_KEY, { problem: S.problem, size: S.size, puzzle: S.puzzle, method: S.method });
  }

  /* run + replay state */
  var run = null;   // {problem, trace, result, cursor, counters, domains, assignment, ...}
  var canvas = null, ctx = null, timer = null, playBtn = null;

  function resetRun() {
    if (timer) { clearInterval(timer); timer = null; }
    var p = global.LabCore.getProblem(S.problem, S.size, S.puzzle);
    run = {
      problem: p, trace: [], result: null, cursor: 0, playing: false, finished: false,
      domains: null, assignment: null, recent: [], recentPrune: {}, pruneWindow: [], recentBack: null,
      arc: null, current: null, counters: { assign: 0, back: 0, prunes: 0, hops: 0 }
    };
    freshView(p);
    if (canvas) { canvas.removeAttribute('data-done'); }
    if (playBtn) { playBtn.textContent = t('solve'); playBtn.setAttribute('aria-pressed', 'false'); }
  }
  function freshView(p) {
    var domains = {}, i;
    for (i = 0; i < p.vars.length; i++) { domains[p.vars[i]] = p.domains[p.vars[i]].slice(); }
    run.domains = domains;
    run.assignment = {};
    run.recent = []; run.recentPrune = {}; run.pruneWindow = []; run.recentBack = null; run.arc = null; run.current = null;
  }

  function currentScenario() {
    return {
      problem: S.problem, size: S.size, puzzle: S.puzzle, method: S.method,
      seed: 7, maxSteps: 10000, maxIter: 2000, budget: 50000
    };
  }

  /* ---------------- stats & log ---------------- */
  var chips = {};
  function setChip(id, val, cls) {
    if (!chips[id]) { return; }
    chips[id].textContent = String(val);
    chips[id].className = cls || '';
  }
  var logEl = null, logLines = [];
  function addLog(text, cls) {
    logLines.push({ text: text, cls: cls || '' });
    if (logLines.length > 9) { logLines.shift(); }
    logEl.innerHTML = '';
    logLines.forEach(function (l) { logEl.appendChild(el('div', { class: l.cls, text: l.text })); });
    logEl.scrollTop = logEl.scrollHeight;
  }
  var lastLogOp = null;
  function logEvent(ev) {
    var cls = '', text = '';
    switch (ev.op) {
      case 'assign': text = t('log.assign', { var: ev.var, val: fmtVal(ev.val) }); cls = 'ev'; break;
      case 'unassign': text = t('log.unassign', { var: ev.var }); break;
      case 'prune': text = t('log.prune', { var: ev.var, val: fmtVal(ev.val) }); cls = 'bad'; break;
      case 'restore': text = t('log.restore', { var: ev.var }); break;
      case 'back': text = t('log.back', { var: ev.var }); cls = 'bad'; break;
      case 'arc': text = t('log.arc', { a: ev.a, b: ev.b }); break;
      case 'hop': text = t('log.hop', { var: ev.var, from: fmtVal(ev.from), to: fmtVal(ev.to) }); cls = 'ev'; break;
      case 'cap': text = t('log.cap'); cls = 'warn'; break;
      default: return;
    }
    // throttle floods of identical op types (sudoku AC-3 emits hundreds)
    if (ev.op === 'prune' || ev.op === 'restore' || ev.op === 'arc') {
      if (lastLogOp === ev.op) { return; }
    }
    lastLogOp = ev.op;
    addLog(text, cls);
  }
  function fmtVal(v) { return (typeof v === 'number') ? String(v) : v; }

  function refreshChips() {
    if (!run) { return; }
    var total = run.trace.length;
    if (run.result) {
      var st = run.result.stats;
      setChip('assign', st.assignments);
      setChip('back', st.backtracks, st.backtracks > 0 ? 'bad' : '');
      setChip('checks', st.checks);
      setChip('prunes', st.prunes, st.prunes > 0 ? 'ok' : '');
      setChip('iters', st.iterations);
      setChip('events', run.cursor + '/' + total);
      var statusText, cls;
      if (run.result.capped) { statusText = t('status.capped'); cls = 'warn'; }
      else if (run.result.solved) { statusText = t('status.solved'); cls = 'ok'; }
      else { statusText = t('status.unsolved'); cls = 'bad'; }
      setChip('status', statusText, cls);
    } else if (run.playing) {
      setChip('status', t('status.running'), 'warn');
      setChip('assign', run.counters.assign);
      setChip('back', run.counters.back, run.counters.back > 0 ? 'bad' : '');
      setChip('checks', '…');
      setChip('prunes', run.counters.prunes, run.counters.prunes > 0 ? 'ok' : '');
      setChip('iters', run.counters.hops);
      setChip('events', run.cursor + '/' + total);
    } else {
      setChip('status', t('status.idle'), '');
      setChip('assign', '—'); setChip('back', '—'); setChip('checks', '—');
      setChip('prunes', '—'); setChip('iters', '—'); setChip('events', '0/0');
    }
  }

  /* ---------------- trace application ---------------- */
  function applyEvent(ev) {
    var d = run.domains, a = run.assignment;
    switch (ev.op) {
      case 'assign':
        a[ev.var] = ev.val; d[ev.var] = [ev.val];
        run.current = ev.var; run.recent = [ev]; run.recentPrune = {}; run.recentBack = null;
        run.counters.assign += 1;
        break;
      case 'unassign':
        delete a[ev.var]; d[ev.var] = ev.vals.slice();
        run.recent.push(ev);
        break;
      case 'restore':
        d[ev.var] = ev.vals.slice();
        run.recent.push(ev);
        break;
      case 'prune':
        d[ev.var] = d[ev.var].filter(function (w) { return w !== ev.val; });
        run.pruneWindow.push([ev.var, ev.val]);
        if (run.pruneWindow.length > 60) {
          var oldest = run.pruneWindow.shift();
          var left = run.recentPrune[oldest[0]] || [];
          left = left.filter(function (w) { return w !== oldest[1]; });
          if (left.length) { run.recentPrune[oldest[0]] = left; } else { delete run.recentPrune[oldest[0]]; }
        }
        if (d[ev.var].length === 1) {
          // the domain collapsed to a forced value: stop marking it as pruned
          delete run.recentPrune[ev.var];
          run.pruneWindow = run.pruneWindow.filter(function (w) { return w[0] !== ev.var; });
        } else {
          run.recentPrune[ev.var] = run.recentPrune[ev.var] || [];
          run.recentPrune[ev.var].push(ev.val);
        }
        run.counters.prunes += 1;
        run.current = ev.var;
        break;
      case 'back':
        run.recentBack = ev.var; run.recent = [ev];
        run.counters.back += 1;
        break;
      case 'arc':
        run.arc = { a: ev.a, b: ev.b };
        run.current = ev.a;
        break;
      case 'hop':
        a[ev.var] = ev.to;
        run.current = ev.var; run.recent = [ev]; run.recentBack = null;
        run.counters.hops += 1;
        break;
      default: break;  // cap: shown via status
    }
  }

  function eventsPerTick() {
    return Math.max(1, Math.ceil(run.trace.length / 180));
  }
  function tickMs() {
    return Math.max(20, Math.round(220 / parseFloat(S.speed)));
  }

  function advance(batches) {
    var per = eventsPerTick(), applied = 0, i, ev;
    for (i = 0; i < per * batches && run.cursor < run.trace.length; i++) {
      ev = run.trace[run.cursor];
      run.cursor += 1;
      applyEvent(ev);
      logEvent(ev);
      applied += 1;
    }
    paint();
    refreshChips();
    if (run.cursor >= run.trace.length) { finishPlayback(); }
  }
  function finishPlayback() {
    if (run.finished) { return; }
    run.finished = true;
    stopTimer();
    run.playing = false;
    if (canvas) { canvas.setAttribute('data-done', '1'); }
    if (playBtn) { playBtn.textContent = t('solve'); playBtn.setAttribute('aria-pressed', 'false'); }
    var resultKey = run.result.capped ? 'log.result.capped' : (run.result.solved ? 'log.result.solved' : 'log.result.unsolved');
    addLog(t('log.done', { result: t(resultKey), events: run.trace.length }),
      run.result.solved ? 'ok' : (run.result.capped ? 'warn' : 'bad'));
    if (run.trace.length >= 10000) { addLog(t('status.window'), 'warn'); }
    refreshChips();
    paint();
  }
  function stopTimer() {
    if (timer) { clearInterval(timer); timer = null; }
  }

  function startSolve() {
    if (run.playing) { stopTimer(); run.playing = false; playBtn.textContent = t('solve'); playBtn.setAttribute('aria-pressed', 'false'); return; }
    if (run.result && run.cursor >= run.trace.length) {
      // re-run from scratch
      beginRun();
      return;
    }
    if (run.result) {  // paused mid-trace: resume
      run.playing = true;
      playBtn.textContent = t('pause'); playBtn.setAttribute('aria-pressed', 'true');
      timer = setInterval(function () { advance(1); }, tickMs());
      return;
    }
    beginRun();
  }
  function beginRun() {
    stopTimer();
    var C = global.LabCore;
    var t0 = (global.performance && global.performance.now) ? global.performance.now() : Date.now();
    var result = C.runScenario(currentScenario());
    var t1 = (global.performance && global.performance.now) ? global.performance.now() : Date.now();
    result.ms = Math.max(0, Math.round(t1 - t0));
    resetRun();
    run.trace = result.trace;
    run.result = result;
    run.counters = { assign: 0, back: 0, prunes: 0, hops: 0 };
    addLog(t('log.new', { method: t('m.' + S.method), problem: run.problem.name, seed: 7 }));
    if (run.trace.length === 0) { finishPlayback(); return; }
    run.playing = true;
    playBtn.textContent = t('pause'); playBtn.setAttribute('aria-pressed', 'true');
    timer = setInterval(function () { advance(1); }, tickMs());
  }

  /* ---------------- canvas ---------------- */
  var MAP_POS = {
    WA: [0.14, 0.42], NT: [0.38, 0.20], SA: [0.42, 0.54], Q: [0.64, 0.30],
    NSW: [0.78, 0.60], V: [0.68, 0.83], T: [0.24, 0.85]
  };
  var COLOR_VALUES = { red: '#dc2626', green: '#16a34a', blue: '#2563eb' };

  function cssVar(name, fallback) {
    var v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    return v || fallback;
  }
  function computeSize() {
    if (!canvas) { return; }
    var box = canvas.parentElement.getBoundingClientRect();
    var w = Math.max(280, Math.floor(box.width - 2));
    var h;
    if (run.problem.kind === 'map') { h = Math.round(w * 0.64); }
    else { h = Math.min(w, 620); }
    var dpr = global.devicePixelRatio || 1;
    canvas.width = w * dpr; canvas.height = h * dpr;
    canvas.style.height = h + 'px';
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    canvas._w = w; canvas._h = h;
  }

  function paint() {
    if (!ctx || !run) { return; }
    var kind = run.problem.kind;
    ctx.clearRect(0, 0, canvas._w, canvas._h);
    if (kind === 'map') { paintMap(); }
    else if (kind === 'queens') { paintQueens(); }
    else { paintGrid(); }
  }

  function paintMap() {
    var p = run.problem, w = canvas._w, h = canvas._h;
    var pad = 46, r = Math.max(18, Math.min(30, w * 0.030));
    var X = function (u) { return pad + u * (w - 2 * pad); };
    var Y = function (v) { return pad * 0.8 + v * (h - pad * 1.6); };
    var line = cssVar('--line', '#dfe1ea'), accent = cssVar('--accent', '#7c3aed');
    var cellBg = cssVar('--cell', '#e9ebf3'), muted = cssVar('--muted', '#5b6172');
    var i, j, v, nb;
    // edges
    for (i = 0; i < p.vars.length; i++) {
      v = p.vars[i];
      var nbs = p.neighbors[v];
      for (j = 0; j < nbs.length; j++) {
        nb = nbs[j];
        if (p.vars.indexOf(nb) <= i) { continue; }
        var hot = run.arc && ((run.arc.a === v && run.arc.b === nb) || (run.arc.a === nb && run.arc.b === v));
        ctx.strokeStyle = hot ? accent : line;
        ctx.lineWidth = hot ? 3 : 1.5;
        ctx.beginPath();
        ctx.moveTo(X(MAP_POS[v][0]), Y(MAP_POS[v][1]));
        ctx.lineTo(X(MAP_POS[nb][0]), Y(MAP_POS[nb][1]));
        ctx.stroke();
      }
    }
    // nodes
    for (i = 0; i < p.vars.length; i++) {
      v = p.vars[i];
      var cx = X(MAP_POS[v][0]), cy = Y(MAP_POS[v][1]);
      // a singleton domain is a forced value (AC-3 or inference) — display it
      var domv = run.domains[v];
      var forced = domv.length === 1 ? domv[0] : null;
      var assigned = run.assignment[v] !== undefined ? run.assignment[v] : forced;
      var dom = domv;
      // node circle
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fillStyle = assigned ? COLOR_VALUES[assigned] : cellBg;
      ctx.fill();
      ctx.lineWidth = 1.5; ctx.strokeStyle = line; ctx.stroke();
      if (run.current === v || run.recentBack === v) {
        ctx.beginPath();
        ctx.arc(cx, cy, r + 5, 0, Math.PI * 2);
        ctx.strokeStyle = run.recentBack === v ? cssVar('--bad', '#dc2626') : accent;
        ctx.lineWidth = 3;
        ctx.stroke();
      }
      // label
      ctx.fillStyle = assigned ? '#ffffff' : muted;
      ctx.font = '700 ' + Math.round(r * 0.52) + 'px ' + cssVar('--mono', 'monospace');
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(v, cx, cy);
      // domain dots
      var dotR = Math.max(4.5, r * 0.22), gap = dotR * 2.4;
      var startX = cx - gap * (dom.length - 1) / 2;
      for (j = 0; j < dom.length; j++) {
        var dx = startX + j * gap, dy = cy + r + 16;
        ctx.beginPath();
        ctx.arc(dx, dy, dotR, 0, Math.PI * 2);
        ctx.fillStyle = COLOR_VALUES[dom[j]] || cellBg;
        ctx.fill();
        ctx.lineWidth = 1; ctx.strokeStyle = line; ctx.stroke();
        var pruned = (run.recentPrune[v] || []).indexOf(dom[j]) !== -1;
        if (pruned) {
          ctx.strokeStyle = cssVar('--prune', '#dc2626'); ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(dx - dotR, dy - dotR); ctx.lineTo(dx + dotR, dy + dotR);
          ctx.moveTo(dx + dotR, dy - dotR); ctx.lineTo(dx - dotR, dy + dotR);
          ctx.stroke();
        }
      }
      // pruned-then-removed values still shown crossed for the recent batch
      var gone = run.recentPrune[v] || [];
      for (j = 0; j < gone.length; j++) {
        if (dom.indexOf(gone[j]) !== -1) { continue; }
        var dx2 = cx + (j - (gone.length - 1) / 2) * gap, dy2 = cy + r + 16 + 22;
        ctx.globalAlpha = 0.85;
        ctx.beginPath();
        ctx.arc(dx2, dy2, dotR * 0.8, 0, Math.PI * 2);
        ctx.fillStyle = COLOR_VALUES[gone[j]] || cellBg;
        ctx.fill();
        ctx.strokeStyle = cssVar('--prune', '#dc2626'); ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(dx2 - dotR * 0.8, dy2 - dotR * 0.8); ctx.lineTo(dx2 + dotR * 0.8, dy2 + dotR * 0.8);
        ctx.globalAlpha = 1;
        ctx.stroke();
      }
    }
  }

  function paintQueens() {
    var p = run.problem, n = p.size, w = canvas._w, h = canvas._h;
    var pad = 12;
    var size = Math.min(w, h) - pad * 2, offX = (w - size) / 2, offY = (h - size) / 2;
    var cell = size / n;
    var cA = cssVar('--cell', '#e9ebf3'), cB = cssVar('--cell-alt', '#dde0ec');
    var accent = cssVar('--accent', '#7c3aed'), domain = cssVar('--domain', '#8b93a7');
    var line = cssVar('--line', '#dfe1ea'), bad = cssVar('--bad', '#dc2626');
    var i, r, c;
    // board
    for (r = 0; r < n; r++) {
      for (c = 0; c < n; c++) {
        ctx.fillStyle = (r + c) % 2 === 0 ? cA : cB;
        ctx.fillRect(offX + c * cell, offY + r * cell, cell + 0.5, cell + 0.5);
      }
    }
    // current column highlight
    if (run.current) {
      var col = parseInt(run.current.slice(1), 10);
      ctx.fillStyle = accent; ctx.globalAlpha = 0.12;
      ctx.fillRect(offX + col * cell, offY, cell, size);
      ctx.globalAlpha = 1;
    }
    // domain candidates in columns that are neither assigned nor forced
    for (i = 0; i < p.vars.length; i++) {
      var v = p.vars[i];
      if (run.assignment[v] !== undefined || run.domains[v].length === 1) { continue; }
      var dom = run.domains[v];
      for (r = 0; r < dom.length; r++) {
        var px = offX + (i + 0.5) * cell, py = offY + (dom[r] + 0.5) * cell;
        ctx.beginPath();
        ctx.arc(px, py, Math.max(2.2, cell * 0.07), 0, Math.PI * 2);
        ctx.fillStyle = domain;
        ctx.fill();
      }
    }
    // queens (assigned or forced by a singleton domain)
    var assignedVars = [];
    for (i = 0; i < p.vars.length; i++) {
      var vv = p.vars[i];
      var dv = run.domains[vv];
      if (run.assignment[vv] !== undefined || dv.length === 1) { assignedVars.push(vv); }
    }
    // conflict pairs
    var conflicts = {};
    for (i = 0; i < assignedVars.length; i++) {
      for (var j = i + 1; j < assignedVars.length; j++) {
        var va = assignedVars[i], vb = assignedVars[j];
        var ia = parseInt(va.slice(1), 10), ib = parseInt(vb.slice(1), 10);
        var ra = run.assignment[va] !== undefined ? run.assignment[va] : run.domains[va][0];
        var rb = run.assignment[vb] !== undefined ? run.assignment[vb] : run.domains[vb][0];
        if (!global.LabCore.checkPair(p, ia, ra, ib, rb)) { conflicts[va] = 1; conflicts[vb] = 1; }
      }
    }
    for (i = 0; i < assignedVars.length; i++) {
      var vq = assignedVars[i];
      var colq = parseInt(vq.slice(1), 10);
      var rowq = run.assignment[vq] !== undefined ? run.assignment[vq] : run.domains[vq][0];
      var qx = offX + (colq + 0.5) * cell, qy = offY + (rowq + 0.5) * cell;
      var qr = cell * 0.32;
      ctx.beginPath();
      ctx.arc(qx, qy, qr, 0, Math.PI * 2);
      ctx.fillStyle = conflicts[vq] ? bad : accent;
      ctx.fill();
      ctx.beginPath();
      ctx.arc(qx, qy, qr * 0.55, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      if (run.current === vq) {
        ctx.beginPath();
        ctx.arc(qx, qy, qr + 3.5, 0, Math.PI * 2);
        ctx.strokeStyle = conflicts[vq] ? bad : accent;
        ctx.lineWidth = 2.5;
        ctx.stroke();
      }
    }
    // frame
    ctx.strokeStyle = line; ctx.lineWidth = 1;
    ctx.strokeRect(offX + 0.5, offY + 0.5, size - 1, size - 1);
  }

  function paintGrid() {
    var p = run.problem, w = canvas._w, h = canvas._h;
    var pad = 12;
    var size = Math.min(w, h) - pad * 2, offX = (w - size) / 2, offY = (h - size) / 2;
    var cell = size / 9;
    var cA = cssVar('--cell', '#e9ebf3'), cB = cssVar('--cell-alt', '#dde0ec');
    var accent = cssVar('--accent', '#7c3aed'), domain = cssVar('--domain', '#8b93a7');
    var line = cssVar('--line', '#dfe1ea'), bad = cssVar('--prune', '#dc2626');
    var blk = cssVar('--board-line', '#4c1d95');
    var text = cssVar('--text', '#1c2030');
    var i, r, c;
    for (r = 0; r < 9; r++) {
      for (c = 0; c < 9; c++) {
        ctx.fillStyle = (Math.floor(r / 3) + Math.floor(c / 3)) % 2 === 0 ? cA : cB;
        ctx.fillRect(offX + c * cell, offY + r * cell, cell + 0.5, cell + 0.5);
      }
    }
    // current cell highlight
    if (run.current) {
      var ci = parseInt(run.current.slice(1), 10);
      var cr = Math.floor(ci / 9), cc = ci % 9;
      ctx.strokeStyle = accent; ctx.lineWidth = 2.5;
      ctx.strokeRect(offX + cc * cell + 1.5, offY + cr * cell + 1.5, cell - 3, cell - 3);
    }
    for (i = 0; i < 81; i++) {
      var name = 'c' + i;
      var rr = Math.floor(i / 9), rc = i % 9;
      var x0 = offX + rc * cell, y0 = offY + rr * cell;
      var domCell = run.domains[name];
      var forcedCell = domCell.length === 1 ? domCell[0] : null;
      var assigned = run.assignment[name] !== undefined ? run.assignment[name] : forcedCell;
      if (assigned !== undefined && assigned !== null) {
        var isGiven = p.givens && p.givens[name] !== undefined;
        ctx.fillStyle = isGiven ? text : accent;
        ctx.font = '700 ' + Math.round(cell * 0.56) + 'px ' + cssVar('--mono', 'monospace');
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(String(assigned), x0 + cell / 2, y0 + cell / 2 + 1);
      } else {
        var dom = domCell;
        var mini = cell / 3;
        for (var k = 0; k < dom.length; k++) {
          var dval = dom[k];
          var mx = x0 + ((dval - 1) % 3 + 0.5) * mini;
          var my = y0 + (Math.floor((dval - 1) / 3) + 0.5) * mini;
          ctx.fillStyle = domain;
          ctx.font = Math.round(mini * 0.68) + 'px ' + cssVar('--mono', 'monospace');
          ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          ctx.fillText(String(dval), mx, my + 1);
        }
        var gone = run.recentPrune[name] || [];
        for (k = 0; k < gone.length; k++) {
          if (dom.indexOf(gone[k]) !== -1) { continue; }
          var gx = x0 + ((gone[k] - 1) % 3 + 0.5) * mini;
          var gy = y0 + (Math.floor((gone[k] - 1) / 3) + 0.5) * mini;
          ctx.fillStyle = bad;
          ctx.font = Math.round(mini * 0.68) + 'px ' + cssVar('--mono', 'monospace');
          ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          ctx.fillText('×', gx, gy + 1);
        }
      }
    }
    // grid lines: thin per cell, thick per block
    ctx.strokeStyle = line; ctx.lineWidth = 1;
    for (i = 1; i < 9; i++) {
      ctx.beginPath(); ctx.moveTo(offX + i * cell + 0.5, offY); ctx.lineTo(offX + i * cell + 0.5, offY + size); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(offX, offY + i * cell + 0.5); ctx.lineTo(offX + size, offY + i * cell + 0.5); ctx.stroke();
    }
    ctx.strokeStyle = blk; ctx.lineWidth = 2.5;
    for (i = 0; i <= 3; i++) {
      ctx.beginPath(); ctx.moveTo(offX + i * 3 * cell, offY); ctx.lineTo(offX + i * 3 * cell, offY + size); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(offX, offY + i * 3 * cell); ctx.lineTo(offX + size, offY + i * 3 * cell); ctx.stroke();
    }
  }

  /* ---------------- compare ---------------- */
  function runCompare(tableHost) {
    var C = global.LabCore, results = [];
    C.methods.forEach(function (m) {
      var scen = currentScenario();
      scen.method = m;
      var t0 = (global.performance && global.performance.now) ? global.performance.now() : Date.now();
      var res = C.runScenario(scen);
      var t1 = (global.performance && global.performance.now) ? global.performance.now() : Date.now();
      results.push({ method: m, res: res, ms: Math.max(0, Math.round(t1 - t0)) });
    });
    var fewest = null;
    results.forEach(function (r) {
      if (r.res.solved && (fewest === null || r.res.stats.checks < fewest)) { fewest = r.res.stats.checks; }
    });
    tableHost.innerHTML = '';
    tableHost.appendChild(el('thead', null, [el('tr', null, [
      el('th', { text: t('compare.method') }), el('th', { text: t('compare.state') }),
      el('th', { text: t('compare.assign') }), el('th', { text: t('compare.back') }),
      el('th', { text: t('compare.checks') }), el('th', { text: t('compare.prunes') }),
      el('th', { text: t('compare.iters') }), el('th', { text: t('compare.time') })
    ])]));
    var body = el('tbody');
    results.forEach(function (r) {
      var state, cls;
      if (r.res.capped) { state = t('status.capped'); cls = 'st-cap'; }
      else if (r.res.solved) { state = '✓'; cls = 'st-ok'; }
      else { state = '✗'; cls = 'st-no'; }
      body.appendChild(el('tr', { class: (r.res.solved && r.res.stats.checks === fewest) ? 'best' : '' }, [
        el('td', { text: t('m.' + r.method) }),
        el('td', { class: cls, text: state }),
        el('td', { class: 'num', text: String(r.res.stats.assignments) }),
        el('td', { class: 'num', text: String(r.res.stats.backtracks) }),
        el('td', { class: 'num', text: String(r.res.stats.checks) }),
        el('td', { class: 'num', text: String(r.res.stats.prunes) }),
        el('td', { class: 'num', text: r.res.stats.iterations > 0 ? String(r.res.stats.iterations) : '—' }),
        el('td', { class: 'num', text: r.ms + 'ms' })
      ]));
    });
    tableHost.appendChild(body);
  }

  /* ---------------- mount ---------------- */
  function setLanguage(next) {
    lang = next;
    strings = meta.i18n;
    document.documentElement.setAttribute('lang', lang === 'fa' ? 'fa' : 'en');
    document.documentElement.setAttribute('dir', lang === 'fa' ? 'rtl' : 'ltr');
    store(LANG_KEY, lang);
    buildChrome();
  }
  function setTheme(next) {
    document.documentElement.setAttribute('data-theme', next);
    store(THEME_KEY, next);
    paint();
  }

  function legendFor(kind) {
    if (kind === 'map') {
      return [
        ['var(--accent)', 'legend.assigned'], ['transparent', 'legend.domain'],
        ['var(--prune)', 'legend.prune'], ['var(--accent)', 'legend.current']
      ];
    }
    if (kind === 'queens') {
      return [
        ['var(--accent)', 'legend.assigned'], ['var(--domain)', 'legend.domain'],
        ['var(--bad)', 'legend.conflict'], ['var(--accent)', 'legend.current']
      ];
    }
    return [
      ['var(--text)', 'legend.given'], ['var(--accent)', 'legend.assigned'],
      ['var(--domain)', 'legend.domain'], ['var(--prune)', 'legend.prune']
    ];
  }

  var root;
  function buildChrome() {
    stopTimer();
    root.innerHTML = '';
    if (run && run.playing) { run.playing = false; }

    var brand = el('div', { class: 'brand' }, [
      el('h1', { text: t('title') }), el('span', { class: 'subtitle', text: t('subtitle') })
    ]);
    var topbar = el('div', { class: 'topbar' }, [
      brand, el('span', { class: 'tag', text: t('concept') }), el('span', { class: 'spacer' }),
      el('button', { class: 'iconbtn', type: 'button', id: 'btn-lang', text: t('langSwitch'), onclick: function () { setLanguage(lang === 'fa' ? 'en' : 'fa'); } }),
      el('button', { class: 'iconbtn', type: 'button', id: 'btn-theme', text: document.documentElement.getAttribute('data-theme') === 'dark' ? t('themeLight') : t('themeDark'), onclick: function () { setTheme(document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark'); } })
    ]);

    /* ----- controls panel ----- */
    var problemSeg = seg(
      ['australia', 'queens', 'sudoku'].map(function (p) {
        return { value: p, label: t('prob.' + p) };
      }),
      function () { return S.problem; },
      function (v) { S.problem = v; saveSettings(); buildChrome(); }
    );

    var sizeRange = el('input', { type: 'range', min: '4', max: '10', step: '1', value: String(S.size) });
    var sizeVal = el('b', { text: String(S.size) + '×' + String(S.size) });
    sizeRange.addEventListener('input', function () {
      S.size = Number(sizeRange.value);
      sizeVal.textContent = sizeRange.value + '×' + sizeRange.value;
      saveSettings(); resetRun(); refreshChips(); paint(); computeSize(); paint();
    });

    var pzSel = el('select', { id: 'f-pz' });
    ['easy', 'medium', 'hard'].forEach(function (k) {
      pzSel.appendChild(el('option', { value: k, text: t('pz.' + k) }));
    });
    pzSel.value = S.puzzle;
    pzSel.addEventListener('change', function () { S.puzzle = pzSel.value; saveSettings(); resetRun(); refreshChips(); paint(); });

    var methodSel = el('select', { id: 'f-method' });
    global.LabCore.methods.forEach(function (m) {
      methodSel.appendChild(el('option', { value: m, text: t('m.' + m) }));
    });
    methodSel.value = S.method;
    methodSel.addEventListener('change', function () {
      S.method = methodSel.value; saveSettings(); resetRun(); refreshChips(); paint(); refreshPseudo();
    });

    var speedSel = el('select', { id: 'f-speed' });
    ['0.5', '1', '2', '4', '8'].forEach(function (s) { speedSel.appendChild(el('option', { value: s, text: '×' + s })); });
    speedSel.value = S.speed;
    speedSel.addEventListener('change', function () {
      S.speed = speedSel.value;
      if (run.playing) { stopTimer(); timer = setInterval(function () { advance(1); }, tickMs()); }
    });

    // instance info line
    var infoProblem = global.LabCore.getProblem(S.problem, S.size, S.puzzle);
    var edges = 0, iv;
    for (iv = 0; iv < infoProblem.vars.length; iv++) {
      var vname = infoProblem.vars[iv];
      for (var inn = 0; inn < infoProblem.neighbors[vname].length; inn++) {
        if (infoProblem.vars.indexOf(infoProblem.neighbors[vname][inn]) > iv) { edges += 1; }
      }
    }
    var domSize = 0;
    for (iv = 0; iv < infoProblem.vars.length; iv++) {
      domSize = Math.max(domSize, infoProblem.domains[infoProblem.vars[iv]].length);
    }
    var info = el('p', {
      class: 'info-line',
      text: t('info.line', { vars: infoProblem.vars.length, edges: edges, dom: domSize })
    });

    var legend = el('div', { class: 'legend' });
    legendFor(infoProblem.kind).forEach(function (it) {
      legend.appendChild(el('span', null, [el('span', { class: 'sw', style: 'background:' + it[0] }), t(it[1])]));
    });

    var controlsBody = el('div', { class: 'body' }, [
      el('div', { class: 'field' }, [el('label', { text: t('prob.label') }), problemSeg]),
      S.problem === 'queens'
        ? el('div', { class: 'field' }, [el('label', { text: t('sizeLabel') }), el('div', { class: 'row' }, [sizeRange, sizeVal])])
        : null,
      S.problem === 'sudoku'
        ? el('div', { class: 'field' }, [el('label', { text: t('pz.label') }), pzSel])
        : null,
      el('div', { class: 'field' }, [el('label', { text: t('methodLabel') }), methodSel]),
      el('div', { class: 'field' }, [el('label', { text: t('speed') }), speedSel]),
      info,
      el('div', { class: 'field' }, [el('label', { text: t('panel.legend') }), legend]),
      el('p', { class: 'hint', text: t('hint.editor') })
    ]);
    var controls = el('aside', { class: 'card' }, [el('h2', { text: t('panel.controls') }), controlsBody]);

    /* ----- stage ----- */
    canvas = el('canvas', { id: 'stage', 'aria-label': t('title') });
    ctx = canvas.getContext('2d');
    playBtn = el('button', { class: 'btn primary', type: 'button', id: 'btn-play', text: t('solve'), 'aria-pressed': 'false', onclick: startSolve });
    var stepBtn = el('button', {
      class: 'btn', type: 'button', id: 'btn-step', text: t('step'),
      onclick: function () {
        if (!run.result) {
          beginRun();
          stopTimer();
          run.playing = false;
          playBtn.textContent = t('solve');
          playBtn.setAttribute('aria-pressed', 'false');
        }
        advance(1);
      }
    });
    var resetBtn = el('button', { class: 'btn', type: 'button', id: 'btn-new', text: t('reset'), onclick: function () { resetRun(); refreshChips(); paint(); } });

    logEl = el('div', { class: 'log' });
    chips = {};
    var chipHost = el('div', { class: 'chips' });
    [['status', 'stats.status'], ['assign', 'stats.assign'], ['back', 'stats.back'],
     ['checks', 'stats.checks'], ['prunes', 'stats.prunes'], ['iters', 'stats.iters'],
     ['events', 'stats.events']].forEach(function (pair) {
      var b = el('b', { text: '—', id: 'chip-' + pair[0] });
      chips[pair[0]] = b;
      chipHost.appendChild(el('span', { class: 'chip' }, [t(pair[1]) + ': ', b]));
    });

    var pseudoPre = el('pre', { class: 'pseudo', id: 'pseudo' });
    function refreshPseudo() { pseudoPre.textContent = t('pc.' + S.method); }
    var pseudoWrap = el('div', null, [pseudoPre]);
    pseudoWrap.addEventListener('lab:repaint-pseudo', refreshPseudo);

    var cmpTable = el('table', { class: 'cmp', id: 'cmp-table' });
    var cmpBtn = el('button', { class: 'btn', type: 'button', id: 'btn-compare', text: t('compare.run'), onclick: function () { runCompare(cmpTable); } });

    var THEORY_KEYS = ['problem', 'bt', 'mrv', 'lcv', 'fc', 'mac', 'ac3', 'minconflicts', 'try'];
    var theoryInner = el('div', { class: 'inner' });
    THEORY_KEYS.forEach(function (k, idx) {
      theoryInner.appendChild(el('p', { text: t('theory.' + k) }));
    });
    var theory = el('details', { class: 'theory', open: true }, [
      el('summary', { text: t('theory.title') }), theoryInner
    ]);

    var stageCard = el('section', { class: 'card stage-wrap' }, [
      el('div', { class: 'stage' }, [el('div', { class: 'canvas-box' }, [canvas])]),
      chipHost,
      el('div', { class: 'transport' }, [playBtn, stepBtn, resetBtn, el('span', { class: 'kbd-hint', text: t('hint.keys') })])
    ]);

    var rightCard = el('section', { class: 'card' }, [
      el('h2', { text: t('panel.compare') }),
      el('div', { class: 'body' }, [cmpBtn, cmpTable, el('p', { class: 'cmp-note', text: t('compare.note') })]),
      el('h2', { text: t('panel.pseudo') }),
      el('div', { class: 'body' }, [pseudoWrap, theory])
    ]);

    var logCard = el('section', { class: 'card' }, [
      el('h2', { text: t('panel.log') }),
      el('div', { class: 'body' }, [logEl])
    ]);

    var footer = el('footer', { class: 'footer' }, [el('span', { text: t('footer') })]);

    root.appendChild(topbar);
    var main = el('div', { class: 'main' }, [controls, el('div', { class: 'stage-col' }, [stageCard, rightCard, logCard])]);
    root.appendChild(main);
    root.appendChild(footer);

    resetRun();
    refreshPseudo();
    computeSize();
    refreshChips();
    paint();
  }

  global.LabUI = {
    mount: function (host) {
      root = host;
      strings = meta.i18n;
      var savedLang = store(LANG_KEY);
      lang = (savedLang === 'en' || savedLang === 'fa') ? savedLang : 'fa';
      var savedTheme = store(THEME_KEY);
      document.documentElement.setAttribute('data-theme', savedTheme === 'light' || savedTheme === 'dark' ? savedTheme : (global.matchMedia && global.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
      document.documentElement.setAttribute('lang', lang === 'fa' ? 'fa' : 'en');
      document.documentElement.setAttribute('dir', lang === 'fa' ? 'rtl' : 'ltr');
      var saved = store(SET_KEY);
      if (saved && saved.problem) {
        S.problem = saved.problem;
        S.size = saved.size || S.size;
        S.puzzle = saved.puzzle || S.puzzle;
        S.method = saved.method || S.method;
      }
      buildChrome();

      global.addEventListener('keydown', function (e) {
        var tag = (e.target && e.target.tagName) || '';
        if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') { return; }
        if (e.code === 'Space') { e.preventDefault(); startSolve(); }
        else if (e.key === 's' || e.key === 'S') {
          if (!run.result) {
            beginRun();
            stopTimer();
            run.playing = false;
            playBtn.textContent = t('solve');
            playBtn.setAttribute('aria-pressed', 'false');
          }
          advance(1);
        }
        else if (e.key === 'n' || e.key === 'N') { resetRun(); refreshChips(); paint(); }
        else if (e.key === '1') { S.problem = 'australia'; saveSettings(); buildChrome(); }
        else if (e.key === '2') { S.problem = 'queens'; saveSettings(); buildChrome(); }
        else if (e.key === '3') { S.problem = 'sudoku'; saveSettings(); buildChrome(); }
      });
      global.addEventListener('resize', function () { computeSize(); paint(); });
    }
  };
})(typeof window !== 'undefined' ? window : globalThis);
