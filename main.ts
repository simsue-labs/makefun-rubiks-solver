// Rubik's cube solver for make.fun's rubiks-cube-solver-01: reads every instance's cube.txt
// from /input/<id>/ and writes a solution to /output/<id>/solution.txt, in the half-turn
// metric the checker replays.
//
// The search is Kociemba's two-phase algorithm (solver.mjs): phase 1 walks corner
// orientation, edge orientation and UD-slice positions to the G1 subgroup, and every state in
// G1 is answered by an exact phase-2 IDA*. It runs six times per cube — from the cube and from
// its inverse, with the phase-1 axis taken as U/D, R/L and F/B in turn — and keeps the
// shortest answer that replays to a solved cube. Every pass is bounded by a count of search
// nodes, never by the clock, so two runs on the same input write the same bytes.
//
// Local run on the practice set:
//   MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildTables, fromFacelets, solveCube, moveName } from './solver.mjs';

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// Nodes the whole run may spend (about ten million a second here); each cube gets the part of
// what is left that its share of the remaining cubes is worth.
const TOTAL_NODES = Number(process.env.MAKEFUN_NODES ?? 150000000);

buildTables();
const ids = readdirSync(I).sort();
let left = TOTAL_NODES;
let todo = ids.length;
for (const id of ids) {
  const text = readFileSync(join(I, id, 'cube.txt'), 'utf8');
  const cube = fromFacelets(text);
  if (cube === null) throw new Error(`${id}/cube.txt names no cube`);
  const share = Math.floor(left / todo);
  const moves = solveCube(cube, share);
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
  left -= share;
  todo--;
}
