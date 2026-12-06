// Rubik's Cube solver for make.fun's "Build the best Rubik's Cube solver, 6 December 2026"
// bounty (slug rubiks-cube-solver-01-run-20261206).
//
// A self-contained Kociemba two-phase solver, written from scratch in this session:
// cubie model, coordinate move tables and pruning tables derived at startup, IDA*
// phase-1 search enumerating several phase-1 solutions per depth, optimal phase-2
// finish for each candidate, shortest total kept. Every answer is verified by
// simulation before it is written. Fully deterministic: fixed iteration order,
// node-count budgets only, no clock, no randomness.
//
// I/O contract (kit RULES.txt): read /input/<id>/cube.txt (54-letter facelet
// string, Kociemba order U,R,F,D,L,B), write /output/<id>/solution.txt, moves
// separated by spaces, half-turn metric. Env overrides MAKEFUN_INPUT_DIR /
// MAKEFUN_OUTPUT_DIR (as the kit's starter does). Node 22, builtins only.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------------------
// Cube model. Corners URF=0 UFL=1 ULB=2 UBR=3 DFR=4 DLF=5 DBL=6 DRB=7;
// edges UR=0 UF=1 UL=2 UB=3 DR=4 DF=5 DL=6 DB=7 FR=8 FL=9 BL=10 BR=11;
// faces U=0 R=1 F=2 D=3 L=4 B=5. Move m = face*3 + power, power 0 = quarter
// turn, 1 = half turn, 2 = counter-quarter turn. The six basic face turns
// below are the standard Kociemba cubie tables for this numbering: cp[i] is
// the cubie that moves into position i, co[i] the twist it gains there
// (and likewise ep/eo for edges).
// ---------------------------------------------------------------------------
const FACES = 'URFDLB';
const CP = [
  [3, 0, 1, 2, 4, 5, 6, 7], // U
  [4, 1, 2, 0, 7, 5, 6, 3], // R
  [1, 5, 2, 3, 0, 4, 6, 7], // F
  [0, 1, 2, 3, 5, 6, 7, 4], // D
  [0, 2, 6, 3, 4, 1, 5, 7], // L
  [0, 1, 3, 7, 4, 5, 2, 6], // B
];
const CO = [
  [0, 0, 0, 0, 0, 0, 0, 0],
  [2, 0, 0, 1, 1, 0, 0, 2],
  [1, 2, 0, 0, 2, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 2, 0, 0, 2, 1, 0],
  [0, 0, 1, 2, 0, 0, 2, 1],
];
const EP = [
  [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], // U
  [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], // R
  [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], // F
  [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], // D
  [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], // L
  [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], // B
];
const EO = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1],
];

// Facelet layout: facelet index = 9 * face + (row * 3 + col), faces in
// U,R,F,D,L,B order, each face read row by row as seen from outside with U
// up for R,F,L,B, F at the bottom of U and at the top of D. Corner/edge
// facelet positions, in cubie order, list the facelets of that cubie in the
// order its colours are named (e.g. URF = U9, R1, F3).
const _f = (face, n) => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [_f('U', 9), _f('R', 1), _f('F', 3)], // URF
  [_f('U', 7), _f('F', 1), _f('L', 3)], // UFL
  [_f('U', 1), _f('L', 1), _f('B', 3)], // ULB
  [_f('U', 3), _f('B', 1), _f('R', 3)], // UBR
  [_f('D', 3), _f('F', 9), _f('R', 7)], // DFR
  [_f('D', 1), _f('L', 9), _f('F', 7)], // DLF
  [_f('D', 7), _f('B', 9), _f('L', 7)], // DBL
  [_f('D', 9), _f('R', 9), _f('B', 7)], // DRB
];
const EDGE_FACELET = [
  [_f('U', 6), _f('R', 2)], // UR
  [_f('U', 8), _f('F', 2)], // UF
  [_f('U', 4), _f('L', 2)], // UL
  [_f('U', 2), _f('B', 2)], // UB
  [_f('D', 6), _f('R', 8)], // DR
  [_f('D', 2), _f('F', 8)], // DF
  [_f('D', 4), _f('L', 8)], // DL
  [_f('D', 8), _f('B', 8)], // DB
  [_f('F', 6), _f('R', 4)], // FR
  [_f('F', 4), _f('L', 6)], // FL
  [_f('B', 6), _f('L', 4)], // BL
  [_f('B', 4), _f('R', 6)], // BR
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// Apply move m to the four cubie arrays in place (temp arrays are module
// scratch, single-threaded use only).
const _t8a = new Array(8);
const _t8b = new Array(8);
const _t12a = new Array(12);
const _t12b = new Array(12);
function applyMoveArr(cp, co, ep, eo, m) {
  const f = (m / 3) | 0;
  const times = (m % 3) + 1;
  for (let k = 0; k < times; k++) {
    for (let i = 0; i < 8; i++) {
      _t8a[i] = cp[CP[f][i]];
      _t8b[i] = (co[CP[f][i]] + CO[f][i]) % 3;
    }
    for (let i = 0; i < 12; i++) {
      _t12a[i] = ep[EP[f][i]];
      _t12b[i] = (eo[EP[f][i]] + EO[f][i]) % 2;
    }
    for (let i = 0; i < 8; i++) { cp[i] = _t8a[i]; co[i] = _t8b[i]; }
    for (let i = 0; i < 12; i++) { ep[i] = _t12a[i]; eo[i] = _t12b[i]; }
  }
}

function isSolvedArr(cp, co, ep, eo) {
  for (let i = 0; i < 8; i++) if (cp[i] !== i || co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (ep[i] !== i || eo[i] !== 0) return false;
  return true;
}

// Facelet string -> cubie arrays, or null when it names no cube.
function parseFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const cp = new Array(8);
  const co = new Array(8);
  const ep = new Array(12);
  const eo = new Array(12);
  const seenC = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex(
      (cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2,
    );
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    cp[i] = j;
    co[i] = ori;
  }
  const seenE = new Set();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) {
      j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
      o = 1;
    }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    ep[i] = j;
    eo[i] = o;
  }
  return { cp, co, ep, eo };
}

// Cubie arrays -> facelet string (used only to double-check parsing).
function toFacelets(cp, co, ep, eo) {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++)
    for (let n = 0; n < 3; n++)
      out[CORNER_FACELET[i][(n + co[i]) % 3]] = CORNER_COLOR[cp[i]][n];
  for (let i = 0; i < 12; i++)
    for (let n = 0; n < 2; n++)
      out[EDGE_FACELET[i][(n + eo[i]) % 2]] = EDGE_COLOR[ep[i]][n];
  return out.join('');
}

// ---------------------------------------------------------------------------
// Coordinates. Phase 1 (reach the subgroup H): corner twist (3^7 = 2187),
// edge flip (2^11 = 2048), UD-slice edge positions (12 choose 4 = 495).
// Phase 2 (inside H): corner permutation (8! = 40320), permutation of the 8
// non-slice edges (8! = 40320), permutation of the 4 slice edges (4! = 24).
// ---------------------------------------------------------------------------
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const C = [];
for (let n = 0; n <= 12; n++) {
  C[n] = [];
  for (let k = 0; k <= 4; k++)
    C[n][k] = k > n ? 0 : k === 0 || k === n ? 1 : C[n - 1][k - 1] + C[n - 1][k];
}

function twistOf(co) {
  let t = 0;
  for (let i = 6; i >= 0; i--) t = t * 3 + co[i];
  return t;
}
function flipOf(eo) {
  let f = 0;
  for (let i = 10; i >= 0; i--) f = f * 2 + eo[i];
  return f;
}
// Combination index of the 4 slice-edge positions (edges FR,FL,BL,BR = 8..11),
// inverted so the solved state (slice edges at positions 8,9,10,11) is 0.
function sliceOf(ep) {
  const pos = [0, 0, 0, 0];
  let k = 0;
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) pos[k++] = i;
  return 494 - (C[pos[0]][1] + C[pos[1]][2] + C[pos[2]][3] + C[pos[3]][4]);
}
function permIndex(p, n) {
  let idx = 0;
  for (let i = 0; i < n; i++) {
    let c = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) c++;
    idx += c * FACT[n - 1 - i];
  }
  return idx;
}
function cpOf(cp) {
  return permIndex(cp, 8);
}
function ep8Of(ep) {
  return permIndex(ep, 8); // ep[0..7] is a permutation of 0..7 in H
}
function slicePermOf(ep) {
  // ep[8..11] holds slice edges 8..11; rank the values 0..3.
  let idx = 0;
  for (let i = 0; i < 4; i++) {
    let c = 0;
    for (let j = i + 1; j < 4; j++) if (ep[8 + j] < ep[8 + i]) c++;
    idx += c * FACT[3 - i];
  }
  return idx;
}

// Decoders: coordinate -> representative cubie arrays.
function twistToCo(t, co) {
  let s = 0;
  for (let i = 0; i < 7; i++) {
    co[i] = t % 3;
    s += co[i];
    t = (t / 3) | 0;
  }
  co[7] = (3 - (s % 3)) % 3;
}
function flipToEo(f, eo) {
  let s = 0;
  for (let i = 0; i < 11; i++) {
    eo[i] = f & 1;
    s += eo[i];
    f >>= 1;
  }
  eo[11] = s % 2;
}
function sliceToEp(s, ep) {
  s = 494 - s; // undo the inversion in sliceOf: back to the raw rank
  const pos = [0, 0, 0, 0];
  for (let j = 3; j >= 0; j--) {
    let p = 11;
    while (p >= 0 && C[p][j + 1] > s) p--;
    pos[j] = p;
    s -= C[p][j + 1];
  }
  let si = 0;
  let ni = 0;
  for (let i = 0; i < 12; i++) {
    if (si < 4 && pos[si] === i) {
      ep[i] = 8 + si;
      si++;
    } else {
      ep[i] = ni;
      ni++;
    }
  }
}
function permFromIndex(idx, n, out) {
  let mask = (1 << n) - 1;
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const q = (idx / f) | 0;
    idx -= q * f;
    let c = -1;
    let b = 0;
    for (let v = 0; v < n; v++) {
      if (mask & (1 << v)) {
        c++;
        if (c === q) {
          b = v;
          break;
        }
      }
    }
    out[i] = b;
    mask &= ~(1 << b);
  }
}

// ---------------------------------------------------------------------------
// Tables. Move tables are built by applying each move to every coordinate
// representative; pruning tables are exact distances from solved, by BFS.
// Phase-2 moves (the subgroup H generators): U,U2,U',D,D2,D',R2,L2,F2,B2.
// ---------------------------------------------------------------------------
// Phase-2 move list, as move numbers.
const P2MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];

let TW_M; // [2187 * 18] twist after move
let FL_M; // [2048 * 18]
let SL_M; // [495 * 18]
let CP_M2; // [40320 * 10] corner perm after phase-2 move
let EP_M2; // [40320 * 10] non-slice edge perm after phase-2 move
let SP_M2; // [24 * 10] slice perm after phase-2 move
let TW_P; // [2187] exact phase-1 distance (twist only)
let FL_P; // [2048]
let SL_P; // [495]
let TF_P; // [2187 * 2048] exact phase-1 distance (twist AND flip together).
// The single coordinates are weak on their own (max 6-8 while a random cube
// needs 10-12 moves to reach H), so the phase-1 tree explodes; the combined
// table is far tighter (max ~10-11) and makes enumeration cheap. Built by BFS
// over the pair, reusing the single-coordinate move tables for transitions.
let CP_P2; // [40320] exact phase-2 distance (corner perm only)
let EP_P2; // [40320]
let SP_P2; // [24]

function buildPruning(moveTable, nStates, nMoves, prun) {
  prun.fill(-1);
  prun[0] = 0;
  const q = new Int32Array(nStates);
  let qh = 0;
  let qt = 0;
  q[qt++] = 0;
  while (qh < qt) {
    const s = q[qh++];
    const d = prun[s] + 1;
    const base = s * nMoves;
    for (let m = 0; m < nMoves; m++) {
      const ns = moveTable[base + m];
      if (prun[ns] === -1) {
        prun[ns] = d;
        q[qt++] = ns;
      }
    }
  }
}

function buildTables() {
  const cp = new Array(8);
  const co = new Array(8);
  const ep = new Array(12);
  const eo = new Array(12);
  const cp2 = new Array(8);
  const co2 = new Array(8);
  const ep2 = new Array(12);
  const eo2 = new Array(12);
  const setIdentity = () => {
    for (let i = 0; i < 8; i++) { cp[i] = i; co[i] = 0; }
    for (let i = 0; i < 12; i++) { ep[i] = i; eo[i] = 0; }
  };

  // Twist move table.
  TW_M = new Uint16Array(2187 * 18);
  for (let t = 0; t < 2187; t++) {
    setIdentity();
    twistToCo(t, co);
    for (let m = 0; m < 18; m++) {
      for (let i = 0; i < 8; i++) { cp2[i] = cp[i]; co2[i] = co[i]; }
      for (let i = 0; i < 12; i++) { ep2[i] = ep[i]; eo2[i] = eo[i]; }
      applyMoveArr(cp2, co2, ep2, eo2, m);
      TW_M[t * 18 + m] = twistOf(co2);
    }
  }
  // Flip move table.
  FL_M = new Uint16Array(2048 * 18);
  for (let f = 0; f < 2048; f++) {
    setIdentity();
    flipToEo(f, eo);
    for (let m = 0; m < 18; m++) {
      for (let i = 0; i < 8; i++) { cp2[i] = cp[i]; co2[i] = co[i]; }
      for (let i = 0; i < 12; i++) { ep2[i] = ep[i]; eo2[i] = eo[i]; }
      applyMoveArr(cp2, co2, ep2, eo2, m);
      FL_M[f * 18 + m] = flipOf(eo2);
    }
  }
  // Slice move table.
  SL_M = new Uint16Array(495 * 18);
  for (let s = 0; s < 495; s++) {
    setIdentity();
    sliceToEp(s, ep);
    for (let m = 0; m < 18; m++) {
      for (let i = 0; i < 8; i++) { cp2[i] = cp[i]; co2[i] = co[i]; }
      for (let i = 0; i < 12; i++) { ep2[i] = ep[i]; eo2[i] = eo[i]; }
      applyMoveArr(cp2, co2, ep2, eo2, m);
      SL_M[s * 18 + m] = sliceOf(ep2);
    }
  }
  // Phase-2 corner-permutation move table.
  CP_M2 = new Uint16Array(40320 * 10);
  for (let c = 0; c < 40320; c++) {
    permFromIndex(c, 8, cp);
    for (let i = 0; i < 8; i++) co[i] = 0;
    for (let i = 0; i < 12; i++) { ep[i] = i; eo[i] = 0; }
    for (let mi = 0; mi < 10; mi++) {
      for (let i = 0; i < 8; i++) { cp2[i] = cp[i]; co2[i] = co[i]; }
      for (let i = 0; i < 12; i++) { ep2[i] = ep[i]; eo2[i] = eo[i]; }
      applyMoveArr(cp2, co2, ep2, eo2, P2MOVES[mi]);
      CP_M2[c * 10 + mi] = cpOf(cp2);
    }
  }
  // Phase-2 non-slice edge-permutation move table.
  EP_M2 = new Uint16Array(40320 * 10);
  for (let e = 0; e < 40320; e++) {
    permFromIndex(e, 8, ep);
    for (let i = 8; i < 12; i++) ep[i] = i;
    for (let i = 0; i < 8; i++) { cp[i] = i; co[i] = 0; }
    for (let i = 0; i < 12; i++) eo[i] = 0;
    for (let mi = 0; mi < 10; mi++) {
      for (let i = 0; i < 8; i++) { cp2[i] = cp[i]; co2[i] = co[i]; }
      for (let i = 0; i < 12; i++) { ep2[i] = ep[i]; eo2[i] = eo[i]; }
      applyMoveArr(cp2, co2, ep2, eo2, P2MOVES[mi]);
      EP_M2[e * 10 + mi] = ep8Of(ep2);
    }
  }
  // Phase-2 slice-permutation move table.
  SP_M2 = new Uint16Array(24 * 10);
  for (let s = 0; s < 24; s++) {
    permFromIndex(s, 4, ep);
    for (let i = 0; i < 4; i++) ep[8 + i] = 8 + ep[i];
    for (let i = 0; i < 8; i++) { cp[i] = i; co[i] = 0; ep[i] = i; }
    for (let i = 0; i < 12; i++) eo[i] = 0;
    for (let mi = 0; mi < 10; mi++) {
      for (let i = 0; i < 8; i++) { cp2[i] = cp[i]; co2[i] = co[i]; }
      for (let i = 0; i < 12; i++) { ep2[i] = ep[i]; eo2[i] = eo[i]; }
      applyMoveArr(cp2, co2, ep2, eo2, P2MOVES[mi]);
      SP_M2[s * 10 + mi] = slicePermOf(ep2);
    }
  }

  // Pruning tables (exact distances).
  TW_P = new Int8Array(2187);
  FL_P = new Int8Array(2048);
  SL_P = new Int8Array(495);
  CP_P2 = new Int8Array(40320);
  EP_P2 = new Int8Array(40320);
  SP_P2 = new Int8Array(24);
  buildPruning(TW_M, 2187, 18, TW_P);
  buildPruning(FL_M, 2048, 18, FL_P);
  buildPruning(SL_M, 495, 18, SL_P);
  buildPruning(CP_M2, 40320, 10, CP_P2);
  buildPruning(EP_M2, 40320, 10, EP_P2);
  buildPruning(SP_M2, 24, 10, SP_P2);

  // Combined twist+flip pruning table: state (twist, flip), index twist*2048+flip.
  TF_P = new Int8Array(2187 * 2048);
  TF_P.fill(-1);
  TF_P[0] = 0;
  const tfq = new Int32Array(2187 * 2048);
  let tfqh = 0;
  let tfqt = 0;
  tfq[tfqt++] = 0;
  while (tfqh < tfqt) {
    const s = tfq[tfqh++];
    const t = s >> 11;
    const f = s & 2047;
    const d = TF_P[s] + 1;
    for (let m = 0; m < 18; m++) {
      const ns = (TW_M[t * 18 + m] << 11) | FL_M[f * 18 + m];
      if (TF_P[ns] === -1) {
        TF_P[ns] = d;
        tfq[tfqt++] = ns;
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Search. Budgets are node counts only, so two runs are byte-identical.
// Move pruning (both phases): never the same face twice running, and of two
// opposite faces only U-then-D, R-then-L, F-then-B (they commute, so one
// order is canonical).
// ---------------------------------------------------------------------------
const P1_PER_ROUND = 8; // phase-1 solutions enumerated per rotation round
const NODE_BUDGET_PER_CUBE = 20000000;
const P2_GAP_MAX = 5; // only run a phase-2 search when its cap sits at most
// this far above the phase-2 lower bound: a wider gap explodes the IDA*
// tree. A random H element sits ~12-13 moves from solved while its lower
// bound reads ~7-10, so the gap is the price of every verification.
const P2_GAP_INCUMBENT = 6; // wider allowance while no incumbent exists yet
const P2_TRIES_PER_DEPTH = 6;
const P2_TRIES_GLOBAL = 20; // extra finishes in the final pass, best lower
// bound on the total first, across all depths
const TRY_NODE_BUDGET = 1500000; // nodes one phase-2 finish may spend; a
// single finish that would cost more is abandoned, so one hard candidate
// cannot eat the cube's whole budget. Node counts only, so deterministic.
let ignoreGap = false; // set only by the last-resort fallback
let nodes = 0;
let aborted = false;
let curBudget = NODE_BUDGET_PER_CUBE; // per-axis node budget; the two extra
// axes run on a smaller one (see AXIS_BUDGET below)

const p1Path = new Int8Array(13);
let p1Found = 0;
let p1Cap = 0;
let p1Stop = false;
let p1Callback = null;
let p1Rot = 0; // rotation of the move order in the phase-1 DFS. The first
// solutions a depth-first search finds share long prefixes, so their
// phase-2 finishes correlate; re-running a depth with a rotated order
// samples a different corner of the tree.

function p1DFS(tw, fl, sl, depth, len, prevFace) {
  if (aborted || p1Stop) return;
  nodes++;
  if (nodes > curBudget) {
    aborted = true;
    return;
  }
  if (Math.max(TF_P[(tw << 11) | fl], SL_P[sl]) > depth) return;
  if (depth === 0) {
    if (tw === 0 && fl === 0 && sl === 0) {
      p1Found++;
      p1Callback(p1Path, len);
      if (p1Found >= p1Cap) p1Stop = true;
    }
    return;
  }
  for (let k = 0; k < 18; k++) {
    const m = (p1Rot + k) % 18;
    const f = (m / 3) | 0;
    if (f === prevFace) continue;
    if (prevFace >= 3 && f === prevFace - 3) continue;
    p1Path[len] = m;
    p1DFS(TW_M[tw * 18 + m], FL_M[fl * 18 + m], SL_M[sl * 18 + m], depth - 1, len + 1, f);
    if (aborted || p1Stop) return;
  }
}

const p2Path = new Int8Array(19);
let p2FoundLen = -1;
let tryNodeLimit = 0;
let tryAborted = false;

function p2DFS(cpI, epI, spI, depth, len, prevFace) {
  if (aborted || tryAborted || p2FoundLen >= 0) return;
  nodes++;
  if (nodes > curBudget) {
    aborted = true;
    return;
  }
  if (nodes > tryNodeLimit) {
    tryAborted = true;
    return;
  }
  if (Math.max(CP_P2[cpI], EP_P2[epI], SP_P2[spI]) > depth) return;
  if (depth === 0) {
    if (cpI === 0 && epI === 0 && spI === 0) p2FoundLen = len;
    return;
  }
  for (let mi = 0; mi < 10; mi++) {
    const m = P2MOVES[mi];
    const f = (m / 3) | 0;
    if (f === prevFace) continue;
    if (prevFace >= 3 && f === prevFace - 3) continue;
    p2Path[len] = m;
    p2DFS(CP_M2[cpI * 10 + mi], EP_M2[epI * 10 + mi], SP_M2[spI * 10 + mi], depth - 1, len + 1, f);
    if (aborted || tryAborted || p2FoundLen >= 0) return;
  }
}

// Optimal phase-2 finish: first depth that yields a solution is minimal.
function phase2Optimal(cpI, epI, spI, maxDepth) {
  const h0 = Math.max(CP_P2[cpI], EP_P2[epI], SP_P2[spI]);
  tryNodeLimit = nodes + TRY_NODE_BUDGET;
  tryAborted = false;
  for (let d = h0; d <= maxDepth; d++) {
    p2FoundLen = -1;
    p2DFS(cpI, epI, spI, d, 0, -1);
    if (aborted || tryAborted) return -1;
    if (p2FoundLen >= 0) return p2FoundLen;
  }
  return -1;
}

// Input cube arrays for the current solve, and the best solution so far.
let inCp;
let inCo;
let inEp;
let inEo;
let best = null;
let bestLen = 99;
let candList = [];
let allCands = []; // every phase-1 candidate of this cube, all depths
const sCp = new Array(8);
const sCo = new Array(8);
const sEp = new Array(12);
const sEo = new Array(12);

function p1CallbackImpl(path, len) {
  for (let i = 0; i < 8; i++) { sCp[i] = inCp[i]; sCo[i] = inCo[i]; }
  for (let i = 0; i < 12; i++) { sEp[i] = inEp[i]; sEo[i] = inEo[i]; }
  for (let i = 0; i < len; i++) applyMoveArr(sCp, sCo, sEp, sEo, path[i]);
  const cpI = cpOf(sCp);
  const epI = ep8Of(sEp);
  const spI = slicePermOf(sEp);
  const h2 = Math.max(CP_P2[cpI], EP_P2[epI], SP_P2[spI]);
  const cand = { path: Array.from(path.subarray(0, len)), len, cpI, epI, spI, h2, tried: false };
  candList.push(cand);
  allCands.push(cand);
}

// Phase-2 finishes for one depth's phase-1 candidates, best lower bound
// first. Only a few are tried: the rest cannot beat the ones already tried.
function processCandidates() {
  candList.sort((a, b) => a.h2 - b.h2);
  let tried = 0;
  for (const c of candList) {
    if (tried >= P2_TRIES_PER_DEPTH) break;
    // While there is no incumbent, any total up to 24 counts (a random
    // phase-1 finish lands near 23-24, so 22 would strand cubes with no
    // answer at all); afterwards only a strictly shorter total counts.
    const target = best === null ? 24 : bestLen;
    if (best !== null && c.len + c.h2 >= bestLen) continue;
    const cap = target - c.len - (best === null ? 0 : 1);
    if (cap < c.h2) continue;
    // A phase-2 search whose cap sits far above its lower bound costs far
    // more nodes than a nearer one; skip it and let a cheaper candidate win.
    const gapMax = best === null ? P2_GAP_INCUMBENT : P2_GAP_MAX;
    if (!ignoreGap && cap - c.h2 > gapMax) continue;
    c.tried = true;
    tried++;
    const d2 = phase2Optimal(c.cpI, c.epI, c.spI, cap);
    if (aborted || d2 < 0) continue;
    // Accept a total up to 24 while there is no incumbent (a total of exactly
    // 24 is a valid answer, just a poor one); afterwards only strictly shorter.
    const total = c.len + d2;
    if (best === null ? total > 24 : total >= bestLen) continue;
    bestLen = total;
    best = new Array(bestLen);
    for (let i = 0; i < c.len; i++) best[i] = c.path[i];
    for (let i = 0; i < d2; i++) best[c.len + i] = p2Path[i];
  }
}

function solveCube(cube) {
  inCp = cube.cp;
  inCo = cube.co;
  inEp = cube.ep;
  inEo = cube.eo;
  const tw = twistOf(inCo);
  const fl = flipOf(inEo);
  const sl = sliceOf(inEp);
  if (
    tw === 0 && fl === 0 && sl === 0 &&
    cpOf(inCp) === 0 && ep8Of(inEp) === 0 && slicePermOf(inEp) === 0
  ) return [];
  nodes = 0;
  aborted = false;
  best = null;
  bestLen = 99; // no incumbent yet; any solution up to 22 moves counts
  allCands = [];
  const h1 = Math.max(TF_P[(tw << 11) | fl], SL_P[sl]);
  p1Callback = p1CallbackImpl;
  for (let d1 = h1; d1 <= 12 && d1 < bestLen; d1++) {
    candList = [];
    // Six rotation rounds per depth (one per starting face), so the
    // candidates come from different corners of the phase-1 tree instead of
    // one lexicographic cluster.
    for (let round = 0; round < 6; round++) {
      p1Rot = (round * 3) % 18;
      p1Found = 0;
      p1Stop = false;
      p1Cap = P1_PER_ROUND;
      p1DFS(tw, fl, sl, d1, 0, -1);
      if (aborted) break;
    }
    if (aborted) break;
    processCandidates();
    if (aborted) break;
  }
  // Global improvement pass: the per-depth finishes try the smallest h2 of
  // their own depth, but the best total may hide at another depth. Rank every
  // candidate by its lower bound on the total (len + h2) and finish the best
  // ones not tried yet.
  if (best !== null && !aborted) {
    allCands.sort((a, b) => a.len + a.h2 - (b.len + b.h2));
    let gtried = 0;
    for (const c of allCands) {
      if (gtried >= P2_TRIES_GLOBAL) break;
      if (c.tried) continue;
      if (c.len + c.h2 >= bestLen) continue;
      const cap = bestLen - c.len - 1;
      if (cap < c.h2) continue;
      if (cap - c.h2 > P2_GAP_MAX) continue;
      c.tried = true;
      gtried++;
      const d2 = phase2Optimal(c.cpI, c.epI, c.spI, cap);
      if (aborted || d2 < 0) continue;
      const total = c.len + d2;
      if (total >= bestLen) continue;
      bestLen = total;
      best = new Array(bestLen);
      for (let i = 0; i < c.len; i++) best[i] = c.path[i];
      for (let i = 0; i < d2; i++) best[c.len + i] = p2Path[i];
    }
  }
  // Fallback (near-unreachable): no solution yet, take the first phase-1
  // solution at each depth with a plain optimal phase-2 finish, ignoring the
  // gap filter so an incumbent is established whatever it costs.
  if (best === null) {
    nodes = 0;
    aborted = false;
    bestLen = 99;
    ignoreGap = true;
    for (let d1 = h1; d1 <= 12; d1++) {
      candList = [];
      p1Found = 0;
      p1Stop = false;
      p1Cap = 1;
      p1DFS(tw, fl, sl, d1, 0, -1);
      if (aborted) break;
      processCandidates();
      if (best !== null || aborted) break;
    }
    ignoreGap = false;
  }
  return best;
}

// Merge adjacent same-face moves (powers add mod 4; 0 cancels). One
// left-to-right pass keeps the no-adjacent-same-face invariant.
function mergeMoves(moves) {
  const out = [];
  for (const m of moves) {
    const f = (m / 3) | 0;
    if (out.length > 0 && ((out[out.length - 1] / 3) | 0) === f) {
      const prev = out.pop();
      const s = (((prev % 3) + 1) + ((m % 3) + 1)) % 4;
      if (s !== 0) out.push(f * 3 + (s - 1));
    } else {
      out.push(m);
    }
  }
  return out;
}

// Solve one cube and verify the answer by simulation before returning it.
// Never returns an unverified non-empty answer.
function solveAndVerify(cube) {
  const raw = solveCube(cube);
  if (raw === null) return [];
  const merged = mergeMoves(raw);
  const cp = cube.cp.slice();
  const co = cube.co.slice();
  const ep = cube.ep.slice();
  const eo = cube.eo.slice();
  for (const m of merged) applyMoveArr(cp, co, ep, eo, m);
  if (isSolvedArr(cp, co, ep, eo)) return merged;
  const cp2 = cube.cp.slice();
  const co2 = cube.co.slice();
  const ep2 = cube.ep.slice();
  const eo2 = cube.eo.slice();
  for (const m of raw) applyMoveArr(cp2, co2, ep2, eo2, m);
  if (isSolvedArr(cp2, co2, ep2, eo2)) return raw;
  return [];
}

// ---------------------------------------------------------------------------
// Whole-cube rotations: solve with the RL or FB axis as the phase-1 axis.
// A phase-1 finish is a draw from the phase-2 distance distribution of its
// axis; the three axes are different draws, so the best of the three is
// typically ~0.5 moves shorter than any single axis. The rotation is built
// from the facelets' 3D coordinates, so it cannot drift from the cube model.
// Rotating permutes the centres, so the colours are then relabelled by the
// same rotation (rho) to put the centres back in standard position; a move
// on face h in the axis frame is a move on face rho^-1(h) in the original
// frame. Every mapped-back solution is verified on the original cube, so a
// mistake here costs time, never a wrong answer.
// ---------------------------------------------------------------------------
function faceletGeom(i) {
  const f = (i / 9) | 0, r = ((i % 9) / 3) | 0, c = i % 3;
  switch (f) {
    case 0: return { p: [c - 1, 1, r - 1], n: [0, 1, 0] }; // U
    case 1: return { p: [1, 1 - r, 1 - c], n: [1, 0, 0] }; // R
    case 2: return { p: [c - 1, 1 - r, 1], n: [0, 0, 1] }; // F
    case 3: return { p: [c - 1, -1, 1 - r], n: [0, -1, 0] }; // D
    case 4: return { p: [-1, 1 - r, c - 1], n: [-1, 0, 0] }; // L
    case 5: return { p: [1 - c, 1 - r, -1], n: [0, 0, -1] }; // B
  }
}
const _geomKey = (p, n) => p.join(',') + '|' + n.join(',');
const _indexByGeom = new Map();
for (let i = 0; i < 54; i++) {
  const g = faceletGeom(i);
  _indexByGeom.set(_geomKey(g.p, g.n), i);
}
function permFor(rot) {
  const perm = new Array(54);
  for (let i = 0; i < 54; i++) {
    const g = faceletGeom(i);
    perm[i] = _indexByGeom.get(_geomKey(rot(g.p), rot(g.n)));
  }
  return perm;
}
function rotateFacelets(s, perm) {
  const t = new Array(54);
  for (let i = 0; i < 54; i++) t[perm[i]] = s[i];
  return t.join('');
}
function faceMapFor(rot) {
  // inv[f] = the original face of the facelets now sitting on face f.
  const normals = [[0, 1, 0], [1, 0, 0], [0, 0, 1], [0, -1, 0], [-1, 0, 0], [0, 0, -1]];
  const inv = new Array(6);
  for (let f = 0; f < 6; f++) {
    const rn = rot(normals[f]);
    const to = normals.findIndex((n) => n[0] === rn[0] && n[1] === rn[1] && n[2] === rn[2]);
    inv[to] = f;
  }
  return inv;
}
const ROT_Z = ([x, y, z]) => [-y, x, z]; // +90 deg about +Z: R->U, U->L
const ROT_X = ([x, y, z]) => [x, -z, y]; // +90 deg about +X: U->F, F->D
const PERM_Z = permFor(ROT_Z);
const PERM_X = permFor(ROT_X);
const INV_Z = faceMapFor(ROT_Z);
const INV_X = faceMapFor(ROT_X);
const RHO_Z = new Array(6);
INV_Z.forEach((inv, to) => { RHO_Z[inv] = to; });
const RHO_X = new Array(6);
INV_X.forEach((inv, to) => { RHO_X[inv] = to; });
function relabelFacelets(s, rho) {
  return s.split('').map((ch) => FACES[rho[FACES.indexOf(ch)]]).join('');
}
function axisFacelets(s, perm, rho) {
  return relabelFacelets(rotateFacelets(s, perm), rho);
}
function mapBackMoves(moves, inv) {
  return moves.map((m) => inv[(m / 3) | 0] * 3 + (m % 3));
}

const AXIS_BUDGET = 20000000; // node budget for each of the two extra axes
const AXES_SKIP_LEN = 20; // if the best so far is this short, skip more axes

// Solve with one extra axis as the phase-1 axis; returns the merged moves
// in the original frame, verified on the original cube, or [].
function solveAxis(cube, perm, rho, inv) {
  const text = toFacelets(cube.cp, cube.co, cube.ep, cube.eo);
  const axCube = parseFacelets(axisFacelets(text, perm, rho));
  if (axCube === null) return [];
  const saved = curBudget;
  curBudget = AXIS_BUDGET;
  const raw = solveAndVerify(axCube);
  curBudget = saved;
  if (raw.length === 0) return [];
  const back = mapBackMoves(raw, inv);
  const merged = mergeMoves(back);
  const cp = cube.cp.slice();
  const co = cube.co.slice();
  const ep = cube.ep.slice();
  const eo = cube.eo.slice();
  for (const m of merged) applyMoveArr(cp, co, ep, eo, m);
  if (isSolvedArr(cp, co, ep, eo)) return merged;
  const cp2 = cube.cp.slice();
  const co2 = cube.co.slice();
  const ep2 = cube.ep.slice();
  const eo2 = cube.eo.slice();
  for (const m of back) applyMoveArr(cp2, co2, ep2, eo2, m);
  if (isSolvedArr(cp2, co2, ep2, eo2)) return back;
  return [];
}

// Solve with all three axes (UD, then RL, then FB) and keep the shortest
// verified answer. The extra axes only run while the best so far is longer
// than AXES_SKIP_LEN, so easy cubes stay fast.
function solveAllAxes(cube) {
  let best = solveAndVerify(cube);
  if (best.length === 0 || best.length > AXES_SKIP_LEN) {
    const z = solveAxis(cube, PERM_Z, RHO_Z, INV_Z);
    if (z.length > 0 && (best.length === 0 || z.length < best.length)) best = z;
  }
  if (best.length === 0 || best.length > AXES_SKIP_LEN) {
    const x = solveAxis(cube, PERM_X, RHO_X, INV_X);
    if (x.length > 0 && (best.length === 0 || x.length < best.length)) best = x;
  }
  return best;
}

// ---------------------------------------------------------------------------
// Main: read every instance, solve it, write its answer.
// ---------------------------------------------------------------------------
const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

buildTables();
for (const id of readdirSync(I).sort()) {
  const text = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
  const cube = parseFacelets(text);
  if (cube === null) throw new Error(`${id}/cube.txt names no cube`);
  if (toFacelets(cube.cp, cube.co, cube.ep, cube.eo) !== text)
    throw new Error(`${id}/cube.txt round-trip mismatch`);
  const moves = solveAllAxes(cube);
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
}
