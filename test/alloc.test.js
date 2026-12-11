// Tests for contiguous memory allocation (src/sim/alloc.js), used by Chapter 2's allocation scenes and activity.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ALLOC_POLICIES, ALLOC_TRACE, ALLOC_START, allocLayout, allocHoles, allocStats, allocChoose, allocPlace, allocFree, allocCompact, allocSimulate } from '../src/sim/alloc.js';

// Six holes (300, 600, 350, 200, 750, 125 KB, in address order), separated by memory that is in use.
function partitions() {
  const sizes = [300, 600, 350, 200, 750, 125], used = [];
  let at = 0;
  sizes.forEach((s, i) => { used.push({ name: `x${i}`, start: at, size: 10 }); at += 10 + s; });
  return allocLayout(at, used);
}
const holeSize = (mem, name) => { const i = mem.blocks.findIndex((b) => b.name === name); return mem.blocks[i + 1] && !mem.blocks[i + 1].name ? mem.blocks[i + 1].size : 0; };
function placeAll(policy, reqs) {
  let mem = partitions();
  return reqs.map((size, k) => {
    const h = allocChoose(mem, size, policy);
    if (h < 0) return null;
    const holeBefore = mem.blocks[h].size;
    mem = allocPlace(mem, h, `p${k}`, size);
    return holeBefore;
  });
}

test('Silberschatz, Operating System Concepts (Main Memory exercises): first, best and worst fit on holes of 300, 600, 350, 200, 750, 125 KB', () => {
  const reqs = [115, 500, 358, 200, 375];
  // the size of the hole each request goes into (a hole left over by an earlier request counts as a hole)
  assert.deepEqual(placeAll('first', reqs), [300, 600, 750, 350, 392]);
  assert.deepEqual(placeAll('best', reqs), [125, 600, 750, 200, 392]);
  assert.deepEqual(placeAll('worst', reqs), [750, 635, 600, 350, null]); // 375 KB must wait: no hole is that big
});

test('Placing a program splits the hole; freeing merges neighbouring holes (coalescing)', () => {
  let mem = allocLayout(100, [{ name: 'OS', start: 0, size: 10 }]);
  mem = allocPlace(mem, 1, 'a', 20); mem = allocPlace(mem, 2, 'b', 30); mem = allocPlace(mem, 3, 'c', 10);
  assert.deepEqual(mem.blocks.map((b) => [b.start, b.size, b.name]), [[0, 10, 'OS'], [10, 20, 'a'], [30, 30, 'b'], [60, 10, 'c'], [70, 30, null]]);
  mem = allocFree(mem, 'a'); mem = allocFree(mem, 'c');
  assert.equal(allocHoles(mem).length, 2);
  mem = allocFree(mem, 'b');
  assert.deepEqual(mem.blocks.map((b) => [b.start, b.size, b.name]), [[0, 10, 'OS'], [10, 90, null]]);
  for (let i = 1; i < mem.blocks.length; i++) assert.ok(mem.blocks[i - 1].name || mem.blocks[i].name, 'no two holes side by side');
});

test('Next fit continues from where it last placed, and wraps around', () => {
  let mem = allocLayout(100, [{ name: 'k', start: 0, size: 10 }, { name: 'm', start: 40, size: 10 }]); // holes 10..40 and 50..100
  mem = allocPlace(mem, allocChoose(mem, 10, 'next'), 'a', 10); // first hole at or after 0: 10..40
  assert.equal(mem.blocks.find((b) => b.name === 'a').start, 10);
  const i = allocChoose(mem, 10, 'next');
  assert.equal(mem.blocks[i].start, 20); // continues after a
  mem = allocPlace(mem, allocChoose(mem, 45, 'next'), 'big', 45); // only 50..100 fits
  assert.equal(allocChoose(mem, 15, 'next'), mem.blocks.findIndex((b) => !b.name && b.start === 20)); // wraps to the start
  assert.equal(allocChoose(mem, 200, 'first'), -1);
});

test('Compaction moves every program down into one hole, and counts what it copied', () => {
  let mem = allocLayout(100, [{ name: 'OS', start: 0, size: 10 }, { name: 'a', start: 20, size: 10 }, { name: 'b', start: 50, size: 20 }]);
  assert.deepEqual(allocStats(mem), { free: 60, largest: 30, holes: 3, used: 40, external: 0.5 });
  const { mem: c, moved } = allocCompact(mem, ['OS']);
  assert.equal(moved, 30);
  assert.deepEqual(c.blocks.map((b) => [b.start, b.size, b.name]), [[0, 10, 'OS'], [10, 10, 'a'], [20, 20, 'b'], [40, 60, null]]);
  assert.equal(allocStats(c).external, 0);
});

test('Paging never turns a program away while enough frames are free, and wastes less than one page per program', () => {
  const start = allocLayout(1024, [{ name: 'OS', start: 0, size: 128 }]);
  const ev = [{ op: 'start', name: 'a', size: 300 }, { op: 'start', name: 'b', size: 301 }, { op: 'exit', name: 'a' }, { op: 'start', name: 'c', size: 290 }, { op: 'start', name: 'd', size: 5 }];
  const r = allocSimulate(start, ev, 'paging', 4);
  assert.equal(r.failures.length, 0);
  assert.equal(r.internal, 0 + 3 + 2 + 3); // 300 = 75 pages exactly; 301 → 76 pages; 290 → 73 pages; 5 → 2 pages
  const big = allocSimulate(start, [{ op: 'start', name: 'x', size: 900 }], 'paging', 4);
  assert.equal(big.failures[0].free, 896); // too big even for paging: 896 KB is all there is
});

test('The Chapter 2 workload: only best fit places every program; the others fail with enough memory free in total', () => {
  const r = Object.fromEntries([...ALLOC_POLICIES, 'paging'].map((p) => [p, allocSimulate(ALLOC_START, ALLOC_TRACE, p)]));
  assert.equal(r.best.failures.length, 0);
  assert.equal(r.paging.failures.length, 0);
  for (const p of ['first', 'worst', 'next']) {
    assert.equal(r[p].failures.length, 1, p);
    const f = r[p].failures[0];
    assert.deepEqual([f.name, f.size, f.free], ['Backup', 190, 286], p);
    assert.ok(f.largest < f.size, `${p}: no single hole is big enough`);
    // compaction would have made room
    const before = r[p].steps[f.i - 1].mem;
    const { mem: c } = allocCompact(before, ['OS']);
    assert.ok(allocChoose(c, f.size, p) >= 0);
  }
  assert.equal(r.first.failures[0].largest, 170);
  // every step keeps memory consistent: blocks cover 0..total in order, no two holes touch
  for (const p of ALLOC_POLICIES) for (const s of r[p].steps) {
    let at = 0;
    for (const b of s.mem.blocks) { assert.equal(b.start, at); at += b.size; }
    assert.equal(at, s.mem.total);
    for (let i = 1; i < s.mem.blocks.length; i++) assert.ok(s.mem.blocks[i - 1].name || s.mem.blocks[i].name);
  }
});
