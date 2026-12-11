// Chapter 7 (Concurrency): pure helpers on top of the Lock Step machine in threads.js. No DOM.
// Tested in test/conc.test.js.
//   - final values: every value a shared variable can end with when two threads update it (activity 7.1)
//   - reachability: explore every reachable state once, to prove a program can or cannot deadlock (dining
//     philosophers, activity 7.2), and how many threads can be in a marked step at the same time
//   - resource-allocation graphs with one instance of each resource: deadlock if and only if there is a cycle
//     (activity 7.3; Silberschatz, Operating System Concepts, 10th ed., section 8.3.2)
import { initState, step, runnable, ending, explore, currentOp, isDone } from './threads.js';

function ccRng(seed) {
  let a = (seed * 2654435761) >>> 0;
  const r = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  r.int = (lo, hi) => lo + Math.floor(r() * (hi - lo + 1));
  r.pick = (arr) => arr[Math.floor(r() * arr.length)];
  r.shuffle = (arr) => { const b = arr.slice(); for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; } return b; };
  return r;
}

/** n choose k. Two threads of a and b steps can be interleaved in ccChoose(a + b, a) ways. */
export function ccChoose(n, k) {
  let r = 1;
  for (let i = 1; i <= k; i++) r = (r * (n - k + i)) / i;
  return Math.round(r);
}

// ---------------------------------------------------------------- final values (activity 7.1)
// An update is { kind: 'add' | 'mul', n }. Each one is the line "x = x + n" (or "x = x * n"), which the CPU runs
// as three steps: load x into a register, change the register, store it back.
export const ccUpdateText = (u) => (u.kind === 'mul' ? `x = x * ${u.n}` : u.n < 0 ? `x = x − ${-u.n}` : `x = x + ${u.n}`);
export function ccValuesProgram(spec) {
  const lineOf = (u) => ({ text: ccUpdateText(u), ops: [
    { op: 'load', reg: 'r', var: 'x', text: 'r = x' },
    u.kind === 'mul' ? { op: 'muli', reg: 'r', n: u.n, text: `r = r * ${u.n}` } : { op: 'addi', reg: 'r', n: u.n, text: `r = r ${u.n < 0 ? '−' : '+'} ${Math.abs(u.n)}` },
    { op: 'store', reg: 'r', var: 'x', text: 'x = r' }] });
  return { init: { vars: { x: spec.x0 } }, threads: spec.threads.map((ups, i) => ({ name: `Thread ${i + 1}`, lines: ups.map(lineOf) })) };
}
/** Every final value of x over every ordering, with how many orderings give each. */
export function ccFinalValues(spec) {
  const level = { build: () => ccValuesProgram(spec), outcome: (s) => ({ key: `x${s.vars.x}`, good: true, label: String(s.vars.x) }) };
  const st = explore(level);
  const byValue = {};
  for (const o of st.outcomes) byValue[Number(o.key.slice(1))] = o.count;
  return { values: Object.keys(byValue).map(Number).sort((a, b) => a - b), byValue, total: st.total };
}
/** What you would get running the threads one after the other (no interleaving), in either order. */
export function ccSerialValues(spec) {
  const apply = (x, u) => (u.kind === 'mul' ? x * u.n : x + u.n);
  const run = (order) => order.reduce((x, t) => spec.threads[t].reduce(apply, x), spec.x0);
  return [...new Set([run([0, 1]), run([1, 0])])].sort((a, b) => a - b);
}

const CC_VALUE_TEMPLATES = [
  (r) => { const a = r.int(1, 3); let b = r.int(1, 4); if (b === a) b++; return { x0: r.int(0, 3), threads: [[{ kind: 'add', n: a }], [{ kind: 'add', n: b }]] }; },
  (r) => ({ x0: r.int(1, 3), threads: [[{ kind: 'add', n: r.int(1, 3) }], [{ kind: 'mul', n: r.int(2, 3) }]] }),
  (r) => ({ x0: 0, threads: [[{ kind: 'add', n: 1 }, { kind: 'add', n: 1 }], [{ kind: 'add', n: r.int(1, 2) }]] }),
  (r) => ({ x0: r.int(1, 2), threads: [[{ kind: 'mul', n: 2 }], [{ kind: 'mul', n: 3 }]] }),
  (r) => ({ x0: r.int(4, 8), threads: [[{ kind: 'add', n: r.int(1, 3) }], [{ kind: 'add', n: -r.int(1, 3) }]] }),
];
/** A "what can x end up as?" question: the program, the true set of values, and 5–6 values to choose from. */
export function ccMakeValuesQuestion(seed) {
  const r = ccRng(seed);
  const spec = CC_VALUE_TEMPLATES[(seed - 1) % CC_VALUE_TEMPLATES.length](r);
  const fv = ccFinalValues(spec);
  const possible = new Set(fv.values);
  // wrong choices close to the real ones: the start value, one past the largest, and neighbours
  const pool = [spec.x0, ...fv.values.flatMap((v) => [v - 1, v + 1]), Math.max(...fv.values) + 2].filter((v) => !possible.has(v) && v >= 0);
  const wrong = r.shuffle([...new Set(pool)]).slice(0, Math.max(2, 6 - fv.values.length));
  return { seed, spec, ...fv, serial: ccSerialValues(spec), choices: [...fv.values, ...wrong].sort((a, b) => a - b) };
}

// ---------------------------------------------------------------- reachability (activity 7.2)
const ccKey = (s) => JSON.stringify([s.pcs, s.locks, s.sems, s.vars, s.buf]);
/**
 * Visit every reachable state of a program once (breadth first). Returns whether a deadlock is reachable, the
 * shortest schedule that reaches one, and the most threads that are ever at a step marked { mark: true } at the
 * same time (with a schedule that gets there).
 */
export function ccReach(program, limit = 200000) {
  const start = initState(program);
  const seen = new Set([ccKey(start)]);
  let queue = [start], states = 0, deadlock = null, finished = false, most = { n: -1, state: null };
  while (queue.length) {
    const next = [];
    for (const s of queue) {
      states++;
      if (states > limit) throw new Error('too many states');
      const marked = s.th.filter((_, t) => !isDone(s, t) && currentOp(s, t).mark).length;
      if (marked > most.n) most = { n: marked, state: s };
      const e = ending(s);
      if (e) { if (e.end === 'deadlock' && !deadlock) deadlock = s; if (e.end === 'done') finished = true; continue; }
      for (const t of runnable(s)) {
        const n = step(s, t), k = ccKey(n);
        if (!seen.has(k)) { seen.add(k); next.push(n); }
      }
    }
    queue = next;
  }
  return { states, canDeadlock: !!deadlock, deadlockState: deadlock, deadlockSchedule: deadlock ? deadlock.history : null, finished, mostMarked: most.n, mostState: most.state };
}

export const CC_PHIL_STRATEGIES = [
  { id: 'left', label: 'Everyone picks up the left fork, then the right fork' },
  { id: 'last', label: 'The last philosopher picks up the right fork first; everyone else left first' },
  { id: 'seats', label: 'A waiter lets at most 4 of the 5 sit down at once (a semaphore that starts at 4)' },
  { id: 'one', label: 'One big lock around eating: only one philosopher eats at a time' },
];
/** The dining philosophers as a Lock Step program. Philosopher i uses forks i (left) and i+1 (right), mod n. */
export function ccPhilosophers(n, strategy) {
  const fork = (i) => `fork ${((i % n) + n) % n}`;
  const threads = Array.from({ length: n }, (_, i) => {
    let [a, b] = [fork(i), fork(i + 1)];
    if (strategy === 'last' && i === n - 1) [a, b] = [b, a];
    const one = (op) => ({ text: op.text, ops: [op] });
    const lines = [
      one({ op: 'lock', l: a, text: `pick up ${a}` }), one({ op: 'lock', l: b, text: `pick up ${b}` }),
      one({ op: 'work', mark: true, text: 'eat' }),
      one({ op: 'unlock', l: b, text: `put down ${b}` }), one({ op: 'unlock', l: a, text: `put down ${a}` }),
    ];
    if (strategy === 'seats') { lines.unshift(one({ op: 'wait', s: 'seats', text: 'wait(seats)' })); lines.push(one({ op: 'signal', s: 'seats', text: 'signal(seats)' })); }
    if (strategy === 'one') { lines.unshift(one({ op: 'lock', l: 'table', text: 'lock(table)' })); lines.push(one({ op: 'unlock', l: 'table', text: 'unlock(table)' })); }
    return { name: `Philosopher ${i + 1}`, lines };
  });
  const locks = Array.from({ length: n }, (_, i) => fork(i));
  if (strategy === 'one') locks.push('table');
  return { init: { locks, sems: strategy === 'seats' ? { seats: n - 1 } : {} }, threads };
}
/** Who holds each fork in a state: { 'fork 0': philosopher index or null, ... }. */
export const ccForkHolders = (s) => Object.fromEntries(Object.entries(s.locks).filter(([k]) => k.startsWith('fork')));

// ---------------------------------------------------------------- resource-allocation graphs (activity 7.3)
// g = { procs: ['P1', ...], res: ['R1', ...], holds: { R1: 'P2' | null }, wants: { P1: 'R3' | null } }, one instance
// of each resource. A process waiting for a resource waits for its holder, so each process waits for at most one
// other: follow the chain, and a deadlock is a chain that comes back to where it started.
export function ccRagCycle(g) {
  const waitsFor = (p) => { const r = g.wants[p]; return r ? g.holds[r] || null : null; };
  for (const p0 of g.procs) {
    const path = [];
    let p = p0;
    while (p && !path.includes(p)) { path.push(p); p = waitsFor(p); }
    if (p && p === p0) return path; // back to the start: p0 is on a cycle
  }
  return null;
}
/** Processes that can never run again: the cycle, plus anyone waiting (directly or not) on a process in it. */
export function ccRagStuck(g) {
  const cyc = ccRagCycle(g);
  if (!cyc) return [];
  const stuck = new Set(cyc);
  let grew = true;
  while (grew) {
    grew = false;
    for (const p of g.procs) { const r = g.wants[p], h = r && g.holds[r]; if (!stuck.has(p) && h && stuck.has(h)) { stuck.add(p); grew = true; } }
  }
  return g.procs.filter((p) => stuck.has(p));
}
/** A random graph; about half have a deadlock. Every request is for a resource someone else holds. */
export function ccMakeRag(seed) {
  const r = ccRng(seed), wantDeadlock = r() < 0.5;
  for (let tries = 0; tries < 200; tries++) {
    const np = r.int(3, 4), nr = r.int(3, 4);
    const procs = Array.from({ length: np }, (_, i) => `P${i + 1}`), res = Array.from({ length: nr }, (_, i) => `R${i + 1}`);
    const holds = Object.fromEntries(res.map((x) => [x, r() < 0.85 ? r.pick(procs) : null]));
    const wants = Object.fromEntries(procs.map((p) => {
      const options = res.filter((x) => holds[x] && holds[x] !== p);
      return [p, options.length && r() < 0.75 ? r.pick(options) : null];
    }));
    const g = { procs, res, holds, wants };
    const edges = Object.values(wants).filter(Boolean).length;
    if (edges >= 2 && !!ccRagCycle(g) === wantDeadlock) return { seed, ...g, cycle: ccRagCycle(g), stuck: ccRagStuck(g) };
  }
  throw new Error(`no graph for seed ${seed}`);
}
