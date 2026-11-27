// Faster drop-in for makefun-diff 1.0.0 (make.fun's own line diff).
//
// run(input) returns exactly what makefun-diff 1.0.0 returns for { old, new }:
// lines cut after every "\n" (a "\r" is part of its line), common prefix then
// common suffix kept, Myers greedy search between them (deletion wins ties,
// never past either end, no edge-diagonal pruning, snakes followed fully),
// patch header `makefun-diff/1 old=N new=M hunks=H deleted=D inserted=I`,
// hunks with up to 3 context lines and runs at most 6 kept lines apart merged,
// deletions before insertions per run, "%" after a line with no final newline,
// identical texts = the header line alone.
//
// Speed: lines are interned to small ints (one Map, shared by both texts; the
// possibly-newline-less last line of each text gets its own id unless both
// texts end bare with the same content). The edit script itself is computed by
// a Rust Myers implementation compiled to WebAssembly (solver.wasm, bundled in
// this repo, loaded synchronously at import; no network, no other files). A
// pure-JavaScript Myers with the identical search and tie-break is kept as a
// fallback and runs when the WASM module cannot load. The forward search
// stores V_d[k] = x+1 (0 = no path) in a flat trace (row d at d*d) and the
// backtrack replays the forward choices, so the script is the greedy one.

import { readFileSync } from 'node:fs';

const KEEP = 0;
const DEL = 1;
const INS = 2;

/** The WASM Myers exports ({ memory, alloc, myers }), or null when it cannot load. */
let wasm = null;
try {
  const bytes = readFileSync(new URL('./solver.wasm', import.meta.url));
  wasm = new WebAssembly.Instance(new WebAssembly.Module(bytes), {}).exports;
} catch {
  wasm = null;
}

/**
 * The edit script of interned lines A into B as ops (0 keep, 1 delete, 2 insert),
 * via the WASM Myers. A and B are the trimmed middles (prefix/suffix already cut).
 */
function myersWasm(A, B) {
  const n = A.length;
  const m = B.length;
  const mem = wasm.memory;
  const pA = wasm.alloc(n * 4);
  new Int32Array(mem.buffer, pA, n).set(A);
  const pB = wasm.alloc(m * 4);
  new Int32Array(mem.buffer, pB, m).set(B);
  const pO = wasm.alloc(n + m);
  const len = wasm.myers(pA, n, pB, m, pO);
  return new Uint8Array(mem.buffer, pO, len).slice();
}

/**
 * The same edit script, pure JavaScript (fallback): forward Myers with a flat
 * V trace, then backtrack; returns the runs [[kind, count], ...] in order.
 */
function myersJS(A, B) {
  const n2 = A.length;
  const m2 = B.length;
  const rr = [];
  let rk = -1;
  let rc = 0;
  const pushR = (kind) => {
    if (kind === rk) rc++;
    else {
      if (rk >= 0) rr.push([rk, rc]);
      rk = kind;
      rc = 1;
    }
  };
  const trace = [];
  let x = 0;
  let y = 0;
  while (x < n2 && y < m2 && A[x] === B[y]) {
    x++;
    y++;
  }
  const V0 = new Int32Array(1);
  V0[0] = x + 1;
  trace.push(V0);
  let D = 0;
  if (!(x >= n2 && y >= m2)) {
    outer: for (let d = 1; ; d++) {
      const Vc = new Int32Array(2 * d + 1);
      const Vp = trace[d - 1];
      for (let j = 0; j <= 2 * d; j += 2) {
        const k = j - d;
        const vDown = j >= 2 ? Vp[j - 2] : 0;
        const vUp = j <= 2 * d - 2 ? Vp[j] : 0;
        const canDel = vDown !== 0 && vDown <= n2;
        const canIns = vUp !== 0 && vUp - k - 2 < m2;
        const byDel = canDel ? vDown : -1;
        const byIns = canIns ? vUp - 1 : -1;
        if (byDel < 0 && byIns < 0) continue;
        let xx = byDel >= byIns ? byDel : byIns;
        let yy = xx - k;
        while (xx < n2 && yy < m2 && A[xx] === B[yy]) {
          xx++;
          yy++;
        }
        Vc[j] = xx + 1;
        if (xx >= n2 && yy >= m2) {
          D = d;
          trace.push(Vc);
          break outer;
        }
      }
      trace.push(Vc);
    }
  }
  x = n2;
  y = m2;
  for (let d = D; d >= 1; d--) {
    const Vp = trace[d - 1];
    const k = x - y;
    const j = k + d;
    const vDown = j >= 2 ? Vp[j - 2] : 0;
    const vUp = j <= 2 * d - 2 ? Vp[j] : 0;
    const canDel = vDown !== 0 && vDown <= n2;
    const canIns = vUp !== 0 && vUp - k - 2 < m2;
    const byDel = canDel ? vDown : -1;
    const byIns = canIns ? vUp - 1 : -1;
    let prevX;
    let prevY;
    if (byDel >= byIns) {
      prevX = vDown - 1;
      prevY = prevX - (k - 1);
    } else {
      prevX = vUp - 1;
      prevY = prevX - (k + 1);
    }
    while (x > prevX && y > prevY) {
      pushR(KEEP);
      x--;
      y--;
    }
    if (x === prevX) {
      pushR(INS);
      y--;
    } else {
      pushR(DEL);
      x--;
    }
  }
  while (x > 0 && y > 0) {
    pushR(KEEP);
    x--;
    y--;
  }
  if (rk >= 0) rr.push([rk, rc]);
  rr.reverse();
  return rr;
}

/** makefun-diff 1.0.0's answer for one case's input. */
export function run(input) {
  const aT = input.old;
  const bT = input.new;
  const aNL = aT.endsWith('\n');
  const bNL = bT.endsWith('\n');
  const aP = aT.split('\n');
  const bP = bT.split('\n');
  const n = aT === '' ? 0 : aNL ? aP.length - 1 : aP.length;
  const m = bT === '' ? 0 : bNL ? bP.length - 1 : bP.length;

  // Intern lines to ids. A bare last line (no "\n") must not equal a line with
  // the same content that has one, so bare last lines get fresh ids (shared
  // only when both texts end bare with the same content).
  const map = new Map();
  let nextId = 0;
  const aIds = new Int32Array(n);
  const bIds = new Int32Array(m);
  const aBare = n > 0 && !aNL;
  const bBare = m > 0 && !bNL;
  for (let i = 0; i < n; i++) {
    if (aBare && i === n - 1) continue;
    const s = aP[i];
    let id = map.get(s);
    if (id === undefined) {
      id = nextId++;
      map.set(s, id);
    }
    aIds[i] = id;
  }
  for (let j = 0; j < m; j++) {
    if (bBare && j === m - 1) continue;
    const s = bP[j];
    let id = map.get(s);
    if (id === undefined) {
      id = nextId++;
      map.set(s, id);
    }
    bIds[j] = id;
  }
  if (aBare && bBare && aP[n - 1] === bP[m - 1]) {
    const id = nextId++;
    aIds[n - 1] = id;
    bIds[m - 1] = id;
  } else {
    if (aBare) aIds[n - 1] = nextId++;
    if (bBare) bIds[m - 1] = nextId++;
  }

  // Common prefix, then common suffix of what is left.
  let p = 0;
  while (p < n && p < m && aIds[p] === bIds[p]) p++;
  let s = 0;
  while (s < n - p && s < m - p && aIds[n - 1 - s] === bIds[m - 1 - s]) s++;
  const A = aIds.subarray(p, n - s);
  const B = bIds.subarray(p, m - s);
  const n2 = A.length;
  const m2 = B.length;

  // The edit script's runs, in order, for the trimmed middle.
  let midRuns;
  if (n2 === 0 && m2 === 0) {
    midRuns = [];
  } else if (wasm !== null) {
    const ops = myersWasm(A, B);
    midRuns = [];
    for (let i = 0; i < ops.length; ) {
      const kind = ops[i];
      let c = 0;
      while (i < ops.length && ops[i] === kind) {
        i++;
        c++;
      }
      midRuns.push([kind, c]);
    }
  } else {
    midRuns = myersJS(A, B);
  }
  const runs = [];
  if (p > 0) runs.push([KEEP, p]);
  for (let i = 0; i < midRuns.length; i++) runs.push(midRuns[i]);
  if (s > 0) runs.push([KEEP, s]);

  // The change runs: each a stretch of deletions and insertions between two
  // kept lines, at old line o and new line q.
  const changes = [];
  let o = 0;
  let q = 0;
  let deleted = 0;
  let inserted = 0;
  for (let ri = 0; ri < runs.length; ri++) {
    const kind = runs[ri][0];
    const c = runs[ri][1];
    if (kind === KEEP) {
      o += c;
      q += c;
      continue;
    }
    let ch = changes[changes.length - 1];
    if (ch === undefined || ch.o + ch.dels !== o || ch.p + ch.ins !== q) {
      ch = { o, p: q, dels: 0, ins: 0 };
      changes.push(ch);
    }
    if (kind === DEL) {
      ch.dels += c;
      o += c;
      deleted += c;
    } else {
      ch.ins += c;
      q += c;
      inserted += c;
    }
  }

  // The hunks: change runs at most 2 * 3 kept lines apart share one.
  const hunks = [];
  for (let ci = 0; ci < changes.length; ci++) {
    const c = changes[ci];
    const h = hunks[hunks.length - 1];
    const prev = h ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 6) h.push(c);
    else hunks.push([c]);
  }

  const out = [`makefun-diff/1 old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (let hi = 0; hi < hunks.length; hi++) {
    const h = hunks[hi];
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = first.o - 3 > 0 ? first.o - 3 : 0;
    const newStart = first.p - (first.o - oldStart);
    const after = n - (last.o + last.dels) < 3 ? n - (last.o + last.dels) : 3;
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (let ci = 0; ci < h.length; ci++) {
      const c = h[ci];
      for (; at < c.o; at++) out.push(`=${aP[at]}${at < n - 1 || aNL ? '\n' : '\n%\n'}`);
      for (let i = 0; i < c.dels; i++) {
        const idx = c.o + i;
        out.push(`-${aP[idx]}${idx < n - 1 || aNL ? '\n' : '\n%\n'}`);
      }
      for (let i = 0; i < c.ins; i++) {
        const idx = c.p + i;
        out.push(`+${bP[idx]}${idx < m - 1 || bNL ? '\n' : '\n%\n'}`);
      }
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push(`=${aP[at]}${at < n - 1 || aNL ? '\n' : '\n%\n'}`);
  }
  return out.join('');
}
