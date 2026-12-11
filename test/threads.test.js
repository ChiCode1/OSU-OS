// Tests for Lock Step, the concurrency game (src/sim/threads.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LOCK_LEVELS, initState, step, runnable, blockedBy, ending, judge, explore, replay, predictOptions } from '../src/sim/threads.js';

const L = Object.fromEntries(LOCK_LEVELS.map((l) => [l.id, l]));

test('Lost update: 20 orderings of two load-add-store sequences, exactly 2 correct (one thread entirely first)', () => {
  const st = explore(L.l1);
  assert.equal(st.total, 20); // C(6,3)
  assert.equal(st.good, 2);
  assert.equal(st.bad, 18);
  // the two correct ones are exactly "all of thread 1 then all of thread 2" and the reverse
  const right = st.outcomes.find((o) => o.good).example;
  assert.ok(['0,0,0,1,1,1', '1,1,1,0,0,0'].includes(right.join(',')));
  const lost = st.outcomes.find((o) => !o.good);
  assert.equal(replay(L.l1, undefined, lost.example).vars.count, 1);
});

test('Check-then-act: some orderings overdraw, some hand out free money, and some are correct', () => {
  const st = explore(L.l2);
  const keys = st.outcomes.map((o) => o.key);
  assert.ok(keys.includes('overdrawn') && keys.includes('free-money') && keys.includes('right'), keys.join());
  assert.equal(st.good + st.bad, st.total);
  for (const o of st.outcomes) { // every example replays to its own outcome
    const s = replay(L.l2, undefined, o.example);
    assert.equal(judge(L.l2, s).key, o.key);
  }
});

test('Lock placement: only a lock around the whole read-modify-write is correct', () => {
  const r = Object.fromEntries(L.l3.choices.map((c) => [c.id, explore(L.l3, c.id)]));
  for (const id of ['none', 'store', 'loadadd']) assert.ok(r[id].bad > 0, `${id} should race`);
  for (const id of ['inc', 'all']) assert.deepEqual([r[id].bad, r[id].deadlock, r[id].errors], [0, 0, 0], id);
  // with the lock, every finished ordering has both updates
  assert.equal(r.inc.good, r.inc.total);
});

test('Mutual exclusion: with the lock, two threads are never inside the critical section together', () => {
  const lv = L.l3, inside = (s, t) => { const p = s.pcs[t]; return p >= 1 && p <= 3; }; // after lock(m), before unlock(m)
  const walk = (s) => {
    assert.ok(!(inside(s, 0) && inside(s, 1)), 'both inside');
    if (!ending(s)) for (const t of runnable(s)) walk(step(s, t));
  };
  walk(initState(lv.build('inc')));
});

test('Deadlock: opposite lock order can deadlock; the same order never does', () => {
  const ba = explore(L.l4, 'BA'), ab = explore(L.l4, 'AB');
  assert.ok(ba.deadlock > 0 && ba.good > 0);
  assert.equal(ab.deadlock, 0);
  assert.equal(ab.good, ab.total);
  // the classic stuck state: thread 1 holds A and wants B, thread 2 holds B and wants A
  const stuck = replay(L.l4, 'BA', ba.outcomes.find((o) => o.end === 'deadlock').example);
  assert.deepEqual(stuck.locks, { A: 0, B: 1 });
  assert.deepEqual([blockedBy(stuck, 0), blockedBy(stuck, 1)], [{ kind: 'lock', l: 'B', holder: 1 }, { kind: 'lock', l: 'A', holder: 0 }]);
});

test('Bounded buffer: only both semaphores in the right order is correct', () => {
  const r = Object.fromEntries(L.l5.choices.map((c) => [c.id, explore(L.l5, c.id)]));
  const types = (id) => r[id].outcomes.map((o) => o.type).filter(Boolean);
  assert.ok(types('none').includes('overflow') && types('none').includes('underflow'));
  assert.ok(types('fullonly').includes('overflow') && !types('fullonly').includes('underflow'));
  assert.ok(types('early').includes('underflow'));
  assert.deepEqual([r.both.bad, r.both.deadlock, r.both.errors], [0, 0, 0]);
  assert.equal(r.both.good, r.both.total);
});

test('Every goal can be reached, and prediction choices contain the answer', () => {
  for (const lv of LOCK_LEVELS) {
    for (const g of lv.goals) {
      if (g.kind === 'reach') {
        const st = explore(lv, g.when ?? lv.defaultChoice);
        assert.ok(st.outcomes.some((o) => g.match(o)), `${lv.id}: "${g.label}" unreachable`);
      } else if (g.kind === 'prove') {
        assert.ok((lv.choices || []).some((c) => g.test(explore(lv, c.id), c.id)), `${lv.id}: "${g.label}" impossible`);
      } else if (g.kind === 'predict') {
        const st = explore(lv), opts = predictOptions(st);
        assert.ok(opts.includes(st.good) && opts.length === 4 && new Set(opts).size === 4, `${lv.id}: ${opts}`);
      }
    }
  }
});

test('Prove goals are not a free pass: most code choices fail them', () => {
  for (const lv of LOCK_LEVELS.filter((l) => l.choices)) {
    for (const g of lv.goals.filter((x) => x.kind === 'prove')) {
      const pass = lv.choices.filter((c) => g.test(explore(lv, c.id), c.id)).length;
      assert.ok(pass <= Math.ceil(lv.choices.length / 2), `${lv.id}: ${pass}/${lv.choices.length} choices pass "${g.label}"`);
    }
  }
});

test('The machine: blocked threads cannot step, and stepping does not change the old state', () => {
  const s0 = initState(L.l4.build('BA'));
  const s1 = step(s0, 0); // thread 1 takes A
  assert.equal(s0.locks.A, null);
  assert.equal(s1.locks.A, 0);
  const s2 = step(s1, 1); // thread 2 takes B: now each waits for the other
  assert.deepEqual(runnable(s2), []);
  assert.equal(ending(s2).end, 'deadlock');
  assert.throws(() => step(s2, 0), /cannot step/);
});
