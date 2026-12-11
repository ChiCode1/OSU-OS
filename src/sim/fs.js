// Engines for Chapter 3 (Storage): path lookup and crash consistency. Pure, no DOM.
// Tested in test/storage.test.js.

/**
 * The disk reads needed to find a file's inode by walking its path, Unix style.
 * Each directory costs two reads (its inode, then its data block holding the entries), and the file's own
 * inode costs one more. Anything in `cache` (keys like "inode:/home" or "dir:/home") needs no disk read.
 * Simplifications: each directory fits in one data block; the root inode's location is known in advance.
 * @returns {reads:[{kind:'inode'|'dir', of:path, cached:boolean}], diskReads:number}
 */
export function lookupReads(path, cache = new Set()) {
  const parts = path.split('/').filter(Boolean);
  const reads = [];
  let cur = '/';
  const add = (kind, of) => reads.push({ kind, of, cached: cache.has(`${kind}:${of}`) });
  for (const name of parts) {
    add('inode', cur); // the directory's inode says where its entries live
    add('dir', cur); // its data block lists names → inode numbers
    cur = cur === '/' ? `/${name}` : `${cur}/${name}`;
  }
  add('inode', cur); // finally the file's own inode
  return { reads, diskReads: reads.filter((r) => !r.cached).length };
}

// ---- crash consistency: appending one block to a file takes three separate writes
export const APPEND_WRITES = {
  data: 'Write the new data into block 7',
  bitmap: 'Mark block 7 as used in the free-block bitmap',
  inode: 'Point the file\'s inode at block 7 and update its size',
};

/**
 * What the file system looks like if the power fails after the first `done` writes of `order`.
 * @returns {done:[...], severity:'ok'|'harmless'|'danger', problems:[string], summary:string}
 */
export function afterCrash(order, done) {
  const w = new Set(order.slice(0, done));
  const data = w.has('data'), bitmap = w.has('bitmap'), inode = w.has('inode');
  const problems = [];
  if (inode && !data) problems.push({ sev: 'danger', text: 'The file now includes block 7, but the new data never got there, so it shows whatever garbage was in that block.' });
  if (inode && !bitmap) problems.push({ sev: 'danger', text: 'The file uses block 7, but the bitmap still says it is free. The next file that grows could be handed the same block, and two files would overwrite each other.' });
  if (bitmap && !inode) problems.push({ sev: 'harmless', text: 'Block 7 is marked used, but no file points to it. That space is leaked until a checker (fsck) reclaims it.' });
  if (data && !inode && !bitmap) problems.push({ sev: 'harmless', text: 'The data was written to a free block that nothing points to. The append is lost, but nothing is broken.' });
  let summary;
  if (done === 0) summary = 'Nothing was written. The file is unchanged; the append is simply lost.';
  else if (data && bitmap && inode) summary = 'All three writes finished. The append is complete and consistent.';
  else summary = problems.map((p) => p.text).join(' ');
  const severity = problems.some((p) => p.sev === 'danger') ? 'danger' : problems.length ? 'harmless' : 'ok';
  return { done: order.slice(0, done), severity, problems: problems.map((p) => p.text), summary };
}

/** Every crash point for an order, plus the worst outcome. */
export function evaluateOrder(order) {
  const points = [0, 1, 2, 3].map((n) => afterCrash(order, n));
  const rank = { ok: 0, harmless: 1, danger: 2 };
  const worst = points.reduce((w, p) => (rank[p.severity] > rank[w] ? p.severity : w), 'ok');
  return { points, worst };
}

// ---- journaling: the same append, protected by a write-ahead log (full data journaling)
export const JOURNAL_STEPS = [
  'Write the new data, bitmap and inode into the journal',
  'Write a commit record to the journal',
  'Checkpoint: write the data to block 7',
  'Checkpoint: write the bitmap',
  'Checkpoint: write the inode',
  'Clear the journal entry',
];

/**
 * Crash after `done` journal steps, then run recovery.
 * Recovery: a committed transaction in the journal is replayed (all three writes again, which is safe to
 * repeat); an uncommitted one is thrown away. The real locations are then checked like afterCrash.
 */
export function journalCrash(done) {
  const committed = done >= 2, cleared = done >= 6;
  const real = new Set();
  if (done >= 3) real.add('data');
  if (done >= 4) real.add('bitmap');
  if (done >= 5) real.add('inode');
  let action;
  if (committed && !cleared) { action = 'The journal holds a committed transaction, so recovery replays all three writes.'; ['data', 'bitmap', 'inode'].forEach((x) => real.add(x)); }
  else if (!committed && done >= 1) action = 'The journal holds a transaction with no commit record, so recovery throws it away.';
  else action = 'The journal is empty, so there is nothing to recover.';
  const order = ['data', 'bitmap', 'inode'].filter((x) => real.has(x));
  const result = afterCrash(['data', 'bitmap', 'inode'].filter((x) => real.has(x)).concat(['data', 'bitmap', 'inode'].filter((x) => !real.has(x))), order.length);
  return { done, committed, action, after: result };
}
