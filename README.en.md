# CSP Lab — Constraint Satisfaction, Interactively

![CI](https://github.com/ParsaFathii/ai-lab-csp/actions/workflows/ci.yml/badge.svg)
![Live Demo](https://img.shields.io/badge/Live_Demo-online-7c3aed)
![License](https://img.shields.io/badge/License-MIT-green)

The third lab of the AI Learning Labs collection: a bilingual (Persian/English) interactive laboratory for the constraint-satisfaction chapter of an AI course, built around three classic problems — the Australia map-colouring CSP, N-Queens and Sudoku — with six solvers that all run, compare and replay step by step on one page:

- **Plain backtracking** — the baseline: fixed variable order, no inference
- **Backtracking + MRV** — minimum-remaining-values variable order (degree tie-break)
- **MRV + LCV + forward checking** — value ordering plus one-step lookahead pruning
- **MRV + LCV + MAC** — arc consistency (AC-3) maintained inside the search
- **AC-3** — pure inference, standalone (it is *not* a solver)
- **Min-Conflicts** — local search with least-conflict repair

The online version needs no installation: **https://parsafathii.github.io/ai-lab-csp/**

Earlier labs in this collection: [Search Lab](https://github.com/ParsaFathii/ai-lab-search) and [Game Lab](https://github.com/ParsaFathii/ai-lab-game)

---

## 1. Project Overview

This repository is a "lab", not a snippet dump. The page is built as one self-contained HTML file: no network requests, no CDN, no tracking — the Persian font, the styles, the algorithm core and the UI all live inside that single file. You can put `index.html` on a USB stick and run it offline at full quality.

In the page you pick a problem (Australia with 7 variables and 3 colours, N-Queens with N from 4 to 10, or Sudoku at three levels) and a solver, then press "Solve". The core runs the whole search immediately, produces an event-by-event trace (assignments, prunes, restores, backtracks, AC-3 arcs, local-search hops) and the UI replays that trace in the exact order it happened: in map colouring, every region's domain shows as coloured dots beneath it; on the queens board, each column's candidates are dots that thin out as inference bites; in sudoku, empty cells carry 1–9 pencil marks that shrink with every propagation.

There are two parallel implementations of the core: a pure JavaScript core that runs in the page, and a line-by-line Python reference. The two are cross-validated on 42 combinations (7 scenarios x 6 solvers) and must agree to the last bit — including the trace events themselves. That strictness is what makes the numbers in the tables trustworthy.

## 2. Educational Objective

The goal is to move a student from "has heard of AC-3" to "has watched domains collapse". When the comparison table shows that on the hard sudoku, plain backtracking *and* MRV both surrender after 50,000 assignments while the same instance falls to forward checking in 85 assignments, "inference shrinks the search" stops being a slogan and becomes a number.

Three concrete goals:

1. **Structural intuition**: see variables, domains, binary constraints and the constraint graph on real instances, and watch domains drain during search.
2. **Correctness and power**: understand which methods are complete (backtracking and its upgrades), which carry no guarantee (local search), and which is not even a solver (pure AC-3).
3. **Measurement skills**: learn to cost a run by counting assignments, backtracks, consistency checks and pruned values — and to separate the effect of each improvement.

## 3. University Concepts Covered

- CSPs as a triple ⟨X, D, C⟩ and how they differ from path-finding problems
- Complete vs. partial assignments, consistency, solutions
- The binary constraint graph (variables as nodes, constraints as edges)
- Chronological backtracking and dead ends
- Variable ordering: minimum remaining values (MRV) and the degree heuristic
- Value ordering: least constraining value (LCV)
- Forward checking and early failure detection
- Arc consistency, the revise operation, and AC-3 to a fixed point
- MAC: running AC-3 after every assignment, inside the search
- Local search: min-conflicts, local minima and plateaus
- The O(e·d³) bound for AC-3, and budgeting search with an assignment cap

## 4. Learning Objectives

After working with this lab you should be able to:

1. Model a small CSP (e.g. the Australia map) as a constraint graph and solve it by hand.
2. Explain why on N-Queens, MRV without inference behaves exactly like the static order.
3. Compare forward checking and MAC by "what they delete, and when".
4. Write the revise routine and say precisely where each consistency check is counted.
5. Explain why AC-3 alone is not a solver, yet completely solves this lab's easy sudoku.
6. Describe the min-conflicts plateau on queens-6 (seed 7) in the language of local minima.
7. Pick the "best" solver for an instance from the comparison table and justify it by consistency checks.
8. Interpret the 50,000-assignment budget: stopping means "not finished", not "impossible".

## 5. Prerequisites

The page needs no installation; for the deeper layers it helps to be familiar with:

- **Recursion and stacks**: recursive calls, unwinding a search, post-order traversal.
- **Graphs**: neighbours, degree, edges — the constraint graph is exactly this.
- **Sets and domains**: working with lists of legal values and removing from them.
- **Big-O**: for reading the complexity table.
- **Basic Python or JavaScript**: if you want to read or extend the code.

## 6. Intuitive Explanation

Imagine filling in a form where each box is linked to some of the others: whatever you write in one box deletes options from its neighbours. Map colouring is exactly that — pick the colour of South Australia and you immediately restrict five neighbouring states. Sudoku is the same with 81 boxes and 20 neighbours each.

The naive strategy: fill boxes in order; whenever a box has no legal value, go back to the previous box and try its next value. That is plain backtracking — complete, but blind about the future, and in long dead ends it retracts thousands of times. Two ideas make it humane. First, instead of "next box", pick the box with the fewest remaining options (MRV) — a nearly-forced box is best settled right now. Second, after every choice, immediately delete the now-doomed options from later boxes (forward checking); if any box empties, you know this branch is dead without taking another step. AC-3 pushes that cleanup to its consequences: deleting one option can starve options further away, and the arc queue keeps chasing those effects to a fixed point. And if all this discipline feels heavy, there is a third way: fill everything however you can, then repeatedly grab a conflicted box and give it its least-conflicting value (min-conflicts) — fast, but with zero guarantees; sometimes it circles a local minimum forever.

## 7. Mathematical Foundations

**Definition.** A CSP is a triple ⟨X, D, C⟩: X the variables, D the domain function, C the constraints. All constraints here are binary — for each neighbouring pair (xᵢ, xⱼ) a consistency predicate:

```
consistent(xᵢ = a, xⱼ = b):
    map / sudoku:  a ≠ b
    queens:        a ≠ b  ∧  |a − b| ≠ |i − j|     (i, j are column indices)
```

A solution is a complete assignment satisfying every constraint. Constraint graphs here: Australia has 7 nodes and 9 edges; queens-8 is the complete graph K₈ with 28 edges; sudoku has 81 nodes and 810 edges (20 peers per cell: 8 row + 8 column + 4 box).

**Arc consistency.** A value a of xᵢ is *supported* if some b in D(xⱼ) satisfies consistent(a, b). The arc (xᵢ, xⱼ) is consistent when every value of xᵢ is supported. revise(xᵢ, xⱼ) deletes unsupported values, and AC-3 drains a queue of arcs to a fixed point:

```
while queue ≠ ∅:
    (xᵢ, xⱼ) ← pop(queue)
    if revise(xᵢ, xⱼ):
        if D(xᵢ) = ∅: return inconsistent
        for xₖ ∈ neighbours(xᵢ) \ {xⱼ}: queue ← queue ∪ {(xₖ, xᵢ)}
```

Each arc re-enters the queue at most d times and each revise tests at most d² pairs, so AC-3 finishes in O(e·d³) — for sudoku (e = 1620, d = 9) a few hundred thousand operations in the worst case, far fewer in practice.

**Forward checking.** After assigning x = v, every unassigned neighbour y loses the values inconsistent with v; an emptied domain proves the branch dead. Removals are recorded in a per-depth journal so backtracking can restore them exactly — and that journal is precisely what makes the page's replay possible.

**Min-conflicts.** The cost function is the number of conflicting pairs; each step picks a conflicted variable (seeded, quasi-randomly) and gives it the value with the fewest conflicts. Neither complete nor optimal — just usually fast.

**The assignment budget.** To keep comparisons fair and repeatable, the tree-search methods carry an assignment cap (default 50,000). Hitting it sets the `capped` flag: "did not finish within this budget", never "impossible".

## 8. The Algorithm

| Solver | Core idea | Guarantee |
|---|---|---|
| Plain backtracking | fixed variable order, first consistent value | complete; O(dⁿ) worst case |
| Backtracking + MRV | smallest domain (ties: max degree, then index) | complete; without inference the domains never change |
| MRV + LCV + forward checking | value ordering + immediate neighbour pruning | complete; failures surface much earlier |
| MRV + LCV + MAC | full AC-3 after every assignment | complete; deeper pruning, costlier steps |
| AC-3 | inference only, no search | not a solver; shrinks domains to a fixed point |
| Min-conflicts | greedy full assignment + least-conflict repair | none whatsoever; may sit in a local minimum |

## 9. Step-by-Step Walkthrough

One "Solve" click travels this path:

1. The UI builds a scenario from the settings: problem, size/level, solver, seed 7, a 10,000-event trace window, a 2,000-step local-search cap and the 50,000-assignment budget.
2. The JS core builds the problem (variables, domains, neighbours) and runs the chosen method to completion, recording one trace event per state change: assign, prune, restore, unassign, back, arc and hop.
3. The result (solved flag, solution, stats, trace, cap flag) returns; the chips fill with the final counters.
4. Replay begins: each timer tick applies a batch of events (the batch size adapts to the trace length so every run takes roughly the same time) and the canvas repaints from the reconstructed state.
5. At the end the status chip settles (solved / unsolved / budget cap), and if the trace outgrew the 10,000-event window, the playback says so.

A real example: queens-8 with MAC produces a 586-event trace — 14 assignments, 400 AC-3 arcs, 114 prunes, 51 restores, 6 unassignments and 1 backtrack — meaning each successful assignment re-examined about 29 arcs on average. That inference bill is exactly what replaces 105 backtracks of plain backtracking with a single one.

## 10. Pseudocode

**Plain backtracking:**

```
function BACKTRACK(assignment):
    if assignment is complete: return assignment
    var ← first unassigned variable
    for each value in domain(var):
        if value is consistent with assignment:
            add var = value to assignment
            result ← BACKTRACK(assignment)
            if result ≠ failure: return result
            remove var from assignment
    return failure
```

**MRV selection (with tie-breaks):**

```
argmin over unassigned v of  |D(v)|
tie-break: max degree  (#unassigned neighbours)
then: lowest index
```

**Forward checking:**

```
after assigning var = value:
    for each unassigned neighbour y:
        D(y) ← { b ∈ D(y) : consistent(value, b) }
        if D(y) = ∅: branch is dead → backtrack
on backtrack: restore every saved domain exactly
```

**AC-3 (and MAC):** the arc queue of section 7; in MAC the queue is re-seeded with the arcs (y, var) after each assignment, and every removal re-enqueues the arcs into y.

**Min-conflicts:**

```
assignment ← greedy (fewest conflicts per variable)
repeat up to maxIter:
    if assignment is consistent: return it
    var ← one conflicted variable (seeded random)
    assignment[var] ← argmin over D(var) of conflicts(var, ·)
return failure
```

## 11. Time and Space Complexity

With n variables, domains of size at most d and e binary constraints:

| Solver | Time | Space |
|---|---|---|
| Plain backtracking | O(dⁿ) worst case | O(n·d) domains + O(n) depth |
| + MRV / degree | same worst case; better in practice | O(n²) for degree scans |
| + LCV | same; O(d²·n) per ordering | O(d) |
| + forward checking | same worst case; earlier failures | O(n·d) depth journal |
| + MAC | same; up to O(e·d³) inference per assignment | larger journal |
| Standalone AC-3 | O(e·d³) | O(e) queue |
| Min-conflicts | O(maxIter · n · d · deg) | O(n) |

Real numbers from this project (Python reference, one ordinary core): queens-8 with plain backtracking finishes in a fraction of a millisecond at 113 assignments and 2,438 consistency checks; the hard sudoku with the same method stops after 50,000 assignments and 1,845,403 checks (~0.3 s in Python, without finishing), while MAC solves that same instance in 82 assignments and 35,481 checks. The assignment budget exists precisely to turn "no amount of time is enough without inference" from a wall-clock complaint into a repeatable number.

## 12. Architecture and Project Structure

```
ai-lab-csp/
├── index.html                 ← build output (self-contained; not kept in git)
├── src/
│   ├── core.js                ← pure core: six solvers + three problems (no DOM)
│   ├── ui.js                  ← page, canvas, trace replay, comparison (LabCore + LAB_META only)
│   ├── meta.json              ← every fa/en string in one place
│   └── styles.css             ← two themes (light/dark), RTL/LTR
├── python/
│   ├── ai_lab_csp/csp.py      ← reference implementation; line-by-line mirror of core.js
│   └── tests/test_csp.py      ← 12 pytest tests
├── tests/js/
│   ├── csp.test.mjs           ← 12 node:test tests on the shipped code
│   ├── scenarios.json         ← 7 shared scenarios for tests and cross-validation
│   └── extract_core.mjs       ← pulls the core out of index.html for node
├── scripts/
│   ├── build.py               ← assembles the self-contained index.html (font embedded)
│   ├── tools.py               ← cross / record / check / serve
│   └── sudoku_gen.py          ← deterministic puzzle generation with a uniqueness proof
├── docs/media/                ← real screenshots and the GIF (output of record)
└── .github/workflows/         ← CI and Pages
```

The golden rule: `core.js` and `csp.py` touch no DOM, no network, no clock and no system randomness — randomness only ever comes from a seed (min-conflicts), and the trace is complete and self-describing: every domain change lives inside the events, so replaying it rebuilds the search exactly. `tools.py cross` proves the two languages identical on every run (42/42).

## 13. Screenshots

The main view (Persian, light theme) — queens-8 right after a MAC solve, with the stat chips, the event log and the theory panel:

![Main view](docs/media/screenshot-desktop-fa.png)

The all-solvers comparison table on the same queens-8 — the assignment and backtrack columns show what inference buys:

![Comparison](docs/media/screenshot-desktop-fa-compare.png)

The same page in English (LTR):

![English](docs/media/screenshot-desktop-en.png)

The mobile view (390 px) — responsive:

![Mobile](docs/media/screenshot-mobile-fa.png)

## 14. Recorded GIFs

The GIF below is real output of the page (no editing; recorded from the live page by `tools.py record`): a full **queens-8 solve with MAC** at x2 speed. Watch the candidate dots (each column's remaining domain) thin out as inference propagates, one backtrack fire, and the eight queens finally settle with zero conflicts — the 586-event trace of section 9, frame by frame.

![Real solve playback](docs/media/demo.gif)

## 15. Live Demo

**https://parsafathii.github.io/ai-lab-csp/**

The page is published by a workflow on every push to `main`. Since the file is self-contained, you can also save it from the browser and run it offline.

## 16. Using the Online Demo

- **Problem**: map colouring (7 variables, 3 colours), N-Queens (slider 4–10) or Sudoku (three levels: 52, 36 and 30 givens).
- **Solver**: one of the six; the matching pseudocode appears under the comparison panel.
- **Playback speed**: x0.5 to x8; the per-tick batch adapts to the trace length automatically.
- **Buttons**: Solve (play/pause) · Step (one batch of events) · Reset.
- **Chips**: status, assignments, backtracks, consistency checks, pruned values, local-search steps and "events played / total".
- **Comparison**: "Compare all solvers" builds the six-row table with the current settings; the fewest checks among solved rows turns green.
- **Keyboard shortcuts**: Space solve/pause · S step · N reset · 1/2/3 switch problem.

## 17. Local Installation and Running

Requirements: Python 3.12+, Node.js 22+ (for the tests), and for media generation `playwright` and `ffmpeg`.

```bash
git clone https://github.com/ParsaFathii/ai-lab-csp.git
cd ai-lab-csp

# build the self-contained page
python3 -I scripts/build.py

# tests
python -m pytest python/tests -q          # 12 Python tests
node --test tests/js/csp.test.mjs        # 12 JavaScript tests

# JS-vs-Python cross-validation (42 combinations)
python3 -I scripts/tools.py cross

# regenerate the sudoku puzzles deterministically (optional; reproduces the constants)
python3 -I scripts/sudoku_gen.py

# serve locally
python3 -I scripts/tools.py serve --port 8000
# open http://127.0.0.1:8000/index.html
```

Regenerating the media and running the repository quality gate:

```bash
pip install playwright && python -m playwright install --with-deps chromium
sudo apt-get install -y ffmpeg
python3 -I scripts/tools.py record
python3 -I scripts/tools.py check
```

## 18. Worked Examples

**Example 1 — queens-8, all six solvers on one board.**

| Solver | Result | Assign | Backtrack | Checks | Prunes | Steps |
|---|---|---|---|---|---|---|
| Plain backtracking | solved | 113 | 105 | 2,438 | 0 | — |
| + MRV | solved | 113 | 105 | 2,438 | 0 | — |
| + LCV + forward checking | solved | 39 | 21 | 568 | 149 | — |
| + MAC | solved | 14 | 1 | 1,599 | 114 | — |
| AC-3 | — | 0 | 0 | 602 | 0 | — |
| Min-conflicts | solved | 8 | — | 48,776 | — | 431 |

Two things to notice: MRV is *identical* to plain backtracking (without inference the domains never shrink, so MRV degenerates to the static order), and min-conflicts reaches a solution in 431 hops — cheap here, but see the same table on queens-6.

**Example 2 — queens-6, the local-search trap.** Every complete method solves it (plain backtracking: 31 assignments, 25 backtracks), but min-conflicts with seed 7 burns all 2,000 steps in a local minimum and returns nothing. "Guarantee" means exactly this difference.

**Example 3 — sudoku, all three levels.**

| Solver | Easy (52 givens) | Medium (36 givens) | Hard (30 givens) |
|---|---|---|---|
| Plain backtracking | solved, 93 assignments | solved, 2,688 assignments / 2,607 backtracks | budget cap (50,000) |
| + MRV | solved, 18,376 assignments | budget cap | budget cap |
| + LCV + forward checking | solved, 81 / 0 | solved, 84 / 2 | solved, 85 / 3 |
| + MAC | solved, 81 / 0 | solved, 82 / 0 | solved, 82 / 0 |
| Pure AC-3 | **solves it!** (232 prunes) | no (255 prunes) | no (355 prunes) |
| Min-conflicts | no | no | no |

This table is the whole chapter in one view: (1) pure inference can be enough; (2) MRV alone, with static domains, not only fails to help — starting from the dense centre of the graph it is worse than the static order; (3) add forward checking or MAC, and the "unsolvable within budget" instance falls at about 85 assignments.

## 19. Suggested Experiments

1. Plot the assignment-to-backtrack ratio of all six solvers for queens 4 through 10; where does plain backtracking suffer most?
2. Solve the medium sudoku with MAC and with forward checking and compare trace lengths (8,280 vs. 479 events) — that is "cost per step" against "depth of pruning".
3. Change the min-conflicts seed (in *both* implementations) and see how many seeds solve queens-8 and how many plateau.
4. Drop the scenario budget from 50,000 to 5,000: which combinations turn red?
5. Solve the easy sudoku with AC-3 and hunt the "chained pruning" pattern in the event log: how does deleting one value re-enqueue new arcs?
6. Run `scripts/sudoku_gen.py` and diff its output against the constants in `csp.py`; then hand-edit one given of the hard puzzle and see what the uniqueness check says.

## 20. Student Exercises

1. Model the bordering provinces of your own country (at least 10) as a CSP and add it to `getProblem`, deriving adjacency from real borders.
2. Implement backjumping instead of chronological backtracking and report the backtrack count on the medium sudoku.
3. Compare MRV + forward checking with dom/wdeg ordering; which one reaches a solution faster on the hard sudoku?
4. Implement the counter-based AC-4 and compare per-revise cost with AC-3.
5. Add deterministic random restarts to min-conflicts and show that queens-6 now solves.
6. Add one ternary constraint (an all-different over a sudoku box as a single scope) and explain why rewriting it into binary constraints inflates the graph.
7. Design a test that decides whether a sudoku is solvable by AC-3 alone (hint: after AC-3, every domain is a singleton) and run it on generated puzzles.
8. Isolate LCV: build a variant with MRV and forward checking but no LCV, and report the backtrack difference over ten scenarios.

## 21. Conceptual Questions

1. Why is MRV's output on N-Queens *exactly* the static order? Think about who never changes the domains.
2. What does forward checking learn "early" that plain backtracking learns "late", and what does it pay?
3. If forward checking prunes nothing after an assignment, does that guarantee the branch leads to a solution?
4. Why is AC-3 not a solver? Give a small example where AC-3 reaches a fixed point but the problem has several solutions.
5. What is the difference between MAC and "forward checking plus a one-shot root AC-3"?
6. Min-conflicts plateaus on queens-6 but solves queens-8 — does that mean queens-8 is "harder"? What decides where local search gets stuck?
7. Why is the 50,000-assignment budget needed at all? What would break without it?
8. Why does every sudoku cell have exactly 20 peers? Derive it from the row/column/box geometry.

## 22. Answers and Solution Hints

**Q1.** MRV minimises |D| over unassigned variables; on queens every domain starts at N values and — with no forward checking and no MAC — never shrinks. The tie-break goes to degree and index, which on the complete queens graph is again static: the identical order plain backtracking uses.

**Q2.** Plain backtracking notices failure only when it reaches a variable with no consistent value — after several more assignments. Forward checking reads the death of the future branch from an emptied neighbour domain at the moment of assignment. The price: instead of n−1 checks per step it tests every value of every unassigned neighbour (and keeps a restore journal).

**Q3.** No. An un-emptied domain only means "no dead end *yet*"; the solution can still fail several steps later. Only completeness of the search guarantees the answer.

**Q4.** AC-3 deletes only unsupported values; when every value of every variable has support (like the Australia map with 3 colours and no pre-assignments), nothing is deleted and the problem stays open — it has several solutions, but AC-3 never *chooses*; choosing is the search's job.

**Q5.** MAC re-propagates to a fixed point across the whole graph after every assignment; the "root-only" variant infers once at the start and then goes blind. On the medium sudoku: root AC-3 prunes 255 values yet 2,688 assignments are still needed, while MAC finishes in 82.

**Q6.** No; hardness for local search is the shape of the conflict landscape (local minima, plateaus), not the size. Queens-6 with seed 7 falls into a minimum that no single-variable move improves; queens-8 with the same seed happens to take a luckier path. That is why "guarantee" is reserved for complete methods.

**Q7.** Because some combinations (plain backtracking on the hard sudoku) provably need millions of assignments; without a cap, the comparison table and the CI would wait indefinitely. With the cap, "the method is not enough" becomes a repeatable number (50,000).

**Q8.** Each cell has 8 peers in its row, 8 in its column, and 4 more in its 3x3 box (9 cells minus itself, minus the 4 already counted as row/column peers: 8−4=4); total 8+8+4=20.

## 23. Common Pitfalls and Key Points

- **"MRV is broken, it's just bt!"** — on queens and Australia, yes, and deliberately: with no inference, domains are static and MRV degenerates to the fixed order. The difference appears with forward checking or MAC.
- **"MRV is *worse* than bt on sudoku!"** — also true: equal domains break by degree, so the search starts in the dense centre; without inference that is simply a worse static order, not a bug. The test suite freezes this behaviour on purpose.
- **"AC-3 did nothing on Australia"** — correct: with 3 colours and no pre-assignments every arc is already consistent, so no value is unsupported. AC-3 shines once domains become asymmetric — like a sudoku full of givens.
- **"Min-conflicts failed on queens-6"** — a local minimum; another seed or order may solve it. That is not a bug, it is the lesson.
- **"The budget cap means unsolvable?"** — no; it means "did not finish in this budget". The instance may well have solutions (the hard sudoku falls to fc).
- **"The trace is incomplete"** — the trace window is 10,000 events; long runs (bt on the hard sudoku) show only the first window, and the "events played" chip says so.
- **Changing one of the two implementations**: if you edit the core, edit `csp.py` in the same commit or `cross` turns red — that red is the defence system working, not a failure.
- **Fonts offline**: the font is embedded in the file, so offline Persian looks right; hand-editing `index.html` breaks that — always regenerate with `build.py`.

## 24. References

1. Russell, S. & Norvig, P. — *Artificial Intelligence: A Modern Approach*, 4th ed., Chapter 6 (Constraint Satisfaction Problems).
2. Mackworth, A. K. (1977) — "Consistency in Networks of Relations", *Artificial Intelligence*, 8(1), 99–118.
3. Minton, S., Johnston, M. D., Philips, A. B. & Laird, P. (1992) — "Minimizing Conflicts: A Heuristic Repair Method for Constraint Satisfaction and Scheduling Problems", *Artificial Intelligence*, 58(1–3), 161–205.
4. Kumar, V. (1992) — "Algorithms for Constraint-Satisfaction Problems: A Survey", *AI Magazine*, 13(1), 32–44.
5. Dechter, R. (2003) — *Constraint Processing*, Morgan Kaufmann.
6. Freuder, E. C. & Mackworth, A. K. (2006) — "Constraint Satisfaction: An Emerging Paradigm", in *Foundations of Artificial Intelligence* (Handbook of Constraint Programming), Elsevier.

## 25. Contributing

Before any change these five commands must be green, and after the change the same five:

```bash
python3 -I scripts/build.py
python -m pytest python/tests -q
node --test tests/js/csp.test.mjs
python3 -I scripts/tools.py cross
python3 -I scripts/tools.py check
```

Every new behaviour needs a test; every UI string must be added to `src/meta.json` in **both** languages (the repo check fails otherwise); every core change must land in JS and Python together so the cross-validation stays impartial. Sudoku puzzles are only ever regenerated with `scripts/sudoku_gen.py`, never hand-edited. See `CONTRIBUTING.md` for details.

## 26. License and Copyright

This project is released under the MIT License.

```
Copyright (c) 2026 Parsa Fathi
```

The Vazirmatn font embedded in the page is licensed under the SIL Open Font License 1.1 (see `assets/fonts/OFL.txt` and `THIRD_PARTY_NOTICES.md`). Educational use, modification and redistribution with attribution are welcome.
