// Unit tests for the browser core (the exact code shipped in index.html),
// executed outside the browser. Mirrors the Python test suite.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { loadCore } from './extract_core.mjs';

const scenarios = JSON.parse(await readFile(new URL('./scenarios.json', import.meta.url), 'utf8'));
const core = await loadCore(new URL('../../index.html', import.meta.url).pathname);

const SEARCH_METHODS = ['bt', 'mrv', 'fc', 'mac'];
const ALL_METHODS = [...SEARCH_METHODS, 'ac3', 'minconflicts'];

function scen(name) {
  const s = { ...scenarios[name] };
  delete s.$note;
  delete s.$comment;
  return s;
}

function ask(name, method, override = {}) {
  return core.runScenario({ ...scen(name), method: method, ...override });
}

function problemOf(name) {
  const s = scen(name);
  return core.getProblem(s.problem || 'queens', s.size || 8, s.puzzle || 'easy');
}

function normSol(sol) {
  if (sol === null) { return null; }
  return JSON.stringify(Object.keys(sol).sort().map(k => [k, sol[k]]));
}

function replay(problem, trace) {
  const domains = {};
  for (const v of problem.vars) { domains[v] = [...problem.domains[v]]; }
  const assignment = {};
  for (const ev of trace) {
    if (ev.op === 'assign') { assignment[ev.var] = ev.val; domains[ev.var] = [ev.val]; }
    else if (ev.op === 'unassign') { delete assignment[ev.var]; domains[ev.var] = [...ev.vals]; }
    else if (ev.op === 'restore') { domains[ev.var] = [...ev.vals]; }
    else if (ev.op === 'prune') { domains[ev.var] = domains[ev.var].filter(w => w !== ev.val); }
    else if (ev.op === 'hop') { assignment[ev.var] = ev.to; }
  }
  return { domains, assignment };
}

test('australia: every method solves it (AC-3 alone cannot)', () => {
  const p = problemOf('australia');
  for (const method of ALL_METHODS) {
    const r = ask('australia', method);
    if (method === 'ac3') {
      assert.equal(r.solved, false, 'AC-3 cannot colour the whole map on its own');
      continue;
    }
    assert.equal(r.solved, true, `${method} failed on australia`);
    assert.equal(core.solutionIsValid(p, r.solution), true, `${method} returned an invalid colouring`);
  }
});

test('queens-8: the classic frozen numbers', () => {
  const bt = ask('queens-8', 'bt');
  assert.deepEqual({ ...bt.stats }, { assignments: 113, backtracks: 105, checks: 2438, prunes: 0, iterations: 0, revisions: 0 });
  const mac = ask('queens-8', 'mac');
  assert.deepEqual([mac.stats.assignments, mac.stats.backtracks], [14, 1]);
  const fc = ask('queens-8', 'fc');
  assert.deepEqual([fc.stats.assignments, fc.stats.backtracks], [39, 21]);
  const mc = ask('queens-8', 'minconflicts');
  assert.equal(mc.solved, true);
  assert.equal(mc.stats.iterations, 431);
});

test('without inference MRV degenerates to the static order on queens', () => {
  for (const name of ['queens-4', 'queens-6', 'queens-8']) {
    const bt = ask(name, 'bt');
    const mrv = ask(name, 'mrv');
    assert.deepEqual(bt.stats, mrv.stats, `MRV diverged from static order on ${name}`);
    assert.equal(normSol(bt.solution), normSol(mrv.solution));
  }
});

test('sudoku: every method that finishes returns the same unique solution', () => {
  for (const name of ['sudoku-easy', 'sudoku-medium', 'sudoku-hard']) {
    const p = problemOf(name);
    const solutions = new Set();
    for (const method of SEARCH_METHODS) {
      const r = ask(name, method);
      if (!r.solved) { continue; }
      assert.equal(core.solutionIsValid(p, r.solution), true, `${method} invalid on ${name}`);
      solutions.add(normSol(r.solution));
    }
    assert.equal(solutions.size, 1, `${name}: methods disagreed on the unique solution`);
  }
});

test('AC-3 alone solves the easy sudoku', () => {
  const easy = ask('sudoku-easy', 'ac3');
  assert.equal(easy.solved, true, 'AC-3 should collapse the easy puzzle completely');
  assert.equal(easy.stats.prunes, 232);
  for (const name of ['sudoku-medium', 'sudoku-hard']) {
    const r = ask(name, 'ac3');
    assert.equal(r.solved, false);
    assert.ok(r.stats.prunes > 0, `AC-3 should still prune on ${name}`);
  }
});

test('the assignment budget caps search without inference on the hard sudoku', () => {
  for (const method of ['bt', 'mrv']) {
    const r = ask('sudoku-hard', method);
    assert.equal(r.capped, true, `${method} should hit the assignment budget on the hard puzzle`);
    assert.equal(r.solved, false);
    assert.equal(r.solution, null);
    assert.equal(r.stats.assignments, 50000);
  }
  for (const method of ['fc', 'mac']) {
    const r = ask('sudoku-hard', method);
    assert.equal(r.capped, false);
    assert.equal(r.solved, true, `${method} must still solve the hard puzzle`);
  }
});

test('3-queens is unsolvable and the search exhausts it', () => {
  for (const method of SEARCH_METHODS) {
    const r = core.runScenario({ problem: 'queens', size: 3, method, seed: 7, maxSteps: 10000, maxIter: 2000, budget: 50000 });
    assert.equal(r.solved, false, `${method} claims to solve 3-queens`);
    assert.equal(r.capped, false, `${method} gave up early on 3-queens`);
    assert.equal(r.solution, null);
  }
});

test('min-conflicts is reproducible and plateaus on queens-6', () => {
  const a = ask('queens-8', 'minconflicts');
  const b = ask('queens-8', 'minconflicts');
  assert.deepEqual(a, b, 'min-conflicts must be reproducible under a fixed seed');
  assert.equal(a.solved, true);
  assert.equal(a.stats.iterations, 431);
  const stuck = ask('queens-6', 'minconflicts');
  assert.equal(stuck.solved, false, 'seed 7 plateaus on queens-6 — the local-minimum demo');
  assert.equal(stuck.stats.iterations, 2000);
});

test('replaying the trace reproduces the final assignment and domains', () => {
  for (const [name, method] of [['queens-8', 'mac'], ['sudoku-easy', 'fc']]) {
    const r = ask(name, method);
    assert.ok(r.trace.length < scen(name).maxSteps, `trace window truncated on ${name}`);
    const { domains, assignment } = replay(problemOf(name), r.trace);
    assert.equal(normSol(assignment), normSol(r.solution), `replay diverged from the solution on ${name}`);
    for (const v of problemOf(name).vars) {
      assert.deepEqual(domains[v], [r.solution[v]], `domain of ${v} did not collapse after replay`);
    }
  }
});

test('a capped run fills exactly the trace window with known events', () => {
  const r = ask('sudoku-hard', 'bt');
  assert.equal(r.trace.length, scen('sudoku-hard').maxSteps, 'capped run should fill the trace window');
  const ops = new Set(['assign', 'unassign', 'prune', 'restore', 'back', 'arc', 'hop', 'cap']);
  for (const ev of r.trace) { assert.ok(ops.has(ev.op), `unknown op ${ev.op}`); }
});

test('inference dominates plain backtracking on queens-8', () => {
  const bt = ask('queens-8', 'bt');
  for (const method of ['fc', 'mac']) {
    const r = ask('queens-8', method);
    assert.ok(r.stats.assignments < bt.stats.assignments, `${method} not fewer assignments than bt`);
    assert.ok(r.stats.backtracks < bt.stats.backtracks, `${method} not fewer backtracks than bt`);
  }
});

test('default state and problem structure are sane', () => {
  const s = core.defaultState();
  assert.equal(s.problem, 'queens');
  assert.equal(s.method, 'mac');
  assert.deepEqual([s.size, s.budget, s.maxSteps], [8, 50000, 10000]);
  assert.deepEqual([...core.methods], ['bt', 'mrv', 'fc', 'mac', 'ac3', 'minconflicts']);
  assert.deepEqual([...core.problems], ['australia', 'queens', 'sudoku']);
  assert.deepEqual([...core.sudokuKeys], ['easy', 'medium', 'hard']);

  const aus = core.getProblem('australia');
  for (const v of aus.vars) {
    for (const nb of aus.neighbors[v]) {
      assert.ok(aus.neighbors[nb].includes(v), 'australia adjacency must be symmetric');
    }
  }
  const q8 = core.getProblem('queens', 8);
  assert.equal(q8.vars.length, 8);
  for (const v of q8.vars) { assert.equal(q8.neighbors[v].length, 7); }

  for (const key of core.sudokuKeys) {
    const su = core.getProblem('sudoku', 8, key);
    assert.equal(su.vars.length, 81);
    for (const v of su.vars) { assert.equal(su.neighbors[v].length, 20); }
    assert.equal(core.sudokuPuzzles[key].length, 81);
  }
});
