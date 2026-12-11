// Tests for the starter engines that back the "Check against" numbers on the unbuilt chapter pages.
// If you change a number on a chapter page, add or update the test that proves it here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { simulatePaging } from '../src/sim/paging.js';
import { scheduleDisk } from '../src/sim/disk.js';

const SGG = [7, 0, 1, 2, 0, 3, 0, 4, 2, 3, 0, 3, 2, 1, 2, 0, 1, 7, 0, 1];

test('Paging: textbook reference string with 3 frames → FIFO 15, LRU 12, OPT 9', () => {
  assert.equal(simulatePaging(SGG, 3, 'fifo').faults, 15);
  assert.equal(simulatePaging(SGG, 3, 'lru').faults, 12);
  assert.equal(simulatePaging(SGG, 3, 'opt').faults, 9);
});

test('Paging: Bélády\'s anomaly — FIFO gets worse with more frames, LRU does not', () => {
  const s = [1, 2, 3, 4, 1, 2, 5, 1, 2, 3, 4, 5];
  assert.equal(simulatePaging(s, 3, 'fifo').faults, 9);
  assert.equal(simulatePaging(s, 4, 'fifo').faults, 10);
  assert.ok(simulatePaging(s, 4, 'lru').faults <= simulatePaging(s, 3, 'lru').faults);
});

test('Paging: optimal is never beaten, and every policy agrees on hits once all pages fit', () => {
  for (let seed = 1; seed <= 200; seed++) {
    let x = seed; const r = () => ((x = (x * 1103515245 + 12345) % 2147483648) / 2147483648);
    const refs = Array.from({ length: 30 }, () => Math.floor(r() * 7));
    for (const f of [1, 2, 3, 4]) {
      const opt = simulatePaging(refs, f, 'opt').faults;
      for (const p of ['fifo', 'lru', 'clock']) assert.ok(simulatePaging(refs, f, p).faults >= opt, `seed ${seed} ${p} ${f}`);
    }
    const distinct = new Set(refs).size;
    for (const p of ['fifo', 'lru', 'opt', 'clock']) assert.equal(simulatePaging(refs, distinct, p).faults, distinct);
  }
});

test('Disk: textbook queue from cylinder 53 → FCFS 640, SSTF 236, SCAN (toward 0) 236', () => {
  const q = [98, 183, 37, 122, 14, 124, 65, 67];
  assert.equal(scheduleDisk(q, 53, 'fcfs').movement, 640);
  const sstf = scheduleDisk(q, 53, 'sstf');
  assert.deepEqual(sstf.order, [65, 67, 37, 14, 98, 122, 124, 183]);
  assert.equal(sstf.movement, 236);
  assert.equal(scheduleDisk(q, 53, 'scan', { direction: 'down', maxCylinder: 199 }).movement, 236);
  assert.equal(scheduleDisk(q, 53, 'look', { direction: 'down' }).movement, (53 - 14) + (183 - 14));
});

test('Memory handle: 32-bit addresses with 4 KB pages → 12-bit offset, 20-bit page number', () => {
  const offsetBits = Math.log2(4096);
  assert.equal(offsetBits, 12);
  assert.equal(32 - offsetBits, 20);
});

test('Storage handle: inode reach with 12 direct pointers, 4 KB blocks, 4-byte pointers', () => {
  const block = 4096, ptr = 4;
  assert.equal(12 * block, 48 * 1024); // 48 KB direct
  assert.equal((block / ptr) * block, 4 * 1024 * 1024); // 4 MB through one single-indirect block
  assert.equal((block / ptr) ** 2 * block, 4 * 1024 ** 3); // 4 GB through the double-indirect block
  assert.equal((block / ptr) ** 3 * block, 4 * 1024 ** 4); // 4 TB through the triple-indirect block
});

test('Security handle: rwxr-x--- is octal 750', () => {
  const bits = (s) => [...s].reduce((n, c) => n * 2 + (c === '-' ? 0 : 1), 0);
  const mode = 'rwxr-x---';
  const octal = [0, 3, 6].map((i) => bits(mode.slice(i, i + 3))).join('');
  assert.equal(octal, '750');
});
