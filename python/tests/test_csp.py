"""Tests for the Python reference implementation of the CSP Lab.

Scientific checks (exhaustiveness on unsolvable instances, determinism,
trace replay) plus the frozen measured behaviour of the curated scenarios.
The same scenarios are executed by the JS unit tests and by the
cross-validation script.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "python"))

from ai_lab_csp import csp  # noqa: E402

SCENARIOS = json.loads((ROOT / "tests" / "js" / "scenarios.json").read_text(encoding="utf-8"))

SEARCH_METHODS = ("bt", "mrv", "fc", "mac")
ALL_METHODS = ("bt", "mrv", "fc", "mac", "ac3", "minconflicts")


def scen(name: str) -> dict:
    s = dict(SCENARIOS[name])
    s.pop("$note", None)
    s.pop("$comment", None)
    return s


def ask(name: str, method: str, **override) -> dict:
    q = scen(name)
    q["method"] = method
    q.update(override)
    return csp.run_scenario(q)


def problem_of(name: str) -> dict:
    s = scen(name)
    return csp.get_problem(s.get("problem") or "queens", s.get("size") or 8, s.get("puzzle") or "easy")


def replay(problem: dict, trace: list) -> tuple[dict, dict]:
    """Re-run the search state machine from the trace, exactly like the UI."""
    domains = {v: list(problem["domains"][v]) for v in problem["vars"]}
    assignment: dict = {}
    for ev in trace:
        op = ev["op"]
        if op == "assign":
            assignment[ev["var"]] = ev["val"]
            domains[ev["var"]] = [ev["val"]]
        elif op == "unassign":
            assignment.pop(ev["var"], None)
            domains[ev["var"]] = list(ev["vals"])
        elif op == "restore":
            domains[ev["var"]] = list(ev["vals"])
        elif op == "prune":
            domains[ev["var"]] = [w for w in domains[ev["var"]] if w != ev["val"]]
        elif op == "hop":
            assignment[ev["var"]] = ev["to"]
    return domains, assignment


def test_australia_is_solved_by_every_method() -> None:
    p = problem_of("australia")
    for method in ALL_METHODS:
        r = ask("australia", method)
        if method == "ac3":
            assert not r["solved"], "AC-3 cannot colour the whole map on its own"
            continue
        assert r["solved"], f"{method} failed on australia"
        assert csp.solution_is_valid(p, r["solution"]), f"{method} returned an invalid colouring"


def test_queens8_classic_numbers() -> None:
    bt = ask("queens-8", "bt")
    assert bt["stats"] == {"assignments": 113, "backtracks": 105, "checks": 2438,
                           "prunes": 0, "iterations": 0, "revisions": 0}
    mac = ask("queens-8", "mac")
    assert (mac["stats"]["assignments"], mac["stats"]["backtracks"]) == (14, 1)
    fc = ask("queens-8", "fc")
    assert (fc["stats"]["assignments"], fc["stats"]["backtracks"]) == (39, 21)
    mc = ask("queens-8", "minconflicts")
    assert mc["solved"] and mc["stats"]["iterations"] == 431


def test_mrv_equals_static_order_without_inference() -> None:
    # with no inference the domains never shrink, so MRV degenerates to the
    # static order on queens (all domains start equal) — a key teaching point
    for name in ("queens-4", "queens-6", "queens-8"):
        bt = ask(name, "bt")
        mrv = ask(name, "mrv")
        assert bt["stats"] == mrv["stats"], f"MRV diverged from static order on {name}"
        assert bt["solution"] == mrv["solution"]


def test_sudoku_solutions_agree_across_search_methods() -> None:
    # every curated puzzle has a unique solution (scripts/sudoku_gen.py), so
    # every method that finishes must return exactly the same assignment
    for name in ("sudoku-easy", "sudoku-medium", "sudoku-hard"):
        p = problem_of(name)
        solutions = set()
        for method in SEARCH_METHODS:
            r = ask(name, method)
            if not r["solved"]:
                continue
            assert csp.solution_is_valid(p, r["solution"]), f"{method} invalid on {name}"
            solutions.add(json.dumps(r["solution"], sort_keys=True))
        assert len(solutions) == 1, f"{name}: methods disagreed on the unique solution"


def test_ac3_solves_the_easy_puzzle_alone() -> None:
    easy = ask("sudoku-easy", "ac3")
    assert easy["solved"], "AC-3 should collapse the easy puzzle completely"
    assert easy["stats"]["prunes"] == 232
    for name in ("sudoku-medium", "sudoku-hard"):
        r = ask(name, "ac3")
        assert not r["solved"]
        assert r["stats"]["prunes"] > 0, f"AC-3 should still prune on {name}"


def test_budget_cap_on_hard_sudoku() -> None:
    for method in ("bt", "mrv"):
        r = ask("sudoku-hard", method)
        assert r["capped"], f"{method} should hit the assignment budget on the hard puzzle"
        assert not r["solved"] and r["solution"] is None
        assert r["stats"]["assignments"] == 50000
    for method in ("fc", "mac"):
        r = ask("sudoku-hard", method)
        assert not r["capped"] and r["solved"], f"{method} must still solve the hard puzzle"


def test_three_queens_is_unsolvable() -> None:
    for method in SEARCH_METHODS:
        r = csp.run_scenario({"problem": "queens", "size": 3, "method": method,
                              "seed": 7, "maxSteps": 10000, "maxIter": 2000, "budget": 50000})
        assert not r["solved"], f"{method} claims to solve 3-queens"
        assert not r["capped"], f"{method} gave up early on 3-queens"
        assert r["solution"] is None


def test_minconflicts_is_reproducible_and_plateaus_on_queens6() -> None:
    a = ask("queens-8", "minconflicts")
    b = ask("queens-8", "minconflicts")
    assert a == b, "min-conflicts must be reproducible under a fixed seed"
    assert a["solved"] and a["stats"]["iterations"] == 431
    stuck = ask("queens-6", "minconflicts")
    assert not stuck["solved"], "seed 7 plateaus on queens-6 — the local-minimum demo"
    assert stuck["stats"]["iterations"] == 2000


def test_trace_replay_reproduces_the_solution() -> None:
    for name, method in (("queens-8", "mac"), ("sudoku-easy", "fc")):
        r = ask(name, method)
        assert len(r["trace"]) < scen(name)["maxSteps"], f"trace window truncated on {name}"
        domains, assignment = replay(problem_of(name), r["trace"])
        assert assignment == r["solution"], f"replay diverged from the solution on {name}"
        for v, dom in domains.items():
            assert dom == [r["solution"][v]], f"domain of {v} did not collapse after replay"


def test_trace_window_is_capped_and_events_are_known() -> None:
    r = ask("sudoku-hard", "bt")
    assert len(r["trace"]) == scen("sudoku-hard")["maxSteps"], "capped run should fill the trace window"
    ops = {"assign", "unassign", "prune", "restore", "back", "arc", "hop", "cap"}
    assert all(ev["op"] in ops for ev in r["trace"])


def test_inference_dominates_plain_backtracking_on_queens8() -> None:
    bt = ask("queens-8", "bt")
    for method in ("fc", "mac"):
        r = ask("queens-8", method)
        assert r["stats"]["assignments"] < bt["stats"]["assignments"]
        assert r["stats"]["backtracks"] < bt["stats"]["backtracks"]


def test_default_state_and_problem_structure() -> None:
    s = csp.default_state()
    assert s["problem"] == "queens" and s["method"] == "mac"
    assert (s["size"], s["budget"], s["maxSteps"]) == (8, 50000, 10000)
    assert csp.METHODS == ("bt", "mrv", "fc", "mac", "ac3", "minconflicts")
    assert csp.PROBLEMS == ("australia", "queens", "sudoku")
    assert csp.SUDOKU_KEYS == ("easy", "medium", "hard")

    aus = csp.get_problem("australia")
    for v in aus["vars"]:
        for nb in aus["neighbors"][v]:
            assert v in aus["neighbors"][nb], "australia adjacency must be symmetric"

    q8 = csp.get_problem("queens", 8)
    assert len(q8["vars"]) == 8 and all(len(q8["neighbors"][v]) == 7 for v in q8["vars"])

    for key in csp.SUDOKU_KEYS:
        su = csp.get_problem("sudoku", 8, key)
        assert len(su["vars"]) == 81
        assert all(len(su["neighbors"][v]) == 20 for v in su["vars"])
        assert len(csp.SUDOKU_PUZZLES[key]) == 81
