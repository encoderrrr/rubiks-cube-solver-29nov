[![make.fun · rubiks-cube-solver-01-run-20261129](https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/encoderrrr/rubiks-cube-solver-29nov/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129/leaderboard)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/encoderrrr/rubiks-cube-solver-29nov/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)

# Rubik's Cube Solver — 29 November 2026

An entry for [make.fun's rubiks-cube-solver-01-run-20261129 bounty](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129):
write one program that solves 10 scrambled 3×3×3 cubes as shortly as it can.

## How it works

`main.ts` (Node 22, standard library only) is an original two-phase solver,
written from scratch in this session — no copied solver code:

- **Cube model**: cubie representation (corner/edge permutation + orientation),
  parsed from the 54-letter Kociemba facelet strings.
- **Two-phase search**: phase 1 reaches the subgroup where all corners and
  edges are oriented and the UD-slice edges sit in the slice; phase 2 solves
  within that subgroup using only U/D quarter turns and R/L/F/B half turns.
  Both phases are iterative-deepening depth-first searches guided by pruning
  tables built at run time by breadth-first search (slice×flip, slice×twist,
  slice×corner-permutation, slice×edge-permutation).
- **Three phase-1 axes**: the search runs with the UD, RL and FB axes in turn
  (the cube is rotated into each frame, solved there, and the moves are
  mapped back), keeping the shortest solution found in any axis.
- **Budgeting**: all work is counted in search nodes, never wall-clock time,
  under one global node budget shared by the whole set, so two executions
  write byte-identical outputs. Phase 1 is first capped at depth 11 (cheap,
  finds a good solution fast), then at depth 12 to improve it.

## Practice-set result

Graded locally with the kit (`grade-local`, process driver): **706,888**
against the house baseline's 564,967 (practice score, 10 cubes, lengths
16/19/16/20/17/20/20/19/20/20). Both executions run in ~16 s of the 60 s
budget and reproduce byte for byte.

## Run it

```sh
mkdir -p out && MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

`out/<id>/solution.txt` holds the moves for each cube.
