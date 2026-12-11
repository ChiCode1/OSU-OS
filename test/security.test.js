// Tests for Chapter 5 (Security): Unix permission checks, mode conversion, and the least-privilege model.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { modeToOctal, octalToMode, permits, evaluateGrant, APP_PERMISSIONS } from '../src/sim/security.js';

test('Mode conversion: rwxr-x--- is 750, rw-r----- is 640, and back again', () => {
  assert.equal(modeToOctal('rwxr-x---'), '750');
  assert.equal(modeToOctal('rw-r-----'), '640');
  assert.equal(modeToOctal('rwxrwxrwx'), '777');
  assert.equal(modeToOctal('---------'), '000');
  for (let n = 0; n < 512; n++) { const o = n.toString(8).padStart(3, '0'); assert.equal(modeToOctal(octalToMode(o)), o); }
  assert.throws(() => modeToOctal('rwx'));
});

const sam = { user: 'sam', groups: ['students', 'team'] };
const alex = { user: 'alex', groups: ['team'] };
const jo = { user: 'jo', groups: ['students'] };

test('Permissions: exactly one class applies — owner, else group, else other', () => {
  const report = { owner: 'sam', group: 'team', mode: 'rw-r-----' };
  assert.deepEqual(permits(sam, report, 'w'), { allowed: true, cls: 'owner', bits: 'rw-' });
  assert.deepEqual(permits(alex, report, 'r'), { allowed: true, cls: 'group', bits: 'r--' });
  assert.equal(permits(alex, report, 'w').allowed, false);
  assert.deepEqual(permits(jo, report, 'r'), { allowed: false, cls: 'other', bits: '---' });
});

test('Permissions: an owner is held to the owner bits even when the group bits are looser', () => {
  const f = { owner: 'sam', group: 'team', mode: 'r--rw----' };
  assert.equal(permits(sam, f, 'w').allowed, false); // sam is in team, but owner bits win
  assert.equal(permits(alex, f, 'w').allowed, true);
});

test('Permissions: group membership is checked before other', () => {
  const f = { owner: 'root', group: 'students', mode: 'rwx---r--' };
  assert.equal(permits(jo, f, 'r').allowed, false); // jo is in students: group bits are --- even though other has r
  assert.equal(permits(alex, f, 'r').allowed, true); // alex is not: other bits apply
});

test('Least privilege: features work only with what they need; anything else is exposed for nothing', () => {
  const minimal = evaluateGrant(['photos', 'camera', 'network']);
  assert.deepEqual(minimal.working, ['edit', 'shoot', 'cloud']);
  assert.deepEqual(minimal.extra, []);
  const everything = evaluateGrant(APP_PERMISSIONS.map((p) => p.id));
  assert.deepEqual(everything.extra.sort(), ['contacts', 'location', 'mic']);
  const tooLittle = evaluateGrant(['photos']);
  assert.deepEqual(tooLittle.working, ['edit']);
  assert.deepEqual(tooLittle.broken.map((b) => b.id), ['shoot', 'cloud']);
  // exactly one of the 64 possible grants makes every feature work with nothing extra
  const perfect = [];
  for (let m = 0; m < 64; m++) { const g = APP_PERMISSIONS.filter((_, i) => m & (1 << i)).map((p) => p.id); const r = evaluateGrant(g); if (r.working.length === 3 && !r.extra.length) perfect.push(g.join(',')); }
  assert.deepEqual(perfect, ['photos,camera,network']);
});
