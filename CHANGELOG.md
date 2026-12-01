# Changelog

All notable changes to this project are documented here. The format follows
Keep a Changelog (https://keepachangelog.com/en/1.1.0/) and the project uses
Semantic Versioning (https://semver.org/).

## [1.0.0] - 2026-12-01

### Added
- Six CSP solvers: chronological backtracking, backtracking with the
  MRV/degree variable order, MRV + LCV + forward checking, MRV + LCV +
  MAC (AC-3 maintained inside the search), standalone AC-3 as a domain
  filter, and min-conflicts local search with a seeded greedy start.
- Three problems: the classic 7-region Australia map colouring with 3
  colours, N-Queens (4 to 10, plus the unsolvable 3-queens case used by
  the tests), and 9x9 sudoku with three curated difficulty levels whose
  puzzles are generated deterministically and verified to have exactly
  one solution (scripts/sudoku_gen.py reproduces them).
- A deterministic assignment budget (50,000) for the tree-search
  methods, reported as a first-class `capped` flag so "did not finish"
  is distinguishable from "no solution exists".
- A self-describing event trace (assign / prune / restore / unassign /
  back / arc / hop / cap) that the UI replays step by step; every
  domain change is reconstructible from the trace alone.
- A playable-free bilingual demo (fa/rtl default, en/ltr) with
  light/dark themes: three canvas painters (constraint graph, queens
  board with domain dots, sudoku grid with pencil marks), live stat
  chips, an event log, an all-solvers comparison table and keyboard
  shortcuts (Space, S, N, 1/2/3).
- Python reference implementation mirroring the browser core, 12 pytest
  tests, 12 node:test tests on the shipped code, and a cross-validation
  command (`scripts/tools.py cross`, 42/42 identical at release —
  solved flag, stats, capped flag, full trace and normalized solution).
- Repository check command (media, docs, i18n, license, secrets) and
  CI + GitHub Pages workflows.
