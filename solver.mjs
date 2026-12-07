// Rubik's cube solver for make.fun's rubiks-cube-solver-01.
//
// Kociemba two-phase search. Phase 1 walks (corner orientation, edge orientation, UD-slice)
// to the G1 subgroup with pruning tables twist*slice and flip*slice; every state in G1 is
// answered by an exact phase-2 IDA* over <U,D,R2,L2,F2,B2> with pruning tables
// cornerperm*sliceperm and udedgeperm*sliceperm. Two searches run per cube, one from the
// cube and one from its inverse, and the shorter answer wins. Every pass is bounded by a
// count of search nodes, never by the clock, so two runs on the same input write the same
// bytes.

const FACES = 'URFDLB';

const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

export const cpA = new Uint8Array(18 * 8), coA = new Uint8Array(18 * 8);
export const epA = new Uint8Array(18 * 12), eoA = new Uint8Array(18 * 12);
{
  for (let face = 0; face < 6; face++) {
    let cp = [0, 1, 2, 3, 4, 5, 6, 7], co = [0, 0, 0, 0, 0, 0, 0, 0];
    let ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    const b = BASIC[face];
    for (let power = 0; power < 3; power++) {
      const ncp = [], nco = [], nep = [], neo = [];
      for (let to = 0; to < 8; to++) { const f = b.cp[to]; ncp[to] = cp[f]; nco[to] = (co[f] + b.co[to]) % 3; }
      for (let to = 0; to < 12; to++) { const f = b.ep[to]; nep[to] = ep[f]; neo[to] = (eo[f] + b.eo[to]) % 2; }
      cp = ncp; co = nco; ep = nep; eo = neo;
      const m = face * 3 + power;
      for (let i = 0; i < 8; i++) { cpA[m * 8 + i] = cp[i]; coA[m * 8 + i] = co[i]; }
      for (let i = 0; i < 12; i++) { epA[m * 12 + i] = ep[i]; eoA[m * 12 + i] = eo[i]; }
    }
  }
}

const CORNER_FACELET = [[8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11], [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51]];
const EDGE_FACELET = [[5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25], [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14]];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

export function fromFacelets(s) {
  s = s.trim();
  if (!/^[URFDLB]{54}$/.test(s)) return null;
  const cp = new Uint8Array(8), co = new Uint8Array(8), ep = new Uint8Array(12), eo = new Uint8Array(12);
  const seenC = new Uint8Array(8);
  for (let i = 0; i < 8; i++) {
    const f = CORNER_FACELET[i];
    let ori = 0;
    while (ori < 3 && s[f[ori]] !== 'U' && s[f[ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const a = s[f[ori]], b = s[f[(ori + 1) % 3]], c = s[f[(ori + 2) % 3]];
    let j = -1;
    for (let k = 0; k < 8; k++) if (CORNER_COLOR[k] === a + b + c) { j = k; break; }
    if (j < 0 || seenC[j]) return null;
    seenC[j] = 1; cp[i] = j; co[i] = ori;
  }
  const seenE = new Uint8Array(12);
  for (let i = 0; i < 12; i++) {
    const f = EDGE_FACELET[i];
    const a = s[f[0]], b = s[f[1]];
    let j = -1, o = 0;
    for (let k = 0; k < 12; k++) if (EDGE_COLOR[k] === a + b) { j = k; break; }
    if (j < 0) { for (let k = 0; k < 12; k++) if (EDGE_COLOR[k] === b + a) { j = k; break; } o = 1; }
    if (j < 0 || seenE[j]) return null;
    seenE[j] = 1; ep[i] = j; eo[i] = o;
  }
  return { cp, co, ep, eo };
}

export const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const N_TW = 2187, N_FL = 2048, N_SL = 495, N_CP = 40320, N_EP = 40320, N_SP = 24;
const M2 = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];

export const sliceMaskIdx = new Int16Array(4096).fill(-1);
const sliceIdxMask = new Uint16Array(N_SL);
{
  let k = 0;
  for (let a = 0; a < 12; a++) for (let b = a + 1; b < 12; b++) for (let c = b + 1; c < 12; c++) for (let d = c + 1; d < 12; d++) {
    const mask = (1 << a) | (1 << b) | (1 << c) | (1 << d);
    const idx = N_SL - 1 - k;
    sliceMaskIdx[mask] = idx; sliceIdxMask[idx] = mask; k++;
  }
}

export function permToIdx(p, n, off) {
  let idx = 0;
  for (let i = 0; i < n; i++) {
    let c = 0;
    for (let j = i + 1; j < n; j++) if (p[off + j] < p[off + i]) c++;
    idx += c * FACT[n - 1 - i];
  }
  return idx;
}

function idxToPerm(idx, n, dst, off) {
  const used = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    let c = (idx / f) | 0;
    idx -= c * f;
    let v = 0;
    for (let k = 0; k < n; k++) if (!used[k]) { if (c === 0) { v = k; break; } c--; }
    used[v] = 1; dst[off + i] = v;
  }
}

export const T = {
  tw: new Uint16Array(N_TW * 18), fl: new Uint16Array(N_FL * 18), sl: new Uint16Array(N_SL * 18),
  cp: new Uint16Array(N_CP * 10), ep: new Uint16Array(N_EP * 10), sp: new Uint16Array(N_SP * 10),
  pTwSl: null, pFlSl: null, pCpSp: null, pEpSp: null,
};

function buildMoveTables() {
  const co = new Uint8Array(8), eo = new Uint8Array(12);
  for (let tw = 0; tw < N_TW; tw++) {
    let v = tw, s3 = 0;
    for (let i = 0; i < 7; i++) { const d = v % 3; co[i] = d; s3 += d; v = (v / 3) | 0; }
    co[7] = (3 - (s3 % 3)) % 3;
    for (let m = 0; m < 18; m++) {
      const nco = new Uint8Array(8);
      for (let to = 0; to < 8; to++) nco[to] = (co[cpA[m * 8 + to]] + coA[m * 8 + to]) % 3;
      T.tw[tw * 18 + m] = nco[0] + 3 * (nco[1] + 3 * (nco[2] + 3 * (nco[3] + 3 * (nco[4] + 3 * (nco[5] + 3 * nco[6])))));
    }
  }
  for (let fl = 0; fl < N_FL; fl++) {
    let v = fl, s2 = 0;
    for (let i = 0; i < 11; i++) { const d = v & 1; eo[i] = d; s2 ^= d; v >>= 1; }
    eo[11] = s2;
    for (let m = 0; m < 18; m++) {
      const neo = new Uint8Array(12);
      for (let to = 0; to < 12; to++) neo[to] = (eo[epA[m * 12 + to]] + eoA[m * 12 + to]) & 1;
      let x = 0;
      for (let i = 10; i >= 0; i--) x = x * 2 + neo[i];
      T.fl[fl * 18 + m] = x;
    }
  }
  for (let sl = 0; sl < N_SL; sl++) {
    const mask = sliceIdxMask[sl];
    for (let m = 0; m < 18; m++) {
      let nm = 0;
      for (let to = 0; to < 12; to++) if ((mask >> epA[m * 12 + to]) & 1) nm |= 1 << to;
      T.sl[sl * 18 + m] = sliceMaskIdx[nm];
    }
  }
  const pc = new Uint8Array(8), tmp8 = new Uint8Array(8), tmp4 = new Uint8Array(4);
  for (let ci = 0; ci < N_CP; ci++) {
    idxToPerm(ci, 8, pc, 0);
    for (let k = 0; k < 10; k++) {
      const m = M2[k];
      for (let to = 0; to < 8; to++) tmp8[to] = pc[cpA[m * 8 + to]];
      T.cp[ci * 10 + k] = permToIdx(tmp8, 8, 0);
    }
  }
  for (let ei = 0; ei < N_EP; ei++) {
    idxToPerm(ei, 8, pc, 0);
    for (let k = 0; k < 10; k++) {
      const m = M2[k];
      for (let to = 0; to < 8; to++) tmp8[to] = pc[epA[m * 12 + to]];
      T.ep[ei * 10 + k] = permToIdx(tmp8, 8, 0);
    }
  }
  for (let si = 0; si < N_SP; si++) {
    idxToPerm(si, 4, pc, 0);
    for (let k = 0; k < 10; k++) {
      const m = M2[k];
      for (let to = 0; to < 4; to++) tmp4[to] = pc[epA[m * 12 + 8 + to] - 8];
      T.sp[si * 10 + k] = permToIdx(tmp4, 4, 0);
    }
  }
}

function buildPruning(nA, nB, moveA, moveB, nMoves) {
  const size = nA * nB;
  const dist = new Uint8Array(size).fill(255);
  const queue = new Int32Array(size);
  let head = 0, tail = 0;
  dist[0] = 0; queue[tail++] = 0;
  while (head < tail) {
    const idx = queue[head++];
    const a = (idx / nB) | 0, b = idx - a * nB;
    const d = dist[idx] + 1, base = a * nMoves, bb = b * nMoves;
    for (let k = 0; k < nMoves; k++) {
      const ni = moveA[base + k] * nB + moveB[bb + k];
      if (dist[ni] === 255) { dist[ni] = d; queue[tail++] = ni; }
    }
  }
  return dist;
}

let built = false;
export function buildTables() {
  if (built) return T;
  buildMoveTables();
  T.pTwSl = buildPruning(N_TW, N_SL, T.tw, T.sl, 18);
  T.pFlSl = buildPruning(N_FL, N_SL, T.fl, T.sl, 18);
  T.pCpSp = buildPruning(N_CP, N_SP, T.cp, T.sp, 10);
  T.pEpSp = buildPruning(N_EP, N_SP, T.ep, T.sp, 10);
  built = true;
  return T;
}

// ---------------------------------------------------------------------------
// Search

const MAXP1 = 16;
const CPL = [], COL = [], EPL = [], EOL = [];
for (let i = 0; i <= MAXP1 + 1; i++) { CPL.push(new Uint8Array(8)); COL.push(new Uint8Array(8)); EPL.push(new Uint8Array(12)); EOL.push(new Uint8Array(12)); }

const p2moves = new Uint8Array(40);
let p2len = 0;
let nodes = 0, nodeLimit = 0;
let p2base = 0, p2cap = 1 << 30;
const P2STOP = {};
const STOP = {};

export function setP2cap(v) { p2cap = v; }

function phase2(cp0, ep0, sp0, limit) {
  let h = T.pCpSp[cp0 * 24 + sp0];
  const h2 = T.pEpSp[ep0 * 24 + sp0];
  if (h2 > h) h = h2;
  if (h > limit) return -1;
  p2base = nodes;
  try {
    for (let d = h; d <= limit; d++) {
      p2len = 0;
      if (p2dfs(cp0, ep0, sp0, d, -1)) return p2len;
    }
  } catch (e) {
    if (e === P2STOP) return -1;
    throw e;
  }
  return -1;
}

function p2dfs(cp, ep, sp, depth, lastFace) {
  if (depth === 0) return cp === 0 && ep === 0 && sp === 0;
  let h = T.pCpSp[cp * 24 + sp];
  const h2 = T.pEpSp[ep * 24 + sp];
  if (h2 > h) h = h2;
  if (h > depth) return false;
  if (++nodes > nodeLimit) throw STOP;
  if (nodes - p2base > p2cap) throw P2STOP;
  for (let k = 0; k < 10; k++) {
    const m = M2[k], face = (m / 3) | 0;
    if (face === lastFace || face + 3 === lastFace) continue;
    p2moves[p2len++] = m;
    if (p2dfs(T.cp[cp * 10 + k], T.ep[ep * 10 + k], T.sp[sp * 10 + k], depth - 1, face)) return true;
    p2len--;
  }
  return false;
}

let best, bestMoves, curMoves, curLen;
let maxDepth = 12;
const e8 = new Uint8Array(8), s4 = new Uint8Array(4);

const rootCp = new Uint8Array(8), rootCo = new Uint8Array(8), rootEp = new Uint8Array(12), rootEo = new Uint8Array(12);

function record(level) {
  best = level + p2len;
  for (let i = 0; i < level; i++) bestMoves[i] = curMoves[i];
  for (let i = 0; i < p2len; i++) bestMoves[level + i] = p2moves[i];
}

function dfs(level, tw, fl, sl, lastFace) {
  if (++nodes > nodeLimit) throw STOP;
  const cp = CPL[level], co = COL[level], ep = EPL[level], eo = EOL[level];
  const inG1 = tw === 0 && fl === 0 && sl === 0;
  if (inG1) {
    let lim = best === 99 ? 18 : best - 1 - level;
    if (lim > 18) lim = 18;
    if (lim >= 0) {
      for (let i = 0; i < 8; i++) e8[i] = ep[i];
      for (let i = 0; i < 4; i++) s4[i] = ep[8 + i] - 8;
      const b = phase2(permToIdx(cp, 8, 0), permToIdx(e8, 8, 0), permToIdx(s4, 4, 0), lim);
      if (b >= 0) record(level);
    }
    return;
  }
  if (level >= maxDepth || level >= best - 1) return;
  const a = T.pTwSl[tw * 495 + sl], b2 = T.pFlSl[fl * 495 + sl];
  const h1 = a > b2 ? a : b2;
  if (h1 > maxDepth - level) return;
  if (level + h1 >= best) return;
  const ncp = CPL[level + 1], nco = COL[level + 1], nep = EPL[level + 1], neo = EOL[level + 1];
  for (let mi = 0; mi < 18; mi++) {
    const m = mi;
    const face = (m / 3) | 0;
    if (face === lastFace || face + 3 === lastFace) continue;
    const o8 = m * 8, o12 = m * 12;
    for (let to = 0; to < 8; to++) {
      const f = cpA[o8 + to];
      ncp[to] = cp[f];
      const v = co[f] + coA[o8 + to];
      nco[to] = v >= 3 ? v - 3 : v;
    }
    for (let to = 0; to < 12; to++) {
      const f = epA[o12 + to];
      nep[to] = ep[f];
      neo[to] = eo[f] ^ eoA[o12 + to];
    }
    curMoves[curLen++] = m;
    dfs(level + 1, T.tw[tw * 18 + m], T.fl[fl * 18 + m], T.sl[sl * 18 + m], face);
    curLen--;
  }
}

export function invert(state) {
  const cp = new Uint8Array(8), co = new Uint8Array(8), ep = new Uint8Array(12), eo = new Uint8Array(12);
  for (let i = 0; i < 8; i++) { cp[state.cp[i]] = i; co[state.cp[i]] = (3 - state.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { ep[state.ep[i]] = i; eo[state.ep[i]] = state.eo[i]; }
  return { cp, co, ep, eo };
}

function invertMoves(moves) {
  const out = new Array(moves.length);
  for (let i = 0; i < moves.length; i++) {
    const m = moves[moves.length - 1 - i];
    out[i] = m % 3 === 0 ? m + 2 : m % 3 === 2 ? m - 2 : m;
  }
  return out;
}

/** One two-phase search from `state`, improving while nodes last. */
export function solveOne(state, budget = 6000000, maxDepth1 = 13, bound = 99, cap = 1 << 30) {
  rootCp.set(state.cp); rootCo.set(state.co); rootEp.set(state.ep); rootEo.set(state.eo);
  CPL[0].set(rootCp); COL[0].set(rootCo); EPL[0].set(rootEp); EOL[0].set(rootEo);
  bestMoves = new Uint8Array(48); curMoves = new Uint8Array(48); curLen = 0;
  best = bound; nodes = 0; nodeLimit = budget; maxDepth = 1; p2cap = cap;
  const find = bound;

  let tw = 0; for (let i = 0; i < 7; i++) tw += rootCo[i] * [1, 3, 9, 27, 81, 243, 729][i];
  let fl = 0; for (let i = 10; i >= 0; i--) fl = fl * 2 + rootEo[i];
  let mask = 0; for (let i = 0; i < 12; i++) if (rootEp[i] >= 8) mask |= 1 << i;
  const sl = sliceMaskIdx[mask];

  let exhausted = true;
  try {
    const A0 = tw === 0 && fl === 0 && sl === 0 ? 0 : Math.max(T.pTwSl[tw * 495 + sl], T.pFlSl[fl * 495 + sl]);
    for (let A = A0; A <= maxDepth1; A++) {
      maxDepth = A;
      dfs(0, tw, fl, sl, -1);
    }
  } catch (e) {
    if (e !== STOP && e !== P2STOP) throw e;
    exhausted = false;
  }
  const len = best < find ? best : 0;
  return { moves: len ? Array.from(bestMoves.slice(0, len)) : [], len: len || 99, nodes, exhausted };
}


// ---------------------------------------------------------------------------
// Cube rotations: a rotation relabels pieces and positions together, so a solution found in
// the rotated frame (whose phase 1 targets G1 about another axis) maps back move by move.

// Cube rotations as group automorphisms, expressed in the solver's cubie conventions.
//
// A rotation relabels the six faces. It maps every corner and edge position, and the piece it
// holds, to the image under that letter map; the triple is re-read from the facelet that now
// carries the reference letter, and the cyclic offset (corner twist / edge flip) is carried
// over with the shift both re-readings introduce. Conjugation keeps the group structure, so a
// solution found in the rotated frame maps back move by move.

const AXIS_FACES = 'URFDLB';

export const LETTER_MAPS = {
  rl: { U: 'R', R: 'D', F: 'F', D: 'L', L: 'U', B: 'B' },
  fb: { U: 'F', R: 'R', F: 'D', D: 'B', L: 'L', B: 'U' },
};

const isUD = (c) => c === 'U' || c === 'D';

function buildMaps() {
  const out = {};
  for (const [name, m] of Object.entries(LETTER_MAPS)) {
    const n = { letters: m };
    n.corner = new Array(8); n.cornerShift = new Array(8);
    for (let i = 0; i < 8; i++) {
      const mapped = CORNER_COLOR[i].split('').map((c) => m[c]);
      let s = 0;
      while (s < 3 && !isUD(mapped[s])) s++;
      const order = [];
      for (let k = 0; k < 3; k++) order.push(mapped[(k + s) % 3]);
      n.corner[i] = CORNER_COLOR.indexOf(order.join(''));
      n.cornerShift[i] = s;
    }
    n.edge = new Array(12); n.edgeShift = new Array(12);
    for (let i = 0; i < 12; i++) {
      const mapped = EDGE_COLOR[i].split('').map((c) => m[c]);
      // the edge triple is written with its U/D face first, or, for a middle edge, its F/B face
      let s = mapped.findIndex(isUD);
      if (s < 0) s = mapped.findIndex((c) => c === 'F' || c === 'B');
      const order = [];
      for (let k = 0; k < 2; k++) order.push(mapped[(k + s) % 2]);
      n.edge[i] = EDGE_COLOR.indexOf(order.join(''));
      n.edgeShift[i] = s;
    }
    n.inv = Object.fromEntries(Object.entries(m).map(([a, b]) => [b, a]));
    for (let i = 0; i < 8; i++) if (n.corner[i] < 0) throw new Error(`corner ${i} unmapped`);
    for (let i = 0; i < 12; i++) if (n.edge[i] < 0) throw new Error(`edge ${i} unmapped`);
    out[name] = n;
  }
  return out;
}

export const ROT = buildMaps();
export const AXES = ['rl', 'fb'];

/** S' = rho S rho^-1 */
export function conjugate(state, name) {
  const n = ROT[name];
  const cp = new Uint8Array(8), co = new Uint8Array(8), ep = new Uint8Array(12), eo = new Uint8Array(12);
  for (let i = 0; i < 8; i++) {
    const j = n.corner[i], piece = state.cp[i];
    cp[j] = n.corner[piece];
    co[j] = ((state.co[i] + n.cornerShift[piece] - n.cornerShift[i]) % 3 + 3) % 3;
  }
  for (let i = 0; i < 12; i++) {
    const j = n.edge[i], piece = state.ep[i];
    ep[j] = n.edge[piece];
    eo[j] = state.eo[i] ^ (n.edgeShift[piece] ^ n.edgeShift[i]);
  }
  return { cp, co, ep, eo };
}

/** Moves found in the rotated frame -> moves of the original frame. */
export function unrotateMoves(moves, name) {
  const { inv } = ROT[name];
  return moves.map((m) => AXIS_FACES.indexOf(inv[AXIS_FACES[(m / 3) | 0]]) * 3 + (m % 3));
}

// ---------------------------------------------------------------------------
// Driver

/** Applies a move list to a state. */
export function applyMoves(state, moves) {
  const cp = Uint8Array.from(state.cp), co = Uint8Array.from(state.co), ep = Uint8Array.from(state.ep), eo = Uint8Array.from(state.eo);
  for (const m of moves) {
    const ncp = new Uint8Array(8), nco = new Uint8Array(8), nep = new Uint8Array(12), neo = new Uint8Array(12);
    for (let to = 0; to < 8; to++) { const f = cpA[m * 8 + to]; ncp[to] = cp[f]; nco[to] = (co[f] + coA[m * 8 + to]) % 3; }
    for (let to = 0; to < 12; to++) { const f = epA[m * 12 + to]; nep[to] = ep[f]; neo[to] = eo[f] ^ eoA[m * 12 + to]; }
    cp.set(ncp); co.set(nco); ep.set(nep); eo.set(neo);
  }
  for (let i = 0; i < 8; i++) if (cp[i] !== i || co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (ep[i] !== i || eo[i] !== 0) return false;
  return true;
}

function invMoves(ms) {
  const out = new Array(ms.length);
  for (let i = 0; i < ms.length; i++) {
    const m = ms[ms.length - 1 - i];
    out[i] = m % 3 === 0 ? m + 2 : m % 3 === 2 ? m - 2 : m;
  }
  return out;
}

/**
 * The best answer found for one cube within `share` search nodes: two-phase from the cube and
 * from its inverse, with the phase-1 axis taken as U/D, R/L and F/B in turn, each pass only
 * looking for an answer shorter than the best so far. Every candidate is replayed on the cube
 * before it is taken, and a plain two-phase pass is the fallback if nothing else answers.
 */
export function solveCube(state, share) {
  const per = Math.max(300000, Math.floor(share / 7));
  let best = null;
  for (const axis of [null, 'rl', 'fb']) {
    let t;
    try { t = axis === null ? state : conjugate(state, axis); } catch (e) { continue; }
    for (const rev of [false, true]) {
      const r = solveOne(rev ? invert(t) : t, per, 13, best ? best.length : 99);
      if (!r.moves.length) continue;
      let mv = rev ? invMoves(r.moves) : r.moves.slice();
      if (axis !== null) mv = unrotateMoves(mv, axis);
      if ((!best || mv.length < best.length) && applyMoves(state, mv)) best = mv;
    }
  }
  if (best === null) {
    for (const depth of [13, 12]) {
      const r = solveOne(state, Math.max(2000000, Math.floor(share / 2)), depth);
      if (r.moves.length && applyMoves(state, r.moves)) { best = r.moves; break; }
    }
  }
  return best ?? [];
}
