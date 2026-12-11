// Starter engine for Chapter 2 (Memory): page replacement. Pure functions, no DOM.
// Tested in test/starter-engines.test.js against the textbook reference strings.

/**
 * Simulate page replacement.
 * @param refs   reference string, e.g. [7, 0, 1, 2, ...]
 * @param frames number of physical frames
 * @param policy 'fifo' | 'lru' | 'opt' | 'clock', or a function (frames, t, refs) → slot index to evict,
 *               used to replay a player's choices through the same engine
 * @returns {faults, steps:[{page, hit, frames:[...], evicted}]}
 */
export function simulatePaging(refs, frames, policy) {
  const mem = []; // pages currently in frames, by frame slot
  const loadedAt = new Map(), lastUsed = new Map(), refBit = new Map();
  let hand = 0, faults = 0;
  const steps = refs.map((page, t) => {
    let evicted = null;
    const hit = mem.includes(page);
    if (hit) { lastUsed.set(page, t); refBit.set(page, 1); }
    else {
      faults++;
      if (mem.length < frames) { mem.push(page); }
      else {
        let slot;
        if (typeof policy === 'function') {
          slot = policy(mem.slice(), t, refs);
          if (!Number.isInteger(slot) || slot < 0 || slot >= frames) throw new Error(`Chooser returned an invalid frame ${slot}`);
        } else if (policy === 'fifo') slot = mem.indexOf([...mem].sort((a, b) => loadedAt.get(a) - loadedAt.get(b))[0]);
        else if (policy === 'lru') slot = mem.indexOf([...mem].sort((a, b) => lastUsed.get(a) - lastUsed.get(b))[0]);
        else if (policy === 'opt') {
          // evict the page used farthest in the future (never again = infinitely far); ties: lowest frame slot
          const next = (p) => { const i = refs.indexOf(p, t + 1); return i === -1 ? Infinity : i; };
          slot = mem.reduce((best, p, i) => (next(p) > next(mem[best]) ? i : best), 0);
        } else if (policy === 'clock') {
          // second chance: skip pages with the reference bit set, clearing it as the hand passes
          while (refBit.get(mem[hand]) === 1) { refBit.set(mem[hand], 0); hand = (hand + 1) % frames; }
          slot = hand; hand = (hand + 1) % frames;
        } else throw new Error(`Unknown policy ${policy}`);
        evicted = mem[slot];
        mem[slot] = page;
      }
      loadedAt.set(page, t); lastUsed.set(page, t); refBit.set(page, 1);
    }
    return { page, hit, frames: mem.slice(), evicted };
  });
  return { faults, steps };
}
