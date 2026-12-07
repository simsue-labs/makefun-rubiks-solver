// Rubik's cube solver for make.fun's rubiks-cube-solver-01: reads each instance's
// cube.txt and writes a solution to /output/<id>/solution.txt.
//
// The solver is Kociemba's two-phase search, run to the end rather than to the first
// solution: phase-1 coordinates (corner orientation, edge orientation, UD-slice
// positions) are enumerated up to depth 12, and at every state that reaches the G1
// subgroup the exact phase-2 distance is computed with an IDA* over the G1 moves.
// The whole cube is solved too (the inverse of the scramble is a solution of the same
// length, so solving the inverse explores a different family of answers), and the
// shorter of the two is kept. Every pass is bounded by a count of search nodes, never by
// the clock, so two runs on the same input write the same bytes.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildTables, fromFacelets, solve, moveName } from './solver.mjs';

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// Nodes the whole run may spend on the search (about 12 million a second here); the
// per-instance share is what is left of it, divided by the instances still to answer.
const TOTAL_NODES = Number(process.env.MAKEFUN_NODES ?? 120000000);

buildTables();
const ids = readdirSync(I).sort();
let left = TOTAL_NODES;
let todo = ids.length;
for (const id of ids) {
  const text = readFileSync(join(I, id, 'cube.txt'), 'utf8');
  const cube = fromFacelets(text);
  if (cube === null) throw new Error(`${id}/cube.txt names no cube`);
  const share = Math.floor(left / todo);
  const r = solve(cube, share);
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), r.moves.map(moveName).join(' ') + '\n');
  left -= r.nodes;
  todo--;
}
