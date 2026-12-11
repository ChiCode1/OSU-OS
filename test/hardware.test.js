// Tests for Chapter 4 (Hardware): the I/O model, the privilege table, and latency scaling.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { simulateIO, OPERATIONS, SYSCALL_STEPS, LATENCIES, humanTime } from '../src/sim/hw.js';

test('I/O model, default workload: polling, interrupts, DMA (hand-worked)', () => {
  // polling: the CPU waits for block 8 (ready at 80), copies it (2) → transfer done at 82; compute runs 82–152
  const poll = simulateIO('polling');
  assert.deepEqual([poll.transferDoneAt, poll.computeDoneAt, poll.ioUnits], [82, 152, 82]);
  // interrupts: 8 blocks × (1 + 2) = 24 units of I/O work; the last block is ready at 80 → done at 83
  const intr = simulateIO('interrupts');
  assert.deepEqual([intr.transferDoneAt, intr.computeDoneAt, intr.ioUnits], [83, 94, 24]);
  // DMA: 2 units of setup, 1 interrupt at the end → compute done at 72, transfer done at 81
  const dma = simulateIO('dma');
  assert.deepEqual([dma.transferDoneAt, dma.computeDoneAt, dma.ioUnits], [81, 72, 3]);
});

test('I/O model: every unit is accounted for, and the compute job always gets all its CPU', () => {
  for (const m of ['polling', 'interrupts', 'dma']) {
    for (const blockEvery of [3, 5, 10, 20]) {
      const r = simulateIO(m, { blockEvery });
      assert.equal(r.computeUnits, r.params.compute, `${m} ${blockEvery}`);
      assert.equal(r.timeline.length, Math.max(r.computeDoneAt, r.transferDoneAt), `${m} ${blockEvery}`);
      assert.ok(r.transferDoneAt >= r.params.blocks * blockEvery, `${m}: transfer cannot finish before the last block exists`);
    }
  }
  // DMA's CPU cost does not grow with the number of blocks; interrupt-driven I/O's does
  assert.equal(simulateIO('dma', { blocks: 16 }).ioUnits, 3);
  assert.equal(simulateIO('interrupts', { blocks: 16 }).ioUnits, 48);
});

test('Privilege table: the classic privileged categories, and the system-call doorway is allowed', () => {
  const priv = OPERATIONS.filter((o) => o.privileged).map((o) => o.id);
  assert.deepEqual(priv, ['cli', 'timer', 'cr3', 'io', 'hlt']);
  assert.equal(OPERATIONS.find((o) => o.id === 'syscall').privileged, false);
  assert.equal(SYSCALL_STEPS.length, 7);
});

test('Latency scaling: if an L1 hit took 1 second…', () => {
  const by = Object.fromEntries(LATENCIES.map((l) => [l.id, humanTime(l.ns, 1)]));
  assert.equal(by.l1, '1 second');
  assert.equal(by.ram, '1.7 minutes'); // 100 s
  assert.equal(by.ssd, '1.2 days'); // 100,000 s
  assert.equal(by.hdd, '3.9 months'); // 10,000,000 s ÷ (30 days)
  assert.equal(by.net, '4.8 years'); // 150,000,000 s ÷ (365 days)
  // the list is sorted fastest to slowest
  for (let i = 1; i < LATENCIES.length; i++) assert.ok(LATENCIES[i].ns > LATENCIES[i - 1].ns);
});
