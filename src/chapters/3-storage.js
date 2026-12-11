// Chapter 3 — Storage: how a pile of numbered blocks becomes files and folders.
// Scenes: blocks and layout, inodes, path lookup, HDD vs SSD, crash consistency.
// Activities: move the disk arm by hand, the elevator (starvation), write ordering, journaling.
// Every number shown comes from src/sim/disk.js or src/sim/fs.js, tested in test/storage.test.js and
// test/starter-engines.test.js. Runs in its own block scope (see build.mjs).

// ------------------------------------------------------------------ shared data
const QUEUE = [98, 183, 37, 122, 14, 124, 65, 67]; // Silberschatz, ch. 11
const HEAD = 53, MAXCYL = 199;
// Elevator scenario: a backup wants cylinder 20 while a busy app keeps asking for cylinders near 100.
const NEAR = [104, 96, 112, 99, 108, 93, 117, 102, 110, 95, 121, 105, 98, 114, 101, 109, 94, 119, 103, 111];
const STREAM = [{ cyl: 20, at: 0, far: true }, { cyl: 106, at: 0 }, { cyl: 97, at: 0 }, ...NEAR.map((c, i) => ({ cyl: c, at: 3 + i * 6 }))];
const ELEV_HEAD = 100;
const DISK_NAMES = { fcfs: 'FCFS (first come, first served)', sstf: 'SSTF (shortest seek first)', scan: 'SCAN (sweep to the edge, then back)', look: 'LOOK (sweep, turn at the last request)' };
const ORDERS = [['data', 'bitmap', 'inode'], ['data', 'inode', 'bitmap'], ['bitmap', 'data', 'inode'], ['bitmap', 'inode', 'data'], ['inode', 'data', 'bitmap'], ['inode', 'bitmap', 'data']];
const SHORT = { data: 'data', bitmap: 'bitmap', inode: 'inode' };
const pt = (x, y) => ({ left: `${(x / 800) * 100}%`, top: `${(y / 320) * 100}%` });
const place = (el, x, y) => Object.assign(el.style, pt(x, y));
const LOOK = lookupReads('/home/sam/notes.txt');
const LOOK_WARM = lookupReads('/home/sam/notes.txt', new Set(LOOK.reads.map((r) => `${r.kind}:${r.of}`)));

// ------------------------------------------------------------------ scenes
const SCENES = [
  {
    id: 'blocks', title: 'A disk is just numbered blocks',
    steps: [
      'To the hardware, a disk is one long row of numbered blocks, often 4 KB each. There are no names, no folders, no files. Just "read block 9" and "write block 14".',
      'A file system is a data structure built on top of those blocks. It sets aside areas: a superblock describing the whole file system, bitmaps recording which blocks are free, a table of inodes, and the data blocks themselves.',
      'A file is an inode (a small record about the file) plus the data blocks it points to. Those blocks can be scattered anywhere on the disk.',
    ],
    build(stage) {
      const role = (b) => (b === 0 ? 'sb' : b <= 2 ? 'bm' : b <= 7 ? 'it' : 'db');
      const fileBlocks = [9, 14, 22];
      stage.innerHTML = `<div class="blk-grid">${Array.from({ length: 32 }, (_, b) => `<div class="blk ${role(b)}${fileBlocks.includes(b) ? ' file' : ''}${b === 4 ? ' ino' : ''}"><span>${b}</span></div>`).join('')}</div>
        <div class="blk-legend"><span class="sb">superblock</span><span class="bm">free-space bitmaps</span><span class="it">inode table</span><span class="db">data blocks</span></div>`;
      let last = 0;
      const blk = (b) => stage.querySelectorAll('.blk')[b];
      return { step(i) {
        stage.classList.toggle('blk-roles', i >= 1);
        stage.classList.toggle('blk-file', i >= 2);
        // the inode (block 4) points at the file's scattered data blocks: one pointer chip flies to each
        if (i === 2 && last < 2) fileBlocks.forEach((b, n) => flyChip(stage, '→', blk(4), blk(b), { delay: 250 + n * 300, onArrive: () => ping(blk(b)) }));
        last = i;
      } };
    },
  },
  {
    id: 'inode', title: 'Inside an inode',
    steps: [
      'An inode holds everything about a file except its name: its size, owner, permissions, timestamps, and where its data is.',
      'For a small file, the inode points straight at its data blocks. A classic Unix inode has 12 direct pointers, enough for 12 × 4 KB = 48 KB.',
      'A bigger file needs more pointers than fit in the inode. So one pointer leads to an indirect block, a whole block full of pointers: 1024 more blocks, or 4 MB.',
      'Even bigger files use a double-indirect pointer (a block of pointers to blocks of pointers: 4 GB) and a triple-indirect one (4 TB). Small files stay fast, and huge files are still possible.',
    ],
    build(stage) {
      stage.innerHTML = `<svg viewBox="0 0 800 320" class="scene-svg" role="img" aria-label="An inode with direct and indirect pointers">
        <g><rect x="30" y="20" width="230" height="280" rx="8"/><text x="145" y="46">inode 4</text>
          ${[['size', '7 KB'], ['owner', 'sam'], ['mode', 'rw-r--r--'], ['modified', 'today']].map(([k, v], i) => `<text x="45" y="${78 + i * 24}" class="k">${k}</text><text x="245" y="${78 + i * 24}" class="v">${v}</text>`).join('')}
          <g class="fade s32-dir"><text x="45" y="190" class="k">direct ×12</text>${Array.from({ length: 12 }, (_, i) => `<rect class="ptr${i < 2 ? ' used' : ''}" x="${45 + (i % 6) * 34}" y="${200 + Math.floor(i / 6) * 26}" width="28" height="20" rx="3"/>`).join('')}</g>
          <g class="fade s32-ind"><text x="45" y="276" class="k">indirect</text><rect class="ptr used" x="215" y="262" width="28" height="20" rx="3"/></g></g>
        <g class="fade s32-dir"><rect x="330" y="40" width="110" height="44" rx="4" class="accent"/><text x="385" y="68" class="small">block 9</text><rect x="330" y="94" width="110" height="44" rx="4" class="accent"/><text x="385" y="122" class="small">block 14</text>
          <path d="M260 215 C 300 215, 300 62, 328 62"/><path d="M260 215 C 300 215, 300 116, 328 116"/></g>
        <g class="fade s32-ind"><rect x="330" y="200" width="150" height="90" rx="6"/><text x="405" y="226" class="small">indirect block</text><text x="405" y="250" class="small">1024 pointers</text><text x="405" y="272" class="small">→ up to 4 MB more</text>
          <path d="M243 272 C 290 272, 300 245, 328 245"/></g>
        <g class="fade s32-big"><rect x="540" y="60" width="230" height="70" rx="6"/><text x="655" y="90" class="small">double indirect</text><text x="655" y="112" class="small">1024 × 1024 blocks = 4 GB</text>
          <rect x="540" y="160" width="230" height="70" rx="6"/><text x="655" y="190" class="small">triple indirect</text><text x="655" y="212" class="small">1024³ blocks = 4 TB</text></g>
      </svg>`;
      let last = 0;
      const used = () => stage.querySelectorAll('rect.ptr.used');
      return { step(i) {
        stage.querySelectorAll('.s32-dir').forEach((g) => g.classList.toggle('show', i >= 1));
        stage.querySelectorAll('.s32-ind').forEach((g) => g.classList.toggle('show', i >= 2));
        stage.querySelector('.s32-big').classList.toggle('show', i >= 3);
        // follow the pointers: from each used direct pointer to its block, then from the indirect pointer to its block
        if (i === 1 && last < 1) [[0, [385, 62]], [1, [385, 116]]].forEach(([k, to], n) => flyChip(stage, `block ${k ? 14 : 9}`, used()[k], to, { delay: 300 + n * 350 }));
        if (i === 2 && last < 2) flyChip(stage, '1024 pointers', used()[2], [405, 245], { delay: 300 });
        last = i;
      } };
    },
  },
  {
    id: 'open', title: 'Opening a file, step by step',
    steps: [
      'A program calls open("/home/sam/notes.txt"). The disk only understands block numbers, so the OS has to walk the path one name at a time.',
      'Read the root directory\'s inode to find its data, then read that data: a list of names and inode numbers. "home" is there.',
      'Do the same for /home to find "sam", and for /home/sam to find "notes.txt". Each directory costs two reads: its inode, then its list of entries.',
      `Finally, read notes.txt's own inode. That is ${LOOK.diskReads} disk reads before reading a single byte of the file.`,
      `So the OS keeps recently used inodes and directory entries cached in RAM. Open the same file again and it takes ${LOOK_WARM.diskReads} disk reads, because every step is already cached. (The Memory chapter's ideas, applied to files.)`,
    ],
    build(stage) {
      const r = LOOK.reads;
      stage.innerHTML = `<div class="open-row mono">open("<span class="seg" data-s="1">/</span><span class="seg" data-s="2">home/</span><span class="seg" data-s="2">sam/</span><span class="seg" data-s="3">notes.txt</span>")</div>
        <ol class="reads">${r.map((x, i) => `<li data-i="${i}"><span class="mono">${i + 1}</span> read ${x.kind === 'inode' ? 'inode of' : 'entries of'} <b class="mono">${x.of}</b></li>`).join('')}</ol>
        <div class="reads-count"><span class="label">Disk reads</span> <b class="mono" id="reads-n">0</b></div>`;
      const showUpTo = (n, cached) => { stage.querySelectorAll('.reads li').forEach((li) => { const i = Number(li.dataset.i); li.classList.toggle('show', i < n); li.classList.toggle('cached', cached); }); stage.querySelector('#reads-n').textContent = cached ? `${LOOK_WARM.diskReads} (all cached)` : n; };
      // Each disk read flies from the part of the path it is about to the list, and the list grows as they land.
      const segFor = [0, 0, 1, 1, 2, 2, 3]; // read index → path segment (/, home/, sam/, notes.txt)
      let shown = 0, stepId = 0;
      return { step(i) {
        const id = ++stepId, n = [0, 2, 6, 7, 7][i];
        stage.querySelectorAll('.seg').forEach((s) => s.classList.toggle('on', Number(s.dataset.s) <= i && i < 4));
        if (n > shown && i < 4) {
          showUpTo(shown, false);
          const segs = stage.querySelectorAll('.seg'), items = stage.querySelectorAll('.reads li');
          for (let r = shown; r < n; r++) {
            flyChip(stage, `read ${r + 1}`, segs[segFor[r]], items[r], { delay: (r - shown) * 450, onArrive: () => { if (id === stepId) { showUpTo(r + 1, false); ping(items[r]); } } });
          }
        } else showUpTo(n, i === 4);
        shown = n;
      } };
    },
  },
  {
    id: 'hdd-ssd', title: 'Hard drives and SSDs',
    steps: [
      'A hard drive stores data on spinning platters. To read a block, an arm must move the head to the right track (a seek), then wait for the block to spin underneath it.',
      'Seeks take milliseconds, millions of times longer than a CPU instruction. So the order the OS sends requests in matters a lot, as you will see in the activities.',
      'An SSD has no moving parts. Reads take tens of microseconds and barely depend on where the data is, so arm scheduling matters much less.',
      'But flash cannot overwrite in place. The SSD writes the new version somewhere else and marks the old page stale, then erases whole blocks later. Firmware (the flash translation layer) hides this and spreads wear evenly. TRIM lets the OS say which blocks are free, so the SSD can erase them early.',
    ],
    build(stage) {
      stage.innerHTML = `<div class="dev">
        <div class="hdd"><span class="label">Hard drive</span><div class="platter"><i class="track t1"></i><i class="track t2"></i><i class="track t3"></i></div><div class="arm"></div></div>
        <div class="ssd"><span class="label">SSD</span><div class="flash">${Array.from({ length: 24 }, (_, i) => `<i class="fp${[3, 9].includes(i) ? ' stale-c' : ''}${[16, 17].includes(i) ? ' new-c' : ''}"></i>`).join('')}</div></div></div>`;
      return { step(i) { stage.classList.toggle('dev-seek', i === 1 || i === 0); stage.classList.toggle('dev-hdd', i <= 1); stage.classList.toggle('dev-ssd', i >= 2); stage.classList.toggle('dev-ftl', i >= 3); } };
    },
  },
  {
    id: 'crash', title: 'Three writes and a power cut',
    steps: [
      'Appending one block to a file takes three separate writes: the new data into a free block, the free-block bitmap, and the file\'s inode.',
      'The disk does these one at a time, and the power can fail between any two of them.',
      'Suppose the inode was written but the bitmap was not. The file now uses block 7, but the bitmap still says block 7 is free, so another file could be handed the same block and overwrite it.',
      'Two fixes: write in a careful order, so a crash only ever loses work and never corrupts anything, or use a journal. You will try both.',
    ],
    build(stage) {
      stage.innerHTML = `<div class="cw">${['data', 'bitmap', 'inode'].map((k) => `<div class="cw-box" data-k="${k}"><span class="label">${k === 'data' ? 'block 7 (data)' : k}</span><span class="cw-state">old</span></div>`).join('')}</div>
        <div class="cw-bolt">Power fails</div>`;
      const set = (k, s) => { const b = stage.querySelector(`[data-k="${k}"]`); b.querySelector('.cw-state').textContent = s; b.classList.toggle('done', s === 'written'); };
      // writes fly from the top of the stage down into their box; a box only says "written" once its write lands
      const box = (k) => stage.querySelector(`[data-k="${k}"]`);
      let stepId = 0;
      const write = (k, delay, alive, then) => flyChip(stage, 'write', [400, 18], box(k), { delay, onArrive: () => { if (!alive()) return; set(k, 'written'); ping(box(k)); if (then) then(); } });
      return {
        step(i) {
          const id = ++stepId, alive = () => id === stepId;
          ['data', 'bitmap', 'inode'].forEach((k) => set(k, 'old'));
          stage.classList.remove('cw-crash');
          box('bitmap').classList.remove('bad-box');
          if (i === 1) write('data', 200, alive);
          // two writes land… and the power fails before the third: the bitmap never gets written
          if (i === 2) write('data', 150, alive, () => write('inode', 150, alive, () => setTimeout(() => { if (!alive()) return; stage.classList.add('cw-crash'); box('bitmap').classList.add('bad-box'); ping(box('bitmap')); }, 350)));
          if (i === 3) { set('data', 'written'); set('inode', 'written'); }
        },
      };
    },
  },
];

// ------------------------------------------------------------------ activities
const yesNo = (q, yesTest, yes = 'Yes', no = 'No') => ({ q, options: [{ label: yes, test: yesTest }, { label: no, test: (r) => !yesTest(r) }] });
const ACTS = [
  {
    id: 'd1', title: 'Move the disk arm', kind: 'arm',
    situation: `Eight read requests are waiting for a hard drive. The head is at cylinder ${HEAD} (of 0–${MAXCYL}). Every cylinder the head crosses costs time, so the order you serve them in matters.`,
    task: 'Click the requests in the order you want to serve them. Keep total head movement low.',
    goals: [{ kind: 'moveAtMost', max: 236, label: 'Total movement of 236 or less' }, { kind: 'moveAtMost', max: 208, label: 'Reach the best possible: 208' }],
    nudges: { 236: 'Try always going to the closest request next.', 208: 'Going to the closest request still zigzags. Finish everything on one side of the head before turning around, like an elevator.' },
    lesson: 'Going to the closest request first (SSTF) gets 236. Sweeping one way and then the other (LOOK, the elevator algorithm) gets 208, the best possible here. Serving requests in arrival order (FCFS) costs 640.',
  },
  {
    id: 'd2', title: 'The elevator', kind: 'elevator',
    situation: 'A backup asks for cylinder 20 while a busy app keeps asking for cylinders near 100, a new request every few moments. The head is at 100, moving up.',
    task: 'Choose a scheduling algorithm. Keep the total head movement low, and do not leave any request waiting forever.',
    predict: yesNo('With this algorithm, will any request wait more than 200 time units?', (r) => r.maxWait > 200),
    goals: [{ kind: 'maxWait', max: 200, label: 'No request waits more than 200' }, { kind: 'movement', max: 250, label: 'Total head movement of 250 or less' }],
    nudge: 'SSTF keeps finding something closer than cylinder 20. You want an algorithm that keeps moving in one direction until there is nothing left that way, and turns around without first running to the edge of the disk.',
    lesson: 'LOOK is the elevator algorithm: it keeps going one way while there are requests ahead, then turns around. Every request gets served within about two sweeps, and the head never wanders to an empty edge of the disk. SSTF had the best average wait, but it starved the backup: new nearby requests kept jumping ahead of it.',
  },
  {
    id: 'd3', title: 'Pull the plug', kind: 'crash',
    situation: 'Appending to a file takes three writes: the data into block 7, the bitmap (marking block 7 used), and the inode (pointing the file at block 7). The power can fail between any two.',
    task: 'Choose the order of the three writes. We will cut the power at every possible moment and check the damage.',
    predict: yesNo('With this order, can a power failure ever corrupt the file system?', (r) => r.worst === 'danger'),
    goals: [{ kind: 'safe', label: 'Find an order where no crash corrupts anything' }],
    nudge: 'Pointing the inode at block 7 is what makes the block part of the file. What should already be true before anything points to block 7?',
    lesson: 'Write the inode last, after the data and the bitmap. Then a crash can only lose the append or leak a block, which a checker (fsck) can reclaim. It never leaves a file pointing at garbage or at a block that could be given away. Careful ordering like this is the idea behind "soft updates".',
  },
  {
    id: 'd4', title: 'Journaling', kind: 'journal',
    situation: 'Careful ordering gets tricky when one operation touches many blocks. Most modern file systems use a journal (a write-ahead log) instead: first write down what you are about to do, then do it.',
    task: 'Choose when the power fails. Try at least three different moments.',
    predict: yesNo('After the crash and recovery, will the file system be consistent?', (r) => r.after.severity === 'ok'),
    goals: [{ kind: 'tries', n: 3, label: 'Crash at three different moments' }],
    lesson: 'Wherever the crash happens, recovery leaves the file system consistent. If the commit record made it to the journal, recovery replays the writes; if it did not, recovery throws them away. Either the whole append happens or none of it does. The cost is writing everything twice.',
    realOS: true,
  },
];

const REAL_OS = [
  ['ext4 (Linux)', 'Journals metadata. By default it also writes file data to its final place before committing the metadata that points to it ("ordered" mode), so a crash never exposes garbage.'],
  ['NTFS (Windows)', 'Logs changes to file system metadata in a journal, so it can roll back or redo them after a crash.'],
  ['APFS, ZFS, Btrfs', 'Use copy-on-write instead: they never overwrite live data. They write new versions elsewhere, then switch a single pointer to the new version in one step.'],
  ['fsck / chkdsk', 'Checkers that scan the whole file system and repair inconsistencies. Journaling exists largely so that a crash does not require a full scan.'],
  ['I/O scheduling today', 'Linux offers several I/O schedulers (mq-deadline, BFQ, Kyber, or none). With fast NVMe SSDs, "none" is common, because there is no arm to optimize for.'],
];

// ------------------------------------------------------------------ activity state
const S = () => learn.sto;
const act = () => ACTS.find((x) => x.id === S().id);
function startSto(id) {
  learn.sto = { id, prediction: null, runs: 0, tried: new Set(), timer: null, order: [], alg: 'fcfs', writeOrder: 0, crashAt: 2, run: null, found: false };
}

function renderSto() {
  const a = act(), idx = ACTS.indexOf(a);
  const steps = a.kind === 'arm'
    ? ['<b>Look</b> at where the requests are.', '<b>Click</b> them in the order to serve.', '<b>Compare</b> with the classic algorithms.']
    : ['<b>Read</b> the situation and what you can change.', '<b>Predict</b> what will happen.', '<b>Run</b> it and watch.', '<b>Adjust</b> and run again until every goal is green.'];
  $('#main').innerHTML = `
    <div class="level-head">
      <button class="link-btn" data-action="chapter-home">← Chapter 3</button>
      <p class="eyebrow">Try it · step ${idx + 1} of ${ACTS.length}</p>
      <h1>${esc(a.title)}</h1>
      <p class="lede">${esc(a.situation)}</p>
    </div>
    <ol class="how">${steps.map((s) => `<li>${s}</li>`).join('')}</ol>
    <div class="challenge-grid">
      <section class="panel settings" id="sto-side"></section>
      <section class="panel laptop-panel">
        <div class="goal-row"><span class="label">Goals</span><ul class="goals">${a.goals.map((g, i) => `<li data-g="${i}"><span class="goal-mark"></span>${esc(g.label)}</li>`).join('')}</ul></div>
        <div id="sto-stage"></div>
        <div id="sto-result"></div>
      </section>
    </div>`;
  renderSide();
  if (a.kind === 'arm') renderArm();
  if (a.kind === 'elevator') renderElevator(null, 0);
  if (a.kind === 'crash') renderCrash(null);
  if (a.kind === 'journal') renderJournal(null);
}

function predictBlock(a, st) {
  return `<div class="step-block"><span class="step-num">2</span><div><h3>Your prediction</h3><fieldset class="predict"><legend>${esc(a.predict.q)}</legend>
    ${a.predict.options.map((o, i) => `<label class="check" for="spred-${i}"><input type="radio" name="spred" id="spred-${i}" value="${i}" ${st.prediction === i ? 'checked' : ''}> <span>${esc(o.label)}</span></label>`).join('')}</fieldset></div></div>
    <div class="step-block"><span class="step-num">3</span><div><h3>Run</h3><button class="btn" data-action="sto-run" ${st.prediction == null ? 'disabled' : ''}>Run it</button>${st.prediction == null ? '<p class="quiet small">Make a prediction first.</p>' : ''}</div></div>`;
}

function renderSide() {
  const a = act(), st = S();
  if (a.kind === 'arm') { $('#sto-side').innerHTML = `<h3>Your controls</h3><p class="small">${esc(a.task)}</p><p class="small">Head starts at <b>${HEAD}</b>. Served so far: <b>${st.order.length}</b> of ${QUEUE.length}.</p><button class="btn ghost" data-action="sto-reset">Start over</button>`; return; }
  let knob = '';
  if (a.kind === 'elevator') knob = `<label class="field-row" for="sset-alg">Algorithm <select id="sset-alg">${Object.entries(DISK_NAMES).map(([k, v]) => `<option value="${k}" ${st.alg === k ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select></label><p class="quiet small">SCAN and LOOK start out moving up, the way the head was already going.</p>`;
  if (a.kind === 'crash') knob = `<label class="field-row" for="sset-order">Write order <select id="sset-order">${ORDERS.map((o, i) => `<option value="${i}" ${st.writeOrder === i ? 'selected' : ''}>${o.map((x) => SHORT[x]).join(' → ')}</option>`).join('')}</select></label><ul class="small quiet wlist">${Object.entries(APPEND_WRITES).map(([k, v]) => `<li><b>${k}</b>: ${esc(v)}</li>`).join('')}</ul>`;
  if (a.kind === 'journal') knob = `<label class="field-row" for="sset-crash">Power fails after <select id="sset-crash">${[0, 1, 2, 3, 4, 5, 6].map((d) => `<option value="${d}" ${st.crashAt === d ? 'selected' : ''}>${d === 0 ? 'nothing was written' : `step ${d}`}</option>`).join('')}</select></label><ol class="small quiet wlist">${JOURNAL_STEPS.map((s) => `<li>${esc(s)}</li>`).join('')}</ol>`;
  $('#sto-side').innerHTML = `<div class="step-block"><span class="step-num">1</span><div><h3>What you can change</h3><p class="small">${esc(a.task)}</p>${knob}</div></div>${predictBlock(a, st)}`;
}

function markGoals(passed) { document.querySelectorAll('.goals li').forEach((li, i) => { li.classList.toggle('pass', passed[i]); li.classList.toggle('fail', !passed[i]); }); }

function resultBox(a, all, extra, nudge) {
  const next = ACTS[ACTS.indexOf(a) + 1];
  if (all) {
    return `<div class="result-box pass"><h3>${a.goals.some((g) => g.kind === 'tries') ? 'What you just saw' : 'Every goal met'}</h3>${extra}<p>${esc(a.lesson)}</p>
      ${a.realOS ? `<div class="real-os"><span class="label">What real operating systems do</span>${REAL_OS.map(([k, v]) => `<div><b>${esc(k)}</b><p>${esc(v)}</p></div>`).join('')}</div>` : ''}
      <div class="result-actions">${next ? `<button class="btn" data-action="activity" data-id="${next.id}">Next step: ${esc(next.title)}</button>` : '<button class="btn" data-action="chapter-home">Back to Chapter 3</button><button class="btn ghost" data-action="learn-home">All chapters</button>'}</div></div>`;
  }
  return `<div class="result-box fail">${extra}${nudge ? `<div class="nudge"><span class="label">Try this</span><p>${esc(nudge)}</p></div>` : ''}</div>`;
}
function predictionBox(a, idx, r, stats) {
  const o = a.predict.options[idx], right = o.test(r);
  return `<div class="predict-result ${right ? 'right' : 'wrong'}"><b>${right ? 'Your prediction was right.' : 'Not what you predicted.'}</b> You said: “${esc(o.label)}”.<br><span class="small">${stats}</span></div>`;
}

// ---- d1: manual arm scheduling. The player's order is scored by the tested engine.
const X = (c) => 40 + (c / MAXCYL) * 720;
// requests close together go on alternate rows so their buttons never overlap
function reqRows() {
  const sorted = QUEUE.slice().sort((a, b) => a - b);
  let prev = -Infinity, row = 0;
  return sorted.map((c) => { row = c - prev < 14 ? 1 - row : 0; prev = c; return { c, row }; });
}
function renderArm() {
  const st = S();
  const done = new Set(st.order);
  const res = scheduleDisk(st.order, HEAD, 'fcfs'); // serving in the player's exact order
  const pts = [HEAD, ...st.order];
  const h = 70 + pts.length * 26;
  $('#sto-stage').innerHTML = `
    <div class="arm-wrap"><svg viewBox="0 0 800 ${h}" class="arm-svg" role="img" aria-label="Head movement chart">
      <line x1="40" y1="34" x2="760" y2="34" class="axis"/>
      ${[0, 50, 100, 150, 199].map((c) => `<text x="${X(c)}" y="20" class="tick">${c}</text>`).join('')}
      <polyline points="${pts.map((c, i) => `${X(c)},${50 + i * 26}`).join(' ')}" class="arm-path"/>
      ${pts.map((c, i) => `<circle cx="${X(c)}" cy="${50 + i * 26}" r="5" class="${i === 0 ? 'head-dot' : 'served-dot'}"/><text x="${X(c) + 9}" y="${54 + i * 26}" class="pl">${c}</text>`).join('')}
    </svg></div>
    <div class="req-row">${reqRows().map(({ c, row }) => `<button class="req${done.has(c) ? ' done' : ''}" data-action="sto-pick" data-c="${c}" ${done.has(c) ? 'disabled' : ''} style="left:${(X(c) / 800) * 100}%;top:${row * 34}px" aria-label="Serve cylinder ${c}">${c}</button>`).join('')}</div>
    <p class="mem-status">Head at <b>${pts[pts.length - 1]}</b> · total movement <b>${res.movement}</b> cylinders${st.order.length < QUEUE.length ? ' · click the next request to serve' : ''}</p>`;
}
function pickArm(c) {
  const st = S(); if (st.order.includes(c)) return;
  st.order.push(c); renderArm(); renderSide();
  if (st.order.length === QUEUE.length) finishArm();
}
function finishArm() {
  const a = act(), st = S();
  const mine = scheduleDisk(st.order, HEAD, 'fcfs').movement;
  const passed = a.goals.map((g) => mine <= g.max);
  markGoals(passed);
  const all = passed.every(Boolean);
  if (all) markLearnDone(a.id);
  const rows = [['You', mine], ['FCFS (arrival order)', scheduleDisk(QUEUE, HEAD, 'fcfs').movement], ['SSTF (closest first)', scheduleDisk(QUEUE, HEAD, 'sstf').movement], ['SCAN toward 0', scheduleDisk(QUEUE, HEAD, 'scan', { direction: 'down', maxCylinder: MAXCYL }).movement], ['LOOK toward 0', scheduleDisk(QUEUE, HEAD, 'look', { direction: 'down' }).movement]];
  const table = `<div class="table-wrap"><table class="data compare"><tr><th>Order</th><th>Head movement</th></tr>${rows.map(([k, v], i) => `<tr><td>${i === 0 ? '<b>You</b>' : esc(k)}</td><td class="mono">${i === 0 ? `<b>${v}</b>` : v}</td></tr>`).join('')}</table></div>`;
  const nudge = mine > 236 ? a.nudges[236] : mine > 208 ? a.nudges[208] : null;
  $('#sto-result').innerHTML = resultBox(a, all, all ? table : `<h3>Not yet: ${mine} cylinders</h3>${table}<p class="quiet small">Press "Start over" to try again.</p>`, nudge);
}

// ---- d2: the elevator (timed requests)
function headAt(path, t) {
  let pos = path[0].cyl;
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1], b = path[i], d = Math.abs(b.cyl - a.cyl), start = b.t - d;
    if (t >= b.t) { pos = b.cyl; continue; }
    if (t > start) pos = a.cyl + Math.sign(b.cyl - a.cyl) * (t - start);
    else pos = a.cyl;
    break;
  }
  return pos;
}
function renderElevator(run, t) {
  const served = run ? run.res.served : [];
  const reqs = STREAM.map((r) => { const s = served.find((x) => x.cyl === r.cyl && x.at === r.at); return { ...r, servedAt: s ? s.servedAt : null }; });
  const visible = reqs.filter((r) => r.at <= t && (r.servedAt === null || r.servedAt > t) && run);
  const pos = run ? headAt(run.res.path, t) : ELEV_HEAD;
  const longest = run ? Math.max(0, ...reqs.filter((r) => r.at <= t).map((r) => (r.servedAt !== null && r.servedAt <= t ? r.servedAt - r.at : t - r.at))) : 0;
  const far = reqs[0];
  const farWait = run ? (far.servedAt !== null && far.servedAt <= t ? `served after ${far.servedAt - far.at}` : `waiting ${t - far.at}`) : 'not yet';
  const pct = (c) => `${(c / MAXCYL) * 100}%`;
  $('#sto-stage').innerHTML = `
    <div class="elev">
      <div class="elev-axis">${[0, 50, 100, 150, 199].map((c) => `<span class="tick" style="left:${pct(c)}">${c}</span>`).join('')}</div>
      <div class="elev-track">
        ${visible.map((r) => `<span class="ereq${r.far ? ' far' : ''}" style="left:${pct(r.cyl)}" title="cylinder ${r.cyl}, waiting ${t - r.at}">${r.far ? `20 · ${t - r.at}` : ''}</span>`).join('')}
        <span class="ehead" style="left:${pct(pos)}">head</span>
      </div>
      <div class="elev-stats"><span>Time <b class="mono">${t}</b></span><span>Requests waiting <b class="mono">${visible.length}</b></span><span>Longest wait so far <b class="mono">${longest}</b></span><span>Backup's request at 20: <b class="mono">${farWait}</b></span></div>
    </div>`;
}
function runElevator() {
  const st = S();
  const res = scheduleDiskTimed(STREAM, ELEV_HEAD, st.alg, { direction: 'up', maxCylinder: MAXCYL });
  st.runs++; st.run = { res, alg: st.alg, prediction: st.prediction }; st.prediction = null; renderSide();
  $('#sto-result').innerHTML = ''; document.querySelectorAll('.goals li').forEach((li) => li.classList.remove('pass', 'fail'));
  let t = 0;
  const tick = () => { renderElevator(st.run, Math.min(t, res.finishedAt)); if (t >= res.finishedAt) return finishElevator(); t += 3; st.timer = setTimeout(tick, 90); };
  $('#sto-result').innerHTML = '<div class="play-controls"><button class="btn ghost" data-action="sto-skip">Skip to end</button></div>';
  st.skip = () => { clearTimeout(st.timer); t = res.finishedAt; tick(); };
  tick();
}
function finishElevator() {
  const a = act(), st = S(), r = st.run.res;
  const passed = a.goals.map((g) => (g.kind === 'maxWait' ? r.maxWait <= g.max : r.movement <= g.max));
  markGoals(passed);
  const all = passed.every(Boolean);
  if (all) markLearnDone(a.id);
  const worst = r.served.reduce((m, s) => (s.wait > m.wait ? s : m), r.served[0]);
  const stats = `This run: total head movement <b>${r.movement}</b> · longest wait <b>${r.maxWait}</b> (the request for cylinder ${worst.cyl}) · average wait <b>${r.avgWait.toFixed(1)}</b>.`;
  const why = { fcfs: 'FCFS serves requests in arrival order, so the head swings back and forth across the disk.', sstf: 'SSTF always picks the closest request. New requests near 100 kept arriving, and each one was closer than cylinder 20, so the backup waited until the busy app stopped.', scan: 'SCAN ran all the way up to cylinder 199, where there were no requests, before turning around.', look: 'LOOK swept up, turned around at the last request, and picked up cylinder 20 on the way down.' }[st.run.alg];
  const failed = a.goals.filter((g, i) => !passed[i]).map((g) => g.label.toLowerCase());
  $('#sto-result').innerHTML = predictionBox(a, st.run.prediction, r, stats) + resultBox(a, all, all ? `<p>${esc(why)}</p>` : `<h3>Not yet: missed "${esc(failed.join('" and "'))}"</h3><p>${esc(why)}</p>`, all ? null : a.nudge);
}

// ---- d3: write ordering under crashes
function renderCrash(run) {
  const st = S(), order = ORDERS[st.writeOrder];
  const ev = run ? run.ev : null;
  $('#sto-stage').innerHTML = `<div class="cw">${order.map((k, i) => `<div class="cw-box${run && run.shown > i ? ' done' : ''}" data-k="${k}"><span class="label">write ${i + 1}: ${k}</span><span class="small">${esc(APPEND_WRITES[k])}</span></div>`).join('')}</div>
    ${ev && run.shown >= 3 ? `<div class="table-wrap"><table class="data crash-table"><tr><th>Power fails after</th><th>Result</th><th>What a checker finds</th></tr>${ev.points.map((p, n) => `<tr><td>${n === 0 ? 'no writes' : p.done.map((x) => SHORT[x]).join(' → ')}</td><td><span class="sev ${p.severity}">${{ ok: 'Fine', harmless: 'Harmless', danger: 'Corrupted' }[p.severity]}</span></td><td class="small">${esc(p.summary)}</td></tr>`).join('')}</table></div>` : '<p class="quiet small">Make a prediction, then run it to see what a crash at each moment would leave behind.</p>'}`;
}
function runCrash() {
  const st = S(), order = ORDERS[st.writeOrder];
  const ev = evaluateOrder(order);
  st.runs++; st.tried.add(st.writeOrder);
  st.run = { ev, shown: 0, prediction: st.prediction, order }; st.prediction = null; renderSide();
  $('#sto-result').innerHTML = ''; document.querySelectorAll('.goals li').forEach((li) => li.classList.remove('pass', 'fail'));
  const tick = () => { renderCrash(st.run); if (st.run.shown >= 3) return finishCrash(); st.run.shown++; st.timer = setTimeout(tick, 600); };
  tick();
}
function finishCrash() {
  const a = act(), st = S(), ev = st.run.ev;
  if (ev.worst !== 'danger') st.found = true;
  const passed = [st.found];
  markGoals(passed);
  if (st.found) markLearnDone(a.id);
  const stats = `With ${st.run.order.map((x) => SHORT[x]).join(' → ')}, the worst crash is: <b>${{ ok: 'fine', harmless: 'harmless', danger: 'corrupted' }[ev.worst]}</b>.`;
  const extra = ev.worst === 'danger' ? `<h3>This order can corrupt the file system</h3><p>Look at the red rows above.</p>` : '<p>No crash point corrupts anything. The worst case loses the append or leaks one block.</p>';
  $('#sto-result').innerHTML = predictionBox(a, st.run.prediction, ev, stats) + resultBox(a, st.found && ev.worst !== 'danger', extra, ev.worst === 'danger' ? a.nudge : null);
}

// ---- d4: journaling
function renderJournal(run) {
  const st = S();
  const d = run ? run.d : st.crashAt;
  $('#sto-stage').innerHTML = `<ol class="jsteps">${JOURNAL_STEPS.map((s, i) => `<li class="${run && i < run.d ? 'done' : ''}${run && i === run.d - 1 ? ' last' : ''}">${esc(s)}</li>`).join('')}</ol>
    ${run ? `<div class="cw-bolt show">Power fails after ${d === 0 ? 'nothing was written' : `step ${d}`}</div>
      <div class="jrec"><span class="label">Recovery</span><p>${esc(run.r.action)}</p><p><span class="sev ${run.r.after.severity}">${run.r.after.severity === 'ok' ? 'Consistent' : 'Problem'}</span> ${esc(run.r.after.summary)}</p></div>` : '<p class="quiet small">Pick when the power fails, make a prediction, then run it.</p>'}`;
}
function runJournal() {
  const st = S(), a = act();
  const r = journalCrash(st.crashAt);
  st.runs++; st.tried.add(st.crashAt);
  st.run = { d: st.crashAt, r, prediction: st.prediction }; st.prediction = null; renderSide();
  renderJournal(st.run);
  const passed = a.goals.map((g) => st.tried.size >= g.n);
  document.querySelectorAll('.goals li').forEach((li, i) => li.classList.toggle('pass', passed[i])); // in progress is not a failure
  const all = passed.every(Boolean);
  if (all) markLearnDone(a.id);
  const stats = `Crash after ${st.run.d === 0 ? 'no steps' : `step ${st.run.d}`}: ${r.committed ? 'the commit record was written' : 'no commit record'}.`;
  $('#sto-result').innerHTML = predictionBox(a, st.run.prediction, r, stats) + (all ? resultBox(a, true, '', null) : `<div class="result-box"><p>Tried ${st.tried.size} of 3 moments. <b>Pick a different moment</b>, predict, and run again.</p></div>`);
}

// ------------------------------------------------------------------ register
registerChapter({
  id: 'storage', number: 3, part: 'theory', status: 'ready',
  title: 'Storage',
  tagline: 'How a pile of numbered blocks becomes files and folders',
  intro: 'See how files are built out of disk blocks, then schedule a disk arm and survive a power cut.',
  scenes: SCENES,
  activities: ACTS.map((x) => ({ id: x.id, title: x.title })),
  startActivity(id) { startSto(id); },
  renderActivity() { renderSto(); },
  stop() { if (learn.sto && learn.sto.timer) clearTimeout(learn.sto.timer); },
  topics: [
    'Hard drives vs SSDs: what makes each one slow',
    'Files, directories, and the file system as a data structure',
    'Allocation: contiguous, linked, indexed (inodes)',
    'Free-space management',
    'Disk scheduling: FCFS, SSTF, SCAN, LOOK',
    'Caching and the buffer cache',
    'Crash consistency and journaling',
  ],
  realWorld: 'Connects to Memory (the buffer cache and memory-mapped files) and to Hardware (DMA and interrupts are how blocks actually move).',
  handles: [
    { type: 'scene', title: 'Contiguous, linked, and indexed allocation', idea: 'Show the same three files stored three ways. Contiguous is fast but fragments, linked is slow to seek within a file, and indexed (inodes) is a compromise. Connects to Chapter 2\'s fragmentation ideas.' },
    { type: 'activity', title: 'C-SCAN and C-LOOK', idea: 'Add the circular variants to src/sim/disk.js and compare how evenly they treat requests at the edges. Textbooks differ on whether the return jump counts as head movement, so pick a rule, show it on screen, and test it.' },
    { type: 'activity', title: 'Buffer cache hit rate', idea: 'Replay a stream of block reads through an LRU cache of a few blocks (reuse src/sim/paging.js) and let the student size the cache to hit a target hit rate.' },
    { type: 'scene', title: 'Copy-on-write file systems', idea: 'Show APFS, ZFS and Btrfs style updates: write new blocks elsewhere, then swap one root pointer, so the old version stays intact until the switch. Snapshots fall out for free.' },
    { type: 'activity', title: 'SSD wear leveling', idea: 'Rewrite the same logical block repeatedly. Without wear leveling one flash block wears out; with it, writes spread across the chip. Needs a small, tested FTL model.' },
  ],
});

// ------------------------------------------------------------------ events (only while a Chapter 3 activity is open)
const inSto = () => learn.chapter === 'storage' && learn.mode === 'activity' && learn.sto;
document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-action]');
  if (!el || el.disabled || !inSto()) return;
  const a = el.dataset.action, kind = act().kind;
  if (a === 'sto-pick') pickArm(Number(el.dataset.c));
  else if (a === 'sto-reset') { S().order = []; $('#sto-result').innerHTML = ''; document.querySelectorAll('.goals li').forEach((li) => li.classList.remove('pass', 'fail')); renderArm(); renderSide(); }
  else if (a === 'sto-run') { clearTimeout(S().timer); if (kind === 'elevator') runElevator(); if (kind === 'crash') runCrash(); if (kind === 'journal') runJournal(); }
  else if (a === 'sto-skip' && S().skip) S().skip();
});
document.addEventListener('change', (e) => {
  if (!inSto() || !e.target.id) return;
  const st = S();
  if (e.target.name === 'spred') { st.prediction = Number(e.target.value); renderSide(); return; }
  if (e.target.id === 'sset-alg') { st.alg = e.target.value; st.prediction = null; renderSide(); }
  if (e.target.id === 'sset-order') { st.writeOrder = Number(e.target.value); st.prediction = null; renderSide(); renderCrash(null); }
  if (e.target.id === 'sset-crash') { st.crashAt = Number(e.target.value); st.prediction = null; renderSide(); renderJournal(null); }
});
