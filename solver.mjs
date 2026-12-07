// Rubik's cube solver: Kociemba-style two-phase search with exact phase-2 distances.
// Cubie model, coordinate move tables and pruning tables are built at start-up from the
// 18 face turns. The search is budgeted by node count only, never by the clock, so two
// runs on the same input write the same bytes.

const FACES = 'URFDLB';

// The six face turns as cubie permutations (faces U, R, F, D, L, B; corners URF UFL ULB UBR
// DFR DLF DBL DRB, edges UR UF UL UB DR DF DL DB FR FL BL BR).
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

// The 18 moves: m = face * 3 + power, power 0 a quarter turn, 1 a half, 2 a counter-quarter.
const cpA = new Uint8Array(18 * 8), coA = new Uint8Array(18 * 8);
const epA = new Uint8Array(18 * 12), eoA = new Uint8Array(18 * 12);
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

/** The cubie state a facelet string names, or null. */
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

// ---------------------------------------------------------------------------
// Coordinates and tables

const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const N_TW = 2187, N_FL = 2048, N_SL = 495, N_CP = 40320, N_EP = 40320, N_SP = 24;
const M2 = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16]; // U U2 U' D D2 D' R2 L2 F2 B2

const sliceMaskIdx = new Int16Array(4096).fill(-1);
const sliceIdxMask = new Uint16Array(N_SL);
{
  let k = 0;
  for (let a = 0; a < 12; a++) for (let b = a + 1; b < 12; b++) for (let c = b + 1; c < 12; c++) for (let d = c + 1; d < 12; d++) {
    const mask = (1 << a) | (1 << b) | (1 << c) | (1 << d);
    // reversed so that the solved arrangement (the slice edges in positions 8..11) is index 0
    const idx = N_SL - 1 - k;
    sliceMaskIdx[mask] = idx; sliceIdxMask[idx] = mask; k++;
  }
}

function permToIdx(p, n, off) {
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

const T = {
  tw: new Uint16Array(N_TW * 18), fl: new Uint16Array(N_FL * 18), sl: new Uint16Array(N_SL * 18),
  cp: new Uint16Array(N_CP * 10), ep: new Uint16Array(N_EP * 10), sp: new Uint16Array(N_SP * 10),
  twistOf: new Uint8Array(N_TW * 8), flipOf: new Uint8Array(N_FL * 12), sliceOf: new Uint8Array(N_SL * 12),
  pTwSl: null, pFlSl: null, pCpSp: null, pEpSp: null,
};

function buildMoveTables() {
  const co = new Uint8Array(8), eo = new Uint8Array(12);
  for (let tw = 0; tw < N_TW; tw++) {
    let v = tw;
    let s3 = 0;
    for (let i = 0; i < 7; i++) { const d = v % 3; co[i] = d; T.twistOf[tw * 8 + i] = d; s3 += d; v = (v / 3) | 0; }
    co[7] = (3 - (s3 % 3)) % 3;
    for (let m = 0; m < 18; m++) {
      const nco = new Uint8Array(8);
      for (let to = 0; to < 8; to++) nco[to] = (co[cpA[m * 8 + to]] + coA[m * 8 + to]) % 3;
      T.tw[tw * 18 + m] = nco[0] + 3 * (nco[1] + 3 * (nco[2] + 3 * (nco[3] + 3 * (nco[4] + 3 * (nco[5] + 3 * nco[6])))));
    }
  }
  for (let fl = 0; fl < N_FL; fl++) {
    let v = fl;
    let s2 = 0;
    for (let i = 0; i < 11; i++) { const d = v & 1; eo[i] = d; T.flipOf[fl * 12 + i] = d; s2 ^= d; v >>= 1; }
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
    for (let i = 0; i < 12; i++) T.sliceOf[sl * 12 + i] = (mask >> i) & 1;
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

const MAXP1 = 14;
const CPL = [], COL = [], EPL = [], EOL = [];
for (let i = 0; i <= MAXP1 + 1; i++) { CPL.push(new Uint8Array(8)); COL.push(new Uint8Array(8)); EPL.push(new Uint8Array(12)); EOL.push(new Uint8Array(12)); }

const p2moves = new Uint8Array(32);
let p2len = 0;
let nodes = 0, nodeLimit = 0;
let p2base = 0, p2cap = 25000;
export function setP2cap(v) { p2cap = v; }
const P2STOP = {};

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
let ORDER = null;
export function setMoveOrder(o) { ORDER = o; }
let maxDepth = 12;
const STOP = {};
const e8 = new Uint8Array(8), s4 = new Uint8Array(4);

// the root state, kept aside so every pass of the iterative deepening starts from it
const rootCp = new Uint8Array(8), rootCo = new Uint8Array(8), rootEp = new Uint8Array(12), rootEo = new Uint8Array(12);

export const LOG = [];
function record(level) {
  LOG.push([level, p2len, level + p2len]);
  best = level + p2len;
  for (let i = 0; i < level; i++) bestMoves[i] = curMoves[i];
  for (let i = 0; i < p2len; i++) bestMoves[level + i] = p2moves[i];
}

function dfs(level, tw, fl, sl, lastFace) {
  if (++nodes > nodeLimit) throw STOP;
  const cp = CPL[level], co = COL[level], ep = EPL[level], eo = EOL[level];
  const inG1 = tw === 0 && fl === 0 && sl === 0;
  if (inG1) {
    let lim = best === 99 ? 11 : best - 1 - level;
    if (lim > 12) lim = 12;
    if (lim >= 0) {
      for (let i = 0; i < 8; i++) e8[i] = ep[i];
      for (let i = 0; i < 4; i++) s4[i] = ep[8 + i] - 8;
      const b = phase2(permToIdx(cp, 8, 0), permToIdx(e8, 8, 0), permToIdx(s4, 4, 0), lim);
      if (b >= 0) record(level);
    }
  }
  if (level >= maxDepth || level >= best - 1) return;
  if (!inG1) {
    const a = T.pTwSl[tw * 495 + sl], b2 = T.pFlSl[fl * 495 + sl];
    if ((a > b2 ? a : b2) > maxDepth - level) return;
  }
  const ncp = CPL[level + 1], nco = COL[level + 1], nep = EPL[level + 1], neo = EOL[level + 1];
  for (let mi = 0; mi < 18; mi++) {
    const m = ORDER === null ? mi : ORDER[mi];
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

/**
 * Solves one cube: iterative-deepening over the phase-1 length, with the exact phase-2
 * distance at every G1 state reached. Budgeted by DFS node count only, so two runs on the
 * same input give the same answer.
 */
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


// ---------------------------------------------------------------------------
// Shortening pass: replace a window of the solution with a shorter sequence
// between the same two states (a bounded meet-in-the-middle over all 18 moves).

function mul(a, b) {
  const cp = new Uint8Array(8), co = new Uint8Array(8), ep = new Uint8Array(12), eo = new Uint8Array(12);
  for (let to = 0; to < 8; to++) { const f = b.cp[to]; cp[to] = a.cp[f]; co[to] = (a.co[f] + b.co[to]) % 3; }
  for (let to = 0; to < 12; to++) { const f = b.ep[to]; ep[to] = a.ep[f]; eo[to] = (a.eo[f] + b.eo[to]) & 1; }
  return { cp, co, ep, eo };
}

function keyOf(s) {
  let k = '';
  for (let i = 0; i < 8; i++) k += String.fromCharCode(s.cp[i] | (s.co[i] << 4));
  for (let i = 0; i < 12; i++) k += String.fromCharCode(s.ep[i] | (s.eo[i] << 4));
  return k;
}

const MOVE_CUBES = [];
{
  const I = { cp: new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7]), co: new Uint8Array(8), ep: new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]), eo: new Uint8Array(12) };
  for (let m = 0; m < 18; m++) {
    const cp = new Uint8Array(8), co = new Uint8Array(8), ep = new Uint8Array(12), eo = new Uint8Array(12);
    for (let to = 0; to < 8; to++) { cp[to] = cpA[m * 8 + to]; co[to] = coA[m * 8 + to]; }
    for (let to = 0; to < 12; to++) { ep[to] = epA[m * 12 + to]; eo[to] = eoA[m * 12 + to]; }
    MOVE_CUBES.push({ cp, co, ep, eo });
  }
  MOVE_CUBES.I = I;
}

// every sequence of at most `maxLen` moves (with the usual face pruning), shortest first
function sequencesUpTo(maxLen) {
  const out = [];
  const cur = [];
  const walk = (depth, lastFace) => {
    if (cur.length > 0) out.push({ moves: cur.slice(), cube: cur.curCube });
    if (depth === 0) return;
    for (let m = 0; m < 18; m++) {
      const face = (m / 3) | 0;
      if (face === lastFace || face + 3 === lastFace) continue;
      cur.push(m);
      const prev = cur.curCube;
      cur.curCube = mul(prev || MOVE_CUBES.I, MOVE_CUBES[m]);
      walk(depth - 1, face);
      cur.curCube = prev;
      cur.pop();
    }
  };
  walk(maxLen, -1);
  out.sort((a, b) => a.moves.length - b.moves.length);
  return out;
}

/**
 * Shortens a solution: for every window of 3..7 moves, looks for a shorter sequence
 * between the same two states. Purely a post-pass on a solution that already works, and
 * it is bounded by `budget` units of work.
 */
export function shorten(state, moves, rounds = 3) {
  let cur = moves.slice();
  let states = [state];
  for (const m of cur) states.push(mul(states[states.length - 1], MOVE_CUBES[m]));
  const short = sequencesUpTo(3);
  const table = new Map();
  for (const q of short) if (!table.has(keyOf(q.cube))) table.set(keyOf(q.cube), q.moves);
  for (let round = 0; round < rounds; round++) {
    let improved = false;
    for (let i = 0; i < cur.length - 2 && !improved; i++) {
      for (let w = Math.min(7, cur.length - i); w >= 3; w--) {
        const j = i + w;
        const d = mul(invert(states[j]), states[i]); // solve d: its moves replace cur[i..j)
        let found = null;
        for (const q of short) {
          if (q.moves.length > 2) continue;
          const r = invert(mul(d, q.cube));
          const t = table.get(keyOf(r));
          if (t !== undefined && q.moves.length + t.length < (found ? found.length : w)) found = q.moves.concat(t);
        }
        if (found !== null) {
          cur = cur.slice(0, i).concat(found, cur.slice(j));
          states = [state];
          for (const m of cur) states.push(mul(states[states.length - 1], MOVE_CUBES[m]));
          improved = true;
          break;
        }
      }
    }
    if (!improved) break;
  }
  return cur;
}

/** Solves the cube and, within the same budget, its inverse; the shorter answer wins. */
export function solve(state, budget = 6000000, maxDepth1 = 13) {
  const r1 = solveOne(state, Math.floor(budget * 0.55), maxDepth1);
  const r2 = solveOne(invert(state), r1.nodes < budget ? budget - r1.nodes : 0, maxDepth1);
  let moves = r1.moves, len = r1.len < 99 ? r1.len : 99;
  if (r2.len < len) { moves = invertMoves(r2.moves); len = r2.len; }
  if (len >= 99) {
    // safety net: no answer yet, so give the search a fresh small budget and take the
    // first solution it reaches (every cube has one within 18 moves by construction)
    const r3 = solveOne(state, 3000000, 12);
    if (r3.len < 99) { moves = r3.moves; len = r3.len; }
  }
  if (len < 99) { const s2 = shorten(state, moves); if (s2.length < len) { moves = s2; len = s2.length; } }
  return { moves, len, nodes: r1.nodes + r2.nodes };
}

export function solveOne(state, budget = 6000000, maxDepth1 = 13) {
  rootCp.set(state.cp); rootCo.set(state.co); rootEp.set(state.ep); rootEo.set(state.eo);
  CPL[0].set(rootCp); COL[0].set(rootCo); EPL[0].set(rootEp); EOL[0].set(rootEo);
  bestMoves = new Uint8Array(48); curMoves = new Uint8Array(48); curLen = 0;
  best = 99; nodes = 0; nodeLimit = budget; maxDepth = maxDepth1;
  LOG.length = 0;

  let tw = 0; for (let i = 0; i < 7; i++) tw += rootCo[i] * [1, 3, 9, 27, 81, 243, 729][i];
  let fl = 0; for (let i = 10; i >= 0; i--) fl = fl * 2 + rootEo[i];
  let mask = 0; for (let i = 0; i < 12; i++) if (rootEp[i] >= 8) mask |= 1 << i;
  const sl = sliceMaskIdx[mask];
  LOG.push(['root', tw, fl, sl]);

  try {
    const A0 = tw === 0 && fl === 0 && sl === 0 ? 0 : Math.max(T.pTwSl[tw * 495 + sl], T.pFlSl[fl * 495 + sl]);
    for (let A = A0; A <= maxDepth1; A++) {
      maxDepth = A;
      dfs(0, tw, fl, sl, -1);
    }
  } catch (e) { if (e !== STOP) throw e; }
  return { moves: Array.from(bestMoves.slice(0, best === 99 ? 0 : best)), nodes, len: best };
}
