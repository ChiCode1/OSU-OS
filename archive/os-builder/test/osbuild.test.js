// Tests for OS Builder (src/sim/osbuild.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { OB_STAGES, OB_SANDBOX, OB_QUANTA, OB_WL, OB_JOURNAL, OB_CODE, obNewBuild, obReferenceBuild, obBoot, obDeliver, obRunCpu, obSegments, obPaging,
  obIsolation, obFsTrials, obFsOutcome, obShell, obShellState, obRunStage, obStageTests, obCompile } from '../src/sim/osbuild.js';

const clone = (b) => JSON.parse(JSON.stringify(b));
const passes = (b, stage, fns) => obStageTests(b, stage, fns).every((t) => t.checks.every((c) => c.pass));

test('The reference OS boots to a shell and passes every test', () => {
  const r = obRunStage(obReferenceBuild(), OB_SANDBOX);
  assert.ok(r.boot.ok);
  assert.equal(r.boot.lines.at(-1).text, 'sh: started. Prompt ready.');
  assert.ok(r.pass, JSON.stringify(r.tests.flatMap((t) => t.checks.filter((c) => !c.pass))));
  assert.equal(new Set(r.tests.map((t) => t.stage)).size, OB_STAGES.length);
});

test('A new build fails to boot at the BIOS, blaming the bootloader', () => {
  const r = obBoot(obNewBuild(), 0);
  assert.equal(r.ok, false);
  assert.equal(r.fail.part, 'boot');
  assert.match(r.fail.title, /No bootable device/);
});

test('Boot: each bootloader mistake fails at its own point', () => {
  const good = obReferenceBuild();
  const tryBoot = (patch) => { const b = clone(good); Object.assign(b.boot, patch); return obBoot(b, 0); };
  assert.ok(tryBoot({}).ok);
  assert.match(tryBoot({ signature: false }).fail.why, /0x55 0xAA/);
  assert.match(tryBoot({ loadAt: '0x00000' }).fail.why, /interrupt table/);
  assert.match(tryBoot({ loadAt: '0x07C00' }).fail.why, /overwrote the bootloader/);
  assert.match(tryBoot({ a20: false }).fail.why, /A20/);
  assert.match(tryBoot({ pmode: false }).fail.title, /invalid opcode/);
  // every way to boot needs all four: signature, A20, protected mode, 1 MB
  let ok = 0;
  for (const signature of [false, true]) for (const a20 of [false, true]) for (const pmode of [false, true]) for (const loadAt of ['0x00000', '0x07C00', '0x100000']) if (tryBoot({ signature, a20, pmode, loadAt }).ok) ok++;
  assert.equal(ok, 1);
});

test('Interrupts: a missing handler becomes a double fault, then a triple fault', () => {
  const b = obReferenceBuild();
  assert.equal(obDeliver(b, 'timer'), null);
  b.irq.vec.timer = false;
  assert.equal(obDeliver(b, 'timer').result, 'panic'); // the #DF handler catches it
  b.irq.vec.df = false;
  assert.equal(obDeliver(b, 'timer').result, 'reset');
  b.irq.idt = false; b.irq.vec.timer = true;
  assert.equal(obDeliver(b, 'timer').result, 'reset');
  // and the boot dies on the first tick
  const r = obBoot(b, 1);
  assert.equal(r.fail.part, 'irq');
  assert.match(r.fail.title, /triple fault/);
});

test('Stage 2: each of the five events needs its own handler or system call', () => {
  const good = obReferenceBuild();
  assert.ok(passes(good, 1));
  for (const key of ['kbd', 'de', 'gp']) { const b = clone(good); b.irq.vec[key] = false; assert.equal(passes(b, 1), false, key); }
  for (const call of ['write', 'exit']) { const b = clone(good); b.irq.calls[call] = false; assert.equal(passes(b, 1), false, call); }
  const b = clone(good); b.irq.vec.de = false;
  const checks = obStageTests(b, 1)[0].checks;
  assert.equal(checks.filter((c) => !c.pass).length, 2); // the crash, and everything after it (the machine is down)
});

test('Memory: isolation needs paging and a page-fault handler', () => {
  const b = obReferenceBuild();
  assert.ok(obIsolation(b).ok);
  b.irq.vec.pf = false;
  assert.equal(obIsolation(b).part, 'irq');
  b.mem.mode = 'none';
  assert.equal(obIsolation(b).part, 'mem');
});

test('Memory: 15 pages in 12 frames thrash under every built-in policy; load control fixes it', () => {
  for (const policy of ['fifo', 'lru', 'clock']) {
    const b = obReferenceBuild(); b.mem.policy = policy;
    b.mem.maxLoaded = 3;
    const thrash = obPaging(b);
    assert.ok(thrash.faults > 250 && thrash.ticks > 20000, `${policy} ${thrash.faults}`);
    for (const m of [1, 2]) {
      b.mem.maxLoaded = m;
      const r = obPaging(b);
      assert.equal(r.faults, 15, `${policy} ${m}`); // only compulsory faults: one per page
      assert.equal(r.ticks, 1500 + 15 * 80);
    }
  }
});

test('Memory: player code that picks badly is reported, not trusted', () => {
  const b = obReferenceBuild(); b.mem.policy = 'code'; b.mem.maxLoaded = 3;
  assert.equal(obPaging(b, undefined, { chooseVictim: () => 99 }).error.part, 'mem');
  const lru = obCompile('mem', OB_CODE.mem.starter);
  const viaCode = obPaging(b, undefined, { chooseVictim: lru });
  b.mem.policy = 'lru';
  assert.equal(viaCode.faults, obPaging(b).faults); // the starter code is LRU, exactly
});

test('Scheduler: who passes the two workloads', () => {
  const result = (policy, quantum, aging = false) => { const b = obReferenceBuild(); b.sched = { policy, quantum, aging, code: '' }; return obStageTests(b, 3).map((t) => t.checks.every((c) => c.pass)); };
  assert.deepEqual(result('none', 20), [false, false]);
  for (const q of OB_QUANTA) assert.deepEqual(result('fcfs', q), [false, false]); // compiler hogs the CPU; music skips
  assert.deepEqual(result('rr', 20), [true, true]);
  assert.deepEqual(result('rr', 50), [true, true]);
  assert.deepEqual(result('rr', 200), [false, true]); // 20 ms turns: music skips
  for (const q of OB_QUANTA) assert.equal(result('priority', q)[1], false); // the backup starves without aging
  assert.deepEqual(result('priority', 20, true), [true, true]);
  assert.deepEqual(result('mlfq', 20), [true, true]);
});

test('Scheduler: CPU time adds up, and the timeline accounts for every tick', () => {
  const b = obReferenceBuild(); b.sched = { policy: 'rr', quantum: 20, aging: false, code: '' };
  const r = obRunCpu(b, OB_WL.mix);
  const segs = obSegments(r.segs);
  const total = (n) => segs.filter((s) => s.name === n).reduce((a, s) => a + s.end - s.start, 0);
  for (const p of r.procs) assert.equal(total(p.name), p.cpu, p.name);
  assert.equal(total('switch'), r.switches);
  assert.equal(r.segs.filter((x) => x !== undefined).length, r.ticks);
  const mu = r.procs.find((p) => p.name === 'music');
  assert.equal(mu.cpu, 100 * 20); // every buffer filled: 100 periods × 2 ms
});

test('Scheduler: the starter pickNext behaves like preemptive priority', () => {
  const b = obReferenceBuild(); b.sched = { policy: 'code', quantum: 20, aging: false, code: '' };
  const fn = obCompile('sched', OB_CODE.sched.starter);
  assert.ok(obStageTests(b, 3, { pickNext: fn })[0].checks.every((c) => c.pass));
  const bad = obRunCpu(b, OB_WL.mix, { pickNext: () => 'nobody' });
  assert.equal(bad.error.part, 'sched');
});

test('Drivers: polling makes the music skip; interrupts and DMA do not; DMA uses least CPU', () => {
  const run = (disk) => { const b = obReferenceBuild(); b.drv.disk = disk; return obRunCpu(b, OB_WL.copy); };
  const p = run('polling'), i = run('interrupt'), d = run('dma');
  const g = (r) => r.procs.find((x) => x.name === 'music').glitches;
  assert.ok(g(p) > 0); assert.equal(g(i), 0); assert.equal(g(d), 0);
  assert.equal(p.ioCpu, 64 * 12); assert.equal(i.ioCpu, 64 * 2); assert.equal(d.ioCpu, 4);
  for (const r of [p, i, d]) assert.ok(r.procs.find((x) => x.name === 'copy').done);
  const b = obReferenceBuild(); b.drv.keyboard = false;
  assert.equal(passes(b, 4), false);
  b.drv.keyboard = true; b.irq.vec.disk = false;
  assert.ok(obRunCpu(b, OB_WL.copy).crash);
});

test('File system: pulling the power at every moment', () => {
  const trials = (journal) => { const b = obReferenceBuild(); b.fs.journal = journal; return obFsTrials(b); };
  const none = trials('none'), careful = trials('careful'), wb = trials('writeback'), ord = trials('ordered'), full = trials('full');
  assert.equal(none.cases.length, 16); // every subset of the four writes
  assert.ok(none.corrupt > 0);
  assert.equal(careful.corrupt, 0); assert.equal(careful.leak, 2);
  assert.ok(wb.corrupt > 0); // metadata replayed before the data block landed
  for (const r of [ord, full]) { assert.equal(r.corrupt, 0); assert.equal(r.leak, 0); }
  assert.ok(full.writes > ord.writes); // data written twice
  assert.deepEqual(Object.keys(OB_JOURNAL), ['none', 'careful', 'writeback', 'ordered', 'full']);
  assert.equal(obFsOutcome(new Set(['dir'])).kind, 'corrupt');
  assert.equal(obFsOutcome(new Set(['data', 'bitmap'])).kind, 'leak');
  assert.equal(obFsOutcome(new Set(['data', 'bitmap', 'inode', 'dir'])).kind, 'saved');
});

test('Shell: commands work through system calls, and missing ones are blamed', () => {
  const b = obReferenceBuild(), st = obShellState();
  assert.equal(obShell(b, st, 'echo hi > a.txt').ok, true);
  assert.deepEqual(obShell(b, st, 'cat a.txt').out, ['hi']);
  assert.match(obShell(b, st, 'run music').out[0], /started music \(pid 2\)/);
  assert.match(obShell(b, st, 'ps').out.join('\n'), /2 +music/);
  assert.equal(obShell(b, st, 'nope').part, 'shell');
  b.irq.calls.open = false;
  const r = obShell(b, st, 'ls');
  assert.equal(r.part, 'irq'); assert.match(r.out[0], /ENOSYS/);
  b.irq.calls.open = true; b.shell.custom = { name: 'hi', code: OB_CODE.shell.starter };
  const out = obShell(b, st, 'hi', obCompile('shell', OB_CODE.shell.starter)).out;
  assert.match(out[0], /You have 2 files/);
});

test('Shell stage: the boot needs a file system, a shell, a console and read/write', () => {
  const good = obReferenceBuild();
  assert.ok(obRunStage(good, 6).pass);
  const blame = (f) => { const b = clone(good); f(b); return obBoot(b, 6).fail?.part; };
  assert.equal(blame((b) => { b.fs.type = 'none'; }), 'fs');
  assert.equal(blame((b) => { b.shell.installed = false; }), 'shell');
  assert.equal(blame((b) => { b.drv.console = false; }), 'drv');
  assert.equal(blame((b) => { b.irq.calls.read = false; }), 'irq');
  assert.equal(blame((b) => { b.drv.disk = 'none'; }), 'drv');
});

test('Each stage, built in order with only that stage\'s part right, passes its tests', () => {
  const ref = obReferenceBuild(), b = obNewBuild();
  OB_STAGES.forEach((s, i) => {
    assert.equal(obRunStage(b, i).pass, false, `${s.id} passes before its part is built`);
    b[s.part] = clone(ref[s.part]);
    assert.ok(obRunStage(b, i).pass, `${s.id} fails with its part built`);
  });
});
