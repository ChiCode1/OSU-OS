// Tests for Page Fault Frenzy, the memory game (src/sim/memgame.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { simulatePaging } from '../src/sim/paging.js';
import { rng } from '../src/sim/arcade.js';
import { MEM_SHIFTS, MEM_ALGOS, REAL_ALGOS, MEM_KEYS, memSetup, createPager, runPager, memScore, memRivals, memStars,
  compileMemRule, describeMemRule, memTextbookName, explainEvictions, eatNs } from '../src/sim/memgame.js';

const TEXTBOOK = [7, 0, 1, 2, 0, 3, 0, 4, 2, 3, 0, 3, 2, 1, 2, 0, 1, 7, 0, 1].map((page) => ({ page, write: false }));
const pagesOf = (refs) => refs.map((r) => r.page);

test('The game pager makes the same choices as the Chapter 2 engine (textbook string: FIFO 15, LRU 12, OPT 9)', () => {
  const expect = { fifo: 15, lru: 12, opt: 9 };
  for (const [id, n] of Object.entries(expect)) assert.equal(runPager(TEXTBOOK, 3, MEM_ALGOS[id].choose).faults, n, id);
  for (const s of MEM_SHIFTS) {
    const { refs, frames } = memSetup(s);
    for (const id of Object.keys(MEM_ALGOS)) {
      const mine = runPager(refs, frames, MEM_ALGOS[id].choose);
      const ref = simulatePaging(pagesOf(refs), frames, id);
      assert.equal(mine.faults, ref.faults, `${s.id} ${id}`);
      assert.deepEqual(mine.log.map((e) => e.evicted), ref.steps.map((x) => x.evicted), `${s.id} ${id} evictions`);
    }
  }
});

test('A player\'s choices replay through the Chapter 2 engine to the same result', () => {
  for (const s of MEM_SHIFTS) {
    const { refs, frames } = memSetup(s);
    const r = rng(5);
    const pg = runPager(refs, frames, (p) => Math.floor(r() * p.mem.length));
    const slots = pg.log.filter((e) => e.evicted !== null).map((e) => e.slot);
    let k = 0;
    const replay = simulatePaging(pagesOf(refs), frames, () => slots[k++]);
    assert.equal(replay.faults, pg.faults);
    assert.deepEqual(replay.steps.map((x) => x.evicted), pg.log.map((e) => e.evicted));
  }
});

test('Dirty pages: a write marks a page dirty, and evicting it costs a write-back', () => {
  const refs = [{ page: 1, write: true }, { page: 2, write: false }, { page: 3, write: false }, { page: 4, write: false }];
  const pg = createPager(refs, 2);
  pg.step(); pg.step();
  assert.ok(pg.dirty.has(1) && !pg.dirty.has(2));
  assert.ok(pg.needsChoice());
  pg.step(1); // evict clean page 2: no write-back
  assert.equal(pg.writebacks, 0);
  pg.step(0); // evict dirty page 1: write-back
  assert.equal(pg.writebacks, 1);
  assert.deepEqual(memScore(pg), { faults: 4, writebacks: 1, trips: 5, hits: 0 });
  const full = createPager(refs, 1); full.step();
  assert.throws(() => full.step(), /Choose a frame/); // a fault with RAM full needs a choice
});

// a player who only looks at the "Coming up" lane (the next 10 references)
const lookahead = (K) => (pg) => {
  const win = pg.refs.slice(pg.t + 1, pg.t + 1 + K).map((r) => r.page);
  const d = (p) => { const i = win.indexOf(p); return i === -1 ? Infinity : i; };
  let best = 0;
  pg.mem.forEach((p, i) => { const a = d(p), b = d(pg.mem[best]); if (a > b || (a === b && a === Infinity && !pg.dirty.has(p) && pg.dirty.has(pg.mem[best]))) best = i; });
  return best;
};

test('Hand shifts: FIFO, LRU and OPT are distinct targets, OPT is reachable from the Coming up lane, and random clicking rarely gets 3 stars', () => {
  for (const s of MEM_SHIFTS.filter((x) => x.mode === 'hand')) {
    const rv = memRivals(s), of = (id) => rv.find((r) => r.id === id).trips;
    assert.ok(of('fifo') > of('lru') && of('lru') > of('opt'), `${s.id}: targets not distinct`);
    const { refs, frames } = memSetup(s);
    assert.ok(memScore(runPager(refs, frames, lookahead(10))).trips <= of('opt'), `${s.id}: OPT not reachable with the visible lane`);
    let three = 0;
    for (let k = 0; k < 200; k++) { const r = rng(900 + k); if (memStars(memScore(runPager(refs, frames, (pg) => Math.floor(r() * pg.mem.length))), rv) === 3) three++; }
    assert.ok(three <= 5, `${s.id}: random got 3 stars ${three}/200`);
  }
});

const ALL_RULES = (() => {
  const K = Object.keys(MEM_KEYS), out = [];
  for (const a of K) { out.push([a]); for (const b of K) if (b !== a) { out.push([a, b]); for (const c of K) if (c !== a && c !== b) out.push([a, b, c]); } }
  return out;
})();

test('Rule shifts: some rule beats every real algorithm, most do not, and FIFO/LRU rules are exactly FIFO/LRU', () => {
  for (const s of MEM_SHIFTS.filter((x) => x.mode === 'rule')) {
    const { refs, frames } = memSetup(s);
    const rv = memRivals(s);
    for (const id of ['fifo', 'lru']) {
      const pg = runPager(refs, frames, compileMemRule({ keys: [id, 'clean'] })); // later keys change nothing
      assert.deepEqual(pg.log, rv.find((r) => r.id === id).pg.log, `${s.id}: rule ${id}`);
      assert.equal(memTextbookName({ keys: [id] }).id, id);
    }
    let three = 0;
    for (const keys of ALL_RULES) if (memStars(memScore(runPager(refs, frames, compileMemRule({ keys }))), rv, 'rule') === 3) three++;
    assert.ok(three >= 1, `${s.id}: no rule beats the real algorithms`);
    assert.ok(three / ALL_RULES.length <= 0.4, `${s.id}: ${three}/${ALL_RULES.length} rules get 3 stars`);
  }
});

test('Stars, descriptions and the access-time formula', () => {
  const rv = [{ id: 'fifo', trips: 20 }, { id: 'lru', trips: 15 }, { id: 'clock', trips: 16 }, { id: 'opt', trips: 10 }];
  assert.deepEqual([21, 20, 15, 10, 9].map((t) => memStars({ trips: t }, rv)), [0, 1, 2, 3, 3]);
  assert.deepEqual([21, 20, 15, 14].map((t) => memStars({ trips: t }, rv, 'rule')), [0, 1, 2, 3]);
  assert.equal(describeMemRule({ keys: ['clean', 'lru'] }), 'On a page fault with RAM full, evict the page that is clean (not written since loading), then was used longest ago.');
  assert.throws(() => compileMemRule({ keys: [] }));
  assert.ok(Math.abs(eatNs(0.001) - 8199.8) < 1e-6); // (1 − p)·200 ns + p·8 ms
  assert.ok(REAL_ALGOS.every((id) => !MEM_ALGOS[id].future) && MEM_ALGOS.opt.future);
});

test('Explaining evictions: what came back, and what the best algorithm did', () => {
  // RAM 2. Refs 1 2 3 1: at step 3, evicting page 1 brings it back at step 4; OPT evicts 2 (never used again).
  const refs = [1, 2, 3, 1].map((page) => ({ page, write: false }));
  const pg = runPager(refs, 2, () => 0); // always evict slot 0 (page 1)
  const opt = runPager(refs, 2, MEM_ALGOS.opt.choose);
  const [line] = explainEvictions(pg, { id: 'opt', pg: opt });
  assert.equal(line.text, 'At step 3, page 3 faulted and you evicted page 1. It was needed again at step 4, 1 step later, so it had to be read back in. OPT evicted page 2 at that moment, which was never used again.');
});

test('Optimal play is never blamed: playing exactly like OPT lists no costly evictions', () => {
  for (const s of MEM_SHIFTS) {
    const opt = memRivals(s).find((r) => r.id === 'opt');
    assert.deepEqual(explainEvictions(opt.pg, opt), []);
  }
});

test('Hit and fault counts are right mid-shift, not only at the end', () => {
  const { refs, frames } = memSetup(MEM_SHIFTS[0]);
  const pg = createPager(refs, frames);
  for (let i = 0; i < 5; i++) pg.step(pg.needsChoice() ? 0 : undefined);
  const s = memScore(pg);
  assert.equal(s.hits + s.faults, 5);
});
