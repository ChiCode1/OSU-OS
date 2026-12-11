import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runAlgorithm, ganttSegments, createSim, POLICIES, POLICY_ORDER, validateProcesses } from '../src/engine.js';

const P = (id, arrival, bursts, priority = 0) => ({ id, arrival, bursts: Array.isArray(bursts) ? bursts : [bursts], priority });
const segs = (res, core = 0) => ganttSegments(res.gantt[core]).map((s) => `${s.kind === 'idle' ? '-' : s.kind === 'switch' ? `cs:${s.pid}` : s.pid}@${s.start}-${s.end}`).join(' ');
const waits = (res) => Object.fromEntries(res.rows.map((r) => [r.id, r.waiting]));

// ---------- Textbook examples (Silberschatz, Galvin & Gagne, Operating System Concepts, ch. 5)

test('FCFS: P1=24, P2=3, P3=3 all at t=0 → average wait 17', () => {
  const r = runAlgorithm([P('P1', 0, 24), P('P2', 0, 3), P('P3', 0, 3)], {}, 'fcfs');
  assert.equal(segs(r), 'P1@0-24 P2@24-27 P3@27-30');
  assert.deepEqual(waits(r), { P1: 0, P2: 24, P3: 27 });
  assert.equal(r.metrics.avgWaiting, 17);
});

test('FCFS order P2, P3, P1 → average wait 3 (convoy effect removed)', () => {
  const r = runAlgorithm([P('P2', 0, 3), P('P3', 0, 3), P('P1', 0, 24)], {}, 'fcfs');
  assert.equal(r.metrics.avgWaiting, 3);
});

test('SJF: P1=6, P2=8, P3=7, P4=3 at t=0 → average wait 7', () => {
  const r = runAlgorithm([P('P1', 0, 6), P('P2', 0, 8), P('P3', 0, 7), P('P4', 0, 3)], {}, 'sjf');
  assert.equal(segs(r), 'P4@0-3 P1@3-9 P3@9-16 P2@16-24');
  assert.equal(r.metrics.avgWaiting, 7);
});

test('SJF with arrivals: P1(0,7) P2(2,4) P3(4,1) P4(5,4) → average wait 4', () => {
  const r = runAlgorithm([P('P1', 0, 7), P('P2', 2, 4), P('P3', 4, 1), P('P4', 5, 4)], {}, 'sjf');
  assert.equal(segs(r), 'P1@0-7 P3@7-8 P2@8-12 P4@12-16');
  assert.equal(r.metrics.avgWaiting, 4);
});

test('SRTF: P1(0,8) P2(1,4) P3(2,9) P4(3,5) → average wait 6.5', () => {
  const r = runAlgorithm([P('P1', 0, 8), P('P2', 1, 4), P('P3', 2, 9), P('P4', 3, 5)], {}, 'srtf');
  assert.equal(segs(r), 'P1@0-1 P2@1-5 P4@5-10 P1@10-17 P3@17-26');
  assert.deepEqual(waits(r), { P1: 9, P2: 0, P3: 15, P4: 2 });
  assert.equal(r.metrics.avgWaiting, 6.5);
});

test('SRTF with arrivals: P1(0,7) P2(2,4) P3(4,1) P4(5,4) → average wait 3', () => {
  const r = runAlgorithm([P('P1', 0, 7), P('P2', 2, 4), P('P3', 4, 1), P('P4', 5, 4)], {}, 'srtf');
  assert.equal(segs(r), 'P1@0-2 P2@2-4 P3@4-5 P2@5-7 P4@7-11 P1@11-16');
  assert.equal(r.metrics.avgWaiting, 3);
});

test('Round Robin q=4: P1=24, P2=3, P3=3 → average wait 17/3', () => {
  const r = runAlgorithm([P('P1', 0, 24), P('P2', 0, 3), P('P3', 0, 3)], { quantum: 4 }, 'rr');
  assert.equal(segs(r), 'P1@0-4 P2@4-7 P3@7-10 P1@10-30');
  assert.deepEqual(waits(r), { P1: 6, P2: 4, P3: 7 });
  assert.ok(Math.abs(r.metrics.avgWaiting - 17 / 3) < 1e-9);
});

test('Priority (non-preemptive): textbook five-process example → average wait 8.2', () => {
  const r = runAlgorithm([P('P1', 0, 10, 3), P('P2', 0, 1, 1), P('P3', 0, 2, 4), P('P4', 0, 1, 5), P('P5', 0, 5, 2)], {}, 'priority');
  assert.equal(segs(r), 'P2@0-1 P5@1-6 P1@6-16 P3@16-18 P4@18-19');
  assert.ok(Math.abs(r.metrics.avgWaiting - 8.2) < 1e-9);
});

// ---------- Conventions the Rules page promises

test('RR: an arrival at the instant a quantum expires is queued ahead of the expired process', () => {
  const r = runAlgorithm([P('P1', 0, 5), P('P2', 2, 2)], { quantum: 2 }, 'rr');
  assert.equal(segs(r), 'P1@0-2 P2@2-4 P1@4-7');
});

test('RR: a process alone keeps the CPU after its quantum with no extra context switch', () => {
  const r = runAlgorithm([P('P1', 0, 9)], { quantum: 2, contextSwitch: 1 }, 'rr');
  assert.equal(segs(r), 'cs:P1@0-1 P1@1-10');
  assert.equal(r.metrics.switches, 1);
});

test('Preemption needs a strictly better candidate (ties keep the running process)', () => {
  const r = runAlgorithm([P('P1', 0, 4), P('P2', 1, 3)], {}, 'srtf'); // at t=1 both have 3 left
  assert.equal(segs(r), 'P1@0-4 P2@4-7');
});

test('Lower priority number wins; ties go first-come, first-served', () => {
  const r = runAlgorithm([P('A', 0, 2, 2), P('B', 0, 2, 1), P('C', 0, 2, 2)], {}, 'priority');
  assert.equal(segs(r), 'B@0-2 A@2-4 C@4-6');
});

test('Preemptive priority preempts for a higher-priority arrival', () => {
  const r = runAlgorithm([P('Low', 0, 5, 3), P('High', 2, 2, 1)], {}, 'priority-p');
  assert.equal(segs(r), 'Low@0-2 High@2-4 Low@4-7');
});

test('Aging: a starving low-priority process overtakes a stream of high-priority arrivals', () => {
  const procs = [P('H1', 0, 2, 1), P('Old', 0, 1, 5), P('H2', 2, 2, 1), P('H3', 4, 2, 1), P('H4', 6, 2, 1)];
  assert.equal(segs(runAlgorithm(procs, {}, 'priority')), 'H1@0-2 H2@2-4 H3@4-6 H4@6-8 Old@8-9');
  // Aging every 1 unit: at t=4 Old has waited 4 → 5−4 = 1, tying H3 (just arrived, 1).
  // The tie goes to Old, which entered the queue first. H3 then ages to 0 by t=5.
  assert.equal(segs(runAlgorithm(procs, { agingEvery: 1 }, 'priority')), 'H1@0-2 H2@2-4 Old@4-5 H3@5-7 H4@7-9');
});

test('Context switch cost: switch time counts as waiting and delays the quantum', () => {
  const r = runAlgorithm([P('P1', 0, 2), P('P2', 0, 2)], { contextSwitch: 1 }, 'fcfs');
  assert.equal(segs(r), 'cs:P1@0-1 P1@1-3 cs:P2@3-4 P2@4-6');
  assert.deepEqual(waits(r), { P1: 1, P2: 4 });
  assert.equal(r.rows.find((x) => x.id === 'P2').response, 4);
  assert.equal(r.metrics.utilization, 4 / 6);
});

test('I/O: CPU runs another process while one is blocked', () => {
  const r = runAlgorithm([P('P1', 0, [3, 2, 2]), P('P2', 1, 2)], {}, 'fcfs');
  assert.equal(segs(r), 'P1@0-3 P2@3-5 P1@5-7');
  const p1 = r.rows.find((x) => x.id === 'P1');
  assert.deepEqual([p1.completion, p1.turnaround, p1.waiting, p1.response], [7, 7, 0, 0]);
  assert.equal(r.metrics.utilization, 1);
});

test('I/O return and a new arrival at the same instant queue in table order', () => {
  const r = runAlgorithm([P('A', 0, [1, 2, 1]), P('B', 0, 1), P('C', 3, 1)], {}, 'fcfs');
  // A runs 0-1, B 1-2, idle 2-3, at t=3 A returns from I/O and C arrives: A is first in the table.
  assert.equal(segs(r), 'A@0-1 B@1-2 -@2-3 A@3-4 C@4-5');
});

test('MLFQ: demotion on full quantum, preemption by a higher queue, fresh quantum after preemption', () => {
  const r = runAlgorithm([P('P1', 0, 7), P('P2', 3, 2)], { mlfqQuanta: [2, 4] }, 'mlfq');
  assert.equal(segs(r), 'P1@0-3 P2@3-5 P1@5-9');
  assert.deepEqual(waits(r), { P1: 2, P2: 0 });
});

test('MLFQ: bottom queue is first-come, first-served with no quantum', () => {
  const r = runAlgorithm([P('P1', 0, 10)], { mlfqQuanta: [1, 2] }, 'mlfq');
  assert.equal(segs(r), 'P1@0-10');
  assert.equal(r.metrics.switches, 1);
});

test('Two cores: FCFS fills both cores', () => {
  const r = runAlgorithm([P('P1', 0, 4), P('P2', 0, 2), P('P3', 0, 3)], { cores: 2 }, 'fcfs');
  assert.equal(segs(r, 0), 'P1@0-4 -@4-5');
  assert.equal(segs(r, 1), 'P2@0-2 P3@2-5');
  assert.equal(r.metrics.utilization, 9 / 10);
});

test('Two cores: SRTF preempts the core running the longest job', () => {
  const r = runAlgorithm([P('A', 0, 6), P('B', 0, 3), P('C', 1, 1)], { cores: 2 }, 'srtf');
  // At t=0 the best candidate (B, 3) takes CPU 0 and A (6) takes CPU 1.
  // At t=1 C (1) beats A (5 left), so A is preempted, not B (2 left).
  assert.equal(segs(r, 0), 'B@0-3 -@3-7');
  assert.equal(segs(r, 1), 'A@0-1 C@1-2 A@2-7');
});

// ---------- Properties that must hold for every algorithm on any workload

function rand(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32); }
function randomWorkload(seed) {
  const r = rand(seed);
  const n = 2 + Math.floor(r() * 6);
  return Array.from({ length: n }, (_, i) => {
    const k = Math.floor(r() * 3); // 0..2 I/O bursts
    const bursts = [];
    for (let j = 0; j < 2 * k + 1; j++) bursts.push(1 + Math.floor(r() * (j % 2 ? 5 : 8)));
    return P(`P${i + 1}`, Math.floor(r() * 10), bursts, 1 + Math.floor(r() * 5));
  });
}

test('Invariants hold for all algorithms on 300 random workloads', () => {
  for (let seed = 1; seed <= 300; seed++) {
    const procs = randomWorkload(seed);
    const cfg = { cores: 1 + (seed % 3 === 0 ? 1 : 0), contextSwitch: seed % 4 === 0 ? 1 : 0, quantum: 1 + (seed % 4), mlfqQuanta: [2, 4], agingEvery: seed % 5 === 0 ? 3 : null };
    for (const id of POLICY_ORDER) {
      const res = runAlgorithm(procs, cfg, id);
      const ctx = `seed ${seed}, ${id}`;
      for (const row of res.rows) {
        const p = procs.find((x) => x.id === row.id);
        // waiting = time ready + time being switched in
        assert.equal(row.waiting, row.readyTicks + row.switchTicks, `${ctx}: waiting accounting for ${row.id}`);
        assert.ok(row.waiting >= 0 && row.response >= 0, `${ctx}: negative time`);
        assert.ok(row.firstRun >= p.arrival, `${ctx}: ran before arrival`);
        // the Gantt chart shows exactly the CPU time the process needs
        const ran = res.gantt.flat().filter((g) => g && g.pid === row.id && g.kind === 'run').length;
        assert.equal(ran, row.cpu, `${ctx}: CPU time for ${row.id}`);
      }
      // no process on two cores at once
      const T = res.gantt[0].length;
      for (let t = 0; t < T; t++) {
        const ids = res.gantt.map((g) => g[t]).filter(Boolean).map((g) => g.pid);
        assert.equal(new Set(ids).size, ids.length, `${ctx}: process on two cores at t=${t}`);
      }
      // work-conserving: a core is never idle while a process waits in the ready queue
      res.snapshots.forEach((s) => {
        if (s.ready.length) assert.ok(s.cores.every((c) => c.pid !== null), `${ctx}: idle core with ready work at t=${s.time}`);
      });
      // non-preemptive policies run each CPU burst without interruption
      if (id === 'fcfs' || id === 'sjf' || id === 'priority') {
        for (const row of res.rows) {
          const p = procs.find((x) => x.id === row.id);
          const pieces = res.gantt.map((g) => ganttSegments(g).filter((s) => s.pid === row.id && s.kind === 'run')).flat();
          assert.equal(pieces.length, (p.bursts.length + 1) / 2, `${ctx}: ${row.id} was interrupted`);
        }
      }
    }
  }
});

function permutations(a) { return a.length <= 1 ? [a] : a.flatMap((x, i) => permutations([...a.slice(0, i), ...a.slice(i + 1)]).map((r) => [x, ...r])); }

test('SJF is optimal: no order of jobs arriving together has a lower average wait', () => {
  for (let seed = 1; seed <= 40; seed++) {
    const r = rand(seed);
    const procs = Array.from({ length: 5 }, (_, i) => P(`P${i + 1}`, 0, 1 + Math.floor(r() * 12)));
    const sjf = runAlgorithm(procs, {}, 'sjf').metrics.avgWaiting;
    let best = Infinity;
    for (const order of permutations(procs)) best = Math.min(best, runAlgorithm(order, {}, 'fcfs').metrics.avgWaiting);
    assert.equal(sjf, best, `seed ${seed}`);
  }
});

test('Player and algorithm share one engine: replaying SRTF choices by hand gives identical results', () => {
  const procs = [P('P1', 0, 8), P('P2', 1, 4), P('P3', 2, 9), P('P4', 3, 5)];
  const auto = runAlgorithm(procs, {}, 'srtf');
  const sim = createSim(procs, {}, { id: 'player', preemptive: true });
  // drive the manual sim with the SRTF decisions recorded in the trace
  const byTime = new Map(auto.trace.map((t) => [t.time, t.decisions]));
  while (!(sim.beginBoundary(), sim.isDone())) {
    for (const d of byTime.get(sim.time) || []) d.kind === 'preempt' ? sim.preempt(d.core) : sim.dispatch(d.core, d.pid);
    sim.tick();
  }
  const mine = runAlgorithmLike(sim);
  assert.deepEqual(mine, auto.rows.map((r) => [r.id, r.completion, r.waiting]));
});
function runAlgorithmLike(sim) { return sim.procs.map((p) => [p.id, p.completion, p.completion - p.arrival - p.cpuTotal - p.ioTotal]); }

test('Minimum run: after a context switch a process runs 1 unit before it can be preempted', () => {
  const r = runAlgorithm([P('P1', 0, 5), P('P2', 1, 1)], { contextSwitch: 1 }, 'srtf');
  assert.equal(segs(r), 'cs:P1@0-1 P1@1-2 cs:P2@2-3 P2@3-4 cs:P1@4-5 P1@5-9');
});

test('No livelock: preemptive priority with aging and switch cost always finishes', () => {
  const rep = (pairs, n, last) => { const a = []; for (let i = 0; i < n; i++) a.push(...pairs); a.push(last); return a; };
  const procs = [P('A', 0, rep([1, 3], 10, 1), 1), P('B', 2, rep([1, 5], 6, 1), 1), P('C', 1, 18, 1), P('D', 0, [3, 2, 3, 2, 3, 2, 3], 1)];
  for (const agingEvery of [1, 2, 3]) {
    const r = runAlgorithm(procs, { contextSwitch: 1, agingEvery }, 'priority-p', 2000);
    assert.ok(r.metrics.makespan < 2000);
  }
});

test('Burst latency: time from ready to first execution, recorded once per CPU burst', () => {
  const rr = runAlgorithm([P('P1', 0, 24), P('P2', 0, 3), P('P3', 0, 3)], { quantum: 4 }, 'rr');
  // P1's later turns after the quantum are not new bursts, so only one latency each.
  assert.deepEqual(rr.rows.map((r) => r.latencies), [[0], [4], [7]]);
  const io = runAlgorithm([P('P1', 0, [3, 2, 2]), P('P2', 1, 2)], {}, 'fcfs');
  assert.deepEqual(io.rows.map((r) => r.latencies), [[0, 0], [2]]);
  const cs = runAlgorithm([P('P1', 0, 2), P('P2', 0, 2)], { contextSwitch: 1 }, 'fcfs');
  assert.deepEqual(cs.rows.map((r) => r.latencies), [[1], [4]]); // switch time counts as latency
  // every algorithm records exactly one latency per CPU burst, and the first equals the response time
  for (const id of POLICY_ORDER) {
    const r = runAlgorithm(randomWorkload(7), { quantum: 2, mlfqQuanta: [2, 4] }, id);
    for (const row of r.rows) {
      const procs = randomWorkload(7).find((x) => x.id === row.id);
      assert.equal(row.latencies.length, (procs.bursts.length + 1) / 2, `${id} ${row.id}`);
      assert.equal(row.latencies[0], row.response, `${id} ${row.id}`);
    }
  }
});

test('Validation catches bad process tables', () => {
  assert.equal(validateProcesses([P('A', 0, 3)]).length, 0);
  assert.ok(validateProcesses([P('A', 0, [3, 2])]).length > 0); // must end with CPU
  assert.ok(validateProcesses([P('A', 0, 3), P('A', 1, 2)]).length > 0); // duplicate
  assert.ok(validateProcesses([P('A', -1, 3)]).length > 0);
  assert.ok(validateProcesses([P('A', 0, [0])]).length > 0);
});

test('Every policy has the fields the UI relies on', () => {
  for (const id of POLICY_ORDER) {
    const p = POLICIES[id];
    for (const f of ['id', 'name', 'full', 'keyLabel', 'key', 'keyText', 'blurb']) assert.ok(p[f] !== undefined, `${id}.${f}`);
  }
});
