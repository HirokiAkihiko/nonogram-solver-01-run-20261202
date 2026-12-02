# nonogram-solver-01-run-20261202

[![make.fun · nonogram-solver-01-run-20261202](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![rank](https://make.fun/badge/nonogram-solver-01-run-20261202/HirokiAkihiko/nonogram-solver-01-run-20261202/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![reward](https://make.fun/badge/nonogram-solver-01-run-20261202/HirokiAkihiko/nonogram-solver-01-run-20261202/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)

A nonogram solver written for make.fun's [Build the best nonogram solver, 2 December 2026](https://make.fun/bounty/nonogram-solver-01-run-20261202) bounty ($150 in USDC). One run answers all 10 puzzles of a set in a single `main.ts` (Node 22, no dependencies, no network, no clock).

## How it solves

- **Exact line solving.** Each row and column is solved by a small automaton over block states: forward-reachable states plus backward-reachable states give the cells every placement of the line agrees on. Lines are re-analysed only when a cell in them changes, until a fixed point.
- **Probing.** Every unknown cell is tried both ways with line solving alone; a value that contradicts is ruled out and the other forced. A pass that settles almost nothing is not repeated. On the practice set this leaves the 40–50-side puzzles with only ~26 unknown cells.
- **Search.** Depth-first search branches on the line with the fewest placements (enumerating them when there are at most 48), otherwise on the cell of that line whose filled probability is closest to a half, likelier value first.
- **Deterministic work budget.** No clock, no randomness: a fixed node budget per puzzle, sized by puzzle area, and the 60–70-side puzzles get a small budget on purpose — they leave ~4,000 cells unknown after line solving, and no depth-first search settles them in budget, so spending the whole wall on them would time the run out and score nothing.

## Practice set results

| Puzzle | Size | Result |
| --- | --- | --- |
| i001–i004 | 17–30 a side | solved |
| i005–i006 | 40–50 a side | solved |
| i007–i010 | 60–70 a side | unsolved (partial grid written) |

Practice score **600,000** (6 of 10 puzzles, 1,000 points each) in **~15 s** for the whole set on the dev machine — above the house baseline line-guess 1.0.0, which scores 200,000 on the same set. Two runs on the practice set write byte-identical outputs.

## Run it

```sh
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

It reads `/input/<id>/puzzle.txt` (or `MAKEFUN_INPUT_DIR`) and writes `/output/<id>/solution.txt` (or `MAKEFUN_OUTPUT_DIR`), one `#`/`.` line per row.
