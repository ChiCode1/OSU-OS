// OSU OS — CPU scheduling simulation engine.
// Pure logic, no DOM. The game, the Teaching Lab and the tests all use this one file,
// so the player and every algorithm are judged by exactly the same rules.
//
// Model: discrete time in whole units. Decisions happen only at unit boundaries.
// At every boundary t the engine applies events in this fixed order:
//   1. A running process whose CPU burst just ran out leaves the CPU (to I/O, or done at t).
//   2. Processes whose I/O finished at t, and processes arriving at t, join the ready
//      queue together, in process-table order.
//   3. A running process whose time quantum ran out is preempted and joins the ready
//      queue AFTER the processes from step 2.
//   4. The scheduler (player or algorithm) dispatches ready processes to free cores and,
//      if the policy is preemptive, may preempt running ones.
// Then one time unit executes.

export const RULES = [
  'Time advances in whole units; scheduling decisions happen only between units.',
  'At each instant, processes finishing I/O and newly arriving processes enter the ready queue before a process whose quantum just expired.',
  'Processes that enter the ready queue at the same instant are queued in process-table order (P1 before P2).',
  'Ties between equal candidates are broken first-come, first-served (earliest to enter the ready queue).',
  'A preemptive scheduler never preempts a running process for a candidate that is only equal to it; the newcomer must be strictly better.',
  'Lower priority number means higher priority (priority 1 runs before priority 3).',
  'I/O devices are independent: every blocked process does its I/O at the same time as the others and as the CPU.',
  'Loading a process onto a core that last ran a different process (or nothing) is a context switch. When the context-switch cost is above 0, the core spends that many units switching before the process runs, and the quantum starts after the switch.',
  'A context switch in progress cannot be interrupted, and a newly dispatched process runs at least 1 unit before it can be preempted. This guarantees progress. Without it, a switch cost plus aging can make processes take turns being preempted forever without ever running. Real kernels have a similar minimum run time. With a switch cost of 0 this rule never changes anything.',
  'Round Robin and MLFQ quanta are counted in units of actual execution on the CPU.',
  'MLFQ: new processes start in the top queue. A process that uses its whole quantum moves down one queue. A process that blocks for I/O or is preempted keeps its queue and gets a fresh quantum next time. The bottom queue is first-come, first-served with no quantum. A process in a higher queue preempts one in a lower queue.',
  'Priority aging (optional): for every N units a process waits in the ready queue, its priority number improves by 1 (never below 0). Aging resets when it is dispatched.',
];

export const METRIC_INFO = {
  avgWaiting: { label: 'Average waiting time', short: 'Avg wait', formula: 'waiting = turnaround − CPU time − I/O time (time spent ready but not running)' },
  avgTurnaround: { label: 'Average turnaround time', short: 'Avg turnaround', formula: 'turnaround = completion − arrival' },
  avgResponse: { label: 'Average response time', short: 'Avg response', formula: 'response = first time on the CPU − arrival' },
  makespan: { label: 'Time to finish all jobs', short: 'Finish time', formula: 'makespan = completion time of the last process' },
  weightedWaiting: { label: 'Priority-weighted waiting', short: 'Weighted wait', formula: 'Σ waiting × weight, where weight = 6 − priority (priority 1 counts 5×, priority 5 counts 1×)' },
};

// ---------------------------------------------------------------- policies

const cmpArr = (a, b) => {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i] ?? 0, y = b[i] ?? 0;
    if (x !== y) return x < y ? -1 : 1;
  }
  return 0;
};

export const POLICIES = {
  fcfs: {
    id: 'fcfs', name: 'FCFS', full: 'First-Come, First-Served', preemptive: false,
    keyLabel: 'queue position', key: (p) => [p.seq], keyText: (p, sim) => `#${sim.queuePos(p)}`,
    blurb: 'Runs processes in the order they entered the ready queue. Never preempts.',
  },
  sjf: {
    id: 'sjf', name: 'SJF', full: 'Shortest Job First (non-preemptive)', preemptive: false,
    keyLabel: 'next CPU burst', key: (p) => [p.remaining], keyText: (p) => `${p.remaining}`,
    blurb: 'When the CPU is free, runs the process with the shortest next CPU burst. Never preempts.',
  },
  srtf: {
    id: 'srtf', name: 'SRTF', full: 'Shortest Remaining Time First (preemptive SJF)', preemptive: true,
    keyLabel: 'remaining burst', key: (p) => [p.remaining], keyText: (p) => `${p.remaining}`,
    blurb: 'Always runs the process with the least remaining CPU burst, preempting if a shorter one arrives.',
  },
  priority: {
    id: 'priority', name: 'Priority', full: 'Priority (non-preemptive)', preemptive: false,
    keyLabel: 'priority', key: (p, sim) => [sim.effPriority(p)], keyText: (p, sim) => `${sim.effPriority(p)}`,
    blurb: 'When the CPU is free, runs the highest-priority process (lowest number). Never preempts.',
  },
  'priority-p': {
    id: 'priority-p', name: 'Priority (P)', full: 'Priority (preemptive)', preemptive: true,
    keyLabel: 'priority', key: (p, sim) => [sim.effPriority(p)], keyText: (p, sim) => `${sim.effPriority(p)}`,
    blurb: 'Always runs the highest-priority process, preempting if a higher-priority one arrives.',
  },
  rr: {
    id: 'rr', name: 'RR', full: 'Round Robin', preemptive: false,
    keyLabel: 'queue position', key: (p) => [p.seq], keyText: (p, sim) => `#${sim.queuePos(p)}`,
    quantum: (p, cfg) => cfg.quantum,
    blurb: 'Runs processes in queue order for at most one quantum each, then sends them to the back of the queue.',
  },
  mlfq: {
    id: 'mlfq', name: 'MLFQ', full: 'Multilevel Feedback Queue', preemptive: true,
    keyLabel: 'queue level', key: (p) => [p.level], keyText: (p) => `Q${p.level}`,
    quantum: (p, cfg) => (p.level < cfg.mlfqQuanta.length ? cfg.mlfqQuanta[p.level] : null),
    onQuantumExpire: (p, cfg) => { p.level = Math.min(p.level + 1, cfg.mlfqQuanta.length); },
    blurb: 'Several queues with growing quanta. Using a full quantum moves a process down; higher queues always run first.',
  },
};

export const POLICY_ORDER = ['fcfs', 'sjf', 'srtf', 'priority', 'priority-p', 'rr', 'mlfq'];

// ---------------------------------------------------------------- validation

export function validateProcesses(list) {
  const errors = [];
  const ids = new Set();
  if (!Array.isArray(list) || list.length === 0) errors.push('Add at least one process.');
  (list || []).forEach((p, i) => {
    const row = `Row ${i + 1}`;
    const id = String(p.id ?? '').trim();
    if (!id) errors.push(`${row}: give the process a name.`);
    else if (ids.has(id)) errors.push(`${row}: the name ${id} is used twice.`);
    ids.add(id);
    if (!Number.isInteger(p.arrival) || p.arrival < 0) errors.push(`${row}: arrival must be a whole number 0 or more.`);
    if (!Array.isArray(p.bursts) || p.bursts.length === 0) errors.push(`${row}: enter at least one CPU burst.`);
    else {
      if (p.bursts.length % 2 === 0) errors.push(`${row}: bursts must start and end with CPU (CPU, I/O, CPU, …), so the count must be odd.`);
      if (p.bursts.some((b) => !Number.isInteger(b) || b < 1)) errors.push(`${row}: every burst must be a whole number 1 or more.`);
    }
    if (p.priority !== undefined && (!Number.isInteger(p.priority) || p.priority < 0)) errors.push(`${row}: priority must be a whole number 0 or more.`);
  });
  return errors;
}

export function validateConfig(cfg, policyIds = []) {
  const errors = [];
  if (!Number.isInteger(cfg.cores) || cfg.cores < 1 || cfg.cores > 8) errors.push('Cores must be between 1 and 8.');
  if (!Number.isInteger(cfg.contextSwitch) || cfg.contextSwitch < 0) errors.push('Context-switch cost must be a whole number 0 or more.');
  if (policyIds.includes('rr') && (!Number.isInteger(cfg.quantum) || cfg.quantum < 1)) errors.push('Round Robin needs a quantum of 1 or more.');
  if (policyIds.includes('mlfq') && (!Array.isArray(cfg.mlfqQuanta) || cfg.mlfqQuanta.length === 0 || cfg.mlfqQuanta.some((q) => !Number.isInteger(q) || q < 1)))
    errors.push('MLFQ needs at least one quantum, each 1 or more (for example "2, 4").');
  if (cfg.agingEvery != null && (!Number.isInteger(cfg.agingEvery) || cfg.agingEvery < 1)) errors.push('Aging interval must be 1 or more, or blank for no aging.');
  return errors;
}

// ---------------------------------------------------------------- simulation

const DEFAULT_CFG = { cores: 1, contextSwitch: 0, quantum: null, mlfqQuanta: [2, 4], agingEvery: null };

/**
 * Create a simulation.
 * @param procs  [{id, arrival, bursts:[cpu, io, cpu, ...], priority}]
 * @param config {cores, contextSwitch, quantum, mlfqQuanta, agingEvery}
 * @param policy a POLICIES entry, or a manual policy {id:'player', preemptive, quantum?}
 */
export function createSim(procs, config = {}, policy = null) {
  const cfg = { ...DEFAULT_CFG, ...config };
  const pol = policy || { id: 'player', name: 'You', preemptive: false };
  const P = procs.map((p, idx) => ({
    id: String(p.id), idx, arrival: p.arrival, bursts: [...p.bursts], priority: p.priority ?? 0,
    phase: 0, remaining: p.bursts[0], status: 'future', seq: -1, level: 0, readySince: null,
    burstReadyAt: null, burstStarted: true, latencies: [], // latency = time from a CPU burst becoming ready to its first unit of execution
    firstRun: null, completion: null, waiting: 0, readyTicks: 0, switchTicks: 0,
    cpuTotal: p.bursts.filter((_, i) => i % 2 === 0).reduce((a, b) => a + b, 0),
    ioTotal: p.bursts.filter((_, i) => i % 2 === 1).reduce((a, b) => a + b, 0),
  }));
  const byId = new Map(P.map((p) => [p.id, p]));
  const cores = Array.from({ length: cfg.cores }, (_, i) => ({ index: i, pid: null, switchLeft: 0, lastPid: null, quantumUsed: 0 }));
  const gantt = cores.map(() => []); // per core, per tick: null | {pid, kind:'run'|'switch'}
  const trace = [];
  const snapshots = [];
  let ready = [];
  let time = 0;
  let seqCounter = 0;
  let switches = 0;
  let boundaryDone = false;
  let current = null; // trace record for the current boundary

  // Only Round Robin and MLFQ have a quantum. A manual (player) policy may carry a fixed number.
  const quantumFor = (p) => (typeof pol.quantum === 'function' ? pol.quantum(p, cfg) : typeof pol.quantum === 'number' ? pol.quantum : null);

  const sim = {
    cfg, policy: pol, procs: P, cores, gantt, trace, snapshots,
    get time() { return time; },
    get ready() { return ready.slice(); },
    get switches() { return switches; },
    byId: (id) => byId.get(id),
    queuePos: (p) => ready.indexOf(p) + 1,
    quantumFor,
    effPriority(p) {
      if (!cfg.agingEvery || p.status !== 'ready') return p.priority;
      return Math.max(0, p.priority - Math.floor((time - p.readySince) / cfg.agingEvery));
    },
    isDone: () => P.every((p) => p.status === 'done'),
    freeCores: () => cores.filter((c) => c.pid === null),
    blocked: () => P.filter((p) => p.status === 'blocked'),
    future: () => P.filter((p) => p.status === 'future'),
    finished: () => P.filter((p) => p.status === 'done'),
    get boundaryDone() { return boundaryDone; },
    get current() { return current; },
  };

  function enqueue(p) {
    p.status = 'ready';
    p.seq = seqCounter++;
    p.readySince = time;
    ready.push(p);
  }

  function note(kind, text) { current.events.push({ kind, text }); }

  /** Apply all events at the current instant (steps 1–3). Call once per boundary. */
  sim.beginBoundary = function () {
    if (boundaryDone) return current;
    current = { time, events: [], decisions: [], readyBefore: [] };
    // 1. CPU bursts that ran out
    for (const c of cores) {
      if (c.pid === null || c.switchLeft > 0) continue;
      const p = byId.get(c.pid);
      if (p.remaining > 0) continue;
      c.pid = null;
      p.phase++;
      if (p.phase < p.bursts.length) {
        p.status = 'blocked';
        p.remaining = p.bursts[p.phase];
        note('io', `${p.id} finished a CPU burst and started ${p.remaining} units of I/O.`);
      } else {
        p.status = 'done';
        p.completion = time;
        note('done', `${p.id} finished at t=${time}.`);
      }
    }
    // 2. I/O completions and arrivals, together in table order
    const incoming = P.filter((p) => (p.status === 'blocked' && p.remaining === 0) || (p.status === 'future' && p.arrival === time))
      .sort((a, b) => a.idx - b.idx);
    for (const p of incoming) {
      p.burstReadyAt = time;
      p.burstStarted = false;
      if (p.status === 'blocked') {
        p.phase++;
        p.remaining = p.bursts[p.phase];
        enqueue(p);
        note('return', `${p.id} finished I/O and joined the ready queue (next CPU burst ${p.remaining}).`);
      } else {
        enqueue(p);
        note('arrive', `${p.id} arrived (CPU burst ${p.remaining}${p.bursts.length > 1 ? `, then I/O ${p.bursts[1]}` : ''}${pol.id.startsWith('priority') || cfg.showPriority ? `, priority ${p.priority}` : ''}).`);
      }
    }
    // 3. quantum expiry
    for (const c of cores) {
      if (c.pid === null || c.switchLeft > 0) continue;
      const p = byId.get(c.pid);
      const q = quantumFor(p);
      if (q == null || c.quantumUsed < q) continue;
      c.pid = null;
      const before = p.level;
      if (pol.onQuantumExpire) pol.onQuantumExpire(p, cfg);
      enqueue(p);
      note('quantum', `${p.id} used its full quantum (${q}) and went to the back of the ready queue${p.level !== before ? `, moving down to Q${p.level}` : ''}.`);
    }
    current.incoming = incoming.map((p) => p.id);
    current.readyBefore = ready.map((p) => p.id);
    boundaryDone = true;
    return current;
  };

  /** Put a ready process on a free core. */
  sim.dispatch = function (coreIndex, pid, reason) {
    const c = cores[coreIndex];
    const p = byId.get(pid);
    if (!boundaryDone) throw new Error('Call beginBoundary() before dispatching.');
    if (!c || c.pid !== null) throw new Error(`Core ${coreIndex} is not free.`);
    if (!p || p.status !== 'ready') throw new Error(`${pid} is not in the ready queue.`);
    ready = ready.filter((r) => r !== p);
    p.status = 'running';
    c.pid = pid;
    c.quantumUsed = 0;
    if (c.lastPid !== pid) {
      switches++;
      c.switchLeft = cfg.contextSwitch;
    } else c.switchLeft = 0;
    c.lastPid = pid;
    current.decisions.push({ kind: 'dispatch', core: coreIndex, pid, text: reason || `${p.id} dispatched to CPU ${coreIndex}.` });
  };

  /** Take a running process off its core and put it at the back of the ready queue. */
  sim.preempt = function (coreIndex, reason) {
    const c = cores[coreIndex];
    if (!boundaryDone) throw new Error('Call beginBoundary() before preempting.');
    if (!c || c.pid === null) throw new Error(`Core ${coreIndex} is idle.`);
    if (c.switchLeft > 0) throw new Error('A context switch in progress cannot be interrupted.');
    if (c.quantumUsed === 0) throw new Error('A newly dispatched process must run at least 1 unit before it can be preempted.');
    const p = byId.get(c.pid);
    c.pid = null;
    enqueue(p);
    current.decisions.push({ kind: 'preempt', core: coreIndex, pid: p.id, text: reason || `${p.id} preempted from CPU ${coreIndex}.` });
  };

  /** Execute one time unit. */
  sim.tick = function () {
    if (!boundaryDone) sim.beginBoundary();
    if (current.events.length || current.decisions.length) trace.push(current);
    snapshots.push({
      time,
      ready: ready.map((p) => p.id),
      cores: cores.map((c) => ({ pid: c.pid, switching: c.switchLeft > 0 })),
      blocked: P.filter((p) => p.status === 'blocked').map((p) => ({ id: p.id, left: p.remaining })),
      done: P.filter((p) => p.status === 'done').map((p) => p.id),
    });
    for (const c of cores) {
      if (c.pid === null) { gantt[c.index].push(null); continue; }
      const p = byId.get(c.pid);
      if (c.switchLeft > 0) {
        c.switchLeft--;
        p.waiting++;
        p.switchTicks++;
        gantt[c.index].push({ pid: p.id, kind: 'switch' });
      } else {
        if (p.firstRun === null) p.firstRun = time;
        if (!p.burstStarted) { p.latencies.push(time - p.burstReadyAt); p.burstStarted = true; }
        p.remaining--;
        c.quantumUsed++;
        gantt[c.index].push({ pid: p.id, kind: 'run' });
      }
    }
    for (const p of ready) { p.waiting++; p.readyTicks++; }
    for (const p of P) if (p.status === 'blocked') p.remaining--;
    time++;
    boundaryDone = false;
  };

  /** Let the attached algorithm make this boundary's decisions (step 4). */
  sim.autoDecide = function () {
    if (!boundaryDone) sim.beginBoundary();
    const key = (p) => pol.key(p, sim);
    const label = (p) => `${p.id} (${pol.keyText(p, sim)})`;
    const queueText = () => ready.map(label).join(', ');
    if (pol.preemptive) {
      // Only processes that have run at least 1 unit since dispatch can be preempted (see RULES).
      const preemptable = (c) => c.pid !== null && c.switchLeft === 0 && c.quantumUsed > 0;
      const locked = (c) => c.pid !== null && !preemptable(c);
      const running = cores.filter(preemptable).map((c) => byId.get(c.pid));
      const slots = cores.filter((c) => !locked(c)).length;
      const cands = [...ready.map((p) => ({ p, run: 1 })), ...running.map((p) => ({ p, run: 0 }))];
      cands.sort((a, b) => cmpArr(key(a.p), key(b.p)) || a.run - b.run || a.p.seq - b.p.seq);
      const chosen = new Set(cands.slice(0, slots).map((x) => x.p));
      const newcomers = cands.slice(0, slots).filter((x) => x.run === 1).map((x) => x.p);
      let nth = 0;
      for (const c of cores) {
        if (!preemptable(c)) continue;
        const p = byId.get(c.pid);
        if (!chosen.has(p)) {
          const by = newcomers[Math.min(nth++, newcomers.length - 1)];
          sim.preempt(c.index, `${pol.name}: ${by ? by.id : 'a better candidate'} (${pol.keyLabel} ${by ? pol.keyText(by, sim) : '?'}) beats running ${p.id} (${pol.keyLabel} ${pol.keyText(p, sim)}), so ${p.id} is preempted.`);
        }
      }
      for (const p of newcomers) {
        const free = cores.find((c) => c.pid === null);
        if (!free) break;
        const q = queueText();
        sim.dispatch(free.index, p.id, `${pol.name}: picked ${label(p)} from [${q}] — best ${pol.keyLabel}.`);
      }
    } else {
      for (const c of cores) {
        if (c.pid !== null || ready.length === 0) continue;
        const best = ready.slice().sort((a, b) => cmpArr(key(a), key(b)) || a.seq - b.seq)[0];
        const q = queueText();
        sim.dispatch(c.index, best.id, `${pol.name}: picked ${label(best)} from [${q}] — ${pol.id === 'fcfs' || pol.id === 'rr' ? 'front of the queue' : `best ${pol.keyLabel}`}.`);
      }
    }
  };

  return sim;
}

/** Run an algorithm to completion and return everything needed for display. */
export function runAlgorithm(procs, config, policyId, maxTime = 10000) {
  const pol = POLICIES[policyId];
  if (!pol) throw new Error(`Unknown policy ${policyId}`);
  const sim = createSim(procs, config, pol);
  while (!(sim.beginBoundary(), sim.isDone())) {
    sim.autoDecide();
    sim.tick();
    if (sim.time > maxTime) throw new Error('Simulation did not finish (time limit reached).');
  }
  // record the final boundary (completions) in the trace
  if (sim.current && sim.current.events.length) sim.trace.push(sim.current);
  return summarize(sim);
}

/** Per-process results and averages for a finished simulation. */
export function summarize(sim) {
  const rows = sim.procs.map((p) => {
    const turnaround = p.completion - p.arrival;
    return {
      id: p.id, arrival: p.arrival, priority: p.priority, cpu: p.cpuTotal, io: p.ioTotal,
      firstRun: p.firstRun, completion: p.completion, turnaround,
      waiting: turnaround - p.cpuTotal - p.ioTotal,
      readyTicks: p.readyTicks, switchTicks: p.switchTicks, latencies: p.latencies.slice(),
      response: p.firstRun - p.arrival,
    };
  });
  const n = rows.length;
  const avg = (f) => rows.reduce((s, r) => s + r[f], 0) / n;
  const makespan = Math.max(...rows.map((r) => r.completion));
  const busy = sim.gantt.flat().filter((g) => g && g.kind === 'run').length;
  return {
    policy: sim.policy.id, policyName: sim.policy.name, cfg: sim.cfg,
    rows, gantt: sim.gantt, trace: sim.trace, snapshots: sim.snapshots,
    metrics: {
      avgWaiting: avg('waiting'), avgTurnaround: avg('turnaround'), avgResponse: avg('response'),
      maxWaiting: Math.max(...rows.map((r) => r.waiting)),
      makespan, throughput: n / makespan, utilization: busy / (makespan * sim.cfg.cores),
      switches: sim.switches,
      weightedWaiting: rows.reduce((s, r) => s + r.waiting * Math.max(1, 6 - r.priority), 0),
    },
  };
}

/** Merge per-tick Gantt cells into segments: [{pid, kind, start, end}] (pid null = idle). */
export function ganttSegments(row) {
  const segs = [];
  row.forEach((cell, t) => {
    const pid = cell ? cell.pid : null, kind = cell ? cell.kind : 'idle';
    const last = segs[segs.length - 1];
    if (last && last.pid === pid && last.kind === kind) last.end = t + 1;
    else segs.push({ pid, kind, start: t, end: t + 1 });
  });
  return segs;
}

/** Parse "5 3 2" or "5, 3, 2" into [5, 3, 2]. Returns null for unparseable text. */
export function parseBursts(text) {
  const parts = String(text).trim().split(/[\s,]+/).filter(Boolean);
  if (parts.length === 0) return [];
  const nums = parts.map(Number);
  return nums.some((x) => !Number.isFinite(x)) ? null : nums;
}
