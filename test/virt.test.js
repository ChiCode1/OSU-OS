// Tests for Chapter 6 (Virtualization): two-level translation and VMs sharing a core.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { translate2, cloudRun, VM_SCENARIOS } from '../src/sim/virt.js';

const PAGE = 4096;
const GUEST = { 2: { frame: 5, valid: true }, 3: { frame: 1, valid: false } };
const HOST = { 5: { frame: 9, valid: true }, 6: { frame: 4, valid: false } };

test('Two-level translation: guest virtual → guest physical → host physical', () => {
  const r = translate2(0x2ABC, PAGE, GUEST, HOST);
  assert.equal(r.guest.paddr, 0x5ABC);
  assert.equal(r.hpa, 0x9ABC);
  assert.equal(r.fault, null);
});

test('Two-level translation: a fault can happen at either level', () => {
  assert.equal(translate2(0x3000, PAGE, GUEST, HOST).fault, 'guest');
  assert.equal(translate2(0x2000, PAGE, { 2: { frame: 6, valid: true } }, HOST).fault, 'host');
  assert.equal(translate2(0x2000, PAGE, { 2: { frame: 7, valid: true } }, HOST).fault, 'host'); // no host entry at all
});

test('Two-level translation keeps the offset all the way through', () => {
  for (let off = 0; off < PAGE; off += 97) {
    const r = translate2(2 * PAGE + off, PAGE, GUEST, HOST);
    assert.equal(r.hpa, 9 * PAGE + off);
  }
});

test('Sharing a core: VM 1 needs 10 units; with 2-unit slices it finishes at 10, 18, 26, 34 for 1–4 VMs', () => {
  assert.deepEqual([1, 2, 3, 4].map((k) => cloudRun(k).done), [10, 18, 26, 34]);
  assert.deepEqual([1, 2, 3, 4].map((k) => cloudRun(k).steal), [0, 8, 16, 24]);
  // the timeline covers exactly up to VM 1 finishing, and VM 1 ran exactly 10 units in it
  const r = cloudRun(3);
  assert.equal(r.gantt[0].length, 26);
  assert.equal(r.gantt[0].filter((c) => c && c.pid === 'VM 1' && c.kind === 'run').length, 10);
});

test('VM-or-container quiz is balanced, so answering one way every time cannot pass', () => {
  const vm = VM_SCENARIOS.filter((s) => s.a === 'vm').length;
  assert.equal(vm, 3);
  assert.equal(VM_SCENARIOS.length - vm, 3);
});
