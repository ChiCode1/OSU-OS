// Tests for CPU Rush, the scheduling game (src/sim/arcade.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSim, summarize, validateProcesses, POLICIES } from '../src/engine.js';
import { SHIFTS, shiftSetup, startShift, scoreRun, liveScore, rivals, starsFor, doomedNow, rng, LIVES, compileRule, runRule, textbookName, describeRule, explainLosses, RULE_KEYS, SLICES } from '../src/sim/arcade.js';

const toProcs = (programs) => programs.map(({ id, arrival, bursts, priority }) => ({ id, arrival, bursts, priority }));

test('Every shift has a valid, repeatable workload', () => {
  for (const s of SHIFTS) {
    const a = shiftSetup(s).programs, b = shiftSetup(s).programs;
    assert.deepEqual(a, b, `${s.id} is not deterministic`);
    assert.deepEqual(validateProcesses(toProcs(a)), [], `${s.id} has invalid processes`);
    assert.equal(new Set(a.map((p) => p.id)).size, a.length, `${s.id} reuses a name`);
    a.slice(1).forEach((p, i) => assert.ok(p.arrival >= a[i].arrival, `${s.id} arrivals out of order`));
    for (const p of a) assert.ok(p.kind === 'batch' ? p.deadline >= p.arrival + p.bursts[0] : p.patience >= 1, `${s.id} ${p.id} has an impossible target`);
  }
});

test('Scoring: a hand-checked example (short job first makes both users happy)', () => {
  const programs = [
    { id: 'A', kind: 'app', arrival: 0, bursts: [2], priority: 3, vip: false, patience: 1 },
    { id: 'B', kind: 'app', arrival: 0, bursts: [1], priority: 3, vip: false, patience: 1 },
  ];
  const run = (order) => {
    const sim = createSim(toProcs(programs), {}, { id: 'player', preemptive: false });
    while (!(sim.beginBoundary(), sim.isDone())) { if (sim.freeCores().length && sim.ready.length) sim.dispatch(0, order.find((id) => sim.byId(id).status === 'ready')); sim.tick(); }
    return scoreRun(programs, summarize(sim));
  };
  // A first: B starts at t=2, 2 units after it arrived, more than its patience of 1. One life lost.
  assert.deepEqual([run(['A', 'B']).score, run(['A', 'B']).lost], [100, 1]);
  // B first: B starts at 0, A at 1 (within patience). Two happy in a row: 100 + (100 + 20).
  assert.deepEqual([run(['B', 'A']).score, run(['B', 'A']).lost], [220, 0]);
});

// Drive a player sim by copying an algorithm's choices. Under the shift's rules the player must be able to
// do exactly what each listed algorithm does, so "match the best algorithm" is always achievable.
function imitate(shift, algId) {
  const { programs, config, policy } = shiftSetup(shift);
  const alg = createSim(toProcs(programs), config, POLICIES[algId]);
  const me = createSim(toProcs(programs), config, policy);
  while (!(alg.beginBoundary(), me.beginBoundary(), alg.isDone())) {
    alg.autoDecide();
    alg.cores.forEach((c, i) => {
      const mine = me.cores[i];
      if (mine.pid !== null && mine.pid !== c.pid) {
        assert.ok(shift.preempt, `${shift.id}: imitating ${algId} needs a preemption the shift does not allow`);
        me.preempt(i);
      }
    });
    alg.cores.forEach((c, i) => { if (c.pid !== null && me.cores[i].pid === null) me.dispatch(i, c.pid); });
    alg.tick(); me.tick();
  }
  return { a: summarize(alg), m: summarize(me), programs };
}

test('The player can imitate every algorithm in the replay, and gets exactly its score', () => {
  for (const s of SHIFTS) {
    for (const id of s.allowed) {
      const { a, m, programs } = imitate(s, id);
      assert.deepEqual(m.rows, a.rows, `${s.id} ${id}: imitation differs`);
      assert.equal(scoreRun(programs, m).score, scoreRun(programs, a).score);
    }
  }
});

function randomRun(shift, seed, onBoundary) {
  const r = rng(seed);
  const { programs, sim } = startShift(shift);
  while (!(sim.beginBoundary(), sim.isDone())) {
    if (shift.preempt) for (const c of sim.cores) if (c.pid && c.switchLeft === 0 && c.quantumUsed > 0 && sim.ready.length && r() < 0.15) sim.preempt(c.index);
    for (const c of sim.freeCores()) { const rd = sim.ready; if (rd.length && r() > 0.1) sim.dispatch(c.index, rd[Math.floor(r() * rd.length)].id); }
    if (onBoundary) onBoundary(sim, programs);
    sim.tick();
  }
  return scoreRun(programs, summarize(sim));
}

test('Lives are taken during play exactly for the programs that end unhappy', () => {
  for (const s of SHIFTS) {
    for (let k = 0; k < 40; k++) {
      const doomed = new Set();
      const run = randomRun(s, 100 + k, (sim, programs) => doomedNow(sim, programs).forEach((id) => doomed.add(id)));
      assert.deepEqual([...doomed].sort(), run.per.filter((p) => !p.happy).map((p) => p.id).sort(), `${s.id} seed ${100 + k}`);
    }
  }
});

test('Every hand-played shift is winnable and needs real choices', () => {
  for (const s of SHIFTS.filter((x) => x.mode !== 'rule')) {
    const rv = rivals(s);
    const best = Math.max(...rv.map((r) => r.score));
    const fcfs = rv.find((r) => r.id === 'fcfs');
    assert.ok(rv.some((r) => r.score === best && !r.failed), `${s.id}: the best algorithm must survive`);
    assert.ok(fcfs.score < best, `${s.id}: FCFS must not already be the best`);
    let three = 0;
    for (let k = 0; k < 200; k++) if (starsFor(randomRun(s, 7000 + k), rv) === 3) three++;
    assert.ok(three <= 10, `${s.id}: random clicking got 3 stars ${three} times out of 200`);
  }
});

test('Stars: 0 if out of lives, 3 for matching the best algorithm', () => {
  const rv = [{ id: 'fcfs', score: 500 }, { id: 'sjf', score: 900 }];
  assert.equal(starsFor({ score: 2000, failed: true }, rv), 0);
  assert.equal(starsFor({ score: 400, failed: false }, rv), 1);
  assert.equal(starsFor({ score: 501, failed: false }, rv), 2);
  assert.equal(starsFor({ score: 900, failed: false }, rv), 3);
  assert.equal(LIVES, 3);
});

test('The score shown during play never jumps around and ends at the final score', () => {
  for (const s of SHIFTS) {
    for (let k = 0; k < 20; k++) {
      let prev = 0, last = null;
      const run = randomRun(s, 300 + k, (sim, programs) => {
        last = liveScore(programs, sim);
        assert.ok(last.score >= prev, `${s.id}: live score went down`);
        prev = last.score;
      });
      // the last boundary is checked after the loop ends: completions at the final instant
      assert.ok(run.score >= prev);
      assert.equal(run.per.length, startShift(s).programs.length);
    }
  }
  // final equality, checked directly on a finished sim
  const s = SHIFTS[0], { programs, sim } = startShift(s);
  while (!(sim.beginBoundary(), sim.isDone())) { const c = sim.freeCores()[0]; if (c && sim.ready.length) sim.dispatch(c.index, sim.ready[0].id); sim.tick(); }
  assert.deepEqual(liveScore(programs, sim), scoreRun(programs, summarize(sim)));
});

// ---------------------------------------------------------------- write-a-rule shifts
const RULE_SHIFTS = SHIFTS.filter((s) => s.mode === 'rule');
const ALL_RULES = (() => {
  const K = Object.keys(RULE_KEYS), out = [];
  for (const a of K) { out.push([a]); for (const b of K) if (b !== a) out.push([a, b]); }
  return out.flatMap((keys) => [false, true].flatMap((swap) => SLICES.map((slice) => ({ keys, swap, slice }))));
})();

test('A rule that names a textbook algorithm makes exactly the same decisions as it', () => {
  const forms = { fcfs: { keys: ['queue'] }, sjf: { keys: ['shortest'] }, srtf: { keys: ['shortest'], swap: true },
    priority: { keys: ['vip'] }, 'priority-p': { keys: ['vip'], swap: true }, rr: { keys: ['queue'], slice: 3 } };
  for (const s of RULE_SHIFTS) {
    const rv = rivals(s);
    for (const [id, rule] of Object.entries(forms)) {
      if (!s.allowed.includes(id)) continue;
      assert.equal(textbookName(rule, s).id, id);
      const { sim } = runRule(s, rule);
      assert.deepEqual(summarize(sim).rows, rv.find((r) => r.id === id).res.rows, `${s.id}: rule for ${id} differs`);
    }
  }
});

test('Rule shifts: two stars (match the best algorithm) and three stars (beat them all) are both reachable', () => {
  const expressible = ['fcfs', 'sjf', 'srtf', 'priority', 'priority-p', 'rr'];
  for (const s of RULE_SHIFTS) {
    const rv = rivals(s), best = Math.max(...rv.map((r) => r.score));
    // the best score comes from an algorithm the rule blocks can build, so two stars is always possible
    assert.ok(rv.some((r) => r.score === best && expressible.includes(r.id)), `${s.id}: best is not buildable`);
    let three = 0;
    for (const rule of ALL_RULES) {
      const { programs, sim } = runRule(s, rule);
      if (starsFor(scoreRun(programs, summarize(sim)), rv, 'rule') === 3) three++;
    }
    assert.ok(three >= 1, `${s.id}: no rule beats every algorithm`);
    // and it takes a real idea: most rules do not get there
    assert.ok(three / ALL_RULES.length <= 0.3, `${s.id}: ${three} of ${ALL_RULES.length} rules get three stars`);
  }
});

test('Rules: plain-English description and validation', () => {
  const s = RULE_SHIFTS[0];
  assert.equal(describeRule({ keys: ['urgent', 'shortest'], swap: true, slice: 2 }, s),
    'When a core is free, run the program that has the least time to spare, then needs the least CPU time. If a waiting program beats a running one by this rule, swap it in. Nobody runs more than 2 units at a time.');
  assert.throws(() => compileRule({ keys: [] }, [], s));
  assert.equal(textbookName({ keys: ['shortest', 'queue'] }, s).id, 'sjf'); // a trailing tie-break changes nothing
  assert.equal(textbookName({ keys: ['shortest', 'queue'], swap: true }, s), null); // but it does when swapping
});

test('Explaining a lost life: what it needed, what blocked it, what the best algorithm did', () => {
  // Build arrives first and runs 5 units; Chat arrives at t=1 with patience 2 and has to wait until t=5.
  const programs = [
    { id: 'Build', kind: 'batch', arrival: 0, bursts: [5], priority: 3, vip: false, deadline: 20 },
    { id: 'Chat', kind: 'app', arrival: 1, bursts: [1], priority: 3, vip: false, patience: 2 },
  ];
  const procs = toProcs(programs);
  const sim = createSim(procs, {}, { id: 'player', preemptive: false });
  while (!(sim.beginBoundary(), sim.isDone())) { if (sim.freeCores().length && sim.ready.length) sim.dispatch(0, sim.ready[0].id); sim.tick(); }
  const srtf = createSim(procs, {}, POLICIES.srtf);
  while (!(srtf.beginBoundary(), srtf.isDone())) { srtf.autoDecide(); srtf.tick(); }
  const [line] = explainLosses(programs, sim, ['Chat'], { id: 'srtf', res: summarize(srtf) });
  assert.equal(line.text, 'Chat was ready at t=1 and could wait 2 units for its turn. It waited 4. The CPU was busy with Build (4 units). SRTF made it wait 0, within its patience.');
});

test('Explanations account for every unit a program waited', () => {
  // On every shift, for FCFS's unhappy apps: the units listed as busy plus idle units equal the wait (one core).
  for (const s of SHIFTS.filter((x) => x.cores === 1)) {
    const { programs, config } = shiftSetup(s);
    const sim = createSim(toProcs(programs), config, POLICIES.fcfs);
    while (!(sim.beginBoundary(), sim.isDone())) { sim.autoDecide(); sim.tick(); }
    const unhappy = scoreRun(programs, summarize(sim)).per.filter((p) => !p.happy).map((p) => p.id);
    for (const line of explainLosses(programs, sim, unhappy, null)) {
      const m = line.text.match(/It waited (\d+)\./);
      if (!m) continue;
      const listed = [...line.text.matchAll(/\((\d+) units?\)/g)].reduce((a, x) => a + Number(x[1]), 0);
      const idle = Number((line.text.match(/idle for (\d+)/) || [0, 0])[1]);
      assert.equal(listed + idle, Number(m[1]), `${s.id}: ${line.text}`);
    }
  }
});
