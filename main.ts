// Nonogram solver, written from scratch for the make.fun bounty.
// Method: exact line solving by a small automaton DP over block states
// (forward-reachable states + backward-reachable states give the cells
// every placement of a line agrees on), iterated to a fixed point over
// rows and columns, then depth-first search that branches on the line
// with the fewest placements (enumerating those placements) and falls
// back to branching on a single cell. All choices are deterministic:
// fixed orders, a fixed node budget per puzzle, no clock, no randomness,
// no network, no files outside /input, /output and /bot.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const UNKNOWN = -1;
const EMPTY = 0;
const FILLED = 1;

// ---------------------------------------------------------------- puzzle

type Puzzle = { width: number; height: number; rows: number[][]; cols: number[][] };

function parseClue(text: string): number[] {
  const t = text.trim();
  if (t === '0' || t === '') return [];
  return t.split(/\s+/).map(Number);
}

function parsePuzzle(text: string): Puzzle {
  const lines = text.split('\n');
  const [width, height] = lines[0]!.trim().split(/\s+/).map(Number);
  const rows: number[][] = [];
  const cols: number[][] = [];
  for (let y = 0; y < height; y++) rows.push(parseClue(lines[1 + y]!));
  for (let x = 0; x < width; x++) cols.push(parseClue(lines[1 + height + x]!));
  return { width, height, rows, cols };
}

function cluesMatch(line: number[], clue: number[]): boolean {
  const got: number[] = [];
  let run = 0;
  for (const v of line) {
    if (v === FILLED) run++;
    else if (run > 0) { got.push(run); run = 0; }
  }
  if (run > 0) got.push(run);
  if (got.length !== clue.length) return false;
  for (let i = 0; i < got.length; i++) if (got[i] !== clue[i]) return false;
  return true;
}

function verify(grid: Int8Array, p: Puzzle): boolean {
  for (let y = 0; y < p.height; y++) {
    const line: number[] = [];
    for (let x = 0; x < p.width; x++) line.push(grid[y * p.width + x]!);
    if (!cluesMatch(line, p.rows[y]!)) return false;
  }
  for (let x = 0; x < p.width; x++) {
    const line: number[] = [];
    for (let y = 0; y < p.height; y++) line.push(grid[y * p.width + x]!);
    if (!cluesMatch(line, p.cols[x]!)) return false;
  }
  return true;
}

// ------------------------------------------------------- line automaton
//
// A line state is (j, l): j blocks are the ones in progress / finished,
// l is the length of the block currently open (0 = between blocks).
// State index = j * stride + l, stride = maxClue + 1.
//   value 0 (empty): closes an open block only if it is complete, else
//     stays between blocks.
//   value 1 (filled): opens a new block, or extends the open one.

class LineSolver {
  n: number;
  clue: number[];
  stride: number;
  states: number;
  valid: number[];
  trans: Int32Array;
  forced: Int8Array;
  // reusable scratch
  fwd: number[][];
  seen: Uint8Array;
  touched: number[];
  bwd: Uint8Array;
  vals: Int8Array;

  constructor(n: number, clue: number[]) {
    this.n = n;
    this.clue = clue;
    const maxClue = clue.length ? Math.max(...clue) : 0;
    this.stride = maxClue + 1;
    this.states = (clue.length + 1) * this.stride;
    this.valid = [];
    for (let j = 0; j <= clue.length; j++) {
      const top = j < clue.length ? clue[j]! : 0;
      for (let l = 0; l <= top; l++) this.valid.push(j * this.stride + l);
    }
    this.trans = new Int32Array(this.states * 2).fill(-1);
    for (const s of this.valid) {
      const j = Math.floor(s / this.stride);
      const l = s % this.stride;
      // empty
      if (l === 0) this.trans[s * 2 + 0] = s;
      else if (l === clue[j]!) this.trans[s * 2 + 0] = (j + 1) * this.stride;
      // filled
      if (l === 0) {
        if (j < clue.length) this.trans[s * 2 + 1] = j * this.stride + 1;
      } else if (l < clue[j]!) {
        this.trans[s * 2 + 1] = j * this.stride + l + 1;
      }
    }
    this.forced = new Int8Array(n);
    this.fwd = [];
    for (let i = 0; i <= n; i++) this.fwd.push([]);
    this.seen = new Uint8Array(this.states);
    this.touched = [];
    this.bwd = new Uint8Array((n + 1) * this.states);
    this.vals = new Int8Array(n);
  }

  // Fill this.forced with -1 / 0 / 1 for the line in `vals`
  // (Int8Array of -1/0/1). Returns false on contradiction.
  analyze(vals: Int8Array): boolean {
    const n = this.n;
    const S = this.states;
    const fwd = this.fwd;
    fwd[0].length = 0;
    fwd[0].push(0);
    for (let i = 0; i < n; i++) {
      const cur = fwd[i]!;
      const nxt = fwd[i + 1]!;
      nxt.length = 0;
      const cell = vals[i]!;
      const touched = this.touched;
      for (let ci = 0; ci < cur.length; ci++) {
        const s = cur[ci]!;
        for (let v = 0; v <= 1; v++) {
          if (cell !== UNKNOWN && cell !== v) continue;
          const ns = this.trans[s * 2 + v]!;
          if (ns < 0) continue;
          if (!this.seen[ns]) { this.seen[ns] = 1; touched.push(ns); nxt.push(ns); }
        }
      }
      for (let ti = 0; ti < touched.length; ti++) this.seen[touched[ti]!] = 0;
      touched.length = 0;
      if (nxt.length === 0) return false;
    }
    // backward reachable, only over forward-reachable states
    const bwd = this.bwd;
    bwd.fill(0);
    const k = this.clue.length;
    const fin0 = k * this.stride;
    if (fwd[n]!.includes(fin0)) bwd[n * S + fin0] = 1;
    if (k > 0) {
      const fin1 = (k - 1) * this.stride + this.clue[k - 1]!;
      if (fwd[n]!.includes(fin1)) bwd[n * S + fin1] = 1;
    }
    for (let i = n - 1; i >= 0; i--) {
      const cell = vals[i]!;
      const cur = fwd[i]!;
      const base = i * S;
      const nextBase = (i + 1) * S;
      for (let ci = 0; ci < cur.length; ci++) {
        const s = cur[ci]!;
        for (let v = 0; v <= 1; v++) {
          if (cell !== UNKNOWN && cell !== v) continue;
          const ns = this.trans[s * 2 + v]!;
          if (ns >= 0 && bwd[nextBase + ns]) { bwd[base + s] = 1; break; }
        }
      }
    }
    // forced cells
    for (let i = 0; i < n; i++) {
      const cell = vals[i]!;
      if (cell !== UNKNOWN) { this.forced[i] = cell; continue; }
      let p0 = false;
      let p1 = false;
      const cur = fwd[i]!;
      const nextBase = (i + 1) * S;
      for (let ci = 0; ci < cur.length; ci++) {
        const s = cur[ci]!;
        const n0 = this.trans[s * 2 + 0]!;
        if (n0 >= 0 && bwd[nextBase + n0]) p0 = true;
        const n1 = this.trans[s * 2 + 1]!;
        if (n1 >= 0 && bwd[nextBase + n1]) p1 = true;
        if (p0 && p1) break;
      }
      if (!p0 && !p1) return false;
      this.forced[i] = p0 && !p1 ? EMPTY : !p0 && p1 ? FILLED : UNKNOWN;
    }
    return true;
  }

  // Number of placements of this line, capped. Call analyze(vals)
  // first on this same solver: counts run over its forward states,
  // which are sparse, instead of over every state.
  countFromFwd(cap: number): number {
    const n = this.n;
    const S = this.states;
    let cur = new Float64Array(S);
    let nxt = new Float64Array(S);
    cur[0] = 1;
    for (let i = 0; i < n; i++) {
      nxt.fill(0);
      const list = this.fwd[i]!;
      for (let li = 0; li < list.length; li++) {
        const s = list[li]!;
        const c = cur[s];
        if (!c) continue;
        const cell = this.vals[i]!;
        for (let v = 0; v <= 1; v++) {
          if (cell !== UNKNOWN && cell !== v) continue;
          const ns = this.trans[s * 2 + v]!;
          if (ns < 0) continue;
          let nv = nxt[ns] + c;
          if (nv > cap) nv = cap;
          nxt[ns] = nv;
        }
      }
      const tmp = cur; cur = nxt; nxt = tmp;
    }
    const k = this.clue.length;
    let total = cur[k * this.stride] || 0;
    if (k > 0) total += cur[(k - 1) * this.stride + this.clue[k - 1]!] || 0;
    return total > cap ? cap : total;
  }

  // Per-cell filled probability over the line's placements, from
  // forward/backward placement counts (Float64 ratios; the counts
  // themselves may be astronomically large). Call analyze(vals)
  // first on this same solver. Returns -1 for known cells.
  cellProbs(vals: Int8Array): Float64Array {
    const n = this.n;
    const S = this.states;
    const fc: Float64Array[] = [];
    const bc: Float64Array[] = [];
    for (let i = 0; i <= n; i++) { fc.push(new Float64Array(S)); bc.push(new Float64Array(S)); }
    fc[0]![0] = 1;
    for (let i = 0; i < n; i++) {
      const cell = vals[i]!;
      for (const s of this.fwd[i]!) {
        const c = fc[i]![s]!;
        if (!c) continue;
        for (let v = 0; v <= 1; v++) {
          if (cell !== UNKNOWN && cell !== v) continue;
          const ns = this.trans[s * 2 + v]!;
          if (ns < 0) continue;
          fc[i + 1]![ns]! += c;
        }
      }
    }
    const k = this.clue.length;
    bc[n]![k * this.stride]! = 1;
    if (k > 0) bc[n]![(k - 1) * this.stride + this.clue[k - 1]!]! = 1;
    for (let i = n - 1; i >= 0; i--) {
      const cell = vals[i]!;
      for (const s of this.fwd[i]!) {
        let sum = 0;
        for (let v = 0; v <= 1; v++) {
          if (cell !== UNKNOWN && cell !== v) continue;
          const ns = this.trans[s * 2 + v]!;
          if (ns < 0) continue;
          sum += bc[i + 1]![ns]!;
        }
        bc[i]![s]! = sum;
      }
    }
    let total = 0;
    for (const s of this.fwd[n]!) total += fc[n]![s]! * bc[n]![s]!;
    const out = new Float64Array(n).fill(-1);
    if (total <= 0) return out;
    for (let i = 0; i < n; i++) {
      if (vals[i] !== UNKNOWN) continue;
      let ones = 0;
      for (const s of this.fwd[i]!) {
        const c = fc[i]![s]!;
        if (!c) continue;
        const ns = this.trans[s * 2 + 1]!;
        if (ns < 0) continue;
        ones += c * bc[i + 1]![ns]!;
      }
      out[i] = ones / total;
    }
    return out;
  }

  // Enumerate placements of the line in `vals`. Call analyze(vals)
  // first on this same solver so fwd/bwd scratch is fresh. Returns at
  // most `limit` placements, each an Int8Array of 0/1, in fixed order
  // (empty tried before filled at every cell).
  enumerate(vals: Int8Array, limit: number): Int8Array[] {
    const out: Int8Array[] = [];
    const n = this.n;
    const S = this.states;
    const cur = new Int8Array(n);
    const dfs = (i: number, s: number): void => {
      if (out.length >= limit) return;
      if (i === n) { out.push(cur.slice()); return; }
      const cell = vals[i]!;
      for (let v = 0; v <= 1; v++) {
        if (cell !== UNKNOWN && cell !== v) continue;
        const ns = this.trans[s * 2 + v]!;
        if (ns < 0) continue;
        if (!this.bwd[(i + 1) * S + ns]) continue;
        cur[i] = v;
        dfs(i + 1, ns);
        if (out.length >= limit) return;
      }
    };
    dfs(0, 0);
    return out;
  }
}

// ------------------------------------------------------------- solver

class Solver {
  p: Puzzle;
  W: number;
  H: number;
  rows: LineSolver[];
  cols: LineSolver[];
  nodes = 0;
  nodeBudget: number;

  constructor(p: Puzzle) {
    this.p = p;
    this.W = p.width;
    this.H = p.height;
    this.rows = p.rows.map((c) => new LineSolver(p.width, c));
    this.cols = p.cols.map((c) => new LineSolver(p.height, c));
    // Work budget by puzzle size: deterministic, counted in nodes.
    // The 60-70-side puzzles leave ~4,000 cells unknown after line
    // solving and no depth-first search settles them in budget (the
    // kit's own search does not either), so their budget is small:
    // spending the whole wall on them would time the run out and
    // score nothing, while the smaller puzzles are winnable.
    const cells = p.width * p.height;
    this.nodeBudget = cells <= 800 ? 4000 : cells <= 2000 ? 8000 : 300;
  }

  unknowns(grid: Int8Array): number {
    let u = 0;
    for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) u++;
    return u;
  }

  // Line solving to a fixed point. Mutates grid. False = contradiction.
  // seedRows/seedCols limit the first lines analysed: a grid already
  // at a fixed point only needs the lines touched by the last change.
  // With no seed, every line is analysed (the root call).
  // workLimit caps the lines analysed (probe trials only): hitting it
  // answers true with the grid only partly propagated, which a trial
  // may safely treat as "no contradiction found".
  propagate(grid: Int8Array, seedRows?: number[], seedCols?: number[], workLimit?: number): boolean {
    const W = this.W;
    const H = this.H;
    const qIsRow: boolean[] = [];
    const qIdx: number[] = [];
    const inRow = new Uint8Array(H);
    const inCol = new Uint8Array(W);
    const rows0 = seedRows ?? Array.from({ length: H }, (_, i) => i);
    const cols0 = seedCols ?? Array.from({ length: W }, (_, i) => i);
    for (const y of rows0) { qIsRow.push(true); qIdx.push(y); inRow[y] = 1; }
    for (const x of cols0) { qIsRow.push(false); qIdx.push(x); inCol[x] = 1; }
    let head = 0;
    let worked = 0;
    while (head < qIsRow.length) {
      if (workLimit !== undefined && worked >= workLimit) return true;
      const isRow = qIsRow[head]!;
      const idx = qIdx[head]!;
      head++;
      worked++;
      if (isRow) inRow[idx] = 0; else inCol[idx] = 0;
      if (isRow) {
        const ls = this.rows[idx]!;
        const vals = ls.vals;
        for (let x = 0; x < W; x++) vals[x] = grid[idx * W + x]!;
        if (!ls.analyze(vals)) return false;
        for (let x = 0; x < W; x++) {
          const f = ls.forced[x]!;
          if (f === UNKNOWN) continue;
          const pos = idx * W + x;
          const cur = grid[pos]!;
          if (cur === UNKNOWN) {
            grid[pos] = f;
            if (!inCol[x]) { inCol[x] = 1; qIsRow.push(false); qIdx.push(x); }
          } else if (cur !== f) {
            return false;
          }
        }
      } else {
        const ls = this.cols[idx]!;
        const vals = ls.vals;
        for (let y = 0; y < H; y++) vals[y] = grid[y * W + idx]!;
        if (!ls.analyze(vals)) return false;
        for (let y = 0; y < H; y++) {
          const f = ls.forced[y]!;
          if (f === UNKNOWN) continue;
          const pos = y * W + idx;
          const cur = grid[pos]!;
          if (cur === UNKNOWN) {
            grid[pos] = f;
            if (!inRow[y]) { inRow[y] = 1; qIsRow.push(true); qIdx.push(y); }
          } else if (cur !== f) {
            return false;
          }
        }
      }
    }
    return true;
  }

  // Probing: try every unknown cell both ways (line solving only);
  // a value that contradicts is ruled out and the other is forced.
  // Trials propagate only from the tried cell's row and column, so
  // each is cheap; the pass repeats until nothing new is forced.
  // Mutates grid. False = contradiction.
  probe(grid: Int8Array): boolean {
    const W = this.W;
    let changed = true;
    while (changed) {
      changed = false;
      const unkAtStart = this.unknowns(grid);
      let assigned = 0;
      for (let pos = 0; pos < grid.length; pos++) {
        if (grid[pos] !== UNKNOWN) continue;
        const y = Math.floor(pos / W);
        const x = pos % W;
        let forcedVal = UNKNOWN;
        for (const v of [FILLED, EMPTY]) {
          const trial = grid.slice();
          trial[pos] = v;
          if (!this.propagate(trial, [y], [x])) { forcedVal = v === FILLED ? EMPTY : FILLED; break; }
        }
        if (forcedVal !== UNKNOWN) {
          grid[pos] = forcedVal;
          if (!this.propagate(grid, [y], [x])) return false;
          changed = true;
          assigned++;
        }
        if (this.nodes > this.nodeBudget) return true;
      }
      // A pass that settles almost nothing is not worth repeating:
      // the next pass would re-try every remaining cell for the same.
      if (assigned < Math.max(5, Math.floor(unkAtStart / 100))) return true;
    }
    return true;
  }

  // Depth-first search. Returns a solved grid, or null.
  // seedRows/seedCols: lines the last change touched (root: none = all).
  dfs(grid: Int8Array, seedRows?: number[], seedCols?: number[], depth = 0): Int8Array | null {
    this.nodes++;
    if (this.nodes > this.nodeBudget) return null;
    if (!this.propagate(grid, seedRows, seedCols)) return null;
    if (this.unknowns(grid) === 0) return verify(grid, this.p) ? grid : null;
    // Probe at the root only: it often settles the puzzle outright
    // and makes the search below it trivial. Probing deeper nodes
    // costs more than the search it saves.
    if (depth === 0) {
      if (!this.probe(grid)) return null;
      if (this.unknowns(grid) === 0) return verify(grid, this.p) ? grid : null;
    }

    // Branch on the line with the fewest placements (> 1), counted
    // exactly (capped). A line with only a few placements is branched
    // by enumerating them; otherwise branch on the unknown cell of
    // that line whose filled probability is closest to a half, trying
    // its likelier value first.
    const W = this.W;
    const H = this.H;
    let bestIsRow = true;
    let bestIdx = -1;
    let bestCount = Number.POSITIVE_INFINITY;
    let bestVals: Int8Array | null = null;
    for (let y = 0; y < H; y++) {
      const ls = this.rows[y]!;
      const vals = ls.vals;
      let unk = 0;
      for (let x = 0; x < W; x++) { vals[x] = grid[y * W + x]!; if (vals[x] === UNKNOWN) unk++; }
      if (!unk) continue;
      if (!ls.analyze(vals)) return null;
      const c = ls.countFromFwd(4096);
      if (c > 1 && c < bestCount) {
        bestIsRow = true; bestIdx = y; bestCount = c; bestVals = vals.slice();
        if (c === 2) break;
      }
    }
    if (bestCount !== 2) {
      for (let x = 0; x < W; x++) {
        const ls = this.cols[x]!;
        const vals = ls.vals;
        let unk = 0;
        for (let y = 0; y < H; y++) { vals[y] = grid[y * W + x]!; if (vals[y] === UNKNOWN) unk++; }
        if (!unk) continue;
        if (!ls.analyze(vals)) return null;
        const c = ls.countFromFwd(4096);
        if (c > 1 && c < bestCount) {
          bestIsRow = false; bestIdx = x; bestCount = c; bestVals = vals.slice();
          if (c === 2) break;
        }
      }
    }
    if (bestIdx < 0 || bestVals === null) return null;
    const ls = bestIsRow ? this.rows[bestIdx]! : this.cols[bestIdx]!;
    const totalPlacements = bestCount;
    if (totalPlacements <= 48 && totalPlacements > 1) {
      const placements = ls.enumerate(bestVals, 48);
      for (const pl of placements) {
        const child = grid.slice();
        const changedCols: number[] = [];
        const changedRows: number[] = [];
        if (bestIsRow) {
          for (let x = 0; x < W; x++) {
            if (child[bestIdx * W + x] !== pl[x]!) changedCols.push(x);
            child[bestIdx * W + x] = pl[x]!;
          }
          changedRows.push(bestIdx);
        } else {
          for (let y = 0; y < H; y++) {
            if (child[y * W + bestIdx] !== pl[y]!) changedRows.push(y);
            child[y * W + bestIdx] = pl[y]!;
          }
          changedCols.push(bestIdx);
        }
        const res = this.dfs(child, changedRows, changedCols, depth + 1);
        if (res) return res;
        if (this.nodes > this.nodeBudget) return null;
      }
      return null;
    }

    // Binary branch on the most balanced unknown cell of the line.
    const probs = ls.cellProbs(bestVals);
    let cellPos = -1;
    let cellProb = 0.5;
    let bestDist = Number.POSITIVE_INFINITY;
    for (let i = 0; i < probs.length; i++) {
      const pr = probs[i]!;
      if (pr < 0) continue;
      const d = Math.abs(pr - 0.5);
      if (d < bestDist) { bestDist = d; cellPos = i; cellProb = pr; }
    }
    if (cellPos < 0) return null;
    const pos = bestIsRow ? bestIdx * W + cellPos : cellPos * W + bestIdx;
    const cy = Math.floor(pos / W);
    const cx = pos % W;
    const first = cellProb >= 0.5 ? FILLED : EMPTY;
    for (const v of [first, first === FILLED ? EMPTY : FILLED]) {
      const child = grid.slice();
      child[pos] = v;
      const res = this.dfs(child, [cy], [cx], depth + 1);
      if (res) return res;
      if (this.nodes > this.nodeBudget) return null;
    }
    return null;
  }

  solve(): Int8Array {
    const grid = new Int8Array(this.W * this.H).fill(UNKNOWN);
    const solved = this.dfs(grid);
    if (solved) return solved;
    // Best effort: line-solve only, unknowns left empty (valid format).
    const partial = new Int8Array(this.W * this.H).fill(UNKNOWN);
    this.propagate(partial);
    const out = new Int8Array(this.W * this.H);
    for (let i = 0; i < partial.length; i++) out[i] = partial[i] === FILLED ? FILLED : EMPTY;
    return out;
  }
}

// ---------------------------------------------------------------- main

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
for (const id of readdirSync(I).sort()) {
  const text = readFileSync(join(I, id, 'puzzle.txt'), 'utf8');
  const puzzle = parsePuzzle(text);
  const solver = new Solver(puzzle);
  const grid = solver.solve();
  const lines: string[] = [];
  for (let y = 0; y < puzzle.height; y++) {
    let row = '';
    for (let x = 0; x < puzzle.width; x++) row += grid[y * puzzle.width + x] === FILLED ? '#' : '.';
    lines.push(row);
  }
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), lines.join('\n') + '\n');
}
