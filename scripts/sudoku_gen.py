#!/usr/bin/env python3
"""Generate the curated sudoku puzzles embedded in the CSP Lab.

Deterministic and dependency-free: the solved grid is produced by this
repo's own MAC solver started from the empty board, then cells are removed
in a fixed scan order. A removal is kept only while the puzzle still has a
unique solution, checked by an exhaustive solution counter (early exit at
two solutions).

Difficulty targets
  easy    52 givens carved bottom-up (the static order is guided by the top
          rows); a single AC-3 pass alone collapses every domain — the
          "inference only" demo
  medium  36 givens carved bottom-up; chronological backtracking still
          finishes (with thousands of backtracks), AC-3 prunes but does not
          finish
  hard    30 givens carved top-down (the top rows are empty, so the static
          order is blind); bt and mrv exhaust the assignment budget while
          fc and mac still solve — the "why heuristics AND inference matter"
          demo

Usage: python3 -I scripts/sudoku_gen.py [--json]
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "python"))

from ai_lab_csp.csp import METHODS, check_pair, get_problem, run_scenario  # noqa: E402

PEERS_CACHE: dict[int, list[int]] = {}


def peers(cell: int) -> list[int]:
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


def consistent(grid: list[int], cell: int, val: int) -> bool:
    for k in peers(cell):
        if grid[k] == val:
            return False
    return True


def count_solutions(grid: list[int], cap: int = 2) -> int:
    """Exhaustive MRV count, stopped as soon as `cap` solutions are found."""
    domains = {i: ([grid[i]] if grid[i] else [v for v in range(1, 10)
                                               if consistent(grid, i, v)])
               for i in range(81)}
    found = 0

    def rec() -> bool:
        nonlocal found
        todo = [i for i in range(81) if grid[i] == 0]
        if not todo:
            found += 1
            return found >= cap
        var = min(todo, key=lambda i: (len(domains[i]), i))
        for val in list(domains[var]):
            ok = True
            changed: list[int] = []
            for k in peers(var):
                if grid[k] == 0 and val in domains[k]:
                    domains[k].remove(val)
                    changed.append(k)
                    if not domains[k]:
                        ok = False
            grid[var] = val
            if ok and rec():
                grid[var] = 0
                for k in changed:
                    domains[k].append(val)
                return True
            grid[var] = 0
            for k in changed:
                domains[k].append(val)
        return False

    rec()
    return found


def solve_empty() -> list[int]:
    """Solve the empty board with the shipped MAC solver."""
    from ai_lab_csp import csp
    saved = dict(csp.SUDOKU_PUZZLES)
    try:
        csp.SUDOKU_PUZZLES.clear()
        csp.SUDOKU_PUZZLES["easy"] = "0" * 81
        res = run_scenario({"problem": "sudoku", "puzzle": "easy", "method": "mac",
                            "maxSteps": 10 ** 6})
    finally:
        csp.SUDOKU_PUZZLES.clear()
        csp.SUDOKU_PUZZLES.update(saved)
    assert res["solved"], "MAC failed on the empty board"
    sol = res["solution"]
    return [sol[f"c{i}"] for i in range(81)]


def ac3_solves(givens: str) -> bool:
    """Does a single AC-3 pass already collapse every domain to one value?"""
    from ai_lab_csp import csp
    saved = dict(csp.SUDOKU_PUZZLES)
    try:
        csp.SUDOKU_PUZZLES.clear()
        csp.SUDOKU_PUZZLES["easy"] = givens
        res = run_scenario({"problem": "sudoku", "puzzle": "easy", "method": "ac3",
                            "maxSteps": 10 ** 6})
    finally:
        csp.SUDOKU_PUZZLES.clear()
        csp.SUDOKU_PUZZLES.update(saved)
    return bool(res["solved"])


def carve(full: list[int], target: int, require_ac3: bool, bottom_up: bool = True) -> str:
    """Remove cells in a fixed scan order until `target` givens remain."""
    cells = list(full)
    removed = 0
    order = range(80, -1, -1) if bottom_up else range(81)
    for i in order:
        if 81 - removed <= target:
            break
        old = cells[i]
        cells[i] = 0
        trial = "".join(str(v) for v in cells)
        ok = count_solutions(list(cells)) == 1
        if require_ac3:
            ok = ok and ac3_solves(trial)
        if ok:
            removed += 1
        else:
            cells[i] = old
    return "".join(str(v) for v in cells)


def stats_for(givens: str) -> dict:
    from ai_lab_csp import csp
    saved = dict(csp.SUDOKU_PUZZLES)
    out = {}
    try:
        csp.SUDOKU_PUZZLES.clear()
        csp.SUDOKU_PUZZLES["easy"] = givens
        for method in ("bt", "mrv", "fc", "mac", "ac3", "minconflicts"):
            r = run_scenario({"problem": "sudoku", "puzzle": "easy", "method": method,
                              "maxSteps": 10 ** 6, "maxIter": 2000, "budget": 50000})
            st = r["stats"]
            out[method] = {"solved": r["solved"], "capped": r["capped"],
                           "assignments": st["assignments"],
                           "backtracks": st["backtracks"], "checks": st["checks"],
                           "prunes": st["prunes"], "iterations": st["iterations"]}
    finally:
        csp.SUDOKU_PUZZLES.clear()
        csp.SUDOKU_PUZZLES.update(saved)
    return out


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--json", action="store_true", help="emit JSON instead of a report")
    ap.add_argument("--verify", action="store_true",
                    help="regenerate and assert the puzzles match the shipped constants")
    args = ap.parse_args()

    full = solve_empty()
    easy = carve(full, 52, require_ac3=True, bottom_up=True)
    medium = carve(full, 36, require_ac3=False, bottom_up=True)
    hard = carve(full, 30, require_ac3=False, bottom_up=False)

    if args.verify:
        expected = {"easy": easy, "medium": medium, "hard": hard}
        from ai_lab_csp import csp
        for key, value in expected.items():
            if csp.SUDOKU_PUZZLES[key] != value:
                raise SystemExit(f"FAIL: shipped {key} puzzle differs from the generated one")
        print("sudoku_gen: PASS — shipped puzzles reproduce exactly")
        return

    if args.json:
        print(json.dumps({"easy": easy, "medium": medium, "hard": hard}, indent=2))
        return
    print("full solution:")
    for r in range(9):
        print("  " + "".join(str(v) for v in full[r * 9:r * 9 + 9]))
    for name, givens in (("easy", easy), ("medium", medium), ("hard", hard)):
        n = sum(1 for ch in givens if ch != "0")
        st = stats_for(givens)
        print(f"\n{name}: {n} givens  ({givens})")
        for method, s in st.items():
            state = "capped" if s["capped"] else ("solved" if s["solved"] else "unsolved")
            extra = f" iterations={s['iterations']}" if method == "minconflicts" else ""
            print(f"  {method:12} {state:9} assignments={s['assignments']:>7} "
                  f"backtracks={s['backtracks']:>7} checks={s['checks']:>9} "
                  f"prunes={s['prunes']:>5}{extra}")


if __name__ == "__main__":
    main()
