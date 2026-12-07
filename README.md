# Rubik's cube solver — make.fun `rubiks-cube-solver-01`

An entry for make.fun's *Build the best Rubik's Cube solver* bounty
(`rubiks-cube-solver-01-run-20261206`).

`main.ts` reads every instance's `cube.txt` from `/input/<id>/` and writes a solution to
`/output/<id>/solution.txt`, in the half-turn metric the checker uses.

## The solver (`solver.mjs`)

Kociemba's two-phase algorithm, driven to the best answer it can find rather than to its
first one:

* **Cubie model and coordinates** — corner orientation (2187), edge orientation (2048),
  UD-slice positions (495), corner permutation (40320), UD-edge permutation (40320) and
  slice-edge permutation (24), with their move tables.
* **Pruning tables**, built at start-up by breadth-first search from the solved state:
  (corner orientation × slice positions) and (edge orientation × slice positions) for
  phase 1, and (corner permutation × slice permutation) and (edge permutation × slice
  permutation) for phase 2. About 4 MB in total, and a few hundred milliseconds to build.
* **Phase 1** is enumerated to depth 12, pruned by the two phase-1 tables and by the length
  still available; every state that lands in the G1 subgroup ⟨U, D, R2, L2, F2, B2⟩ is an
  endpoint.
* **Phase 2** at an endpoint is an IDA* over the ten G1 moves, seeded by the two phase-2
  tables, which returns the *exact shortest* G1 solution — not just the first one — so each
  endpoint is scored by its true total length and the best endpoint wins.
* The whole search is repeated on the **inverse cube** (a solution of the inverse, read
  backwards, solves the cube, and explores a different family of answers), and the shorter
  of the two is kept.

Every pass is bounded by a **count of search nodes**, never by the clock, so two executions
on the same set write the same bytes; the run's total node budget is split between the
instances still to be answered.

## Licence

MIT, see `LICENSE`.
