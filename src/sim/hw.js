// Engines for Chapter 4 (Hardware). Pure, no DOM. Tested in test/hardware.test.js.

// ---- user mode vs kernel mode. In a typical OS on x86-64 or ARM, these are the textbook categories:
// I/O control, timer management, interrupt management, and memory-management setup are privileged
// (Silberschatz, ch. 1); the system-call instruction is deliberately allowed, because it is the doorway in.
export const OPERATIONS = [
  { id: 'add', label: 'Add two numbers in registers', privileged: false, why: 'Ordinary arithmetic. User programs do this billions of times a second.' },
  { id: 'load', label: 'Read a value from the program\'s own memory', privileged: false, why: 'Allowed: the page table maps this memory for the program. (Memory it does not own simply is not mapped. See Chapter 2.)' },
  { id: 'syscall', label: 'Execute the system-call instruction', privileged: false, why: 'Allowed on purpose. It is the doorway into the kernel: it switches to kernel mode, but always jumps to the kernel\'s own handler, never to an address the program chooses.' },
  { id: 'cli', label: 'Turn off interrupts', privileged: true, why: 'If a program could turn off interrupts, the timer could never take the CPU back. Chapter 1\'s preemption would stop working.' },
  { id: 'timer', label: 'Reprogram the timer', privileged: true, why: 'The timer is how the kernel gets control back. A program that could change it could keep the CPU forever.' },
  { id: 'cr3', label: 'Switch the MMU to a different page table', privileged: true, why: 'Page tables are what keep processes apart (Chapter 2). Switching them would let a program see any memory.' },
  { id: 'io', label: 'Send commands directly to the disk controller', privileged: true, why: 'Devices are shared. Only the kernel (through its drivers) may touch them, so it can enforce permissions and ordering.' },
  { id: 'hlt', label: 'Halt the CPU', privileged: true, why: 'Stopping the processor would stop every program on the machine, not just this one.' },
];

// ---- what happens during read(): the canonical order
export const SYSCALL_STEPS = [
  'The program calls read(fd, buf, n): an ordinary function in the C library.',
  'The library puts the system call\'s number and arguments in registers and executes the system-call instruction.',
  'The CPU switches to kernel mode and jumps to the kernel\'s system-call handler.',
  'The kernel checks the arguments: is fd an open file, and is buf memory this process owns?',
  'The kernel asks the disk driver for the data. The process blocks, and other processes run.',
  'The disk finishes and raises an interrupt. The kernel copies the data into buf and marks the process ready.',
  'The kernel switches back to user mode and returns. read() returns the number of bytes it read.',
];

// ---- moving data: polling vs interrupt-driven I/O vs DMA (a simplified model; assumptions are shown on screen)
export const IO_DEFAULTS = { blocks: 8, blockEvery: 10, copyCost: 2, isrCost: 1, dmaSetup: 2, compute: 70 };

/**
 * One CPU, one device delivering `blocks` blocks (block k is ready at time (k+1)·blockEvery), and a compute
 * job needing `compute` units of CPU. Time advances in whole units; each unit the CPU does exactly one thing.
 *  - polling:    the CPU loops checking the device until every block is copied (copyCost each), then computes.
 *  - interrupts: the CPU computes; each ready block raises an interrupt costing isrCost + copyCost.
 *  - dma:        the CPU spends dmaSetup programming the DMA engine, computes, and takes one isrCost
 *                interrupt when the whole transfer is done (the DMA engine copies the blocks itself).
 * Interrupt work always runs before the compute job; interrupts are handled one at a time, in order.
 * @returns {timeline:[activity per unit], transferDoneAt, computeDoneAt, ioUnits, computeUnits}
 */
export function simulateIO(method, params = {}) {
  const p = { ...IO_DEFAULTS, ...params };
  const readyAt = (k) => (k + 1) * p.blockEvery;
  const lastReady = readyAt(p.blocks - 1);
  const timeline = [];
  let t = 0, computeLeft = p.compute, transferDoneAt = null, computeDoneAt = null;
  const work = []; // queued CPU work for I/O: {kind, units}
  const run = (kind) => { timeline.push(kind); t++; };
  if (method === 'polling') {
    for (let k = 0; k < p.blocks; k++) {
      while (t < readyAt(k)) run('poll');
      for (let c = 0; c < p.copyCost; c++) run('copy');
    }
    transferDoneAt = t;
  } else if (method === 'interrupts' || method === 'dma') {
    let nextBlock = 0;
    if (method === 'dma') work.push({ kind: 'setup', units: p.dmaSetup, last: false });
    let guard = 0;
    while ((computeLeft > 0 || transferDoneAt === null) && ++guard < 100000) {
      // device events at this instant
      if (method === 'interrupts') while (nextBlock < p.blocks && readyAt(nextBlock) <= t) { work.push({ kind: 'isr', units: p.isrCost, last: false }, { kind: 'copy', units: p.copyCost, last: nextBlock === p.blocks - 1 }); nextBlock++; }
      if (method === 'dma' && nextBlock === 0 && lastReady <= t) { work.push({ kind: 'isr', units: p.isrCost, last: true }); nextBlock = p.blocks; }
      if (work.length) {
        const w = work[0];
        run(w.kind); w.units--;
        if (w.units === 0) { work.shift(); if (w.last) transferDoneAt = t; }
      } else if (computeLeft > 0) {
        run('compute'); computeLeft--;
        if (computeLeft === 0) computeDoneAt = t;
      } else run('idle');
    }
    if (method === 'dma' && transferDoneAt === null) throw new Error('DMA transfer never completed');
  } else throw new Error(`Unknown method ${method}`);
  if (method === 'polling') { while (computeLeft > 0) { run('compute'); computeLeft--; } computeDoneAt = t; }
  const count = (k) => timeline.filter((x) => x === k).length;
  return { timeline, transferDoneAt, computeDoneAt, ioUnits: timeline.length - count('compute') - count('idle'), computeUnits: count('compute'), params: p };
}

// ---- the memory hierarchy, approximately. Orders of magnitude from "Latency numbers every programmer
// should know" (Jeff Dean, Peter Norvig; updated by Colin Scott). Real values vary widely by hardware.
export const LATENCIES = [
  { id: 'l1', label: 'Read from the CPU\'s L1 cache', ns: 1 },
  { id: 'ram', label: 'Read from main memory (RAM)', ns: 100 },
  { id: 'ssd', label: 'Read a block from an SSD', ns: 100_000 },
  { id: 'hdd', label: 'Hard drive seek', ns: 10_000_000 },
  { id: 'net', label: 'Internet round trip, US to Europe and back', ns: 150_000_000 },
];

/** Scale a latency so that `baseNs` takes 1 second, and describe it in human units. */
export function humanTime(ns, baseNs = 1) {
  const s = ns / baseNs;
  const units = [['year', 365 * 24 * 3600], ['month', 30 * 24 * 3600], ['day', 24 * 3600], ['hour', 3600], ['minute', 60], ['second', 1]];
  for (const [name, size] of units) {
    if (s >= size) { const v = s / size; const r = v >= 10 ? Math.round(v) : Math.round(v * 10) / 10; return `${r} ${name}${r === 1 ? '' : 's'}`; }
  }
  return `${s} seconds`;
}
