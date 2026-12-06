[![make.fun](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/tribunshitpost/rubiks-cube-solver-20261206/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/tribunshitpost/rubiks-cube-solver-20261206/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)

# Rubik's Cube Solver

A from-scratch Kociemba two-phase solver for the 3x3x3 Rubik's Cube, written in plain JavaScript (Node builtins only). It reads a 54-letter facelet string, searches phase 1 (twist, flip, UD-slice) with IDA* over exact pruning tables, finishes each phase-1 candidate with an optimal phase-2 search, and tries all three axes (UD, RL, FB) to keep the shortest verified solution. Every emitted solution is verified by simulation before it is written. Deterministic: two runs produce byte-identical output.

Practice set (10 cubes): score 614,127, mean 21.1 moves, 11.7 s total — above the house two-phase baseline (577,020). Fresh 20-scramble set: 633,948 vs baseline 573,318.

## Run it

```sh
node main.ts
```

It reads `/input/<id>/cube.txt` for every instance id and writes `/output/<id>/solution.txt` (moves space-separated, half-turn metric). Override the directories with `MAKEFUN_INPUT_DIR` and `MAKEFUN_OUTPUT_DIR`.
