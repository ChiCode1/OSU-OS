// Tests for Rail Yard, the concurrency train game (src/sim/rail.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RAIL_LEVELS, railInit, railStep, railDone, runPlan, planStars, liveStars, totalWait, waitCycle, pathLength, pointAt } from '../src/sim/rail.js';
import { rng } from '../src/sim/arcade.js';

const [BRIDGE, LOOP] = RAIL_LEVELS;
const onBridge = (s) => s.trains.filter((t) => t.step === 1 && t.state !== 'arrived' && t.state !== 'scheduled');

test('Geometry: lengths and points along a track', () => {
  assert.equal(pathLength([[0, 0], [3, 4], [3, 10]]), 11);
  assert.deepEqual(['x', 'y'].map((k) => Math.round(pointAt([[0, 0], [10, 0]], 4)[k])), [4, 0]);
});

// a sensible signal operator: when the bridge is empty, give green to the train closest to it
function smartBot(level) {
  const s = railInit(level);
  while (!s.crash && !railDone(s) && s.t < 200) {
    if (onBridge(s).length) { s.signals.west = false; s.signals.east = false; }
    else {
      const near = s.trains.filter((t) => t.step === 0 && t.state !== 'arrived').sort((a, b) => (a.route[0].len - a.pos) - (b.route[0].len - b.pos))[0];
      if (near) { s.signals.west = near.routeName === 'E'; s.signals.east = near.routeName === 'W'; }
    }
    railStep(level, s, 0.05);
    assert.ok(onBridge(s).length <= 1, 'two trains on the bridge');
  }
  return s;
}

test('The Bridge: careful signals get everyone across; both green crashes; both red stops everything', () => {
  const good = smartBot(BRIDGE);
  assert.ok(railDone(good) && !good.crash);
  assert.equal(liveStars(BRIDGE, good), 3);
  const reckless = railInit(BRIDGE); reckless.signals.west = reckless.signals.east = true;
  while (!reckless.crash && !railDone(reckless) && reckless.t < 200) railStep(BRIDGE, reckless, 0.05);
  assert.ok(reckless.crash && reckless.crash.trains.length === 2);
  assert.equal(liveStars(BRIDGE, reckless), 0);
  const frozen = railInit(BRIDGE);
  while (frozen.t < 60) railStep(BRIDGE, frozen, 0.05);
  assert.ok(!frozen.crash && !railDone(frozen) && totalWait(frozen) > 100);
});

test('Trains keep their distance in a queue, and a red signal stops them before the bridge', () => {
  const s = railInit(BRIDGE);
  while (s.t < 12) railStep(BRIDGE, s, 0.05);
  const queued = s.trains.filter((t) => t.step === 0 && t.routeName === 'E' && t.state !== 'scheduled');
  for (let i = 0; i < queued.length; i++) for (let j = i + 1; j < queued.length; j++) assert.ok(Math.abs(queued[i].pos - queued[j].pos) >= 69.9);
  assert.equal(onBridge(s).length, 0);
});

test('The Passing Loop: the default timetable jams in a ring of four', () => {
  const r = runPlan(LOOP, LOOP.defaultPlan);
  assert.ok(r.s.deadlock);
  assert.equal(r.s.deadlock.cycle.length, 4);
  assert.deepEqual([...r.s.deadlock.cycle].sort(), ['E1', 'E2', 'W1', 'W2']);
  assert.equal(planStars(LOOP, r), 0);
});

test('The Passing Loop: block signals never let two trains share a section, and the best timetable earns three stars', () => {
  const r = rng(8);
  let three = 0;
  for (let k = 0; k < 400; k++) {
    const plan = Object.fromEntries(['E1', 'E2', 'W1', 'W2'].map((id) => [id, Math.floor(r() * 13)]));
    const s = railInit(LOOP, plan);
    while (!s.deadlock && !railDone(s) && s.t < 120) {
      railStep(LOOP, s, 0.05);
      for (const sec of Object.keys(LOOP.sections)) assert.ok(s.trains.filter((t) => t.state !== 'scheduled' && t.state !== 'arrived' && t.route[t.step].sec === sec).length <= 1);
    }
    if (s.deadlock) assert.ok(waitCycle(LOOP, s).length >= 2, 'a deadlock always has a cycle');
    if (planStars(LOOP, { finish: railDone(s) ? Math.max(...s.trains.map((t) => t.arrived)) : null }) === 3) three++;
  }
  assert.ok(three / 400 < 0.05, `${three}/400 random timetables got three stars`);
  assert.equal(planStars(LOOP, runPlan(LOOP, { E1: 0, E2: 0, W1: 0, W2: 5 })), 3);
});
