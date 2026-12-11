// Contiguous memory allocation (Chapter 2): each program gets one unbroken block of RAM, and the OS chooses
// which hole it goes in. First fit, best fit, worst fit and next fit; freeing with coalescing; compaction;
// and the same requests under paging, for comparison. Pure and deterministic; tested in test/alloc.test.js.
//
// Rules this simulator follows (textbooks leave these open):
// - Memory is a list of blocks covering 0..total in address order. A block is used (it has a name) or a hole.
// - A program is placed at the START (lowest address) of the hole chosen; the rest of the hole stays a hole.
// - Ties: best fit and worst fit take the lowest-address hole among equal sizes.
// - Next fit searches from the end of the block it placed last, and wraps around to address 0 once.
// - Freeing a block merges it with a hole on either side (coalescing), so two holes are never next to each other.
// - A request that fits nowhere is turned away (it does not wait); its later exit is ignored.
// - Under paging, a request fits whenever enough frames are free, wherever they are. It uses whole pages, so up
//   to one page minus one unit per program is internal fragmentation.

export const ALLOC_POLICIES = ['first', 'best', 'worst', 'next'];
export const ALLOC_NAMES = { first: 'First fit', best: 'Best fit', worst: 'Worst fit', next: 'Next fit', paging: 'Paging' };

/** Memory of `total` units, with `used` blocks ({ name, start, size }) already placed; the rest are holes. */
export function allocLayout(total, used = []) {
  const blocks = [];
  let at = 0;
  for (const u of [...used].sort((a, b) => a.start - b.start)) {
    if (u.start < at || u.size <= 0 || u.start + u.size > total) throw new Error(`bad block ${u.name}`);
    if (u.start > at) blocks.push({ start: at, size: u.start - at, name: null });
    blocks.push({ start: u.start, size: u.size, name: u.name });
    at = u.start + u.size;
  }
  if (at < total) blocks.push({ start: at, size: total - at, name: null });
  return { total, blocks, cursor: 0 };
}
export const allocHoles = (mem) => mem.blocks.filter((b) => !b.name);
export function allocStats(mem) {
  const holes = allocHoles(mem);
  const free = holes.reduce((s, h) => s + h.size, 0), largest = holes.reduce((s, h) => Math.max(s, h.size), 0);
  return { free, largest, holes: holes.length, used: mem.total - free, external: free ? 1 - largest / free : 0 };
}

/** The hole a policy picks for `size`, as an index into mem.blocks, or -1 if none is big enough. */
export function allocChoose(mem, size, policy) {
  const fits = mem.blocks.map((b, i) => ({ b, i })).filter(({ b }) => !b.name && b.size >= size);
  if (!fits.length) return -1;
  if (policy === 'first') return fits[0].i;
  if (policy === 'best') return fits.reduce((a, c) => (c.b.size < a.b.size ? c : a)).i;
  if (policy === 'worst') return fits.reduce((a, c) => (c.b.size > a.b.size ? c : a)).i;
  if (policy === 'next') { const after = fits.find(({ b }) => b.start >= mem.cursor); return (after || fits[0]).i; }
  throw new Error(`unknown policy ${policy}`);
}
/** Put `name` (size units) at the start of hole mem.blocks[i]. Returns a new memory. */
export function allocPlace(mem, i, name, size) {
  const h = mem.blocks[i];
  if (!h || h.name || h.size < size) throw new Error('not a big enough hole');
  const blocks = mem.blocks.slice(0, i).concat([{ start: h.start, size, name }], h.size > size ? [{ start: h.start + size, size: h.size - size, name: null }] : [], mem.blocks.slice(i + 1));
  return { total: mem.total, blocks, cursor: h.start + size };
}
/** Free the block called `name`, merging it with neighbouring holes. Returns a new memory. */
export function allocFree(mem, name) {
  const blocks = mem.blocks.map((b) => (b.name === name ? { ...b, name: null } : { ...b }));
  const out = [];
  for (const b of blocks) {
    const prev = out[out.length - 1];
    if (prev && !prev.name && !b.name) prev.size += b.size; else out.push(b);
  }
  return { total: mem.total, blocks: out, cursor: mem.cursor };
}
/** Slide every used block down to the lowest addresses, leaving one hole at the top. moved = units copied. */
export function allocCompact(mem, pinned = []) {
  const blocks = [];
  let at = 0, moved = 0;
  for (const b of mem.blocks.filter((x) => x.name)) {
    if (pinned.includes(b.name) && b.start !== at) throw new Error('a pinned block must already be in place');
    if (b.start !== at) moved += b.size;
    blocks.push({ start: at, size: b.size, name: b.name });
    at += b.size;
  }
  if (at < mem.total) blocks.push({ start: at, size: mem.total - at, name: null });
  return { mem: { total: mem.total, blocks, cursor: 0 }, moved };
}

/**
 * Run events ({ op: 'start', name, size } | { op: 'exit', name }) on memory `start` with a policy, or 'paging'.
 * Returns { steps: [{ ev, mem, placed, failed, stats }], failures: [{ i, name, size, free, largest }],
 * internal, pageSize }.
 */
export function allocSimulate(start, events, policy, pageSize = 4) {
  let mem = start;
  const steps = [], failures = [], live = new Set();
  let freeFrames = Math.floor(allocStats(start).free / pageSize), internal = 0;
  const pagesOf = new Map();
  events.forEach((ev, i) => {
    let placed = null, failed = false;
    if (ev.op === 'start') {
      if (policy === 'paging') {
        const pages = Math.ceil(ev.size / pageSize);
        if (pages <= freeFrames) { freeFrames -= pages; pagesOf.set(ev.name, pages); internal += pages * pageSize - ev.size; live.add(ev.name); placed = true; } else failed = true;
      } else {
        const h = allocChoose(mem, ev.size, policy);
        if (h >= 0) { placed = mem.blocks[h].start; mem = allocPlace(mem, h, ev.name, ev.size); live.add(ev.name); } else failed = true;
      }
      if (failed) { const s = allocStats(mem); failures.push({ i, name: ev.name, size: ev.size, free: policy === 'paging' ? freeFrames * pageSize : s.free, largest: s.largest }); }
    } else if (ev.op === 'exit' && live.has(ev.name)) {
      live.delete(ev.name);
      if (policy === 'paging') { freeFrames += pagesOf.get(ev.name); pagesOf.delete(ev.name); } else mem = allocFree(mem, ev.name);
    }
    steps.push({ ev, mem, placed, failed, stats: allocStats(mem) });
  });
  return { steps, failures, internal, pageSize, fragFailures: failures.filter((f) => f.free >= f.size).length };
}

// The Chapter 2 workload: a 1024 KB machine whose OS uses the first 128 KB, and programs starting and exiting.
// Found by a search so that only best fit places every program here, and the other policies each turn one program
// away while enough memory is free in total (external fragmentation). Other workloads favour other policies.
export const ALLOC_START = allocLayout(1024, [{ name: 'OS', start: 0, size: 128 }]);
export const ALLOC_TRACE = [
  ['Browser', 190], ['Music', 100], ['-Browser'], ['Editor', 200], ['Chat', 290], ['-Editor'], ['-Music'],
  ['Compiler', 240], ['Game', 80], ['Backup', 190], ['-Chat'], ['Photos', 160], ['Mail', 170],
].map(([n, size]) => (n.startsWith('-') ? { op: 'exit', name: n.slice(1) } : { op: 'start', name: n, size }));
