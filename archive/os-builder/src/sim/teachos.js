// TeachOS: the simulated machine that runs the xv6-shaped kernel in src/sim/teachos-src.js, plus the shell and the
// Kernel Lab's exercises.
//
// What is hardware here (JavaScript) and what is kernel (C you can edit):
// - Hardware: one CPU that runs MiniC bytecode; memory (kernel memory at KERNBASE, physical RAM at PHYSBASE, which
//   the kernel reaches directly); an MMU that checks every user access against the process's page table in kernel
//   memory and raises a page fault; a timer interrupt every TK_TIMER instructions; traps (ecall, page fault, illegal
//   instruction) that switch to the process's kernel stack and call usertrap(); swtch(); the console; a disk.
// - Kernel (C): everything else: the process table, fork/exit/wait/sleep/wakeup, the scheduler loop, the system
//   call table, page tables (vm.c), the page allocator (kalloc.c), the trap handler, the buffer cache (bio.c), the
//   file system (fs.c), open files (file.c) and the file system calls (sysfile.c).
// - The disk is hardware: FSSIZE blocks of BSIZE cells, read and written one block at a time by virtio_disk_rw().
//   tkMkfs() makes a fresh disk, as xv6's mkfs does; tkFsck() checks one, from outside the kernel.
// - The shell is part of the machine (in xv6 it is the user program sh.c). To start a program it does what
//   fork + exec would: it calls the kernel's allocproc() and uvmalloc(), loads the program, and makes it init's child.

import { mcCompile, mcPreprocess, mcNewContext, mcPushCall, mcRun, mcFormat, MiniCError, MiniCFault } from './minic.js';
import { TK_FILES, TK_KERNEL_C, TK_READONLY } from './teachos-src.js';
export { TK_FILES, TK_KERNEL_C, TK_READONLY };

export const TK = {
  PGSIZE: 128, NPAGE: 256, KERNBASE: 0x10000, KMEM: 0x8000, PHYSBASE: 0x20000, NFRAME: 32, KSTACK: 1024,
  FBBASE: 0x30000, FBW: 128, FBH: 96, INTR_EXTERNAL: 0x80000009 | 0,
  TIMER: 5000, // instructions in one time slice (between timer interrupts)
  SCAUSE_ILLEGAL: 2, SCAUSE_ECALL: 8, SCAUSE_LOAD_PF: 13, SCAUSE_STORE_PF: 15, INTR_TIMER: 0x80000005 | 0,
  PTE_V: 1, PTE_W: 4, PTE_U: 16,
  // The disk and the file system layout that mkfs makes (kernel/fs.h and kernel/param.h must agree).
  BSIZE: 128, FSSIZE: 512, NINODES: 64, IPB: 8, INODESTART: 2, BMAPSTART: 10, DATASTART: 11, FSMAGIC: 0x10203040,
  NDIRECT: 12, DIRSIZ: 15, T_DIR: 1, T_FILE: 2, O_RDONLY: 0, O_WRONLY: 1, O_CREATE: 0x200, O_TRUNC: 0x400,
};
TK.MAXVA = 128 * TK.PGSIZE; // ordinary user memory; the screen is mapped above it
TK.VASIZE = TK.NPAGE * TK.PGSIZE;
TK.FBSIZE = TK.FBW * TK.FBH;
// The 16 colors of the screen (the IBM CGA palette).
export const TK_PALETTE = ['#000000', '#0000aa', '#00aa00', '#00aaaa', '#aa0000', '#aa00aa', '#aa5500', '#aaaaaa',
  '#555555', '#5555ff', '#55ff55', '#55ffff', '#ff5555', '#ff55ff', '#ffff55', '#ffffff'];
TK.PHYSTOP = TK.PHYSBASE + TK.NFRAME * TK.PGSIZE;
export const TK_KERNEL_FILES = Object.keys(TK_FILES).filter((f) => f.startsWith('kernel/'));
const K_HOST = new Set(['swtch', 'r_scause', 'input_read', 'r_stval', 'intr_on', 'consolewrite', 'copy_registers', 'printf', 'panic', 'virtio_disk_rw']);
const U_LIB = new Set(['printf', 'fprintf', 'strlen', 'strcpy', 'strcmp', 'memset', 'memmove', 'atoi']);
const PRINTF_BUF = 128;

// ------------------------------------------------------------------ boot
/** Compile the kernel from `files` and boot it, with `opts.disk` (or a fresh disk). Returns { m, log } or { error, log }. */
export function tkBoot(files, opts = {}) {
  const log = [];
  const L = (text, kind = 'step') => log.push({ text, kind });
  L('TeachOS: booting a kernel shaped like xv6 (RISC-V), on one simulated CPU.', 'bios');
  L(`cc: compiling ${TK_KERNEL_C.map((f) => f.replace('kernel/', '')).join(' ')}`);
  let kprog;
  try { kprog = mcCompile(files, TK_KERNEL_C, { dataBase: TK.KERNBASE, host: K_HOST, reserve: 1 }); }
  catch (e) { L(`cc: ${e.message}`, 'err'); L('The kernel did not compile, so the machine cannot boot. Fix the error, then type reboot.', 'err'); return { error: e, log }; }
  for (const [fn, file] of [['scheduler', 'kernel/proc.c'], ['usertrap', 'kernel/trap.c'], ['kerneltrap', 'kernel/trap.c'], ['allocproc', 'kernel/proc.c'], ['userinit', 'kernel/proc.c'], ['initmain', 'kernel/proc.c'], ['kinit', 'kernel/kalloc.c'], ['uvmalloc', 'kernel/vm.c'], ['binit', 'kernel/bio.c'], ['fsinit', 'kernel/fs.c'], ['writei', 'kernel/fs.c'], ['iput', 'kernel/fs.c'], ['stdfiles', 'kernel/file.c'], ['fileclose', 'kernel/file.c'], ['create', 'kernel/sysfile.c'], ['kopen', 'kernel/sysfile.c']]) {
    if (!(fn in kprog.fidx)) { const e = new MiniCError(`the kernel needs a ${fn}() function`, { file, line: 1 }); L(`ld: ${e.message}`, 'err'); return { error: e, log }; }
  }
  const pg = kprog.globals.get('proc'), sp = kprog.structs.get('proc');
  if (!pg || pg.type.k !== 'arr' || !sp || !sp.fields) { const e = new MiniCError('the kernel needs struct proc and a global array proc[NPROC]', { file: 'kernel/proc.c', line: 1 }); L(`ld: ${e.message}`, 'err'); return { error: e, log }; }
  if (kprog.dataSize + (2 + pg.type.n) * TK.KSTACK + 1024 > TK.KMEM) { const e = new MiniCError('the kernel is too big for kernel memory (make NPROC smaller?)'); L(`ld: ${e.message}`, 'err'); return { error: e, log }; }
  const m = newMachine(files, kprog, opts.disk || tkMkfs());
  try {
    kcall(m, '__init', []);
    kcall(m, 'kinit', []);
    L(`kinit: ${kcall(m, 'kfreecount', [])} pages of RAM free (${TK.PGSIZE} cells each)`);
    kcall(m, 'binit', []);
    kcall(m, 'fsinit', []);
    const fk = tkFsck(m.disk);
    L(`fsinit: disk of ${TK.FSSIZE} blocks (${TK.BSIZE} cells each): ${fk.files} file${fk.files === 1 ? '' : 's'}, ${fk.dirs} director${fk.dirs === 1 ? 'y' : 'ies'}, ${fk.freeBlocks} free data blocks${fk.corrupt.length ? '; fsck finds problems (type fsck)' : ''}`);
    kcall(m, 'userinit', []);
  } catch (e) { L(`panic: ${e.message}`, 'err'); return { error: e, log }; }
  if (m.panic) { L(`panic: ${m.panic}`, 'err'); return { error: new MiniCError(m.panic), log }; }
  const init = readK(m, kprog.globals.get('initproc').addr);
  const islot = slotOfProc(m, init);
  if (islot < 0) { L('panic: userinit() did not create init', 'err'); return { error: new MiniCError('userinit() did not create init'), log }; }
  m.ctxs[islot] = kernelThread(m, islot, 'initmain');
  m.initSlot = islot;
  const nsys = [...m.sysnums.keys()];
  L(`syscall: ${nsys.length} system calls in kernel/syscall.h: ${nsys.join(', ')}`);
  L(`init: pid ${pfield(m, islot, 'pid')} started; the shell is ready. Type help.`, 'ok');
  return { m, log };
}

function newMachine(files, kprog, disk) {
  const nproc = kprog.globals.get('proc').type.n;
  const kmem = new Int32Array(TK.KMEM);
  kprog.image.forEach((v, i) => { kmem[i] = v; });
  const ksBase = TK.KERNBASE + Math.ceil((kprog.dataSize + 16) / 256) * 256;
  const sysnums = new Map();
  try { const { defines } = mcPreprocess(files, 'kernel/syscall.h'); for (const [k, v] of defines) if (k.startsWith('SYS_') && v.length === 1 && v[0].t === 'num') sysnums.set(k.slice(4), v[0].v); } catch (e) { /* the kernel compile reports it */ }
  const st = kprog.structs.get('proc');
  const m = {
    files, kprog, kmem, phys: new Int32Array(TK.NFRAME * TK.PGSIZE).fill(0x5a5a), fb: new Int32Array(TK.FBSIZE), fbDirty: true, inputQ: [], devPending: false, nproc, ksBase, sysnums,
    procBase: kprog.globals.get('proc').addr, procSize: st.size, procFields: Object.fromEntries(st.fields.map((f) => [f.name, f])),
    tfFields: Object.fromEntries((kprog.structs.get('trapframe')?.fields || []).map((f) => [f.name, f.off])),
    states: new Map([...kprog.enums].map(([k, v]) => [v, k])),
    ctxs: new Array(nproc).fill(null), sched: null, cur: null, helper: null, untilTimer: TK.TIMER, timerPending: false,
    scause: 0, stval: 0, out: '', panic: null, insns: 0, fg: null, fsLog: null, events: [], zombieSeen: new Map(), faults: 0,
    scratch: TK.KERNBASE + TK.KMEM - 768, bootFiles: { ...files }, diskWrites: 0, diskReads: 0, diskDirty: false,
    bufFields: Object.fromEntries((kprog.structs.get('buf')?.fields || []).map((f) => [f.name, f.off])),
  };
  m.disk = disk;
  m.sched = mcNewContext({ sp: ksTop(m, 0), stackLo: ksTop(m, 0) - TK.KSTACK });
  m.sched.kind = 'sched';
  mcPushCall(m.sched, progsOf(m, m.sched), 'k', kprog.fidx.scheduler, [], true, envOf(m));
  m.cur = m.sched;
  return m;
}
const ksTop = (m, i) => m.ksBase + (i + 1) * TK.KSTACK; // stack 0: scheduler, 1: kernel calls from the machine, 2..: processes
const progsOf = (m, ctx) => ({ k: m.kprog, u: ctx && ctx.uprog });

// ------------------------------------------------------------------ memory and the MMU
function readK(m, a) { return m.kmem[a - TK.KERNBASE]; }
function writeK(m, a, v) { m.kmem[a - TK.KERNBASE] = v; }
const procAddr = (m, slot) => m.procBase + slot * m.procSize;
export function slotOfProc(m, p) { const d = p - m.procBase; return d >= 0 && d % m.procSize === 0 && d / m.procSize < m.nproc ? d / m.procSize : -1; }
export function pfield(m, slot, name, i = 0) { const f = m.procFields[name]; return readK(m, procAddr(m, slot) + f.off + i); }
function pfieldAddr(m, slot, name) { return procAddr(m, slot) + m.procFields[name].off; }
function kstring(m, a, max = 256) { let s = ''; for (let i = 0; i < max; i++) { const c = kread(m, a + i); if (!c) break; s += String.fromCharCode(c & 0xffff); } return s; }
function kread(m, a) {
  if (a >= TK.KERNBASE && a < TK.KERNBASE + TK.KMEM) return m.kmem[a - TK.KERNBASE];
  if (a >= TK.PHYSBASE && a < TK.PHYSTOP) return m.phys[a - TK.PHYSBASE];
  if (a >= TK.FBBASE && a < TK.FBBASE + TK.FBSIZE) return m.fb[a - TK.FBBASE];
  if (a === 0) throw new MiniCFault('null', a, false, 'the kernel dereferenced a null pointer');
  if (a > 0 && a < TK.VASIZE) throw new MiniCFault('kuser', a, false, `the kernel read user address ${a} directly; the kernel must use copyin() to read user memory`);
  throw new MiniCFault('kbad', a, false, `the kernel read address ${a}, which is not memory`);
}
function kwrite(m, a, v) {
  if (a >= TK.KERNBASE && a < TK.KERNBASE + TK.KMEM) { m.kmem[a - TK.KERNBASE] = v; return; }
  if (a >= TK.PHYSBASE && a < TK.PHYSTOP) { m.phys[a - TK.PHYSBASE] = v; return; }
  if (a >= TK.FBBASE && a < TK.FBBASE + TK.FBSIZE) { m.fb[a - TK.FBBASE] = v; m.fbDirty = true; return; }
  if (a === 0) throw new MiniCFault('null', a, true, 'the kernel wrote through a null pointer');
  if (a > 0 && a < TK.VASIZE) throw new MiniCFault('kuser', a, true, `the kernel wrote user address ${a} directly; the kernel must use copyout() to write user memory`);
  throw new MiniCFault('kbad', a, true, `the kernel wrote address ${a}, which is not memory`);
}
/** Translate user address `va` of slot through its page table, as the MMU does. Returns the physical address. */
function tkTranslate(m, slot, va, write) {
  if (!(va >= 0 && va < TK.VASIZE)) throw new MiniCFault('page', va, write);
  const pte = readK(m, pfieldAddr(m, slot, 'pagetable') + Math.floor(va / TK.PGSIZE));
  if (!(pte & TK.PTE_V) || !(pte & TK.PTE_U) || (write && !(pte & TK.PTE_W))) throw new MiniCFault('page', va, write);
  const pa = (pte >> 10) * TK.PGSIZE + (va % TK.PGSIZE);
  if (!((pa >= TK.PHYSBASE && pa < TK.PHYSTOP) || (pa >= TK.FBBASE && pa < TK.FBBASE + TK.FBSIZE))) throw new MiniCFault('page', va, write);
  return pa;
}
function physRead(m, pa) { return pa >= TK.FBBASE ? m.fb[pa - TK.FBBASE] : m.phys[pa - TK.PHYSBASE]; }
function physWrite(m, pa, v) { if (pa >= TK.FBBASE) { m.fb[pa - TK.FBBASE] = v; m.fbDirty = true; } else m.phys[pa - TK.PHYSBASE] = v; }
function envOf(m) {
  if (m.env) return m.env;
  const env = {
    read(ctx, a, kernel) { if (kernel) return kread(m, a); return physRead(m, tkTranslate(m, ctx.slot, a, false)); },
    write(ctx, a, v, kernel) { if (kernel) { kwrite(m, a, v); return; } physWrite(m, tkTranslate(m, ctx.slot, a, true), v); },
    call(name, args, ctx, at, kernel) { return kernel ? kernelHost(m, name, args, ctx, at) : userLib(m, name, args, ctx, at); },
    ecall(ctx, num, args) { trapUser(m, ctx, TK.SCAUSE_ECALL, 0, 'syscall', () => { const tf = tfAddr(m, ctx.slot); ['a0', 'a1', 'a2', 'a3', 'a4', 'a5'].forEach((r, i) => writeK(m, tf + m.tfFields[r], args[i] ?? 0)); writeK(m, tf + m.tfFields.a7, num); }); },
    trapReturn(ctx, fr) { return fr.trap === 'syscall' ? readK(m, tfAddr(m, ctx.slot) + m.tfFields.a0) : undefined; },
  };
  m.env = env;
  return env;
}
const tfAddr = (m, slot) => pfield(m, slot, 'trapframe');

// ------------------------------------------------------------------ traps, threads and the CPU loop
/** Take a trap from user mode: switch to the kernel stack and call usertrap(). */
function trapUser(m, ctx, scause, stval, kind, before) {
  if (before) before();
  m.scause = scause; m.stval = stval;
  const depth = ctx.stack.length;
  mcPushCall(ctx, progsOf(m, ctx), 'k', m.kprog.fidx.usertrap, [], true, envOf(m), kind, { sp: ksTop(m, ctx.slot + 2), stackLo: ksTop(m, ctx.slot + 2) - TK.KSTACK });
  ctx.frames[ctx.frames.length - 1].stackDepth = depth;
}
function kernelThread(m, slot, fn) {
  const ctx = mcNewContext({ sp: ksTop(m, slot + 2), stackLo: ksTop(m, slot + 2) - TK.KSTACK });
  ctx.kind = 'proc'; ctx.slot = slot; ctx.uprog = null;
  mcPushCall(ctx, progsOf(m, ctx), 'k', m.kprog.fidx[fn], [], true, envOf(m));
  return ctx;
}
/** Call a kernel function from the machine (boot, the shell) and run it to completion on its own stack. */
function kcall(m, fn, args) {
  const ctx = mcNewContext({ sp: ksTop(m, 1), stackLo: ksTop(m, 1) - TK.KSTACK });
  ctx.kind = 'helper';
  const fi = fn === '__init' ? -1 : m.kprog.fidx[fn];
  if (fi === undefined) throw new MiniCError(`the kernel has no ${fn}() function`);
  mcPushCall(ctx, progsOf(m, ctx), 'k', fi, args, true, envOf(m));
  const r = mcRun(ctx, 2000000, progsOf(m, ctx), envOf(m));
  if (m.panic) throw new MiniCError(m.panic);
  if (r.status === 'done') return r.value;
  const why = r.status === 'running' ? `${fn}() did not return (an endless loop?)` : r.status === 'switch' ? `${fn}() tried to sleep or switch, which it cannot do here` : r.status === 'fault' ? r.fault.message : r.error.message;
  tkPanic(m, why, r);
  throw new MiniCError(why);
}
function tkPanic(m, msg, r) {
  if (m.panic) return;
  const where = r && (r.at || (r.error && r.error.where));
  m.panic = `${msg}${where ? ` (at ${where.file}:${where.line})` : ''}`;
  m.out += `\npanic: ${m.panic}\nThe machine has stopped. Fix the kernel and type reboot.\n`;
  m.events.push({ type: 'panic', msg: m.panic, insns: m.insns });
}

function kernelHost(m, name, args, ctx, at) {
  switch (name) {
    case 'swtch': {
      const p = args[0];
      if (ctx.kind === 'helper') throw new MiniCError('a kernel call from the shell tried to sleep or switch', at);
      if (p === 0) { if (ctx.kind !== 'proc') throw new MiniCError('swtch(0) is for a process going back to the scheduler', at); m.cur = m.sched; return { switch: true }; }
      if (ctx.kind !== 'sched') throw new MiniCError('only the scheduler may swtch to a process; a process calls sched()', at);
      const slot = slotOfProc(m, p);
      if (slot < 0) throw new MiniCError(`swtch(${p}): that is not a pointer into proc[]`, at);
      const target = m.ctxs[slot];
      if (!target) throw new MiniCError(`swtch: proc[${slot}] has no registers to run (was it set RUNNABLE before it was ready?)`, at);
      if (target.resumeA0) { target.stack.push(readK(m, tfAddr(m, slot) + m.tfFields.a0)); target.resumeA0 = false; }
      m.cur = target;
      // Each process starts with a full time slice. (xv6's timer is periodic instead; its slices are a million
      // cycles long, so the scheduler's own work hardly shortens them. Here they are short, so it would.)
      m.untilTimer = TK.TIMER; m.timerPending = false;
      m.events.push({ type: 'run', slot, pid: pfield(m, slot, 'pid'), insns: m.insns });
      return { switch: true };
    }
    case 'r_scause': return { value: m.scause };
    case 'input_read': {
      const ev = m.inputQ.shift();
      if (!ev) return { value: 0 };
      const st = m.kprog.structs.get('event');
      if (!st || !st.fields) throw new MiniCError('input_read(): the kernel has no struct event (kernel/event.h)', at);
      for (const f of st.fields) if (f.name in ev) kwrite(m, args[0] + f.off, ev[f.name]);
      return { value: 1 };
    }
    case 'r_stval': return { value: m.stval };
    case 'intr_on': return { value: 0 };
    case 'consolewrite': { let s = ''; for (let i = 0; i < args[1]; i++) s += String.fromCharCode(kread(m, args[0] + i) & 0xffff); m.out += s; return { value: args[1] }; }
    case 'printf': { const s = mcFormat(kstring(m, args[0]), args.slice(1), (a) => kstring(m, a)); m.out += s; return { value: s.length }; }
    case 'panic': { tkPanic(m, kstring(m, args[0]), { at }); return { switch: true }; }
    case 'copy_registers': {
      const np = slotOfProc(m, args[0]);
      if (np < 0) throw new MiniCError('copy_registers() needs a pointer into proc[]', at);
      if (ctx.kind !== 'proc' || !ctx.uprog) throw new MiniCError('copy_registers() must be called by a user process (in fork)', at);
      const k = ctx.frames.findIndex((f) => f.kernel);
      const trapFr = ctx.frames[k];
      const child = { frames: structuredClone(ctx.frames.slice(0, k)), stack: ctx.stack.slice(0, trapFr.stackDepth), sp: trapFr.savedSp, stackLo: trapFr.savedLo, steps: 0, kind: 'proc', slot: np, uprog: ctx.uprog, resumeA0: true };
      m.ctxs[np] = child;
      m.events.push({ type: 'fork', parent: pfield(m, ctx.slot, 'pid'), child: pfield(m, np, 'pid'), insns: m.insns });
      return { value: 0 };
    }
    case 'virtio_disk_rw': {
      // The disk: copy one block between the disk and the buffer's data[]. (xv6's virtio driver starts the
      // transfer and sleeps until the disk's interrupt; this disk finishes at once.)
      const bf = m.bufFields;
      if (bf.blockno == null || bf.data == null) throw new MiniCError('virtio_disk_rw(): struct buf needs blockno and data[] (kernel/buf.h)', at);
      const bn = kread(m, args[0] + bf.blockno), da = args[0] + bf.data, B = TK.BSIZE;
      if (!(bn >= 0 && bn < TK.FSSIZE)) throw new MiniCError(`virtio_disk_rw: block ${bn} is not on the disk (it has blocks 0 to ${TK.FSSIZE - 1})`, at);
      if (args[1]) {
        const blk = new Int32Array(B);
        for (let i = 0; i < B; i++) blk[i] = kread(m, da + i);
        m.disk.set(blk, bn * B);
        m.diskWrites++; m.diskDirty = true;
        if (m.fsLog) m.fsLog.push({ block: bn, data: blk });
      } else {
        for (let i = 0; i < B; i++) kwrite(m, da + i, m.disk[bn * B + i]);
        m.diskReads++;
      }
      return { value: 0 };
    }
    default: throw new MiniCError(`the kernel has no function ${name}()`, at);
  }
}

function userLib(m, name, args, ctx, at) {
  const env = envOf(m);
  const ustr = (a) => { let s = ''; for (let i = 0; i < 4096; i++) { const c = env.read(ctx, a + i, false); if (!c) break; s += String.fromCharCode(c & 0xffff); } return s; };
  switch (name) {
    case 'printf': {
      const s = mcFormat(ustr(args[0]), args.slice(1), ustr).slice(0, PRINTF_BUF);
      const buf = ctx.uprog.printfBuf;
      for (let i = 0; i < s.length; i++) env.write(ctx, buf + i, s.charCodeAt(i), false);
      return { ecall: { num: m.sysnums.get('write'), args: [1, buf, s.length] } };
    }
    case 'fprintf': {
      const s = mcFormat(ustr(args[1]), args.slice(2), ustr).slice(0, PRINTF_BUF);
      const buf = ctx.uprog.printfBuf;
      for (let i = 0; i < s.length; i++) env.write(ctx, buf + i, s.charCodeAt(i), false);
      return { ecall: { num: m.sysnums.get('write'), args: [args[0], buf, s.length] } };
    }
    case 'memmove': {
      const v = []; for (let i = 0; i < args[2]; i++) v.push(env.read(ctx, args[1] + i, false));
      v.forEach((x, i) => env.write(ctx, args[0] + i, x, false));
      return { value: args[0] };
    }
    case 'strlen': return { value: ustr(args[0]).length };
    case 'strcmp': { const a = ustr(args[0]), b = ustr(args[1]); return { value: a < b ? -1 : a > b ? 1 : 0 }; }
    case 'strcpy': { const s = ustr(args[1]); for (let i = 0; i <= s.length; i++) env.write(ctx, args[0] + i, i < s.length ? s.charCodeAt(i) : 0, false); return { value: args[0] }; }
    case 'memset': { for (let i = 0; i < args[2]; i++) env.write(ctx, args[0] + i, args[1], false); return { value: args[0] }; }
    case 'atoi': return { value: parseInt(ustr(args[0]), 10) | 0 };
    default: throw new MiniCError(`no library function ${name}()`, at);
  }
}

/** Deliver a pending interrupt if the CPU can take it now (in user mode, or in the idle scheduler loop). */
function deliverIntr(m, cause) {
  const ctx = m.cur, top = ctx.frames[ctx.frames.length - 1];
  if (ctx.frames.some((f) => f.trap && f.kernel && ctx.kind === 'sched')) return false;
  if (ctx.kind === 'sched') {
    m.scause = cause; m.stval = 0;
    mcPushCall(ctx, progsOf(m, ctx), 'k', m.kprog.fidx.kerneltrap, [], true, envOf(m), 'intr');
    return true;
  }
  if (ctx.kind === 'proc' && top && !top.kernel) { trapUser(m, ctx, cause, 0, 'intr'); return true; }
  return false;
}

/** The input device: a key press or a mouse event arrives, and the device will interrupt. */
export function tkInput(m, ev) {
  if (m.inputQ.length < 64) m.inputQ.push({ type: ev.type, x: ev.x | 0, y: ev.y | 0, key: ev.key | 0 });
  m.devPending = true;
}
export const TK_EV = { KEY: 1, DOWN: 2, UP: 3, MOVE: 4, ENTER: 10, ESC: 27, UP_ARROW: 128, DOWN_ARROW: 129, LEFT: 130, RIGHT: 131 };

/** Run the CPU for about `budget` instructions. */
export function tkStep(m, budget) {
  const env = envOf(m);
  while (budget > 0 && !m.panic) {
    // Device interrupts go first, as on RISC-V (external interrupts outrank the timer).
    try {
      if (m.devPending && !m.inputQ.length) m.devPending = false;
      if (m.devPending && deliverIntr(m, TK.INTR_EXTERNAL)) m.devPending = false;
      else if (m.timerPending && deliverIntr(m, TK.INTR_TIMER)) m.timerPending = false;
    } catch (e) { tkPanic(m, e.message); break; }
    const ctx = m.cur;
    // While an interrupt waits for the kernel to finish, look again soon, as the CPU checks after every instruction.
    const waiting = m.devPending || m.timerPending;
    const slice = Math.max(1, Math.min(budget, m.untilTimer, waiting ? 200 : Infinity));
    const r = mcRun(ctx, slice, progsOf(m, ctx), env);
    const used = Math.max(1, r.used);
    budget -= used; m.insns += used; m.untilTimer -= used;
    if (m.untilTimer <= 0) { m.untilTimer += TK.TIMER; m.timerPending = true; }
    sampleZombies(m);
    if (m.events.length > 20000) m.events.splice(0, 10000);
    if (m.panic) break;
    if (r.status === 'running' || r.status === 'switch') continue;
    const user = ctx.kind === 'proc' && !r.kernel && r.status !== 'done';
    if (r.status === 'done') {
      if (ctx.kind === 'proc' && ctx.uprog && !ctx.frames.length) { // main() returned: like xv6's user library, call exit()
        try { env.ecall(ctx, m.sysnums.get('exit'), [r.value | 0]); } catch (e) { tkPanic(m, e.message); }
        continue;
      }
      tkPanic(m, `${ctx.kind === 'sched' ? 'scheduler()' : 'a kernel thread'} returned, but it must loop forever`);
    } else if (r.status === 'fault') {
      if (user) {
        m.faults++;
        m.events.push({ type: 'fault', slot: ctx.slot, addr: r.fault.addr, insns: m.insns });
        try { trapUser(m, ctx, r.fault.write ? TK.SCAUSE_STORE_PF : TK.SCAUSE_LOAD_PF, r.fault.addr, 'fault'); } catch (e) { tkPanic(m, e.message); }
      } else tkPanic(m, `${r.fault.message}`, r);
    } else if (r.status === 'error') {
      if (user) {
        m.out += `(cpu: ${r.error.short}${r.error.where ? ` at ${r.error.where.file}:${r.error.where.line}` : ''})\n`;
        try { trapUser(m, ctx, TK.SCAUSE_ILLEGAL, 0, 'fault'); } catch (e) { tkPanic(m, e.message); }
      } else tkPanic(m, r.error.message.replace(/^.*?: (?=[a-z])/i, (x) => x), r);
    }
  }
}
function sampleZombies(m) {
  for (let s = 0; s < m.nproc; s++) {
    const pid = pfield(m, s, 'pid');
    const st = m.states.get(pfield(m, s, 'state'));
    const key = `${s}:${pid}`;
    if (st === 'ZOMBIE') {
      const parent = pfield(m, s, 'parent');
      const z = m.zombieSeen.get(key);
      if (!z) m.zombieSeen.set(key, { from: m.insns, to: m.insns, parentInit: slotOfProc(m, parent) === m.initSlot });
      else z.to = m.insns;
    }
  }
}

// ------------------------------------------------------------------ processes the shell starts
/**
 * Load `file` as a new process (the shell's fork + exec), with arguments `argv` and redirection
 * `redir` ({ in, out }: paths for fd 0 and fd 1). Returns { pid } or { error }.
 */
export function tkSpawn(m, file, argv = [file.replace(/^user\//, '').replace(/\.c$/, '')], redir = {}) {
  let uprog;
  // User programs are compiled against kernel/syscall.h as it is now, like a real build; the running kernel may be older.
  const sysnums = new Map(m.sysnums);
  try { const { defines } = mcPreprocess(m.files, 'kernel/syscall.h'); sysnums.clear(); for (const [k, v] of defines) if (k.startsWith('SYS_') && v.length === 1 && v[0].t === 'num') sysnums.set(k.slice(4), v[0].v); } catch (e) { /* keep the booted numbers */ }
  try { uprog = mcCompile(m.files, file, { dataBase: 0, reserve: 1, host: U_LIB, syscalls: sysnums, printfBuffer: PRINTF_BUF }); } catch (e) { return { error: e }; }
  if (!('main' in uprog.fidx)) return { error: new MiniCError('there is no main() function', { file, line: 1 }) };
  try {
    const p = kcall(m, 'allocproc', []);
    if (!p) return { error: new MiniCError('fork: the process table is full (allocproc returned 0)') };
    const slot = slotOfProc(m, p);
    const dataTop = TK.PGSIZE * Math.ceil(uprog.dataSize / TK.PGSIZE);
    let sz = kcall(m, 'uvmalloc', [p, 0, dataTop]);
    if (sz) sz = kcall(m, 'uvmalloc', [p, dataTop, dataTop + 2 * TK.PGSIZE]);
    if (!sz) { kcall(m, 'freeproc', [p]); return { error: new MiniCError('exec: out of memory (uvmalloc returned 0)') }; }
    if ('uvmclear' in m.kprog.fidx) kcall(m, 'uvmclear', [p, dataTop]); // the guard page below the stack
    writeK(m, pfieldAddr(m, slot, 'sz'), sz);
    uprog.image.forEach((v, i) => { physWrite(m, tkTranslate(m, slot, i, true), v); });
    const name = file.replace(/^user\//, '').replace(/\.c$/, '').slice(0, 15), na = pfieldAddr(m, slot, 'name');
    for (let i = 0; i < 16; i++) writeK(m, na + i, i < name.length ? name.charCodeAt(i) : 0);
    writeK(m, pfieldAddr(m, slot, 'parent'), procAddr(m, m.initSlot));
    // The arguments go at the top of the stack, then the argv[] array of pointers to them (as xv6's exec.c does).
    let sp = sz;
    const ptrs = [];
    for (const a of argv) { sp -= a.length + 1; for (let i = 0; i <= a.length; i++) physWrite(m, tkTranslate(m, slot, sp + i, true), i < a.length ? a.charCodeAt(i) : 0); ptrs.push(sp); }
    ptrs.push(0);
    sp -= ptrs.length;
    ptrs.forEach((v, i) => physWrite(m, tkTranslate(m, slot, sp + i, true), v));
    const undo = () => { for (let fd = 0; fd < 16; fd++) { const f = pfield(m, slot, 'ofile', fd); if (f) { kcall(m, 'fileclose', [f]); writeK(m, pfieldAddr(m, slot, 'ofile') + fd, 0); } } kcall(m, 'freeproc', [p]); };
    if (sz - sp > TK.PGSIZE / 2) { kcall(m, 'freeproc', [p]); return { error: new MiniCError('exec: the arguments are too long') }; }
    // File descriptors 0, 1 and 2 are the console; then the shell's < and > replace 0 or 1 with a file.
    kcall(m, 'stdfiles', [p]);
    for (const [fd, path, mode] of [[0, redir.in, TK.O_RDONLY], [1, redir.out, TK.O_WRONLY | TK.O_CREATE | TK.O_TRUNC]]) {
      if (!path) continue;
      kcall(m, 'fileclose', [pfield(m, slot, 'ofile', fd)]);
      writeK(m, pfieldAddr(m, slot, 'ofile') + fd, 0);
      const got = kcall(m, 'kopen', [p, kputString(m, m.scratch, path.slice(0, 63)), mode]);
      if (got !== fd) { undo(); return { error: new MiniCError(`cannot open ${path}`) }; }
    }
    const ctx = mcNewContext({ sp, stackLo: sz - TK.PGSIZE });
    ctx.kind = 'proc'; ctx.slot = slot; ctx.uprog = uprog;
    mcPushCall(ctx, progsOf(m, ctx), 'u', uprog.fidx.main, [argv.length, sp], false, envOf(m));
    mcPushCall(ctx, progsOf(m, ctx), 'u', -1, [], false, envOf(m)); // global initializers run first
    m.ctxs[slot] = ctx;
    writeK(m, pfieldAddr(m, slot, 'state'), [...m.states].find(([, n]) => n === 'RUNNABLE')[0]);
    kcall(m, 'wakeup', [procAddr(m, m.initSlot)]);
    const pid = pfield(m, slot, 'pid');
    m.events.push({ type: 'spawn', pid, name, insns: m.insns });
    return { pid };
  } catch (e) { return { error: e } ; }
}
export function tkProcs(m) {
  const out = [];
  for (let s = 0; s < m.nproc; s++) {
    const st = m.states.get(pfield(m, s, 'state')) || String(pfield(m, s, 'state'));
    if (st === 'UNUSED') continue;
    const par = slotOfProc(m, pfield(m, s, 'parent'));
    let name = ''; for (let i = 0; i < 16; i++) { const c = pfield(m, s, 'name', i); if (!c) break; name += String.fromCharCode(c); }
    out.push({ slot: s, pid: pfield(m, s, 'pid'), ppid: par >= 0 ? pfield(m, par, 'pid') : 0, state: st, prio: pfield(m, s, 'priority'), sz: pfield(m, s, 'sz'), name });
  }
  return out;
}
export const tkBusy = (m) => m.fg != null && !m.panic && tkProcs(m).some((p) => p.pid === m.fg);
export const tkHasWork = (m) => !m.panic && tkProcs(m).some((p) => p.slot !== m.initSlot);
/** Is the screen in use? (Any process has it mapped.) */
export const tkScreenOwner = (m) => tkProcs(m).find((p) => (pfield(m, p.slot, 'pagetable', TK.MAXVA / TK.PGSIZE) & TK.PTE_V)) || null;

// ------------------------------------------------------------------ the disk: mkfs, reading it from outside, fsck, crashtest
const TK_DISK_README = `This is TeachOS's disk. What you save here stays after a reboot.
Try:  echo hello > a.txt   cat a.txt   ls   mkdir docs   echo hi > docs/b.txt   ls docs   rm a.txt
ls, cat, echo, rm, mkdir and wc are C programs in user/. Their files are kernel/fs.c and kernel/sysfile.c.
`;
const inodeAt = (i) => (TK.INODESTART + Math.floor(i / TK.IPB)) * TK.BSIZE + (i % TK.IPB) * 16;
const bitOf = (d, b) => (d[TK.BMAPSTART * TK.BSIZE + (b >> 5)] >>> (b & 31)) & 1;
function direntCells(inum, name) { const c = [inum]; for (let i = 0; i < TK.DIRSIZ; i++) c.push(i < name.length ? name.charCodeAt(i) : 0); return c; }

/** A fresh disk, as xv6's mkfs makes fs.img: a super block, inodes, the bitmap, a root directory and a README. */
export function tkMkfs() {
  const B = TK.BSIZE, d = new Int32Array(TK.FSSIZE * B);
  d.set([TK.FSMAGIC, TK.FSSIZE, TK.FSSIZE - TK.DATASTART, TK.NINODES, TK.INODESTART, TK.BMAPSTART], 1 * B);
  const mark = (b) => { d[TK.BMAPSTART * B + (b >> 5)] |= 1 << (b & 31); };
  for (let b = 0; b < TK.DATASTART; b++) mark(b);
  let next = TK.DATASTART;
  const put = (ino, type, nlink, cells) => {
    const a = inodeAt(ino);
    d[a] = type; d[a + 1] = nlink; d[a + 2] = cells.length;
    for (let k = 0; k * B < cells.length; k++) { const b = next++; mark(b); d.set(cells.slice(k * B, (k + 1) * B), b * B); d[a + 3 + k] = b; }
  };
  put(1, TK.T_DIR, 1, [...direntCells(1, '.'), ...direntCells(1, '..'), ...direntCells(2, 'README')]);
  put(2, TK.T_FILE, 1, [...TK_DISK_README].map((ch) => ch.charCodeAt(0)));
  return d;
}

function dInode(d, i) { const a = inodeAt(i); return { type: d[a], nlink: d[a + 1], size: d[a + 2], addrs: Array.from(d.subarray(a + 3, a + 16)) }; }
const isDataBlock = (b) => b >= TK.DATASTART && b < TK.FSSIZE;
/** The blocks of inode `ip` in file order (0 where there is none), as bmap() finds them. */
function dFileBlocks(d, ip) {
  const n = Math.ceil(ip.size / TK.BSIZE), out = [];
  for (let k = 0; k < n; k++) {
    if (k < TK.NDIRECT) out.push(ip.addrs[k]);
    else { const ind = ip.addrs[TK.NDIRECT]; out.push(isDataBlock(ind) && k - TK.NDIRECT < TK.BSIZE ? d[ind * TK.BSIZE + k - TK.NDIRECT] : 0); }
  }
  return out;
}
/** Every block inode `ip` points to: its direct blocks, the indirect block, and the blocks that lists. */
function dAllBlocks(d, ip) {
  const out = ip.addrs.slice(0, TK.NDIRECT).filter(Boolean), ind = ip.addrs[TK.NDIRECT];
  if (ind) { out.push(ind); if (isDataBlock(ind)) for (let i = 0; i < TK.BSIZE; i++) if (d[ind * TK.BSIZE + i]) out.push(d[ind * TK.BSIZE + i]); }
  return out;
}
function dRead(d, ino) {
  const ip = dInode(d, ino), cells = [];
  for (const b of dFileBlocks(d, ip)) {
    const n = Math.min(TK.BSIZE, ip.size - cells.length);
    if (!isDataBlock(b)) break;
    for (let i = 0; i < n; i++) cells.push(d[b * TK.BSIZE + i]);
  }
  return cells;
}
function dDir(d, ino) {
  const c = dRead(d, ino), out = [];
  for (let o = 0; o + 16 <= c.length; o += 16) if (c[o]) { let name = ''; for (let i = 1; i <= TK.DIRSIZ && c[o + i]; i++) name += String.fromCharCode(c[o + i]); out.push({ inum: c[o], name }); }
  return out;
}
function dLookup(d, path) {
  let ino = 1;
  for (const part of path.split('/').filter(Boolean)) {
    const ip = dInode(d, ino);
    if (ip.type !== TK.T_DIR) return 0;
    const e = dDir(d, ino).find((x) => x.name === part.slice(0, TK.DIRSIZ));
    if (!e || !(e.inum > 0 && e.inum < TK.NINODES)) return 0;
    ino = e.inum;
  }
  return ino;
}
/** Read a file from outside the kernel. Returns { ino, type, size, cells, text } or null. */
export function tkDiskFile(d, path) {
  const ino = dLookup(d, path);
  if (!ino) return null;
  const ip = dInode(d, ino);
  if (!ip.type) return null;
  const cells = dRead(d, ino);
  return { ino, type: ip.type, size: ip.size, nlink: ip.nlink, cells, text: cells.map((c) => String.fromCharCode(c & 0xffff)).join('') };
}
/** List a directory from outside the kernel: [{ name, ino, type, size }]. */
export function tkDiskList(d, path = '/') {
  const ino = dLookup(d, path);
  if (!ino || dInode(d, ino).type !== TK.T_DIR) return [];
  return dDir(d, ino).map((e) => ({ name: e.name, ino: e.inum, ...(e.inum < TK.NINODES ? { type: dInode(d, e.inum).type, size: dInode(d, e.inum).size } : {}) }));
}

/** Check a disk the way fsck does. Returns { corrupt: [text], leak: [text], files, dirs, freeBlocks, names }. */
export function tkFsck(d) {
  const corrupt = [], leak = [], names = new Map([[1, '/']]), refs = new Map(), owner = new Map();
  let files = 0, dirs = 0;
  if (d[TK.BSIZE] !== TK.FSMAGIC) return { corrupt: ['The super block is wrong: this is not a TeachOS file system (type mkfs).'], leak, files, dirs, freeBlocks: 0, names };
  if (dInode(d, 1).type !== TK.T_DIR) corrupt.push('The root directory, inode 1, is not a directory.');
  const queue = [1], seen = new Set([1]);
  while (queue.length && !corrupt.length) {
    const dino = queue.shift(), dpath = names.get(dino);
    dirs++;
    for (const e of dDir(d, dino)) {
      if (e.name === '.' || e.name === '..') continue;
      const path = `${dpath === '/' ? '' : dpath}/${e.name}`;
      if (!(e.inum > 0 && e.inum < TK.NINODES)) { corrupt.push(`${path} names inode ${e.inum}, which does not exist.`); continue; }
      const ip = dInode(d, e.inum);
      if (!ip.type) { corrupt.push(`${path} names inode ${e.inum}, which is free. The next file made gets that inode, and two names share one file.`); continue; }
      if (ip.nlink < 1) { corrupt.push(`${path} names inode ${e.inum}, but its link count on the disk is 0: the next time the file is closed, iput() frees the inode while the name still points to it.`); continue; }
      refs.set(e.inum, (refs.get(e.inum) || 0) + 1);
      if (!names.has(e.inum)) names.set(e.inum, path);
      if (ip.type === TK.T_DIR && !seen.has(e.inum)) { seen.add(e.inum); queue.push(e.inum); } else if (ip.type === TK.T_FILE) files++;
    }
  }
  for (let i = 1; i < TK.NINODES; i++) {
    const ip = dInode(d, i);
    if (!ip.type) continue;
    if (ip.type !== TK.T_DIR && ip.type !== TK.T_FILE) { corrupt.push(`Inode ${i} has type ${ip.type}, which is neither a file nor a directory.`); continue; }
    const nm = names.get(i) || `inode ${i}`;
    if (i !== 1 && !refs.has(i)) leak.push(`inode ${i} is in use, but no directory names it.`);
    for (const b of dAllBlocks(d, ip)) {
      if (!isDataBlock(b)) { corrupt.push(`${nm} points at block ${b}, which is not a data block.`); continue; }
      if (!bitOf(d, b)) corrupt.push(`${nm} uses block ${b}, but the bitmap says block ${b} is free: the next balloc() gives it to another file, and the two files overwrite each other.`);
      if (owner.has(b) && owner.get(b) !== i) corrupt.push(`Block ${b} belongs to two files: ${names.get(owner.get(b)) || `inode ${owner.get(b)}`} and ${nm}.`);
      owner.set(b, i);
    }
  }
  const lost = [];
  let freeBlocks = 0;
  for (let b = TK.DATASTART; b < TK.FSSIZE; b++) { if (!bitOf(d, b)) freeBlocks++; else if (!owner.has(b)) lost.push(b); }
  if (lost.length) leak.push(`${lost.length === 1 ? `block ${lost[0]} is` : `${lost.length} blocks (${lost.slice(0, 4).join(', ')}${lost.length > 4 ? ', ...' : ''}) are`} marked in use, but no file uses ${lost.length === 1 ? 'it' : 'them'}.`);
  return { corrupt, leak, files, dirs, freeBlocks, names, owner };
}

function kputString(m, at, s) { for (let i = 0; i <= s.length; i++) writeK(m, at + i, i < s.length ? s.charCodeAt(i) : 0); return at; }
function crashOutcome(d, name, text) {
  const f = tkFsck(d), file = tkDiskFile(d, name);
  if (f.corrupt.length) return { kind: 'corrupt', text: f.corrupt[0] };
  const leak = f.leak.length ? ` Lost space: ${f.leak.join(' ')} Harmless, but only a disk scan (fsck) gets it back.` : '';
  if (file && file.text === text) return { kind: leak ? 'leak' : 'saved', text: `${name} is saved, complete.${leak}` };
  if (file) return { kind: leak ? 'leak' : 'partial', text: `${name} exists but is ${file.size ? 'incomplete' : 'empty'}: the power failed before its text was written. Nothing is corrupt.${leak}` };
  if (leak) return { kind: 'leak', text: `No ${name}.${leak}` };
  return { kind: 'clean', text: 'The save never started. The disk is exactly as before.' };
}
/**
 * Pull the power at every moment of saving a new file. On a copy of the disk, a second machine with the same kernel
 * runs create() and writei() for `name`, recording each block the disk writes; then each prefix of those writes is
 * checked with fsck.
 */
export function tkCrashTest(m, name = 'essay.txt', text = 'My essay, final version\n') {
  if (tkDiskFile(m.disk, name)) return { error: `${name} is already on the disk; rm ${name} first` };
  const before = m.disk.slice();
  const b = tkBoot(m.bootFiles, { disk: before.slice() });
  if (b.error) return { panic: b.error.message };
  const c = b.m;
  c.fsLog = [];
  try {
    const ip = kcall(c, 'create', [kputString(c, c.scratch, name), TK.T_FILE]);
    if (!ip) return { error: 'create() returned 0' };
    kcall(c, 'writei', [ip, 0, kputString(c, c.scratch + 64, text), 0, text.length]);
    kcall(c, 'iput', [ip]);
  } catch (e) { return { panic: c.panic || e.message }; }
  const writes = c.fsLog;
  const fin = tkFsck(c.disk);
  for (const w of writes) {
    w.what = w.block === 1 ? 'super block' : w.block < TK.BMAPSTART ? `inode block ${w.block}` : w.block === TK.BMAPSTART ? 'bitmap'
      : fin.owner.has(w.block) ? `${dInode(c.disk, fin.owner.get(w.block)).type === TK.T_DIR ? 'directory' : 'data of'} ${fin.names.get(fin.owner.get(w.block)) || ''} (block ${w.block})`.replace('  ', ' ') : `block ${w.block}`;
  }
  const cases = [];
  for (let n = 0; n <= writes.length; n++) {
    const d = before.slice();
    writes.slice(0, n).forEach((w) => d.set(w.data, w.block * TK.BSIZE));
    cases.push({ n, writes: writes.slice(0, n), outcome: crashOutcome(d, name, text) });
  }
  const count = (k) => cases.filter((x) => x.outcome.kind === k).length;
  return { writes, cases, corrupt: count('corrupt'), leak: count('leak'), complete: cases[cases.length - 1].outcome.kind === 'saved' };
}

// ------------------------------------------------------------------ shell
const HELP = `On TeachOS's disk (C programs in user/):
  ls [DIR]          list files          cat FILE    show a file
  echo WORDS        print words         wc FILE     count lines, words, cells
  mkdir DIR         make a directory    rm FILE     delete a file
  PROGRAM > FILE    send the output to a file (< FILE reads one)
The machine:
  src [kernel|user] list the source files on the host (your computer)
  edit FILE         open a source file in the editor (a new name makes a new file)
  NAME [&]          compile and run NAME.c (& runs it in the background)
  ps                list processes      kill PID    kill a process
  vmstat            free pages, and each process's memory
  fsck              check the disk      mkfs        erase the disk and start fresh
  crashtest         pull the power at every moment of saving a file
  reboot            restart with the kernel source as it is now
  clear             clear the screen
`;
export function tkPs(m) {
  const rows = tkProcs(m).map((p) => `${String(p.pid).padEnd(5)}${String(p.ppid || '-').padEnd(6)}${p.state.padEnd(10)}${String(p.prio).padEnd(6)}${String(p.sz).padEnd(6)}${p.name}`);
  return `PID  PPID  STATE     PRIO  SZ    NAME\n${rows.join('\n')}\n`;
}
export function tkVmstat(m) {
  let free = '?';
  try { free = kcall(m, 'kfreecount', []); } catch (e) { /* reported as a panic */ }
  const rows = tkProcs(m).map((p) => { let pages = 0; for (let i = 0; i < TK.NPAGE; i++) { const pte = pfield(m, p.slot, 'pagetable', i); if ((pte & TK.PTE_V) && (pte >> 10) * TK.PGSIZE < TK.PHYSTOP) pages++; } return `  pid ${p.pid} ${p.name}: sz ${p.sz} cells, ${pages} pages mapped`; });
  return `free pages: ${free} of ${TK.NFRAME}   page faults so far: ${m.faults}\n${rows.join('\n')}\n`;
}
export function tkFsckText(d) {
  const f = tkFsck(d);
  const head = `fsck: ${f.files} file${f.files === 1 ? '' : 's'}, ${f.dirs} director${f.dirs === 1 ? 'y' : 'ies'}, ${TK.FSSIZE - TK.DATASTART - f.freeBlocks} of ${TK.FSSIZE - TK.DATASTART} data blocks in use`;
  if (!f.corrupt.length && !f.leak.length) return `${head}. No problems.\n`;
  return `${head}.\n${f.corrupt.map((t) => `  CORRUPT: ${t}\n`).join('')}${f.leak.map((t) => `  LOST SPACE: ${t}\n`).join('')}`;
}
/** Split a command line into words and the operators < > & (words may be "quoted"). */
function shellTokens(line) { return [...line.matchAll(/"([^"]*)"|([<>&])|([^\s<>&"]+)/g)].map((x) => (x[2] ? { op: x[2] } : { w: x[1] ?? x[3] })); }
/** Find the program for a command: NAME.c at the top of the source tree, or user/NAME.c. */
function programFile(files, name) {
  const f = name.endsWith('.c') ? name : `${name}.c`;
  if (f in files && !f.startsWith('kernel/')) return f;
  if (!f.includes('/') && `user/${f}` in files) return `user/${f}`;
  return null;
}
/** Run one shell line. Returns { out, fg?, edit?, reboot?, mkfs?, clear? }. */
export function tkShell(m, line) {
  const toks = shellTokens(line.trim());
  if (!toks.length) return { out: '' };
  const words = toks.filter((t) => t.w != null).map((t) => t.w);
  const cmd = toks[0].w, args = words.slice(1);
  if (cmd === 'mkfs') return { out: 'mkfs: a fresh, empty disk. Rebooting.\n', reboot: true, mkfs: true };
  if (m.panic) return cmd === 'reboot' ? { out: '', reboot: true } : { out: 'The kernel has panicked. Fix the kernel source and type reboot (or mkfs, for a fresh disk).\n' };
  const files = m.files;
  if (cmd == null) return { out: `sh: syntax error near ${toks[0].op}\n` };
  if (cmd === 'help') return { out: HELP };
  if (cmd === 'clear') return { out: '', clear: true };
  if (cmd === 'reboot') return { out: '', reboot: true };
  if (cmd === 'src') {
    const dir = (args[0] || '').replace(/\/$/, '');
    const names = Object.keys(files).filter((f) => (dir ? f.startsWith(`${dir}/`) : !f.includes('/'))).map((f) => (dir ? f.slice(dir.length + 1) : f)).sort();
    if (!dir) names.push('kernel/', 'user/');
    return { out: names.length > (dir ? 0 : 2) || !dir ? `${names.join('  ')}\n` : `src: ${dir}: no such directory\n` };
  }
  if (cmd === 'edit') { if (!args[0]) return { out: 'usage: edit FILE\n' }; return { out: '', edit: args[0] }; }
  if (cmd === 'ps') return { out: tkPs(m) };
  if (cmd === 'vmstat') return { out: tkVmstat(m) };
  if (cmd === 'fsck') return { out: tkFsckText(m.disk) };
  if (cmd === 'kill') {
    const pid = Number(args[0]);
    const p = tkProcs(m).find((x) => x.pid === pid);
    if (!p) return { out: `kill: ${args[0] ?? ''}: no such process\n` };
    if (p.slot === m.initSlot) return { out: 'kill: pid 1 is init; it must not die\n' };
    try { kcall(m, 'kill', [pid]); } catch (e) { return { out: '' }; }
    return { out: p.state === 'ZOMBIE' ? `kill: ${pid} is already dead (a zombie); its parent must wait() for it\n` : '' };
  }
  if (cmd === 'crashtest') {
    const r = tkCrashTest(m);
    if (r.error) return { out: `crashtest: ${r.error}\n` };
    if (r.panic) return { out: `crashtest: the kernel panicked: ${r.panic}\n` };
    const lines = r.cases.map((c) => `  after ${c.n} write${c.n === 1 ? ' ' : 's'}${c.n ? ` (last: ${c.writes[c.n - 1].what})` : ''}: ${c.outcome.kind === 'leak' ? 'LOST SPACE' : c.outcome.kind.toUpperCase()}${c.outcome.kind === 'corrupt' || c.outcome.kind === 'leak' ? ` - ${c.outcome.text}` : ''}`);
    return { out: `crashtest: making essay.txt and writing its text takes ${r.writes.length} disk writes. The power fails after each:\n${lines.join('\n')}\n${r.complete ? '' : 'Warning: even with no power cut, essay.txt is not saved correctly.\n'}result: ${r.corrupt} corrupt, ${r.leak} lost space, ${r.cases.length - r.corrupt - r.leak} fine\n` };
  }
  // A program: words, then  < FILE ,  > FILE  and a final  &
  let bg = false, name = cmd;
  const argv = [], redir = {};
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    if (t.op === '&') { if (i !== toks.length - 1) return { out: 'sh: & must come last\n' }; bg = true; continue; }
    if (t.op === '<' || t.op === '>') {
      const f = toks[i + 1];
      if (!f || f.w == null) return { out: `sh: missing file name after ${t.op}\n` };
      redir[t.op === '<' ? 'in' : 'out'] = f.w; i++; continue;
    }
    argv.push(t.w);
  }
  if (name.endsWith('&')) { bg = true; name = name.slice(0, -1); argv[0] = name; }
  const file = programFile(files, name);
  if (!file) return { out: `sh: ${name}: command not found\n` };
  const r = tkSpawn(m, file, argv, redir);
  if (r.error) return { out: `${r.error.where ? 'cc' : 'sh'}: ${r.error.message}\n` };
  if (bg) return { out: `[${r.pid}]\n` };
  m.fg = r.pid;
  return { out: '', fg: r.pid };
}

// ------------------------------------------------------------------ Try this: exercises with automatic checks
/** Run one shell line on a booted machine until its program finishes (up to maxInsns). */
export function tkRunLine(m, line, maxInsns = 8e6) {
  m.out += `$ ${line}\n`;
  const r = tkShell(m, line);
  m.out += r.out;
  const start = m.insns;
  while (tkBusy(m) && m.insns - start < maxInsns) tkStep(m, 20000);
  if (tkBusy(m)) { m.out += `(still running after ${maxInsns} instructions)\n`; m.timedOut = true; }
  return r;
}
/** Boot `files` (with opts.disk), run shell lines one after another, return the console and machine. */
export function tkRunScript(files, lines, maxInsns = 8e6, opts = {}) {
  const b = tkBoot(files, opts);
  if (b.error) return { bootError: b.error, out: b.log.map((l) => l.text).join('\n') };
  const m = b.m;
  for (const line of lines) tkRunLine(m, line, maxInsns);
  for (let i = 0; i < 50 && tkHasWork(m); i++) tkStep(m, 20000); // let init reap the last zombies
  return { m, out: m.out };
}
/** Boot, start `prog` in the background, then follow `script`: { run: instructions } or { ev: event }. */
export function tkRunUI(files, prog, script) {
  const b = tkBoot(files);
  if (b.error) return { bootError: b.error, out: b.log.map((l) => l.text).join('\n') };
  const m = b.m;
  m.out += `$ ${prog} &\n`;
  m.out += tkShell(m, `${prog} &`).out;
  for (const st of script) {
    if (st.ev) tkInput(m, st.ev);
    const n = st.run ?? 300000;
    for (let i = 0; i < n && !m.panic; i += 20000) tkStep(m, 20000);
  }
  return { m, out: m.out };
}
export const tkPixel = (m, x, y) => m.fb[y * TK.FBW + x];
const userOut = (out) => out.split('\n').filter((l) => !l.startsWith('$ ')).join('\n');
const bootFail = (r) => (r.bootError ? { pass: false, detail: `The kernel does not boot: ${r.bootError.message}` } : null);

export const TK_TRIES = [
  { id: 'hello', topic: 'System calls', title: 'Hello from user space', file: 'hello.c',
    goal: 'Make hello.c print  Hello from user space!',
    steps: ['Open hello.c (or type  edit hello.c ).', 'Before exit(0), add  printf("Hello from user space!\\n");', 'Type  hello  to compile and run it.'],
    why: 'printf runs inside your program. To reach the screen it ends in the write() system call: an ecall instruction traps into the kernel, usertrap() calls syscall(), which looks up sys_write in the syscalls[] table, which uses copyin() to read your text out of your memory.',
    check(files) {
      const r = tkRunScript(files, ['hello']);
      const f = bootFail(r); if (f) return f;
      const ok = /hello from user space/i.test(userOut(r.out));
      return { pass: ok, detail: ok ? 'hello printed the line.' : `hello printed: ${userOut(r.out).trim() || '(nothing)'}`, out: r.out };
    } },
  { id: 'getppid', topic: 'System calls', title: 'Add a system call', file: 'kernel/syscall.h',
    goal: 'Add getppid(), which returns the parent\'s process ID, so  ppid  works.',
    steps: ['Type  ppid : the compiler says there is no SYS_getppid.', 'kernel/syscall.h: add  #define SYS_getppid 24', 'kernel/syscall.c: add  extern uint64 sys_getppid(void);  and the table entry  [SYS_getppid] sys_getppid,', 'kernel/sysproc.c: write sys_getppid(), returning  myproc()->parent->pid', 'reboot , then  ppid '],
    why: 'This is how xv6 (and Linux) add a system call: a number that user space and the kernel agree on, an entry in the table that usertrap()\'s syscall() reads, and the function that does the work. Each step has its own error if it is missing.',
    check(files) {
      const r = tkRunScript(files, ['ppid']);
      const f = bootFail(r); if (f) return f;
      const mm = /my parent is process (-?\d+)/.exec(r.out);
      const init = r.m.initSlot != null ? pfield(r.m, r.m.initSlot, 'pid') : 1;
      const ok = !!(mm && Number(mm[1]) === init);
      return { pass: ok, out: r.out, detail: ok ? `ppid printed ${mm[1]}: its parent is init, which started it.` : /no SYS_getppid/.test(r.out) ? 'kernel/syscall.h has no SYS_getppid yet.' : /unknown sys call/.test(r.out) ? 'The kernel answered "unknown sys call": the number is defined, but the syscalls[] table has no entry for it, or you did not reboot.' : mm ? `ppid printed ${mm[1]}, but its parent is process ${init}.` : `ppid printed: ${userOut(r.out).trim()}` };
    } },
  { id: 'fork', topic: 'Processes', title: 'fork() and wait()', file: 'forkdemo.c',
    goal: 'The child prints  child: hello , the parent waits for it, then prints  parent: child finished',
    steps: ['Open forkdemo.c.', 'If fork() returned 0 you are the child: print, then exit(0).', 'Otherwise you are the parent: call wait(0), then print.', 'Type  forkdemo  to run it.'],
    why: 'fork() in kernel/proc.c copies the page table and every page (uvmcopy), copies the saved registers, and sets the child\'s a0 to 0: that is why the same line returns twice with different values. wait() sleeps until exit() wakes it, then frees the zombie.',
    check(files) {
      const r = tkRunScript(files, ['forkdemo']);
      const f = bootFail(r); if (f) return f;
      const out = userOut(r.out), c = out.indexOf('child: hello'), pp = out.indexOf('parent: child finished');
      const forked = r.m.events.some((e) => e.type === 'fork');
      const left = tkProcs(r.m).filter((p) => p.slot !== r.m.initSlot).length;
      const ok = forked && c >= 0 && pp > c && left === 0;
      return { pass: ok, out: r.out, detail: ok ? 'The child ran and finished before the parent printed.' : !forked ? 'forkdemo never called fork().' : c < 0 ? 'The child never printed "child: hello".' : pp < 0 ? 'The parent never printed "parent: child finished".' : pp < c ? 'The parent printed first: it must wait(0) before printing.' : 'Something was still running at the end.' };
    } },
  { id: 'zombie', topic: 'Processes', title: 'Make a zombie', file: 'zombie.c',
    goal: 'Make a child that stays a ZOMBIE while its parent is alive, then disappears when the parent exits.',
    steps: ['Open zombie.c. Fork; in the child, exit(0) straight away.', 'In the parent, sleep(1000), then exit(0) without calling wait().', 'Type  zombie &  then  ps  to see the ZOMBIE.'],
    why: 'exit() in proc.c sets ZOMBIE and keeps the slot, so the parent can still read the exit status with wait(). If the parent dies first, reparent() gives the zombie to init, whose initmain() loop waits for it. A program that never calls wait() slowly fills the process table.',
    check(files) {
      const r = tkRunScript(files, ['zombie']);
      const f = bootFail(r); if (f) return f;
      let best = 0;
      for (const z of r.m.zombieSeen.values()) if (!z.parentInit) best = Math.max(best, Math.round((z.to - z.from) / TK.TIMER));
      const ok = best >= 100;
      return { pass: ok, out: r.out, detail: ok ? `A child was a zombie for about ${best} ticks, until its parent exited and init reaped it.` : best ? `The longest zombie lasted about ${best} ticks. Let the parent sleep(1000) without calling wait().` : 'No child exited while its parent was still alive.' };
    } },
  { id: 'prio', topic: 'Scheduling and memory', title: 'A priority scheduler', file: 'kernel/proc.c',
    goal: 'Change scheduler() to run the RUNNABLE process with the lowest priority number, so in  schedtest  child 2 finishes first.',
    steps: ['Type  schedtest : xv6\'s round robin finishes child 0 first.', 'In kernel/proc.c, inside scheduler()\'s for(;;) loop, scan proc[] for the RUNNABLE process with the smallest priority, then run just that one (state = RUNNING, c->proc = p, swtch(p), c->proc = 0).', 'reboot , then  schedtest '],
    why: 'xv6\'s scheduler is round robin: it walks the table and runs every RUNNABLE process in turn, each until its next timer interrupt makes it yield(). A priority scheduler runs the most important ready process instead. Its danger is starvation, which real schedulers fix with aging.',
    check(files) {
      const r = tkRunScript(files, ['schedtest']);
      const f = bootFail(r); if (f) return f;
      if (r.m.panic) return { pass: false, detail: `Kernel panic: ${r.m.panic}`, out: r.out };
      const order = [...userOut(r.out).matchAll(/child (\d) done/g)].map((x) => Number(x[1]));
      const ok = order.length === 3 && order[0] === 2;
      return { pass: ok, out: r.out, detail: order.length < 3 ? `Only ${order.length} of 3 children finished.` : `Finishing order: child ${order.join(', child ')}.${ok ? '' : ' Child 2 has the most important priority (1), so it should finish first.'}` };
    } },
  { id: 'lazy', topic: 'Scheduling and memory', title: 'Lazy page allocation', file: 'kernel/sysproc.c',
    goal: 'Make sbrk() lazy: grow the size only, and allocate a page when it is first touched, so  lazy  can ask for 40 pages.',
    steps: ['Type  lazy : sbrk fails, because there are not 40 free pages.', 'kernel/sysproc.c, sys_sbrk(): instead of growproc(n), just add n to myproc()->sz.', 'kernel/trap.c, usertrap(): for a page fault (SCAUSE_LOAD_PF or SCAUSE_STORE_PF) below p->sz, kalloc() a page, memset it to 0, and mappages() it at pgrounddown(r_stval()).', 'kernel/vm.c, uvmunmap(): a page that was never touched is not mapped, so continue instead of panicking.', 'reboot , then  lazy  and  vmstat '],
    why: 'This is the xv6 lazy allocation lab. Programs often ask for more memory than they use; real kernels (Linux included) only give a page when it is first touched. The page fault, which looks like an error, becomes the moment the kernel does the work.',
    check(files) {
      const r = tkRunScript(files, ['lazy']);
      const f = bootFail(r); if (f) return f;
      if (r.m.panic) return { pass: false, detail: `Kernel panic: ${r.m.panic}`, out: r.out };
      const ok = /got 40 pages and touched 2 of them: xy/.test(r.out);
      return { pass: ok, out: r.out, detail: ok ? `lazy got its 40 pages; only the touched ones used RAM (${r.m.faults} page faults).` : /sbrk failed/.test(r.out) ? 'sbrk still allocates every page at once.' : /usertrap\(\): unexpected scause 0x[df]/.test(r.out) ? 'The touch caused a page fault that usertrap() did not handle.' : `lazy printed: ${userOut(r.out).trim()}` };
    } },
  { id: 'draw', topic: 'Screen and UI', title: 'Draw on the screen', file: 'hellogfx.c',
    goal: 'Draw a RED filled box with some text inside it.',
    steps: ['Type  hellogfx  and look at the screen above the terminal. Click the screen and press q to quit.', 'In hellogfx.c, after clear(BLUE), add  fill(30, 30, 68, 30, RED);  and  text(36, 42, "MY OS", WHITE);', 'Run  hellogfx  again.'],
    why: 'There is no "draw" system call. fbmap() in kernel/screen.c maps the screen\'s memory into your program\'s page table, so fill() just writes numbers into memory and the hardware shows them. Early PCs and game consoles worked exactly this way, and Linux programs can do it with /dev/fb0.',
    check(files) {
      const r = tkRunUI(files, 'hellogfx', [{ run: 3000000 }]);
      const f = bootFail(r); if (f) return f;
      if (r.m.panic) return { pass: false, detail: `Kernel panic: ${r.m.panic}`, out: r.out };
      let red = 0, x0 = 999, y0 = 999, x1 = -1, y1 = -1;
      for (let y = 0; y < TK.FBH; y++) for (let x = 0; x < TK.FBW; x++) if (tkPixel(r.m, x, y) === 4) { red++; x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
      let textIn = 0;
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (tkPixel(r.m, x, y) !== 4) textIn++;
      const ok = red >= 40 && textIn >= 5;
      return { pass: ok, out: r.out, detail: red < 40 ? `The screen has ${red} red pixels. Draw a filled box with fill(..., RED).` : !ok ? 'There is a red box, but no text inside it.' : `A red box (${x1 - x0 + 1} x ${y1 - y0 + 1}) with text in it.` };
    } },
  { id: 'button', topic: 'Screen and UI', title: 'A button that works', file: 'desktop.c',
    goal: 'When the button is clicked, draw it GREEN and show how many times it has been clicked.',
    steps: ['Type  desktop  and click CLICK: nothing happens yet.', 'In desktop.c, inside the if for the click: add one to clicks, call draw_button(GREEN), and draw itoa(clicks, buf) with text() somewhere in the window.', 'Run  desktop  again and click.'],
    why: 'A GUI is an event loop: wait for an event, work out what it hit, redraw what changed. The kernel delivers the mouse click as an interrupt (devintr, inputintr), puts it in a buffer, and wakes the program sleeping in getevent(). Every window system, from X11 to Windows, has this loop at its heart.',
    check(files) {
      const at = { type: TK_EV.DOWN, x: 64, y: 56 };
      const r = tkRunUI(files, 'desktop', [{ run: 2500000 }, { ev: at, run: 1500000 }, { ev: { ...at, type: TK_EV.UP }, run: 500000 }]);
      const f = bootFail(r); if (f) return f;
      if (r.m.panic) return { pass: false, detail: `Kernel panic: ${r.m.panic}`, out: r.out };
      const before = tkPixel(r.m, 45, 51);
      const ok = before === 2;
      return { pass: ok, out: r.out, detail: ok ? 'After a click, the button turned green.' : `After a click at the button, its color is still ${['black', 'blue', 'green', 'cyan', 'red', 'magenta', 'brown', 'light gray'][before] || before}.` };
    } },
  { id: 'poll', topic: 'Screen and UI', title: 'A system call for animation', file: 'kernel/input.c',
    goal: 'Write sys_pollevent() in kernel/input.c, so  bounce  can check for keys without stopping, and q quits it.',
    steps: ['Type  bounce : the ball moves, but q does nothing, because pollevent() is unfinished.', 'In kernel/input.c, write sys_pollevent(): like sys_getevent(), but if the buffer is empty return 0 instead of sleeping; otherwise copy the event out and return 1.', 'reboot , run  bounce , click the screen and press q.'],
    why: 'Blocking and non-blocking calls are a real design choice: read() normally sleeps until data arrives, and with O_NONBLOCK it returns at once. Games and animations need the second kind, or poll() and select(), so they keep drawing while no key is pressed.',
    check(files) {
      const r = tkRunUI(files, 'bounce', [{ run: 1500000 }, { ev: { type: TK_EV.KEY, key: 113 }, run: 1500000 }]);
      const f = bootFail(r); if (f) return f;
      if (r.m.panic) return { pass: false, detail: `Kernel panic: ${r.m.panic}`, out: r.out };
      const alive = tkProcs(r.m).some((p) => p.name === 'bounce');
      return { pass: !alive, out: r.out, detail: alive ? 'bounce is still running after q was pressed: pollevent() never returned the key.' : 'bounce saw the q and quit.' };
    } },
  { id: 'savefile', topic: 'Files', title: 'Make a file from a program', file: 'savefile.c',
    goal: 'Make savefile.c create the file hello.txt on the disk, holding the line  Hi from my program',
    steps: ['Type  ls : the disk holds README, and nothing of yours yet.', 'In savefile.c, before exit(0):  int fd = open("hello.txt", O_CREATE | O_WRONLY);  then  write(fd, text, strlen(text));  then  close(fd);', 'Type  savefile , then  ls  and  cat hello.txt . Type  reboot : the file is still there.'],
    why: 'open() walks the path one directory at a time (namei() in kernel/fs.c) and, with O_CREATE, makes an inode and a directory entry (create() in sysfile.c). It returns a file descriptor: an index into your process\'s ofile[] table, which points at a struct file that remembers how far you have read or written. write() goes through filewrite() and writei(), which finds or allocates each block with bmap() and writes it through the buffer cache (bio.c) to the disk.',
    check(files) {
      const r = tkRunScript(files, ['savefile']);
      const f = bootFail(r); if (f) return f;
      if (r.m.panic) return { pass: false, detail: `Kernel panic: ${r.m.panic}`, out: r.out };
      const file = tkDiskFile(r.m.disk, 'hello.txt');
      const ok = !!(file && /Hi from my program/.test(file.text));
      return { pass: ok, out: r.out, detail: ok ? `hello.txt is on the disk (inode ${file.ino}, ${file.size} cells).` : file ? `hello.txt exists, but holds: ${JSON.stringify(file.text.slice(0, 60))}` : 'After savefile ran, the disk has no hello.txt.' };
    } },
  { id: 'bigfile', topic: 'Files', title: 'Bigger files: save a painting', file: 'kernel/fs.c',
    goal: 'Add the indirect block to bmap() and itrunc() in kernel/fs.c, so that paint can save its whole picture (12288 cells).',
    steps: ['Type  paint , draw, click the screen and press s: only 1536 of 12288 cells are saved. A file has NDIRECT (12) blocks of 128 cells.', 'kernel/fs.c, bmap(): for bn < NINDIRECT, use the indirect block (the comment there says how).', 'itrunc(): free each block the indirect block lists, then the indirect block itself.', 'reboot , then  paint : s saves, c clears, l loads. Then  rm paint.img  and  fsck : no lost space.'],
    why: 'An inode has room for only a few block numbers. Unix\'s answer since the 1970s is the indirect block: a whole block full of more block numbers. Bigger files need a doubly indirect block (that is xv6\'s "bigfile" lab), and ext4 uses extents instead. If itrunc() forgets the indirect block, deleted files leave lost space that only fsck finds: a classic kernel bug.',
    check(files) {
      const r = tkRunUI(files, 'paint', [{ run: 2500000 }, { ev: { type: TK_EV.DOWN, x: 60, y: 40 }, run: 300000 }, { ev: { type: TK_EV.MOVE, x: 90, y: 60 }, run: 300000 }, { ev: { type: TK_EV.UP, x: 90, y: 60 }, run: 200000 }, { ev: { type: TK_EV.KEY, key: 115 }, run: 4000000 }]);
      const f = bootFail(r); if (f) return f;
      if (r.m.panic) return { pass: false, detail: `Kernel panic: ${r.m.panic}`, out: r.out };
      const img = tkDiskFile(r.m.disk, 'paint.img');
      if (!img) return { pass: false, out: r.out, detail: 'After pressing s in paint, the disk has no paint.img.' };
      if (img.size !== TK.FBSIZE) return { pass: false, out: r.out, detail: `paint.img holds ${img.size} of ${TK.FBSIZE} cells.` };
      let same = 0; for (let i = 0; i < TK.FBSIZE; i++) if (img.cells[i] === r.m.fb[i]) same++;
      if (same !== TK.FBSIZE) return { pass: false, out: r.out, detail: `paint.img is the right size, but ${TK.FBSIZE - same} of its cells differ from the screen: check which block bmap() returns.` };
      const m = r.m;
      tkInput(m, { type: TK_EV.KEY, key: 113 });
      for (let i = 0; i < 40 && !m.panic; i++) tkStep(m, 20000);
      tkRunLine(m, 'rm paint.img');
      if (m.panic) return { pass: false, detail: `Kernel panic: ${m.panic}`, out: m.out };
      const k = tkFsck(m.disk);
      const ok = !k.corrupt.length && !k.leak.length && !tkDiskFile(m.disk, 'paint.img');
      return { pass: ok, out: m.out, detail: ok ? 'paint saved all 12288 cells (96 blocks, through the indirect block), and rm freed every one.' : tkDiskFile(m.disk, 'paint.img') ? 'rm paint.img did not delete it.' : `paint saved the whole picture, but after  rm paint.img  fsck finds: ${[...k.corrupt, ...k.leak].join(' ')} Free the indirect block's blocks in itrunc().` };
    } },
  { id: 'create', topic: 'Files', title: 'Crash-safe create', file: 'kernel/sysfile.c',
    goal: 'Reorder create() in kernel/sysfile.c so that no power cut while saving a file can corrupt the disk.',
    steps: ['Type  crashtest : some moments leave a CORRUPT disk.', 'In kernel/sysfile.c, create(): move  ip->nlink = 1;  and  iupdate(ip);  above  dirlink(dp, name, ip->inum) , so the new inode is complete on the disk before any directory names it.', 'reboot , then  crashtest '],
    why: 'A disk writes one block at a time. Careful file systems (the old Unix FFS among them) follow one rule: write what is pointed to before what points to it. A crash then leaves at worst lost space, which fsck finds. xv6 does better with a log (log.c): a system call\'s writes go to a journal first, then one commit record, so a crash leaves all of them or none. ext4 and NTFS journal the same way.',
    check(files) {
      const b = tkBoot(files);
      if (b.error) return { pass: false, detail: `The kernel does not boot: ${b.error.message}` };
      const r = tkCrashTest(b.m);
      if (r.panic || r.error) return { pass: false, detail: r.panic ? `Kernel panic: ${r.panic}` : r.error };
      const ok = r.complete && r.corrupt === 0;
      return { pass: ok, detail: !r.complete ? 'Even without a power cut, the new file is not saved correctly. Keep every write; change only the order.' : r.corrupt ? `${r.corrupt} of ${r.cases.length} moments still leave a corrupt disk.` : `No moment corrupts the disk.${r.leak ? ` ${r.leak} of ${r.cases.length} leave lost space that only a disk scan (fsck) finds: that is what a log fixes.` : ''}` };
    } },
];
