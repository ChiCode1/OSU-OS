// Rail Yard: concurrency as a train set. Pure rules, no DOM. Tested in test/rail.test.js.
//
// Trains are threads. Track sections are shared resources. A section with room for one train is a critical
// section. Two ways to protect it:
//   manual signals (level 1): you open and close them; nothing stops you letting two trains in (a race: crash)
//   block signals (level 2): a train may enter a section only if it has room, like taking a lock; a train
//     keeps its section while it waits for the next one (hold and wait), so trains can jam in a ring (deadlock)
// Trains are points that move along their route at a fixed speed; a train occupies the section its front is in.

// ---------------------------------------------------------------- geometry
export const GAP = 70; // following distance between trains on the same track
const dist = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
export const pathLength = (pts) => pts.slice(1).reduce((s, p, i) => s + dist(pts[i], p), 0);
/** Point at distance d along a polyline. */
export function pointAt(pts, d) {
  for (let i = 1; i < pts.length; i++) {
    const seg = dist(pts[i - 1], pts[i]);
    if (d <= seg || i === pts.length - 1) {
      const f = seg ? Math.min(1, Math.max(0, d / seg)) : 0;
      return { x: pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * f, y: pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * f, angle: Math.atan2(pts[i][1] - pts[i - 1][1], pts[i][0] - pts[i - 1][0]) };
    }
    d -= seg;
  }
  return { x: pts[0][0], y: pts[0][1], angle: 0 };
}
/** A train's route as one list of steps: {sec, pts (in travel direction), len}. */
function routeOf(level, route) {
  return route.map(({ sec, rev }) => {
    const pts = rev ? [...level.sections[sec].pts].reverse() : level.sections[sec].pts;
    return { sec, pts, len: pathLength(pts) };
  });
}

// ---------------------------------------------------------------- the levels
export const RAIL_LEVELS = [
  {
    id: 'r1', title: 'The Bridge', kind: 'live', speed: 130, wait2: 16, wait3: 9,
    intro: 'Trains come from both sides, and the bridge has room for one. Tap a signal to switch it between red and green. A train stops at a red signal. Get every train across. Two on the bridge at once and they crash.',
    sections: {
      wIn: { pts: [[20, 90], [200, 90], [330, 180]], cap: Infinity },
      bridge: { pts: [[330, 180], [570, 180]], cap: 1, manual: true, label: 'bridge: one train at a time' },
      eOut: { pts: [[570, 180], [700, 90], [880, 90]], cap: Infinity },
      eIn: { pts: [[880, 270], [700, 270], [570, 180]], cap: Infinity },
      wOut: { pts: [[330, 180], [200, 270], [20, 270]], cap: Infinity },
    },
    // signals sit at the end of a section, guarding the entry to the next one
    signals: { west: { before: 'bridge', from: 'wIn', at: [300, 150] }, east: { before: 'bridge', from: 'eIn', at: [600, 210] } },
    routes: { E: [{ sec: 'wIn' }, { sec: 'bridge' }, { sec: 'eOut' }], W: [{ sec: 'eIn' }, { sec: 'bridge', rev: true }, { sec: 'wOut' }] },
    // when each train enters the map, and which way it goes
    schedule: [[0, 'E'], [1, 'W'], [4.5, 'E'], [5, 'W'], [7.5, 'W'], [10, 'E'], [10.5, 'W'], [13.5, 'E'], [14.5, 'E'], [16, 'W']],
    lesson: 'The bridge is a critical section: code that only one thread may run at a time. The signals were your lock, worked by hand. A moment\'s slip, two greens at once, and two trains were inside together: a race condition. Real programs use a lock (a mutex) that lets exactly one thread in and makes the others wait, every single time.',
  },
  {
    id: 'r2', title: 'The Passing Loop', kind: 'plan', speed: 100, target2: 15.5, target3: 14.1,
    intro: 'Four trains share a single line with one passing loop in the middle. Block signals keep every section to one train, like a lock. But a train keeps its section while it waits for the next one. Set when each train leaves, press Go, and see whether your timetable flows or jams.',
    sections: {
      S1: { pts: [[130, 180], [350, 180]], cap: 1, label: 'single track' },
      Le: { pts: [[350, 180], [395, 120], [505, 120], [550, 180]], cap: 1, label: 'loop (eastbound)' },
      Lw: { pts: [[550, 180], [505, 240], [395, 240], [350, 180]], cap: 1, label: 'loop (westbound)' },
      S2: { pts: [[550, 180], [770, 180]], cap: 1, label: 'single track' },
    },
    stations: { West: [130, 180], East: [770, 180] },
    routes: { E: [{ sec: 'S1' }, { sec: 'Le' }, { sec: 'S2' }], W: [{ sec: 'S2', rev: true }, { sec: 'Lw' }, { sec: 'S1', rev: true }] },
    trains: [{ id: 'E1', route: 'E' }, { id: 'E2', route: 'E' }, { id: 'W1', route: 'W' }, { id: 'W2', route: 'W' }],
    defaultPlan: { E1: 0, E2: 1, W1: 0, W2: 1 },
    maxDelay: 12,
    lesson: 'A deadlock is a circle of waiting: each train holds one section and waits for the next, which another train holds. All four conditions were there: one train per section (mutual exclusion), holding a section while waiting (hold and wait), no way to take a section away (no preemption), and a ring of waits (circular wait). Your timetable broke the circle by making sure it could never close. Operating systems do the same by ordering how locks are taken.',
  },
];

// ---------------------------------------------------------------- simulation
/** Start a level. For a plan level, plan = {trainId: departure seconds}. */
export function railInit(level, plan = {}) {
  const trains = level.kind === 'live'
    ? level.schedule.map(([at, route], i) => ({ id: `${route}${i + 1}`, routeName: route, depart: at }))
    : level.trains.map((t) => ({ id: t.id, routeName: t.route, depart: plan[t.id] ?? level.defaultPlan[t.id] }));
  return {
    t: 0, signals: Object.fromEntries(Object.keys(level.signals || {}).map((k) => [k, false])),
    trains: trains.map((t) => ({ ...t, route: routeOf(level, level.routes[t.routeName]), step: -1, pos: 0, state: 'scheduled', waited: 0, arrived: null })),
    crash: null, deadlock: null, lastMove: 0,
  };
}
const occupants = (s, sec) => s.trains.filter((t) => t.state !== 'scheduled' && t.state !== 'arrived' && t.step >= 0 && t.route[t.step].sec === sec);
/** Signal that guards the move from `from` into `into`, if any. */
const signalFor = (level, from, into) => Object.entries(level.signals || {}).find(([, g]) => g.before === into && g.from === from);

/** May train tr move into the next step of its route right now? */
function mayEnter(level, s, tr) {
  const nextStep = tr.route[tr.step + 1];
  if (!nextStep) return true; // leaving the map
  const sec = level.sections[nextStep.sec];
  const curSec = tr.step >= 0 ? tr.route[tr.step].sec : null;
  const sig = signalFor(level, curSec, nextStep.sec);
  if (sig) return !!s.signals[sig[0]]; // a manual signal: only its colour matters
  if (sec.manual) return true;
  return occupants(s, nextStep.sec).length < sec.cap; // block signal: enter only if there is room
}

/** Advance the simulation by dt seconds. Returns the same state object, updated. */
export function railStep(level, s, dt) {
  if (s.crash || s.deadlock || railDone(s)) return s;
  s.t += dt;
  let moved = false;
  for (const tr of s.trains) {
    if (tr.state === 'arrived') continue;
    if (tr.state === 'scheduled') {
      if (s.t < tr.depart) continue;
      if (level.kind === 'plan' && !mayEnter(level, s, tr)) { tr.waiting = true; continue; } // wait at the station
      tr.state = 'moving'; tr.step = 0; tr.pos = 0; moved = true;
      continue;
    }
    let d = level.speed * dt;
    while (d > 0) {
      const step = tr.route[tr.step];
      // keep a following distance behind the train ahead in the same section
      const ahead = s.trains.filter((o) => o !== tr && o.state !== 'scheduled' && o.state !== 'arrived' && o.step >= 0 && o.route[o.step].sec === step.sec && o.route[o.step].pts === step.pts && o.pos > tr.pos);
      const limit = ahead.length ? Math.min(...ahead.map((o) => o.pos)) - GAP : step.len;
      const room = Math.max(0, limit - tr.pos);
      if (limit < step.len) { const go = Math.min(d, room); tr.pos += go; if (go > 0) { moved = true; tr.state = 'moving'; } else { tr.state = 'stopped'; tr.waited += dt; } break; }
      if (d < room) { tr.pos += d; moved = true; tr.state = 'moving'; break; }
      // reached the end of the current section
      tr.pos = step.len; d -= room;
      if (!mayEnter(level, s, tr)) { tr.state = 'stopped'; tr.waited += dt; break; }
      if (tr.step + 1 >= tr.route.length) { tr.state = 'arrived'; tr.arrived = s.t; moved = true; break; }
      tr.step++; tr.pos = 0; moved = true; tr.state = 'moving';
    }
  }
  if (moved) s.lastMove = s.t;
  // a crash: more trains in an unguarded section than it has room for
  for (const [id, sec] of Object.entries(level.sections)) {
    const occ = sec.manual ? occupants(s, id) : [];
    if (occ.length > sec.cap) {
      // the rule is broken the moment two are inside; trains coming opposite ways actually hit when they meet
      const opposite = occ.some((t) => t.route[t.step].pts !== occ[0].route[occ[0].step].pts);
      const len = pathLength(sec.pts);
      const met = !opposite || occ.filter((t) => t.route[t.step].pts === occ[0].route[occ[0].step].pts).reduce((m, t) => Math.max(m, t.pos), 0)
        + occ.filter((t) => t.route[t.step].pts !== occ[0].route[occ[0].step].pts).reduce((m, t) => Math.max(m, t.pos), 0) >= len - 44;
      if (met) { s.crash = { sec: id, at: s.t, trains: occ.map((t) => t.id), meet: opposite }; return s; }
    }
  }
  // a deadlock: trains are waiting, nobody can move, and nothing will change (all departures are due)
  const live = s.trains.filter((t) => t.state !== 'arrived');
  if (level.kind === 'plan' && live.length && s.t - s.lastMove > 0.5 && live.every((t) => t.state === 'stopped' || (t.state === 'scheduled' && s.t >= t.depart))) {
    s.deadlock = { at: s.t, trains: live.map((t) => t.id), cycle: waitCycle(level, s) };
  }
  return s;
}
export const railDone = (s) => s.trains.every((t) => t.state === 'arrived');

/** Who is each stuck train waiting for? Returns the cycle of train ids, if there is one. */
export function waitCycle(level, s) {
  const waitsFor = {};
  for (const t of s.trains) {
    if (t.state === 'arrived') continue;
    const next = t.route[t.step + 1];
    if (!next) continue;
    const holder = occupants(s, next.sec).find((o) => o !== t);
    if (holder) waitsFor[t.id] = holder.id;
  }
  for (const start of Object.keys(waitsFor)) {
    const seen = [start];
    let cur = waitsFor[start];
    while (cur && !seen.includes(cur)) { seen.push(cur); cur = waitsFor[cur]; }
    if (cur === start) return seen;
  }
  return [];
}

/** Run a plan level to the end (for the result and for the tests). */
export function runPlan(level, plan, dt = 0.05, limit = 120) {
  const s = railInit(level, plan);
  while (!s.crash && !s.deadlock && !railDone(s) && s.t < limit) railStep(level, s, dt);
  return { s, finish: railDone(s) ? Math.max(...s.trains.map((t) => t.arrived)) : null };
}

/** Stars for a plan level: no deadlock = 1, finish by target2 = 2, by target3 = 3. */
export function planStars(level, result) {
  if (result.finish == null) return 0;
  return result.finish <= level.target3 + 1e-9 ? 3 : result.finish <= level.target2 + 1e-9 ? 2 : 1;
}
/** Stars for the live level: everyone across without a crash = 1; little waiting = 2; very little = 3. */
export function liveStars(level, s) {
  if (s.crash || !railDone(s)) return 0;
  const waited = s.trains.reduce((a, t) => a + t.waited, 0);
  return waited <= level.wait3 ? 3 : waited <= level.wait2 ? 2 : 1;
}
export const totalWait = (s) => s.trains.reduce((a, t) => a + t.waited, 0);
