// Tests for Kernel Panic (src/sim/kernel.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { KINDS, ACTIONS, EVENTS, KERNEL_LEVELS, kNewMachine, kSchedule, kApply, kPossible, kNextEvent, actionChoices, kWaitingFor, kAlive, kernelStars, startLevel, kDescribe, kExplain,
  ZONES, NEW_PROC, expectedMove, isRightMove, arrivalTypes, resolveEvent, pickArrival, eventPoints, STRIKES } from '../src/sim/kernel.js';
import { rng } from '../src/sim/arcade.js';

test('Every event has a valid kind, action, description and explanation', () => {
  for (const [type, e] of Object.entries(EVENTS)) {
    assert.ok(KINDS[e.kind], type);
    assert.ok(ACTIONS[e.action], type);
    const ev = { type, actor: 'Music', target: 'Editor' };
    assert.ok(kDescribe(ev).length > 20 && kExplain(ev).length > 40, type);
  }
  // the textbook classification
  const kind = (t) => EVENTS[t].kind;
  assert.deepEqual(['read_disk', 'write_screen', 'fork', 'exit', 'read_key'].map(kind), Array(5).fill('syscall'));
  assert.deepEqual(['timer', 'disk_done', 'key_press'].map(kind), Array(3).fill('interrupt'));
  assert.deepEqual(['page_ok', 'page_bad', 'div_zero', 'privileged'].map(kind), Array(4).fill('exception'));
});

test('The machine starts with the first ready process running (first come, first served)', () => {
  const m = kSchedule(kNewMachine());
  assert.equal(m.running, 'Music');
  assert.deepEqual(m.ready, ['Editor', 'Browser', 'Shell']);
});

test('Handling: blocking, waking, preempting, ending and creating move processes correctly', () => {
  let m = kSchedule(kNewMachine());
  m = kApply(m, { type: 'read_disk' }); // Music sleeps on the disk, Editor runs
  assert.equal(m.running, 'Editor');
  assert.deepEqual(kWaitingFor(m, 'disk'), ['Music']);
  m = kApply(m, { type: 'timer' }); // Editor to the back, Browser runs
  assert.equal(m.running, 'Browser');
  assert.deepEqual(m.ready, ['Shell', 'Editor']);
  m = kApply(m, { type: 'disk_done', target: 'Music' }); // Music ready again, Browser keeps the CPU
  assert.equal(m.running, 'Browser');
  assert.deepEqual(m.ready, ['Shell', 'Editor', 'Music']);
  m = kApply(m, { type: 'write_screen' }); // quick system call: nothing moves
  assert.equal(m.running, 'Browser');
  m = kApply(m, { type: 'fork' });
  assert.deepEqual(m.ready.slice(-1), ['Browser child']);
  m = kApply(m, { type: 'div_zero' }); // Browser killed, Shell runs
  assert.equal(m.procs.find((p) => p.name === 'Browser').state, 'done');
  assert.equal(m.running, 'Shell');
  m = kApply(m, { type: 'page_ok' }); // a legal page fault: Shell waits for the disk, it is not killed
  assert.deepEqual(kWaitingFor(m, 'disk'), ['Shell']);
  assert.equal(m.procs.find((p) => p.name === 'Shell').state, 'waiting');
});

test('Events only happen when they make sense, and the machine stays consistent', () => {
  const all = Object.keys(EVENTS);
  for (let seed = 1; seed <= 200; seed++) {
    const r = rng(seed);
    let m = kSchedule(kNewMachine());
    for (let k = 0; k < 40; k++) {
      const ev = kNextEvent(m, all, r);
      if (!ev) break;
      assert.ok(kPossible(m, ev.type), `${ev.type} impossible`);
      if (EVENTS[ev.type].needs === 'disk') assert.ok(kWaitingFor(m, 'disk').includes(ev.target));
      m = kApply(m, ev);
      const running = m.procs.filter((p) => p.state === 'running');
      assert.ok(running.length <= 1);
      if (m.running) assert.ok(!m.ready.includes(m.running) && running[0].name === m.running);
      for (const p of m.procs) {
        assert.equal(p.state === 'ready', m.ready.includes(p.name), `${p.name} ready queue mismatch`);
        if (p.state === 'waiting') assert.ok(p.waitFor === 'disk' || p.waitFor === 'keyboard');
      }
      if (m.ready.length) assert.ok(m.running !== null, 'a ready process while the CPU is idle');
      assert.ok(kAlive(m) >= 2);
    }
  }
});

test('Answer choices: four different actions, always including the right one', () => {
  const r = rng(3);
  for (const type of Object.keys(EVENTS)) {
    for (let k = 0; k < 10; k++) {
      const c = actionChoices(type, r);
      assert.equal(c.length, 4);
      assert.equal(new Set(c).size, 4);
      assert.ok(c.includes(EVENTS[type].action));
    }
  }
});

test('The review level favours the events you missed', () => {
  const lv = KERNEL_LEVELS.find((l) => l.review), r = rng(2);
  let m = startLevel(lv, 2).m, favoured = 0, total = 0;
  for (let k = 0; k < 400; k++) {
    const ev = kNextEvent(m, lv.types, r, { timer: 5 });
    if (!ev) break;
    total++; if (ev.type === 'timer') favoured++;
    m = kApply(m, ev);
  }
  assert.ok(favoured / total > 0.25, `timer came up ${favoured}/${total}`); // weight 16 vs 1 for each other type
});

test('The correct move for every event matches what the kernel really does', () => {
  const all = Object.keys(EVENTS);
  for (let seed = 1; seed <= 150; seed++) {
    const r = rng(seed);
    let m = kSchedule(kNewMachine());
    for (let k = 0; k < 30; k++) {
      const ev = kNextEvent(m, all, r);
      if (!ev) break;
      const mv = expectedMove(ev), after = kApply(m, ev);
      if (mv.kind === 'drag') {
        const name = mv.proc === NEW_PROC ? after.procs[after.procs.length - 1].name : mv.proc;
        const p = after.procs.find((x) => x.name === name);
        if (mv.zone === 'ready') assert.ok(['ready', 'running'].includes(p.state), `${ev.type}: ${name} is ${p.state}`); // may run at once
        else if (mv.zone === 'disk' || mv.zone === 'keyboard') assert.deepEqual([p.state, p.waitFor], ['waiting', mv.zone]);
        else if (mv.zone === 'done') assert.deepEqual([p.state, p.end], ['done', 'terminate']);
        else if (mv.zone === 'kill') assert.deepEqual([p.state, p.end], ['done', 'kill']);
        // the source of the move must be where the player can see it: the CPU, or a waiting lane
        if (mv.proc !== NEW_PROC) assert.ok(m.running === mv.proc || kWaitingFor(m, EVENTS[ev.type].needs).includes(mv.proc));
      } else assert.deepEqual(after.procs.map((p) => p.state), m.procs.map((p) => p.state)); // Resume changes nothing
      // only the expected move counts as right
      assert.ok(isRightMove(ev, mv));
      for (const z of Object.keys(ZONES)) if (mv.kind !== 'drag' || z !== mv.zone) assert.ok(!isRightMove(ev, { kind: 'drag', proc: mv.proc, zone: z }));
      if (mv.kind === 'drag') assert.ok(!isRightMove(ev, { kind: 'resume' }));
      m = after;
    }
  }
});

test('Arrivals: program events only when nothing is pending; interrupts only for processes that are waiting', () => {
  for (const lv of KERNEL_LEVELS) {
    for (let seed = 1; seed <= 60; seed++) {
      const run = startLevel(lv, seed);
      let m = run.m, pending = [], handled = 0;
      for (let tick = 0; tick < 400 && handled < lv.count; tick++) {
        const can = arrivalTypes(m, lv.types, pending);
        for (const t of can) if (EVENTS[t].kind !== 'interrupt') assert.equal(pending.length, 0, `${t} arrived while busy`);
        if (run.r() < 0.6) { const t = pickArrival(can, run.r); if (t) pending.push(t); }
        if (lv.auto) for (const t of lv.auto) if (kPossible(m, t) && run.r() < 0.3) m = kApply(m, resolveEvent(m, t));
        if (pending.length && run.r() < 0.7) {
          const ev = resolveEvent(m, pending.shift());
          if (ev) { assert.ok(kPossible(m, ev.type)); m = kApply(m, ev); handled++; }
        }
      }
      assert.ok(handled >= lv.count, `${lv.id} seed ${seed}: only ${handled} events in 400 ticks`);
    }
  }
});

test('Stars and points', () => {
  assert.deepEqual([0, 1, 2, 3].map(kernelStars), [3, 2, 1, 0]);
  assert.equal(STRIKES, 3);
  assert.equal(eventPoints(1, 10, 10), 150);
  assert.equal(eventPoints(3, 0, 10), 140);
  // a random dragger: about 1 right in 6 moves, so three strikes come long before a level ends
  const r = rng(4);
  let survived = 0;
  for (let k = 0; k < 1000; k++) {
    let strikes = 0, n = 0;
    while (n < 8 && strikes < STRIKES) { n++; if (r() > 1 / 6) strikes++; }
    if (strikes < STRIKES) survived++;
  }
  assert.ok(survived < 10, `${survived}/1000 random players survived level 1`);
});
