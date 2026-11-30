// Rubik's Cube solver: an original two-phase (Kociemba-style) solver written from
// scratch in this session. It searches, for each cube, in three orientations of the
// phase-1 axis (UD, RL, FB), first with phase-1 depth capped at 11 (cheap, finds a
// good solution fast), then with the cap at 12 to improve it. All work is budgeted by
// counted search nodes, never by the clock, so two runs write byte-identical outputs.
// Pruning tables are built at run time by breadth-first search from the solved state.
// No network, no files outside /bot, /input, /output, /tmp, no clock reads.
import { mkdirSync, readdirSync, readFileSync, writeFileSync, chmodSync } from 'node:fs';
import { join } from 'node:path';

// Own two-phase Rubik's cube solver, written from scratch in this session.
// Cubie model, faces U R F D L B (order 0..5). Move m = face*3+power (0=90deg,1=180,2=270).
const BASIC = [
  { cp: [3,0,1,2,4,5,6,7], co: [0,0,0,0,0,0,0,0], ep: [3,0,1,2,4,5,6,7,8,9,10,11], eo: [0,0,0,0,0,0,0,0,0,0,0,0] },
  { cp: [4,1,2,0,7,5,6,3], co: [2,0,0,1,1,0,0,2], ep: [8,1,2,3,11,5,6,7,4,9,10,0], eo: [0,0,0,0,0,0,0,0,0,0,0,0] },
  { cp: [1,5,2,3,0,4,6,7], co: [1,2,0,0,2,1,0,0], ep: [0,9,2,3,4,8,6,7,1,5,10,11], eo: [0,1,0,0,0,1,0,0,1,1,0,0] },
  { cp: [0,1,2,3,5,6,7,4], co: [0,0,0,0,0,0,0,0], ep: [0,1,2,3,5,6,7,4,8,9,10,11], eo: [0,0,0,0,0,0,0,0,0,0,0,0] },
  { cp: [0,2,6,3,4,1,5,7], co: [0,1,2,0,0,2,1,0], ep: [0,1,10,3,4,5,9,7,8,2,6,11], eo: [0,0,0,0,0,0,0,0,0,0,0,0] },
  { cp: [0,1,3,7,4,5,2,6], co: [0,0,1,2,0,0,2,1], ep: [0,1,2,11,4,5,6,10,8,9,3,7], eo: [0,0,0,1,0,0,0,1,0,0,1,1] },
];
const FACES = 'URFDLB';
const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// Per-move cubie permutation (state' = state * MV[m]).
const MV = [];
for (let m = 0; m < 18; m++) {
  const face = (m / 3) | 0, pow = m % 3;
  let cp = [0,1,2,3,4,5,6,7], co = [0,0,0,0,0,0,0,0], ep = [0,1,2,3,4,5,6,7,8,9,10,11], eo = [0,0,0,0,0,0,0,0,0,0,0,0];
  for (let k = 0; k <= pow; k++) {
    const B = BASIC[face];
    const ncp = new Array(8), nco = new Array(8), nep = new Array(12), neo = new Array(12);
    for (let i = 0; i < 8; i++) { ncp[i] = cp[B.cp[i]]; nco[i] = (co[B.cp[i]] + B.co[i]) % 3; }
    for (let i = 0; i < 12; i++) { nep[i] = ep[B.ep[i]]; neo[i] = (eo[B.ep[i]] + B.eo[i]) % 2; }
    cp = ncp; co = nco; ep = nep; eo = neo;
  }
  MV.push({ cp, co, ep, eo });
}
function applyMoveArr(cp, co, ep, eo, m) {
  const M = MV[m];
  const ncp = new Array(8), nco = new Array(8), nep = new Array(12), neo = new Array(12);
  for (let i = 0; i < 8; i++) { ncp[i] = cp[M.cp[i]]; nco[i] = (co[M.cp[i]] + M.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { nep[i] = ep[M.ep[i]]; neo[i] = (eo[M.ep[i]] + M.eo[i]) % 2; }
  return { cp: ncp, co: nco, ep: nep, eo: neo };
}
// Cycle decomposition of each move's permutation (new[i] = old[P[i]]), for in-place apply/undo.
function cyclesOf(P) {
  const seen = new Array(P.length).fill(false); const cycles = [];
  for (let i = 0; i < P.length; i++) {
    if (seen[i] || P[i] === i) continue;
    const cyc = []; let j = i;
    while (!seen[j]) { seen[j] = true; cyc.push(j); j = P[j]; }
    if (cyc.length > 1) cycles.push(cyc);
  }
  return cycles;
}
const CP_CYC = MV.map(m => cyclesOf(m.cp));
const EP_CYC = MV.map(m => cyclesOf(m.ep));
function applyCycles(arr, cycs) { for (const c of cycs) { const t = arr[c[0]]; for (let i = 0; i < c.length - 1; i++) arr[c[i]] = arr[c[i+1]]; arr[c[c.length-1]] = t; } }
function undoCycles(arr, cycs) { for (const c of cycs) { const t = arr[c[c.length-1]]; for (let i = c.length - 1; i > 0; i--) arr[c[i]] = arr[c[i-1]]; arr[c[0]] = t; } }

// ---- facelet parsing (Kociemba order U,R,F,D,L,B) ----
const f = (face, n) => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [f('U',9),f('R',1),f('F',3)],[f('U',7),f('F',1),f('L',3)],
  [f('U',1),f('L',1),f('B',3)],[f('U',3),f('B',1),f('R',3)],
  [f('D',3),f('F',9),f('R',7)],[f('D',1),f('L',9),f('F',7)],
  [f('D',7),f('B',9),f('L',7)],[f('D',9),f('R',9),f('B',7)],
];
const EDGE_FACELET = [
  [f('U',6),f('R',2)],[f('U',8),f('F',2)],[f('U',4),f('L',2)],[f('U',2),f('B',2)],
  [f('D',6),f('R',8)],[f('D',2),f('F',8)],[f('D',4),f('L',8)],[f('D',8),f('B',8)],
  [f('F',6),f('R',4)],[f('F',4),f('L',6)],[f('B',6),f('L',4)],[f('B',4),f('R',6)],
];
const CORNER_COLOR = ['URF','UFL','ULB','UBR','DFR','DLF','DBL','DRB'];
const EDGE_COLOR = ['UR','UF','UL','UB','DR','DF','DL','DB','FR','FL','BL','BR'];
function fromFacelets(s) {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    const col1 = s[CORNER_FACELET[i][(ori+1)%3]], col2 = s[CORNER_FACELET[i][(ori+2)%3]];
    cp[i] = CORNER_COLOR.findIndex(cc => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
    co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]], b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex(ec => ec[0] === a && ec[1] === b); let o = 0;
    if (j < 0) { j = EDGE_COLOR.findIndex(ec => ec[0] === b && ec[1] === a); o = 1; }
    ep[i] = j; eo[i] = o;
  }
  return { cp, co, ep, eo };
}
function isSolved(st) {
  for (let i = 0; i < 8; i++) if (st.cp[i] !== i || st.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (st.ep[i] !== i || st.eo[i] !== 0) return false;
  return true;
}
function applyMoves(st, moves) {
  let s = { cp: st.cp.slice(), co: st.co.slice(), ep: st.ep.slice(), eo: st.eo.slice() };
  for (const m of moves) s = applyMoveArr(s.cp, s.co, s.ep, s.eo, m);
  return s;
}

// ---- coordinates ----
function cnk(n, k) { if (n < k || k < 0) return 0; if (k > n - k) k = n - k; let s = 1; for (let i = n, j = 1; j <= k; i--, j++) s = s * i / j; return Math.round(s); }
function twistCoord(co) { let t = 0; for (let i = 0; i < 7; i++) t = t * 3 + co[i]; return t; }
function flipCoord(eo) { let t = 0; for (let i = 0; i < 11; i++) t = t * 2 + eo[i]; return t; }
function sliceCoord(ep) {
  const q = []; for (let i = 0; i < 12; i++) if (ep[i] >= 8) q.push(i);
  return cnk(q[0],1) + cnk(q[1],2) + cnk(q[2],3) + cnk(q[3],4);
}
const FACT = [1,1,2,6,24,120,720,5040];
function permCoord(p, n) {
  let idx = 0; const used = new Array(n).fill(false);
  for (let i = 0; i < n; i++) { let c = 0; for (let v = 0; v < p[i]; v++) if (!used[v]) c++; idx += c * FACT[n-1-i]; used[p[i]] = true; }
  return idx;
}
function permFromCoord(idx, n) {
  const p = new Array(n); const avail = []; for (let i = 0; i < n; i++) avail.push(i);
  for (let i = 0; i < n; i++) { const ff = FACT[n-1-i]; const c = (idx / ff) | 0; idx -= c * ff; p[i] = avail.splice(c, 1)[0]; }
  return p;
}
function repTwist(t) { const co = new Array(8).fill(0); let s = 0; for (let i = 6; i >= 0; i--) { co[i] = t % 3; s += co[i]; t = (t / 3) | 0; } co[7] = (3 - (s % 3)) % 3; return { cp: [0,1,2,3,4,5,6,7], co, ep: [0,1,2,3,4,5,6,7,8,9,10,11], eo: new Array(12).fill(0) }; }
function repFlip(t) { const eo = new Array(12).fill(0); let s = 0; for (let i = 10; i >= 0; i--) { eo[i] = (t >> (10 - i)) & 1; s += eo[i]; } eo[11] = s % 2; return { cp: [0,1,2,3,4,5,6,7], co: new Array(8).fill(0), ep: [0,1,2,3,4,5,6,7,8,9,10,11], eo }; }
function repSlice(idx) {
  const q = []; let rem = idx;
  for (let k = 4; k >= 1; k--) { let n = k - 1; while (cnk(n + 1, k) <= rem) n++; q.unshift(n); rem -= cnk(n, k); }
  const ep = new Array(12).fill(-1); let si = 0, oi = 0;
  for (let i = 0; i < 12; i++) { if (q.includes(i)) ep[i] = 8 + si++; else ep[i] = oi++; }
  return { cp: [0,1,2,3,4,5,6,7], co: new Array(8).fill(0), ep, eo: new Array(12).fill(0) };
}

let twistMove, flipMove, sliceMove, cpMove2, epMove2, spMove2;
const P2MOVES = [0,1,2, 9,10,11, 4,13,7,16];
const P2FACE = P2MOVES.map(m => (m / 3) | 0);
function buildMoveTables() {
  twistMove = new Uint16Array(2187 * 18); flipMove = new Uint16Array(2048 * 18); sliceMove = new Uint16Array(495 * 18);
  for (let t = 0; t < 2187; t++) { const s = repTwist(t); for (let m = 0; m < 18; m++) { const c = applyMoveArr(s.cp, s.co, s.ep, s.eo, m); twistMove[t*18+m] = twistCoord(c.co); } }
  for (let t = 0; t < 2048; t++) { const s = repFlip(t); for (let m = 0; m < 18; m++) { const c = applyMoveArr(s.cp, s.co, s.ep, s.eo, m); flipMove[t*18+m] = flipCoord(c.eo); } }
  for (let t = 0; t < 495; t++) { const s = repSlice(t); for (let m = 0; m < 18; m++) { const c = applyMoveArr(s.cp, s.co, s.ep, s.eo, m); sliceMove[t*18+m] = sliceCoord(c.ep); } }
  cpMove2 = new Uint16Array(40320 * 10); epMove2 = new Uint16Array(40320 * 10); spMove2 = new Uint8Array(24 * 10);
  for (let t = 0; t < 40320; t++) {
    const s = { cp: permFromCoord(t, 8), co: new Array(8).fill(0), ep: [0,1,2,3,4,5,6,7,8,9,10,11], eo: new Array(12).fill(0) };
    for (let j = 0; j < 10; j++) { const c = applyMoveArr(s.cp, s.co, s.ep, s.eo, P2MOVES[j]); cpMove2[t*10+j] = permCoord(c.cp, 8); }
  }
  for (let t = 0; t < 40320; t++) {
    const s = { cp: [0,1,2,3,4,5,6,7], co: new Array(8).fill(0), ep: permFromCoord(t, 8).concat([8,9,10,11]), eo: new Array(12).fill(0) };
    for (let j = 0; j < 10; j++) { const c = applyMoveArr(s.cp, s.co, s.ep, s.eo, P2MOVES[j]); epMove2[t*10+j] = permCoord(c.ep.slice(0,8), 8); }
  }
  for (let t = 0; t < 24; t++) {
    const s = { cp: [0,1,2,3,4,5,6,7], co: new Array(8).fill(0), ep: [0,1,2,3,4,5,6,7].concat(permFromCoord(t, 4).map(v => v + 8)), eo: new Array(12).fill(0) };
    for (let j = 0; j < 10; j++) { const c = applyMoveArr(s.cp, s.co, s.ep, s.eo, P2MOVES[j]); spMove2[t*10+j] = permCoord(c.ep.slice(8).map(v => v - 8), 4); }
  }
}

const SLICE_SOLVED = 494;
function bfsPrun(size, nMoves, moveFn, solvedIdx = 0) {
  const d = new Int8Array(size).fill(-1); d[solvedIdx] = 0;
  const q = new Int32Array(size); let head = 0, tail = 0; q[tail++] = solvedIdx;
  let maxd = 0;
  while (head < tail) {
    const cur = q[head++]; const cd = d[cur];
    for (let m = 0; m < nMoves; m++) { const nxt = moveFn(cur, m); if (d[nxt] < 0) { d[nxt] = cd + 1; if (cd + 1 > maxd) maxd = cd + 1; q[tail++] = nxt; } }
  }
  return { d, maxd, filled: tail };
}
let sliceFlipPrun, sliceTwistPrun, sliceEdgePrun, sliceCornerPrun;
function buildPrunTables(log) {
  sliceFlipPrun = bfsPrun(495*2048, 18, (cur, m) => sliceMove[((cur / 2048) | 0)*18+m]*2048 + flipMove[(cur % 2048)*18+m], SLICE_SOLVED*2048);
  sliceTwistPrun = bfsPrun(495*2187, 18, (cur, m) => sliceMove[((cur / 2187) | 0)*18+m]*2187 + twistMove[(cur % 2187)*18+m], SLICE_SOLVED*2187);
  sliceEdgePrun = bfsPrun(24*40320, 10, (cur, m) => spMove2[((cur / 40320) | 0)*10+m]*40320 + epMove2[(cur % 40320)*10+m]);
  sliceCornerPrun = bfsPrun(24*40320, 10, (cur, m) => spMove2[((cur / 40320) | 0)*10+m]*40320 + cpMove2[(cur % 40320)*10+m]);
  if (log) log('prun max', sliceFlipPrun.maxd, sliceTwistPrun.maxd, sliceEdgePrun.maxd, sliceCornerPrun.maxd);
}

const OPP = [3,4,5,0,1,2];
function h1(tw, fl, sl) { const a = sliceFlipPrun.d[sl*2048+fl], b = sliceTwistPrun.d[sl*2187+tw]; return a > b ? a : b; }
function h2(cpI, epI, spI) { const a = sliceEdgePrun.d[spI*40320+epI], b = sliceCornerPrun.d[spI*40320+cpI]; return a > b ? a : b; }

// ---- branch-and-bound two-phase search ----
let nodes = 0, nodeBudget = 0, aborted = false, trace = [];
let P1CAP = 12;
let bestMoves = null, bestLen = 99;
const p2path = new Array(24);
let p2solvedDepth = -1;

function dfs2b(cpI, epI, spI, depth, limit, prevFace) {
  if (cpI === 0 && epI === 0 && spI === 0) { p2solvedDepth = depth; return true; }
  if (depth === limit) return false;
  if (depth + h2(cpI, epI, spI) > limit) return false;
  if (++nodes > nodeBudget) { aborted = true; return false; }
  for (let j = 0; j < 10; j++) {
    const face = P2FACE[j];
    if (face === prevFace) continue;
    if (prevFace >= 0 && face === OPP[prevFace] && face < prevFace) continue;
    p2path[depth] = j;
    if (dfs2b(cpMove2[cpI*10+j], epMove2[epI*10+j], spMove2[spI*10+j], depth+1, limit, face)) return true;
    if (aborted) return false;
  }
  return false;
}

function dfs1b(tw, fl, sl, cp, ep, depth, prevFace, path) {
  if (aborted) return;
  if (tw === 0 && fl === 0 && sl === SLICE_SOLVED) {
    const cpI = permCoord(cp, 8);
    const epI = permCoord(ep.slice(0, 8), 8);
    const spI = permCoord([ep[8]-8, ep[9]-8, ep[10]-8, ep[11]-8], 4);
    const lb = h2(cpI, epI, spI);
    const rem = bestLen - 1 - depth;
    if (lb <= rem) {
      for (let lim = lb; lim <= rem; lim++) {
        p2solvedDepth = -1;
        if (dfs2b(cpI, epI, spI, 0, lim, -1)) {
          const sol = path.slice(0, depth);
          for (let i = 0; i < p2solvedDepth; i++) sol.push(P2MOVES[p2path[i]]);
          if (sol.length < bestLen) { bestLen = sol.length; bestMoves = sol; trace.push([nodes, sol.length]); }
          break;
        }
        if (aborted) return;
      }
    }
  }
  if (depth >= P1CAP) return;
  const hh = h1(tw, fl, sl);
  if (depth + hh > P1CAP) return;
  if (depth + hh >= bestLen) return;
  if (++nodes > nodeBudget) { aborted = true; return; }
  for (let m = 0; m < 18; m++) {
    const face = (m / 3) | 0;
    if (face === prevFace) continue;
    if (prevFace >= 0 && face === OPP[prevFace] && face < prevFace) continue;
    const ntw = twistMove[tw*18+m], nfl = flipMove[fl*18+m], nsl = sliceMove[sl*18+m];
    const ch = h1(ntw, nfl, nsl);
    if (depth + 1 + ch > P1CAP) continue;
    if (depth + 1 + ch >= bestLen) continue;
    applyCycles(cp, CP_CYC[m]); applyCycles(ep, EP_CYC[m]);
    path[depth] = m;
    dfs1b(ntw, nfl, nsl, cp, ep, depth+1, face, path);
    undoCycles(cp, CP_CYC[m]); undoCycles(ep, EP_CYC[m]);
    if (aborted) return;
  }
}

function solveCube(st, budget, initBest, p1cap) {
  P1CAP = p1cap || 12;
  nodes = 0; nodeBudget = budget; aborted = false; trace = [];
  bestMoves = initBest ? initBest.moves.slice() : null;
  bestLen = initBest ? initBest.moves.length : 99;
  const tw = twistCoord(st.co), fl = flipCoord(st.eo), sl = sliceCoord(st.ep);
  dfs1b(tw, fl, sl, st.cp.slice(), st.ep.slice(), 0, -1, new Array(13));
  return { moves: bestMoves, len: bestLen, nodes, aborted, trace };
}

// ---- whole-cube rotations (change of phase-1 axis) ----
function coords(idx) {
  const face = (idx / 9) | 0, r = ((idx % 9) / 3) | 0, c = idx % 3;
  switch (face) {
    case 0: return [c - 1, 1, r - 1];       // U
    case 1: return [1, 1 - r, 1 - c];       // R
    case 2: return [c - 1, 1 - r, 1];       // F
    case 3: return [c - 1, -1, 1 - r];      // D
    case 4: return [-1, 1 - r, c - 1];      // L
    case 5: return [1 - c, 1 - r, -1];      // B
  }
}
// rotation (x,y,z) -> (y,-x,z): U->R, R->D, D->L, L->U (around F axis)
function rotFwd(v) { return [v[1], -v[0], v[2]]; }
// rotation (x,y,z) -> (x,z,-y)? second axis: around R axis, U->B? Use (x,y,z)->(x,-z,y): U->F? check centre (0,1,0)->(0,0,1)=F. So U->F, F->D, D->B, B->U.
function rotFwd2(v) { return [v[0], -v[2], v[1]]; }

function rotateFacelets(s, rot, faceMap) {
  // faceMap: old face index -> new face index under the rotation.
  const out = new Array(54);
  for (let i = 0; i < 54; i++) {
    const face = (i / 9) | 0;
    const nv = rot(coords(i));
    const nf = faceMap[face];
    const [x, y, z] = nv;
    let r, c;
    switch (nf) {
      case 0: r = z + 1; c = x + 1; break;
      case 1: r = 1 - y; c = 1 - z; break;
      case 2: r = 1 - y; c = x + 1; break;
      case 3: r = 1 - z; c = x + 1; break;
      case 4: r = 1 - y; c = z + 1; break;
      case 5: r = 1 - y; c = 1 - x; break;
    }
    out[nf * 9 + r * 3 + c] = s[i];
  }
  return out.join('');
}
function renameToStandard(s) {
  // pi maps each centre colour to its face letter
  const pi = {};
  for (let f = 0; f < 6; f++) pi[s[9 * f + 4]] = FACES[f];
  return [...s].map(c => pi[c]).join('');
}

const BACK_F = { U: 'L', R: 'U', D: 'R', L: 'D', F: 'F', B: 'B' };
const BACK_R = { U: 'B', F: 'U', D: 'F', B: 'D', R: 'R', L: 'L' }; // rotFwd2: U->F,F->D,D->B,B->U => inv: F->U,D->F,B->D,U->B


// ---- driver: one run answers the whole set, budgeted by counted nodes ----
const FM_F = [1, 3, 2, 4, 0, 5]; // rotFwd face map: U->R, R->D, F->F, D->L, L->U, B->B
const FM_R = [2, 1, 3, 5, 4, 0]; // rotFwd2 face map: U->F, R->R, F->D, D->B, L->L, B->U
const AXES = [[null, null, null], [rotFwd, FM_F, BACK_F], [rotFwd2, FM_R, BACK_R]];
const GLOBAL_NODES = 26000000;
let globalLeft = GLOBAL_NODES;

const IN = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUT = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
buildMoveTables();
buildPrunTables();

const ids = readdirSync(IN).sort();
const cubes = {};
for (const id of ids) {
  const s = readFileSync(join(IN, id, 'cube.txt'), 'utf8').trim();
  cubes[id] = { s, orig: fromFacelets(s), best: null };
}

function tryAxis(id, ai, cap, budget) {
  if (globalLeft <= 0) return;
  const b = Math.min(budget, globalLeft);
  const c = cubes[id];
  const [rot, fm, back] = AXES[ai];
  const rs = rot ? renameToStandard(rotateFacelets(c.s, rot, fm)) : c.s;
  const r = solveCube(fromFacelets(rs), b, c.best, cap);
  globalLeft -= r.nodes;
  if (r.moves && (!c.best || r.moves.length < c.best.moves.length)) {
    const mapped = back
      ? r.moves.map(m => FACES.indexOf(back[FACES[(m / 3) | 0]]) * 3 + (m % 3))
      : r.moves.slice();
    if (isSolved(applyMoves(c.orig, mapped))) c.best = { moves: mapped };
  }
}

// Pass 1: every cube gets a solution (axis 0, phase-1 cap 11).
for (const id of ids) tryAxis(id, 0, 11, 500000);
// Pass 2: the other two phase-1 axes, cap 11.
for (const id of ids) { tryAxis(id, 1, 11, 400000); tryAxis(id, 2, 11, 400000); }
// Pass 3: phase-1 cap 12, all axes, to improve the best solution found.
for (const id of ids) for (let ai = 0; ai < 3; ai++) tryAxis(id, ai, 12, 600000);
// Emergency: a cube with no solution yet gets one last fixed-budget attempt.
for (const id of ids) {
  if (!cubes[id].best) {
    const r = solveCube(cubes[id].orig, 1000000, null, 12);
    if (r.moves) cubes[id].best = { moves: r.moves };
  }
}

for (const id of ids) {
  const best = cubes[id].best;
  mkdirSync(join(OUT, id), { recursive: true });
  chmodSync(join(OUT, id), 0o755);
  const text = (best ? best.moves.map(moveName).join(' ') : '') + '\n';
  writeFileSync(join(OUT, id, 'solution.txt'), text);
  chmodSync(join(OUT, id, 'solution.txt'), 0o644);
}
