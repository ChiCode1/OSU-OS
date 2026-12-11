// Kernel Panic: you are the kernel. Pure rules, no DOM. Tested in test/kernel.test.js.
//
// Something happens (a program makes a system call, a device interrupts, a program does something illegal).
// The CPU switches to kernel mode and the kernel must (1) recognise what kind of event it is and (2) do the
// right thing. The machine's processes move between running, ready, waiting and finished as a result, using
// the same rules as Chapter 1 and the scheduling engine: one running process per CPU, a first-come ready queue.

// ---------------------------------------------------------------- the three ways into the kernel
export const KINDS = {
  syscall: { label: 'System call', short: 'A program asked the kernel for a service, on purpose.' },
  interrupt: { label: 'Interrupt', short: 'A device (timer, disk, keyboard) needs attention. It has nothing to do with what the running program was doing.' },
  exception: { label: 'Exception', short: 'The running program did something that needs the kernel: an error or a missing page. It happens at that exact instruction.' },
};

// ---------------------------------------------------------------- what the kernel can do
export const ACTIONS = {
  return: 'Do the work right away and return to the same process',
  block: 'Start the I/O, put the process to sleep (waiting), and run another process',
  wake: 'Move the waiting process to the ready queue, then go back to what was running',
  preempt: 'Save the running process, put it at the back of the ready queue, and run the next one',
  terminate: 'End the process normally, free its memory, and run another process',
  kill: 'Stop the process with an error (it did something illegal), and run another process',
  load_page: 'Read the missing page from disk; the process waits, then retries the same instruction',
  create: 'Make a new process (a copy of this one), add it to the ready queue, and return to the caller',
};
// plausible wrong answers for each right one, so the choices are always worth thinking about
const K_CONFUSIONS = {
  return: ['block', 'preempt', 'terminate'], block: ['return', 'preempt', 'kill'], wake: ['return', 'preempt', 'block'],
  preempt: ['return', 'block', 'terminate'], terminate: ['kill', 'preempt', 'return'], kill: ['terminate', 'load_page', 'return'],
  load_page: ['kill', 'return', 'block'], create: ['return', 'block', 'preempt'],
};

// ---------------------------------------------------------------- events
// needs: 'running' (a process must be on the CPU), 'disk' / 'keyboard' (some process must be waiting for it)
export const EVENTS = {
  read_disk: { kind: 'syscall', action: 'block', waitFor: 'disk', needs: 'running',
    text: (p) => `${p} calls read() to load part of a file from the disk.`,
    why: (p) => `read() is a system call: ${p} asked on purpose. A disk takes milliseconds, millions of CPU instructions, so the kernel starts the disk read, puts ${p} to sleep, and runs someone else. The disk will interrupt when the data arrives.` },
  write_screen: { kind: 'syscall', action: 'return', needs: 'running',
    text: (p) => `${p} calls write() to print a line in its terminal window.`,
    why: (p) => `write() is a system call. Here the kernel can finish at once (it copies the text into the terminal's buffer), so ${p} keeps the CPU and carries on.` },
  fork: { kind: 'syscall', action: 'create', needs: 'running',
    text: (p) => `${p} calls fork() to start a helper process.`,
    why: (p) => `fork() is a system call that creates a new process, an almost exact copy of ${p}. The child joins the ready queue and ${p} continues.` },
  exit: { kind: 'syscall', action: 'terminate', needs: 'running',
    text: (p) => `${p} has finished its work and calls exit().`,
    why: (p) => `exit() is a system call. The kernel frees ${p}'s memory and open files, keeps its exit status for its parent, and gives the CPU to the next ready process.` },
  read_key: { kind: 'syscall', action: 'block', waitFor: 'keyboard', needs: 'running',
    text: (p) => `${p} calls read() to wait for the user to type something.`,
    why: (p) => `Another read() system call, this time from the keyboard. Nobody has typed yet, so ${p} sleeps until a key is pressed instead of wasting the CPU.` },
  timer: { kind: 'interrupt', action: 'preempt', needs: 'running',
    text: (p) => `The timer interrupt fires while ${p} is running: its time slice is used up.`,
    why: (p) => `The timer is a device, so this is an interrupt. It is how the kernel takes the CPU back from a program that never gives it up: ${p} goes to the back of the ready queue and the scheduler runs the next process.` },
  disk_done: { kind: 'interrupt', action: 'wake', needs: 'disk',
    text: (p, q) => `The disk interrupts: the data ${q} was waiting for has arrived.`,
    why: (p, q) => `A device finishing is an interrupt. The kernel copies the data for ${q} and moves it from waiting to ready. Whatever was running continues; ${q} will get the CPU when the scheduler picks it.` },
  key_press: { kind: 'interrupt', action: 'wake', needs: 'keyboard',
    text: (p, q) => `The keyboard interrupts: a key was pressed, and ${q} is waiting for input.`,
    why: (p, q) => `The keyboard is a device, so this is an interrupt. The kernel hands the key to ${q} and makes it ready. It does not throw the running process off the CPU just for this.` },
  page_ok: { kind: 'exception', action: 'load_page', waitFor: 'disk', needs: 'running',
    text: (p) => `${p} uses a variable on a page that belongs to it but was moved out to disk to free up RAM.`,
    why: (p) => `This is a page fault, an exception caused by ${p}'s own instruction. The address is legal, so it is not an error: the kernel reads the page back from disk while ${p} waits, then lets it retry the same instruction as if nothing happened.` },
  page_bad: { kind: 'exception', action: 'kill', needs: 'running',
    text: (p) => `${p} follows a null pointer and reads address 0, which is not part of its memory at all.`,
    why: (p) => `Also a page fault, but the address is not mapped for ${p}: there is nothing to load. The kernel stops the process with a segmentation fault (on Unix, the SIGSEGV signal).` },
  div_zero: { kind: 'exception', action: 'kill', needs: 'running',
    text: (p) => `${p} divides an integer by zero.`,
    why: (p) => `The CPU cannot do this, so it raises an exception at that instruction. Unless ${p} has asked to handle it, the kernel stops it (on Unix, the SIGFPE signal).` },
  privileged: { kind: 'exception', action: 'kill', needs: 'running',
    text: (p) => `${p}, running in user mode, tries to turn off interrupts.`,
    why: (p) => `Only the kernel may do that. The CPU refuses the privileged instruction and raises an exception (a general protection fault), and the kernel stops ${p}. This is what keeps one program from taking over the machine.` },
};

// ---------------------------------------------------------------- the machine
const K_START = ['Music', 'Editor', 'Browser', 'Shell'];

/** A small seeded random generator, so a level plays the same way for a given seed. */
function krng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), a | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

export function kNewMachine() {
  return { procs: K_START.map((name) => ({ name, state: 'ready', waitFor: null })), running: null, ready: [...K_START], log: [], children: 0 };
}
const kclone = (m) => ({ ...m, procs: m.procs.map((p) => ({ ...p })), ready: [...m.ready], log: [...m.log] });
const kproc = (m, name) => m.procs.find((p) => p.name === name);
export const kWaitingFor = (m, what) => m.procs.filter((p) => p.state === 'waiting' && p.waitFor === what).map((p) => p.name);
export const kAlive = (m) => m.procs.filter((p) => p.state !== 'done').length;

/** Give a free CPU to the process at the front of the ready queue (first come, first served). */
export function kSchedule(m0) {
  const m = kclone(m0);
  if (m.running === null && m.ready.length) { m.running = m.ready.shift(); kproc(m, m.running).state = 'running'; }
  return m;
}

/** Apply the kernel's (correct) handling of an event. */
export function kApply(m0, ev) {
  let m = kclone(m0);
  const def = EVENTS[ev.type], p = m.running && kproc(m, m.running);
  switch (def.action) {
    case 'return': break;
    case 'block': case 'load_page': p.state = 'waiting'; p.waitFor = def.waitFor; m.running = null; break;
    case 'wake': { const q = kproc(m, ev.target); q.state = 'ready'; q.waitFor = null; m.ready.push(q.name); break; }
    case 'preempt': p.state = 'ready'; m.ready.push(p.name); m.running = null; break;
    case 'terminate': case 'kill': p.state = 'done'; p.end = def.action; m.running = null; break;
    case 'create': { m.children++; const name = `${p.name} child${m.children > 1 ? ` ${m.children}` : ''}`; m.procs.push({ name, state: 'ready', waitFor: null }); m.ready.push(name); break; }
    default: throw new Error(`Unknown action ${def.action}`);
  }
  m.log.push(ev.type);
  return kSchedule(m);
}

/** Can this event happen in this state? */
export function kPossible(m, type) {
  const def = EVENTS[type];
  if (def.needs === 'running' && m.running === null) return false;
  if (def.needs === 'disk' && !kWaitingFor(m, 'disk').length) return false;
  if (def.needs === 'keyboard' && !kWaitingFor(m, 'keyboard').length) return false;
  if ((def.action === 'terminate' || def.action === 'kill') && kAlive(m) <= 2) return false; // keep the machine busy
  if (def.action === 'create' && kAlive(m) >= 6) return false;
  return true;
}

/**
 * Pick the next event for a level. `weights` (optional) favours some types, for the review level.
 * Returns {type, actor, target} or null if nothing can happen.
 */
export function kNextEvent(m, types, r, weights = {}) {
  const ok = types.filter((t) => kPossible(m, t));
  if (!ok.length) return null;
  const w = ok.map((t) => 1 + (weights[t] || 0) * 3);
  let x = r() * w.reduce((a, b) => a + b, 0), type = ok[ok.length - 1];
  for (let i = 0; i < ok.length; i++) { x -= w[i]; if (x < 0) { type = ok[i]; break; } }
  const def = EVENTS[type];
  const target = def.needs === 'disk' || def.needs === 'keyboard' ? kWaitingFor(m, def.needs)[0] : null;
  return { type, actor: m.running, target };
}

/** The four answer choices for "what should the kernel do?", in a fixed shuffled order for this event. */
export function actionChoices(type, r) {
  const right = EVENTS[type].action;
  const opts = [right, ...K_CONFUSIONS[right]];
  for (let i = opts.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [opts[i], opts[j]] = [opts[j], opts[i]]; }
  return opts;
}

export const kDescribe = (ev) => EVENTS[ev.type].text(ev.actor, ev.target);
export const kExplain = (ev) => EVENTS[ev.type].why(ev.actor, ev.target);

// ---------------------------------------------------------------- levels
const K_SYSCALLS = ['read_disk', 'write_screen', 'fork', 'exit'];
const K_INTERRUPTS = ['timer', 'disk_done', 'key_press', 'read_key'];
const K_EXCEPTIONS = ['page_ok', 'page_bad', 'div_zero', 'privileged'];

// ---------------------------------------------------------------- playing it: one move per event
// The player handles an event by moving a process to a zone (or pressing Resume). The scheduler then puts the
// next ready process on the CPU by itself.
export const ZONES = {
  ready: 'Ready queue', disk: 'Waiting for disk', keyboard: 'Waiting for keyboard', done: 'Finished', kill: 'Kill (error)',
};
export const NEW_PROC = '(new process)';

/** The one correct move for an event: {kind:'resume'} or {kind:'drag', proc, zone}. */
export function expectedMove(ev) {
  const def = EVENTS[ev.type];
  switch (def.action) {
    case 'return': return { kind: 'resume' };
    case 'block': case 'load_page': return { kind: 'drag', proc: ev.actor, zone: def.waitFor };
    case 'wake': return { kind: 'drag', proc: ev.target, zone: 'ready' };
    case 'preempt': return { kind: 'drag', proc: ev.actor, zone: 'ready' };
    case 'terminate': return { kind: 'drag', proc: ev.actor, zone: 'done' };
    case 'kill': return { kind: 'drag', proc: ev.actor, zone: 'kill' };
    case 'create': return { kind: 'drag', proc: NEW_PROC, zone: 'ready' };
    default: throw new Error(`No move for ${def.action}`);
  }
}
export function isRightMove(ev, move) {
  const e = expectedMove(ev);
  return e.kind === move.kind && (e.kind === 'resume' || (e.proc === move.proc && e.zone === move.zone));
}
/** Say the right move in words, for the feedback after a mistake. */
export function moveWords(ev) {
  const e = expectedMove(ev);
  return e.kind === 'resume' ? 'press Resume: the kernel finishes the request and the same program carries on'
    : `move ${e.proc === NEW_PROC ? 'the new process' : e.proc} to ${ZONES[e.zone]}`;
}

/**
 * Which event types may arrive now. Programs are frozen while the kernel works, so a program's own events
 * (system calls and exceptions) only arrive when nothing is pending and a program is running. Device
 * interrupts can queue up, but never for a process that is not waiting for that device.
 */
export function arrivalTypes(m, types, pending) {
  return types.filter((t) => {
    const def = EVENTS[t];
    if (def.kind !== 'interrupt') return pending.length === 0 && kPossible(m, t);
    if (pending.length >= 2) return false;
    if (t === 'timer') return m.running !== null && !pending.includes('timer') && pending.length === 0;
    return kWaitingFor(m, def.needs).length > pending.filter((p) => p === t).length;
  });
}
/** Turn a queued event type into a concrete event once it reaches the front, or null if it no longer applies. */
export function resolveEvent(m, type) {
  if (!kPossible(m, type)) return null;
  const def = EVENTS[type];
  return { type, actor: m.running, target: def.needs === 'disk' || def.needs === 'keyboard' ? kWaitingFor(m, def.needs)[0] : null };
}
/** Pick one arriving type, favouring `weights` (used by the review level). */
export function pickArrival(types, r, weights = {}) {
  if (!types.length) return null;
  const w = types.map((t) => 1 + (weights[t] || 0) * 3);
  let x = r() * w.reduce((a, b) => a + b, 0);
  for (let i = 0; i < types.length; i++) { x -= w[i]; if (x < 0) return types[i]; }
  return types[types.length - 1];
}

// ---------------------------------------------------------------- levels
// every: ms between arrival attempts · fuse: seconds the front event may wait before it counts as a mistake
export const KERNEL_LEVELS = [
  { id: 'k1', title: 'System Calls', count: 8, every: 3600, fuse: 14, types: K_SYSCALLS, auto: ['disk_done'],
    intro: 'Programs cannot use the disk or the screen themselves: they ask the kernel with a system call. Each request lands in your inbox. Handle it by moving the right process, or press Resume if the kernel can finish at once.' },
  { id: 'k2', title: 'Interrupts', count: 12, every: 3000, fuse: 11, types: [...K_SYSCALLS, ...K_INTERRUPTS],
    intro: 'Now devices interrupt too: the timer every few milliseconds, the disk when data arrives, the keyboard when a key is pressed. They can pile up, so keep the inbox moving.' },
  { id: 'k3', title: 'Exceptions', count: 14, every: 2700, fuse: 10, types: [...K_SYSCALLS, ...K_INTERRUPTS, ...K_EXCEPTIONS],
    intro: 'Sometimes the running program itself causes the trap: it touches a page that is not in RAM, divides by zero, or tries something only the kernel may do. Some are harmless, some are fatal. Know which.' },
  { id: 'k4', title: 'Rush Hour', count: 20, every: 1800, fuse: 6, types: [...K_SYSCALLS, ...K_INTERRUPTS, ...K_EXCEPTIONS],
    intro: 'A real kernel handles thousands of these a second. Everything, faster, with short fuses.' },
  { id: 'k5', title: 'Review', count: 12, every: 2800, fuse: 10, types: [...K_SYSCALLS, ...K_INTERRUPTS, ...K_EXCEPTIONS], review: true,
    intro: 'This round brings back the events you have mishandled most, across every visit. Practising what you get wrong is what makes it stick.' },
];
export const STRIKES = 3;

/** A level's run: the machine and a seeded random source. */
export function startLevel(level, seed = 1) { return { m: kSchedule(kNewMachine()), r: krng(seed), level }; }
/** Stars: survive = 1, at most one mistake = 2, no mistakes = 3; three mistakes is a kernel panic (0). */
export function kernelStars(mistakes) { return mistakes >= STRIKES ? 0 : mistakes === 0 ? 3 : mistakes === 1 ? 2 : 1; }
/** Points for handling an event: base, plus a streak bonus, plus up to 50 for speed. */
export function eventPoints(streak, secondsLeft, fuse) { return 100 + 20 * Math.max(0, streak - 1) + Math.round(50 * Math.max(0, secondsLeft) / fuse); }

export const KERNEL_TERMS = [
  ['User mode / kernel mode', 'Programs run in user mode, where dangerous instructions are refused. Every system call, interrupt and exception switches the CPU to kernel mode, and the kernel switches back when it is done.'],
  ['System call', 'A deliberate request from a program: read, write, fork, exit, and hundreds more.'],
  ['Interrupt', 'A signal from a device. It can arrive at any moment, between any two instructions of whatever is running.'],
  ['Exception', 'Caused by the instruction the program just ran: a page fault, a division by zero, a forbidden instruction.'],
  ['Running / ready / waiting', 'On the CPU now / could run, waiting its turn / cannot run until something happens (usually I/O).'],
  ['Page fault', 'An exception for an address whose page is not in RAM. Legal address: load the page. Illegal address: segmentation fault.'],
];
