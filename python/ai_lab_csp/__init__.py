"""AI Learning Labs — CSP Lab (Python reference implementation)."""

from .csp import (METHODS, PROBLEMS, SUDOKU_KEYS, default_state, get_problem,
                  run_scenario, solution_is_valid)

__all__ = ["METHODS", "PROBLEMS", "SUDOKU_KEYS", "default_state", "get_problem",
           "run_scenario", "solution_is_valid"]
__version__ = "1.0.0"
