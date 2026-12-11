// Page Fault Frenzy: the memory game. Pure rules, no DOM. Tested in test/memgame.test.js.
//
// The player is the page-replacement part of the OS. A program references pages one after another. A page in
// RAM is a hit. A page not in RAM is a page fault: the OS reads it from disk, and if RAM is full it must first
// evict a page. Evicting a page that was written to since it was loaded ("dirty") also costs a write back to
// disk. Score = disk trips = faults + write-backs (lower is better).
//
// The stepper below makes exactly the same choices as src/sim/paging.js for FIFO, LRU, OPT and Clock, and a
// player's recorded choices replay through simulatePaging() to the same faults (both tested), so the game,
// Chapter 2 and the textbook numbers all agree.
import { rng } from './arcade.js';

/**
 * Build a reference string from a recipe. Deterministic for a given seed.
 * Each phase has a "hot" working set the program keeps touching (locality); now and then it sweeps through
 * pages it never uses again (a scan). Some hot pages are "writers" whose accesses are often writes.
 * Returns [{page, write}].
 */
export function makeRefs(w, seed) {
  const r = rng(seed);
  const int = (lo, hi) => lo + Math.floor(r() * (hi - lo + 1));
  let next = 0; // next unused page number
  const out = [];
  let hot = [];
  for (const ph of w.phases) {
    const keep = Math.min(hot.length, ph.keep || 0);
    hot = [...hot.slice(0, keep), ...Array.from({ length: ph.hot - keep }, () => next++)];
    const writers = new Set(hot.filter(() => r() < (ph.writers || 0)));
    let i = 0;
    while (i < ph.len) {
      if (ph.scan && r() < ph.scan) { // a one-time sweep through fresh pages
        const n = int(...ph.scanLen);
        for (let k = 0; k < n && i < ph.len; k++, i++) out.push({ page: next++, write: false });
        continue;
      }
      const page = hot[Math.floor(r() ** (ph.skew || 1) * hot.length)]; // skew > 1: a few pages are much hotter
      out.push({ page, write: writers.has(page) && r() < (ph.writeRate || 0) });
      i++;
    }
  }
  return out;
}

/**
 * A step-by-step pager. Holds everything a scheduler-like rule might look at: when each page was loaded,
 * last used, how often used since loading, whether it is dirty, and the Clock reference bits and hand.
 */
export function createPager(refs, frames) {
  const mem = [], loadedAt = new Map(), lastUsed = new Map(), uses = new Map(), refBit = new Map(), dirty = new Set();
  const log = [];
  let t = 0, hand = 0, faults = 0, writebacks = 0;
  const pg = {
    refs, frames, mem, loadedAt, lastUsed, uses, refBit, dirty, log,
    get t() { return t; }, get hand() { return hand; }, get faults() { return faults; }, get writebacks() { return writebacks; },
    done: () => t >= refs.length,
    current: () => refs[t] || null,
    /** True when the current reference faults with RAM full, so a page must be chosen for eviction. */
    needsChoice() { const c = refs[t]; return !!c && !mem.includes(c.page) && mem.length >= frames; },
    /** Process the current reference. `slot` is required exactly when needsChoice(). */
    step(slot) {
      const { page, write } = refs[t];
      const entry = { t, page, write, hit: false, evicted: null, slot: null, wroteBack: false };
      if (mem.includes(page)) {
        entry.hit = true; entry.slot = mem.indexOf(page);
        lastUsed.set(page, t); uses.set(page, uses.get(page) + 1); refBit.set(page, 1);
      } else {
        faults++;
        if (mem.length < frames) { entry.slot = mem.length; mem.push(page); }
        else {
          if (!Number.isInteger(slot) || slot < 0 || slot >= frames) throw new Error(`Choose a frame to evict (0-${frames - 1}).`);
          const out = mem[slot];
          entry.evicted = out; entry.slot = slot;
          if (dirty.has(out)) { writebacks++; entry.wroteBack = true; dirty.delete(out); }
          mem[slot] = page;
        }
        loadedAt.set(page, t); lastUsed.set(page, t); uses.set(page, 1); refBit.set(page, 1);
      }
      if (write) dirty.add(page);
      log.push(entry);
      t++;
      return entry;
    },
    /** Clock: advance the hand past pages with the reference bit set (clearing it), return the victim slot. */
    clockVictim() {
      while (refBit.get(mem[hand]) === 1) { refBit.set(mem[hand], 0); hand = (hand + 1) % frames; }
      const slot = hand; hand = (hand + 1) % frames;
      return slot;
    },
  };
  return pg;
}

/** Built-in replacement algorithms, as choosers: (pager) → slot. Same tie rules as src/sim/paging.js. */
const minSlot = (pg, f) => pg.mem.reduce((best, p, i) => (f(p) < f(pg.mem[best]) ? i : best), 0);
export const MEM_ALGOS = {
  fifo: { name: 'FIFO', full: 'First-In, First-Out', choose: (pg) => minSlot(pg, (p) => pg.loadedAt.get(p)) },
  lru: { name: 'LRU', full: 'Least Recently Used', choose: (pg) => minSlot(pg, (p) => pg.lastUsed.get(p)) },
  clock: { name: 'Clock', full: 'Second chance (Clock)', choose: (pg) => pg.clockVictim() },
  opt: { name: 'OPT', full: 'Optimal: evicts the page used farthest in the future', future: true,
    choose: (pg) => {
      const next = (p) => { for (let i = pg.t + 1; i < pg.refs.length; i++) if (pg.refs[i].page === p) return i; return Infinity; };
      return pg.mem.reduce((best, p, i) => (next(p) > next(pg.mem[best]) ? i : best), 0);
    } },
};
export const REAL_ALGOS = ['fifo', 'lru', 'clock']; // the ones a real OS can run (OPT needs the future)

/** Run a chooser over the whole string. */
export function runPager(refs, frames, choose) {
  const pg = createPager(refs, frames);
  while (!pg.done()) pg.step(pg.needsChoice() ? choose(pg) : undefined);
  return pg;
}
export const memScore = (pg) => ({ faults: pg.faults, writebacks: pg.writebacks, trips: pg.faults + pg.writebacks, hits: pg.log.filter((e) => e.hit).length }); // counts so far, mid-shift too

// ---------------------------------------------------------------- shifts
export const MEM_SHIFTS = [
  { id: 'm1', title: 'First Faults', mode: 'hand', frames: 3, seed: 14,
    work: { phases: [{ len: 22, hot: 6, skew: 1.6 }] },
    rule: 'RAM holds 3 pages. When the program needs a page that is not in RAM, that is a page fault: pick a page to send back to disk to make room. The Coming up lane shows what the program will need next.',
    lesson: 'Every fault is a trip to the disk, which is tens of thousands of times slower than RAM. The best page to evict is the one needed farthest in the future (OPT). Only you can see the future here; a real OS cannot.' },
  { id: 'm2', title: 'Hot Loops', mode: 'hand', frames: 4, seed: 9,
    work: { phases: [{ len: 34, hot: 7, skew: 2.2 }] },
    rule: 'Programs spend most of their time in loops, touching the same few pages again and again. Keep the hot pages in RAM.',
    lesson: 'This is locality of reference: recently used pages are likely to be used again soon. LRU (evict the page used longest ago) bets on it, and usually wins against FIFO, which evicts the oldest arrival even if it is in constant use.' },
  { id: 'm3', title: 'Dirty Pages', mode: 'hand', frames: 4, seed: 3,
    work: { phases: [{ len: 34, hot: 7, skew: 1.8, writers: 0.5, writeRate: 0.7 }] },
    rule: 'New: writes. A page written to since it was loaded is dirty (marked D). Evicting it costs an extra disk trip to save it first. Clean pages can simply be dropped.',
    lesson: 'Evicting a clean page costs one disk trip (reading the new page); evicting a dirty page costs two. When two pages are about equally useful, drop the clean one.' },
  { id: 'm4', title: 'The Big Scan', mode: 'rule', frames: 4, seed: 1,
    work: { phases: [{ len: 40, hot: 3, skew: 1.3, scan: 0.12, scanLen: [3, 5] }] },
    rule: 'From now on you write the replacement rule, and it cannot see the future, just like a real OS. This program keeps using a few pages but sometimes sweeps through pages it never touches again.',
    lesson: 'A one-time sweep pushes the hot pages out of an LRU cache, because every scanned page looks "recently used". Counting how often a page is used protects the hot ones.' },
  { id: 'm5', title: 'Write-Back', mode: 'rule', frames: 4, seed: 4,
    work: { phases: [{ len: 40, hot: 7, skew: 1.6, writers: 0.4, writeRate: 0.8 }] },
    rule: 'Writes again, and your rule decides. Disk trips count both reads and write-backs.',
    lesson: 'Real kernels prefer to evict clean pages, and they write dirty pages back in the background before memory gets tight, so an eviction rarely has to wait for a write.' },
  { id: 'm6', title: 'Phase Shift', mode: 'rule', frames: 4, seed: 3,
    work: { phases: [{ len: 20, hot: 5, skew: 2, writers: 0.3, writeRate: 0.6 }, { len: 22, hot: 5, keep: 1, skew: 2, scan: 0.08, scanLen: [3, 4], writers: 0.3, writeRate: 0.6 }] },
    rule: 'Halfway through, the program moves on to new work and its hot pages change. A good rule adapts.',
    lesson: 'The set of pages a program is actively using (its working set) changes over time. Rules that only count past uses keep yesterday\'s favourites around; recency adapts quickly.' },
];

export function memSetup(shift) { return { refs: makeRefs(shift.work, shift.seed), frames: shift.frames }; }

/** Every comparison algorithm on this shift, scored. */
export function memRivals(shift) {
  const { refs, frames } = memSetup(shift);
  return Object.entries(MEM_ALGOS).map(([id, a]) => { const pg = runPager(refs, frames, a.choose); return { id, pg, ...memScore(pg) }; });
}

/**
 * Stars (lower trips is better).
 * By hand (you can see what is coming): 1 = match FIFO, 2 = match LRU, 3 = match OPT.
 * Writing a rule (no future): 1 = match FIFO, 2 = match the best real algorithm, 3 = beat them all.
 */
export function memStars(run, rv, mode = 'hand') {
  const of = (id) => rv.find((r) => r.id === id).trips;
  if (mode === 'rule') {
    const best = Math.min(...REAL_ALGOS.map(of));
    return run.trips < best ? 3 : run.trips <= best ? 2 : run.trips <= of('fifo') ? 1 : 0;
  }
  return run.trips <= of('opt') ? 3 : run.trips <= of('lru') ? 2 : run.trips <= of('fifo') ? 1 : 0;
}

// ---------------------------------------------------------------- replacement rules
export const MEM_KEYS = {
  lru: { label: 'was used longest ago', help: 'Recency. This alone is LRU.' },
  fifo: { label: 'was loaded longest ago', help: 'Age in RAM. This alone is FIFO.' },
  lfu: { label: 'has been used the fewest times', help: 'Frequency, counted since the page was loaded. This alone is LFU.' },
  clean: { label: 'is clean (not written since loading)', help: 'Dropping a clean page needs no write-back.' },
};
const KEY_VAL = {
  lru: (pg, p) => pg.lastUsed.get(p),
  fifo: (pg, p) => pg.loadedAt.get(p),
  lfu: (pg, p) => pg.uses.get(p),
  clean: (pg, p) => (pg.dirty.has(p) ? 1 : 0),
};
/** A rule {keys:[...]} as a chooser: evict the page that sorts first by the keys; ties go to the lowest frame. */
export function compileMemRule(rule) {
  const keys = rule.keys.filter(Boolean);
  if (!keys.length) throw new Error('A rule needs at least one thing to sort by.');
  return (pg) => {
    let best = 0;
    for (let i = 1; i < pg.mem.length; i++) {
      for (const k of keys) {
        const a = KEY_VAL[k](pg, pg.mem[i]), b = KEY_VAL[k](pg, pg.mem[best]);
        if (a !== b) { if (a < b) best = i; break; }
      }
    }
    return best;
  };
}
export function describeMemRule(rule) {
  const keys = rule.keys.filter(Boolean);
  return `On a page fault with RAM full, evict the page that ${keys.map((k, i) => (i ? `then ${MEM_KEYS[k].label}` : MEM_KEYS[k].label)).join(', ')}.`;
}
/** Exact textbook names (tested against the built-ins). Keys after a unique key change nothing. */
export function memTextbookName(rule) {
  const keys = rule.keys.filter(Boolean);
  if (keys[0] === 'fifo') return { id: 'fifo', name: 'FIFO (First-In, First-Out)' };
  if (keys[0] === 'lru') return { id: 'lru', name: 'LRU (Least Recently Used)' };
  if (keys[0] === 'lfu') return { id: null, name: 'LFU (Least Frequently Used)' };
  if (keys[0] === 'clean' && keys[1] === 'lru') return { id: null, name: 'close to the "not recently used" schemes real kernels use: clean first, then by recency' };
  return null;
}

// ---------------------------------------------------------------- explaining the costly evictions
/**
 * The player's (or rule's) evictions that cost the most: a page sent away and needed again soon, or a dirty
 * page written back, at moments where the comparison algorithm chose a different page. Up to `max` lines, worst first.
 */
export function explainEvictions(pg, best, max = 3, who = 'you') {
  const refs = pg.refs;
  const nextUse = (page, from) => { for (let i = from; i < refs.length; i++) if (refs[i].page === page) return i; return Infinity; };
  const bestLog = best ? best.pg.log : [];
  const items = pg.log.filter((e) => e.evicted !== null).map((e) => {
    const back = nextUse(e.evicted, e.t + 1);
    const bestE = bestLog[e.t];
    let text = `At step ${e.t + 1}, page ${e.page} faulted and ${who} evicted page ${e.evicted}${e.wroteBack ? ' (dirty, so it was written back first: an extra disk trip)' : ''}.`;
    text += back === Infinity ? ' It was never needed again: a good choice.' : ` It was needed again at step ${back + 1}, ${back - e.t} step${back - e.t > 1 ? 's' : ''} later, so it had to be read back in.`;
    if (bestE && bestE.hit) text += ` ${MEM_ALGOS[best.id].name} still had page ${e.page} in RAM at that moment, so it had no fault there.`;
    if (bestE && bestE.evicted !== null && bestE.evicted !== e.evicted) {
      const bb = nextUse(bestE.evicted, e.t + 1);
      text += ` ${MEM_ALGOS[best.id].name} evicted page ${bestE.evicted} at that moment${bb === Infinity ? ', which was never used again' : `, next used at step ${bb + 1}`}.`;
    }
    const cost = (back === Infinity ? 0 : 100 / (back - e.t)) + (e.wroteBack ? 30 : 0);
    // only blame a choice when the comparison algorithm did something different at that moment
    const differs = !bestE || bestE.evicted !== e.evicted;
    return { t: e.t, cost: differs ? cost : 0, text };
  }).filter((x) => x.cost > 0).sort((a, b) => b.cost - a.cost || a.t - b.t);
  return items.slice(0, max);
}

/** Effective access time (textbook model): memory access 200 ns, page-fault service 8 ms. */
export function eatNs(faultRate) { return (1 - faultRate) * 200 + faultRate * 8000000; }

// ---------------------------------------------------------------- words and real systems
export const MEM_TERMS = [
  ['RAM slot', 'A frame: a page-sized piece of physical memory.'],
  ['Page fault', 'The program touched a page that is not in RAM. The CPU traps to the OS, which reads the page from disk.'],
  ['Evict', 'Page replacement: choosing a victim frame to reuse.'],
  ['Dirty (D)', 'The page\'s dirty bit, set by hardware when the page is written. A dirty victim must be written back to disk.'],
  ['Coming up', 'The future. A real OS cannot see it, which is why OPT is only a yardstick.'],
  ['Disk trips', 'Disk I/O caused by paging: one read per fault, plus one write per dirty eviction.'],
];
export const MEM_REAL = {
  m1: 'Real page faults are expensive: a memory access takes around 100 nanoseconds, while reading a page from an SSD takes tens of microseconds and from a hard disk milliseconds. A tiny fault rate can multiply the average access time.',
  m2: 'Exact LRU would need a timestamp on every memory access, which is too slow. Hardware sets a reference bit when a page is used, and kernels use those bits to approximate LRU, as the Clock (second-chance) algorithm does.',
  m3: 'The MMU sets a dirty bit in the page-table entry whenever a page is written. Kernels keep a supply of clean pages ready by writing dirty ones back in the background (on Linux, the flusher threads).',
  m4: 'Linux keeps two LRU lists, active and inactive. A page has to be used more than once to reach the active list, so a single large file read cannot push the hot pages out.',
  m5: 'Choosing clean victims and writing dirty pages back early are both standard. The classic "not recently used" scheme ranks pages by reference bit and dirty bit together.',
  m6: 'When the pages a program actively uses (its working set) no longer fit in RAM, it faults constantly and spends more time waiting on the disk than running: that is thrashing. Kernels watch fault rates and, in the worst case, swap whole processes out.',
};
