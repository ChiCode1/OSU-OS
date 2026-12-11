// Starter engine for Chapter 3 (Storage): disk-arm scheduling. Pure functions, no DOM.
// Tested in test/starter-engines.test.js against the textbook example.

/**
 * Order the requests and total the head movement.
 * @param queue     cylinder numbers in arrival order, e.g. [98, 183, 37, ...]
 * @param head      starting cylinder
 * @param policy    'fcfs' | 'sstf' | 'scan' | 'look' | 'cscan' | 'clook'
 * @param opts      { direction: 'down' | 'up' (scan/look/cscan/clook), maxCylinder: 199 (scan/cscan) }
 * C-SCAN and C-LOOK serve requests in one direction only. At the end of a sweep the head returns to the far
 * end (C-SCAN: the other end of the disk; C-LOOK: the furthest request) and sweeps the same way again.
 * Rule this engine follows (books differ): the return trip counts as head movement.
 * @returns {order, path, movement}
 */
export function scheduleDisk(queue, head, policy, opts = {}) {
  const { direction = 'down', maxCylinder = 199 } = opts;
  let order;
  if (policy === 'fcfs') order = queue.slice();
  else if (policy === 'sstf') {
    // closest request next; ties go to the request that arrived first
    const left = queue.slice(); order = []; let pos = head;
    while (left.length) {
      let best = 0;
      left.forEach((c, i) => { if (Math.abs(c - pos) < Math.abs(left[best] - pos)) best = i; });
      pos = left[best]; order.push(pos); left.splice(best, 1);
    }
  } else if (policy === 'scan' || policy === 'look') {
    const below = queue.filter((c) => c <= head).sort((a, b) => b - a);
    const above = queue.filter((c) => c > head).sort((a, b) => a - b);
    order = direction === 'down' ? [...below, ...above] : [...above, ...below];
  } else if (policy === 'cscan' || policy === 'clook') {
    const up = direction !== 'down';
    const ahead = queue.filter((c) => (up ? c >= head : c <= head)).sort((a, b) => (up ? a - b : b - a));
    const behind = queue.filter((c) => (up ? c < head : c > head)).sort((a, b) => (up ? a - b : b - a));
    order = [...ahead, ...behind];
    const path = [head, ...ahead];
    if (behind.length) {
      if (policy === 'cscan') path.push(up ? maxCylinder : 0, up ? 0 : maxCylinder);
      path.push(...behind);
    }
    const movement = path.slice(1).reduce((s, c, i) => s + Math.abs(c - path[i]), 0);
    return { order, path, movement };
  } else throw new Error(`Unknown policy ${policy}`);
  // path the head actually travels: SCAN runs to the end of the disk before reversing
  const path = [head];
  if (policy === 'scan') {
    const first = direction === 'down' ? order.filter((c) => c <= head) : order.filter((c) => c > head);
    const second = direction === 'down' ? order.filter((c) => c > head) : order.filter((c) => c <= head);
    path.push(...first);
    if (second.length) path.push(direction === 'down' ? 0 : maxCylinder);
    path.push(...second);
  } else path.push(...order);
  const movement = path.slice(1).reduce((s, c, i) => s + Math.abs(c - path[i]), 0);
  return { order, path, movement };
}

/**
 * Disk-arm scheduling with requests that arrive over time.
 * Time is measured in head movement: the head moves 1 cylinder per time unit. Rules:
 *  - The head travels to one chosen target at a time. Passing over another request's cylinder does not
 *    serve it (this keeps the all-at-time-0 case identical to scheduleDisk and the textbook numbers).
 *  - The policy picks the next target when the head arrives at its target, or when it is idle and a
 *    request arrives. Requests arriving at the same instant are considered in the order given.
 *  - FCFS: earliest arrival. SSTF: nearest cylinder (ties: earliest arrival).
 *    SCAN/LOOK: nearest request at or beyond the head in the current direction; if none, LOOK reverses,
 *    SCAN first runs to the end of the disk (0 or maxCylinder), then reverses.
 * @param requests [{cyl, at}]   at = arrival time
 * @returns {served:[{cyl, at, servedAt, wait}], path:[{t, cyl}], movement, maxWait, avgWait, finishedAt}
 */
export function scheduleDiskTimed(requests, head, policy, opts = {}) {
  const { direction = 'down', maxCylinder = 199 } = opts;
  const reqs = requests.map((r, i) => ({ ...r, i, servedAt: null }));
  let t = 0, pos = head, dir = direction === 'down' ? -1 : 1, movement = 0;
  const path = [{ t: 0, cyl: head }];
  const pending = () => reqs.filter((r) => r.servedAt === null && r.at <= t);
  const left = () => reqs.some((r) => r.servedAt === null);
  const pick = () => {
    const p = pending();
    if (!p.length) return null;
    if (policy === 'fcfs') return p.slice().sort((a, b) => a.at - b.at || a.i - b.i)[0];
    if (policy === 'sstf') return p.slice().sort((a, b) => Math.abs(a.cyl - pos) - Math.abs(b.cyl - pos) || a.at - b.at || a.i - b.i)[0];
    if (policy === 'scan' || policy === 'look') {
      const ahead = (d) => p.filter((r) => (d < 0 ? r.cyl <= pos : r.cyl >= pos)).sort((a, b) => Math.abs(a.cyl - pos) - Math.abs(b.cyl - pos) || a.at - b.at || a.i - b.i)[0];
      let r = ahead(dir);
      if (r) return r;
      if (policy === 'scan') { const end = dir < 0 ? 0 : maxCylinder; if (pos !== end) return { cyl: end, sweepEnd: true }; }
      dir = -dir;
      return ahead(dir);
    }
    throw new Error(`Unknown policy ${policy}`);
  };
  let guard = 0;
  while (left()) {
    if (++guard > 100000) throw new Error('Disk simulation did not finish.');
    const target = pick();
    if (!target) { t = Math.min(...reqs.filter((r) => r.servedAt === null).map((r) => r.at)); continue; } // idle until the next arrival
    const d = Math.abs(target.cyl - pos);
    t += d; movement += d; pos = target.cyl;
    if (d) path.push({ t, cyl: pos });
    if (target.sweepEnd) { dir = -dir; continue; }
    target.servedAt = t;
  }
  const served = reqs.slice().sort((a, b) => a.servedAt - b.servedAt || a.i - b.i).map((r) => ({ cyl: r.cyl, at: r.at, servedAt: r.servedAt, wait: r.servedAt - r.at }));
  const waits = served.map((s) => s.wait);
  return { served, path, movement, maxWait: Math.max(...waits), avgWait: waits.reduce((a, b) => a + b, 0) / waits.length, finishedAt: t };
}
