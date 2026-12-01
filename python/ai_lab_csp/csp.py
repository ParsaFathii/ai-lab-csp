"""CSP Lab — Python reference implementation.

A line-by-line mirror of ``src/core.js`` (the browser core): same problem
data, same domain arrays, same arc-queue order, same seeded xorshift32
stream for min-conflicts. The two implementations are cross-validated on
shared scenarios (``tests/js/scenarios.json``) and must agree exactly.

Problems
  australia  the classic 7-region map-colouring CSP (AIMA, fig. 6.1)
  queens     n-queens as a CSP over columns (binary constraints between
             every pair of columns; values are rows)
  sudoku     9 x 9 sudoku as a CSP over cells (binary "not equal" between
             the 20 row/column/box peers of each cell)

Methods
  bt            chronological backtracking, static variable order, no
                inference — the baseline every improvement is measured
                against
  mrv           backtracking with the MRV variable order (ties broken by
                degree, then by index)
  fc            MRV + LCV value ordering + forward checking
  mac           MRV + LCV + maintaining arc consistency (AC-3 after every
                assignment)
  ac3           AC-3 as a standalone domain filter (not a solver)
  minconflicts  local search with the min-conflicts repair heuristic
"""

from __future__ import annotations

import math
from typing import Dict, List, Optional, Tuple

METHODS = ("bt", "mrv", "fc", "mac", "ac3", "minconflicts")
PROBLEMS = ("australia", "queens", "sudoku")
SUDOKU_KEYS = ("easy", "medium", "hard")

AUSTRALIA_VARS = ("WA", "NT", "SA", "Q", "NSW", "V", "T")
AUSTRALIA_DOMAIN = ("red", "green", "blue")
AUSTRALIA_NEIGHBORS: Dict[str, Tuple[str, ...]] = {
    "WA": ("NT", "SA"),
    "NT": ("WA", "SA", "Q"),
    "SA": ("WA", "NT", "Q", "NSW", "V"),
    "Q": ("NT", "SA", "NSW"),
    "NSW": ("Q", "SA", "V"),
    "V": ("SA", "NSW"),
    "T": (),
}

# Curated 9x9 puzzles as 81-character strings, row-major, 0 = empty cell.
# Built deterministically with the generator that shipped with this repo:
# a solved grid is produced by the MAC solver itself and cells are removed
# in a fixed order, keeping each removal only while the puzzle still has a
# unique solution (verified by an exhaustive solution counter).
SUDOKU_PUZZLES: Dict[str, str] = {
    "easy": (
        "123456789"
        "456789123"
        "789123456"
        "265871394"
        "317294860"
        "000600070"
        "570002000"
        "642000000"
        "000000000"
    ),
    "medium": (
        "123456789"
        "456789123"
        "780100050"
        "065801300"
        "300000000"
        "000600070"
        "570002000"
        "642000000"
        "000000000"
    ),
    "hard": (
        "000000000"
        "000000123"
        "000123456"
        "005070000"
        "000000800"
        "000030071"
        "070000008"
        "042010530"
        "038547612"
    ),
}


class Rng:
    """xorshift32 — identical bit stream to the JS Rng."""

    def __init__(self, seed: int) -> None:
        # JS: (seed | 0) === 0 ? 0x9E3779B9 : (seed | 0)
        v = seed if seed < 2 ** 31 else seed - 2 ** 32
        self.x = 0x9E3779B9 if v == 0 else (v & 0xFFFFFFFF)

    def next(self) -> float:
        x = self.x
        x ^= (x << 13) & 0xFFFFFFFF
        x ^= x >> 17
        x ^= (x << 5) & 0xFFFFFFFF
        self.x = x & 0xFFFFFFFF
        return self.x / 4294967296


def _peers(cell: int) -> List[int]:
    """The 20 peers of a sudoku cell (same row, column or 3x3 box), ascending."""
    r, c = divmod(cell, 9)
    br, bc = r - r % 3, c - c % 3
    out = []
    for k in range(81):
        if k == cell:
            continue
        kr, kc = divmod(k, 9)
        if kr == r or kc == c or (kr - kr % 3 == br and kc - kc % 3 == bc):
            out.append(k)
    return out


_SUDOKU_PEERS = [_peers(i) for i in range(81)]


def get_problem(problem: str, size: int = 8, puzzle: str = "easy") -> Dict[str, object]:
    """Build a fresh problem instance (kind, vars, domains, neighbours)."""
    if problem == "australia":
        return {
            "kind": "map",
            "name": "australia",
            "vars": list(AUSTRALIA_VARS),
            "domains": {v: list(AUSTRALIA_DOMAIN) for v in AUSTRALIA_VARS},
            "neighbors": {v: list(AUSTRALIA_NEIGHBORS[v]) for v in AUSTRALIA_VARS},
        }
    if problem == "queens":
        n = max(3, min(12, int(size)))
        names = [f"q{i}" for i in range(n)]
        return {
            "kind": "queens",
            "name": f"queens-{n}",
            "size": n,
            "vars": names,
            "domains": {v: list(range(n)) for v in names},
            "neighbors": {f"q{i}": [f"q{j}" for j in range(n) if j != i] for i in range(n)},
        }
    if problem == "sudoku":
        grid = SUDOKU_PUZZLES.get(puzzle) or SUDOKU_PUZZLES["easy"]
        names = [f"c{i}" for i in range(81)]
        domains: Dict[str, List[int]] = {}
        givens: Dict[str, int] = {}
        for i in range(81):
            ch = int(grid[i])
            if ch > 0:
                domains[names[i]] = [ch]
                givens[names[i]] = ch
            else:
                domains[names[i]] = list(range(1, 10))
        return {
            "kind": "grid",
            "name": f"sudoku-{puzzle}",
            "vars": names,
            "domains": domains,
            "neighbors": {f"c{i}": [f"c{k}" for k in _SUDOKU_PEERS[i]] for i in range(81)},
            "givens": givens,
        }
    raise ValueError(f"unknown problem: {problem}")


def check_pair(p: Dict[str, object], ia: int, a: object, ib: int, b: object) -> bool:
    """Is value ``a`` of variable index ``ia`` consistent with ``b`` of ``ib``?"""
    if p["kind"] == "queens":
        return a != b and abs(a - b) != abs(ia - ib)
    return a != b


# ------------------------------------------------------------------ search
class _Search:
    """Shared mutable state for the search methods."""

    class _CapReached(Exception):
        """Raised internally when the assignment budget is exhausted."""

    def __init__(self, p: Dict[str, object], cap: int, budget: int) -> None:
        self.p = p
        self.vars: List[str] = p["vars"]
        self.domains: Dict[str, List[object]] = {v: list(p["domains"][v]) for v in self.vars}
        self.neighbors: Dict[str, List[str]] = p["neighbors"]
        self.index: Dict[str, int] = {v: i for i, v in enumerate(self.vars)}
        self.assignment: Dict[str, object] = {}
        self.stats = {"assignments": 0, "backtracks": 0, "checks": 0,
                      "prunes": 0, "iterations": 0, "revisions": 0}
        self.trace: List[Dict[str, object]] = []
        self.cap = cap
        self.budget = budget
        self.capped = False

    def emit(self, ev: Dict[str, object]) -> None:
        if len(self.trace) < self.cap:
            self.trace.append(ev)


def _consistent_with_assigned(s: _Search, var: str, val) -> bool:
    for nb in s.neighbors[var]:
        if nb in s.assignment:
            s.stats["checks"] += 1
            if not check_pair(s.p, s.index[var], val, s.index[nb], s.assignment[nb]):
                return False
    return True


def _select_var(s: _Search, use_mrv: bool) -> Optional[str]:
    if not use_mrv:
        for v in s.vars:
            if v not in s.assignment:
                return v
        return None
    best: Optional[str] = None
    best_key: Optional[Tuple[int, int, int]] = None
    for v in s.vars:
        if v in s.assignment:
            continue
        degree = sum(1 for nb in s.neighbors[v] if nb not in s.assignment)
        key = (len(s.domains[v]), -degree, s.index[v])
        if best_key is None or key < best_key:
            best_key, best = key, v
    return best


def _order_values(s: _Search, var: str, use_lcv: bool) -> List[object]:
    dom = s.domains[var]
    if not use_lcv:
        return list(dom)
    scored: List[Tuple[int, int, object]] = []
    for idx, val in enumerate(dom):
        conflicts = 0
        for nb in s.neighbors[var]:
            if nb in s.assignment:
                continue
            for w in s.domains[nb]:
                if not check_pair(s.p, s.index[var], val, s.index[nb], w):
                    conflicts += 1
        scored.append((conflicts, idx, val))
    scored.sort(key=lambda t: (t[0], t[1]))
    return [t[2] for t in scored]


def _revise(s: _Search, xi: str, xj: str, journal: List[List[object]]) -> bool:
    """Remove the values of ``xi`` that have no support in ``xj``'s domain."""
    dom = s.domains[xi]
    keep: List[object] = []
    removed: List[object] = []
    for v in dom:
        supported = False
        for w in s.domains[xj]:
            s.stats["checks"] += 1
            if check_pair(s.p, s.index[xi], v, s.index[xj], w):
                supported = True
                break
        if supported:
            keep.append(v)
        else:
            removed.append(v)
    s.stats["revisions"] += 1
    if removed:
        journal.append([xi, dom])
        s.domains[xi] = keep
        s.stats["prunes"] += len(removed)
        for v in removed:
            s.emit({"op": "prune", "var": xi, "val": v})
        return True
    return False


def _ac3_run(s: _Search, seeds: List[List[str]], journal: List[List[object]]) -> bool:
    """AC-3 over the arc queue ``seeds``; False as soon as a domain empties.

    Every domain change is recorded in ``journal`` as [var, previous_domain]
    so the caller can undo it when backtracking.
    """
    queue = [list(a) for a in seeds]
    head = 0
    while head < len(queue):
        xi, xj = queue[head]
        head += 1
        s.emit({"op": "arc", "a": xi, "b": xj})
        if _revise(s, xi, xj, journal):
            if not s.domains[xi]:
                return False
            for xk in s.neighbors[xi]:
                if xk != xj:
                    queue.append([xk, xi])
    return True


def _backtrack(s: _Search, method: str) -> Optional[Dict[str, object]]:
    """bt / mrv / fc / mac — complete depth-first search."""
    use_mrv = method in ("mrv", "fc", "mac")
    use_lcv = method in ("fc", "mac")
    infer = method

    def bt() -> Optional[Dict[str, object]]:
        var = _select_var(s, use_mrv)
        if var is None:
            return dict(s.assignment)
        prev_self = s.domains[var]
        for val in _order_values(s, var, use_lcv):
            if not _consistent_with_assigned(s, var, val):
                continue
            s.assignment[var] = val
            s.stats["assignments"] += 1
            s.domains[var] = [val]
            s.emit({"op": "assign", "var": var, "val": val})
            if s.stats["assignments"] >= s.budget:
                s.capped = True
                s.emit({"op": "cap"})
                raise _Search._CapReached()

            journal: List[List[object]] = []
            ok = True
            if infer == "fc":
                for nb in s.neighbors[var]:
                    if nb in s.assignment:
                        continue
                    old = s.domains[nb]
                    keep = [w for w in old if check_pair(s.p, s.index[var], val, s.index[nb], w)]
                    s.stats["checks"] += len(old)
                    if len(keep) != len(old):
                        journal.append([nb, old])
                        s.domains[nb] = keep
                        s.stats["prunes"] += len(old) - len(keep)
                        for w in old:
                            if w not in keep:
                                s.emit({"op": "prune", "var": nb, "val": w})
                    if not keep:
                        ok = False
                        break
            elif infer == "mac":
                seeds = [[nb, var] for nb in s.neighbors[var] if nb not in s.assignment]
                ok = _ac3_run(s, seeds, journal)

            if ok:
                result = bt()
                if result is not None:
                    return result
            for nb, old in reversed(journal):
                s.domains[nb] = old
                s.emit({"op": "restore", "var": nb, "vals": list(old)})
            s.domains[var] = prev_self
            del s.assignment[var]
            s.emit({"op": "unassign", "var": var, "vals": list(prev_self)})
        s.stats["backtracks"] += 1
        s.emit({"op": "back", "var": var})
        return None

    try:
        return bt()
    except _Search._CapReached:
        return None


def _ac3_standalone(s: _Search) -> Dict[str, object]:
    seeds = [[v, nb] for v in s.vars for nb in s.neighbors[v]]
    journal: List[List[object]] = []
    consistent = _ac3_run(s, seeds, journal)
    singleton = all(len(s.domains[v]) == 1 for v in s.vars)
    solution = {v: s.domains[v][0] for v in s.vars} if (consistent and singleton) else None
    return {"solved": bool(consistent and singleton), "solution": solution}


def _min_conflicts(s: _Search, rng: Rng, max_iter: int) -> Dict[str, object]:
    p = s.p

    def conflicts_of(var: str, val) -> int:
        n = 0
        for nb in s.neighbors[var]:
            s.stats["checks"] += 1
            if nb in s.assignment and not check_pair(p, s.index[var], val, s.index[nb], s.assignment[nb]):
                n += 1
        return n

    # greedy deterministic initial assignment (first value wins ties)
    for v in s.vars:
        best_val, best_n = None, None
        for val in s.domains[v]:
            n = conflicts_of(v, val)
            if best_n is None or n < best_n:
                best_val, best_n = val, n
        s.assignment[v] = best_val
        s.stats["assignments"] += 1
        s.emit({"op": "assign", "var": v, "val": best_val})

    for _ in range(max_iter):
        conflicted = [v for v in s.vars if conflicts_of(v, s.assignment[v]) > 0]
        if not conflicted:
            return {"solved": True, "solution": dict(s.assignment)}
        pick = math.floor(rng.next() * len(conflicted))
        var = conflicted[pick]
        s.stats["iterations"] += 1
        best_vals: List[object] = []
        best_n = None
        for val in s.domains[var]:
            n = conflicts_of(var, val)
            if best_n is None or n < best_n:
                best_n, best_vals = n, [val]
            elif n == best_n:
                best_vals.append(val)
        k = math.floor(rng.next() * len(best_vals))
        new_val = best_vals[k]
        old_val = s.assignment[var]
        s.emit({"op": "hop", "var": var, "from": old_val, "to": new_val})
        s.assignment[var] = new_val
    conflicted = [v for v in s.vars if conflicts_of(v, s.assignment[v]) > 0]
    return {"solved": not conflicted, "solution": dict(s.assignment) if not conflicted else None}


def run_scenario(scen: dict) -> dict:
    """Run one scenario; returns solved / solution / stats / trace / capped."""
    problem = scen.get("problem") or "queens"
    size = scen.get("size") or 8
    puzzle = scen.get("puzzle") or "easy"
    method = scen.get("method") or "mac"
    seed = scen.get("seed") or 7
    max_steps = scen.get("maxSteps") or 10000
    max_iter = scen.get("maxIter") or 2000
    budget = scen.get("budget") or 50000

    p = get_problem(problem, size, puzzle)
    s = _Search(p, max_steps, budget)
    if method == "ac3":
        res = _ac3_standalone(s)
    elif method == "minconflicts":
        res = _min_conflicts(s, Rng(seed), max_iter)
    elif method in ("bt", "mrv", "fc", "mac"):
        found = _backtrack(s, method)
        res = {"solved": found is not None, "solution": found}
    else:
        raise ValueError(f"unknown method: {method}")
    return {
        "solved": bool(res["solved"]),
        "solution": res["solution"],
        "stats": dict(s.stats),
        "trace": s.trace,
        "capped": s.capped,
    }


def default_state() -> dict:
    return {
        "problem": "queens", "size": 8, "puzzle": "easy",
        "method": "mac", "seed": 7, "maxSteps": 10000, "maxIter": 2000,
        "budget": 50000,
    }


def solution_is_valid(p: Dict[str, object], solution: Optional[Dict[str, object]]) -> bool:
    """Check every constraint of ``p`` against a complete assignment."""
    if solution is None or len(solution) != len(p["vars"]):
        return False
    vars_: List[str] = p["vars"]
    for v in vars_:
        if v not in solution or solution[v] not in p["domains"][v]:
            return False
    for v in vars_:
        for nb in p["neighbors"][v]:
            if not check_pair(p, vars_.index(v), solution[v], vars_.index(nb), solution[nb]):
                return False
    return True
