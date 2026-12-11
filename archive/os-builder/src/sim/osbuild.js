// OS Builder: the player assembles an operating system part by part, and a simulated PC boots it and runs
// workloads on it. Everything the player sees (boot log, failures, test numbers) comes from this file.
//
// The machine: one x86-style CPU, 64 KB of RAM in 16 page frames of 4 KB (the kernel keeps 4, programs get 12),
// a disk, a timer, a keyboard, a sound card and a text screen.
// Time: one tick = 0.1 ms. A context switch costs 1 tick (0.1 ms). A disk block takes 10 ticks (1 ms) of device
// time; a page fault costs 80 ticks (8 ms) of disk time.
//
// Parts (one per stage): boot, irq (interrupts and system calls), mem, sched, drv (device drivers), fs, shell.
// Each stage's tests use the parts built so far. Stage 8 is the sandbox: everything on, every test.

export const OB_TICK_MS = 0.1;
export const OB_SWITCH = 1; // context switch, ticks
export const OB_BLOCK = 10; // disk device time per block, ticks
export const OB_FAULT = 80; // page fault disk time, ticks
export const OB_FRAMES = 12; // frames free for programs

export const OB_STAGES = [
  { id: 'boot', title: 'Boot', part: 'boot', goal: 'Get the machine from power-on to the first line of your kernel.',
    intro: 'When a PC powers on, the firmware (BIOS) tests the hardware, reads the first 512-byte sector of the disk into memory and jumps to it. That sector is your bootloader. Its job: switch the CPU into the mode your kernel needs, copy the kernel from disk into memory, and jump to it.' },
  { id: 'irq', title: 'Interrupts and system calls', part: 'irq', goal: 'Survive timer ticks, a key press, a program asking the kernel for help, and two programs that crash.',
    intro: 'The CPU stops whatever it is doing when the timer fires, a key is pressed, a program makes a system call or a program does something illegal. It looks up the handler in the Interrupt Descriptor Table (IDT) that your kernel builds. A missing handler is fatal: the CPU faults while trying to deliver the event.' },
  { id: 'mem', title: 'Memory', part: 'mem', goal: 'Keep programs out of each other\'s memory (and the kernel\'s), and keep three programs running in only 12 frames of RAM.',
    intro: 'Without a memory manager every program sees real physical memory, so one bug can overwrite the kernel. With paging, each program gets its own virtual addresses and the CPU checks every access. Pages that do not fit in RAM wait on disk; touching one is a page fault, and each one costs a slow disk trip.' },
  { id: 'sched', title: 'Scheduler', part: 'sched', goal: 'Music must never skip, typing must feel instant, the compiler must finish, and the backup must not starve.',
    intro: 'Several programs want one CPU. The scheduler decides who runs next, and the timer interrupt lets it take the CPU back after a time slice (the quantum). Every switch costs a little time.' },
  { id: 'drv', title: 'Device drivers', part: 'drv', goal: 'Copy files from the disk while music plays, show text on screen, and read the keyboard.',
    intro: 'A driver is the kernel code that talks to one device. The disk driver can poll (the CPU waits in a loop until the disk is done), use interrupts (the disk interrupts when each block is ready) or use DMA (the disk copies straight into memory and interrupts once at the end).' },
  { id: 'fs', title: 'File system', part: 'fs', goal: 'Save a file, pull the power at every possible moment, and never come back to a corrupted disk.',
    intro: 'Saving a new file takes four separate disk writes: the data block, the free-block bitmap, the inode (the file\'s record) and the directory entry. Power can fail between any two of them, and disks may reorder writes. The file system has to come back consistent anyway.' },
  { id: 'shell', title: 'Shell', part: 'shell', goal: 'Boot to a prompt, and run commands on your own OS.',
    intro: 'Once the kernel is up it starts the first user program: on Unix, init, which starts a shell. The shell reads a line, works out the command and asks the kernel to do the work through system calls. No shell program, nothing to run: Linux stops with "Kernel panic - not syncing: No working init found."' },
];
export const OB_SANDBOX = OB_STAGES.length; // stage index 7: everything

// ------------------------------------------------------------------ the parts and their options
export const OB_VECTORS = [
  { key: 'de', vec: 0, name: '#DE divide error', what: 'a program divides by zero' },
  { key: 'df', vec: 8, name: '#DF double fault', what: 'the CPU fails while delivering another fault' },
  { key: 'gp', vec: 13, name: '#GP general protection', what: 'a program breaks a protection rule, such as a privileged instruction in user mode' },
  { key: 'pf', vec: 14, name: '#PF page fault', what: 'an access to a page that is not in RAM or not allowed' },
  { key: 'timer', vec: 32, name: 'IRQ 0 timer', what: 'the timer chip fires (100 times a second here)' },
  { key: 'kbd', vec: 33, name: 'IRQ 1 keyboard', what: 'a key is pressed' },
  { key: 'disk', vec: 46, name: 'IRQ 14 disk', what: 'the disk finishes a request' },
  { key: 'sys', vec: 128, name: 'int 0x80 system call', what: 'a program asks the kernel for a service' },
];
export const OB_SYSCALLS = [
  { key: 'read', sig: 'read(fd, buf, n)', what: 'read bytes from a file or the keyboard' },
  { key: 'write', sig: 'write(fd, buf, n)', what: 'write bytes to a file or the screen' },
  { key: 'open', sig: 'open(path, flags)', what: 'open a file by name, get a file descriptor' },
  { key: 'fork', sig: 'fork()', what: 'make a copy of the calling process' },
  { key: 'exec', sig: 'exec(path)', what: 'replace this process with a program from disk' },
  { key: 'exit', sig: 'exit(code)', what: 'end this process' },
  { key: 'kill', sig: 'kill(pid, sig)', what: 'send a signal to another process' },
];
export const OB_LOAD_ADDRS = ['0x00000', '0x07C00', '0x100000'];
export const OB_QUANTA = [5, 20, 50, 200, 1000]; // ticks: 0.5, 2, 5, 20, 100 ms
export const OB_SCHED = {
  none: { name: 'None', blurb: 'No scheduler: the first program gets the CPU and keeps it.' },
  fcfs: { name: 'First come, first served', blurb: 'Run programs in arrival order. A program keeps the CPU until it waits or ends.' },
  rr: { name: 'Round Robin', blurb: 'Take turns: each program runs for one quantum, then goes to the back of the line.' },
  priority: { name: 'Priority', blurb: 'Always run the most important ready program (music and editor 0, compilers 1, backup 2). Equal priorities take turns each quantum.' },
  mlfq: { name: 'Multilevel feedback queue', blurb: 'Three levels, quanta q, 4q, 16q. New programs start at the top; using a whole quantum moves you down. Programs that wait a lot stay on top.' },
  code: { name: 'My code', blurb: 'Your own pickNext() function decides.' },
};
export const OB_POLICIES = {
  fifo: { name: 'FIFO', blurb: 'Evict the page that has been in RAM longest.' },
  clock: { name: 'Clock', blurb: 'Sweep a hand over the frames; give recently used pages a second chance.' },
  lru: { name: 'LRU', blurb: 'Evict the page that was used least recently.' },
  code: { name: 'My code', blurb: 'Your own chooseVictim() function decides.' },
};
export const OB_DISK = {
  none: { name: 'None', blurb: 'No disk driver.' },
  polling: { name: 'Polling', blurb: 'Start the disk, then loop asking "done yet?" until it is. The CPU is stuck in the kernel the whole time.' },
  interrupt: { name: 'Interrupts', blurb: 'Start the disk and let other programs run. The disk interrupts when a block is ready, and the CPU copies it (0.2 ms per block).' },
  dma: { name: 'DMA', blurb: 'Tell the disk where in memory to put all the blocks. It copies them itself and interrupts once at the end.' },
};
export const OB_JOURNAL = {
  none: { name: 'No protection', blurb: 'Send the four writes; the disk may do them in any order.' },
  careful: { name: 'Careful order', blurb: 'Force the order data, bitmap, inode, directory, waiting for each write to finish (a flush) before the next.' },
  writeback: { name: 'Journal: metadata only', blurb: 'Write bitmap, inode and directory to a journal first, then a commit record, then to their real places. Data goes straight to disk, in any order.' },
  ordered: { name: 'Journal: ordered', blurb: 'Like the metadata journal, but the data block is written and flushed before the journal. (Linux ext4\'s default.)' },
  full: { name: 'Journal: everything', blurb: 'Data and metadata both go through the journal, so everything is written twice.' },
};
export const OB_SHELL_CMDS = {
  help: { use: 'help', what: 'list commands', needs: ['write'] },
  ls: { use: 'ls', what: 'list files', needs: ['open', 'read', 'write'] },
  cat: { use: 'cat FILE', what: 'print a file', needs: ['open', 'read', 'write'] },
  echo: { use: 'echo TEXT [> FILE]', what: 'print text, or save it to a file', needs: ['write'] },
  ps: { use: 'ps', what: 'list processes', needs: ['open', 'read', 'write'] },
  run: { use: 'run PROGRAM', what: 'start a program', needs: ['fork', 'exec', 'write'] },
  kill: { use: 'kill PID', what: 'stop a process', needs: ['kill', 'write'] },
};

export function obNewBuild() {
  return {
    boot: { loader: 'none', signature: false, a20: false, pmode: false, loadAt: '0x07C00' },
    irq: { idt: false, vec: Object.fromEntries(OB_VECTORS.map((v) => [v.key, false])), calls: Object.fromEntries(OB_SYSCALLS.map((s) => [s.key, false])) },
    mem: { mode: 'none', policy: 'fifo', maxLoaded: 3, code: '' },
    sched: { policy: 'none', quantum: 200, aging: false, code: '' },
    drv: { console: false, keyboard: false, disk: 'none' },
    fs: { type: 'none', journal: 'none' },
    shell: { installed: false, cmds: Object.fromEntries(Object.keys(OB_SHELL_CMDS).map((c) => [c, false])), custom: { name: '', code: '' } },
  };
}

/** A complete, correct OS (used by tests and the sandbox "show me one that works"). */
export function obReferenceBuild() {
  const b = obNewBuild();
  b.boot = { loader: 'mbr', signature: true, a20: true, pmode: true, loadAt: '0x100000' };
  b.irq.idt = true; for (const k in b.irq.vec) b.irq.vec[k] = true; for (const k in b.irq.calls) b.irq.calls[k] = true;
  b.mem = { mode: 'paging', policy: 'lru', maxLoaded: 2, code: '' };
  b.sched = { policy: 'mlfq', quantum: 20, aging: false, code: '' };
  b.drv = { console: true, keyboard: true, disk: 'dma' };
  b.fs = { type: 'inode', journal: 'ordered' };
  b.shell.installed = true; for (const k in b.shell.cmds) b.shell.cmds[k] = true;
  return b;
}

const stageOf = (part) => OB_STAGES.findIndex((s) => s.part === part);
const has = (upTo, part) => upTo >= stageOf(part);

// ------------------------------------------------------------------ interrupt delivery
/**
 * Deliver interrupt or exception `key` with the build's IDT. Returns null when a handler exists, else what the
 * CPU does instead. With no entry for the vector, delivery itself fails (strictly: a "segment not present" fault,
 * for which the player's kernel never has a handler), so it becomes a double fault; with no double-fault handler
 * either, the CPU gives up: a triple fault resets the machine.
 */
export function obDeliver(build, key) {
  const v = OB_VECTORS.find((x) => x.key === key);
  const irq = build.irq;
  if (irq.idt && irq.vec[key]) return null;
  const lines = [];
  if (!irq.idt) {
    lines.push(`CPU: vector ${v.vec} (${v.name}), but no IDT is loaded: the CPU reads garbage as the interrupt table.`);
    lines.push('CPU: fault while delivering a fault → double fault → no handler → TRIPLE FAULT. The CPU resets.');
    return { result: 'reset', lines, why: `No Interrupt Descriptor Table is loaded, so when ${v.what}, the CPU has nowhere to go and resets the machine.` };
  }
  lines.push(`CPU: vector ${v.vec} (${v.name}) has no entry in the IDT. Delivering it fails.`);
  if (irq.vec.df) {
    lines.push('CPU: that becomes a double fault (vector 8). Your #DF handler runs.');
    lines.push(`KERNEL PANIC: double fault while delivering vector ${v.vec}. System halted.`);
    return { result: 'panic', lines, why: `The IDT has no handler for vector ${v.vec} (${v.name}), used when ${v.what}. Your double-fault handler caught it and halted the machine with a message, which is better than a silent reset, but the machine is still down.` };
  }
  lines.push('CPU: that becomes a double fault (vector 8), which has no handler either → TRIPLE FAULT. The CPU resets.');
  return { result: 'reset', lines, why: `The IDT has no handler for vector ${v.vec} (${v.name}), used when ${v.what}. With no double-fault handler either, the CPU resets the machine without a word (a triple fault).` };
}

// ------------------------------------------------------------------ boot
/**
 * Boot the build, using the parts of stages 0..upTo. Returns { lines: [{ text, kind }], ok, fail? }.
 * kind: bios | step | ok | warn | err. fail = { part, title, why }.
 */
export function obBoot(build, upTo) {
  const lines = [], L = (text, kind = 'step') => lines.push({ text, kind });
  const fail = (part, title, why, more = []) => { more.forEach((t) => L(t, 'err')); L(title, 'err'); return { lines, ok: false, fail: { part, title, why } }; };
  const b = build.boot;
  L('BIOS: power-on self test. CPU OK. Memory 64 KB OK.', 'bios');
  L('BIOS: looking for a boot disk: reading sector 0 of disk 0 to 0x07C00.', 'bios');
  if (b.loader === 'none') return fail('boot', 'No bootable device. Insert boot disk and press any key.', 'Sector 0 of the disk is empty. The BIOS only ever runs those first 512 bytes, so without a bootloader there, nothing of your OS runs at all.');
  if (!b.signature) return fail('boot', 'No bootable device. Insert boot disk and press any key.', 'The BIOS only treats sector 0 as a boot sector if its last two bytes are 0x55 0xAA (the boot signature). Yours are not, so the BIOS skipped the disk.', ['BIOS: sector 0 does not end in 0x55AA. Not a boot sector.']);
  L('BIOS: boot signature 0x55AA found. Jumping to 0x07C00.', 'bios');
  L('Bootloader: running in 16-bit real mode. It can only reach the first 1 MB of addresses.');
  if (b.a20) L('Bootloader: enabling the A20 line, so addresses above 1 MB stop wrapping around to 0.');
  L(`Bootloader: copying the kernel (24 KB) from disk to ${b.loadAt}.`);
  if (b.loadAt === '0x00000') return fail('boot', 'Machine hangs while loading the kernel.', 'Address 0x00000 holds the real-mode interrupt table and the BIOS data area. The bootloader reads the disk through BIOS interrupt 0x13, which needs that table, so the copy destroyed the code doing the copying. Real kernels are loaded at 1 MB (0x100000).', ['Bootloader: the kernel overwrote the interrupt table at 0x00000 that BIOS disk calls depend on.']);
  if (b.loadAt === '0x07C00') return fail('boot', 'Crash: the CPU is running random bytes.', 'The bootloader itself lives at 0x07C00. Copying the kernel there overwrote the bootloader while it was running, so the next instruction it fetched was the middle of the kernel.', ['Bootloader: the kernel copy overwrote the bootloader at 0x07C00 mid-copy.']);
  if (!b.a20) return fail('boot', 'Machine hangs while loading the kernel.', 'With the A20 line off, address 0x100000 wraps around to 0x00000 (an old IBM PC compatibility quirk), so the kernel landed on top of the interrupt table. Turn on A20 before touching memory above 1 MB.', ['Bootloader: A20 is off, so 0x100000 wrapped around to 0x00000 and the copy overwrote the interrupt table.']);
  if (b.pmode) L('Bootloader: loading a GDT and setting CR0.PE: now in 32-bit protected mode.');
  L('Bootloader: jumping to the kernel at 0x100000.');
  if (!b.pmode) return fail('boot', 'Crash: invalid opcode.', 'Your kernel is 32-bit code, but the CPU was still in 16-bit real mode, so it decoded the instructions wrong and hit one that does not exist. The bootloader must load a GDT and switch to protected mode before jumping to the kernel.', ['CPU: #UD invalid opcode at 0x100003 (32-bit code decoded as 16-bit).']);
  L('kernel_main(): Hello from my OS!', 'ok');
  if (upTo < 1) { L('Kernel: nothing more to do yet. Halting (hlt).', 'ok'); return { lines, ok: true }; }

  // interrupts
  const irq = build.irq;
  if (irq.idt) {
    const n = OB_VECTORS.filter((v) => irq.vec[v.key]).length;
    L(`Kernel: loading the IDT (lidt) with ${n} handler${n === 1 ? '' : 's'}: ${OB_VECTORS.filter((v) => irq.vec[v.key]).map((v) => v.vec).join(', ') || 'none'}.`);
    const nc = OB_SYSCALLS.filter((s) => irq.calls[s.key]);
    if (irq.vec.sys) L(`Kernel: system call table: ${nc.map((s) => `${s.key}()`).join(', ') || 'empty'}.`);
  } else L('Kernel: no IDT.', 'warn');
  L('Kernel: timer chip programmed for 100 Hz. Enabling interrupts (sti).');
  const t = obDeliver(build, 'timer');
  if (t) return fail('irq', t.result === 'reset' ? 'The machine reset itself (triple fault).' : 'KERNEL PANIC: double fault.', t.why, ['First timer tick arrives.', ...t.lines]);
  L('Timer: ticking every 10 ms.', 'ok');

  if (has(upTo, 'mem')) {
    if (build.mem.mode === 'paging') { L('Memory: page tables built. Kernel mapped in 4 frames, supervisor-only. 12 frames free for programs.'); L('Memory: CR3 set, CR0.PG on: paging enabled.', 'ok'); }
    else L('Memory: no memory manager. Programs will use physical addresses directly.', 'warn');
  }
  if (has(upTo, 'sched')) {
    const s = build.sched;
    if (s.policy === 'none') L('Scheduler: none. The first program will get the CPU and keep it.', 'warn');
    else L(`Scheduler: ${OB_SCHED[s.policy].name}${['rr', 'priority', 'mlfq', 'code'].includes(s.policy) ? `, quantum ${s.quantum * OB_TICK_MS} ms` : ''}${s.policy === 'priority' && s.aging ? ', with aging' : ''}.`, 'ok');
  }
  if (has(upTo, 'drv')) {
    const d = build.drv;
    L(d.console ? 'Console driver: 80×25 text screen at 0xB8000, with scrolling.' : 'No console driver: kernel messages after this point go nowhere.', d.console ? 'ok' : 'warn');
    L(d.keyboard ? 'Keyboard driver: reads scancodes from port 0x60 on IRQ 1.' : 'No keyboard driver.', d.keyboard ? 'ok' : 'warn');
    L(d.disk === 'none' ? 'No disk driver.' : `Disk driver: ${OB_DISK[d.disk].name.toLowerCase()}.`, d.disk === 'none' ? 'warn' : 'ok');
  }
  if (has(upTo, 'fs')) {
    const f = build.fs;
    if (f.type === 'none') L('No file system: the disk is just numbered blocks.', 'warn');
    else {
      L('VFS: mounting the root file system from disk 0.');
      if (build.drv.disk === 'none') return fail('drv', 'VFS: Unable to mount root fs: cannot read disk 0.', 'Mounting means reading the file system\'s first blocks from the disk, and there is no disk driver to read them with.');
      if (build.drv.disk !== 'polling') { const d = obDeliver(build, 'disk'); if (d) return fail('irq', d.result === 'reset' ? 'The machine reset itself (triple fault).' : 'KERNEL PANIC: double fault.', `Your disk driver waits for the disk's interrupt. ${d.why}`, ['Disk finishes the first read and raises IRQ 14.', ...d.lines]); }
      L(f.journal === 'writeback' || f.journal === 'ordered' || f.journal === 'full' ? 'FS: journal found, 0 transactions to replay.' : 'FS: no journal.');
      L('VFS: mounted root (inode file system).', 'ok');
    }
  }
  if (has(upTo, 'shell')) {
    const sh = build.shell;
    L('Kernel: starting the first user program, /bin/sh, as process 1.');
    if (build.fs.type === 'none') return fail('fs', 'Kernel panic - not syncing: No working init found.', 'The shell is a program stored in a file, /bin/sh. With no file system, the kernel cannot find any file to run.');
    if (!sh.installed) return fail('shell', 'Kernel panic - not syncing: No working init found.', 'There is no /bin/sh on the disk. Install a shell.');
    if (!build.drv.console) return fail('drv', 'Black screen.', 'The shell is running, but its prompt is written to the screen through the console driver, and there is none.');
    if (!build.irq.calls.read || !build.irq.calls.write || !build.irq.vec.sys) return fail('irq', 'The shell exits immediately.', 'A shell needs two system calls just to show a prompt and read a line: write() and read(), through int 0x80. One of them is missing, so it gets an error (ENOSYS) and gives up.');
    L('sh: started. Prompt ready.', 'ok');
  }
  return { lines, ok: true };
}

// ------------------------------------------------------------------ the CPU machine (scheduler and driver tests)
// Process kinds: periodic (music: a burst every period, must finish before the next one or the sound skips),
// keys (editor: a burst per key press, latency = press to done), batch (compiler, backup: one long burst),
// copier (reads disk blocks in chunks, then processes them).

const SCHED_PRIO = { music: 0, editor: 0, compiler: 1, compiler2: 1, backup: 2, copy: 1 };
export const OB_AGING_STEP = 100; // ticks of waiting per priority level, when aging is on

// Built-in policies. `run` is the program on the CPU (null if none, or if its quantum just ran out: then it is back
// in the ready list with readySince = now). The running program wins ties, so a wake-up only preempts when the
// woken program is strictly more important.
function decideBuiltin(policy, cand, run, t, aging) {
  const eff = (p) => (p === run ? p.prio : p.prio - (aging ? Math.floor((t - p.readySince) / OB_AGING_STEP) : 0));
  const since = (p) => (p === run ? -Infinity : p.readySince);
  const best = (key) => cand.reduce((a, p) => (!a || key(p) < key(a) || (key(p) === key(a) && since(p) < since(a)) ? p : a), null);
  if (policy === 'fcfs' || policy === 'rr') return run || best(() => 0);
  if (policy === 'priority') return best(eff);
  if (policy === 'mlfq') return best((p) => p.level);
  return null;
}

/**
 * Run workload `wl` on the build for wl.ticks. opts: { upTo, pickNext } (pickNext: the player's function).
 * Returns { segs (per tick: name | 'switch' | 'irq' | 'idle'), procs (stats), switches, ioCpu, crash?, error? }.
 */
export function obRunCpu(build, wl, opts = {}) {
  const upTo = opts.upTo ?? OB_SANDBOX;
  const s = build.sched, q = s.quantum, policy = s.policy;
  const driver = build.drv.disk;
  const procs = wl.procs.map((d, i) => ({ ...d, i, prio: d.prio ?? SCHED_PRIO[d.name] ?? 1, state: 'blocked', need: 0, readySince: 0, slice: 0, level: 0, cpu: 0,
    glitches: 0, glitchAt: [], lat: [], pend: [], finish: null, step: 0, hold: 0, lost: 0 }));
  const segs = new Array(wl.ticks);
  let run = null, last = null, switching = 0, irqWork = 0, switches = 0, ioCpu = 0, spin = 0, crash = null, error = null, firstOnly = null;
  const dev = []; // pending device completions: { at, proc, work, blocks }
  const ready = (p, t) => { p.state = 'ready'; p.readySince = t; };
  const keyOK = () => (has(upTo, 'drv') ? build.drv.keyboard : true);
  const copierStep = (p, t) => { // start the copier's next step
    const st = p.steps[p.step];
    if (!st) { p.state = 'done'; p.finish = t; return; }
    if (st.cpu) { p.need = st.cpu; if (p.state !== 'running') ready(p, t); return; }
    // a read of st.read blocks
    if (driver === 'polling') { p.need = st.read * (OB_BLOCK + 2); p.hold = p.need; spin += st.read * OB_BLOCK; ioCpu += st.read * (OB_BLOCK + 2); if (p.state !== 'running') ready(p, t); return; }
    p.state = 'blocked';
    if (driver === 'interrupt') dev.push({ at: t + OB_BLOCK, proc: p, work: 2, left: st.read });
    else dev.push({ at: t + OB_BLOCK * st.read, proc: p, work: 1, left: 1 });
  };
  for (let t = 0; t < wl.ticks && !crash && !error; t++) {
    let woke = false;
    // ---- events at time t
    for (const p of procs) {
      if (p.kind === 'periodic' && t % p.period === 0) {
        if (p.need > 0) { p.glitches++; p.glitchAt.push(t); }
        p.need = p.burst; p.release = t;
        if (p.state !== 'running') { ready(p, t); woke = true; }
      } else if (p.kind === 'keys' && p.keys.includes(t)) {
        if (!keyOK()) { p.lost++; continue; }
        const d = obDeliver(build, 'kbd');
        if (d) { crash = { t, ...d, part: 'irq', event: 'A key was pressed (IRQ 1).' }; break; }
        p.pend.push(t);
        if (p.state === 'blocked') { p.need = p.burst; ready(p, t); woke = true; }
      } else if ((p.kind === 'batch' || p.kind === 'copier') && t === (p.at || 0)) {
        if (p.kind === 'batch') { p.need = p.cpu0; ready(p, t); } else { p.state = 'ready'; p.readySince = t; copierStep(p, t); }
        woke = true;
      }
    }
    if (crash) break;
    for (let k = dev.length - 1; k >= 0; k--) {
      const d = dev[k];
      if (d.at !== t) continue;
      const fault = obDeliver(build, 'disk');
      if (fault) { crash = { t, ...fault, part: 'irq', event: 'The disk finished a read and raised IRQ 14.' }; break; }
      irqWork += d.work; ioCpu += d.work; d.left--;
      if (d.left > 0) d.at = t + OB_BLOCK;
      else { dev.splice(k, 1); d.proc.step++; copierStep(d.proc, t); woke = true; }
    }
    if (crash) break;
    // ---- interrupt handlers run first, on whatever CPU time there is
    if (irqWork > 0) { irqWork--; segs[t] = 'irq'; continue; }
    if (switching > 0) { switching--; segs[t] = 'switch'; continue; }
    // ---- scheduling decision
    const quantumOf = (p) => (policy === 'mlfq' ? q * 4 ** p.level : q);
    let prev = null;
    if (run && run.hold === 0 && policy !== 'fcfs' && policy !== 'none' && run.slice >= quantumOf(run)) {
      // the timer says the quantum is used up: back to the ready list (one level down, in MLFQ)
      if (policy === 'mlfq') run.level = Math.min(2, run.level + 1);
      prev = run; ready(run, t); run.slice = 0; run = null;
    }
    const cand = procs.filter((p) => p.state === 'ready' || (p === run && p.state === 'running'));
    let pick = run;
    if (run && run.hold > 0) pick = run; // inside a polling driver: the kernel does not switch
    else if (policy === 'none') {
      if (!firstOnly && cand.length) firstOnly = cand.reduce((x, p) => (p.readySince < x.readySince ? p : x));
      pick = firstOnly && cand.includes(firstOnly) ? firstOnly : null;
    } else if (!run || woke) {
      if (policy === 'code') {
        const view = cand.map((p) => ({ name: p.name, priority: p.prio, running: p === run || p === prev, waited: p === run || p === prev ? 0 : t - p.readySince, cpuUsed: p.cpu, sliceUsed: p === run ? p.slice : 0 }));
        let r;
        try { r = opts.pickNext(view, t); } catch (e) { error = { t, part: 'sched', why: `Your pickNext() threw an error: ${e.message}` }; break; }
        const name = r && typeof r === 'object' ? r.name : r;
        pick = cand.find((p) => p.name === name) || null;
        if (!pick && cand.length) { error = { t, part: 'sched', why: `Your pickNext() returned ${JSON.stringify(r)}, which is not one of the ready programs (${cand.map((p) => p.name).join(', ')}). Return one of the objects in the list, or its name.` }; break; }
      } else pick = decideBuiltin(policy, cand, run, t, s.aging);
    }
    if (pick !== run) {
      if (run) ready(run, t);
      run = pick;
      if (run) { run.state = 'running'; run.slice = 0; }
    }
    if (!run) { segs[t] = 'idle'; continue; }
    if (last && last !== run) { switches++; last = run; switching = OB_SWITCH - 1; segs[t] = 'switch'; continue; }
    last = run;
    // ---- run one tick
    segs[t] = run.name;
    run.need--; run.cpu++; run.slice++; if (run.hold > 0) run.hold--;
    if (run.need === 0) {
      const p = run;
      if (p.kind === 'periodic') { p.state = 'blocked'; }
      else if (p.kind === 'keys') {
        p.lat.push(t + 1 - p.pend.shift());
        if (p.pend.length) p.need = p.burst; else p.state = 'blocked';
      } else if (p.kind === 'batch') { p.state = 'done'; p.finish = t + 1; }
      else if (p.kind === 'copier') { p.step++; copierStep(p, t + 1); }
      if (p.state !== 'running') { if (policy === 'mlfq' && p.slice >= quantumOf(p)) p.level = Math.min(2, p.level + 1); run = null; }
    }
  }
  const stats = procs.map((p) => ({ name: p.name, kind: p.kind, cpu: p.cpu, glitches: p.glitches, glitchAt: p.glitchAt, keys: p.keys || null, maxLat: p.lat.length ? Math.max(...p.lat) : null,
    unserved: p.kind === 'keys' ? p.keys.length - p.lat.length : 0, lost: p.lost, finish: p.finish, done: p.finish != null, steps: p.steps ? p.step : null }));
  return { segs, procs: stats, switches, ioCpu, spin, crash, error, ticks: wl.ticks };
}

/** Merge a per-tick timeline into rows of { start, end } segments per name. */
export function obSegments(segs) {
  const out = [];
  let cur = null;
  segs.forEach((n, t) => {
    if (cur && cur.name === n && cur.end === t) cur.end = t + 1;
    else { cur = { name: n, start: t, end: t + 1 }; out.push(cur); }
  });
  return out.filter((s) => s.name && s.name !== 'idle');
}

const keysEvery = (start, step, n) => Array.from({ length: n }, (_, i) => start + i * step);
export const OB_WL = {
  mix: { ticks: 10000, procs: [
    { name: 'music', kind: 'periodic', period: 100, burst: 20 },
    { name: 'editor', kind: 'keys', keys: keysEvery(137, 950, 10), burst: 10 },
    { name: 'compiler', kind: 'batch', at: 0, cpu0: 6500 },
  ] },
  starve: { ticks: 10000, procs: [
    { name: 'compiler', kind: 'batch', at: 0, cpu0: 9000 },
    { name: 'compiler2', kind: 'batch', at: 0, cpu0: 9000 },
    { name: 'backup', kind: 'batch', at: 0, cpu0: 500 },
  ] },
  copy: { ticks: 10000, procs: [
    { name: 'music', kind: 'periodic', period: 100, burst: 20 },
    { name: 'editor', kind: 'keys', keys: keysEvery(311, 1300, 7), burst: 10 },
    { name: 'copy', kind: 'copier', at: 50, steps: [{ read: 16 }, { cpu: 16 }, { read: 16 }, { cpu: 16 }, { read: 16 }, { cpu: 16 }, { read: 16 }, { cpu: 16 }] },
  ] },
};

// ------------------------------------------------------------------ memory: isolation and paging
/** Program B has a bug: it writes to address 0x1000, which is kernel memory. */
export function obIsolation(build) {
  if (build.mem.mode !== 'paging') return { ok: false, part: 'mem', lines: ['Program B writes to address 0x1000.', 'There is no memory protection: that is the kernel\'s own code, and it is overwritten.', 'The next interrupt jumps into garbage. The whole machine crashes, taking program A down too.'],
    why: 'Without paging, every program uses real physical addresses and nothing stops one from writing anywhere, including the kernel.' };
  const d = obDeliver(build, 'pf');
  if (d) return { ok: false, part: 'irq', lines: ['Program B writes to address 0x1000. That page is kernel-only, so the CPU stops it with a page fault (#PF).', ...d.lines], why: `Paging caught the bad write, but ${d.why}` };
  return { ok: true, lines: ['Program B writes to address 0x1000. That page is kernel-only, so the CPU stops it with a page fault (#PF).', 'Kernel: page fault at 0x1000 from user mode, not a valid page for B. Killing B (segmentation fault).', 'Program A keeps running and finishes.'] };
}

export const OB_PAGING_WL = { frames: OB_FRAMES, turn: 25, progs: [{ name: 'A', pages: 5, refs: 500 }, { name: 'B', pages: 5, refs: 500 }, { name: 'C', pages: 5, refs: 500 }], budget: 5000 };

/**
 * Three programs, each looping over its 5 pages, take turns of 25 memory references. At most build.mem.maxLoaded are in
 * memory at once (the rest wait, swapped out). Replacement is global. Hit = 1 tick, fault = 80 ticks.
 * Returns { faults, ticks, perTurn: [{ name, faults }], finish: { A, B, C }, error? }.
 */
export function obPaging(build, wl = OB_PAGING_WL, opts = {}) {
  const policy = build.mem.policy, maxLoaded = Math.max(1, Math.min(3, build.mem.maxLoaded));
  const frames = [];
  let t = 0, faults = 0, hand = 0, now = 0;
  const progs = wl.progs.map((p) => ({ ...p, pos: 0, done: false }));
  const waiting = [...progs], loaded = [];
  const perTurn = [], finish = {};
  while (loaded.length < maxLoaded && waiting.length) loaded.push(waiting.shift());
  let turnIdx = 0;
  while (loaded.length) {
    const p = loaded[turnIdx % loaded.length];
    let f = 0;
    for (let k = 0; k < wl.turn && p.pos < p.refs; k++, p.pos++) {
      const page = p.pos % p.pages;
      now++;
      const hit = frames.find((fr) => fr.owner === p.name && fr.page === page);
      if (hit) { hit.lastUsed = now; hit.referenced = true; t += 1; continue; }
      faults++; f++; t += 1 + OB_FAULT;
      if (opts.onFault) { const e = opts.onFault(); if (e) return { error: e }; }
      if (frames.length < wl.frames) { frames.push({ owner: p.name, page, loadedAt: now, lastUsed: now, referenced: true }); continue; }
      let v;
      if (policy === 'fifo') v = frames.reduce((bi, fr, i) => (fr.loadedAt < frames[bi].loadedAt ? i : bi), 0);
      else if (policy === 'lru') v = frames.reduce((bi, fr, i) => (fr.lastUsed < frames[bi].lastUsed ? i : bi), 0);
      else if (policy === 'clock') {
        for (;;) { const fr = frames[hand % frames.length]; if (fr.referenced) { fr.referenced = false; hand++; } else { v = hand % frames.length; hand++; break; } }
      } else {
        try { v = opts.chooseVictim(frames.map((fr) => ({ ...fr })), now, p.name); } catch (e) { return { error: { part: 'mem', why: `Your chooseVictim() threw an error: ${e.message}` } }; }
        if (!Number.isInteger(v) || v < 0 || v >= frames.length) return { error: { part: 'mem', why: `Your chooseVictim() returned ${JSON.stringify(v)}. Return the index of a frame, 0 to ${frames.length - 1}.` } };
      }
      frames[v] = { owner: p.name, page, loadedAt: now, lastUsed: now, referenced: true };
    }
    perTurn.push({ name: p.name, faults: f });
    if (p.pos >= p.refs) {
      finish[p.name] = t;
      loaded.splice(loaded.indexOf(p), 1);
      for (let i = frames.length - 1; i >= 0; i--) if (frames[i].owner === p.name) frames.splice(i, 1);
      if (waiting.length) loaded.push(waiting.shift());
      if (loaded.length) turnIdx = turnIdx % loaded.length; // the next program in line goes next
    } else turnIdx++;
    if (perTurn.length > 10000) break;
  }
  return { faults, ticks: t, perTurn, finish };
}

// ------------------------------------------------------------------ file system: pull the power
// The four writes of saving a new file. A cut after any prefix of the disk's actual write order leaves some subset on disk.
export const OB_FS_WRITES = ['data', 'bitmap', 'inode', 'dir'];
const FS_LABEL = { data: 'data block', bitmap: 'bitmap', inode: 'inode', dir: 'directory entry', jstart: 'journal: start', jmeta: 'journal: metadata', jdata: 'journal: data', commit: 'journal: commit', cbitmap: 'bitmap', cinode: 'inode', cdir: 'directory entry' };

/** Groups of writes in the order the disk must finish them (a flush between groups). Writes inside a group can land in any order. */
export function obFsPlan(journal) {
  if (journal === 'none') return [['data', 'bitmap', 'inode', 'dir']];
  if (journal === 'careful') return [['data'], ['bitmap'], ['inode'], ['dir']];
  if (journal === 'writeback') return [['jstart', 'jmeta'], ['commit'], ['cbitmap', 'cinode', 'cdir']]; // plus the data block, which can land at any point (see obFsTrials)
  if (journal === 'ordered') return [['data'], ['jstart', 'jmeta'], ['commit'], ['cbitmap', 'cinode', 'cdir']];
  return [['jstart', 'jdata', 'jmeta'], ['commit'], ['data', 'cbitmap', 'cinode', 'cdir']]; // full
}

/** What the disk looks like after recovery, given the set of writes that made it. */
export function obFsRecover(journal, written) {
  const on = new Set();
  for (const w of written) {
    if (OB_FS_WRITES.includes(w)) on.add(w);
    if (w === 'cbitmap') on.add('bitmap'); if (w === 'cinode') on.add('inode'); if (w === 'cdir') on.add('dir');
  }
  const replay = written.has('commit'); // the commit record is only written after the journal entries before it are on disk
  if (replay) { on.add('bitmap'); on.add('inode'); on.add('dir'); if (journal === 'full') on.add('data'); }
  return on;
}

/** Classify the disk after a cut. */
export function obFsOutcome(on) {
  if (on.has('dir') && !on.has('inode')) return { kind: 'corrupt', text: 'The directory lists essay.txt, but its inode was never written: the entry points at garbage.' };
  if (on.has('inode') && !on.has('bitmap')) return { kind: 'corrupt', text: 'The inode uses a block the bitmap still calls free. The next file saved will get the same block, and the two files will overwrite each other.' };
  if (on.has('inode') && !on.has('data')) return { kind: 'corrupt', text: 'The file exists, but its block was never written: essay.txt shows whatever old data was on the disk there (maybe someone else\'s deleted file).' };
  if (on.has('dir')) return { kind: 'saved', text: 'essay.txt is saved, complete.' };
  if (on.has('bitmap') || on.has('inode')) return { kind: 'leak', text: 'No file, but a block (or inode) is marked used that nothing points to. Harmless until a full disk scan (fsck) finds and frees it.' };
  return { kind: 'clean', text: 'The save never happened. The disk is exactly as before.' };
}

function orderings(groups) {
  const perms = (a) => (a.length <= 1 ? [a] : a.flatMap((x, i) => perms([...a.slice(0, i), ...a.slice(i + 1)]).map((r) => [x, ...r])));
  let out = [[]];
  for (const g of groups) out = out.flatMap((pre) => perms(g).map((p) => [...pre, ...p]));
  return out;
}

/** Pull the power after every prefix of every order the disk could legally use. */
export function obFsTrials(build) {
  const journal = build.fs.journal, groups = obFsPlan(journal);
  let orders = orderings(groups);
  if (journal === 'writeback') orders = orders.flatMap((o) => Array.from({ length: o.length + 1 }, (_, i) => [...o.slice(0, i), 'data', ...o.slice(i)]));
  const cases = [], seen = new Set();
  for (const order of orders) {
    for (let k = 0; k <= order.length; k++) {
      const written = new Set(order.slice(0, k));
      const key = [...written].sort().join(',');
      if (seen.has(key)) continue;
      seen.add(key);
      const on = obFsRecover(journal, written);
      cases.push({ written: order.slice(0, k), outcome: obFsOutcome(on) });
    }
  }
  const count = (k) => cases.filter((c) => c.outcome.kind === k).length;
  const writes = orders[0].length;
  return { cases, writes, groups, corrupt: count('corrupt'), leak: count('leak'), saved: count('saved'), clean: count('clean'), labels: FS_LABEL };
}

// ------------------------------------------------------------------ shell
export function obShellState() {
  return { files: { 'readme.txt': 'Welcome to your OS. Type help.' }, programs: ['music', 'editor', 'compiler'], procs: [{ pid: 1, name: 'sh' }], nextPid: 2 };
}

class Enosys extends Error { constructor(call) { super(`${call}() failed: ENOSYS (function not implemented)`); this.call = call; } }

/** The os object custom commands get. Every method goes through a system call the build must have. */
export function obOsApi(build, state, out) {
  const sys = (call) => { if (!build.irq.vec.sys || !build.irq.calls[call]) throw new Enosys(call); };
  return {
    print: (...a) => { sys('write'); out.push(a.join(' ')); },
    files: () => { sys('open'); sys('read'); return Object.keys(state.files).sort(); },
    read: (name) => { sys('open'); sys('read'); if (!(name in state.files)) throw new Error(`${name}: no such file`); return state.files[name]; },
    write: (name, text) => { sys('open'); sys('write'); state.files[String(name)] = String(text); },
    procs: () => { sys('open'); sys('read'); return state.procs.map((p) => ({ ...p })); },
    spawn: (name) => { sys('fork'); sys('exec'); if (!state.programs.includes(name)) throw new Error(`${name}: program not found`); const pid = state.nextPid++; state.procs.push({ pid, name }); return pid; },
  };
}

/**
 * Run one shell line. Returns { out: [lines], ok, part? (the part to blame when it failed) }.
 * customFn: the compiled custom command (or null).
 */
export function obShell(build, state, line, customFn) {
  const out = [];
  const words = line.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return { out, ok: true };
  const [cmd, ...args] = words;
  const sh = build.shell, os = obOsApi(build, state, out);
  const fail = (msg, part) => { out.push(`sh: ${cmd}: ${msg}`); return { out, ok: false, part }; };
  const custom = sh.custom && sh.custom.name && cmd === sh.custom.name && customFn;
  if (!custom && !(OB_SHELL_CMDS[cmd] && sh.cmds[cmd])) return fail('command not found', 'shell');
  try {
    if (custom) { customFn(args, os); return { out, ok: true }; }
    if (cmd === 'help') { os.print('Commands: ' + [...Object.keys(OB_SHELL_CMDS).filter((c) => sh.cmds[c]), ...(sh.custom && sh.custom.name && customFn ? [sh.custom.name] : [])].join(', ')); }
    else if (cmd === 'ls') { const f = os.files(); os.print(f.join('  ')); }
    else if (cmd === 'cat') { if (!args[0]) return fail('which file?', null); os.print(os.read(args[0])); }
    else if (cmd === 'echo') {
      const gt = args.indexOf('>');
      if (gt >= 0) { if (!args[gt + 1]) return fail('which file?', null); os.write(args[gt + 1], args.slice(0, gt).join(' ')); }
      else os.print(args.join(' '));
    } else if (cmd === 'ps') { os.procs(); os.print('PID  NAME'); state.procs.forEach((p) => os.print(`${String(p.pid).padEnd(4)} ${p.name}`)); }
    else if (cmd === 'run') { if (!args[0]) return fail('which program?', null); const pid = os.spawn(args[0]); os.print(`started ${args[0]} (pid ${pid})`); }
    else if (cmd === 'kill') {
      const pid = Number(args[0]);
      if (!build.irq.vec.sys || !build.irq.calls.kill) throw new Enosys('kill');
      const i = state.procs.findIndex((p) => p.pid === pid);
      if (i < 0) return fail(`no process ${args[0] ?? ''}`, null);
      if (pid === 1) return fail('cannot kill the shell itself', null);
      state.procs.splice(i, 1); os.print(`killed ${pid}`);
    }
    return { out, ok: true };
  } catch (e) {
    if (e instanceof Enosys) {
      out.splice(0); // nothing reached the screen if write itself is missing; keep it simple: show only the error
      return fail(e.message, 'irq');
    }
    return fail(e.message, custom ? 'shell' : null);
  }
}

export const OB_SHELL_SCRIPT = [
  { line: 'help', expect: (o) => /Commands:/.test(o.join('\n')) },
  { line: 'ls', expect: (o) => /readme\.txt/.test(o.join('\n')) },
  { line: 'echo hello > note.txt', expect: () => true },
  { line: 'cat note.txt', expect: (o) => o.join('\n').trim() === 'hello' },
  { line: 'run music', expect: (o) => /started music/.test(o.join('\n')) },
  { line: 'ps', expect: (o) => /music/.test(o.join('\n')) },
];

// ------------------------------------------------------------------ the tests for each stage
const ms = (ticks) => `${Math.round(ticks * OB_TICK_MS * 10) / 10} ms`;
const check = (text, pass, detail, part) => ({ text, pass: !!pass, detail, part });

function cpuTest(build, wlKey, upTo, fns, title, makeChecks) {
  const r = obRunCpu(build, OB_WL[wlKey], { upTo, pickNext: fns.pickNext });
  const t = { id: wlKey, title, viz: { type: 'timeline', run: r }, checks: [] };
  if (r.crash) { t.checks.push(check(`The machine stays up`, false, `${ms(r.crash.t)}: ${r.crash.event} ${r.crash.why}`, r.crash.part)); t.crash = r.crash; return t; }
  if (r.error) { t.checks.push(check('Your scheduler code runs', false, r.error.why, 'sched')); return t; }
  t.checks = makeChecks(r, (n) => r.procs.find((p) => p.name === n));
  return t;
}

export function obStageTests(build, stage, fns = {}) {
  const upTo = stage;
  const id = OB_STAGES[Math.min(stage, OB_STAGES.length - 1)].id;
  const tests = [];
  if (id === 'boot') tests.push({ id: 'hello', title: 'Power on', checks: [check('The kernel runs and says hello', true, 'kernel_main() ran at 0x100000 in 32-bit protected mode.')] });
  if (id === 'irq') {
    const evs = [];
    const step = (title, key, okLine, extra) => {
      const d = obDeliver(build, key);
      if (d) return { title, ok: false, lines: d.lines, why: d.why, part: 'irq', fatal: true };
      if (extra) { const e = extra(); if (e) return { title, ok: false, ...e }; }
      return { title, ok: true, lines: [okLine] };
    };
    evs.push(step('A key is pressed', 'kbd', 'IRQ 1 handler: read scancode 0x1E (the A key) from port 0x60, told the interrupt controller "done" (EOI).'));
    evs.push(step('Program hello calls write(1, "hi", 2)', 'sys', 'int 0x80 handler: system call 4, write(). "hi" appears on screen; the program carries on.',
      () => (build.irq.calls.write ? null : { lines: ['int 0x80 handler: write() is not in the system call table. Returning -ENOSYS.'], why: 'The system call arrived, but your system call table has no write(), so the program\'s text never appears.', part: 'irq' })));
    evs.push(step('Program hello calls exit(0)', 'sys', 'int 0x80 handler: exit(). The kernel frees hello\'s memory; it is gone.',
      () => (build.irq.calls.exit ? null : { lines: ['int 0x80 handler: exit() is not in the system call table. Returning -ENOSYS.', 'hello carries on past its last instruction into garbage and crashes.'], why: 'Without exit(), a program has no way to end.', part: 'irq' })));
    evs.push(step('Program crash divides by zero', 'de', 'Kernel #DE handler: the fault came from user mode. Killing crash (SIGFPE). Everything else keeps running.'));
    evs.push(step('Program sneaky runs cli (turn interrupts off) in user mode', 'gp', 'Kernel #GP handler: privileged instruction from user mode. Killing sneaky (SIGSEGV).'));
    let dead = false;
    const checks = evs.map((e) => {
      if (dead) return check(e.title, false, 'The machine already went down.', null);
      if (e.fatal) dead = true;
      return check(e.title, e.ok, e.ok ? e.lines.join(' ') : `${e.lines.join(' ')} ${e.why}`, e.part);
    });
    tests.push({ id: 'events', title: 'Five events', checks, viz: { type: 'events', evs } });
  }
  if (id === 'mem') {
    const iso = obIsolation(build);
    tests.push({ id: 'iso', title: 'A buggy program', viz: { type: 'lines', lines: iso.lines }, checks: [check('A bad write kills only the program that made it', iso.ok, iso.ok ? iso.lines.slice(1).join(' ') : iso.why, iso.part)] });
    if (build.mem.mode !== 'paging') tests.push({ id: 'ram', title: 'Three programs, 12 frames', checks: [check('Three programs share 12 frames of RAM', false, 'Without virtual memory, a program must sit in RAM whole and at a fixed address; there is no way to keep part of it on disk.', 'mem')] });
    else {
      const r = obPaging(build, OB_PAGING_WL, { chooseVictim: fns.chooseVictim, onFault: () => { const d = obDeliver(build, 'pf'); return d ? { part: 'irq', why: `The first page fault arrives. ${d.why}` } : null; } });
      if (r.error) tests.push({ id: 'ram', title: 'Three programs, 12 frames', checks: [check('Three programs share 12 frames of RAM', false, r.error.why, r.error.part)] });
      else {
        const minFaults = OB_PAGING_WL.progs.reduce((a, p) => a + p.pages, 0);
        tests.push({ id: 'ram', title: 'Three programs, 12 frames', viz: { type: 'paging', run: r, minFaults },
          checks: [check(`All three finish within ${ms(OB_PAGING_WL.budget)}`, r.ticks <= OB_PAGING_WL.budget, `They took ${ms(r.ticks)}: ${r.faults} page faults (the minimum is ${minFaults}, one per page) at 8 ms each, plus ${ms(1500)} of real work. ${r.faults > 3 * minFaults ? 'That is thrashing: the programs together need 15 pages but only 12 fit, so each one evicts pages the others are about to use.' : ''}`, 'mem')] });
      }
    }
  }
  if (id === 'sched') {
    tests.push(cpuTest(build, 'mix', upTo, fns, 'Music, editor and compiler (1 second)', (r, P) => {
      const mu = P('music'), ed = P('editor'), co = P('compiler');
      return [
        check('The music never skips', mu.glitches === 0, mu.glitches ? `${mu.glitches} of 100 sound buffers were late (each needs 2 ms of CPU within 10 ms).` : 'All 100 sound buffers were filled on time.', 'sched'),
        check('Every key press shows up within 20 ms', ed.unserved === 0 && ed.maxLat <= 200, ed.unserved ? `${ed.unserved} of 10 key presses never got a response.` : `Slowest key press: ${ms(ed.maxLat)}.`, 'sched'),
        check('The compiler finishes within the second', co.done, co.done ? `Finished at ${ms(co.finish)}. ${r.switches} context switches cost ${ms(r.switches * OB_SWITCH)}.` : `Still ${ms(6500 - co.cpu)} of work left. ${r.switches} context switches cost ${ms(r.switches * OB_SWITCH)}.`, 'sched'),
      ];
    }));
    tests.push(cpuTest(build, 'starve', upTo, fns, 'Two compilers and a backup (1 second)', (r, P) => {
      const bk = P('backup');
      return [check('The backup (lowest priority) finishes within the second', bk.done, bk.done ? `Finished at ${ms(bk.finish)}.` : `It got only ${ms(bk.cpu)} of its 50 ms. ${bk.cpu === 0 ? 'Starvation: there was always someone more important.' : ''}`, 'sched')];
    }));
  }
  if (id === 'drv') {
    const noDisk = build.drv.disk === 'none';
    if (noDisk) tests.push({ id: 'copy', title: 'Copy 64 blocks while music plays', checks: [check('The copy finishes', false, 'There is no disk driver, so the kernel cannot read the disk.', 'drv')] });
    else tests.push(cpuTest(build, 'copy', upTo, fns, 'Copy 64 blocks while music plays (1 second)', (r, P) => {
      const mu = P('music'), cp = P('copy'), ed = P('editor');
      return [
        check('The copy finishes', cp.done, cp.done ? `Done at ${ms(cp.finish)}. CPU spent on disk I/O: ${ms(r.ioCpu)}${r.spin ? `, of which ${ms(r.spin)} was spinning in a loop waiting` : ''}.` : 'It did not finish.', 'drv'),
        check('The music never skips', mu.glitches === 0, mu.glitches ? `${mu.glitches} sound buffers were late.${build.drv.disk === 'polling' ? ' Each 16-block read keeps the CPU spinning inside the kernel for 19 ms, and the kernel does not switch programs in the middle of a system call.' : ''}` : 'All on time.', build.drv.disk === 'polling' ? 'drv' : 'sched'),
        check('Key presses reach the editor', ed.lost === 0 && ed.unserved === 0, ed.lost ? `${ed.lost} key presses were lost: the keyboard interrupt arrives, but no driver reads the key.` : ed.unserved ? `${ed.unserved} key presses got no response.` : `All 7 answered; slowest ${ms(ed.maxLat)}.`, ed.lost ? 'drv' : 'sched'),
      ];
    }));
    tests.push({ id: 'print', title: 'Program prints "copy done"', checks: [check('Text appears on the screen', build.drv.console && build.irq.calls.write, !build.drv.console ? 'write() reached the kernel, but there is no console driver to put the text on screen.' : !build.irq.calls.write ? 'There is no write() system call.' : 'The console driver wrote the text into video memory at 0xB8000 and scrolled.', build.drv.console ? 'irq' : 'drv')] });
  }
  if (id === 'fs') {
    if (build.fs.type === 'none') tests.push({ id: 'power', title: 'Save a file, pull the power', checks: [check('There is a file system to save to', false, 'Choose a file system.', 'fs')] });
    else {
      const r = obFsTrials(build);
      tests.push({ id: 'power', title: 'Save essay.txt, pull the power at every moment', viz: { type: 'fs', run: r },
        checks: [
          check('The disk is never corrupted', r.corrupt === 0, r.corrupt ? `${r.corrupt} of the ${r.cases.length} different moments leave a corrupted disk.` : `All ${r.cases.length} different moments leave a consistent disk.`, 'fs'),
          check('No full-disk scan needed after a crash', r.leak === 0, r.leak ? `${r.leak} moments leave lost blocks that only a slow full scan (fsck) can find. On a large disk that takes many minutes at every crash.` : 'Recovery only reads the journal (or has nothing to do).', 'fs'),
        ] });
    }
  }
  if (id === 'shell') {
    const st = obShellState();
    const lines = [];
    const checks = OB_SHELL_SCRIPT.map((s) => {
      const r = obShell(build, st, s.line, fns.shellCmd);
      lines.push({ in: s.line, out: r.out, ok: r.ok });
      const ok = r.ok && s.expect(r.out);
      return check(`sh$ ${s.line}`, ok, r.out.join(' / ') || '(nothing)', ok ? null : r.part || 'shell');
    });
    tests.push({ id: 'script', title: 'Type six commands', viz: { type: 'terminal', lines }, checks });
  }
  return tests;
}

/** Boot, then run the stage's tests if the boot reached the end. */
export function obRunStage(build, stage, fns = {}) {
  const upTo = Math.min(stage, OB_STAGES.length - 1);
  const boot = obBoot(build, upTo);
  if (!boot.ok) return { boot, tests: [], pass: false };
  const stages = stage >= OB_SANDBOX ? OB_STAGES.map((_, i) => i) : [stage];
  const tests = stages.flatMap((i) => obStageTests(build, i, fns).map((t) => ({ ...t, stage: i })));
  return { boot, tests, pass: tests.every((t) => t.checks.every((c) => c.pass)) };
}

// ------------------------------------------------------------------ player code
export const OB_CODE = {
  sched: { fn: 'pickNext', starter: `// Called whenever the scheduler must decide: the CPU is free, a program woke up,
// or the running program's quantum ran out.
// ready: the programs that could run now, including the running one (running: true).
//   Each has: name, priority (0 = most important), running, waited (ticks, 0.1 ms each),
//   cpuUsed (ticks so far), sliceUsed (ticks in its current turn).
// Return the one that should run.
function pickNext(ready, now) {
  // Start: most important first; among equals, whoever waited longest.
  ready.sort((a, b) => a.priority - b.priority || b.waited - a.waited);
  return ready[0];
}`, sample: () => [[{ name: 'music', priority: 0, running: false, waited: 3, cpuUsed: 20, sliceUsed: 0 }, { name: 'compiler', priority: 1, running: true, waited: 0, cpuUsed: 500, sliceUsed: 12 }], 1234] },
  mem: { fn: 'chooseVictim', starter: `// Called on a page fault when all 12 frames are full.
// frames: one entry per frame: owner (program name), page, loadedAt, lastUsed (a counter
//   that goes up by 1 on every memory access), referenced (used since the clock hand last passed).
// now: the access counter right now. who: the program that faulted.
// Return the index of the frame to evict.
function chooseVictim(frames, now, who) {
  // Start: evict the page used least recently (LRU).
  let victim = 0;
  for (let i = 1; i < frames.length; i++) if (frames[i].lastUsed < frames[victim].lastUsed) victim = i;
  return victim;
}`, sample: () => [[{ owner: 'A', page: 0, loadedAt: 1, lastUsed: 9, referenced: true }, { owner: 'B', page: 2, loadedAt: 3, lastUsed: 4, referenced: false }], 10, 'C'] },
  shell: { fn: 'run', starter: `// Your own shell command. args: the words after the command name.
// os: print(text), files(), read(name), write(name, text), procs(), spawn(program).
// Each one is a system call, so it only works if your kernel has that call.
function run(args, os) {
  const files = os.files();
  os.print('You have ' + files.length + ' files: ' + files.join(', '));
}`, sample: null },
};

/** Turn the player's source into a function. Throws with a readable message. */
export function obCompile(part, src) {
  const spec = OB_CODE[part];
  // eslint-disable-next-line no-new-func
  const f = new Function(`'use strict';\n${src}\n;return typeof ${spec.fn} === 'function' ? ${spec.fn} : null;`)();
  if (!f) throw new Error(`Define a function called ${spec.fn}.`);
  return f;
}
