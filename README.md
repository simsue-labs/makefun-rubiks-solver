# Rubik's cube solver — make.fun `rubiks-cube-solver-01`

An entry for make.fun's *Build the best Rubik's Cube solver* bounty
(`rubiks-cube-solver-01-run-20261206`).

`main.ts` reads every instance's `cube.txt` from `/input/<id>/` and writes a solution to
`/output/<id>/solution.txt`, in the half-turn metric the checker uses.

## The solver (`solver.mjs`)

Kociemba's two-phase algorithm, driven to the best answer it can find rather than to its
first one, from six viewpoints per cube:

* **Cubie model and coordinates** — corner orientation (2187), edge orientation (2048),
  UD-slice positions (495), corner permutation (40320), UD-edge permutation (40320) and
  slice-edge permutation (24), with their move tables.
* **Pruning tables**, built at start-up by breadth-first search from the solved state:
  (corner orientation × slice positions) and (edge orientation × slice positions) for
  phase 1, and (corner permutation × slice permutation) and (edge permutation × slice
  permutation) for phase 2. About 4 MB in total, and a few hundred milliseconds to build.
* **Phase 1** iterates its depth from the pruning bound up to 13 and visits every state of the
  G1 subgroup, so the answer is the best over all phase-1 solutions of that length rather than
  the first one found. At each G1 state **phase 2** runs an exact IDA* over
  `<U, D, R2, L2, F2, B2>`, bounded by the best total found so far.
* **Six viewpoints.** The phase-1 axis is taken as U/D, R/L and F/B in turn — a rotation of the
  cube is a relabelling of pieces and positions, so the same search solves a different family
  of decompositions and its answer maps back move by move — and each axis is searched from the
  cube and from its inverse. Only answers shorter than the best so far are accepted.
* **Determinism.** Every pass is bounded by a count of search nodes, never by the clock, and
  each candidate is replayed on the cube before it is taken, so both graded executions write
  the same bytes. A plain two-phase pass is the fallback if nothing else answers.

On the practice set (`practice/input`, scored by the kit's own scorer) the six viewpoints give
700,906 of 1,000,000 with all ten cubes answered: 19, 20, 20, 19, 19, 19, 20, 19, 20 and 16
moves, in about 17 s of one core.
