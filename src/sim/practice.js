// Practice problems: exam-style questions with new numbers every time, a checker, and a worked solution.
// Every answer comes from a tested engine (CPU scheduling, translation, page replacement, disk scheduling,
// contiguous allocation) or from a formula checked against the textbook in test/practice.test.js.
// Pure and deterministic: the same topic and seed always give the same problem, so a professor can assign
// "Scheduling #4821" and every student sees the same numbers.
//
// Rules the generators follow so every problem has one right answer:
// - Scheduling: arrival times and CPU bursts are all different, and so are priorities, so SJF and priority
//   never face a tie. Remaining ties follow the simulator's rules (first come, first served; a newcomer must
//   be strictly better to preempt; a new arrival joins the queue before a process whose quantum just ended).
// - Page replacement: an eviction question is only asked where the algorithm's choice is not a tie.
// - Disk: no request sits on the head's starting cylinder, and SSTF never faces two equally close requests.
// - Allocation: best and worst fit never face two holes of the same size.
// - Effective access time follows Silberschatz: TLB lookup time is ignored (10th ed. §9.3.2), and a page
//   fault costs the whole fault-service time (§10.2.2).
import { runAlgorithm, ganttSegments, POLICIES } from '../engine.js';
import { translate, hex } from './memory.js';
import { simulatePaging } from './paging.js';
import { scheduleDisk } from './disk.js';
import { allocLayout, allocChoose, allocPlace, allocFree } from './alloc.js';

/** Seeded generator (mulberry32) with small helpers. */
function prRng(seed) {
  let a = (seed * 2654435761) >>> 0;
  const r = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  r.int = (lo, hi) => lo + Math.floor(r() * (hi - lo + 1));
  r.pick = (arr) => arr[Math.floor(r() * arr.length)];
  r.shuffle = (arr) => { const a2 = arr.slice(); for (let i = a2.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a2[i], a2[j]] = [a2[j], a2[i]]; } return a2; };
  return r;
}
const prRound = (x) => Math.round(x * 100) / 100;
export const prFmt = (x) => (Number.isInteger(x) ? String(x) : String(prRound(x)));

// Mistake diagnosis. A trap is a wrong answer a student gets by a specific slip (the wrong algorithm, a
// formula mix-up, a missed step), computed by running that wrong method through the same engine, with a note
// that names the slip. prTraps drops traps that equal the right answer and keeps the first of any two traps
// with the same value, so every wrong value has exactly one explanation.
const prSame = (a, b, tol) => (Array.isArray(a) ? Array.isArray(b) && a.length === b.length && a.every((x, i) => x === b[i]) : typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) <= tol + 1e-9 : a === b);
function prTraps(answer, list, tol = 0.01) {
  const out = [];
  for (const t of list) {
    if (t.answer === null || t.answer === undefined || (typeof t.answer === 'number' && !Number.isFinite(t.answer))) continue;
    if (prSame(t.answer, answer, tol) || out.some((o) => prSame(o.answer, t.answer, tol))) continue;
    out.push(t);
  }
  return out;
}

export const PRACTICE_TOPICS = [
  { id: 'sched', title: 'CPU scheduling', chapter: 'Chapter 1 · Processes', blurb: 'Draw the schedule, then find waiting and turnaround times.' },
  { id: 'translate', title: 'Address translation', chapter: 'Chapter 2 · Memory', blurb: 'Split a virtual address into page and offset, and find the physical address.' },
  { id: 'replace', title: 'Page replacement', chapter: 'Chapter 2 · Memory', blurb: 'Count page faults for FIFO, LRU or optimal.' },
  { id: 'eat', title: 'Effective access time', chapter: 'Chapter 2 · Memory', blurb: 'What a TLB or page faults do to the average memory access.' },
  { id: 'alloc', title: 'Contiguous allocation', chapter: 'Chapter 2 · Memory', blurb: 'Place programs with first, best or worst fit.' },
  { id: 'disk', title: 'Disk scheduling', chapter: 'Chapter 3 · Storage', blurb: 'Order the requests and total the head movement.' },
  { id: 'banker', title: "Banker's algorithm", chapter: 'Chapter 7 · Concurrency', blurb: 'Find Need, decide if the state is safe, and judge a request.' },
];

// ------------------------------------------------------------------ CPU scheduling
const PR_SCHED_ALGOS = ['fcfs', 'sjf', 'srtf', 'rr', 'priority', 'priority-p'];
const PR_SCHED_NOTES = {
  fcfs: 'Run processes in the order they arrive. Never preempt.',
  sjf: 'When the CPU is free, run the waiting process with the shortest burst. Never preempt.',
  srtf: 'Always run the process with the least time left. A new arrival preempts only if its burst is strictly shorter than the time the running process has left.',
  rr: 'Each process runs for at most one quantum, then goes to the back of the queue. If a process arrives at the same moment another one\'s quantum ends, the new arrival joins the queue first.',
  priority: 'When the CPU is free, run the waiting process with the highest priority (lowest number). Never preempt.',
  'priority-p': 'Always run the highest-priority process (lowest number). A new arrival preempts only if its priority is strictly higher.',
};

function prSched(seed) {
  const r = prRng(seed);
  const alg = PR_SCHED_ALGOS[seed % PR_SCHED_ALGOS.length];
  const n = r.int(4, 5);
  const bursts = r.shuffle([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]).slice(0, n);
  const arrivals = [0, ...r.shuffle([1, 2, 3, 4, 5, 6, 7, 8]).slice(0, n - 1).sort((a, b) => a - b)];
  const prios = r.shuffle([1, 2, 3, 4, 5]).slice(0, n);
  const quantum = alg === 'rr' ? r.int(2, 4) : null;
  const usesPrio = alg === 'priority' || alg === 'priority-p';
  const procs = bursts.map((b, i) => ({ id: `P${i + 1}`, arrival: arrivals[i], bursts: [b], priority: usesPrio ? prios[i] : 0 }));
  return prSchedBuild(r, procs, alg, quantum ? { quantum } : {}, ['wait', 'tat', 'done']);
}

/** Warm-up: three processes, the four basic algorithms, two questions. */
function prSchedWarm(seed) {
  const r = prRng(seed);
  const alg = ['fcfs', 'sjf', 'rr', 'priority'][seed % 4];
  const bursts = r.shuffle([2, 3, 4, 5, 6, 7, 8]).slice(0, 3);
  const arrivals = [0, r.int(1, 2), r.int(3, 4)];
  const prios = r.shuffle([1, 2, 3]);
  const procs = bursts.map((b, i) => ({ id: `P${i + 1}`, arrival: arrivals[i], bursts: [b], priority: alg === 'priority' ? prios[i] : 0 }));
  return prSchedBuild(r, procs, alg, alg === 'rr' ? { quantum: r.int(2, 3) } : {}, ['wait', 'done']);
}

/** Challenge: I/O bursts (SRTF or Round Robin), MLFQ, or Round Robin with a context-switch cost. */
function prSchedChallenge(seed) {
  const r = prRng(seed);
  const kind = seed % 4;
  const n = 4;
  const arrivals = [0, ...r.shuffle([1, 2, 3, 4, 5, 6]).slice(0, n - 1).sort((a, b) => a - b)];
  if (kind <= 1) {
    const procs = arrivals.map((a, i) => ({ id: `P${i + 1}`, arrival: a, bursts: i % 2 === 0 ? [r.int(2, 5), r.int(2, 6), r.int(1, 4)] : [r.int(3, 8)], priority: 0 }));
    return prSchedBuild(r, procs, kind === 0 ? 'srtf' : 'rr', kind === 1 ? { quantum: r.int(2, 3) } : {}, ['wait', 'tat', 'resp', 'done']);
  }
  const procs = arrivals.map((a, i) => ({ id: `P${i + 1}`, arrival: a, bursts: [r.int(2, 10)], priority: 0 }));
  if (kind === 2) return prSchedBuild(r, procs, 'mlfq', { mlfqQuanta: [r.int(1, 2), r.int(3, 4)] }, ['wait', 'tat', 'resp', 'done']);
  return prSchedBuild(r, procs, 'rr', { quantum: r.int(2, 4), contextSwitch: 1 }, ['wait', 'tat', 'resp', 'done']);
}

/** Run a workload, write the solution, and attach the traps for the slips students make with this setup. */
function prSchedBuild(r, procs, alg, cfg, which) {
  const n = procs.length;
  const quantum = cfg.quantum || null, cs = cfg.contextSwitch || 0, mq = cfg.mlfqQuanta;
  const usesPrio = alg === 'priority' || alg === 'priority-p';
  const io = procs.some((p) => p.bursts.length > 1);
  const res = runAlgorithm(procs, cfg, alg);
  const target = procs[r.int(0, n - 1)].id;
  const row = res.rows.find((x) => x.id === target);
  const algName = alg === 'mlfq' ? `a Multilevel Feedback Queue (Q0 quantum ${mq[0]}, Q1 quantum ${mq[1]}, Q2 first-come, first-served)` : `${POLICIES[alg].full}${quantum ? `, quantum ${quantum}` : ''}`;
  const segs = ganttSegments(res.gantt[0]).filter((s, i, all) => s.kind !== 'idle' || i < all.length - 1);
  const steps = [
    `Schedule: ${segs.map((s) => (s.kind === 'idle' ? `idle ${s.start}–${s.end}` : s.kind === 'switch' ? `switch ${s.start}–${s.end}` : `${s.pid} ${s.start}–${s.end}`)).join(', ')}.`,
    ...res.rows.map((x) => (io
      ? `${x.id}: turnaround = ${x.completion} − ${x.arrival} = ${x.turnaround}; waiting = turnaround − CPU − I/O = ${x.turnaround} − ${x.cpu} − ${x.io} = ${x.waiting}${which.includes('resp') ? `; response = first run − arrival = ${x.firstRun} − ${x.arrival} = ${x.response}` : ''}.`
      : `${x.id}: turnaround = completion − arrival = ${x.completion} − ${x.arrival} = ${x.turnaround}; waiting = turnaround − burst = ${x.turnaround} − ${x.cpu} = ${x.waiting}${which.includes('resp') ? `; response = ${x.firstRun} − ${x.arrival} = ${x.response}` : ''}.`)),
    `Average waiting = (${res.rows.map((x) => x.waiting).join(' + ')}) ÷ ${n} = ${prFmt(res.metrics.avgWaiting)}.`,
    `Average turnaround = (${res.rows.map((x) => x.turnaround).join(' + ')}) ÷ ${n} = ${prFmt(res.metrics.avgTurnaround)}.`,
    ...(which.includes('resp') ? [`Average response = (${res.rows.map((x) => x.response).join(' + ')}) ÷ ${n} = ${prFmt(res.metrics.avgResponse)}.`] : []),
  ];
  // the same workload through the methods students most often confuse with this one
  const alts = [];
  const tryAlt = (id, why, ps = procs, c = cfg) => alts.push({ res: runAlgorithm(ps, c, id), why });
  if (cs) tryAlt(alg, `You left out the context switches. Each time the CPU loads a different process it spends ${cs} unit switching first.`, procs, { ...cfg, contextSwitch: 0 });
  if (alg === 'mlfq') {
    tryAlt('rr', `That is plain Round Robin with quantum ${mq[0]}. In MLFQ a process that uses its whole quantum moves down a queue, where the quantum is longer (and the last queue is first-come, first-served).`, procs, { quantum: mq[0] });
    tryAlt('fcfs', 'That is the answer for FCFS. MLFQ starts every process in the top queue with a short quantum.', procs, {});
  }
  if (alg === 'fcfs') tryAlt('sjf', 'That is the answer for SJF. FCFS ignores burst length and runs processes in the order they arrive.');
  if (alg === 'sjf') {
    tryAlt('srtf', 'That is the answer for SRTF (preemptive). SJF never preempts: once a process starts, it runs to the end of its burst.');
    tryAlt('fcfs', 'That is the answer for FCFS. SJF looks at the waiting processes each time the CPU frees up and picks the shortest burst.');
  }
  if (alg === 'srtf') {
    tryAlt('sjf', 'That is the answer for non-preemptive SJF. SRTF preempts: when a process arrives with a burst shorter than the time the running one has left, it takes the CPU.');
    tryAlt('fcfs', 'That is the answer for FCFS. SRTF always runs the process with the least time left.');
  }
  if (alg === 'rr') {
    tryAlt('fcfs', `That is the answer for FCFS: you let each process run to the end. Round Robin stops a process after ${quantum} units and sends it to the back of the queue.`);
    for (const q of [quantum - 1, quantum + 1]) if (q >= 1) tryAlt('rr', `That is the answer for a quantum of ${q}. Check the quantum: it is ${quantum}.`, procs, { ...cfg, quantum: q });
  }
  if (usesPrio) {
    const other = alg === 'priority' ? 'priority-p' : 'priority';
    const top = Math.max(...procs.map((p) => p.priority)) + 1;
    tryAlt(alg, 'You treated a bigger number as more important. Here a lower number means higher priority (1 runs before 3).', procs.map((p) => ({ ...p, priority: (top === 4 ? 4 : 6) - p.priority })));
    tryAlt(other, alg === 'priority'
      ? 'That is the answer for preemptive priority. This scheduler is non-preemptive: a running process keeps the CPU until its burst ends, even if a higher-priority one arrives.'
      : 'That is the answer for non-preemptive priority. Here a higher-priority arrival takes the CPU at once.');
  }
  const avg = (rows, f) => rows.reduce((s, x) => s + f(x), 0) / rows.length;
  const waitTraps = prTraps(res.metrics.avgWaiting, [
    { answer: res.metrics.avgTurnaround, why: `That is the average turnaround time. Waiting = turnaround − ${io ? 'CPU time − I/O time' : 'burst'}: only the time spent ready, not running.` },
    ...(io ? [{ answer: avg(res.rows, (x) => x.turnaround - x.cpu), why: 'You counted the time spent doing I/O as waiting. Waiting is only time in the ready queue: turnaround − CPU − I/O.' }] : []),
    { answer: res.metrics.avgResponse, why: 'That is the average response time (first run − arrival). Waiting also counts the time a process spends ready after being preempted.' },
    { answer: avg(res.rows, (x) => x.completion - x.cpu - x.io), why: `You left out arrival times. Waiting = completion − arrival − ${io ? 'CPU − I/O' : 'burst'}.` },
    ...alts.map((a) => ({ answer: a.res.metrics.avgWaiting, why: a.why })),
  ]);
  const tatTraps = prTraps(res.metrics.avgTurnaround, [
    { answer: res.metrics.avgWaiting, why: 'That is the average waiting time. Turnaround = completion − arrival: the whole time from arrival to finish.' },
    { answer: avg(res.rows, (x) => x.completion), why: 'You averaged completion times. Turnaround subtracts each process\'s arrival time: completion − arrival.' },
    ...alts.map((a) => ({ answer: a.res.metrics.avgTurnaround, why: a.why })),
  ]);
  const respTraps = prTraps(res.metrics.avgResponse, [
    { answer: res.metrics.avgWaiting, why: 'That is the average waiting time. Response time is only the wait before a process first gets the CPU: first run − arrival.' },
    { answer: avg(res.rows, (x) => x.firstRun), why: 'You averaged first-run times. Subtract each arrival: response = first run − arrival.' },
    ...alts.map((a) => ({ answer: a.res.metrics.avgResponse, why: a.why })),
  ]);
  const doneTraps = prTraps(row.completion, [
    { answer: row.turnaround, why: `That is ${target}'s turnaround (how long it took). The question asks for the time on the clock when it finishes.` },
    { answer: row.firstRun, why: `That is when ${target} first gets the CPU. When does its last piece of work end?` },
    ...alts.map((a) => ({ answer: a.res.rows.find((x) => x.id === target).completion, why: a.why })),
  ]);
  const all = {
    wait: { id: 'wait', label: 'Average waiting time', kind: 'num', answer: res.metrics.avgWaiting, traps: waitTraps },
    tat: { id: 'tat', label: 'Average turnaround time', kind: 'num', answer: res.metrics.avgTurnaround, traps: tatTraps },
    resp: { id: 'resp', label: 'Average response time', kind: 'num', answer: res.metrics.avgResponse, traps: respTraps },
    done: { id: 'done', label: `When does ${target} finish?`, kind: 'num', answer: row.completion, traps: doneTraps },
  };
  const notes = [PR_SCHED_NOTES[alg] || '', usesPrio ? 'Lower number = higher priority.' : ''];
  if (alg === 'mlfq') notes[0] = `New processes start in Q0. A process that uses its whole quantum moves down one queue; one that finishes its burst early keeps its queue. A higher queue always runs first and preempts a lower one. Ties: first come, first served.`;
  if (io) notes.push('Bursts alternate CPU and I/O: "3 4 2" means 3 units of CPU, 4 of I/O, then 2 of CPU. I/O runs on its own device, at the same time as the CPU and other I/O; when it ends, the process joins the ready queue. Processes joining the queue at the same moment go in table order (P1 first), before a process whose quantum just ended.');
  if (cs) notes.push(`A context switch costs ${cs} unit: every time the CPU loads a process (including the first one), it switches first. A process that keeps the CPU costs nothing. The quantum starts after the switch.`);
  notes.push(io ? 'Waiting time = time spent in the ready queue: turnaround − CPU − I/O.' : 'Waiting time = time spent ready but not running.');
  return {
    intro: `One CPU. Schedule these processes with ${algName}.`,
    given: [{ kind: 'table', head: ['Process', 'Arrival', io ? 'Bursts (CPU I/O CPU)' : 'Burst', ...(usesPrio ? ['Priority'] : [])], rows: procs.map((p) => [p.id, p.arrival, p.bursts.join(' '), ...(usesPrio ? [p.priority] : [])]) }],
    note: notes.filter(Boolean).join(' '),
    asks: which.map((k) => all[k]),
    steps,
    viz: { type: 'gantt', procs, gantt: res.gantt, makespan: res.metrics.makespan, rows: res.rows },
  };
}

// ------------------------------------------------------------------ address translation
function prTranslate(seed) {
  const r = prRng(seed);
  const pageSize = r.pick([256, 512, 1024, 2048, 4096]);
  const frames = r.shuffle(Array.from({ length: 24 }, (_, i) => i + 2)).slice(0, 8);
  const table = frames.map((f) => ({ frame: f, valid: r() < 0.75 }));
  table[r.int(0, 7)].valid = true; // at least one valid page
  const fault = seed % 4 === 3; // a quarter of the problems end in a page fault
  const pages = table.map((e, i) => i).filter((i) => table[i].valid === !fault);
  const page = pages.length ? r.pick(pages) : r.int(0, 7);
  const vaddr = page * pageSize + r.int(1, pageSize - 1);
  const t = translate(vaddr, pageSize, table);
  const steps = [
    `Page size ${pageSize} = 2^${t.offsetBits}, so the offset is the low ${t.offsetBits} bits.`,
    `Page number = ⌊${vaddr} ÷ ${pageSize}⌋ = ${t.page}.`,
    `Offset = ${vaddr} mod ${pageSize} = ${vaddr} − ${t.page} × ${pageSize} = ${t.offset}.`,
    t.valid
      ? `Page table entry ${t.page} is valid and points to frame ${t.frame}. Physical address = frame × page size + offset = ${t.frame} × ${pageSize} + ${t.offset} = ${t.paddr}.`
      : `Page table entry ${t.page} is not valid: the page is not in memory, so the access causes a page fault. The OS loads the page, then the instruction runs again.`,
  ];
  return {
    intro: `Pages are ${pageSize} bytes. A program reads virtual address ${vaddr} (decimal). Here is its page table.`,
    given: [{ kind: 'table', head: ['Page', 'Frame', 'Valid'], rows: table.map((e, i) => [i, e.frame, e.valid ? 'yes' : 'no']) }],
    note: 'Answer the physical address in decimal, or type "fault" if the access causes a page fault.',
    asks: [
      { id: 'bits', label: 'Offset bits', kind: 'num', answer: t.offsetBits, traps: prTraps(t.offsetBits, [
        { answer: pageSize, why: `That is the page size. The offset needs enough bits to count to ${pageSize}: log₂ ${pageSize}.` },
        { answer: t.offsetBits + 1, why: `${pageSize} = 2^${t.offsetBits}, so offsets run 0 to ${pageSize - 1}: that takes ${t.offsetBits} bits, not ${t.offsetBits + 1}.` },
      ]) },
      { id: 'page', label: 'Page number', kind: 'num', answer: t.page, traps: prTraps(t.page, [
        { answer: t.offset, why: 'That is the offset. The page number is the address divided by the page size, rounded down.' },
        { answer: Math.round(vaddr / pageSize), why: 'Round down, not to the nearest: the page number is ⌊address ÷ page size⌋.' },
        { answer: t.valid ? t.frame : null, why: 'That is the frame. The page number comes from the virtual address; the page table then maps it to a frame.' },
      ]) },
      { id: 'offset', label: 'Offset', kind: 'num', answer: t.offset, traps: prTraps(t.offset, [
        { answer: t.page, why: 'That is the page number. The offset is what is left over: address mod page size.' },
        { answer: vaddr / pageSize, why: 'That is the address divided by the page size. The offset is the remainder of that division.' },
      ]) },
      { id: 'paddr', label: 'Physical address', kind: 'addr', answer: t.valid ? t.paddr : 'fault',
        traps: t.valid ? prTraps(t.paddr, [
          { answer: 'fault', why: `Entry ${t.page} is valid: the page is in frame ${t.frame}, so there is no fault.` },
          { answer: vaddr, why: 'That is the virtual address unchanged. Replace the page number with the frame number from the table.' },
          { answer: t.page * pageSize + t.offset, why: 'You used the page number. Look up the frame for that page in the page table.' },
          { answer: t.frame + t.offset, why: 'Multiply the frame number by the page size before adding the offset.' },
          { answer: t.frame * pageSize, why: 'That is where the frame starts. Add the offset.' },
        ]) : [],
        otherwise: t.valid ? '' : `Check the Valid column for page ${t.page}: it is "no", so the page is not in memory and the access faults.` },
    ],
    steps,
  };
}

// ------------------------------------------------------------------ page replacement
const PR_PAGING = { fifo: 'FIFO', lru: 'LRU (least recently used)', opt: 'optimal (OPT)' };
/** Pages tied for eviction under OPT at step t (all never used again, or the single farthest one). */
function prOptCandidates(refs, t, mem) {
  const next = (p) => { const i = refs.indexOf(p, t + 1); return i === -1 ? Infinity : i; };
  const far = Math.max(...mem.map(next));
  return mem.filter((p) => next(p) === far);
}

const PR_EVICT_RULE = {
  fifo: 'FIFO evicts the page that was loaded earliest, even if it was just used.',
  lru: 'LRU evicts the page whose last use is furthest in the past, whenever it was loaded.',
  opt: 'OPT looks forward: it evicts the page whose next use is furthest in the future.',
};
/** The page `policy` would evict at reference t, given the frames and history of the run in `steps`. */
export function prVictim(policy, refs, steps, t) {
  const mem = steps[t - 1].frames;
  const loadedAt = (p) => { for (let k = t - 1; k >= 0; k--) if (steps[k].page === p && !steps[k].hit) return k; return -1; };
  const lastUse = (p) => refs.lastIndexOf(p, t - 1);
  const nextUse = (p) => { const i = refs.indexOf(p, t + 1); return i === -1 ? Infinity : i; };
  if (policy === 'fifo') return mem.reduce((a, p) => (loadedAt(p) < loadedAt(a) ? p : a));
  if (policy === 'lru') return mem.reduce((a, p) => (lastUse(p) < lastUse(a) ? p : a));
  return mem.reduce((a, p) => (nextUse(p) > nextUse(a) ? p : a)); // ties: lowest frame slot, as simulatePaging
}

function prReplace(seed) {
  const r = prRng(seed);
  const policy = ['fifo', 'lru', 'opt'][seed % 3];
  const frames = r.pick([3, 3, 4]);
  const len = r.int(12, 15);
  const pool = frames + r.int(2, 3);
  let refs, sim;
  for (let tries = 0; ; tries++) {
    refs = [];
    while (refs.length < len) { const p = r.int(0, pool - 1); if (p !== refs[refs.length - 1]) refs.push(p); }
    sim = simulatePaging(refs, frames, policy);
    if (sim.steps.filter((s) => s.evicted !== null).length >= 2 || tries > 50) break;
  }
  // an eviction question at a step where the choice is not a tie
  const evSteps = sim.steps.map((s, t) => ({ s, t })).filter(({ s, t }) => s.evicted !== null && (policy !== 'opt' || prOptCandidates(refs, t, sim.steps[t - 1].frames).length === 1));
  const q = evSteps.length ? evSteps[Math.floor(evSteps.length / 2)] : null;
  const steps = [
    `Start with ${frames} empty frames. Every first use of a page is a fault, even with free frames.`,
    ...sim.steps.map((s, t) => `Ref ${t + 1}: page ${s.page} → ${s.hit ? 'hit' : `fault${s.evicted !== null ? `, evicts ${s.evicted}` : ''}`}. Frames: ${s.frames.join(' ')}.`),
    `Total: ${sim.faults} page faults out of ${refs.length} references.`,
  ];
  const others = Object.keys(PR_PAGING).filter((p) => p !== policy);
  const firstLoads = sim.steps.filter((s) => !s.hit && s.evicted === null).length;
  const faultTraps = prTraps(sim.faults, [
    { answer: refs.length - sim.faults, why: 'That is the number of hits. Count the references that were not already in a frame.' },
    { answer: sim.faults - firstLoads, why: `You left out the ${firstLoads} faults that fill the empty frames. The first use of a page is a fault even when a frame is free.` },
    ...others.map((p) => ({ answer: simulatePaging(refs, frames, p).faults, why: `That is the count for ${PR_PAGING[p]}. ${PR_EVICT_RULE[policy]}` })),
  ], 0);
  const asks = [{ id: 'faults', label: 'Number of page faults', kind: 'num', answer: sim.faults, tol: 0, traps: faultTraps }];
  if (q) {
    const mem = sim.steps[q.t - 1].frames;
    asks.push({
      id: 'evict', label: `Which page does reference ${q.t + 1} (page ${q.s.page}) evict?`, kind: 'num', answer: q.s.evicted, tol: 0,
      traps: prTraps(q.s.evicted, [
        { answer: q.s.page, why: `Page ${q.s.page} is the one coming in. Which page in memory (${mem.join(', ')}) has to leave for it?` },
        ...others.map((p) => ({ answer: prVictim(p, refs, sim.steps, q.t), why: `That is the page ${PR_PAGING[p]} would pick. ${PR_EVICT_RULE[policy]}` })),
      ], 0),
      otherwise: `Only pages in memory just before reference ${q.t + 1} can be evicted: ${mem.join(', ')}.`,
    });
  }
  return {
    intro: `${frames} frames, all empty at the start. Use ${PR_PAGING[policy]} page replacement on this reference string.`,
    given: [{ kind: 'refs', items: refs }],
    note: policy === 'fifo' ? 'FIFO evicts the page that has been in memory longest.' : policy === 'lru' ? 'LRU evicts the page whose last use is furthest in the past.' : 'OPT evicts the page whose next use is furthest in the future (a page never used again goes first).',
    asks,
    steps,
    viz: { type: 'frames', refs, frames, steps: sim.steps },
  };
}

// ------------------------------------------------------------------ effective access time
/** TLB: hit ratio h, memory access m ns; TLB time ignored (Silberschatz 10th ed. §9.3.2). */
export const eatTlb = (h, m) => h * m + (1 - h) * 2 * m;
/** Demand paging: fault rate p, memory access ma ns, fault service time in ns (Silberschatz §10.2.2). */
export const eatFault = (p, ma, service) => (1 - p) * ma + p * service;
/** Fewest accesses per fault that keep the slowdown at or under `slow` (0.1 = 10%). */
export const eatAccessesPerFault = (ma, service, slow) => ma * slow > 0 ? (service - ma) / (ma * slow) : Infinity;

function prEat(seed) {
  const r = prRng(seed);
  const kind = seed % 3;
  if (kind === 0) {
    const h = r.pick([0.8, 0.85, 0.9, 0.95, 0.98, 0.99]), m = r.pick([10, 20, 50, 100]);
    const e = eatTlb(h, m);
    return {
      intro: `A TLB hit ratio is ${Math.round(h * 100)}% and one memory access takes ${m} ns. Ignore the time to search the TLB.`,
      given: [],
      note: 'A TLB hit needs one memory access (the data). A miss needs two: the page table, then the data.',
      asks: [
        { id: 'miss', label: 'Time for a TLB miss (ns)', kind: 'num', answer: 2 * m, traps: prTraps(2 * m, [
          { answer: m, why: 'A miss costs two memory accesses: one to read the page table, then one for the data.' },
        ]) },
        { id: 'eat', label: 'Effective access time (ns)', kind: 'num', answer: e, traps: prTraps(e, [
          { answer: m, why: 'On a miss, count two memory accesses (page table, then data), not one.' },
          { answer: h * 2 * m + (1 - h) * m, why: `You swapped hit and miss. A hit (${Math.round(h * 100)}% of the time) needs one access; a miss needs two.` },
          { answer: 1.5 * m, why: `Weight each case by how often it happens: ${h} × hit time + ${prRound(1 - h)} × miss time.` },
          { answer: (1 - h) * 2 * m, why: `That is only the miss part. Add the hits: ${h} × ${m}.` },
        ]) },
      ],
      steps: [
        `Hit: ${m} ns. Miss: page table + data = 2 × ${m} = ${2 * m} ns.`,
        `EAT = ${h} × ${m} + ${prRound(1 - h)} × ${2 * m} = ${prFmt(h * m)} + ${prFmt((1 - h) * 2 * m)} = ${prFmt(e)} ns.`,
        `That is ${prFmt((e / m - 1) * 100)}% slower than if every access hit.`,
      ],
    };
  }
  const ma = r.pick([100, 200]), ms = r.pick([5, 8, 10]), service = ms * 1e6;
  if (kind === 1) {
    const every = r.pick([1000, 2000, 5000, 10000, 100000]), p = 1 / every;
    const e = eatFault(p, ma, service);
    return {
      intro: `Memory access takes ${ma} ns. Servicing a page fault takes ${ms} ms. One access in every ${every.toLocaleString('en-US')} causes a page fault.`,
      given: [],
      note: `1 ms = 1,000,000 ns. Answer in nanoseconds.`,
      asks: [
        { id: 'eat', label: 'Effective access time (ns)', kind: 'num', answer: e, traps: prTraps(e, [
          { answer: (1 - p) * ma + p * ms, why: `Convert the fault time to nanoseconds first: ${ms} ms = ${service.toLocaleString('en-US')} ns.` },
          { answer: p * service, why: `That is only the fault part. Add the normal accesses: (1 − p) × ${ma}.` },
          { answer: ma + p * service, why: `Close: the normal accesses happen (1 − p) of the time, so that term is (1 − p) × ${ma}, not ${ma}.` },
          { answer: (ma + service) / 2, why: 'Weight each case by how often it happens: p for a fault, 1 − p for a normal access.' },
        ]) },
        { id: 'slow', label: 'How many times slower than with no faults?', kind: 'num', answer: e / ma, tol: 0.05, traps: prTraps(e / ma, [
          { answer: e, why: `That is the effective access time itself. Divide it by the normal access time, ${ma} ns.` },
          { answer: e / ma - 1, why: `That is how much extra time is added, as a multiple. "Times slower" is EAT ÷ ${ma}.` },
        ], 0.05) },
      ],
      steps: [
        `p = 1 ÷ ${every.toLocaleString('en-US')} = ${p}. Fault service = ${ms} ms = ${service.toLocaleString('en-US')} ns.`,
        `EAT = (1 − p) × ${ma} + p × ${service.toLocaleString('en-US')} = ${prFmt((1 - p) * ma)} + ${prFmt(p * service)} = ${prFmt(e)} ns.`,
        `Slowdown = ${prFmt(e)} ÷ ${ma} ≈ ${prFmt(e / ma)} times. Page faults must be very rare.`,
      ],
    };
  }
  const slowPct = r.pick([5, 10, 20, 50]);
  const n = eatAccessesPerFault(ma, service, slowPct / 100);
  return {
    intro: `Memory access takes ${ma} ns and servicing a page fault takes ${ms} ms. We want paging to slow memory down by no more than ${slowPct}%.`,
    given: [],
    note: 'Give N, where at most one access in every N may fault. Round to the nearest whole number.',
    asks: [{ id: 'n', label: 'N (accesses per fault, at least)', kind: 'num', answer: Math.round(n), tol: 0.5, traps: prTraps(Math.round(n), [
      { answer: Math.round(service / (ma * slowPct / 100)), why: `Close. The fault costs ${service.toLocaleString('en-US')} − ${ma} ns more than a normal access, because EAT = ${ma} + p × (${service.toLocaleString('en-US')} − ${ma}).` },
      { answer: ma * slowPct / 100 / (service - ma), why: 'That is p, the largest fault rate. The question asks for N = 1 ÷ p.' },
      { answer: Math.round(service / ma), why: `That ignores the ${slowPct}% allowance. Set ${ma} × ${1 + slowPct / 100} ≥ (1 − p) × ${ma} + p × ${service.toLocaleString('en-US')} and solve for p.` },
    ], 0.5) }],
    steps: [
      `Allowed EAT = ${ma} × ${1 + slowPct / 100} = ${prFmt(ma * (1 + slowPct / 100))} ns.`,
      `${prFmt(ma * (1 + slowPct / 100))} ≥ (1 − p) × ${ma} + p × ${service.toLocaleString('en-US')} = ${ma} + p × ${(service - ma).toLocaleString('en-US')}.`,
      `p ≤ ${prFmt(ma * slowPct / 100)} ÷ ${(service - ma).toLocaleString('en-US')}, so N = 1 ÷ p = ${Math.round(n).toLocaleString('en-US')}.`,
    ],
  };
}

// ------------------------------------------------------------------ contiguous allocation
const PR_FIT = { first: 'first fit', best: 'best fit', worst: 'worst fit' };
/**
 * Place requests one by one into holes (sizes in address order) with a policy. Holes are separated by used
 * blocks. Returns, per request, the original hole's letter (A, B, …) or null if it must wait, plus a log.
 */
export function prAllocRun(holes, requests, policy) {
  const used = [];
  let at = 0;
  const ranges = holes.map((size, i) => { const start = at; at += size; used.push({ name: `used${i}`, start: at, size: 10 }); at += 10; return { start, end: start + size, letter: String.fromCharCode(65 + i) }; });
  let mem = allocLayout(at, used);
  const out = [];
  requests.forEach((size, k) => {
    const free = mem.blocks.filter((b) => !b.name).map((b) => ({ ...b, letter: ranges.find((g) => b.start >= g.start && b.start < g.end).letter }));
    const i = allocChoose(mem, size, policy);
    if (i < 0) { out.push({ size, letter: null, free }); return; }
    const b = mem.blocks[i];
    const letter = ranges.find((g) => b.start >= g.start && b.start < g.end).letter;
    const fits = free.filter((h) => h.size >= size);
    const tie = policy !== 'first' && fits.filter((h) => h.size === b.size).length > 1;
    out.push({ size, letter, holeSize: b.size, left: b.size - size, free, tie });
    mem = allocPlace(mem, i, `R${k}`, size);
  });
  return out;
}

/** Why each wrong choice is wrong for one request, from the holes as they are when it arrives. */
function prAllocWhyNot(x, policy, holes) {
  const orig = (L) => holes['ABCDE'.indexOf(L)];
  const fits = x.free.filter((h) => h.size >= x.size);
  const pickBy = { first: fits[0], best: fits.reduce((a, h) => (!a || h.size < a.size ? h : a), null), worst: fits.reduce((a, h) => (!a || h.size > a.size ? h : a), null) };
  const out = {};
  const letters = [...new Set(x.free.map((h) => h.letter))];
  for (const L of letters) {
    if (L === x.letter) continue;
    const h = x.free.find((f) => f.letter === L && f.size >= x.size) || x.free.find((f) => f.letter === L);
    if (h.size < x.size) { out[L] = h.size < orig(L) ? `Hole ${L} has only ${h.size} KB left after the earlier requests, too small for ${x.size} KB.` : `Hole ${L} is only ${h.size} KB, too small for ${x.size} KB.`; continue; }
    const other = Object.keys(pickBy).find((p) => p !== policy && pickBy[p] && pickBy[p].letter === L);
    const rule = policy === 'first' ? 'the first hole that fits, in address order' : policy === 'best' ? 'the smallest hole that fits' : 'the largest hole';
    out[L] = other
      ? `That is where ${PR_FIT[other]} puts it. ${PR_FIT[policy][0].toUpperCase()}${PR_FIT[policy].slice(1)} takes ${rule}: ${x.letter} (${x.holeSize} KB).`
      : `Hole ${L} (${h.size} KB) fits, but ${PR_FIT[policy]} takes ${rule}: ${x.letter} (${x.holeSize} KB).`;
  }
  // letters whose hole has been used up completely no longer appear in x.free
  for (const L of 'ABCDE') if (!(L in out) && L !== x.letter) out[L] = `Hole ${L} was used up completely by an earlier request.`;
  if (x.letter) out.waits = `Hole ${x.letter} still has ${x.holeSize} KB free, enough for ${x.size} KB.`;
  return out;
}

function prAlloc(seed) {
  const r = prRng(seed);
  const policy = ['first', 'best', 'worst'][seed % 3];
  let holes, reqs, run;
  for (let tries = 0; ; tries++) {
    holes = r.shuffle([100, 150, 200, 250, 300, 350, 400, 450, 500, 600, 700]).slice(0, 5);
    reqs = Array.from({ length: 4 }, () => r.int(8, 60) * 10 + r.int(0, 9));
    run = prAllocRun(holes, reqs, policy);
    const others = Object.keys(PR_FIT).filter((p) => p !== policy).map((p) => prAllocRun(holes, reqs, p));
    const differs = others.some((o) => o.some((x, i) => x.letter !== run[i].letter));
    if ((!run.some((x) => x.tie) && differs && run.some((x) => x.letter)) || tries > 80) break;
  }
  const letters = holes.map((_, i) => String.fromCharCode(65 + i));
  const steps = run.map((x) => {
    const fits = x.free.filter((h) => h.size >= x.size);
    const list = x.free.map((h) => `${h.letter}${h.size}`).join(', ');
    if (!x.letter) return `${x.size} KB: free holes ${list}. None is big enough, so it must wait.`;
    const why = policy === 'first' ? 'the first one that fits' : policy === 'best' ? 'the smallest that fits' : 'the largest';
    return `${x.size} KB: free holes ${list}. ${fits.length} fit${fits.length === 1 ? "s" : ""}; ${PR_FIT[policy]} takes ${why}: ${x.letter} (${x.holeSize} KB), leaving ${x.left} KB.`;
  });
  return {
    intro: `Memory has five holes, in address order. Place these requests, in order, with ${PR_FIT[policy]}.`,
    given: [
      { kind: 'table', head: ['Hole', ...letters], rows: [['Size (KB)', ...holes]] },
      { kind: 'text', text: `Requests, in order: ${reqs.map((x) => `${x} KB`).join(', ')}.` },
    ],
    note: 'A program goes at the start of its hole; what is left stays a smaller hole with the same letter. Pick "waits" if no hole is big enough.',
    asks: run.map((x, i) => ({ id: `r${i}`, label: `${x.size} KB goes in`, kind: 'choice', options: [...letters, 'waits'], answer: x.letter || 'waits', whyNot: prAllocWhyNot(x, policy, holes) })),
    steps,
  };
}

// ------------------------------------------------------------------ disk scheduling
const PR_DISK = { fcfs: 'FCFS', sstf: 'SSTF (shortest seek time first)', scan: 'SCAN (elevator)', look: 'LOOK' };
function prSstfTie(queue, head) {
  const left = queue.slice(); let pos = head;
  while (left.length) {
    const d = left.map((c) => Math.abs(c - pos)), m = Math.min(...d);
    if (d.filter((x) => x === m).length > 1) return true;
    pos = left[d.indexOf(m)]; left.splice(d.indexOf(m), 1);
  }
  return false;
}

function prDisk(seed) {
  const r = prRng(seed);
  const policy = ['fcfs', 'sstf', 'scan', 'look'][seed % 4];
  const direction = r.pick(['up', 'down']);
  let head, queue;
  do {
    head = r.int(20, 180);
    queue = r.shuffle(Array.from({ length: 199 }, (_, i) => i + 1).filter((c) => c !== head)).slice(0, r.int(6, 8));
  } while (policy === 'sstf' && prSstfTie(queue, head));
  const res = scheduleDisk(queue, head, policy, { direction, maxCylinder: 199 });
  const k = r.int(2, 4);
  const moves = res.path.slice(1).map((c, i) => `|${c} − ${res.path[i]}| = ${Math.abs(c - res.path[i])}`);
  const dirText = policy === 'scan' || policy === 'look' ? ` The head is moving ${direction === 'up' ? 'toward higher cylinders' : 'toward cylinder 0'}.` : '';
  // the same queue through the methods students confuse with this one
  const flip = direction === 'up' ? 'down' : 'up';
  const run = (p, d = direction) => scheduleDisk(queue, head, p, { direction: d, maxCylinder: 199 });
  const RULE = {
    fcfs: 'FCFS serves requests in the order they arrived, wherever they are.',
    sstf: 'SSTF always goes to the closest pending request next.',
    scan: `SCAN sweeps ${direction === 'up' ? 'up' : 'down'} first and runs all the way to cylinder ${direction === 'up' ? 199 : 0} before it turns around.`,
    look: `LOOK sweeps ${direction === 'up' ? 'up' : 'down'} first and turns around at the last request in that direction, not at the end of the disk.`,
  };
  const alts = [];
  const sweep = policy === 'scan' || policy === 'look';
  // most likely confusion first: SCAN and LOOK with each other, SSTF with LOOK, FCFS with SSTF
  const likely = { scan: ['look', 'sstf', 'fcfs'], look: ['scan', 'sstf', 'fcfs'], sstf: ['look', 'fcfs', 'scan'], fcfs: ['sstf', 'look', 'scan'] }[policy];
  likely.forEach((p, n) => {
    alts.push({ r: run(p), why: `That is the answer for ${PR_DISK[p]}. ${RULE[policy]}` });
    if (n === 0 && sweep) alts.push({ r: run(policy, flip), why: `That is the answer going ${flip === 'up' ? 'toward higher cylinders' : 'toward cylinder 0'} first. The head is moving ${direction === 'up' ? 'toward higher cylinders' : 'toward cylinder 0'}, so it keeps going that way.` });
  });
  const ordinal = ['', 'first', 'second', 'third', 'fourth'];
  const moveTraps = prTraps(res.movement, [
    ...alts.map((a) => ({ answer: a.r.movement, why: a.why })),
    { answer: res.movement - Math.abs(res.path[1] - head), why: `Count the first move too, from the head's starting cylinder ${head} to ${res.path[1]}.` },
  ], 0);
  const orderTraps = prTraps(res.order[k - 1], [
    { answer: res.order[k - 2], why: `That is the ${ordinal[k - 1]} request served. Don't count the head's starting cylinder (${head}) as a request.` },
    ...alts.map((a) => ({ answer: a.r.order[k - 1], why: a.why })),
  ], 0);
  return {
    intro: `A disk has cylinders 0–199. The head is at cylinder ${head}.${dirText} Schedule this queue with ${PR_DISK[policy]}.`,
    given: [{ kind: 'text', text: `Queue (in arrival order): ${queue.join(', ')}` }],
    note: policy === 'scan' ? 'SCAN runs all the way to the end of the disk (0 or 199) before it turns around. Count that travel.' : policy === 'look' ? 'LOOK turns around at the last request in its direction, not at the end of the disk.' : policy === 'sstf' ? 'SSTF always serves the closest pending request next.' : 'FCFS serves requests in arrival order.',
    asks: [
      { id: 'order', label: `Which cylinder is served ${ordinal[k]}?`, kind: 'num', answer: res.order[k - 1], tol: 0, traps: orderTraps },
      { id: 'move', label: 'Total head movement (cylinders)', kind: 'num', answer: res.movement, tol: 0, traps: moveTraps },
    ],
    steps: [
      `Order served: ${res.order.join(', ')}.`,
      `Head path: ${res.path.join(' → ')}.`,
      `Moves: ${moves.join(', ')}.`,
      `Total = ${res.path.slice(1).map((c, i) => Math.abs(c - res.path[i])).join(' + ')} = ${res.movement} cylinders.`,
    ],
    viz: { type: 'disk', path: res.path, order: res.order },
  };
}

// ------------------------------------------------------------------ banker's algorithm
// Pure helpers, checked against Silberschatz's five-process, three-resource example (ch. 8).
const vLE = (a, b) => a.every((x, i) => x <= b[i]);
const vAdd = (a, b) => a.map((x, i) => x + b[i]);
const vSub = (a, b) => a.map((x, i) => x - b[i]);
export const bankerNeed = (max, alloc) => max.map((m, i) => vSub(m, alloc[i]));
/** Safety algorithm. Scans for the lowest-numbered process that can finish, repeatedly. */
export function bankerSafe(available, alloc, need) {
  let work = available.slice();
  const done = alloc.map(() => false), order = [], trace = [];
  for (;;) {
    const i = done.findIndex((d, k) => !d && vLE(need[k], work));
    if (i < 0) break;
    trace.push({ i, work: work.slice(), next: vAdd(work, alloc[i]) });
    work = vAdd(work, alloc[i]); done[i] = true; order.push(i);
  }
  return { safe: done.every(Boolean), order, trace, stuck: done.map((d, k) => (d ? null : k)).filter((k) => k !== null), work };
}
/** True if `seq` (process indices) lists every process once and each can finish in that order. */
export function bankerIsSafeSequence(seq, available, alloc, need) {
  if (seq.length !== alloc.length || new Set(seq).size !== seq.length || seq.some((i) => !(i >= 0 && i < alloc.length))) return false;
  let work = available.slice();
  for (const i of seq) { if (!vLE(need[i], work)) return false; work = vAdd(work, alloc[i]); }
  return true;
}
/** Resource-request algorithm: can process i's request be granted now? */
export function bankerRequest(i, req, available, alloc, need) {
  if (!vLE(req, need[i])) return { grant: false, reason: 'more than its declared need' };
  if (!vLE(req, available)) return { grant: false, reason: 'not enough available' };
  const a2 = vSub(available, req), al2 = alloc.map((row, k) => (k === i ? vAdd(row, req) : row)), n2 = need.map((row, k) => (k === i ? vSub(row, req) : row));
  const s = bankerSafe(a2, al2, n2);
  return s.safe ? { grant: true, reason: 'the new state is safe', order: s.order } : { grant: false, reason: 'the new state would be unsafe' };
}

/** Why a proposed sequence is not safe: the first process in it that cannot finish, with the numbers. */
export function prBankerSeqWhy(seq, available, alloc, need) {
  const n = alloc.length;
  if (seq.length !== n || new Set(seq).size !== n || seq.some((i) => !(i >= 0 && i < n))) return `List each process P0 to P${n - 1} exactly once.`;
  let work = available.slice();
  for (let k = 0; k < seq.length; k++) {
    const i = seq[k];
    if (!vLE(need[i], work)) return `P${i} cannot go ${['first', 'second', 'third', 'fourth', 'fifth'][k] || `in place ${k + 1}`}: it needs ${need[i].join(' ')}, but Work is only ${work.join(' ')} at that point.`;
    work = vAdd(work, alloc[i]);
  }
  return '';
}

/** cfg: n processes, ranges = [lo, hi] total instances per resource type, req = 'none' | 'any' | 'hard' (hard: always within Available, so only the safety check decides). */
const PR_BANK_EXAM = { n: 5, ranges: [[7, 12], [4, 8], [5, 9]], req: 'any' };
function prBanker(seed, cfg = PR_BANK_EXAM) {
  const r = prRng(seed);
  const { n, ranges } = cfg, nR = ranges.length, ids = Array.from({ length: n }, (_, i) => i);
  const RES = 'ABCD'.slice(0, nR).split(''), resText = nR === 2 ? 'A and B' : `${RES.slice(0, -1).join(', ')} and ${RES[nR - 1]}`;
  const wantSafe = seed % 4 !== 3; // about a quarter of the states are unsafe
  let total, max, alloc, avail, need, s;
  for (let tries = 0; tries < 5000; tries++) {
    const t = ranges.map(([lo, hi]) => r.int(lo, hi));
    const mx = Array.from({ length: n }, () => t.map((x) => r.int(1, Math.max(1, Math.ceil(x * 0.8)))));
    const al = mx.map((m) => m.map((x) => r.int(0, x)));
    const used = al.reduce((acc, row) => vAdd(acc, row), t.map(() => 0));
    if (!vLE(used, t)) continue;
    // keep only a consistent snapshot: every variable below comes from the same draw
    total = t; max = mx; alloc = al; avail = vSub(t, used); need = bankerNeed(mx, al); s = bankerSafe(avail, al, need);
    if (s.safe === wantSafe && (s.safe || s.order.length >= 1)) break;
  }
  const P = (i) => `P${i}`, v = (a) => a.join(' ');
  const ni = r.int(0, n - 1);
  // a request to judge, from a process that still needs something
  const cand = ids.filter((k) => need[k].some((x) => x > 0));
  let ri = cand.length ? r.pick(cand) : 0;
  let req = need[ri].map((x) => (x ? r.int(0, x) : 0));
  if (req.every((x) => x === 0)) req[need[ri].findIndex((x) => x > 0) === -1 ? 0 : need[ri].findIndex((x) => x > 0)] = 1;
  if (cfg.req === 'hard') { // a request that fits in Available, so only the safety check decides
    for (let k = 0; k < 200 && !(vLE(req, avail) && req.some((x) => x > 0)); k++) { ri = r.pick(cand.length ? cand : ids); req = need[ri].map((x, j) => r.int(0, Math.min(x, avail[j]))); }
  }
  const reqRes = bankerRequest(ri, req, avail, alloc, need);
  const steps = [
    `Need = Max − Allocation: ${need.map((row, i) => `${P(i)} ${v(row)}`).join('; ')}.`,
    `Work starts as Available = ${v(avail)}.`,
    ...s.trace.map((t) => `${P(t.i)} needs ${v(need[t.i])} ≤ ${v(t.work)}, so it can finish and returns ${v(alloc[t.i])}. Work = ${v(t.next)}.`),
    s.safe
      ? `Every process can finish, so the state is safe. One safe sequence: ${s.order.map(P).join(', ')}.`
      : `No remaining process (${s.stuck.map(P).join(', ')}) has Need ≤ ${v(s.work)}, so the state is unsafe.`,
    ...(cfg.req === 'none' ? [] : [`${P(ri)} requests ${v(req)}: ${reqRes.grant ? 'grant it' : 'it must wait'}, because ${reqRes.reason}${!vLE(req, need[ri]) || !vLE(req, avail) ? '' : ` (pretend to grant it, then run the safety check on the new state)`}.`]),
  ];
  const first = s.trace[0];
  const safeWhy = s.safe
    ? { unsafe: first ? `Run the safety check: ${P(first.i)} needs ${v(need[first.i])}, which fits in Available ${v(avail)}, so it can finish and give back ${v(alloc[first.i])}. Keep going from there.` : 'Run the safety check from Available.' }
    : { safe: `Run the safety check to the end: ${s.order.length ? `after ${s.order.map(P).join(', ')} finish, Work is ${v(s.work)}` : `Work starts at ${v(s.work)}`}, and no remaining process fits (${s.stuck.map((k) => `${P(k)} needs ${v(need[k])}`).join('; ')}).` };
  const reqWhy = reqRes.grant
    ? { wait: `${P(ri)} asks for ${v(req)}: no more than its Need (${v(need[ri])}), available now (${v(avail)}), and after granting it the state is still safe (for example ${reqRes.order.map(P).join(', ')}).` }
    : { grant: reqRes.reason === 'not enough available'
      ? `It asks for ${v(req)} but only ${v(avail)} is available, so it has to wait.`
      : `Pretend to grant it: Available becomes ${v(vSub(avail, req))}. Run the safety check on that state: it gets stuck, so granting now could lead to deadlock.` };
  const asks = [
    { id: 'need', label: `Need of ${P(ni)} (${RES.join(' ')})`, kind: 'vec', answer: need[ni], traps: prTraps(need[ni], [
      { answer: max[ni], why: `That is ${P(ni)}'s Max. Need = Max − Allocation: what it may still ask for.` },
      { answer: alloc[ni], why: `That is ${P(ni)}'s Allocation. Need = Max − Allocation.` },
      { answer: vSub(alloc[ni], max[ni]), why: 'Subtract the other way round: Need = Max − Allocation.' },
      { answer: vAdd(max[ni], alloc[ni]), why: 'Subtract, don\'t add: Need = Max − Allocation.' },
    ]) },
    { id: 'safe', label: 'Is the state safe?', kind: 'choice', options: ['safe', 'unsafe'], answer: s.safe ? 'safe' : 'unsafe', whyNot: safeWhy },
  ];
  if (s.safe) {
    asks.push({
      id: 'seq', label: `Give a safe sequence (all ${n} processes in order, like P2 P0 …)`, kind: 'seq', answer: s.order,
      validate: (seq) => bankerIsSafeSequence(seq, avail, alloc, need),
      diagnose: (seq) => prBankerSeqWhy(seq, avail, alloc, need),
    });
  }
  if (cfg.req !== 'none') asks.push({ id: 'req', label: `${P(ri)} requests ${v(req)}. Grant it now?`, kind: 'choice', options: ['grant', 'wait'], answer: reqRes.grant ? 'grant' : 'wait', whyNot: reqWhy });
  return {
    intro: `${['', '', 'Two', 'Three', 'Four', 'Five'][n]} processes share ${['', '', 'two', 'three', 'four'][nR]} resource types ${resText}. Here is a snapshot of the system.`,
    given: [
      { kind: 'table', head: ['Process', 'Allocation', 'Max'], rows: alloc.map((row, i) => [P(i), v(row), v(max[i])]) },
      { kind: 'text', text: `Available: ${v(avail)}` },
    ],
    note: 'Need = Max − Allocation. A state is safe if the processes can all finish in some order, each using what is available plus what earlier ones returned.',
    asks,
    steps,
  };
}

// ================================================================== Warm-up and Challenge levels
// Exam problems are the generators above (their codes never change). Warm-up keeps the same ideas with smaller
// numbers and the basic algorithms; Challenge adds the harder textbook variants.

// ---- address translation
function prTranslateTraps(t, vaddr, pageSize) {
  return {
    page: prTraps(t.page, [
      { answer: t.offset, why: 'That is the offset. The page number is the address divided by the page size, rounded down.' },
      { answer: Math.round(vaddr / pageSize), why: 'Round down, not to the nearest: the page number is ⌊address ÷ page size⌋.' },
      { answer: t.valid ? t.frame : null, why: 'That is the frame. The page number comes from the virtual address; the page table then maps it to a frame.' },
    ]),
    offset: prTraps(t.offset, [
      { answer: t.page, why: 'That is the page number. The offset is what is left over: address mod page size.' },
      { answer: vaddr / pageSize, why: 'That is the address divided by the page size. The offset is the remainder of that division.' },
    ]),
    paddr: t.valid ? prTraps(t.paddr, [
      { answer: 'fault', why: `Entry ${t.page} is valid: the page is in frame ${t.frame}, so there is no fault.` },
      { answer: vaddr, why: 'That is the virtual address unchanged. Replace the page number with the frame number from the table.' },
      { answer: t.page * pageSize + t.offset, why: 'You used the page number. Look up the frame for that page in the page table.' },
      { answer: t.frame + t.offset, why: 'Multiply the frame number by the page size before adding the offset.' },
      { answer: t.frame * pageSize, why: 'That is where the frame starts. Add the offset.' },
    ]) : [],
  };
}

function prTranslateWarm(seed) {
  const r = prRng(seed);
  const pageSize = r.pick([256, 512, 1024]);
  const frames = r.shuffle(Array.from({ length: 14 }, (_, i) => i + 2)).slice(0, 4);
  const table = frames.map((f) => ({ frame: f, valid: true }));
  const page = r.int(0, 3), vaddr = page * pageSize + r.int(1, pageSize - 1);
  const t = translate(vaddr, pageSize, table), tr = prTranslateTraps(t, vaddr, pageSize);
  return {
    intro: `Pages are ${pageSize} bytes. A program reads virtual address ${vaddr} (decimal). Here is its page table; every page is in memory.`,
    given: [{ kind: 'table', head: ['Page', 'Frame'], rows: table.map((e, i) => [i, e.frame]) }],
    note: 'Page number = address ÷ page size, rounded down. Offset = the remainder. Physical address = frame × page size + offset.',
    asks: [
      { id: 'page', label: 'Page number', kind: 'num', answer: t.page, traps: tr.page },
      { id: 'offset', label: 'Offset', kind: 'num', answer: t.offset, traps: tr.offset },
      { id: 'paddr', label: 'Physical address', kind: 'addr', answer: t.paddr, traps: tr.paddr },
    ],
    steps: [
      `Page number = ⌊${vaddr} ÷ ${pageSize}⌋ = ${t.page}.`,
      `Offset = ${vaddr} − ${t.page} × ${pageSize} = ${t.offset}.`,
      `Page ${t.page} is in frame ${t.frame}. Physical address = ${t.frame} × ${pageSize} + ${t.offset} = ${t.paddr}.`,
    ],
  };
}

/** Challenge: a 16-bit address space in hex. Size the page table, then translate. */
function prTranslateChallenge(seed) {
  const r = prRng(seed);
  const pageSize = r.pick([256, 1024, 4096]), offsetBits = Math.log2(pageSize), pageBits = 16 - offsetBits, entries = 2 ** pageBits;
  const pte = r.pick([2, 4]);
  const fault = seed % 5 === 4;
  const page = r.int(1, entries - 1), vaddr = page * pageSize + r.int(1, pageSize - 1);
  const shownPages = [...new Set([page, ...Array.from({ length: 8 }, () => r.int(0, entries - 1))])].slice(0, 6).sort((a, b) => a - b);
  const frameList = r.shuffle(Array.from({ length: 60 }, (_, i) => i + 3));
  const table = {};
  shownPages.forEach((p, i) => { table[p] = { frame: frameList[i], valid: p === page ? !fault : r() < 0.8 }; });
  const t = translate(vaddr, pageSize, table), tr = prTranslateTraps(t, vaddr, pageSize);
  const H = (x) => hex(x, 4);
  const hexDigits = pageBits % 4 === 0 ? `the top ${pageBits / 4} hex digit${pageBits === 4 ? '' : 's'}` : `the top ${pageBits} bits`;
  return {
    intro: `A machine has 16-bit virtual addresses and ${pageSize >= 1024 ? `${pageSize / 1024} KB` : `${pageSize}-byte`} pages. Each page-table entry is ${pte} bytes. A program reads virtual address ${H(vaddr)}.`,
    given: [{ kind: 'table', head: ['Page', 'Frame', 'Valid'], rows: shownPages.map((p) => [p, table[p].frame, table[p].valid ? 'yes' : 'no']) }],
    note: 'Only some page-table entries are shown. Give the physical address in hex (0x…) or decimal, or type "fault".',
    asks: [
      { id: 'pbits', label: 'Bits for the page number', kind: 'num', answer: pageBits, tol: 0, traps: prTraps(pageBits, [
        { answer: offsetBits, why: `That is the offset: ${pageSize} = 2^${offsetBits}. The page number gets the rest of the 16 bits.` },
        { answer: 16, why: 'That is the whole address. Take away the offset bits.' },
      ], 0) },
      { id: 'entries', label: 'Entries in the page table', kind: 'num', answer: entries, tol: 0, traps: prTraps(entries, [
        { answer: pageBits, why: `That is the number of bits. With ${pageBits} bits there are 2^${pageBits} page numbers, one entry each.` },
        { answer: pageSize, why: 'That is the page size. There is one entry per page: 2^(page-number bits).' },
      ], 0) },
      { id: 'tsize', label: 'Page table size (bytes)', kind: 'num', answer: entries * pte, tol: 0, traps: prTraps(entries * pte, [
        { answer: entries, why: `That is the number of entries. Multiply by ${pte} bytes per entry.` },
        { answer: entries * pte * 8, why: 'That is in bits. The question asks for bytes.' },
        { answer: pageSize * pte, why: `Use the number of entries (2^${pageBits}), not the page size.` },
      ], 0) },
      { id: 'paddr', label: 'Physical address', kind: 'addr', answer: t.valid ? t.paddr : 'fault', hex: true, traps: tr.paddr,
        otherwise: t.valid ? '' : `Page ${t.page} is marked not valid, so the access faults.` },
    ],
    steps: [
      `${pageSize} = 2^${offsetBits}, so the low ${offsetBits} bits are the offset and the top ${pageBits} bits are the page number.`,
      `The page table needs one entry for every possible page: 2^${pageBits} = ${entries} entries × ${pte} bytes = ${entries * pte} bytes.`,
      `${H(vaddr)} = ${vaddr}. Page = ⌊${vaddr} ÷ ${pageSize}⌋ = ${t.page}; offset = ${t.offset} (${H(t.offset)}). In hex, the page number is ${hexDigits}.`,
      t.valid ? `Page ${t.page} → frame ${t.frame}. Physical address = ${t.frame} × ${pageSize} + ${t.offset} = ${t.paddr} = ${H(t.paddr)}.` : `Page ${t.page} is not valid: page fault.`,
    ],
  };
}

// ---- page replacement
function prReplaceWarm(seed) {
  const r = prRng(seed);
  const policy = seed % 2 ? 'lru' : 'fifo';
  const frames = 3, len = r.int(8, 10), pool = r.int(4, 5);
  const refs = [];
  while (refs.length < len) { const p = r.int(0, pool - 1); if (p !== refs[refs.length - 1]) refs.push(p); }
  const sim = simulatePaging(refs, frames, policy);
  const firstLoads = sim.steps.filter((s) => !s.hit && s.evicted === null).length;
  const other = policy === 'fifo' ? 'lru' : 'fifo';
  return {
    intro: `3 frames, all empty at the start. Use ${PR_PAGING[policy]} page replacement on this reference string.`,
    given: [{ kind: 'refs', items: refs }],
    note: PR_EVICT_RULE[policy],
    asks: [{ id: 'faults', label: 'Number of page faults', kind: 'num', answer: sim.faults, tol: 0, traps: prTraps(sim.faults, [
      { answer: refs.length - sim.faults, why: 'That is the number of hits. Count the references that were not already in a frame.' },
      { answer: sim.faults - firstLoads, why: `You left out the ${firstLoads} faults that fill the empty frames. The first use of a page is a fault even when a frame is free.` },
      { answer: simulatePaging(refs, frames, other).faults, why: `That is the count for ${PR_PAGING[other]}. ${PR_EVICT_RULE[policy]}` },
    ], 0) }],
    steps: [
      'Start with 3 empty frames. Every first use of a page is a fault.',
      ...sim.steps.map((s, t) => `Ref ${t + 1}: page ${s.page} → ${s.hit ? 'hit' : `fault${s.evicted !== null ? `, evicts ${s.evicted}` : ''}`}. Frames: ${s.frames.join(' ')}.`),
      `Total: ${sim.faults} page faults.`,
    ],
    viz: { type: 'frames', refs, frames, steps: sim.steps },
  };
}

/** Challenge: the Clock (second-chance) algorithm, or FIFO with 3 and with 4 frames (Bélády's anomaly). */
function prReplaceChallenge(seed) {
  const r = prRng(seed);
  if (seed % 2 === 0) {
    const frames = r.pick([3, 4]), len = r.int(12, 14), pool = frames + 2;
    let refs, sim;
    for (let k = 0; ; k++) {
      refs = [];
      while (refs.length < len) { const p = r.int(0, pool - 1); if (p !== refs[refs.length - 1]) refs.push(p); }
      sim = simulatePaging(refs, frames, 'clock');
      const fifo = simulatePaging(refs, frames, 'fifo').faults, lru = simulatePaging(refs, frames, 'lru').faults;
      if ((sim.faults !== fifo && sim.faults !== lru) || k > 200) break; // Clock must differ from both, so neither shortcut works
    }
    return {
      intro: `${frames} frames, all empty at the start. Use the Clock (second-chance) algorithm on this reference string.`,
      given: [{ kind: 'refs', items: refs }],
      note: 'Each frame has a reference bit, set to 1 when its page is loaded or used. Empty frames fill in order. On a fault with every frame full, the hand starts where it stopped last time (at first, frame 0): a page with bit 1 gets a second chance (bit cleared, hand moves on); the first page with bit 0 is evicted, and the hand moves to the next frame.',
      asks: [{ id: 'faults', label: 'Number of page faults', kind: 'num', answer: sim.faults, tol: 0, traps: prTraps(sim.faults, [
        { answer: simulatePaging(refs, frames, 'fifo').faults, why: 'That is plain FIFO. Clock skips a page whose reference bit is 1 (clearing the bit) and only evicts a page whose bit is 0.' },
        { answer: simulatePaging(refs, frames, 'lru').faults, why: 'That is exact LRU. Clock only approximates it with one reference bit per frame and a moving hand.' },
        { answer: refs.length - sim.faults, why: 'That is the number of hits.' },
      ], 0) }],
      steps: [
        ...sim.steps.map((s, t) => `Ref ${t + 1}: page ${s.page} → ${s.hit ? 'hit (its bit becomes 1)' : `fault${s.evicted !== null ? `, evicts ${s.evicted}` : ''}`}. Frames: ${s.frames.join(' ')}.`),
        `Total: ${sim.faults} page faults.`,
      ],
      viz: { type: 'frames', refs, frames, steps: sim.steps },
    };
  }
  // Bélády: random strings almost never show the anomaly, so start from Silberschatz's string, change a few
  // references while the anomaly survives, then rename the pages
  const anomaly = (c) => simulatePaging(c, 4, 'fifo').faults > simulatePaging(c, 3, 'fifo').faults;
  let refs = [1, 2, 3, 4, 1, 2, 5, 1, 2, 3, 4, 5];
  for (let k = 0, changed = 0; k < 300 && changed < 3; k++) {
    const c = refs.slice(), i = r.int(0, c.length - 1);
    c[i] = r.int(1, 5);
    if (c.every((x, j) => j === 0 || x !== c[j - 1]) && anomaly(c) && c.join() !== refs.join()) { refs = c; changed++; }
  }
  const names = r.shuffle([0, 1, 2, 3, 4, 5, 6, 7]).slice(0, 5);
  refs = refs.map((x) => names[x - 1]);
  const f3 = simulatePaging(refs, 3, 'fifo'), f4 = simulatePaging(refs, 4, 'fifo');
  return {
    intro: 'Use FIFO page replacement on this reference string twice: once with 3 frames and once with 4 frames, all empty at the start.',
    given: [{ kind: 'refs', items: refs }],
    note: PR_EVICT_RULE.fifo,
    asks: [
      { id: 'f3', label: 'Page faults with 3 frames', kind: 'num', answer: f3.faults, tol: 0, traps: prTraps(f3.faults, [
        { answer: f4.faults, why: 'That is the count with 4 frames.' },
        { answer: simulatePaging(refs, 3, 'lru').faults, why: `That is LRU's count. ${PR_EVICT_RULE.fifo}` },
      ], 0) },
      { id: 'f4', label: 'Page faults with 4 frames', kind: 'num', answer: f4.faults, tol: 0, traps: prTraps(f4.faults, [
        { answer: f3.faults, why: 'That is the count with 3 frames. Run it again with a fourth frame: the result may surprise you.' },
        { answer: simulatePaging(refs, 4, 'lru').faults, why: `That is LRU's count. ${PR_EVICT_RULE.fifo}` },
        { answer: f3.faults - 1, why: 'More frames usually means fewer faults, but not always with FIFO. Work it through.' },
      ], 0) },
    ],
    steps: [
      `3 frames: ${f3.steps.map((s) => (s.hit ? '·' : 'F')).join(' ')} → ${f3.faults} faults.`,
      `4 frames: ${f4.steps.map((s) => (s.hit ? '·' : 'F')).join(' ')} → ${f4.faults} faults.`,
      ...(f4.faults > f3.faults ? ['More memory gave more faults. This is Bélády\'s anomaly. FIFO can do this; LRU and OPT never can, because the pages they keep in n frames are always also kept in n + 1 frames (they are "stack algorithms").'] : []),
    ],
    viz: { type: 'frames', refs, frames: 4, steps: f4.steps },
  };
}

// ---- effective access time
/** TLB search time e counted on every access (Silberschatz 9th ed. §8.5.2). */
export const eatTlbSearch = (h, e, m) => h * (e + m) + (1 - h) * (e + 2 * m);
/** Two-level page table, TLB time ignored: a miss reads two table levels, then the data. */
export const eatTwoLevel = (h, m) => h * m + (1 - h) * 3 * m;

function prEatWarm(seed) {
  const r = prRng(seed);
  const h = r.pick([0.8, 0.9, 0.95, 0.99]), m = 100, e = eatTlb(h, m);
  return {
    intro: `A TLB hit ratio is ${Math.round(h * 100)}% and one memory access takes ${m} ns. Ignore the time to search the TLB.`,
    given: [],
    note: 'A TLB hit needs one memory access (the data). A miss needs two: the page table, then the data. EAT = hit ratio × hit time + miss ratio × miss time.',
    asks: [
      { id: 'miss', label: 'Time for a TLB miss (ns)', kind: 'num', answer: 2 * m, traps: prTraps(2 * m, [{ answer: m, why: 'A miss costs two memory accesses: one to read the page table, then one for the data.' }]) },
      { id: 'eat', label: 'Effective access time (ns)', kind: 'num', answer: e, traps: prTraps(e, [
        { answer: m, why: 'On a miss, count two memory accesses (page table, then data), not one.' },
        { answer: h * 2 * m + (1 - h) * m, why: `You swapped hit and miss. A hit (${Math.round(h * 100)}% of the time) needs one access; a miss needs two.` },
        { answer: 1.5 * m, why: `Weight each case by how often it happens: ${h} × hit time + ${prRound(1 - h)} × miss time.` },
      ]) },
    ],
    steps: [`Hit: ${m} ns. Miss: 2 × ${m} = ${2 * m} ns.`, `EAT = ${h} × ${m} + ${prRound(1 - h)} × ${2 * m} = ${prFmt(e)} ns.`],
  };
}

function prEatChallenge(seed) {
  const r = prRng(seed);
  const kind = seed % 3;
  if (kind === 0) {
    const eps = r.pick([10, 20]), m = r.pick([50, 100]), h = r.pick([0.8, 0.9, 0.95, 0.98]);
    const e = eatTlbSearch(h, eps, m);
    return {
      intro: `Searching the TLB takes ${eps} ns and one memory access takes ${m} ns. The TLB hit ratio is ${Math.round(h * 100)}%. Count the TLB search on every access.`,
      given: [],
      note: 'Every access searches the TLB first. A hit then needs one memory access; a miss needs two (page table, then data).',
      asks: [{ id: 'eat', label: 'Effective access time (ns)', kind: 'num', answer: e, traps: prTraps(e, [
        { answer: eatTlb(h, m), why: `You left out the TLB search. Every access spends ${eps} ns searching the TLB, hit or miss.` },
        { answer: h * (eps + m) + (1 - h) * 2 * m, why: `The TLB is searched on a miss too: a miss costs ${eps} + 2 × ${m} ns.` },
        { answer: eps + m, why: 'A miss needs two memory accesses: the page table, then the data.' },
      ]) }],
      steps: [`Hit: ${eps} + ${m} = ${eps + m} ns. Miss: ${eps} + 2 × ${m} = ${eps + 2 * m} ns.`, `EAT = ${h} × ${eps + m} + ${prRound(1 - h)} × ${eps + 2 * m} = ${prFmt(e)} ns.`],
    };
  }
  if (kind === 1) {
    const m = r.pick([10, 20, 50, 100]), h = r.pick([0.9, 0.95, 0.98, 0.99]);
    const e = eatTwoLevel(h, m);
    return {
      intro: `A system uses a two-level page table. One memory access takes ${m} ns and the TLB hit ratio is ${Math.round(h * 100)}%. Ignore the time to search the TLB.`,
      given: [],
      note: 'On a TLB miss the hardware walks the page table: one access for each level, then the data.',
      asks: [
        { id: 'miss', label: 'Time for a TLB miss (ns)', kind: 'num', answer: 3 * m, traps: prTraps(3 * m, [{ answer: 2 * m, why: 'That is a one-level table. With two levels, a miss reads the outer table, the inner table, then the data: three accesses.' }]) },
        { id: 'eat', label: 'Effective access time (ns)', kind: 'num', answer: e, traps: prTraps(e, [
          { answer: eatTlb(h, m), why: 'That is the one-level answer. A miss now needs three accesses (two table levels, then the data).' },
          { answer: h * 3 * m + (1 - h) * m, why: 'You swapped hit and miss.' },
        ]) },
      ],
      steps: [`Hit: ${m} ns. Miss: 3 × ${m} = ${3 * m} ns (outer table, inner table, data).`, `EAT = ${h} × ${m} + ${prRound(1 - h)} × ${3 * m} = ${prFmt(e)} ns.`],
    };
  }
  const eps = r.pick([5, 10, 20]), m = r.pick([50, 100]);
  const target = eps + m + r.pick([0.05, 0.1, 0.2, 0.25]) * m;
  const h = (eps + 2 * m - target) / m;
  return {
    intro: `Searching the TLB takes ${eps} ns and one memory access takes ${m} ns. What TLB hit ratio keeps the effective access time at ${prFmt(target)} ns or less? Count the TLB search on every access.`,
    given: [],
    note: 'Give the hit ratio as a percentage, like 92.5.',
    asks: [{ id: 'h', label: 'Hit ratio needed (%)', kind: 'num', answer: h * 100, tol: 0.1, traps: prTraps(h * 100, [
      { answer: h, why: 'Give it as a percentage: multiply by 100.' },
      { answer: ((2 * m - target) / m) * 100, why: `You left out the TLB search: every access also spends ${eps} ns in the TLB.` },
      { answer: (1 - h) * 100, why: 'That is the miss ratio. The hit ratio is 100% minus that.' },
    ], 0.1) }],
    steps: [
      `EAT = h × (${eps} + ${m}) + (1 − h) × (${eps} + 2 × ${m}) = ${eps + 2 * m} − ${m}h.`,
      `${eps + 2 * m} − ${m}h ≤ ${prFmt(target)} → h ≥ (${eps + 2 * m} − ${prFmt(target)}) ÷ ${m} = ${prFmt(h)}, so at least ${prFmt(h * 100)}%.`,
    ],
  };
}

// ---- contiguous allocation
function prAllocWarm(seed) {
  const r = prRng(seed);
  const policy = ['first', 'best', 'worst'][seed % 3];
  let holes, reqs, run;
  for (let tries = 0; ; tries++) {
    holes = r.shuffle([100, 150, 200, 250, 300, 400, 500]).slice(0, 4);
    reqs = Array.from({ length: 3 }, () => r.int(8, 45) * 10);
    run = prAllocRun(holes, reqs, policy);
    const others = Object.keys(PR_FIT).filter((p) => p !== policy).map((p) => prAllocRun(holes, reqs, p));
    if ((!run.some((x) => x.tie) && others.some((o) => o.some((x, i) => x.letter !== run[i].letter)) && run.every((x) => x.letter)) || tries > 80) break;
  }
  const letters = holes.map((_, i) => String.fromCharCode(65 + i));
  const why = policy === 'first' ? 'the first one that fits' : policy === 'best' ? 'the smallest that fits' : 'the largest';
  return {
    intro: `Memory has four holes, in address order. Place these requests, in order, with ${PR_FIT[policy]}.`,
    given: [{ kind: 'table', head: ['Hole', ...letters], rows: [['Size (KB)', ...holes]] }, { kind: 'text', text: `Requests, in order: ${reqs.map((x) => `${x} KB`).join(', ')}.` }],
    note: `${PR_FIT[policy][0].toUpperCase()}${PR_FIT[policy].slice(1)} takes ${why}. What is left of a hole stays a smaller hole with the same letter.`,
    asks: run.map((x, i) => ({ id: `r${i}`, label: `${x.size} KB goes in`, kind: 'choice', options: [...letters, 'waits'], answer: x.letter || 'waits', whyNot: prAllocWhyNot(x, policy, holes) })),
    steps: run.map((x) => `${x.size} KB: holes ${x.free.map((h) => `${h.letter}${h.size}`).join(', ')} → ${x.letter ? `${x.letter} (${x.holeSize} KB), leaving ${x.left} KB` : 'none fits, it waits'}.`),
  };
}

/** Challenge: programs start and exit; freed blocks merge with neighbouring holes; answers are addresses. */
function prAllocChallenge(seed) {
  const r = prRng(seed);
  const policy = ['first', 'best', 'worst'][seed % 3];
  const mapText = (mem) => mem.blocks.map((b) => `${b.name || 'hole'} ${b.start}–${b.start + b.size - 1}`).join(', ');
  let found = null, last = null;
  for (let tries = 0; tries < 400 && !found; tries++) {
    const first4 = ['A', 'B', 'C', 'D'].map((name) => ({ op: 'start', name, size: r.int(10, 28) * 10 }));
    const exits = r.shuffle(['A', 'B', 'C', 'D']).slice(0, 2);
    const later = ['E', 'F', 'G'].map((name) => ({ op: 'start', name, size: r.int(6, 40) * 10 + r.int(0, 9) }));
    const events = [...first4, { op: 'exit', name: exits[0] }, later[0], { op: 'exit', name: exits[1] }, later[1], later[2]];
    let mem = allocLayout(1000, [{ name: 'OS', start: 0, size: 100 }]);
    const log = [], qs = [];
    let ok = true, merged = false;
    for (const e of events) {
      if (e.op === 'exit') {
        const holesBefore = mem.blocks.filter((b) => !b.name).length;
        mem = allocFree(mem, e.name);
        if (mem.blocks.filter((b) => !b.name).length <= holesBefore) merged = true;
        log.push(`${e.name} exits → ${mapText(mem)}`);
        continue;
      }
      const fits = mem.blocks.filter((b) => !b.name && b.size >= e.size);
      const pick = (p) => { const i = allocChoose(mem, e.size, p); return i < 0 ? null : mem.blocks[i].start; };
      for (const p of ['best', 'worst']) {
        if (!fits.length) break;
        const target = p === 'best' ? Math.min(...fits.map((b) => b.size)) : Math.max(...fits.map((b) => b.size));
        if (fits.filter((b) => b.size === target).length > 1) ok = false; // no ties for best or worst fit
      }
      const at = pick(policy);
      if (e.name >= 'E') qs.push({ name: e.name, size: e.size, at, other: Object.keys(PR_FIT).filter((p) => p !== policy).map((p) => ({ p, at: pick(p) })), holes: mem.blocks.filter((b) => !b.name).map((b) => ({ ...b })) });
      if (at === null) { if (e.name < 'E') ok = false; log.push(`${e.name} (${e.size} KB) waits: no hole is big enough → ${mapText(mem)}`); continue; }
      mem = allocPlace(mem, allocChoose(mem, e.size, policy), e.name, e.size);
      log.push(`${e.name} (${e.size} KB) starts at ${at} → ${mapText(mem)}`);
    }
    const differs = qs.some((q) => q.other.some((o) => o.at !== q.at));
    const placed = qs.filter((q) => q.at !== null).length;
    last = { events, log, qs, mem };
    if (ok && merged && differs && placed >= 2) found = last;
  }
  const { events, log, qs, mem } = found || last;
  const holesEnd = mem.blocks.filter((b) => !b.name), largest = Math.max(0, ...holesEnd.map((b) => b.size)), free = holesEnd.reduce((s, b) => s + b.size, 0);
  const Fit = `${PR_FIT[policy][0].toUpperCase()}${PR_FIT[policy].slice(1)}`;
  const rule = policy === 'first' ? 'the lowest-address hole that fits' : policy === 'best' ? 'the smallest hole that fits' : 'the largest hole';
  const ask = (q) => ({
    id: `at${q.name}`, label: `Where does ${q.name} (${q.size} KB) start?`, kind: 'addr', word: 'waits', answer: q.at === null ? 'waits' : q.at,
    traps: prTraps(q.at === null ? 'waits' : q.at, [
      ...(q.at !== null ? [{ answer: 'waits', why: `There is room: the hole at ${q.at} has ${q.holes.find((h) => h.start === q.at).size} KB free.` }] : []),
      ...q.other.map((o) => ({ answer: o.at === null ? 'waits' : o.at, why: `That is where ${PR_FIT[o.p]} puts it. ${Fit} takes ${rule}.` })),
    ], 0),
    otherwise: `When ${q.name} arrives the holes are: ${q.holes.map((h) => `${h.start}–${h.start + h.size - 1} (${h.size} KB)`).join(', ')}. Remember that a freed block merges with a hole next to it.`,
  });
  return {
    intro: `Memory is 1000 KB, addresses 0–999 (in KB); the OS uses 0–99. Programs start and exit in this order. Place each with ${PR_FIT[policy]}. When a program exits, its block becomes a hole and merges with any hole next to it.`,
    given: [{ kind: 'table', head: ['Step', 'Event'], rows: events.map((e, i) => [i + 1, e.op === 'exit' ? `${e.name} exits` : `${e.name} starts, ${e.size} KB`]) }],
    note: 'Answer with the start address of the block each program gets, or "waits" if no hole is big enough. A program goes at the start (lowest address) of its hole.',
    asks: [...qs.map(ask), { id: 'largest', label: 'Largest hole at the end (KB)', kind: 'num', answer: largest, tol: 0, traps: prTraps(largest, [
      { answer: free, why: `That is all the free memory added up (${free} KB). It is split into holes, and the largest single one is smaller: that gap is external fragmentation.` },
    ], 0) }],
    steps: [...log, `At the end: ${free} KB free in ${holesEnd.length} hole${holesEnd.length === 1 ? '' : 's'}; the largest is ${largest} KB.`],
  };
}

// ---- disk scheduling
function prDiskWarm(seed) {
  const r = prRng(seed);
  const policy = seed % 2 ? 'sstf' : 'fcfs';
  let head, queue;
  do { head = r.int(30, 170); queue = r.shuffle(Array.from({ length: 199 }, (_, i) => i + 1).filter((c) => c !== head)).slice(0, 5); } while (prSstfTie(queue, head));
  const res = scheduleDisk(queue, head, policy), other = scheduleDisk(queue, head, policy === 'fcfs' ? 'sstf' : 'fcfs');
  return {
    intro: `The head is at cylinder ${head}. Schedule this queue with ${PR_DISK[policy]}.`,
    given: [{ kind: 'text', text: `Queue (in arrival order): ${queue.join(', ')}` }],
    note: policy === 'sstf' ? 'SSTF always serves the closest pending request next.' : 'FCFS serves requests in arrival order.',
    asks: [{ id: 'move', label: 'Total head movement (cylinders)', kind: 'num', answer: res.movement, tol: 0, traps: prTraps(res.movement, [
      { answer: other.movement, why: `That is the answer for ${policy === 'fcfs' ? 'SSTF' : 'FCFS'}. ${policy === 'fcfs' ? 'FCFS serves requests in the order they arrived.' : 'SSTF always goes to the closest request next.'}` },
      { answer: res.movement - Math.abs(res.path[1] - head), why: `Count the first move too, from the head's starting cylinder ${head} to ${res.path[1]}.` },
    ], 0) }],
    steps: [`Head path: ${res.path.join(' → ')}.`, `Total = ${res.path.slice(1).map((c, i) => Math.abs(c - res.path[i])).join(' + ')} = ${res.movement} cylinders.`],
    viz: { type: 'disk', path: res.path, order: res.order },
  };
}

/** Challenge: C-SCAN or C-LOOK, and the seek time that movement costs. */
function prDiskChallenge(seed) {
  const r = prRng(seed);
  const policy = seed % 2 ? 'clook' : 'cscan';
  const name = policy === 'cscan' ? 'C-SCAN' : 'C-LOOK';
  const direction = r.pick(['up', 'down']), up = direction === 'up';
  let head, queue;
  do { head = r.int(40, 160); queue = r.shuffle(Array.from({ length: 199 }, (_, i) => i + 1).filter((c) => c !== head)).slice(0, 7); } while (!queue.some((c) => (up ? c < head : c > head)));
  const per = r.pick([0.1, 0.2, 0.5]);
  const run = (p, d = direction) => scheduleDisk(queue, head, p, { direction: d, maxCylinder: 199 });
  const res = run(policy);
  // the return trip: C-SCAN's end-to-end jump, or C-LOOK's jump from the last request to the furthest one behind
  const behind = queue.filter((c) => (up ? c < head : c > head)).length;
  const jumpTo = policy === 'cscan' ? res.path.indexOf(up ? 0 : 199, 1) : res.path.length - behind;
  const jump = Math.abs(res.path[jumpTo] - res.path[jumpTo - 1]);
  const twin = policy === 'cscan' ? 'clook' : 'cscan', twinName = policy === 'cscan' ? 'C-LOOK' : 'C-SCAN';
  const seek = res.movement * per;
  const moveTraps = prTraps(res.movement, [
    { answer: res.movement - jump, why: `Count the return trip too (${jump} cylinders): in this course the head's jump back is head movement.` },
    { answer: run(twin).movement, why: `That is ${twinName}. ${policy === 'cscan' ? `C-SCAN runs to the end of the disk (cylinder ${up ? 199 : 0}) and returns to the other end (${up ? 0 : 199}).` : 'C-LOOK only goes as far as the last request, then jumps back to the furthest request on the other side.'}` },
    { answer: run(policy === 'cscan' ? 'scan' : 'look').movement, why: `That is ${policy === 'cscan' ? 'SCAN' : 'LOOK'}, which serves requests on the way back. ${name} only serves in one direction: it jumps back and sweeps the same way again.` },
    { answer: run(policy, up ? 'down' : 'up').movement, why: `That is the answer sweeping ${up ? 'toward cylinder 0' : 'toward higher cylinders'}. The head is moving ${up ? 'toward higher cylinders' : 'toward cylinder 0'}.` },
  ], 0);
  return {
    intro: `A disk has cylinders 0–199. The head is at cylinder ${head}, moving ${up ? 'toward higher cylinders' : 'toward cylinder 0'}. Schedule this queue with ${name}. Moving the head costs ${per} ms per cylinder.`,
    given: [{ kind: 'text', text: `Queue (in arrival order): ${queue.join(', ')}` }],
    note: `${policy === 'cscan' ? `C-SCAN serves requests only while moving ${up ? 'up' : 'down'}. At the end of the disk (${up ? 199 : 0}) it returns to the other end (${up ? 0 : 199}) without serving anything, then sweeps ${up ? 'up' : 'down'} again.` : `C-LOOK serves requests only while moving ${up ? 'up' : 'down'}. After the last request in that direction it jumps back to the furthest request on the other side, then sweeps ${up ? 'up' : 'down'} again.`} Count the return trip as head movement (some books leave it out).`,
    asks: [
      { id: 'move', label: 'Total head movement (cylinders)', kind: 'num', answer: res.movement, tol: 0, traps: moveTraps },
      { id: 'seek', label: 'Total seek time (ms)', kind: 'num', answer: seek, traps: prTraps(seek, [
        { answer: res.movement, why: `That is the movement in cylinders. Multiply by ${per} ms per cylinder.` },
        ...moveTraps.map((t) => ({ answer: t.answer * per, why: t.why })),
      ]) },
    ],
    steps: [
      `Order served: ${res.order.join(', ')}.`,
      `Head path: ${res.path.join(' → ')} (the jump back is ${jump} cylinders).`,
      `Total = ${res.path.slice(1).map((c, i) => Math.abs(c - res.path[i])).join(' + ')} = ${res.movement} cylinders.`,
      `Seek time = ${res.movement} × ${per} = ${prFmt(seek)} ms.`,
    ],
    viz: { type: 'disk', path: res.path, order: res.order },
  };
}

// ------------------------------------------------------------------ public API
export const PRACTICE_LEVELS = [
  { id: 'warm', letter: 'w', title: 'Warm-up', blurb: 'Smaller numbers and the basic algorithms. Start here.' },
  { id: 'exam', letter: 'e', title: 'Exam', blurb: 'The size and mix of a typical exam question.' },
  { id: 'challenge', letter: 'c', title: 'Challenge', blurb: 'Harder variants: I/O and MLFQ, hex addresses, Clock and Bélády, C-SCAN, programs exiting, four resource types.' },
];
const PR_GEN = {
  sched: { warm: prSchedWarm, exam: prSched, challenge: prSchedChallenge },
  translate: { warm: prTranslateWarm, exam: prTranslate, challenge: prTranslateChallenge },
  replace: { warm: prReplaceWarm, exam: prReplace, challenge: prReplaceChallenge },
  eat: { warm: prEatWarm, exam: prEat, challenge: prEatChallenge },
  alloc: { warm: prAllocWarm, exam: prAlloc, challenge: prAllocChallenge },
  disk: { warm: prDiskWarm, exam: prDisk, challenge: prDiskChallenge },
  banker: {
    warm: (seed) => prBanker(seed, { n: 4, ranges: [[4, 7], [3, 6]], req: 'none' }),
    exam: (seed) => prBanker(seed),
    challenge: (seed) => prBanker(seed, { n: 5, ranges: [[6, 10], [4, 8], [5, 9], [3, 7]], req: 'hard' }),
  },
};

/** Build problem `seed` (a whole number from 1 to 9999) for a topic, at a level ('warm', 'exam' or 'challenge'). */
export function makePractice(topic, seed, level = 'exam') {
  const gen = PR_GEN[topic] && PR_GEN[topic][level];
  if (!gen) throw new Error(`Unknown practice topic or level ${topic} ${level}`);
  return { topic, seed, level, ...gen(seed) };
}

/** Problem codes: topic-letter+number, like sched-e4821 (Exam), sched-w12, sched-c300. A bare number means Exam. */
export function practiceCode(p) { return `${p.topic}-${PRACTICE_LEVELS.find((l) => l.id === p.level).letter}${p.seed}`; }
export function parsePracticeCode(text) {
  const m = String(text).trim().toLowerCase().replace(/^#?practice-/, '').match(/^([a-z]+)[\s/#-]*([wec]?)\s*(\d{1,4})$/);
  if (!m || !PR_GEN[m[1]] || Number(m[3]) < 1) return null;
  return { topic: m[1], level: PRACTICE_LEVELS.find((l) => l.letter === (m[2] || 'e')).id, seed: Number(m[3]) };
}

/** Parse a number the way a student might type it: "5.67", "17/3", "1,200", "12 ns", "0x1F". */
export function prParseNum(raw) {
  let s = String(raw).trim().toLowerCase().replace(/,/g, '').replace(/\s*(ns|ms|kb|bytes?|cylinders?|units?|times|x|×)$/, '').trim();
  if (/^0x[0-9a-f]+$/.test(s)) return parseInt(s, 16);
  const frac = s.match(/^(-?\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)$/);
  if (frac) return Number(frac[1]) / Number(frac[2]);
  if (!/^-?(\d+\.?\d*|\.\d+)(e-?\d+)?$/.test(s)) return null;
  return Number(s);
}

/** Show an answer the way the solution prints it. */
export function practiceAnswerText(ask) {
  if (ask.kind === 'num') return prFmt(ask.answer);
  if (ask.kind === 'vec') return ask.answer.join(' ');
  if (ask.kind === 'seq') return ask.answer.map((i) => `P${i}`).join(', ');
  if (ask.kind === 'addr') return ask.answer === 'fault' ? 'page fault' : ask.answer === 'waits' ? 'waits' : ask.hex ? `${hex(ask.answer, 4)} (${ask.answer})` : String(ask.answer);
  return String(ask.answer);
}

/**
 * Check one typed answer. Returns { ok, empty, hint, diagnosed }. When the answer is wrong in a recognised
 * way (it matches a trap, or a choice's whyNot, or a sequence's diagnosis), hint names the slip and
 * diagnosed is true; otherwise hint is a general nudge or empty.
 */
export function practiceCheck(ask, raw) {
  const s = String(raw ?? '').trim();
  if (!s) return { ok: false, empty: true, hint: '', diagnosed: false };
  const wrong = (why, fallback = '') => (why ? { ok: false, empty: false, hint: why, diagnosed: true } : { ok: false, empty: false, hint: fallback || ask.otherwise || '', diagnosed: false });
  const trapFor = (val, tol) => (ask.traps || []).find((t) => prSame(t.answer, val, tol))?.why || '';
  if (ask.kind === 'choice') return s === ask.answer ? { ok: true, empty: false, hint: '', diagnosed: false } : wrong(ask.whyNot?.[s]);
  if (ask.kind === 'num') {
    const x = prParseNum(s);
    if (x === null) return wrong('', 'Type a number, like 6.25 or 25/4.');
    const tol = ask.tol ?? 0.01;
    if (Math.abs(x - ask.answer) <= tol + 1e-9) return { ok: true, empty: false, hint: '', diagnosed: false };
    return wrong(trapFor(x, tol), Math.abs(x - ask.answer) <= 0.1 && !Number.isInteger(ask.answer) ? 'Close. Round to two decimal places.' : '');
  }
  if (ask.kind === 'addr') {
    const word = ask.word || 'fault';
    const val = new RegExp(word.slice(0, 4), 'i').test(s) ? word : prParseNum(s.replace(/\s*\(.*\)$/, ''));
    if (val === null) return wrong('', `Type an address in decimal (or 0x… hex), or "${word}".`);
    if (val === ask.answer) return { ok: true, empty: false, hint: '', diagnosed: false };
    return wrong(trapFor(val, 0));
  }
  if (ask.kind === 'vec') {
    const xs = s.split(/[\s,()<>[\]]+/).filter(Boolean).map(Number);
    if (xs.some((x) => !Number.isFinite(x))) return wrong('', `Type ${ask.answer.length} numbers, like ${ask.answer.map((_, i) => i + 1).join(' ')}.`);
    if (prSame(xs, ask.answer, 0)) return { ok: true, empty: false, hint: '', diagnosed: false };
    return wrong(trapFor(xs, 0));
  }
  if (ask.kind === 'seq') {
    const xs = s.toUpperCase().split(/[\s,<>()→]+|-+>?/).filter(Boolean).map((t) => Number(t.replace(/^P/, '')));
    if (xs.some((x) => !Number.isInteger(x))) return wrong('', 'Type process names in order, like P1 P3 P4 P0 P2.');
    if (ask.validate(xs)) return { ok: true, empty: false, hint: '', diagnosed: false };
    return wrong(ask.diagnose ? ask.diagnose(xs) : '');
  }
  throw new Error(`Unknown answer kind ${ask.kind}`);
}
