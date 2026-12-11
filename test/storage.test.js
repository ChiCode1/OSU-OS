// Tests for Chapter 3 (Storage): disk scheduling (static and timed), path lookup, crash consistency.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scheduleDisk, scheduleDiskTimed } from '../src/sim/disk.js';
import { lookupReads, afterCrash, evaluateOrder, journalCrash } from '../src/sim/fs.js';

const Q = [98, 183, 37, 122, 14, 124, 65, 67]; // Silberschatz, ch. 11, head at 53

test('Disk: best possible order for the textbook queue is 208 (LOOK toward 0)', () => {
  assert.equal(scheduleDisk(Q, 53, 'look', { direction: 'down' }).movement, 208);
  // brute force every order of the 8 requests: nothing beats 208
  const perms = (a) => (a.length <= 1 ? [a] : a.flatMap((x, i) => perms([...a.slice(0, i), ...a.slice(i + 1)]).map((r) => [x, ...r])));
  let best = Infinity;
  for (const o of perms(Q)) { let pos = 53, m = 0; for (const c of o) { m += Math.abs(c - pos); pos = c; } best = Math.min(best, m); }
  assert.equal(best, 208);
});

test('Timed disk: with every request arriving at 0, it matches the static textbook numbers', () => {
  const all0 = Q.map((cyl) => ({ cyl, at: 0 }));
  for (const [p, o] of [['fcfs', {}], ['sstf', {}], ['scan', { direction: 'down' }], ['look', { direction: 'down' }], ['look', { direction: 'up' }], ['scan', { direction: 'up' }]]) {
    const a = scheduleDiskTimed(all0, 53, p, o), b = scheduleDisk(Q, 53, p, o);
    assert.equal(a.movement, b.movement, `${p} ${o.direction || ''}`);
    assert.deepEqual(a.served.map((s) => s.cyl), b.order, `${p} order`);
  }
});

test('Timed disk: waits are measured from arrival, and the head idles until work arrives', () => {
  const r = scheduleDiskTimed([{ cyl: 60, at: 0 }, { cyl: 50, at: 30 }], 40, 'fcfs');
  assert.deepEqual(r.served.map((s) => [s.cyl, s.servedAt, s.wait]), [[60, 20, 20], [50, 40, 10]]);
  assert.equal(r.movement, 30);
});

test('Timed disk: every request is served exactly once, under every policy', () => {
  for (let seed = 1; seed <= 200; seed++) {
    let x = seed; const r = () => ((x = (x * 1103515245 + 12345) % 2147483648) / 2147483648);
    const reqs = Array.from({ length: 10 }, () => ({ cyl: Math.floor(r() * 200), at: Math.floor(r() * 150) }));
    for (const p of ['fcfs', 'sstf', 'scan', 'look']) {
      const res = scheduleDiskTimed(reqs, 100, p, { direction: seed % 2 ? 'up' : 'down' });
      assert.equal(res.served.length, reqs.length);
      res.served.forEach((s) => assert.ok(s.servedAt >= s.at));
    }
  }
});

test('Lookup: /home/sam/notes.txt needs 7 disk reads cold, fewer with a warm cache', () => {
  const cold = lookupReads('/home/sam/notes.txt');
  assert.equal(cold.diskReads, 7);
  assert.deepEqual(cold.reads.map((r) => `${r.kind}:${r.of}`), ['inode:/', 'dir:/', 'inode:/home', 'dir:/home', 'inode:/home/sam', 'dir:/home/sam', 'inode:/home/sam/notes.txt']);
  const warm = lookupReads('/home/sam/notes.txt', new Set(['inode:/', 'dir:/', 'inode:/home', 'dir:/home', 'inode:/home/sam', 'dir:/home/sam']));
  assert.equal(warm.diskReads, 1);
  assert.equal(lookupReads('/notes.txt').diskReads, 3);
});

test('Crash: exactly two of the six write orders never leave a dangerous state', () => {
  const orders = [['data', 'bitmap', 'inode'], ['data', 'inode', 'bitmap'], ['bitmap', 'data', 'inode'], ['bitmap', 'inode', 'data'], ['inode', 'data', 'bitmap'], ['inode', 'bitmap', 'data']];
  const safe = orders.filter((o) => evaluateOrder(o).worst !== 'danger').map((o) => o.join('>'));
  assert.deepEqual(safe, ['data>bitmap>inode', 'bitmap>data>inode']);
  // the inode must come last, and every crash point of a safe order is ok or harmless
  for (const s of safe) assert.ok(s.endsWith('inode'));
});

test('Crash: specific states are classified correctly', () => {
  assert.equal(afterCrash(['inode', 'data', 'bitmap'], 1).severity, 'danger'); // inode only: garbage + double allocation
  assert.equal(afterCrash(['inode', 'data', 'bitmap'], 1).problems.length, 2);
  assert.equal(afterCrash(['bitmap', 'data', 'inode'], 1).severity, 'harmless'); // leaked block
  assert.equal(afterCrash(['data', 'bitmap', 'inode'], 1).severity, 'harmless'); // unreferenced data
  assert.equal(afterCrash(['data', 'bitmap', 'inode'], 0).severity, 'ok');
  assert.equal(afterCrash(['data', 'bitmap', 'inode'], 3).severity, 'ok');
});

test('Journal: a crash at any step leaves a consistent file system after recovery', () => {
  for (let d = 0; d <= 6; d++) assert.equal(journalCrash(d).after.severity, 'ok', `crash after step ${d}`);
  assert.equal(journalCrash(1).committed, false); // written but uncommitted → discarded, append lost
  assert.equal(journalCrash(1).after.summary.startsWith('Nothing was written'), true);
  assert.equal(journalCrash(2).after.summary.startsWith('All three writes finished'), true); // committed → replayed
});
