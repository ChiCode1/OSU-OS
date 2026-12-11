import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ccChoose, ccFinalValues, ccSerialValues, ccMakeValuesQuestion, ccReach, ccPhilosophers, ccForkHolders, ccRagCycle, ccRagStuck, ccMakeRag, CC_PHIL_STRATEGIES } from '../src/sim/conc.js';
import { explore, LOCK_LEVELS } from '../src/sim/threads.js';

test('orderings of two threads are n choose k, and match the explorer for the lost update (20, 2 right)', () => {
  assert.equal(ccChoose(6, 3), 20);
  assert.equal(ccChoose(9, 3), 84);
  const st = explore(LOCK_LEVELS[0]);
  assert.equal(st.total, ccChoose(6, 3));
  assert.equal(st.good, 2);
  const fv = ccFinalValues({ x0: 0, threads: [[{ kind: 'add', n: 1 }], [{ kind: 'add', n: 1 }]] });
  assert.deepEqual(fv.values, [1, 2]);
  assert.equal(fv.byValue[2], 2);
  assert.equal(fv.total, 20);
});

test('final values: x = x + 1 against x = x * 2 from 1 can end as 2, 3 or 4 (the classic textbook exercise)', () => {
  const spec = { x0: 1, threads: [[{ kind: 'add', n: 1 }], [{ kind: 'mul', n: 2 }]] };
  assert.deepEqual(ccFinalValues(spec).values, [2, 3, 4]);
  assert.deepEqual(ccSerialValues(spec), [3, 4]);
});

test('final values agree with brute force over every interleaving, on 200 generated questions', () => {
  // independent check: enumerate every merge of the two step lists by hand
  const brute = (spec) => {
    const steps = spec.threads.map((ups) => ups.flatMap((u) => ['load', u, 'store']));
    const out = new Set();
    const go = (i, j, x, regs) => {
      if (i === steps[0].length && j === steps[1].length) { out.add(x); return; }
      for (const t of [0, 1]) {
        const k = t ? j : i;
        if (k >= steps[t].length) continue;
        const s = steps[t][k], r = [...regs];
        let nx = x;
        if (s === 'load') r[t] = x; else if (s === 'store') nx = r[t]; else r[t] = s.kind === 'mul' ? r[t] * s.n : r[t] + s.n;
        go(t ? i : i + 1, t ? j + 1 : j, nx, r);
      }
    };
    go(0, 0, spec.x0, [0, 0]);
    return [...out].sort((a, b) => a - b);
  };
  for (let seed = 1; seed <= 200; seed++) {
    const q = ccMakeValuesQuestion(seed);
    assert.deepEqual(q.values, brute(q.spec), `seed ${seed}`);
    for (const v of q.serial) assert.ok(q.values.includes(v), `serial result ${v} is possible, seed ${seed}`);
    assert.ok(q.choices.length >= q.values.length + 2, `seed ${seed} has wrong choices`);
    assert.ok(q.choices.some((v) => !q.values.includes(v)));
    assert.equal(new Set(q.choices).size, q.choices.length);
  }
});

test('dining philosophers: everyone left-first can deadlock with every fork held; the three fixes cannot', () => {
  const left = ccReach(ccPhilosophers(5, 'left'));
  assert.equal(left.canDeadlock, true);
  const holders = ccForkHolders(left.deadlockState);
  assert.deepEqual(Object.values(holders).sort(), [0, 1, 2, 3, 4], 'each philosopher holds exactly their left fork');
  for (let i = 0; i < 5; i++) assert.equal(holders[`fork ${i}`], i);
  for (const id of ['last', 'seats', 'one']) {
    const r = ccReach(ccPhilosophers(5, id));
    assert.equal(r.canDeadlock, false, id);
    assert.equal(r.finished, true, id);
  }
  assert.deepEqual(CC_PHIL_STRATEGIES.map((s) => s.id), ['left', 'last', 'seats', 'one']);
});

test('dining philosophers: at most 2 of 5 can eat at once (5 forks, 2 each), and only 1 with one big lock', () => {
  for (const id of ['left', 'last', 'seats']) assert.equal(ccReach(ccPhilosophers(5, id)).mostMarked, 2, id);
  assert.equal(ccReach(ccPhilosophers(5, 'one')).mostMarked, 1);
  assert.equal(ccReach(ccPhilosophers(4, 'left')).canDeadlock, true);
  assert.equal(ccReach(ccPhilosophers(3, 'last')).canDeadlock, false);
});

test('resource-allocation graphs: a cycle means deadlock (one instance per resource), and the stuck set includes waiters on it', () => {
  // P1 holds R1 and wants R2; P2 holds R2 and wants R1: the textbook two-process cycle
  const g = { procs: ['P1', 'P2', 'P3'], res: ['R1', 'R2', 'R3'], holds: { R1: 'P1', R2: 'P2', R3: 'P3' }, wants: { P1: 'R2', P2: 'R1', P3: null } };
  assert.deepEqual(ccRagCycle(g).sort(), ['P1', 'P2']);
  const g2 = { ...g, wants: { P1: 'R2', P2: 'R1', P3: 'R1' } };
  assert.deepEqual(ccRagStuck(g2), ['P1', 'P2', 'P3']);
  const chain = { ...g, wants: { P1: 'R2', P2: 'R3', P3: null } }; // P1 → P2 → P3, and P3 can finish
  assert.equal(ccRagCycle(chain), null);
  assert.deepEqual(ccRagStuck(chain), []);
});

test('generated graphs: about half deadlock, every request is for a resource held by someone else, answers check out', () => {
  let dead = 0;
  for (let seed = 1; seed <= 300; seed++) {
    const g = ccMakeRag(seed);
    for (const p of g.procs) { const r = g.wants[p]; if (r) { assert.ok(g.holds[r]); assert.notEqual(g.holds[r], p); } }
    if (g.cycle) {
      dead++;
      // every process on the cycle waits for the next one
      g.cycle.forEach((p, i) => assert.equal(g.holds[g.wants[p]], g.cycle[(i + 1) % g.cycle.length]));
      for (const p of g.cycle) assert.ok(g.stuck.includes(p));
    } else assert.deepEqual(g.stuck, []);
  }
  assert.ok(dead > 100 && dead < 200, `${dead} of 300 deadlock`);
});
