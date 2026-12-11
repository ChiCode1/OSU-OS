// Tests for Chapter 2 (Memory): address translation and the page-replacement numbers the activities use.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { translate, hex } from '../src/sim/memory.js';
import { simulatePaging } from '../src/sim/paging.js';

test('Translate: 4 KB pages keep the last 3 hex digits as the offset', () => {
  const table = { 3: { frame: 7, valid: true } };
  const r = translate(0x3A7F, 4096, table);
  assert.deepEqual([r.page, r.offset, r.offsetBits, r.frame, r.paddr], [3, 0xA7F, 12, 7, 0x7A7F]);
  assert.equal(hex(r.paddr), '0x7A7F');
});

test('Translate: invalid or missing page table entries are page faults', () => {
  const table = { 0: { frame: 2, valid: true }, 1: { frame: 5, valid: false } };
  assert.equal(translate(0x1004, 4096, table).valid, false);
  assert.equal(translate(0x1004, 4096, table).paddr, null);
  assert.equal(translate(0x9000, 4096, table).valid, false); // page 9 has no entry
  assert.equal(translate(0x0FFF, 4096, table).paddr, 0x2FFF); // last byte of page 0 → last byte of frame 2
});

test('Translate: other page sizes split the address at the right bit', () => {
  const table = { 5: { frame: 1, valid: true } };
  assert.equal(translate(5 * 1024 + 17, 1024, table).paddr, 1 * 1024 + 17);
  assert.equal(translate(5 * 1024 + 17, 1024, table).offsetBits, 10);
  assert.throws(() => translate(10, 3000, table));
});

test('Translate: physical = frame × page size + offset, for every address in a small space', () => {
  const table = Array.from({ length: 8 }, (_, p) => ({ frame: (p * 3 + 1) % 8, valid: p % 3 !== 2 }));
  for (let v = 0; v < 8 * 256; v++) {
    const r = translate(v, 256, table);
    assert.equal(r.page, v >> 8);
    assert.equal(r.offset, v & 0xff);
    if (table[r.page].valid) assert.equal(r.paddr, (table[r.page].frame << 8) | (v & 0xff));
    else assert.equal(r.paddr, null);
  }
});

const SGG = [7, 0, 1, 2, 0, 3, 0, 4, 2, 3, 0, 3, 2, 1, 2, 0, 1, 7, 0, 1];
const BELADY = [1, 2, 3, 4, 1, 2, 5, 1, 2, 3, 4, 5];

test('Activities: the numbers Chapter 2 shows', () => {
  // "Remember the past": FIFO 15, LRU 12, Clock 14, optimal 9 on the textbook string with 3 frames
  assert.equal(simulatePaging(SGG, 3, 'fifo').faults, 15);
  assert.equal(simulatePaging(SGG, 3, 'lru').faults, 12);
  assert.equal(simulatePaging(SGG, 3, 'clock').faults, 14);
  assert.equal(simulatePaging(SGG, 3, 'opt').faults, 9);
  // "More RAM, more faults?": FIFO gets worse with a 4th frame; LRU gets better
  assert.equal(simulatePaging(BELADY, 3, 'fifo').faults, 9);
  assert.equal(simulatePaging(BELADY, 4, 'fifo').faults, 10);
  assert.equal(simulatePaging(BELADY, 3, 'lru').faults, 10);
  assert.equal(simulatePaging(BELADY, 4, 'lru').faults, 8);
});

test('A player\'s choices replayed through the engine match the engine\'s own policies', () => {
  // A chooser that mimics optimal must score exactly what 'opt' scores.
  const optChooser = (mem, t, refs) => {
    const next = (p) => { const i = refs.indexOf(p, t + 1); return i === -1 ? Infinity : i; };
    return mem.reduce((best, p, i) => (next(p) > next(mem[best]) ? i : best), 0);
  };
  assert.equal(simulatePaging(SGG, 3, optChooser).faults, 9);
  assert.throws(() => simulatePaging(SGG, 3, () => 7));
});

test('LRU and optimal never get worse with more frames (stack algorithms)', () => {
  // FIFO can (the BELADY string above proves it); these two cannot.
  for (let seed = 1; seed <= 300; seed++) {
    let x = seed; const r = () => ((x = (x * 1103515245 + 12345) % 2147483648) / 2147483648);
    const refs = Array.from({ length: 24 }, () => 1 + Math.floor(r() * 6));
    for (let f = 1; f < 6; f++) {
      assert.ok(simulatePaging(refs, f + 1, 'lru').faults <= simulatePaging(refs, f, 'lru').faults);
      assert.ok(simulatePaging(refs, f + 1, 'opt').faults <= simulatePaging(refs, f, 'opt').faults);
    }
  }
});
