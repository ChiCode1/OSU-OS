// CPU Rush: the scheduling game. Pure rules, no DOM. Tested in test/arcade.test.js.
//
// The player is the scheduler during a "shift". Programs arrive in real time; the player drags them onto
// CPU cores. Underneath it is the same engine (createSim) that runs every algorithm, so the player and
// FCFS/SJF/SRTF/RR/... are judged by exactly the same rules and the same score function.
//
// Who is happy:
//   app   (interactive, e.g. Chat): every CPU burst must start within `patience` units of becoming ready.
//         That is the textbook response time, measured per burst (engine `latencies`).
//   io    (e.g. Photos): CPU, disk, CPU... Same patience rule for each CPU burst.
//   batch (e.g. Build): must finish by its `deadline` (an absolute time).
// An unhappy program costs a life. Three lives per shift.
import { createSim, runAlgorithm } from '../engine.js';

export const LIVES = 3;
export const POINTS = 100;      // per happy program; VIP programs count double
export const COMBO_BONUS = 20;  // extra points per happy program in an unbroken streak (2nd in a row +20, 3rd +40, ...)

export const KIND_INFO = {
  app: { label: 'App', rule: 'Interactive. Start it within its patience or the user gives up on you.' },
  io: { label: 'Disk', rule: 'Uses the CPU, then the disk, then the CPU again. Each CPU turn must start within its patience.' },
  batch: { label: 'Batch', rule: 'Background job. Long, but patient: it only has to finish by its deadline.' },
};

const NAMES = {
  app: ['Chat', 'Editor', 'Browser', 'Music', 'Terminal', 'Maps', 'Mail', 'Notes', 'Calendar', 'Camera', 'Clock', 'Search'],
  io: ['Photos', 'Sync', 'Download', 'Scanner', 'Stream', 'Upload'],
  batch: ['Build', 'Backup', 'Render', 'Update', 'Indexer', 'Compress', 'Antivirus', 'Export'],
};

/** Small seeded random generator (mulberry32), so a shift is the same every time it is played. */
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Build a shift's workload from its recipe. Deterministic for a given seed.
 * Returns program records: {id, kind, arrival, bursts, priority, vip, patience?, deadline?}.
 */
export function makeWorkload(w, seed) {
  const r = rng(seed);
  const int = (lo, hi) => lo + Math.floor(r() * (hi - lo + 1));
  const used = {};
  const name = (kind) => {
    const list = NAMES[kind];
    const base = list[int(0, list.length - 1)];
    used[base] = (used[base] || 0) + 1;
    return used[base] === 1 ? base : `${base} ${used[base]}`;
  };
  const draft = [];
  for (let i = 0; i < w.count; i++) {
    const roll = r();
    const kind = roll < w.mix.app ? 'app' : roll < w.mix.app + w.mix.io ? 'io' : 'batch';
    const vip = !!w.vip && r() < w.vip;
    let bursts;
    if (kind === 'app') bursts = [int(...w.appBurst)];
    else if (kind === 'io') bursts = [int(1, 2), int(...w.ioWait), int(1, 2)];
    else bursts = [int(...w.batchBurst)];
    draft.push({ kind, vip, bursts, gap: r() ** 3 }); // cubed: mostly short gaps, a few long lulls, so programs arrive in bursts
  }
  // Space the arrivals so the CPU would be busy about `load` of the time: busy enough to need good
  // choices, never so overloaded that no scheduler could keep up. Random gaps keep the traffic bursty.
  const cpu = draft.reduce((s, d) => s + d.bursts.filter((_, k) => k % 2 === 0).reduce((a, b) => a + b, 0), 0);
  const span = cpu / (w.cores || 1) / w.load;
  const gapSum = draft.slice(0, -1).reduce((s, d) => s + d.gap, 0) || 1;
  const out = [];
  let t = 0;
  draft.forEach((d, i) => {
    const arrival = Math.round(t);
    const p = { id: name(d.kind), kind: d.kind, arrival, bursts: d.bursts, priority: d.vip ? 1 : 3, vip: d.vip };
    if (d.kind === 'batch') p.deadline = arrival + d.bursts[0] + w.slack;
    else p.patience = d.vip ? Math.max(1, w.patience - 1) : w.patience;
    out.push(p);
    t += (d.gap / gapSum) * span;
  });
  return out;
}

/**
 * The shifts, in order. Each one adds one idea. `allowed` lists the algorithms shown in the end-of-shift
 * replay: only ones the player could imitate under that shift's rules (tested), so matching the best of
 * them is always possible.
 */
export const SHIFTS = [
  { id: 'r1', title: 'First Shift', seed: 50, cores: 1, preempt: false, quantum: null, contextSwitch: 0,
    work: { count: 9, load: 0.8, mix: { app: 0.6, io: 0, batch: 0.4 }, appBurst: [1, 2], batchBurst: [5, 8], patience: 4, slack: 14 },
    allowed: ['fcfs', 'sjf'],
    rule: 'One CPU core. Drag a program onto the core, or click it, to run it. Once it starts, it runs until it is done.',
    lesson: 'Short jobs first keeps the most people happy. A long batch job at the front makes every quick app behind it wait: the convoy effect. Shortest Job First (SJF) avoids it.' },
  { id: 'r2', title: 'Rush Hour', seed: 20, cores: 1, preempt: false, quantum: null, contextSwitch: 0,
    work: { count: 11, load: 0.8, mix: { app: 0.6, io: 0, batch: 0.4 }, appBurst: [1, 3], batchBurst: [5, 9], patience: 5, slack: 24 },
    allowed: ['fcfs', 'sjf'],
    rule: 'Same rules, more traffic. Watch the Arriving lane: starting a long job right before a burst of apps is costly.',
    lesson: 'Batch jobs have slack; apps do not. Fit the long jobs into quiet moments and keep an eye on their deadlines. Pure SJF can leave a long job waiting too long; that is starvation.' },
  { id: 'r3', title: 'Cut the Line', seed: 49, cores: 1, preempt: true, quantum: null, contextSwitch: 0,
    work: { count: 11, load: 0.8, mix: { app: 0.55, io: 0, batch: 0.45 }, appBurst: [1, 2], batchBurst: [6, 9], patience: 2, slack: 14 },
    allowed: ['fcfs', 'sjf', 'srtf', 'rr', 'mlfq'],
    rule: 'New: preemption. Drop a program onto a busy core to swap it in. The one you bumped goes back to the queue and keeps its progress.',
    lesson: 'Preemption lets you answer a new app right away instead of waiting for a long job to finish. Shortest Remaining Time First (SRTF) preempts whenever something shorter arrives.' },
  { id: 'r4', title: 'Time Slices', seed: 151, cores: 1, preempt: false, quantum: 2, contextSwitch: 0,
    work: { count: 11, load: 0.8, mix: { app: 0.5, io: 0, batch: 0.5 }, appBurst: [1, 3], batchBurst: [5, 8], patience: 3, slack: 20 },
    allowed: ['fcfs', 'sjf', 'rr'],
    rule: 'New: a timer. After 2 units on the core, a program is sent to the back of the queue and the core waits for you. No manual preemption.',
    lesson: 'The timer (the quantum) stops any one job from hogging the CPU. Round Robin takes turns in queue order; you can do better by choosing who gets the next slice.' },
  { id: 'r5', title: 'Disk Trips', seed: 13, cores: 1, preempt: true, quantum: null, contextSwitch: 0, mode: 'rule',
    work: { count: 11, load: 0.8, mix: { app: 0.35, io: 0.35, batch: 0.3 }, appBurst: [1, 2], ioWait: [3, 6], batchBurst: [5, 8], patience: 3, slack: 16 },
    allowed: ['fcfs', 'sjf', 'srtf', 'rr', 'mlfq'],
    rule: 'New: disk programs. They use the CPU briefly, then wait on the disk (and do not need the CPU), then come back for another turn.',
    lesson: 'Start disk programs early: while they wait on the disk, the CPU can run something else. Keeping the CPU and the disk busy at the same time is how an OS gets more done.' },
  { id: 'r6', title: 'VIP Lane', seed: 46, cores: 1, preempt: true, quantum: null, contextSwitch: 0, mode: 'rule',
    work: { count: 12, load: 0.8, mix: { app: 0.5, io: 0.15, batch: 0.35 }, appBurst: [1, 2], ioWait: [3, 5], batchBurst: [5, 8], patience: 4, slack: 16, vip: 0.35 },
    allowed: ['fcfs', 'sjf', 'srtf', 'priority', 'priority-p', 'rr', 'mlfq'],
    rule: 'New: VIP programs (★). They are worth double and have one unit less patience.',
    lesson: 'Priority scheduling serves important work first. But serving only VIPs can leave everyone else waiting forever, which is why real systems raise a program\'s priority the longer it waits (aging).' },
  { id: 'r7', title: 'Second Core', seed: 6, cores: 2, preempt: true, quantum: null, contextSwitch: 0, mode: 'rule',
    work: { count: 18, cores: 2, load: 0.8, mix: { app: 0.5, io: 0.15, batch: 0.35 }, appBurst: [1, 3], ioWait: [3, 5], batchBurst: [6, 10], patience: 3, slack: 14, vip: 0.2 },
    allowed: ['fcfs', 'sjf', 'srtf', 'priority', 'priority-p', 'rr', 'mlfq'],
    rule: 'New: two cores. Two programs can run at the same moment. Traffic doubles to match.',
    lesson: 'With more cores, the scheduler also decides where things run. A common trick: let one core grind through long jobs while the other stays free for quick apps.' },
  { id: 'r8', title: 'Switching Costs', seed: 5, cores: 2, preempt: true, quantum: null, contextSwitch: 1, mode: 'rule',
    work: { count: 18, cores: 2, load: 0.8, mix: { app: 0.45, io: 0.2, batch: 0.35 }, appBurst: [1, 3], ioWait: [3, 5], batchBurst: [5, 9], patience: 4, slack: 16, vip: 0.25 },
    allowed: ['fcfs', 'sjf', 'srtf', 'priority', 'priority-p', 'rr', 'mlfq'],
    rule: 'New: context switches cost 1 unit. Loading a different program onto a core takes a moment before it runs, so every swap has a price.',
    lesson: 'Real switches cost time: saving registers, loading the next program\'s state, cold caches. Preempt when it clearly pays off, not on every whim.' },
];

/** The process list and engine config for a shift (what both the player and the algorithms run on). */
export function shiftSetup(shift) {
  const programs = makeWorkload(shift.work, shift.seed);
  const config = { cores: shift.cores, contextSwitch: shift.contextSwitch, quantum: shift.quantum || 3, mlfqQuanta: [2, 4], showPriority: !!shift.work.vip };
  const policy = { id: 'player', name: 'You', preemptive: shift.preempt, quantum: shift.quantum || null };
  return { programs, config, policy };
}

/** Is this program's outcome a happy one? (row from engine summarize()) */
export function isHappy(prog, row) {
  if (prog.kind === 'batch') return row.completion <= prog.deadline;
  return row.latencies.every((l) => l <= prog.patience);
}

/**
 * Score a finished run. The same function scores the player and every algorithm.
 * Programs are counted in completion order (ties in table order) so streaks are well defined.
 */
export function scoreRun(programs, result) { return scoreRows(programs, result.rows); }

/**
 * Score so far, mid-shift, from the programs that have finished. Uses the same rules as scoreRun and is
 * consistent with it: later completions never reorder earlier ones (tested).
 */
export function liveScore(programs, sim) {
  const rows = programs.map((p) => sim.byId(p.id)).filter((p) => p.status === 'done').map((p) => ({ id: p.id, completion: p.completion, latencies: p.latencies }));
  return scoreRows(programs, rows);
}

function scoreRows(programs, rows) {
  const rowOf = new Map(rows.map((r) => [r.id, r]));
  const order = programs.map((p, idx) => ({ p, idx, row: rowOf.get(p.id) })).filter((x) => x.row).sort((a, b) => a.row.completion - b.row.completion || a.idx - b.idx);
  let score = 0, streak = 0, bestStreak = 0, lost = 0;
  const per = order.map(({ p, row }) => {
    const happy = isHappy(p, row);
    let points = 0;
    if (happy) { streak++; points = POINTS * (p.vip ? 2 : 1) + COMBO_BONUS * (streak - 1); bestStreak = Math.max(bestStreak, streak); }
    else { streak = 0; lost++; }
    score += points;
    return { id: p.id, happy, points, worstLatency: row.latencies.length ? Math.max(...row.latencies) : null, completion: row.completion };
  });
  return { score, lost, lives: Math.max(0, LIVES - lost), failed: lost >= LIVES, bestStreak, streak, per };
}

/**
 * Programs that are now certain to end unhappy, given the state at an open boundary (after this boundary's
 * decisions). Used to take a life the moment it is lost. Agrees with scoreRun on the finished run (tested):
 * - a ready program whose current burst has not started cannot start before t+1;
 * - a program loading onto a core starts after its switch;
 * - a batch job not finished at its deadline instant finishes after it.
 */
export function doomedNow(sim, programs) {
  const t = sim.time, out = [];
  const switching = new Map(sim.cores.filter((c) => c.pid !== null && c.switchLeft > 0).map((c) => [c.pid, c.switchLeft]));
  for (const prog of programs) {
    const p = sim.byId(prog.id);
    if (p.status === 'done') continue;
    if (prog.kind === 'batch') { if (t >= prog.deadline) out.push(prog.id); continue; }
    if (p.burstStarted || (p.status !== 'ready' && p.status !== 'running')) continue;
    const earliest = p.status === 'ready' ? t + 1 : t + (switching.get(p.id) || 0);
    if (earliest - p.burstReadyAt > prog.patience) out.push(prog.id);
  }
  return out;
}

/** Score every allowed algorithm on the shift (for the end-of-shift replay). */
export function rivals(shift) {
  const { programs, config } = shiftSetup(shift);
  const procs = programs.map(({ id, arrival, bursts, priority }) => ({ id, arrival, bursts, priority }));
  return shift.allowed.map((id) => {
    const res = runAlgorithm(procs, config, id);
    return { id, res, ...scoreRun(programs, res) };
  });
}

/**
 * Stars. Playing by hand: 1 = survive, 2 = beat FCFS, 3 = match or beat the best allowed algorithm.
 * Writing a rule (mode 'rule'), where copying SJF is one click: 1 = survive, 2 = match the best algorithm,
 * 3 = beat every algorithm. Both top marks are reachable on every shift (tested).
 */
export function starsFor(run, rivalList, mode = 'hand') {
  if (run.failed) return 0;
  const fcfs = rivalList.find((r) => r.id === 'fcfs').score;
  const best = Math.max(...rivalList.map((r) => r.score));
  if (mode === 'rule') return run.score > best ? 3 : run.score >= best ? 2 : 1;
  return run.score >= best ? 3 : run.score > fcfs ? 2 : 1;
}

/** A fresh player simulation for a shift. */
export function startShift(shift) {
  const { programs, config, policy } = shiftSetup(shift);
  const procs = programs.map(({ id, arrival, bursts, priority }) => ({ id, arrival, bursts, priority }));
  return { programs, sim: createSim(procs, config, policy) };
}


// ---------------------------------------------------------------- write-a-rule shifts
// From shift 5 on, the player designs the scheduler instead of clicking: a rule built from sort keys, an
// optional swap (preemption) and an optional time slice. The rule compiles to an ordinary engine policy and
// runs through autoDecide(), exactly like FCFS or SJF, so "your rule" is an algorithm in every sense.

export const RULE_KEYS = {
  urgent: { label: 'has the least time to spare', short: 'least time to spare',
    help: 'For an app: patience left before it gives up. For a batch job: time to its deadline minus the work it still needs. Programs already served this turn go last.' },
  shortest: { label: 'needs the least CPU time', short: 'shortest', help: 'CPU units left in its current turn.' },
  queue: { label: 'has been in the queue longest', short: 'oldest in queue', help: 'First come, first served.' },
  vip: { label: 'is a VIP', short: 'VIP first', help: 'VIPs (priority 1) before everyone else (priority 3).' },
};
export const SLICES = [null, 2, 3, 4];

/** Turn a rule {keys:[..], swap, slice} into an engine policy for this shift. */
export function compileRule(rule, programs, shift) {
  const meta = new Map(programs.map((p) => [p.id, p]));
  const val = {
    urgent: (p, sim) => {
      const m = meta.get(p.id);
      if (m.kind === 'batch') return m.deadline - sim.time - p.remaining;
      return p.burstStarted ? 1000 : m.patience - (sim.time - p.burstReadyAt);
    },
    shortest: (p) => p.remaining,
    queue: (p) => p.seq,
    vip: (p) => p.priority,
  };
  const keys = rule.keys.filter(Boolean);
  if (!keys.length) throw new Error('A rule needs at least one thing to sort by.');
  const quantum = shift.quantum || rule.slice || null;
  return {
    id: 'rule', name: 'Your rule', full: describeRule(rule, shift), preemptive: !!(shift.preempt && rule.swap), quantum,
    keyLabel: 'rule', key: (p, sim) => keys.map((k) => val[k](p, sim)),
    keyText: (p, sim) => keys.map((k) => `${RULE_KEYS[k].short} ${val[k](p, sim)}`).join(', '),
  };
}

/** The rule in plain English. */
export function describeRule(rule, shift) {
  const keys = rule.keys.filter(Boolean);
  let s = `When a core is free, run the program that ${keys.map((k, i) => (i ? `then ${RULE_KEYS[k].label}` : RULE_KEYS[k].label)).join(', ')}.`;
  if (shift.preempt && rule.swap) s += ' If a waiting program beats a running one by this rule, swap it in.';
  const q = shift.quantum || rule.slice;
  if (q) s += ` Nobody runs more than ${q} units at a time.`;
  return s;
}

/**
 * If the rule is exactly a textbook algorithm, say which. Exact means the same decisions on any workload
 * (checked against the built-in policies in test/arcade.test.js). Trailing "oldest in queue" keys change
 * nothing without swapping, because ties already go to whoever has waited longest.
 */
export function textbookName(rule, shift) {
  let keys = rule.keys.filter(Boolean);
  const swap = !!(shift.preempt && rule.swap), q = shift.quantum || rule.slice || null;
  if (!swap) while (keys.length > 1 && keys[keys.length - 1] === 'queue') keys = keys.slice(0, -1);
  const k = keys.join(',');
  if (!q && !swap && k === 'queue') return { id: 'fcfs', name: 'First-Come, First-Served (FCFS)' };
  if (!q && !swap && k === 'shortest') return { id: 'sjf', name: 'Shortest Job First (SJF)' };
  if (!q && swap && k === 'shortest') return { id: 'srtf', name: 'Shortest Remaining Time First (SRTF)' };
  if (!q && !swap && k === 'vip') return { id: 'priority', name: 'Priority scheduling' };
  if (!q && swap && k === 'vip') return { id: 'priority-p', name: 'Preemptive priority scheduling' };
  if (q && !swap && k === 'queue') return { id: q === 3 ? 'rr' : null, name: `Round Robin with a time slice of ${q}` };
  if (keys[0] === 'urgent') return { id: null, name: 'Least slack first, a cousin of Earliest Deadline First (EDF), which real-time operating systems use' };
  return null;
}

/** Run a rule over a whole shift. */
export function runRule(shift, rule) {
  const { programs, config } = shiftSetup(shift);
  const sim = createSim(programs.map(({ id, arrival, bursts, priority }) => ({ id, arrival, bursts, priority })), config, compileRule(rule, programs, shift));
  while (!(sim.beginBoundary(), sim.isDone())) { sim.autoDecide(); sim.tick(); if (sim.time > 5000) throw new Error('rule did not finish'); }
  return { programs, sim };
}

// ---------------------------------------------------------------- explaining lost lives
const POLICY_NAMES = { fcfs: 'FCFS', sjf: 'SJF', srtf: 'SRTF', priority: 'Priority', 'priority-p': 'Priority (P)', rr: 'Round Robin', mlfq: 'MLFQ' };

/**
 * Why did each of these programs end unhappy? Works on a finished or unfinished player sim.
 * Each line says what the program needed, what actually happened, what kept it waiting, and what the best
 * algorithm did with the same program.
 */
export function explainLosses(programs, sim, ids, best) {
  const t = sim.time;
  const ran = (pid) => {
    const out = [];
    sim.gantt.forEach((row) => row.forEach((c, at) => { if (c && c.pid === pid && c.kind === 'run') out.push(at); }));
    return out.sort((a, b) => a - b);
  };
  const busyWith = (from, to, pid) => {
    const tally = new Map(); let idle = 0;
    for (let at = from; at < to; at++) sim.gantt.forEach((row) => {
      if (at >= row.length) return;
      const c = row[at];
      if (!c) { idle++; return; }
      if (c.pid !== pid) tally.set(c.pid, (tally.get(c.pid) || 0) + 1);
    });
    const units = (n) => `${n} unit${n > 1 ? 's' : ''}`;
    const all = [...tally.entries()].sort((a, b) => b[1] - a[1]);
    const top = all.slice(0, 3).map(([id, n]) => `${id} (${units(n)})`);
    const rest = all.slice(3); // name the biggest three, and count the rest so the units always add up
    if (rest.length) top.push(`${rest.length} other program${rest.length > 1 ? 's' : ''} (${units(rest.reduce((a, [, n]) => a + n, 0))})`);
    return { top, idle };
  };
  const bestRow = best ? new Map(best.res.rows.map((r) => [r.id, r])) : new Map();
  const bestName = best ? POLICY_NAMES[best.id] || best.id : '';
  return ids.map((id) => {
    const m = programs.find((p) => p.id === id), p = sim.byId(id), br = bestRow.get(id);
    if (m.kind === 'batch') {
      const end = p.completion ?? t;
      const { top, idle } = busyWith(m.arrival, end, id);
      let text = `${id} needed ${m.bursts[0]} units of CPU and had to finish by t=${m.deadline}. ${p.completion != null ? `It finished at t=${p.completion}.` : `At t=${t} it still was not done.`}`;
      if (top.length) text += ` Meanwhile the CPU ran ${top.join(', ')}.`;
      if (idle) text += ` A core also sat idle for ${idle} unit${idle > 1 ? 's' : ''}.`;
      if (br) text += ` ${bestName} finished it at t=${br.completion}${br.completion <= m.deadline ? ', on time' : ', also late'}.`;
      return { id, text };
    }
    // apps and disk programs: find the CPU turn that waited too long
    const cpu = m.bursts.filter((_, i) => i % 2 === 0), runs = ran(id);
    let k = p.latencies.findIndex((l) => l > m.patience), start, readyAt, waited;
    if (k >= 0) {
      start = runs[cpu.slice(0, k).reduce((a, b) => a + b, 0)];
      waited = p.latencies[k]; readyAt = start - waited;
    } else { // still waiting for this turn
      k = p.latencies.length; readyAt = p.burstReadyAt; start = null; waited = t - readyAt;
    }
    const turn = cpu.length > 1 ? (k === 0 ? 'its first turn' : 'its turn after the disk') : 'its turn';
    const { top, idle } = busyWith(readyAt, start ?? t, id);
    let text = `${id} was ready at t=${readyAt} and could wait ${m.patience} unit${m.patience > 1 ? 's' : ''} for ${turn}. It ${start != null ? `waited ${waited}` : `had waited ${waited} by t=${t}`}.`;
    if (top.length) text += ` The CPU was busy with ${top.join(', ')}.`;
    if (idle) text += ` A core sat idle for ${idle} unit${idle > 1 ? 's' : ''} while it waited.`;
    if (br && br.latencies[k] != null) text += ` ${bestName} made it wait ${br.latencies[k]}${br.latencies[k] <= m.patience ? ', within its patience' : ', also too long'}.`;
    return { id, text };
  });
}

// ---------------------------------------------------------------- the game's words, and real systems
/** Game terms and what they stand for in an operating system. */
export const TERMS = [
  ['App', 'An interactive process: someone is waiting on it, so response time matters.'],
  ['Patience', 'The longest acceptable response time: how long a process may sit ready before it gets the CPU.'],
  ['Batch job', 'A background process. Nobody watches it, but it has a deadline, so throughput and turnaround matter.'],
  ['Disk program', 'An I/O-bound process: short CPU bursts between long waits on a device.'],
  ['VIP', 'A process with a higher priority (on Unix, a lower nice value).'],
  ['Timer', 'The time quantum (time slice), enforced by a timer interrupt.'],
  ['Swap', 'Preemption: the kernel takes the CPU away from a running process.'],
  ['Loading', 'A context switch: saving one process\'s state and restoring another\'s.'],
  ['Lives and points', 'Game only. They stand in for users giving up on slow apps and missed deadlines.'],
];

/** Per shift: what real operating systems do about the idea it introduces. Kept to well-established facts. */
export const REAL_OS = {
  r1: 'Real schedulers cannot know how long a job will run. SJF is the ideal they approximate: textbooks show how to predict the next CPU burst from past ones (exponential averaging), and real schedulers favour processes that have used little CPU recently.',
  r2: 'Starvation is a real risk for any scheduler that always picks "the best" job. Linux\'s Completely Fair Scheduler (used from 2.6.23 in 2007 until EEVDF replaced it in 6.6 in 2023) avoids it by giving every runnable task a fair share of CPU time, so long jobs keep moving.',
  r3: 'Every mainstream desktop and server OS (Windows, macOS, Linux) is preemptive: a periodic timer interrupt returns control to the kernel, which can switch to a more urgent process.',
  r4: 'Time slices in real systems are milliseconds long, so a program waiting for the CPU gets a turn within a fraction of a second. Linux sizes slices from a target latency shared among runnable tasks; Windows uses a fixed quantum, longer on server editions.',
  r5: 'Real schedulers favour I/O-bound processes. A process that slept waiting for a disk or the network has used little CPU, so Linux\'s fair scheduler runs it soon after it wakes, and Windows gives a thread a temporary priority boost when its I/O completes.',
  r6: 'Unix lets you set a process\'s priority with nice (from -20, most favoured, to 19). Windows has priority classes. Both guard against starvation: Linux by fair sharing, Windows by briefly boosting threads that have waited a long time.',
  r7: 'Multicore schedulers keep a run queue per core and move work between cores to balance the load. They also try to keep a process on the same core (processor affinity) so its data is still in that core\'s cache.',
  r8: 'A context switch takes microseconds to save and restore registers, but the real cost is often afterwards: the new process finds the caches and TLB full of someone else\'s data. Schedulers avoid switching too often for exactly this reason.',
};
