// Chapter 7 — Concurrency: many threads, one memory.
// Scenes: threads share a process, a lost update slowed down, a lock (mutex), semaphores, deadlock.
// Activities: what can x end up as, the dining philosophers, spot the deadlock in a resource-allocation graph.
// Every state the scenes show is computed by the Lock Step machine (src/sim/threads.js, test/threads.test.js);
// the activities use src/sim/conc.js (test/conc.test.js). Runs in its own block scope (see build.mjs).

const LV = (id) => LOCK_LEVELS.find((l) => l.id === id);
const newSeed = () => 1 + Math.floor(Math.random() * 9999);

// ------------------------------------------------------------------ the numbers the scenes quote (all from the engine)
const RACE_SCHEDULE = [0, 1, 0, 0, 1, 1];
const RACE_STATS = explore(LV('l1'));
const MUTEX_SCHEDULE = [0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 0, 1];
const MUTEX_STATS = explore(LV('l3'), 'inc');
const SEM_SCHEDULE = [0, 0, 0, 1, 1, 1];
const SEM_STATS = explore(LV('l5'), 'both'), SEM_NONE = explore(LV('l5'), 'none');
const DL_SCHEDULE = [0, 1];
const DL_STATS = explore(LV('l4'), 'BA'), DL_FIXED = explore(LV('l4'), 'AB');
/** The state after each prefix of a schedule: frames[k] is the state after k steps. */
function frames(level, choice, schedule) {
  const out = [initState(level.build(choice))];
  for (const t of schedule) out.push(step(out[out.length - 1], t));
  return out;
}

// A two-column view of a Lock Step state: each thread's steps with the next one marked, its register, whether it
// is waiting, and the shared memory in the middle. Used by scenes 7.2–7.5.
function traceHTML(s) {
  const thread = (t) => {
    const th = s.th[t], pc = s.pcs[t], b = blockedBy(s, t), done = isDone(s, t);
    const status = done ? 'finished' : b ? (b.kind === 'lock' ? `waiting: ${b.l} is held by ${s.th[b.holder].name}` : `waiting: ${b.s} is 0`) : 'can run';
    const reg = Object.keys(s.regs[t]).length ? Object.entries(s.regs[t]).map(([k, v]) => `${k} = ${v}`).join(', ') : 'r = ?';
    return `<div class="c7t-th${b ? ' wait' : ''}${done ? ' done' : ''}" data-t="${t}"><div class="c7t-head"><b>${esc(th.name)}</b><span class="c7t-status">${esc(status)}</span></div>
      <ol class="c7t-ops">${th.ops.map((op, i) => `<li class="${i < pc ? 'past' : i === pc ? 'cur' : ''}">${esc(op.text)}</li>`).join('')}</ol>
      ${th.ops.some((op) => op.reg) ? `<div class="c7t-reg mono">register ${esc(reg)}</div>` : ''}</div>`;
  };
  const items = [
    ...Object.entries(s.vars).map(([k, v]) => [`var-${k}`, k, String(v)]),
    ...Object.entries(s.locks).map(([k, v]) => [`lock-${k}`, `lock ${k}`, v === null ? 'free' : `held by ${s.th[v].name}`]),
    ...Object.entries(s.sems).map(([k, v]) => [`sem-${k}`, k, String(v)]),
  ];
  if (s.cap !== Infinity) items.push(['buf', 'buffer', s.buf.length ? `[item ${s.buf.join(', item ')}]` : '[ empty ]']);
  return `<div class="c7t">${thread(0)}<div class="c7t-mem"><span class="label">Shared memory</span>${items.map(([id, k, v]) => `<div class="c7t-cell" data-id="${id}"><span>${esc(k)}</span><b class="mono">${esc(v)}</b></div>`).join('')}</div>${thread(1)}</div>`;
}
/** A scene that steps through engine states. Each step names a frame (number of schedule steps taken). */
function traceScene(level, choice, schedule, at) {
  const fr = frames(level, choice, schedule);
  return (stage) => {
    let last = null;
    return {
      step(i) {
        const s = fr[at[i]];
        stage.innerHTML = `<div class="c7t-wrap">${traceHTML(s)}</div>`;
        if (last) {
          stage.querySelectorAll('.c7t-cell').forEach((c) => { const old = last.querySelector(`[data-id="${c.dataset.id}"] b`); if (old && old.textContent !== c.querySelector('b').textContent) ping(c); });
          stage.querySelectorAll('.c7t-th').forEach((el) => { const t = Number(el.dataset.t); if (last.querySelector(`[data-t="${t}"] .c7t-status`)?.textContent !== el.querySelector('.c7t-status').textContent) ping(el); });
        }
        last = stage.cloneNode(true);
      },
    };
  };
}
const RACE_FRAMES = frames(LV('l1'), undefined, RACE_SCHEDULE);
const RACE = (k) => RACE_FRAMES[k]; // a state of the race scene, for quoting its values in captions

// ------------------------------------------------------------------ scenes
const SCENES = [
  {
    id: 'threads', title: 'One process, several threads',
    steps: [
      'So far a process has had one thread of execution: one program counter, one set of registers and one stack, working through the code.',
      'A second thread is a second program counter, with its own registers and its own stack, inside the same process.',
      'Everything else is shared: the code, the global variables, the heap and the open files. Both threads can read and write count directly, with no system call in between.',
      'That is why threads are useful: a browser can lay out a page in one thread while another downloads images, and on a multicore CPU both run at the same moment. It is also why they are dangerous: two threads changing count at the same time can interfere.',
    ],
    build(stage) {
      const th = (n) => `<div class="c7a-th" data-n="${n}"><b>Thread ${n}</b><span>program counter</span><span>registers</span><span>stack</span></div>`;
      stage.innerHTML = `<div class="c7a"><div class="c7a-proc"><span class="label">One process</span>
        <div class="c7a-shared"><span>code</span><span>global variables<br><b class="mono">count = 0</b></span><span>heap</span><span>open files</span></div>
        <div class="c7a-ths">${th(1)}${th(2)}</div></div></div>`;
      const q = (s) => stage.querySelector(s);
      return {
        step(i) {
          stage.classList.toggle('c7a-two', i >= 1); stage.classList.toggle('c7a-hl', i >= 2); stage.classList.toggle('c7a-both', i >= 3);
          if (i === 1) ping(q('[data-n="2"]'), 250);
          if (i === 2) ping(q('.c7a-shared'));
        },
      };
    },
  },
  {
    id: 'race', title: 'A lost update, slowed down',
    steps: [
      'count = count + 1 looks like one step, but the CPU does it as three: load count into a register, add 1, store the register back. Both threads start with count = 0.',
      `Thread 1 loads count. Its register now holds ${RACE(1).regs[0].r}.`,
      `A timer interrupt arrives and the scheduler switches to Thread 2, which loads count too. It also reads ${RACE(2).regs[1].r}.`,
      `Thread 1 gets the CPU back, adds 1 and stores: count = ${RACE(4).vars.count}.`,
      `Thread 2 carries on where it stopped. Its register still holds the old value, so it adds 1 and stores ${RACE(6).vars.count}. Two increments, but count = ${RACE(6).vars.count}: one update was lost.`,
      `Of the ${RACE_STATS.total} possible orderings of these six steps, only ${RACE_STATS.good} give count = 2. When the answer depends on timing like this, it is a race condition.`,
    ],
    build: traceScene(LV('l1'), undefined, RACE_SCHEDULE, [0, 1, 2, 4, 6, 6]),
  },
  {
    id: 'mutex', title: 'A lock makes it one step',
    steps: [
      'Put lock(m) before the load and unlock(m) after the store. The three steps in between are the critical section: code that must not run in two threads at once.',
      'Thread 1 locks m and loads count = 0.',
      'The scheduler switches to Thread 2. It reaches lock(m), but Thread 1 holds m, so Thread 2 has to wait. It cannot touch count.',
      'Thread 1 adds, stores count = 1 and unlocks m. Now Thread 2 can go.',
      'Thread 2 locks m, loads the new value 1, and stores 2. Nothing was lost.',
      `With the lock, all ${MUTEX_STATS.total} orderings give count = 2. Only one thread at a time can be between lock and unlock: mutual exclusion. Keep that section short (the log line stays outside), because everyone else waits while it runs.`,
    ],
    build: traceScene(LV('l3'), 'inc', MUTEX_SCHEDULE, [0, 2, 2, 5, 10, 12]),
  },
  {
    id: 'semaphore', title: 'Semaphores: waiting for a condition',
    steps: [
      'A producer hands items to a consumer through a buffer with one slot. Two semaphores count: empty (free slots) starts at 1, and full (items waiting) starts at 0.',
      'Suppose the consumer tries first: wait(full) finds 0, so it blocks. It sleeps instead of taking from an empty buffer.',
      'The producer does wait(empty), which takes empty from 1 to 0, puts an item, then signal(full), which raises full to 1. That wakes the consumer.',
      'The producer wants to put a second item, but empty is 0 because the buffer is full, so now it waits. The consumer passes wait(full).',
      'The consumer takes the item and signals empty, so the producer can go on. The buffer never overflows and is never read while empty.',
      `Without the semaphores, ${SEM_NONE.errors} of the ${SEM_NONE.total} orderings break the buffer. With them, ${SEM_STATS.total === 1 ? 'the threads are forced into the one safe order' : `all ${SEM_STATS.total} orderings work`}. wait(s) takes one from s, or blocks while s is 0; signal(s) gives one back and wakes a waiter. A lock is just a semaphore that starts at 1.`,
    ],
    build: traceScene(LV('l5'), 'both', SEM_SCHEDULE, [0, 0, 3, 4, 6, 6]),
  },
  {
    id: 'deadlock', title: 'Deadlock',
    steps: [
      'Two threads each need both bank accounts, A and B. Thread 1 locks A, then B. Thread 2 locks B, then A.',
      'Thread 1 locks A.',
      'Thread 2 locks B.',
      'Now Thread 1 waits for B, which Thread 2 holds, and Thread 2 waits for A, which Thread 1 holds. Neither can ever go on. This is a deadlock.',
      'A deadlock needs four things at once: mutual exclusion (a lock has one owner), hold and wait (each holds one lock while waiting for another), no preemption (no one can take a lock away) and circular wait. Break any one and deadlock cannot happen.',
      `Here ${DL_STATS.deadlock} of the ${DL_STATS.total} orderings deadlock. If both threads take A before B, a cycle is impossible and none of the ${DL_FIXED.total} do. Agreeing on one lock order is the usual fix.`,
    ],
    build: traceScene(LV('l4'), 'BA', DL_SCHEDULE, [0, 1, 2, 2, 2, 2]),
  },
];

// ------------------------------------------------------------------ activities
const ACTS = [
  { id: 'c1', title: 'What can x be?', kind: 'values', situation: 'Two threads update the shared variable x at the same time. Each line runs as three steps (load, change, store), and the scheduler can switch threads between any two steps. Tick every value x could end up with.',
    goals: [{ label: 'Get 3 right in a row' }],
    lesson: 'Running the threads one after the other only gives the "obvious" answers. Interleavings add more: whenever both threads load x before either stores, one update overwrites the other. To reason about threaded code, assume every ordering will happen eventually.' },
  { id: 'c2', title: 'Dining philosophers', kind: 'phil', situation: 'Five philosophers sit at a round table with one fork between each pair. A philosopher needs both neighbouring forks to eat. Each fork is a lock. Pick a rule, predict, then let the computer try every possible ordering.',
    predict: [{ label: 'Yes, it can deadlock', test: (r) => r.canDeadlock }, { label: 'No, it can never deadlock', test: (r) => !r.canDeadlock }],
    goals: [{ label: 'See the obvious rule deadlock' }, { label: 'Find a rule that can never deadlock' }, { label: 'And still let two eat at once' }],
    lesson: 'With everyone taking the left fork first, all five can hold one fork and wait forever for the second: a circular wait. Making one philosopher take the forks in the other order (a global lock order) breaks the cycle. So does limiting the table to four. One big lock is safe too, but it wastes the forks: only one philosopher eats at a time instead of two.' },
  { id: 'c3', title: 'Spot the deadlock', kind: 'rag', situation: 'A resource-allocation graph shows which process holds each resource (solid arrow from the resource to the process) and which resource each process is waiting for (dashed arrow from the process to the resource). Every resource has one instance. Which processes can never finish?',
    goals: [{ label: 'Get 3 right in a row' }],
    lesson: 'With one instance of each resource, there is a deadlock exactly when the graph has a cycle. The processes on the cycle wait for each other forever, and anyone waiting for a resource held by one of them is stuck too. Detecting this is how a system can find deadlocks; breaking it means taking a resource away or killing a process.' },
];

const REAL_OS = [
  ['Locks', 'In C, pthread_mutex_lock and pthread_mutex_unlock. Java has synchronized and ReentrantLock, Python has threading.Lock, and Windows has critical sections.'],
  ['How waiting works', 'A lock is built on an atomic CPU instruction such as compare-and-swap. On Linux, a thread that finds a lock taken sleeps in the kernel on a futex instead of spinning, and is woken when the lock is released.'],
  ['Semaphores and queues', 'POSIX semaphores are sem_wait and sem_post. A Unix pipe is a bounded buffer, and so are Java\'s ArrayBlockingQueue and Go\'s buffered channels.'],
  ['Deadlock in practice', 'Most systems prevent deadlock by convention: they document a lock order. Linux checks it while running with lockdep, which warns the first time two locks are ever taken in an order that could deadlock. Databases detect deadlocks by looking for cycles and abort one transaction.'],
];

// ------------------------------------------------------------------ activity state
const S = () => learn.conc;
const act = () => ACTS.find((x) => x.id === S().id);
function startConc(id) {
  learn.conc = { id, right: 0, q: null, picked: new Set(), answered: false, last: '', strategy: 'left', prediction: null, result: null, tried: {} };
  if (id === 'c1') learn.conc.q = ccMakeValuesQuestion(newSeed());
  if (id === 'c3') learn.conc.q = ccMakeRag(newSeed());
}
const markGoals = (passed) => document.querySelectorAll('.goals li').forEach((li, i) => li.classList.toggle('pass', !!passed[i]));
function doneBox(a) {
  const next = ACTS[ACTS.indexOf(a) + 1];
  return `<div class="result-box pass"><h3>Every goal met</h3><p>${esc(a.lesson)}</p>
    <div class="real-os"><span class="label">What real systems do</span>${REAL_OS.map(([k, v]) => `<div><b>${esc(k)}</b><p>${esc(v)}</p></div>`).join('')}</div>
    <div class="result-actions">${next ? `<button class="btn" data-action="activity" data-id="${next.id}">Next step: ${esc(next.title)}</button>` : '<button class="btn" data-action="chapter-home">Back to Chapter 7</button><button class="btn ghost" data-action="learn-home">All chapters</button>'}</div></div>`;
}

function renderConc() {
  const a = act(), idx = ACTS.indexOf(a);
  const steps = {
    values: ['<b>Read</b> both threads.', '<b>Tick</b> every possible final value.', '<b>Check</b> and see how each one happens.'],
    phil: ['<b>Pick</b> a rule for the philosophers.', '<b>Predict</b> whether it can deadlock.', '<b>Try every ordering</b> and see.'],
    rag: ['<b>Follow</b> the arrows: who waits for whom?', '<b>Tick</b> the processes that can never finish, or say there is no deadlock.', '<b>Check</b>.'],
  }[a.kind];
  $('#main').innerHTML = `
    <div class="level-head">
      <button class="link-btn" data-action="chapter-home">← Chapter 7</button>
      <p class="eyebrow">Try it · step ${idx + 1} of ${ACTS.length}</p>
      <h1>${esc(a.title)}</h1>
      <p class="lede">${esc(a.situation)}</p>
    </div>
    <ol class="how">${steps.map((s) => `<li>${s}</li>`).join('')}</ol>
    <div class="${a.kind === 'phil' ? 'challenge-grid' : 'single-grid'}">
      ${a.kind === 'phil' ? '<section class="panel settings" id="c7-side"></section>' : ''}
      <section class="panel laptop-panel">
        <div class="goal-row"><span class="label">Goals</span><ul class="goals">${a.goals.map((g, i) => `<li data-g="${i}"><span class="goal-mark"></span>${esc(g.label)}</li>`).join('')}</ul></div>
        <div id="c7-stage"></div>
        <div id="c7-result"></div>
      </section>
    </div>`;
  ({ values: renderValues, phil: () => { renderPhilSide(); renderPhil(); }, rag: renderRag })[a.kind]();
}

// ---- c1: what can x be?
function renderValues() {
  const st = S(), q = st.q;
  const col = (t) => `<div class="c7v-th"><b>Thread ${t + 1}</b>${q.spec.threads[t].map((u) => `<div class="mono">${esc(ccUpdateText(u))}</div>`).join('')}</div>`;
  $('#c7-stage').innerHTML = `<div class="c7v"><div class="c7v-start"><span class="label">Before</span><div class="mono c7v-x">x = ${q.spec.x0}</div><p class="quiet small">Right in a row: <b>${st.right}</b></p></div>${col(0)}${col(1)}</div>
    <fieldset class="c7v-choices"><legend>x could end up as (tick every one that is possible):</legend>
      ${q.choices.map((v) => `<label class="c7v-chip${st.answered ? (q.values.includes(v) ? ' yes' : ' no') : ''}"><input type="checkbox" data-v="${v}" ${st.picked.has(v) ? 'checked' : ''} ${st.answered ? 'disabled' : ''}> <span class="mono">${v}</span></label>`).join('')}</fieldset>
    <div class="result-actions">${st.answered ? '<button class="btn" data-action="c7-v-next">Next program</button>' : '<button class="btn" data-action="c7-v-check">Check</button>'}</div>`;
  $('#c7-result').innerHTML = st.last;
}
function checkValues() {
  const a = act(), st = S(), q = st.q;
  const picked = [...st.picked].sort((x, y) => x - y);
  const right = picked.length === q.values.length && picked.every((v, i) => v === q.values[i]);
  st.right = right ? st.right + 1 : 0; st.answered = true;
  const extra = q.values.filter((v) => !q.serial.includes(v));
  const how = q.values.map((v) => `<li><b class="mono">x = ${v}</b>: ${q.byValue[v]} of ${q.total} orderings${q.serial.includes(v) ? ' (one thread after the other)' : ' (an update was lost)'}</li>`).join('');
  st.last = `<div class="predict-result ${right ? 'right' : 'wrong'}"><b>${right ? 'Correct.' : 'Not quite.'}</b> Possible: <b>${q.values.join(', ')}</b>.
    Running the threads one after the other gives ${q.serial.join(' or ')}.${extra.length ? ` ${extra.join(' and ')} come${extra.length === 1 ? 's' : ''} from orderings where both threads load x before one of them stores.` : ''}<ul class="c7v-how">${how}</ul></div>`;
  const passed = [st.right >= 3];
  markGoals(passed);
  if (passed[0]) { markLearnDone(a.id); st.last += doneBox(a); }
  renderValues();
}

// ---- c2: dining philosophers
function renderPhilSide() {
  const a = act(), st = S();
  $('#c7-side').innerHTML = `
    <div class="step-block"><span class="step-num">1</span><div><h3>The rule</h3>
      ${CC_PHIL_STRATEGIES.map((s) => `<label class="check" for="c7s-${s.id}"><input type="radio" name="c7strat" id="c7s-${s.id}" value="${s.id}" ${st.strategy === s.id ? 'checked' : ''}> <span>${esc(s.label)}</span></label>`).join('')}</div></div>
    <div class="step-block"><span class="step-num">2</span><div><h3>Your prediction</h3><fieldset class="predict"><legend>Can the philosophers get stuck forever?</legend>
      ${a.predict.map((o, i) => `<label class="check" for="c7p-${i}"><input type="radio" name="c7pred" id="c7p-${i}" value="${i}" ${st.prediction === i ? 'checked' : ''}> <span>${esc(o.label)}</span></label>`).join('')}</fieldset></div></div>
    <div class="step-block"><span class="step-num">3</span><div><h3>Check</h3><button class="btn" data-action="c7-p-run" ${st.prediction == null ? 'disabled' : ''}>Try every ordering</button>${st.prediction == null ? '<p class="quiet small">Make a prediction first.</p>' : ''}</div></div>`;
}
/** The round table: plates for philosophers, forks between them, drawn next to whoever holds them. */
function tableSVG(s, eating) {
  const n = 5, cx = 400, cy = 160, R = 120;
  const at = (k, r) => [cx + r * Math.cos((2 * Math.PI * k) / n - Math.PI / 2), cy + r * Math.sin((2 * Math.PI * k) / n - Math.PI / 2)];
  const holders = s ? ccForkHolders(s) : {};
  const plates = Array.from({ length: n }, (_, i) => {
    const [x, y] = at(i, R), st = eating.includes(i) ? 'eat' : s && blockedBy(s, i) ? 'wait' : '';
    return `<g class="c7p-ph ${st}"><circle cx="${x}" cy="${y}" r="28"/><text x="${x}" y="${y + 5}">P${i + 1}</text></g>`;
  }).join('');
  const forks = Array.from({ length: n }, (_, f) => {
    const h = holders[`fork ${f}`];
    // a free fork sits on the table between philosophers f-1 and f; a held fork moves next to its holder
    const pos = h == null ? at(f - 0.5, R * 0.6) : at(h + (h === f ? -0.25 : 0.25), R * 0.6);
    return `<g class="c7p-fork${h == null ? '' : ' held'}"><rect x="${pos[0] - 15}" y="${pos[1] - 9}" width="30" height="18" rx="5"/><text x="${pos[0]}" y="${pos[1] + 4}">F${f + 1}</text></g>`;
  }).join('');
  return `<svg viewBox="240 6 320 308" class="c7p-svg" role="img" aria-label="Five philosophers at a round table"><circle cx="${cx}" cy="${cy}" r="${R - 30}" class="c7p-table"/>${forks}${plates}</svg>`;
}
function renderPhil() {
  const st = S(), r = st.result;
  if (!r) { $('#c7-stage').innerHTML = `${tableSVG(null, [])}<p class="quiet small">Philosopher i shares fork i with the left neighbour and fork i+1 with the right one. Pick a rule, predict, then check.</p>`; return; }
  const show = r.canDeadlock ? r.deadlockState : r.mostState;
  const eating = show.th.map((_, t) => t).filter((t) => !isDone(show, t) && currentOp(show, t).mark);
  const cap = r.canDeadlock
    ? `<b>A deadlock the computer found</b> after ${r.deadlockSchedule.length} steps: every philosopher holds one fork and waits for the next.`
    : `<b>The most that ever eat at once: ${r.mostMarked}</b>${r.mostMarked > 1 ? `, for example philosophers ${eating.map((t) => t + 1).join(' and ')}` : ''}.`;
  $('#c7-stage').innerHTML = `${tableSVG(show, eating)}<p class="c7p-cap">${cap}</p>`;
}
function runPhil() {
  const a = act(), st = S();
  const r = ccReach(ccPhilosophers(5, st.strategy));
  st.result = { ...r, strategy: st.strategy, prediction: st.prediction };
  st.tried[st.strategy] = r;
  const ok = a.predict[st.prediction].test(r);
  st.prediction = null; renderPhilSide(); renderPhil();
  const passed = [!!st.tried.left, Object.values(st.tried).some((x) => !x.canDeadlock), Object.values(st.tried).some((x) => !x.canDeadlock && x.mostMarked >= 2)];
  markGoals(passed);
  const label = CC_PHIL_STRATEGIES.find((s) => s.id === st.strategy).label;
  let box = `<div class="predict-result ${ok ? 'right' : 'wrong'}"><b>${ok ? 'Your prediction was right.' : 'Not what you predicted.'}</b> “${esc(label)}”:
    the computer visited all ${r.states.toLocaleString()} reachable states and ${r.canDeadlock ? '<b>found a deadlock</b>.' : `found <b>no deadlock</b>. At most ${r.mostMarked} ${r.mostMarked === 1 ? 'philosopher eats' : 'eat'} at once.`}</div>`;
  if (passed.every(Boolean)) { markLearnDone(a.id); box += doneBox(a); }
  else {
    const nudge = !passed[0] ? 'Try the obvious rule first: everyone left, then right.' : !passed[1] ? 'Deadlock needs a cycle of waiting. Which rule makes a full circle of "holding one, waiting for the next" impossible?' : 'One big lock never deadlocks, but look how many eat at once. Five forks are enough for two. Find a rule that keeps that.';
    box += `<div class="nudge"><span class="label">Try this</span><p>${esc(nudge)}</p></div>`;
  }
  $('#c7-result').innerHTML = box;
}

// ---- c3: spot the deadlock (resource-allocation graph)
function ragSVG(g, reveal) {
  const W = 800, px = (i, n) => (W / (n + 1)) * (i + 1);
  const P = Object.fromEntries(g.procs.map((p, i) => [p, [px(i, g.procs.length), 70]]));
  const Rr = Object.fromEntries(g.res.map((r, i) => [r, [px(i, g.res.length), 240]]));
  const cyc = new Set(reveal && g.cycle ? g.cycle : []);
  const hotHold = (r) => reveal && g.cycle && g.cycle.some((p) => g.wants[p] === r) && cyc.has(g.holds[r]);
  const edge = ([x1, y1], [x2, y2], cls, gap1, gap2) => {
    const d = Math.hypot(x2 - x1, y2 - y1), ux = (x2 - x1) / d, uy = (y2 - y1) / d;
    return `<line x1="${x1 + ux * gap1}" y1="${y1 + uy * gap1}" x2="${x2 - ux * gap2}" y2="${y2 - uy * gap2}" class="${cls}" marker-end="url(#c7-arrow)"/>`;
  };
  const holdEdges = g.res.filter((r) => g.holds[r]).map((r) => edge(Rr[r], P[g.holds[r]], `c7r-hold${hotHold(r) ? ' hot' : ''}`, 28, 34)).join('');
  const wantEdges = g.procs.filter((p) => g.wants[p]).map((p) => edge(P[p], Rr[g.wants[p]], `c7r-want${reveal && cyc.has(p) ? ' hot' : ''}`, 32, 30)).join('');
  return `<svg viewBox="0 0 800 300" class="c7r-svg" role="img" aria-label="Resource-allocation graph">
    <defs><marker id="c7-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" class="c7r-head"/></marker></defs>
    ${holdEdges}${wantEdges}
    ${g.procs.map((p) => `<g class="c7r-p${reveal && g.stuck.includes(p) ? ' stuck' : ''}"><circle cx="${P[p][0]}" cy="${P[p][1]}" r="30"/><text x="${P[p][0]}" y="${P[p][1] + 6}">${p}</text></g>`).join('')}
    ${g.res.map((r) => `<g class="c7r-r"><rect x="${Rr[r][0] - 28}" y="${Rr[r][1] - 24}" width="56" height="48" rx="6"/><text x="${Rr[r][0]}" y="${Rr[r][1] + 6}">${r}</text></g>`).join('')}
  </svg>`;
}
function renderRag() {
  const st = S(), g = st.q;
  $('#c7-stage').innerHTML = `<div class="c7r-legend small"><span><i class="solid"></i> resource → process: holds it</span><span><i class="dashed"></i> process → resource: waiting for it</span><span>Right in a row: <b>${st.right}</b></span></div>
    ${ragSVG(g, st.answered)}
    <fieldset class="c7v-choices"><legend>These processes can never finish:</legend>
      ${g.procs.map((p) => `<label class="c7v-chip${st.answered ? (g.stuck.includes(p) ? ' yes' : ' no') : ''}"><input type="checkbox" data-p="${p}" ${st.picked.has(p) ? 'checked' : ''} ${st.answered ? 'disabled' : ''}> <span class="mono">${p}</span></label>`).join('')}</fieldset>
    <div class="result-actions">${st.answered ? '<button class="btn" data-action="c7-r-next">Next graph</button>' : '<button class="btn" data-action="c7-r-check" data-none="0">Check: the ticked ones are stuck</button><button class="btn ghost" data-action="c7-r-check" data-none="1">No deadlock</button>'}</div>`;
  $('#c7-result').innerHTML = st.last;
}
function checkRag(none) {
  const a = act(), st = S(), g = st.q;
  const picked = none ? [] : g.procs.filter((p) => st.picked.has(p));
  if (!none && !picked.length) { $('#c7-result').innerHTML = '<div class="result-box fail"><p>Tick the processes that are stuck, or press "No deadlock".</p></div>'; return; }
  const right = picked.length === g.stuck.length && picked.every((p) => g.stuck.includes(p));
  st.right = right ? st.right + 1 : 0; st.answered = true;
  const chain = (p) => `${p} waits for ${g.wants[p]}, held by ${g.holds[g.wants[p]]}`;
  let why;
  if (!g.cycle) {
    const free = g.procs.filter((p) => !g.wants[p]);
    why = `There is no cycle, so no deadlock. ${free.join(' and ')} ${free.length === 1 ? 'is' : 'are'} not waiting for anything, so ${free.length === 1 ? 'it' : 'they'} can finish and release ${free.length === 1 ? 'its' : 'their'} resources, and then the ones waiting on ${free.length === 1 ? 'it' : 'them'} can go.`;
  } else {
    const extra = g.stuck.filter((p) => !g.cycle.includes(p));
    why = `Cycle: ${g.cycle.map(chain).join('; ')}. ${g.cycle.length === 2 ? 'Both' : 'All'} wait for each other forever.${extra.length ? ` ${extra.map(chain).join('; ')}, so ${extra.length === 1 ? 'it is' : 'they are'} stuck too.` : ''}`;
  }
  st.last = `<div class="predict-result ${right ? 'right' : 'wrong'}"><b>${right ? 'Correct.' : 'Not quite.'}</b> ${esc(why)}</div>`;
  const passed = [st.right >= 3];
  markGoals(passed);
  if (passed[0]) { markLearnDone(a.id); st.last += doneBox(a); }
  renderRag();
}

// ------------------------------------------------------------------ register
registerChapter({
  id: 'concurrency', number: 7, part: 'theory', status: 'ready',
  title: 'Concurrency',
  tagline: 'Many threads, one memory',
  intro: 'Threads share everything, so the order they run in can change the answer. Watch it go wrong step by step, then learn the tools that make it right.',
  scenes: SCENES,
  activities: ACTS.map((x) => ({ id: x.id, title: x.title })),
  startActivity(id) { startConc(id); },
  renderActivity() { renderConc(); },
  topics: [
    'Threads: what they share and what each one owns',
    'Race conditions and why count++ is not one step',
    'Critical sections and locks (mutual exclusion)',
    'Semaphores, and the producer–consumer (bounded buffer) problem',
    'Deadlock: the four conditions, lock ordering, resource-allocation graphs',
    'Classic problems: dining philosophers, readers–writers',
  ],
  realWorld: 'The Arcade game Lock Step uses the same thread machine: there you play the scheduler and try to break, then fix, the code from this chapter.',
  handles: [
    { type: 'scene', title: 'Readers and writers', idea: 'Many readers may share a lock, but a writer needs it alone. Show how a steady stream of readers can starve a writer, and the fix that queues new readers behind a waiting writer.' },
    { type: 'activity', title: 'Build a lock from test-and-set', idea: 'Give the student an atomic test-and-set step and let them write a spinlock, then prove it with explore(). Add an op to src/sim/threads.js and a level with the reference solution in its test.', verify: 'A lock built from a plain load and store fails some ordering; one built from test-and-set passes every ordering.' },
    { type: 'activity', title: 'Banker\'s algorithm, step by step', idea: 'Avoidance instead of detection: the student grants or refuses requests and the banker\'s safety check explains each decision. The algorithm already exists and is tested in src/sim/practice.js (bankerSafe, bankerRequest).' },
    { type: 'engine', title: 'Condition variables', idea: 'Add cv_wait (release the lock and sleep) and cv_signal to the thread machine, then a level showing why the wait must be in a while loop, not an if.' },
  ],
});

// ------------------------------------------------------------------ events (only while a Chapter 7 activity is open)
const inConc = () => learn.chapter === 'concurrency' && learn.mode === 'activity' && learn.conc;
document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-action]');
  if (!el || el.disabled || !inConc()) return;
  const a = el.dataset.action, st = S();
  if (a === 'c7-v-check') checkValues();
  else if (a === 'c7-v-next') { st.q = ccMakeValuesQuestion(newSeed()); st.picked = new Set(); st.answered = false; st.last = ''; renderValues(); }
  else if (a === 'c7-p-run') runPhil();
  else if (a === 'c7-r-check') checkRag(el.dataset.none === '1');
  else if (a === 'c7-r-next') { st.q = ccMakeRag(newSeed()); st.picked = new Set(); st.answered = false; st.last = ''; renderRag(); }
});
document.addEventListener('change', (e) => {
  if (!inConc()) return;
  const st = S(), t = e.target;
  if (t.dataset.v !== undefined) { const v = Number(t.dataset.v); if (t.checked) st.picked.add(v); else st.picked.delete(v); }
  if (t.dataset.p !== undefined) { if (t.checked) st.picked.add(t.dataset.p); else st.picked.delete(t.dataset.p); }
  if (t.name === 'c7strat') { st.strategy = t.value; st.prediction = null; renderPhilSide(); }
  if (t.name === 'c7pred') { st.prediction = Number(t.value); renderPhilSide(); }
});
