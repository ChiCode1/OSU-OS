// Tests for the practice problems (src/sim/practice.js): every answer agrees with the tested engines and the
// textbook, every problem has one right answer, the checker accepts what students type, and the worked
// solution adds up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PRACTICE_TOPICS, makePractice, practiceCheck, practiceAnswerText, prParseNum, prAllocRun,
  eatTlb, eatFault, eatAccessesPerFault, bankerNeed, bankerSafe, bankerIsSafeSequence, bankerRequest,
} from '../src/sim/practice.js';
import { runAlgorithm } from '../src/engine.js';
import { translate } from '../src/sim/memory.js';
import { simulatePaging } from '../src/sim/paging.js';
import { scheduleDisk } from '../src/sim/disk.js';

const SEEDS = Array.from({ length: 240 }, (_, i) => i + 1);
const LEVELS = ['warm', 'exam', 'challenge'];
const close = (a, b) => Math.abs(a - b) < 1e-9;

test('every topic and level builds deterministic problems whose own answers pass the checker', () => {
  for (const { id } of PRACTICE_TOPICS) for (const level of LEVELS) {
    for (const seed of SEEDS) {
      const p = makePractice(id, seed, level), again = makePractice(id, seed, level);
      assert.equal(JSON.stringify(p, (k, v) => (typeof v === 'function' ? undefined : v)), JSON.stringify(again, (k, v) => (typeof v === 'function' ? undefined : v)));
      assert.ok(p.asks.length >= 1 && p.steps.length >= 1, `${id} #${seed}`);
      for (const ask of p.asks) {
        assert.ok(practiceCheck(ask, practiceAnswerText(ask)).ok, `${id} #${seed} ${ask.id}: own answer ${practiceAnswerText(ask)} rejected`);
        const wrong = ask.kind === 'choice' ? ask.options.find((o) => o !== ask.answer)
          : ask.kind === 'vec' ? ask.answer.map((x) => x + 1).join(' ')
          : ask.kind === 'seq' ? ask.answer.slice().reverse().map((i) => `P${i}`).join(' ')
          : ask.kind === 'addr' ? (ask.answer === 'fault' ? '100' : 'fault')
          : String(ask.answer + 1);
        if (ask.kind === 'seq' && ask.validate(ask.answer.slice().reverse())) continue; // reversed order happens to be safe too
        assert.equal(practiceCheck(ask, wrong).ok, false, `${id} #${seed} ${ask.id}: wrong answer ${wrong} accepted`);
      }
    }
  }
});

test('scheduling answers come from the Chapter 1 engine, with no ties for SJF or priority', () => {
  for (const seed of SEEDS) {
    const p = makePractice('sched', seed);
    const { procs } = p.viz;
    assert.equal(new Set(procs.map((x) => x.arrival)).size, procs.length);
    assert.equal(new Set(procs.map((x) => x.bursts[0])).size, procs.length);
    const usesPrio = procs.some((x) => x.priority);
    if (usesPrio) assert.equal(new Set(procs.map((x) => x.priority)).size, procs.length);
    const rows = p.viz.rows;
    const wait = rows.reduce((s, r) => s + r.waiting, 0) / rows.length, tat = rows.reduce((s, r) => s + r.turnaround, 0) / rows.length;
    assert.ok(close(p.asks[0].answer, wait) && close(p.asks[1].answer, tat), `sched #${seed} averages add up`);
    rows.forEach((r) => assert.equal(r.waiting, r.completion - r.arrival - r.cpu));
  }
  // all six algorithms appear
  assert.equal(new Set(SEEDS.slice(0, 6).map((s) => makePractice('sched', s).intro.split(' with ')[1])).size, 6);
});

test('scheduling: Silberschatz FCFS 24, 3, 3 gives average wait 17 through the same engine', () => {
  const r = runAlgorithm([{ id: 'P1', arrival: 0, bursts: [24] }, { id: 'P2', arrival: 0, bursts: [3] }, { id: 'P3', arrival: 0, bursts: [3] }], {}, 'fcfs');
  assert.equal(r.metrics.avgWaiting, 17);
});

test('address translation agrees with translate(), and some problems fault', () => {
  let faults = 0;
  for (const seed of SEEDS) {
    const p = makePractice('translate', seed);
    const pageSize = Number(p.intro.match(/Pages are (\d+)/)[1]), vaddr = Number(p.intro.match(/address (\d+)/)[1]);
    const table = p.given[0].rows.map(([, frame, valid]) => ({ frame, valid: valid === 'yes' }));
    const t = translate(vaddr, pageSize, table);
    const a = Object.fromEntries(p.asks.map((x) => [x.id, x.answer]));
    assert.equal(a.page, t.page); assert.equal(a.offset, t.offset); assert.equal(a.bits, Math.log2(pageSize));
    assert.equal(a.paddr, t.valid ? t.paddr : 'fault');
    if (!t.valid) faults++;
  }
  assert.ok(faults > SEEDS.length * 0.15 && faults < SEEDS.length * 0.4, `faults ${faults}`);
});

test('page replacement agrees with simulatePaging, and eviction questions are never ties', () => {
  for (const seed of SEEDS) {
    const p = makePractice('replace', seed);
    const policy = /FIFO/.test(p.intro) ? 'fifo' : /LRU/.test(p.intro) ? 'lru' : 'opt';
    const sim = simulatePaging(p.viz.refs, p.viz.frames, policy);
    assert.equal(p.asks[0].answer, sim.faults);
    const ev = p.asks.find((a) => a.id === 'evict');
    if (ev) {
      const t = Number(ev.label.match(/reference (\d+)/)[1]) - 1;
      assert.equal(ev.answer, sim.steps[t].evicted);
      if (policy === 'opt') {
        const mem = sim.steps[t - 1].frames, refs = p.viz.refs;
        const next = (pg) => { const i = refs.indexOf(pg, t + 1); return i === -1 ? Infinity : i; };
        const far = Math.max(...mem.map(next));
        assert.equal(mem.filter((pg) => next(pg) === far).length, 1, `opt #${seed} tie`);
      }
    }
  }
});

test('effective access time matches Silberschatz', () => {
  assert.ok(close(eatTlb(0.8, 10), 12)); // 10th ed. §9.3.2: 80% hit ratio, 10 ns → 12 ns
  assert.ok(close(eatTlb(0.99, 10), 10.1)); // 99% → 10.1 ns
  assert.ok(close(eatFault(0.001, 200, 8e6), 8199.8)); // §10.2.2: 1 in 1,000 faults → 8.2 µs
  assert.equal(Math.round(eatAccessesPerFault(200, 8e6, 0.1)), 399990); // under 10% slowdown: 1 fault per 399,990 accesses
});

test('contiguous allocation matches the Silberschatz exercise (holes 100, 500, 200, 300, 600; requests 212, 417, 112, 426)', () => {
  const holes = [100, 500, 200, 300, 600], reqs = [212, 417, 112, 426];
  const letters = (pol) => prAllocRun(holes, reqs, pol).map((x) => (x.letter ? holes['ABCDE'.indexOf(x.letter)] : null));
  assert.deepEqual(letters('first'), [500, 600, 500, null]); // 112 goes in what is left of the 500 hole (288)
  assert.deepEqual(letters('best'), [300, 500, 200, 600]);
  assert.deepEqual(letters('worst'), [600, 500, 600, null]); // 112 goes in what is left of the 600 hole (388)
});

test('allocation problems have no best/worst-fit ties and the policies disagree somewhere', () => {
  for (const seed of SEEDS) {
    const p = makePractice('alloc', seed);
    const holes = p.given[0].rows[0].slice(1), reqs = p.given[1].text.match(/\d+(?= KB)/g).map(Number);
    const pol = /first fit/.test(p.intro) ? 'first' : /best fit/.test(p.intro) ? 'best' : 'worst';
    const run = prAllocRun(holes, reqs, pol);
    assert.ok(!run.some((x) => x.tie), `alloc #${seed} tie`);
    assert.deepEqual(p.asks.map((a) => a.answer), run.map((x) => x.letter || 'waits'));
    const others = ['first', 'best', 'worst'].filter((q) => q !== pol).map((q) => prAllocRun(holes, reqs, q));
    assert.ok(others.some((o) => o.some((x, i) => x.letter !== run[i].letter)), `alloc #${seed} all policies agree`);
  }
});

test('disk scheduling agrees with scheduleDisk, and SSTF never faces a tie', () => {
  for (const seed of SEEDS) {
    const p = makePractice('disk', seed);
    const head = Number(p.intro.match(/cylinder (\d+)\./)[1]);
    const queue = p.given[0].text.split(': ')[1].split(', ').map(Number);
    const policy = /FCFS/.test(p.intro) ? 'fcfs' : /SSTF/.test(p.intro) ? 'sstf' : /SCAN/.test(p.intro) ? 'scan' : 'look';
    const direction = /higher/.test(p.intro) ? 'up' : 'down';
    assert.ok(!queue.includes(head));
    const res = scheduleDisk(queue, head, policy, { direction });
    assert.equal(p.asks.find((a) => a.id === 'move').answer, res.movement);
    assert.deepEqual(p.viz.path, res.path);
  }
});

// Silberschatz ch. 8 banker's example: five processes, resources A (10), B (5), C (7).
const BK = {
  alloc: [[0, 1, 0], [2, 0, 0], [3, 0, 2], [2, 1, 1], [0, 0, 2]],
  max: [[7, 5, 3], [3, 2, 2], [9, 0, 2], [2, 2, 2], [4, 3, 3]],
  avail: [3, 3, 2],
};

test("banker's algorithm matches the Silberschatz example", () => {
  const need = bankerNeed(BK.max, BK.alloc);
  assert.deepEqual(need, [[7, 4, 3], [1, 2, 2], [6, 0, 0], [0, 1, 1], [4, 3, 1]]);
  assert.equal(bankerSafe(BK.avail, BK.alloc, need).safe, true);
  assert.equal(bankerIsSafeSequence([1, 3, 4, 2, 0], BK.avail, BK.alloc, need), true); // the book's <P1, P3, P4, P2, P0>
  assert.equal(bankerIsSafeSequence([0, 1, 2, 3, 4], BK.avail, BK.alloc, need), false);
  assert.equal(bankerIsSafeSequence([1, 3, 4, 2], BK.avail, BK.alloc, need), false);
  const g = bankerRequest(1, [1, 0, 2], BK.avail, BK.alloc, need); // P1 requests (1, 0, 2): granted
  assert.equal(g.grant, true);
  // after granting it: Available 2 3 0, P1 holds 3 0 2 and needs 0 2 0
  const avail2 = [2, 3, 0], alloc2 = BK.alloc.map((r, i) => (i === 1 ? [3, 0, 2] : r)), need2 = bankerNeed(BK.max, alloc2);
  assert.equal(bankerRequest(4, [3, 3, 0], avail2, alloc2, need2).reason, 'not enough available'); // P4 (3, 3, 0)
  assert.equal(bankerRequest(0, [0, 2, 0], avail2, alloc2, need2).reason, 'the new state would be unsafe'); // P0 (0, 2, 0)
});

test("banker's problems: mix of safe and unsafe states, every safe sequence the checker accepts is really safe", () => {
  let unsafe = 0, grants = 0;
  for (const seed of SEEDS) {
    const p = makePractice('banker', seed);
    if (p.asks.find((a) => a.id === 'safe').answer === 'unsafe') unsafe++;
    if (p.asks.find((a) => a.id === 'req').answer === 'grant') grants++;
    const seq = p.asks.find((a) => a.id === 'seq');
    if (seq) assert.equal(practiceCheck(seq, '0 1 2 3 4').ok, seq.validate([0, 1, 2, 3, 4]));
  }
  assert.ok(unsafe > 20 && unsafe < 120, `unsafe ${unsafe}`);
  assert.ok(grants > 20 && grants < 220, `grants ${grants}`);
});

test('the checker reads numbers the way students type them', () => {
  assert.equal(prParseNum('17/3'), 17 / 3);
  assert.equal(prParseNum('1,200'), 1200);
  assert.equal(prParseNum(' 12 ns'), 12);
  assert.equal(prParseNum('0x1F'), 31);
  assert.equal(prParseNum('.5'), 0.5);
  assert.equal(prParseNum('five'), null);
  const ask = { kind: 'num', answer: 17 / 3 };
  assert.ok(practiceCheck(ask, '5.67').ok);
  assert.ok(practiceCheck(ask, '17/3').ok);
  assert.equal(practiceCheck(ask, '5.7').ok, false);
  assert.match(practiceCheck(ask, '5.7').hint, /Round/);
  assert.ok(practiceCheck({ kind: 'addr', answer: 'fault' }, 'Page fault').ok);
  assert.ok(practiceCheck({ kind: 'vec', answer: [7, 4, 3] }, '(7, 4, 3)').ok);
  assert.ok(practiceCheck({ kind: 'seq', answer: [1, 3, 4, 2, 0], validate: (s) => bankerIsSafeSequence(s, BK.avail, BK.alloc, bankerNeed(BK.max, BK.alloc)) }, '<P1, P3, P4, P2, P0>').ok);
  assert.equal(practiceCheck({ kind: 'num', answer: 3 }, '').empty, true);
});

// ---------------------------------------------------------------- mistake diagnosis
import { prVictim, prBankerSeqWhy } from '../src/sim/practice.js';
const trapText = (ask, a) => (Array.isArray(a) ? a.join(' ') : typeof a === 'number' ? String(Math.round(a * 1e6) / 1e6) : String(a));

test('every trap is a wrong answer, and typing it returns exactly its explanation, at every level', () => {
  for (const { id } of PRACTICE_TOPICS) for (const level of LEVELS) {
    for (const seed of SEEDS) {
      for (const ask of makePractice(id, seed, level).asks) {
        for (const t of ask.traps || []) {
          const r = practiceCheck(ask, trapText(ask, t.answer));
          assert.equal(r.ok, false, `${id} #${seed} ${ask.id}: trap ${t.answer} counted as right`);
          assert.equal(r.diagnosed, true, `${id} #${seed} ${ask.id}: trap ${t.answer} not diagnosed`);
          assert.equal(r.hint, t.why, `${id} #${seed} ${ask.id}: trap ${t.answer} got another explanation`);
        }
        for (const [opt, why] of Object.entries(ask.whyNot || {})) {
          assert.notEqual(opt, ask.answer);
          assert.ok(why.length > 20);
          assert.equal(practiceCheck(ask, opt).hint, why);
        }
      }
    }
  }
});

test('every wrong choice has an explanation (allocation holes, safe or unsafe, grant or wait)', () => {
  for (const id of ['alloc', 'banker']) for (const level of LEVELS) {
    for (const seed of SEEDS) {
      for (const ask of makePractice(id, seed, level).asks.filter((a) => a.kind === 'choice')) {
        for (const opt of ask.options.filter((o) => o !== ask.answer)) assert.ok(ask.whyNot[opt], `${id} #${seed} ${ask.id} ${opt}`);
      }
    }
  }
});

test('scheduling traps are the real answers of the confused algorithm', () => {
  let checked = 0;
  for (const seed of SEEDS) {
    const p = makePractice('sched', seed);
    if (!/Shortest Remaining/.test(p.intro)) continue;
    const sjf = runAlgorithm(p.viz.procs, {}, 'sjf').metrics.avgWaiting;
    const wait = p.asks[0];
    if (Math.abs(sjf - wait.answer) < 0.01) continue;
    const r = practiceCheck(wait, String(sjf));
    assert.equal(r.diagnosed, true);
    assert.ok(/non-preemptive SJF|turnaround|response|arrival/.test(r.hint), r.hint);
    checked++;
  }
  assert.ok(checked > 5);
  // the most common slip: giving turnaround as waiting
  const p = makePractice('sched', 1);
  assert.match(practiceCheck(p.asks[0], String(p.asks[1].answer)).hint, /turnaround/);
});

test('page replacement traps: other policies\' counts and victims come from the engine', () => {
  for (const seed of SEEDS) {
    const p = makePractice('replace', seed);
    const policy = /FIFO/.test(p.intro) ? 'fifo' : /LRU/.test(p.intro) ? 'lru' : 'opt';
    for (const other of ['fifo', 'lru', 'opt'].filter((x) => x !== policy)) {
      const t = p.asks[0].traps.find((x) => x.answer === simulatePaging(p.viz.refs, p.viz.frames, other).faults);
      if (t) assert.ok(t.why.length > 0);
    }
    // prVictim with the question's own policy gives the engine's victim
    const ev = p.asks.find((a) => a.id === 'evict');
    if (ev) {
      const k = Number(ev.label.match(/reference (\d+)/)[1]) - 1;
      assert.equal(prVictim(policy, p.viz.refs, simulatePaging(p.viz.refs, p.viz.frames, policy).steps, k), ev.answer);
    }
  }
});

test('disk traps: LOOK for SCAN and the wrong direction come from scheduleDisk', () => {
  let n = 0;
  for (const seed of SEEDS) {
    const p = makePractice('disk', seed);
    if (!/SCAN/.test(p.intro)) continue;
    const head = Number(p.intro.match(/cylinder (\d+)\./)[1]);
    const queue = p.given[0].text.split(': ')[1].split(', ').map(Number);
    const direction = /higher/.test(p.intro) ? 'up' : 'down';
    const move = p.asks.find((a) => a.id === 'move');
    const look = scheduleDisk(queue, head, 'look', { direction }).movement;
    if (look !== move.answer) { assert.match(practiceCheck(move, String(look)).hint, /LOOK/); n++; }
  }
  assert.ok(n > 5);
});

test("banker diagnosis names the first process that cannot run, with the numbers", () => {
  const need = bankerNeed(BK.max, BK.alloc);
  assert.equal(prBankerSeqWhy([1, 3, 4, 2, 0], BK.avail, BK.alloc, need), '');
  assert.equal(prBankerSeqWhy([0, 1, 2, 3, 4], BK.avail, BK.alloc, need), 'P0 cannot go first: it needs 7 4 3, but Work is only 3 3 2 at that point.');
  assert.equal(prBankerSeqWhy([1, 2, 3, 4, 0], BK.avail, BK.alloc, need), 'P2 cannot go second: it needs 6 0 0, but Work is only 5 3 2 at that point.');
  assert.match(prBankerSeqWhy([1, 3, 4, 2], BK.avail, BK.alloc, need), /exactly once/);
});

test('effective access time traps: the classic slips', () => {
  for (const seed of SEEDS) {
    const p = makePractice('eat', seed);
    const eat = p.asks.find((a) => a.id === 'eat');
    if (p.intro.startsWith('A TLB')) {
      const m = p.asks[0].answer / 2;
      assert.match(practiceCheck(p.asks[0], String(m)).hint, /two memory accesses/);
    } else if (eat) {
      const ms = Number(p.intro.match(/takes (\d+) ms/)[1]), ma = Number(p.intro.match(/takes (\d+) ns/)[1]);
      const every = Number(p.intro.match(/every ([\d,]+)/)[1].replace(/,/g, ''));
      const unconverted = (1 - 1 / every) * ma + ms / every;
      assert.match(practiceCheck(eat, String(unconverted)).hint, /nanoseconds/);
    }
  }
  // Silberschatz's 399,990: forgetting to subtract the normal access gives 400,000
  const p = SEEDS.map((s) => makePractice('eat', s)).find((x) => /200 ns and servicing a page fault takes 8 ms.*10%/.test(x.intro));
  if (p) { assert.equal(p.asks[0].answer, 399990); assert.match(practiceCheck(p.asks[0], '400000').hint, /Close/); }
});

// ---------------------------------------------------------------- difficulty levels
import { PRACTICE_LEVELS, practiceCode, parsePracticeCode, eatTlbSearch, eatTwoLevel } from '../src/sim/practice.js';
import { allocSimulate, allocLayout } from '../src/sim/alloc.js';

test('problem codes: level letters round-trip, and old codes without a letter open Exam problems', () => {
  assert.deepEqual(PRACTICE_LEVELS.map((l) => l.letter), ['w', 'e', 'c']);
  assert.deepEqual(parsePracticeCode('sched-4821'), { topic: 'sched', level: 'exam', seed: 4821 });
  assert.deepEqual(parsePracticeCode('#practice-disk-c12'), { topic: 'disk', level: 'challenge', seed: 12 });
  assert.deepEqual(parsePracticeCode('Banker W 7'), { topic: 'banker', level: 'warm', seed: 7 });
  assert.equal(parsePracticeCode('nope-12'), null);
  for (const level of LEVELS) { const p = makePractice('eat', 33, level); assert.deepEqual(parsePracticeCode(practiceCode(p)), { topic: 'eat', level, seed: 33 }); }
  assert.equal(JSON.stringify(makePractice('sched', 9).asks.map((a) => a.answer)), JSON.stringify(makePractice('sched', 9, 'exam').asks.map((a) => a.answer)));
});

test('C-SCAN and C-LOOK: Silberschatz queue from 53 moving up, return trip counted (382 and 322)', () => {
  const q = [98, 183, 37, 122, 14, 124, 65, 67];
  assert.deepEqual(scheduleDisk(q, 53, 'cscan', { direction: 'up' }).path, [53, 65, 67, 98, 122, 124, 183, 199, 0, 14, 37]);
  assert.equal(scheduleDisk(q, 53, 'cscan', { direction: 'up' }).movement, 382);
  assert.equal(scheduleDisk(q, 53, 'clook', { direction: 'up' }).movement, 322);
  assert.equal(scheduleDisk(q, 53, 'clook', { direction: 'down' }).movement, (53 - 14) + (183 - 14) + (183 - 65));
});

test('Warm-up is smaller than Exam', () => {
  for (const seed of SEEDS.slice(0, 60)) {
    assert.equal(makePractice('sched', seed, 'warm').viz.procs.length, 3);
    assert.equal(makePractice('replace', seed, 'warm').viz.frames, 3);
    assert.ok(makePractice('replace', seed, 'warm').viz.refs.length <= 10);
    assert.equal(makePractice('banker', seed, 'warm').given[0].rows.length, 4);
    assert.ok(!makePractice('banker', seed, 'warm').asks.some((a) => a.id === 'req'));
    assert.equal(makePractice('alloc', seed, 'warm').asks.length, 3);
    assert.equal(makePractice('disk', seed, 'warm').given[0].text.split(', ').length, 5);
  }
});

test('Challenge scheduling: I/O, MLFQ and context switches come straight from the engine', () => {
  const kinds = new Set();
  for (const seed of SEEDS) {
    const p = makePractice('sched', seed, 'challenge');
    const { procs, rows } = p.viz;
    if (procs.some((x) => x.bursts.length > 1)) { kinds.add('io'); rows.forEach((r) => assert.equal(r.waiting, r.turnaround - r.cpu - r.io)); }
    if (/Multilevel/.test(p.intro)) kinds.add('mlfq');
    if (/context switch/.test(p.note)) kinds.add('cs');
    assert.equal(p.asks.length, 4);
    const avgResp = rows.reduce((s, r) => s + r.response, 0) / rows.length;
    assert.ok(Math.abs(p.asks.find((a) => a.id === 'resp').answer - avgResp) < 1e-9);
  }
  assert.deepEqual([...kinds].sort(), ['cs', 'io', 'mlfq']);
});

test('Challenge translation: page-table sizes follow from 16-bit addresses, and the address agrees with translate()', () => {
  for (const seed of SEEDS) {
    const p = makePractice('translate', seed, 'challenge');
    const size = /(\d+) KB pages/.test(p.intro) ? Number(p.intro.match(/(\d+) KB pages/)[1]) * 1024 : Number(p.intro.match(/(\d+)-byte pages/)[1]);
    const pte = Number(p.intro.match(/entry is (\d) bytes/)[1]);
    const a = Object.fromEntries(p.asks.map((x) => [x.id, x.answer]));
    assert.equal(a.pbits, 16 - Math.log2(size));
    assert.equal(a.entries, 2 ** a.pbits);
    assert.equal(a.tsize, a.entries * pte);
    const vaddr = parseInt(p.intro.match(/0x([0-9A-F]+)/)[1], 16);
    const table = Object.fromEntries(p.given[0].rows.map(([pg, frame, valid]) => [pg, { frame, valid: valid === 'yes' }]));
    const t = translate(vaddr, size, table);
    assert.equal(a.paddr, t.valid ? t.paddr : 'fault');
  }
  assert.ok(practiceCheck({ kind: 'addr', answer: 0x33882, hex: true }, '0x33882').ok);
});

test("Challenge page replacement: Bélády strings always show the anomaly, and Clock differs from FIFO and LRU", () => {
  let clockDiffers = 0, clocks = 0;
  for (const seed of SEEDS) {
    const p = makePractice('replace', seed, 'challenge');
    const refs = p.given[0].items;
    if (/twice/.test(p.intro)) {
      assert.equal(p.asks[0].answer, simulatePaging(refs, 3, 'fifo').faults);
      assert.equal(p.asks[1].answer, simulatePaging(refs, 4, 'fifo').faults);
      assert.ok(p.asks[1].answer > p.asks[0].answer, `seed ${seed}: no anomaly`);
    } else {
      const frames = Number(p.intro.match(/^(\d) frames/)[1]);
      assert.equal(p.asks[0].answer, simulatePaging(refs, frames, 'clock').faults);
      clocks++;
      if (p.asks[0].answer !== simulatePaging(refs, frames, 'fifo').faults && p.asks[0].answer !== simulatePaging(refs, frames, 'lru').faults) clockDiffers++;
    }
  }
  assert.ok(clockDiffers > clocks * 0.9, `${clockDiffers} of ${clocks}`);
  assert.equal(simulatePaging([1, 2, 3, 4, 1, 2, 5, 1, 2, 3, 4, 5], 3, 'fifo').faults, 9); // Silberschatz: 9 faults with 3 frames
  assert.equal(simulatePaging([1, 2, 3, 4, 1, 2, 5, 1, 2, 3, 4, 5], 4, 'fifo').faults, 10); // and 10 with 4
});

test('Challenge effective access time matches Silberschatz 9th ed. (TLB search 20 ns, memory 100 ns)', () => {
  assert.ok(close(eatTlbSearch(0.8, 20, 100), 140)); // 80% hit ratio → 140 ns
  assert.ok(close(eatTlbSearch(0.98, 20, 100), 122)); // 98% → 122 ns
  assert.ok(close(eatTwoLevel(0.98, 100), 104)); // two-level table: a miss costs 3 accesses
  for (const seed of SEEDS) {
    const p = makePractice('eat', seed, 'challenge');
    const h = p.asks.find((a) => a.id === 'h');
    if (h) {
      const [eps, m] = [...p.intro.matchAll(/(\d+) ns/g)].map((x) => Number(x[1]));
      const target = Number(p.intro.match(/at ([\d.]+) ns or less/)[1]);
      assert.ok(Math.abs(eatTlbSearch(h.answer / 100, eps, m) - target) < 1e-6);
    }
  }
});

test('Challenge allocation agrees with allocSimulate, merges a freed block, and policies disagree', () => {
  for (const seed of SEEDS) {
    const p = makePractice('alloc', seed, 'challenge');
    const pol = /first fit/.test(p.intro) ? 'first' : /best fit/.test(p.intro) ? 'best' : 'worst';
    const events = p.given[0].rows.map(([, txt]) => { const m = txt.match(/^(\w) (starts, (\d+) KB|exits)$/); return m[3] ? { op: 'start', name: m[1], size: Number(m[3]) } : { op: 'exit', name: m[1] }; });
    const sim = allocSimulate(allocLayout(1000, [{ name: 'OS', start: 0, size: 100 }]), events, pol);
    for (const ask of p.asks.filter((a) => a.id.startsWith('at'))) {
      const k = events.findIndex((e) => e.op === 'start' && e.name === ask.id.slice(2));
      const st = sim.steps[k];
      assert.equal(ask.answer, st.failed ? 'waits' : st.placed, `alloc c${seed} ${ask.id}`);
    }
    const holes = sim.steps[sim.steps.length - 1].mem.blocks.filter((b) => !b.name);
    assert.equal(p.asks.find((a) => a.id === 'largest').answer, Math.max(0, ...holes.map((b) => b.size)));
  }
});

test('Challenge disk: C-SCAN and C-LOOK answers and seek time agree with scheduleDisk', () => {
  for (const seed of SEEDS) {
    const p = makePractice('disk', seed, 'challenge');
    const head = Number(p.intro.match(/cylinder (\d+),/)[1]);
    const queue = p.given[0].text.split(': ')[1].split(', ').map(Number);
    const policy = /C-SCAN/.test(p.intro) ? 'cscan' : 'clook';
    const direction = /higher/.test(p.intro) ? 'up' : 'down';
    const per = Number(p.intro.match(/costs ([\d.]+) ms/)[1]);
    const res = scheduleDisk(queue, head, policy, { direction });
    assert.equal(p.asks[0].answer, res.movement);
    assert.ok(close(p.asks[1].answer, res.movement * per));
  }
});

test("Challenge banker's: four resource types, and every request fits in Available so only the safety check decides", () => {
  let grants = 0, waits = 0;
  for (const seed of SEEDS) {
    const p = makePractice('banker', seed, 'challenge');
    assert.equal(p.given[0].rows[0][1].split(' ').length, 4);
    const avail = p.given[1].text.split(': ')[1].split(' ').map(Number);
    const req = p.asks.find((a) => a.id === 'req');
    const asked = req.label.match(/requests ([\d ]+)\./)[1].trim().split(' ').map(Number);
    assert.ok(asked.every((x, i) => x <= avail[i]), `banker c${seed}`);
    if (req.answer === 'grant') grants++; else waits++;
  }
  assert.ok(grants > 20 && waits > 20, `${grants} grants, ${waits} waits`);
});
