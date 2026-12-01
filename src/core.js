/* CSP Lab — pure algorithm core.
 * Contract: no DOM, no network, no clock, no Math.random. Determinism is what
 * allows the JS/Python cross-validation to be exact. The same file is loaded
 * by the page and executed by node:test (tests/js) and scripts/tools.py cross.
 *
 * A line-by-line mirror of python/ai_lab_csp/csp.py: same problem data, same
 * domain arrays, same arc-queue order, same seeded xorshift32 stream.
 *
 * Problems:
 *   australia — the classic 7-region map colouring CSP (AIMA, fig. 6.1)
 *   queens    — n-queens as a CSP over columns (values are rows)
 *   sudoku    — 9x9 sudoku as a CSP over cells (binary != between peers)
 *
 * Methods:
 *   bt, mrv, fc, mac, ac3, minconflicts (see the Python docstring).
 *
 * The search emits a trace of events (assign / unassign / prune / restore /
 * back / arc / hop / cap) that the UI replays step by step; every domain
 * change is explicit, so replaying the trace reproduces the search exactly.
 */
(function (global) {
  'use strict';

  var METHODS = ['bt', 'mrv', 'fc', 'mac', 'ac3', 'minconflicts'];
  var PROBLEMS = ['australia', 'queens', 'sudoku'];
  var SUDOKU_KEYS = ['easy', 'medium', 'hard'];

  var AUSTRALIA_VARS = ['WA', 'NT', 'SA', 'Q', 'NSW', 'V', 'T'];
  var AUSTRALIA_DOMAIN = ['red', 'green', 'blue'];
  var AUSTRALIA_NEIGHBORS = {
    WA: ['NT', 'SA'],
    NT: ['WA', 'SA', 'Q'],
    SA: ['WA', 'NT', 'Q', 'NSW', 'V'],
    Q: ['NT', 'SA', 'NSW'],
    NSW: ['Q', 'SA', 'V'],
    V: ['SA', 'NSW'],
    T: []
  };

  // Curated puzzles — see python/ai_lab_csp/csp.py and scripts/sudoku_gen.py.
  var SUDOKU_PUZZLES = {
    easy: '123456789456789123789123456265871394317294860000600070570002000642000000000000000',
    medium: '123456789456789123780100050065801300300000000000600070570002000642000000000000000',
    hard: '000000000000000123000123456005070000000000800000030071070000008042010530038547612'
  };

  /* ---------------- deterministic helpers ---------------- */
  function Rng(seed) {
    this.x = (seed | 0) === 0 ? 0x9E3779B9 : (seed | 0);
  }
  Rng.prototype.next = function () {
    var x = this.x | 0;
    x = (x ^ ((x << 13) | 0)) | 0;
    x = (x ^ (x >>> 17)) | 0;
    x = (x ^ ((x << 5) | 0)) | 0;
    this.x = x;
    return (x >>> 0) / 4294967296;
  };

  // The 20 peers of a sudoku cell (same row, column or 3x3 box), ascending.
  var SUDOKU_PEERS = (function () {
    var all = [], i;
    for (i = 0; i < 81; i++) {
      var r = Math.floor(i / 9), c = i % 9;
      var br = r - r % 3, bc = c - c % 3, out = [], k;
      for (k = 0; k < 81; k++) {
        if (k === i) { continue; }
        var kr = Math.floor(k / 9), kc = k % 9;
        if (kr === r || kc === c || (kr - kr % 3 === br && kc - kc % 3 === bc)) { out.push(k); }
      }
      all.push(out);
    }
    return all;
  })();

  function getProblem(problem, size, puzzle) {
    if (problem === 'australia') {
      var vars = AUSTRALIA_VARS.slice(), domains = {}, neighbors = {}, i;
      for (i = 0; i < vars.length; i++) {
        domains[vars[i]] = AUSTRALIA_DOMAIN.slice();
        neighbors[vars[i]] = AUSTRALIA_NEIGHBORS[vars[i]].slice();
      }
      return { kind: 'map', name: 'australia', vars: vars, domains: domains, neighbors: neighbors };
    }
    if (problem === 'queens') {
      var n = Math.max(3, Math.min(12, Math.floor(size || 8)));
      var names = [], j, doms = {}, nbs = {};
      for (j = 0; j < n; j++) { names.push('q' + j); }
      for (j = 0; j < n; j++) {
        var vals = [], m;
        for (m = 0; m < n; m++) { vals.push(m); }
        doms[names[j]] = vals;
        var peer = [];
        for (m = 0; m < n; m++) { if (m !== j) { peer.push('q' + m); } }
        nbs[names[j]] = peer;
      }
      return { kind: 'queens', name: 'queens-' + n, size: n, vars: names, domains: doms, neighbors: nbs };
    }
    if (problem === 'sudoku') {
      var grid = SUDOKU_PUZZLES[puzzle] || SUDOKU_PUZZLES.easy;
      var cells = [], cd = {}, givens = {}, p;
      for (p = 0; p < 81; p++) {
        var name = 'c' + p;
        cells.push(name);
        var ch = parseInt(grid.charAt(p), 10);
        if (ch > 0) {
          cd[name] = [ch];
          givens[name] = ch;
        } else {
          cd[name] = [1, 2, 3, 4, 5, 6, 7, 8, 9];
        }
      }
      var sn = {};
      for (p = 0; p < 81; p++) {
        var list = SUDOKU_PEERS[p], mapped = [], q;
        for (q = 0; q < list.length; q++) { mapped.push('c' + list[q]); }
        sn['c' + p] = mapped;
      }
      return { kind: 'grid', name: 'sudoku-' + (puzzle || 'easy'), vars: cells, domains: cd, neighbors: sn, givens: givens };
    }
    throw new Error('unknown problem: ' + problem);
  }

  function checkPair(p, ia, a, ib, b) {
    if (p.kind === 'queens') {
      return a !== b && Math.abs(a - b) !== Math.abs(ia - ib);
    }
    return a !== b;
  }

  /* ---------------- shared search state ---------------- */
  var CAP = { cap: true };   // sentinel exception for the assignment budget

  function makeSearch(p, cap, budget) {
    var vars = p.vars, domains = {}, index = {}, i;
    for (i = 0; i < vars.length; i++) {
      domains[vars[i]] = p.domains[vars[i]].slice();
      index[vars[i]] = i;
    }
    return {
      p: p, vars: vars, domains: domains, neighbors: p.neighbors, index: index,
      assignment: {},
      stats: { assignments: 0, backtracks: 0, checks: 0, prunes: 0, iterations: 0, revisions: 0 },
      trace: [], cap: cap, budget: budget, capped: false
    };
  }

  function emit(s, ev) {
    if (s.trace.length < s.cap) { s.trace.push(ev); }
  }

  function consistentWithAssigned(s, varName, val) {
    var nbs = s.neighbors[varName], i;
    for (i = 0; i < nbs.length; i++) {
      var nb = nbs[i];
      if (nb in s.assignment) {
        s.stats.checks += 1;
        if (!checkPair(s.p, s.index[varName], val, s.index[nb], s.assignment[nb])) { return false; }
      }
    }
    return true;
  }

  function selectVar(s, useMrv) {
    var i, v;
    if (!useMrv) {
      for (i = 0; i < s.vars.length; i++) {
        if (!(s.vars[i] in s.assignment)) { return s.vars[i]; }
      }
      return null;
    }
    var best = null, bestKey = null;
    for (i = 0; i < s.vars.length; i++) {
      v = s.vars[i];
      if (v in s.assignment) { continue; }
      var nbs = s.neighbors[v], degree = 0, k;
      for (k = 0; k < nbs.length; k++) {
        if (!(nbs[k] in s.assignment)) { degree += 1; }
      }
      var key = [s.domains[v].length, -degree, s.index[v]];
      if (bestKey === null || key[0] < bestKey[0] ||
          (key[0] === bestKey[0] && (key[1] < bestKey[1] ||
           (key[1] === bestKey[1] && key[2] < bestKey[2])))) {
        bestKey = key;
        best = v;
      }
    }
    return best;
  }

  function orderValues(s, varName, useLcv) {
    var dom = s.domains[varName], i;
    if (!useLcv) { return dom.slice(); }
    var scored = [];
    for (i = 0; i < dom.length; i++) {
      var val = dom[i], conflicts = 0;
      var nbs = s.neighbors[varName], k;
      for (k = 0; k < nbs.length; k++) {
        var nb = nbs[k];
        if (nb in s.assignment) { continue; }
        var nd = s.domains[nb], m;
        for (m = 0; m < nd.length; m++) {
          if (!checkPair(s.p, s.index[varName], val, s.index[nb], nd[m])) { conflicts += 1; }
        }
      }
      scored.push([conflicts, i, val]);
    }
    scored.sort(function (a, b) { return a[0] - b[0] || a[1] - b[1]; });
    var out = [];
    for (i = 0; i < scored.length; i++) { out.push(scored[i][2]); }
    return out;
  }

  function revise(s, xi, xj, journal) {
    var dom = s.domains[xi], keep = [], removed = [], i, j;
    for (i = 0; i < dom.length; i++) {
      var v = dom[i], supported = false;
      var dj = s.domains[xj];
      for (j = 0; j < dj.length; j++) {
        s.stats.checks += 1;
        if (checkPair(s.p, s.index[xi], v, s.index[xj], dj[j])) { supported = true; break; }
      }
      if (supported) { keep.push(v); } else { removed.push(v); }
    }
    s.stats.revisions += 1;
    if (removed.length > 0) {
      journal.push([xi, dom]);
      s.domains[xi] = keep;
      s.stats.prunes += removed.length;
      for (i = 0; i < removed.length; i++) {
        emit(s, { op: 'prune', var: xi, val: removed[i] });
      }
      return true;
    }
    return false;
  }

  function ac3Run(s, seeds, journal) {
    var queue = [], head = 0, i;
    for (i = 0; i < seeds.length; i++) { queue.push([seeds[i][0], seeds[i][1]]); }
    while (head < queue.length) {
      var xi = queue[head][0], xj = queue[head][1];
      head += 1;
      emit(s, { op: 'arc', a: xi, b: xj });
      if (revise(s, xi, xj, journal)) {
        if (s.domains[xi].length === 0) { return false; }
        var nbs = s.neighbors[xi], k;
        for (k = 0; k < nbs.length; k++) {
          if (nbs[k] !== xj) { queue.push([nbs[k], xi]); }
        }
      }
    }
    return true;
  }

  function backtrack(s, method) {
    var useMrv = method === 'mrv' || method === 'fc' || method === 'mac';
    var useLcv = method === 'fc' || method === 'mac';
    var infer = method;

    function bt() {
      var varName = selectVar(s, useMrv);
      if (varName === null) {
        var out = {}, key;
        for (key in s.assignment) { out[key] = s.assignment[key]; }
        return out;
      }
      var prevSelf = s.domains[varName];
      var vals = orderValues(s, varName, useLcv), i, k;
      for (i = 0; i < vals.length; i++) {
        var val = vals[i];
        if (!consistentWithAssigned(s, varName, val)) { continue; }
        s.assignment[varName] = val;
        s.stats.assignments += 1;
        s.domains[varName] = [val];
        emit(s, { op: 'assign', var: varName, val: val });
        if (s.stats.assignments >= s.budget) {
          s.capped = true;
          emit(s, { op: 'cap' });
          throw CAP;
        }

        var journal = [], ok = true;
        if (infer === 'fc') {
          var nbs = s.neighbors[varName];
          for (k = 0; k < nbs.length; k++) {
            var nb = nbs[k];
            if (nb in s.assignment) { continue; }
            var old = s.domains[nb], keep = [], m;
            for (m = 0; m < old.length; m++) {
              if (checkPair(s.p, s.index[varName], val, s.index[nb], old[m])) { keep.push(old[m]); }
            }
            s.stats.checks += old.length;
            if (keep.length !== old.length) {
              journal.push([nb, old]);
              s.domains[nb] = keep;
              s.stats.prunes += old.length - keep.length;
              for (m = 0; m < old.length; m++) {
                if (keep.indexOf(old[m]) === -1) { emit(s, { op: 'prune', var: nb, val: old[m] }); }
              }
            }
            if (keep.length === 0) { ok = false; break; }
          }
        } else if (infer === 'mac') {
          var seeds = [], nbs2 = s.neighbors[varName];
          for (k = 0; k < nbs2.length; k++) {
            if (!(nbs2[k] in s.assignment)) { seeds.push([nbs2[k], varName]); }
          }
          ok = ac3Run(s, seeds, journal);
        }

        if (ok) {
          var result = bt();
          if (result !== null) { return result; }
        }
        for (k = journal.length - 1; k >= 0; k--) {
          s.domains[journal[k][0]] = journal[k][1];
          emit(s, { op: 'restore', var: journal[k][0], vals: journal[k][1].slice() });
        }
        s.domains[varName] = prevSelf;
        delete s.assignment[varName];
        emit(s, { op: 'unassign', var: varName, vals: prevSelf.slice() });
      }
      s.stats.backtracks += 1;
      emit(s, { op: 'back', var: varName });
      return null;
    }

    try {
      return bt();
    } catch (e) {
      if (e !== CAP) { throw e; }
      return null;
    }
  }

  function ac3Standalone(s) {
    var seeds = [], i, k;
    for (i = 0; i < s.vars.length; i++) {
      var nbs = s.neighbors[s.vars[i]];
      for (k = 0; k < nbs.length; k++) { seeds.push([s.vars[i], nbs[k]]); }
    }
    var journal = [];
    var consistent = ac3Run(s, seeds, journal);
    var singleton = true, v;
    for (i = 0; i < s.vars.length; i++) {
      if (s.domains[s.vars[i]].length !== 1) { singleton = false; break; }
    }
    var solution = null;
    if (consistent && singleton) {
      solution = {};
      for (i = 0; i < s.vars.length; i++) {
        v = s.vars[i];
        solution[v] = s.domains[v][0];
      }
    }
    return { solved: consistent && singleton, solution: solution };
  }

  function minConflicts(s, rng, maxIter) {
    var p = s.p;

    function conflictsOf(varName, val) {
      var n = 0, nbs = s.neighbors[varName], i;
      for (i = 0; i < nbs.length; i++) {
        var nb = nbs[i];
        s.stats.checks += 1;
        if (nb in s.assignment && !checkPair(p, s.index[varName], val, s.index[nb], s.assignment[nb])) { n += 1; }
      }
      return n;
    }

    // greedy deterministic initial assignment (first value wins ties)
    var i, v;
    for (i = 0; i < s.vars.length; i++) {
      v = s.vars[i];
      var dom = s.domains[v], bestVal = null, bestN = null, k;
      for (k = 0; k < dom.length; k++) {
        var nConf = conflictsOf(v, dom[k]);
        if (bestN === null || nConf < bestN) { bestVal = dom[k]; bestN = nConf; }
      }
      s.assignment[v] = bestVal;
      s.stats.assignments += 1;
      emit(s, { op: 'assign', var: v, val: bestVal });
    }

    for (i = 0; i < maxIter; i++) {
      var conflicted = [], j;
      for (j = 0; j < s.vars.length; j++) {
        if (conflictsOf(s.vars[j], s.assignment[s.vars[j]]) > 0) { conflicted.push(s.vars[j]); }
      }
      if (conflicted.length === 0) {
        var solved = {}, key;
        for (key in s.assignment) { solved[key] = s.assignment[key]; }
        return { solved: true, solution: solved };
      }
      var pick = Math.floor(rng.next() * conflicted.length);
      var varName = conflicted[pick];
      s.stats.iterations += 1;
      var dom2 = s.domains[varName], bestVals = [], bestN2 = null, m;
      for (m = 0; m < dom2.length; m++) {
        var nConf2 = conflictsOf(varName, dom2[m]);
        if (bestN2 === null || nConf2 < bestN2) { bestN2 = nConf2; bestVals = [dom2[m]]; }
        else if (nConf2 === bestN2) { bestVals.push(dom2[m]); }
      }
      var choice = Math.floor(rng.next() * bestVals.length);
      var newVal = bestVals[choice];
      var oldVal = s.assignment[varName];
      emit(s, { op: 'hop', var: varName, from: oldVal, to: newVal });
      s.assignment[varName] = newVal;
    }
    var stillConflicted = [], q;
    for (q = 0; q < s.vars.length; q++) {
      if (conflictsOf(s.vars[q], s.assignment[s.vars[q]]) > 0) { stillConflicted.push(s.vars[q]); }
    }
    if (stillConflicted.length === 0) {
      var sol2 = {}, key2;
      for (key2 in s.assignment) { sol2[key2] = s.assignment[key2]; }
      return { solved: true, solution: sol2 };
    }
    return { solved: false, solution: null };
  }

  /* ---------------- scenario runner ---------------- */
  function runScenario(scen) {
    var problem = scen.problem || 'queens';
    var size = scen.size || 8;
    var puzzle = scen.puzzle || 'easy';
    var method = scen.method || 'mac';
    var seed = scen.seed || 7;
    var maxSteps = scen.maxSteps || 10000;
    var maxIter = scen.maxIter || 2000;
    var budget = scen.budget || 50000;

    var p = getProblem(problem, size, puzzle);
    var s = makeSearch(p, maxSteps, budget);
    var res;
    if (method === 'ac3') {
      res = ac3Standalone(s);
    } else if (method === 'minconflicts') {
      res = minConflicts(s, new Rng(seed), maxIter);
    } else if (method === 'bt' || method === 'mrv' || method === 'fc' || method === 'mac') {
      var found = backtrack(s, method);
      res = { solved: found !== null, solution: found };
    } else {
      throw new Error('unknown method: ' + method);
    }
    return {
      solved: res.solved === true,
      solution: res.solution,
      stats: {
        assignments: s.stats.assignments, backtracks: s.stats.backtracks,
        checks: s.stats.checks, prunes: s.stats.prunes,
        iterations: s.stats.iterations, revisions: s.stats.revisions
      },
      trace: s.trace,
      capped: s.capped
    };
  }

  function defaultState() {
    return {
      problem: 'queens', size: 8, puzzle: 'easy',
      method: 'mac', seed: 7, maxSteps: 10000, maxIter: 2000, budget: 50000
    };
  }

  function solutionIsValid(p, solution) {
    if (solution === null) { return false; }
    var i, k, count = 0, key;
    for (key in solution) { count += 1; }
    if (count !== p.vars.length) { return false; }
    for (i = 0; i < p.vars.length; i++) {
      var v = p.vars[i];
      if (!(v in solution) || p.domains[v].indexOf(solution[v]) === -1) { return false; }
    }
    for (i = 0; i < p.vars.length; i++) {
      var varName = p.vars[i], nbs = p.neighbors[varName];
      for (k = 0; k < nbs.length; k++) {
        if (!checkPair(p, i, solution[varName], p.vars.indexOf(nbs[k]), solution[nbs[k]])) { return false; }
      }
    }
    return true;
  }

  global.LabCore = {
    runScenario: runScenario,
    defaultState: defaultState,
    getProblem: getProblem,
    checkPair: checkPair,
    solutionIsValid: solutionIsValid,
    Rng: Rng,
    methods: METHODS,
    problems: PROBLEMS,
    sudokuKeys: SUDOKU_KEYS,
    sudokuPuzzles: SUDOKU_PUZZLES
  };
})(typeof window !== 'undefined' ? window : globalThis);
