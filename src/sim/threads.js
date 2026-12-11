// Lock Step: the concurrency game. Pure rules, no DOM. Tested in test/threads.test.js.
//
// A few threads run tiny programs side by side. Every step is one atomic operation (load a shared variable into
// a register, add, store, lock, unlock, semaphore wait/signal, put/take on a bounded buffer). The player (or the
// explorer) decides which runnable thread takes the next step. The explorer tries every possible ordering and
// counts the outcomes, which is how the game proves that code is (or is not) correct.

// ---------------------------------------------------------------- the machine
/** Flatten a program's lines into one op list per thread, resolving jumps (op.to is a line index). */
export function compile(program) {
  return program.threads.map((th) => {
    const ops = [], lineStart = [];
    th.lines.forEach((ln, li) => { lineStart[li] = ops.length; ln.ops.forEach((op) => ops.push({ ...op, line: li })); });
    lineStart[th.lines.length] = ops.length;
    for (const op of ops) if (op.op === 'iflt') op.target = lineStart[op.to];
    return { name: th.name, lines: th.lines.map((l) => l.text), ops };
  });
}

export function initState(program) {
  const th = compile(program), init = program.init || {};
  return {
    th, pcs: th.map(() => 0), regs: th.map(() => ({})), vars: { ...(init.vars || {}) },
    locks: Object.fromEntries((init.locks || []).map((l) => [l, null])), sems: { ...(init.sems || {}) },
    buf: [], cap: init.cap ?? Infinity, produced: 0, error: null, history: [],
  };
}
const clone = (s) => ({ ...s, pcs: [...s.pcs], regs: s.regs.map((r) => ({ ...r })), vars: { ...s.vars }, locks: { ...s.locks }, sems: { ...s.sems }, buf: [...s.buf], history: [...s.history] });

export const isDone = (s, t) => s.pcs[t] >= s.th[t].ops.length;
export const currentOp = (s, t) => s.th[t].ops[s.pcs[t]] || null;

/** Why thread t cannot take its next step right now, or null if it can. */
export function blockedBy(s, t) {
  const op = currentOp(s, t);
  if (!op) return null;
  if (op.op === 'lock' && s.locks[op.l] !== null && s.locks[op.l] !== t) return { kind: 'lock', l: op.l, holder: s.locks[op.l] };
  if (op.op === 'wait' && s.sems[op.s] <= 0) return { kind: 'sem', s: op.s };
  return null;
}
export const runnable = (s) => (s.error ? [] : s.th.map((_, t) => t).filter((t) => !isDone(s, t) && !blockedBy(s, t)));

/** Take one step on thread t. Returns a new state; the old one is unchanged. */
export function step(s0, t) {
  if (!runnable(s0).includes(t)) throw new Error(`Thread ${t + 1} cannot step now.`);
  const s = clone(s0), op = currentOp(s, t), r = s.regs[t];
  let next = s.pcs[t] + 1;
  switch (op.op) {
    case 'load': r[op.reg] = s.vars[op.var]; break;
    case 'store': s.vars[op.var] = r[op.reg]; break;
    case 'addi': r[op.reg] += op.n; break;
    case 'muli': r[op.reg] *= op.n; break;
    case 'addv': s.vars[op.var] += op.n; break; // one atomic update of a shared variable
    case 'iflt': if (r[op.reg] < op.n) next = op.target; break;
    case 'lock': if (s.locks[op.l] === t) s.error = { type: 'relock', t }; else s.locks[op.l] = t; break;
    case 'unlock': if (s.locks[op.l] !== t) s.error = { type: 'unlock', t }; else s.locks[op.l] = null; break;
    case 'wait': s.sems[op.s]--; break;
    case 'signal': s.sems[op.s]++; break;
    case 'put': if (s.buf.length >= s.cap) s.error = { type: 'overflow', t }; else s.buf.push(++s.produced); break;
    case 'take': if (!s.buf.length) s.error = { type: 'underflow', t }; else s.buf.shift(); break;
    case 'work': break;
    default: throw new Error(`Unknown op ${op.op}`);
  }
  s.pcs[t] = next;
  s.history.push(t);
  return s;
}

/** null while the run can continue; otherwise how it ended. */
export function ending(s) {
  if (s.error) return { end: 'error', type: s.error.type, t: s.error.t };
  if (s.th.every((_, t) => isDone(s, t))) return { end: 'done' };
  if (!runnable(s).length) return { end: 'deadlock' };
  return null;
}

export const ERROR_TEXT = {
  overflow: 'the producer put an item into a full buffer (overflow)',
  underflow: 'the consumer took from an empty buffer (underflow)',
  relock: 'a thread tried to lock a lock it already holds',
  unlock: 'a thread unlocked a lock it does not hold',
};

/** Classify a finished run with the level's outcome function. */
export function judge(level, s) {
  const e = ending(s);
  if (!e) return null;
  if (e.end === 'deadlock') return { ...e, key: 'deadlock', good: false, label: 'Deadlock: every unfinished thread is waiting for something another one holds.' };
  if (e.end === 'error') return { ...e, key: `error:${e.type}`, good: false, label: `Error: ${ERROR_TEXT[e.type]}.` };
  return { ...e, ...level.outcome(s) };
}

/**
 * Try every possible ordering (every choice of runnable thread at every step). Counts complete orderings by
 * outcome and keeps the first schedule found for each outcome, so the game can replay an example.
 */
export function explore(level, choice, limit = 200000) {
  const start = initState(level.build(choice));
  const by = {};
  let total = 0;
  const walk = (s) => {
    const j = judge(level, s);
    if (j) {
      total++;
      const b = by[j.key] || (by[j.key] = { key: j.key, label: j.label, good: j.good, end: j.end, type: j.type, count: 0, example: s.history });
      b.count++;
      if (total > limit) throw new Error('too many orderings');
      return;
    }
    for (const t of runnable(s)) walk(step(s, t));
  };
  walk(start);
  const sum = (f) => Object.values(by).filter(f).reduce((a, b) => a + b.count, 0);
  return { total, outcomes: Object.values(by).sort((a, b) => b.good - a.good || b.count - a.count), good: sum((b) => b.good), bad: sum((b) => !b.good && b.end === 'done'), deadlock: sum((b) => b.end === 'deadlock'), errors: sum((b) => b.end === 'error') };
}

/** Replay a schedule (list of thread indexes) from the start. */
export function replay(level, choice, schedule) {
  let s = initState(level.build(choice));
  for (const t of schedule) s = step(s, t);
  return s;
}

// ---------------------------------------------------------------- building blocks for level code
const load = (v, reg = 'r') => ({ op: 'load', reg, var: v, text: `${reg} = ${v}` });
const store = (v, reg = 'r') => ({ op: 'store', reg, var: v, text: `${v} = ${reg}` });
const addi = (n, reg = 'r') => ({ op: 'addi', reg, n, text: `${reg} = ${reg} ${n < 0 ? '−' : '+'} ${Math.abs(n)}` });
const lock = (l) => ({ op: 'lock', l, text: `lock(${l})` });
const unlock = (l) => ({ op: 'unlock', l, text: `unlock(${l})` });
const wait = (sem) => ({ op: 'wait', s: sem, text: `wait(${sem})` });
const signal = (sem) => ({ op: 'signal', s: sem, text: `signal(${sem})` });
const line = (text, ...ops) => ({ text, ops });
const single = (op) => line(op.text, op); // a line that is one step

const counterOutcome = (s) => (s.vars.count === 2
  ? { key: 'right', good: true, label: 'count = 2. Both updates counted.' }
  : { key: `lost${s.vars.count}`, good: false, label: `count = ${s.vars.count}. An update was lost: both threads read the same old value.` });

// ---------------------------------------------------------------- the levels
export const LOCK_LEVELS = [
  {
    id: 'l1', title: 'Lost Update',
    intro: 'Two threads share one variable, count, which starts at 0. Each runs count = count + 1. That one line is really three steps for the CPU: load count into a register, add 1, store it back. You choose which thread takes the next step.',
    build: () => ({ init: { vars: { count: 0 } }, threads: ['Thread 1', 'Thread 2'].map((name) => ({ name, lines: [line('count = count + 1', load('count'), addi(1), store('count'))] })) }),
    outcome: counterOutcome,
    goals: [
      { kind: 'reach', match: (j) => !j.good, label: 'Lose an update: finish with count = 1' },
      { kind: 'reach', match: (j) => j.good, label: 'Get the right answer: count = 2' },
      { kind: 'predict', label: 'Predict how many orderings give the right answer' },
    ],
    lesson: 'This is a race condition: the result depends on the timing of the threads. Any switch between a thread\'s load and its store lets the other thread read the same old value, and one update is lost. Only the orderings where one thread finishes before the other starts are correct.',
    real: 'Real CPUs behave the same way. Even a single x86 instruction like add [count], 1 reads and writes memory in separate steps, so two cores can lose an update unless the instruction carries the lock prefix. Languages offer atomic counters (std::atomic in C++, AtomicInteger in Java) built on such instructions.',
  },
  {
    id: 'l2', title: 'Check, Then Act',
    intro: 'A shared bank balance is $100. Two ATMs each try to withdraw $100: check that the balance is at least 100, take 100 off, then hand out the cash. Only one withdrawal should succeed.',
    build: () => ({ init: { vars: { balance: 100, cash: 0 } }, threads: ['ATM 1', 'ATM 2'].map((name) => ({ name, lines: [
      line('if (balance >= 100) {', load('balance'), { op: 'iflt', reg: 'r', n: 100, to: 3, text: 'if r < 100, skip to the end' }),
      line('    balance = balance − 100', load('balance'), addi(-100), store('balance')),
      line('    hand out $100  }', { op: 'addv', var: 'cash', n: 100, text: 'cash = cash + 100' }),
    ] })) }),
    outcome: (s) => {
      const { balance: b, cash: c } = s.vars;
      if (b < 0) return { key: 'overdrawn', good: false, label: `Balance $${b}: the account is overdrawn. Both ATMs passed the check before either took the money.` };
      if (b + c > 100) return { key: 'free-money', good: false, label: `$${c} handed out but the balance is $${b}: money from nowhere. Both checked, both read $100, and one update was lost.` };
      return { key: 'right', good: true, label: `Balance $${b}, $${c} handed out. One withdrawal went through and the other was refused.` };
    },
    goals: [
      { kind: 'reach', match: (j) => !j.good, label: 'Break it: overdraw the account or hand out free money' },
      { kind: 'reach', match: (j) => j.good, label: 'Run it correctly: one withdrawal refused' },
      { kind: 'predict', label: 'Predict how many orderings are correct' },
    ],
    lesson: 'The check and the action are separate steps, so the world can change in between. This "check-then-act" (time-of-check to time-of-use) race needs the check and the update to happen as one indivisible unit.',
    real: 'Time-of-check to time-of-use (TOCTOU) races are a classic security hole: a program checks that a file is safe to open, an attacker swaps the file in the gap, and the program opens the attacker\'s file. The fix is the same: make the check and the use one atomic operation.',
  },
  {
    id: 'l3', title: 'Lock It',
    intro: 'Back to count = count + 1, shown here as its three steps, with a log line after it. Put a lock (a mutex) around some of the steps. A thread that reaches lock(m) while the other holds m has to wait. Then prove your choice by trying every ordering.',
    choices: [
      { id: 'none', label: 'No lock' },
      { id: 'store', label: 'Lock around the store only' },
      { id: 'loadadd', label: 'Lock around the load and the add' },
      { id: 'inc', label: 'Lock around all three steps of count = count + 1' },
      { id: 'all', label: 'Lock around everything, including the log line' },
    ],
    defaultChoice: 'none',
    build: (choice = 'none') => {
      const span = { none: null, store: [2, 2], loadadd: [0, 1], inc: [0, 2], all: [0, 3] }[choice];
      const ops = [load('count'), addi(1), store('count'), { op: 'work', text: 'log("done")' }];
      const lines = [];
      ops.forEach((op, i) => {
        if (span && i === span[0]) lines.push(single(lock('m')));
        lines.push(single(op));
        if (span && i === span[1]) lines.push(single(unlock('m')));
      });
      return { init: { vars: { count: 0 }, locks: ['m'] }, threads: ['Thread 1', 'Thread 2'].map((name) => ({ name, lines })) };
    },
    outcome: counterOutcome,
    goals: [
      { kind: 'prove', test: (st) => st.bad === 0 && st.deadlock === 0 && st.errors === 0, label: 'Prove that no ordering can lose an update' },
      { kind: 'prove', test: (st, choice) => st.bad === 0 && st.deadlock === 0 && st.errors === 0 && choice === 'inc', label: 'Do it with the smallest possible critical section' },
      { kind: 'reach', when: 'store', match: (j) => !j.good, label: 'Show by hand why "lock around the store only" fails' },
    ],
    lesson: 'The steps between lock and unlock form a critical section: only one thread can be inside it at a time (mutual exclusion). It has to cover every step from reading the shared value to writing it back. Anything more, like the log line, is safe but makes other threads wait for no reason.',
    real: 'In C you would write pthread_mutex_lock(&m) and pthread_mutex_unlock(&m); Java has synchronized; Python has threading.Lock. Locks are built on atomic instructions like compare-and-swap, and on Linux a futex lets a waiting thread sleep in the kernel instead of spinning.',
  },
  {
    id: 'l4', title: 'Deadly Embrace',
    intro: 'Two threads move money between accounts A and B, and each locks both accounts first. Thread 1 moves money from A to B, so it locks A, then B. Thread 2 moves money from B to A. In which order should it take the locks?',
    choices: [
      { id: 'BA', label: 'Thread 2 locks B, then A (the account it takes from first)' },
      { id: 'AB', label: 'Thread 2 locks A, then B (the same order as Thread 1)' },
    ],
    defaultChoice: 'BA',
    build: (choice = 'BA') => {
      const t1 = [single(lock('A')), single(lock('B')), single({ op: 'work', text: 'move $10 from A to B' }), single(unlock('B')), single(unlock('A'))];
      const [x, y] = choice === 'AB' ? ['A', 'B'] : ['B', 'A'];
      const t2 = [single(lock(x)), single(lock(y)), single({ op: 'work', text: 'move $10 from B to A' }), single(unlock(y)), single(unlock(x))];
      return { init: { locks: ['A', 'B'] }, threads: [{ name: 'Thread 1', lines: t1 }, { name: 'Thread 2', lines: t2 }] };
    },
    outcome: () => ({ key: 'right', good: true, label: 'Both transfers finished.' }),
    goals: [
      { kind: 'reach', when: 'BA', match: (j) => j.end === 'deadlock', label: 'By hand, get the threads stuck forever (deadlock)' },
      { kind: 'reach', when: 'BA', match: (j) => j.good, label: 'With the same code, finish both transfers by hand' },
      { kind: 'prove', test: (st) => st.deadlock === 0 && st.bad === 0 && st.errors === 0, label: 'Change the code so that no ordering can deadlock' },
    ],
    lesson: 'Deadlock needs four things at once: locks only one thread can hold (mutual exclusion), threads holding one lock while waiting for another (hold and wait), no way to take a lock away (no preemption), and a cycle of waiting (circular wait). Taking locks in one agreed order makes a cycle impossible.',
    real: 'Kernels document the order in which their locks must be taken. Linux checks it while running with a tool called lockdep, which warns the first time two locks are ever taken in an order that could deadlock, even if no deadlock actually happened.',
  },
  {
    id: 'l5', title: 'Bounded Buffer',
    intro: 'A producer makes 2 items and a consumer uses them, passing them through a buffer that holds just 1. Semaphores count: empty starts at 1 (free slots), full at 0 (items waiting). wait() takes one, or blocks until it can; signal() gives one back.',
    choices: [
      { id: 'none', label: 'No synchronization: just put and take' },
      { id: 'fullonly', label: 'Only the full semaphore: the consumer waits for items, the producer never waits' },
      { id: 'early', label: 'Both semaphores, but the producer signals full before it puts the item' },
      { id: 'both', label: 'Both semaphores: wait(empty), put, signal(full) / wait(full), take, signal(empty)' },
    ],
    defaultChoice: 'none',
    build: (choice = 'none') => {
      const put = single({ op: 'put', text: 'put(item)' }), take = single({ op: 'take', text: 'take()' });
      const P = {
        none: [put], fullonly: [put, single(signal('full'))],
        early: [single(wait('empty')), single(signal('full')), put], both: [single(wait('empty')), put, single(signal('full'))],
      }[choice];
      const C = {
        none: [take], fullonly: [single(wait('full')), take],
        early: [single(wait('full')), take, single(signal('empty'))], both: [single(wait('full')), take, single(signal('empty'))],
      }[choice];
      return { init: { sems: { empty: 1, full: 0 }, cap: 1 }, threads: [{ name: 'Producer', lines: [...P, ...P] }, { name: 'Consumer', lines: [...C, ...C] }] };
    },
    outcome: () => ({ key: 'right', good: true, label: 'Both items made and used, and the buffer never broke.' }),
    goals: [
      { kind: 'reach', when: 'none', match: (j) => j.end === 'error', label: 'With no synchronization, make it break by hand' },
      { kind: 'reach', when: 'early', match: (j) => j.type === 'underflow', label: 'With "signal before put", make the consumer take from an empty buffer' },
      { kind: 'prove', test: (st) => st.deadlock === 0 && st.bad === 0 && st.errors === 0, label: 'Choose code that is correct in every ordering' },
    ],
    lesson: 'Semaphores make threads wait for a condition rather than for a lock: the producer waits for a free slot, the consumer waits for an item. The order matters: signalling "an item is ready" before it is really there lets the consumer run ahead. With several producers you would also need a mutex around the buffer, and it must be taken after wait(empty), or a producer could sleep while holding it and deadlock everyone.',
    real: 'A Unix pipe is a bounded buffer: on Linux it holds 64 KB by default, a writer blocks when it is full and a reader blocks when it is empty. POSIX semaphores are sem_wait and sem_post. Queues between threads in most languages (Java\'s ArrayBlockingQueue, Go\'s buffered channels) work the same way.',
  },
];

/** Answer choices for a predict goal: the true count plus plausible wrong ones, sorted. */
export function predictOptions(stats) {
  const t = stats.total, a = stats.good;
  const set = new Set([a, t - a, Math.round(t / 2), t, Math.max(1, Math.round(a / 2)), a * 2]);
  set.delete(0);
  const opts = [...set].filter((x) => x <= t).sort((x, y) => x - y);
  // keep four: the answer and the three nearest others
  const others = opts.filter((x) => x !== a).sort((x, y) => Math.abs(x - a) - Math.abs(y - a)).slice(0, 3);
  return [a, ...others].sort((x, y) => x - y);
}

export const LOCK_TERMS = [
  ['Thread', 'One stream of execution inside a process. Threads of the same process share its memory, which is why they can race on the same variable.'],
  ['Step', 'One atomic operation. count = count + 1 is three: load, add, store.'],
  ['Ordering', 'An interleaving: one possible order in which the scheduler runs the threads\' steps. The scheduler can switch threads after any step.'],
  ['Race condition', 'The result depends on the ordering. Some orderings give the wrong answer.'],
  ['Critical section', 'Code that touches shared data and must not run in two threads at once.'],
  ['Lock (mutex)', 'Mutual exclusion: only the thread holding it may go on; others wait at lock().'],
  ['Deadlock', 'Threads waiting for each other in a cycle, so none can ever continue.'],
  ['Semaphore', 'A counter with two operations: wait (take one, or block until there is one) and signal (give one back).'],
];
