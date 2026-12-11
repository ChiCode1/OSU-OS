// Kernel Panic — a real-time game: you are the kernel. Events stream into your inbox; handle each one by
// dragging the right process to the right place (or pressing Resume). Events, moves, arrival rules and the
// process machine live in src/sim/kernel.js (tested); this file runs the clock, drag and drop, and scoring.
/* global KINDS, EVENTS, KERNEL_LEVELS, KERNEL_TERMS, ZONES, NEW_PROC, STRIKES, kApply, kPossible, kDescribe, kExplain, expectedMove, isRightMove,
   moveWords, arrivalTypes, resolveEvent, pickArrival, kernelStars, eventPoints, startLevel, $, esc, renderStats */

const KP_KEY = 'osu-os-kernel-v1';
function loadKp() {
  try { const p = JSON.parse(localStorage.getItem(KP_KEY)); if (p && p.stars) return p; } catch (e) { /* storage unavailable */ }
  return { stars: {}, best: {}, misses: {} };
}
let kpProgress = loadKp();
function saveKp() { try { localStorage.setItem(KP_KEY, JSON.stringify(kpProgress)); } catch (e) { /* ignore */ } }
const kpStars = () => Object.values(kpProgress.stars).reduce((a, b) => a + b, 0);

const KP_SHORT = {
  read_disk: 'read() from the disk', write_screen: 'write() to the screen', fork: 'fork()', exit: 'exit()', read_key: 'read() from the keyboard',
  timer: 'Timer goes off', disk_done: 'Disk finishes', key_press: 'Key pressed', page_ok: 'Page fault: page is on disk',
  page_bad: 'Page fault: bad address', div_zero: 'Divide by zero', privileged: 'Privileged instruction in user mode',
};
const KP_SOURCE = { syscall: 'A program asked: system call', interrupt: 'A device: interrupt', exception: 'The CPU caught it: exception' };
const KP_TICK = 250;

let kp = null;
function stopKp() { if (kp && kp.timer) clearInterval(kp.timer); if (kp) kp.timer = null; }

// ------------------------------------------------------------------ map
function renderKpMap() {
  stopKp(); kp = null;
  const cards = KERNEL_LEVELS.map((l, i) => {
    const stars = kpProgress.stars[l.id] || 0, locked = i > 0 && !(kpProgress.stars[KERNEL_LEVELS[i - 1].id] >= 1);
    return `<button class="level-card rush-card${locked ? ' locked' : ''}" data-action="kp-open" data-id="${l.id}" ${locked ? 'disabled' : ''}>
      <span class="rush-num">${i + 1}</span><span class="rush-card-body"><b>${esc(l.title)}</b><span class="small quiet">${l.count} events</span></span>
      <span class="stars" aria-label="${stars} of 3 stars">${'★'.repeat(stars)}<span class="off">${'★'.repeat(3 - stars)}</span></span>
      ${kpProgress.best[l.id] != null ? `<span class="small quiet">Best ${kpProgress.best[l.id]}</span>` : locked ? '<span class="small quiet">Earn a star on the last level</span>' : ''}
    </button>`;
  }).join('');
  $('#main').innerHTML = `
    <div class="level-head"><button class="link-btn" data-action="arcade-home">← Arcade</button><p class="eyebrow">The kernel game</p><h1>Kernel Panic</h1>
      <p class="lede">You are the operating system's kernel. Programs make requests, devices interrupt, programs crash. Every event freezes the programs until you deal with it. Handle events fast and right, and the computer flies. Three mistakes and it is a kernel panic.</p></div>
    <div class="rush-how panel">
      <div><b>Events arrive</b><p>Each one lands in your inbox with a fuse. Deal with the one at the front.</p></div>
      <div><b>Drag to handle</b><p>Move the right process to the right place: waiting for the disk, back to the ready queue, finished, or killed. Or press Resume.</p></div>
      <div><b>Keep programs running</b><p>You score for every event handled, for streaks, and for every second the programs get to run.</p></div>
      <div><b>Three strikes</b><p>A wrong move or a burnt-out fuse is a strike. You always see what you should have done.</p></div>
    </div>
    <div class="rush-map pf-map">${cards}</div>`;
}

// ------------------------------------------------------------------ run
function openKp(id) {
  stopKp();
  const level = KERNEL_LEVELS.find((l) => l.id === id);
  const run = startLevel(level, Math.floor(Math.random() * 1e9));
  kp = { level, run, inbox: [], head: null, fuse: 0, handled: 0, score: 0, streak: 0, mistakes: [], strikes: 0,
    sinceArrival: level.every, toast: null, floats: [], phase: 'intro', paused: false, selected: null, timer: null, changed: null };
  renderKp();
}
function startKp() { kp.phase = 'play'; kp.timer = setInterval(tickKp, KP_TICK); renderKp(); }

function tickKp() {
  if (kp.paused || kp.phase !== 'play') return;
  const lv = kp.level, run = kp.run;
  let redraw = false;
  // programs make progress only while the kernel has nothing to do
  if (!kp.head && !kp.inbox.length && run.m.running) kp.score += 2.5; // 10 points per second
  // arrivals
  kp.sinceArrival += KP_TICK;
  const pendingTypes = [...(kp.head ? [kp.head.type] : []), ...kp.inbox];
  if (kp.sinceArrival >= lv.every && kp.handled + pendingTypes.length < lv.count) {
    kp.sinceArrival = 0;
    const t = pickArrival(arrivalTypes(run.m, lv.types, pendingTypes), run.r, lv.review ? kpProgress.misses : {});
    if (t) { kp.inbox.push(t); redraw = true; }
    else if (lv.auto) { // level 1: finished disk reads are handled for you, so sleepers come back
      for (const a of lv.auto) if (kPossible(run.m, a)) { const ev = resolveEvent(run.m, a); run.m = kApply(run.m, ev); kp.changed = ev.target; kpFloat(`${ev.target} woke up: the disk finished`, 'info'); redraw = true; break; }
    }
  }
  // the front of the inbox becomes the event you are handling
  if (!kp.head && kp.inbox.length) { advanceHead(); redraw = true; }
  if (kp.head) {
    kp.fuse -= KP_TICK / 1000;
    if (kp.fuse <= 0) mistake('Too slow');
    else if (!kpDrag.active) { const f = $('#kp-fuse'); if (f) f.style.width = `${Math.max(0, (kp.fuse / lv.fuse) * 100)}%`; }
  }
  if (!kpDrag.active) { if (redraw) renderKp(); else { const s = $('#kp-score'); if (s) s.textContent = Math.round(kp.score); } }
}
function advanceHead() {
  while (kp.inbox.length) {
    const ev = resolveEvent(kp.run.m, kp.inbox.shift());
    if (ev) { kp.head = ev; kp.fuse = kp.level.fuse; kp.selected = null; return; }
  }
  kp.head = null;
}
function kpFloat(text, kind) { kp.floats.push({ text, kind, at: Date.now() }); kp.floats = kp.floats.slice(-3); }

/** The player did something with the event at the front. */
function handle(move) {
  if (!kp || kp.phase !== 'play' || !kp.head || kp.paused) return;
  const ev = kp.head;
  if (isRightMove(ev, move)) {
    kp.streak++;
    const pts = eventPoints(kp.streak, kp.fuse, kp.level.fuse);
    kp.score += pts;
    kpProgress.misses[ev.type] = Math.max(0, (kpProgress.misses[ev.type] || 0) - 1);
    kpFloat(`+${pts}${kp.streak > 1 ? `  streak ×${kp.streak}` : ''}`, 'good');
    kp.toast = null;
    finishEvent(ev);
  } else mistake(move.kind === 'resume' ? 'Not that one' : `${move.proc === NEW_PROC ? 'The new process' : move.proc} does not go to ${ZONES[move.zone]}`);
}
function mistake(what) {
  const ev = kp.head;
  kp.strikes++; kp.streak = 0;
  kpProgress.misses[ev.type] = (kpProgress.misses[ev.type] || 0) + 1;
  kp.mistakes.push(ev);
  kp.toast = { what, right: moveWords(ev), why: kExplain(ev) };
  finishEvent(ev);
}
function finishEvent(ev) {
  const mv = expectedMove(ev);
  kp.run.m = kApply(kp.run.m, ev); // the right handling always happens, so the story stays consistent
  kp.changed = mv.kind === 'drag' ? (mv.proc === NEW_PROC ? kp.run.m.procs[kp.run.m.procs.length - 1].name : mv.proc) : null;
  kp.handled++; kp.head = null; kp.selected = null;
  saveKp();
  if (kp.strikes >= STRIKES) return endKp(true);
  if (kp.handled >= kp.level.count) return endKp(false);
  advanceHead();
  renderKp();
}
function endKp(panic) {
  stopKp();
  const lv = kp.level, stars = panic ? 0 : kernelStars(kp.strikes), score = Math.round(kp.score);
  if (!panic) {
    if (stars > (kpProgress.stars[lv.id] || 0)) kpProgress.stars[lv.id] = stars;
    if (score > (kpProgress.best[lv.id] ?? -1)) kpProgress.best[lv.id] = score;
  }
  saveKp(); renderStats();
  kp.phase = panic ? 'panic' : 'end'; kp.stars = stars; kp.finalScore = score;
  renderKp();
}

// ------------------------------------------------------------------ drawing
function kpChip(p, extra = '') {
  const tag = p.state === 'waiting' ? `<span class="small">${p.waitFor}</span>` : p.state === 'done' ? `<span class="small">${p.end === 'kill' ? 'killed' : 'exited'}</span>` : '';
  const can = kp.phase === 'play' && p.state !== 'done';
  return `<span class="kp-proc s-${p.state}${kp.changed === p.name ? ' moved' : ''}${kp.selected === p.name ? ' sel' : ''}${extra}" ${can ? `data-proc="${esc(p.name)}" tabindex="0" role="button" aria-label="${esc(p.name)}, ${p.state}"` : ''}>${esc(p.name)} ${tag}</span>`;
}
function kpZone(id, label, inner, cls = '') {
  return `<div class="kp-zone z-${id}${cls}" data-zone="${id}"><span class="label">${esc(label)}</span><div class="kp-zone-in">${inner || '<span class="quiet small">empty</span>'}</div></div>`;
}
function renderKp() {
  const lv = kp.level, i = KERNEL_LEVELS.indexOf(lv);
  if (kp.phase === 'end' || kp.phase === 'panic') return renderKpEnd();
  const head = `<div class="level-head"><button class="link-btn" data-action="kp-home">← All levels</button><p class="eyebrow">Level ${i + 1} of ${KERNEL_LEVELS.length}</p><h1>${esc(lv.title)}</h1><p class="lede">${esc(lv.intro)}</p></div>`;
  if (kp.phase === 'intro') {
    $('#main').innerHTML = `${head}<section class="panel"><h3>How to handle events</h3>
      <div class="kp-howto"><div><b>read() from the disk, or a page fault</b><p>Drag the running program to <i>Waiting for disk</i>.</p></div>
      <div><b>The disk finishes, a key is pressed</b><p>Drag the waiting program to the <i>Ready queue</i>.</p></div>
      <div><b>The timer goes off</b><p>Drag the running program to the back of the <i>Ready queue</i>.</p></div>
      <div><b>exit()</b><p>Drag it to <i>Finished</i>. A crash or illegal instruction goes to <i>Kill</i>.</p></div>
      <div><b>fork()</b><p>Drag the new process to the <i>Ready queue</i>.</p></div>
      <div><b>Quick requests like write()</b><p>Press <i>Resume</i>: the same program carries on.</p></div></div>
      <p class="small quiet">The scheduler puts the next ready program on the CPU by itself. Press Space to pause.</p>
      <div class="result-actions"><button class="btn" data-action="kp-start">Start</button></div></section>`;
    return;
  }
  const m = kp.run.m, ev = kp.head, by = (s) => m.procs.filter((p) => p.state === s);
  const running = m.running && m.procs.find((p) => p.name === m.running);
  const ready = m.ready.map((n) => m.procs.find((p) => p.name === n));
  const showKb = lv.types.includes('read_key');
  const card = (type, i2) => `<div class="kp-ev k-${EVENTS[type].kind} queued"><span class="small">${esc(KP_SOURCE[EVENTS[type].kind])}</span><b>${esc(KP_SHORT[type])}</b></div>`;
  const headCard = ev ? `<div class="kp-ev k-${EVENTS[ev.type].kind} front"><span class="small">${esc(KP_SOURCE[EVENTS[ev.type].kind])}</span><b class="kp-ev-title">${esc(kDescribe(ev))}</b>
      <div class="kp-fuse"><span id="kp-fuse" style="width:${(kp.fuse / lv.fuse) * 100}%"></span></div>
      ${EVENTS[ev.type].action === 'create' ? `<div class="kp-newproc"><span class="kp-proc s-ready new${kp.selected === NEW_PROC ? ' sel' : ''}" data-proc="${NEW_PROC}" tabindex="0" role="button" aria-label="the new process">new process</span><span class="small quiet">drag it where it belongs</span></div>` : ''}</div>`
    : '<div class="kp-ev idle"><b>Inbox empty</b><span class="small">Programs are running. Nice and quiet.</span></div>';
  const floats = kp.floats.filter((f) => Date.now() - f.at < 2500).map((f) => `<span class="float ${f.kind === 'good' ? 'good' : f.kind === 'info' ? '' : 'bad'}" style="animation-delay:-${Date.now() - f.at}ms">${esc(f.text)}</span>`).join('');
  $('#main').innerHTML = `${head}
    <div class="rush-hud">
      <div class="hud-l"><b class="hud-title">${esc(lv.title)}</b><span class="mono">${kp.handled} / ${lv.count} handled</span></div>
      <div class="hud-m"><span class="hud-score" id="kp-score">${Math.round(kp.score)}</span>${kp.streak > 1 ? `<span class="streak">streak ×${kp.streak}</span>` : ''}</div>
      <div class="hud-r"><span class="lives" aria-label="${STRIKES - kp.strikes} chances left">${'♥'.repeat(STRIKES - kp.strikes)}<span class="off">${'♥'.repeat(kp.strikes)}</span></span>
        <button class="btn ghost small-btn" data-action="kp-pause">${kp.paused ? 'Resume game' : 'Pause'}</button></div>
    </div>
    <div class="rush-floats" aria-live="polite">${floats}</div>
    ${kp.paused ? '<div class="rush-paused">Paused. Press Space or Resume game to continue.</div>' : ''}
    ${kp.toast ? `<div class="predict-result wrong kp-toast"><b>${esc(kp.toast.what)}.</b> The right move: ${esc(kp.toast.right)}. <span class="small">${esc(kp.toast.why)}</span></div>` : ''}
    <div class="kp-board">
      <section class="kp-inbox"><span class="label">Inbox</span>${headCard}${kp.inbox.map(card).join('')}</section>
      <section class="kp-machine2">
        <div class="kp-cpu ${ev ? 'kernel' : 'user'}"><span class="label">CPU</span><span class="kp-mode">${ev ? 'KERNEL MODE: programs frozen' : 'USER MODE: programs running'}</span>
          <div class="kp-cpu-in">${running ? kpChip(running) : '<span class="quiet">idle</span>'}${ev && EVENTS[ev.type].action === 'return' || ev ? '<button class="btn small-btn kp-resume" data-action="kp-resume">Resume</button>' : ''}</div></div>
        ${kpZone('ready', 'Ready queue (front on the left)', ready.map((p) => kpChip(p)).join(''))}
        <div class="kp-waits">${kpZone('disk', 'Waiting for disk', by('waiting').filter((p) => p.waitFor === 'disk').map((p) => kpChip(p)).join(''))}
          ${showKb ? kpZone('keyboard', 'Waiting for keyboard', by('waiting').filter((p) => p.waitFor === 'keyboard').map((p) => kpChip(p)).join('')) : ''}</div>
        <div class="kp-ends">${kpZone('done', 'Finished', by('done').filter((p) => p.end !== 'kill').map((p) => kpChip(p)).join(''))}${kpZone('kill', 'Kill (error)', by('done').filter((p) => p.end === 'kill').map((p) => kpChip(p)).join(''))}</div>
      </section>
    </div>`;
}

function renderKpEnd() {
  const lv = kp.level, i = KERNEL_LEVELS.indexOf(lv), next = KERNEL_LEVELS[i + 1], panic = kp.phase === 'panic';
  const seen = [...new Set(kp.run.m.log)];
  $('#main').innerHTML = `
    <div class="level-head"><button class="link-btn" data-action="kp-home">← All levels</button><p class="eyebrow">Level ${i + 1} · ${esc(lv.title)}</p><h1>${panic ? 'KERNEL PANIC' : kp.stars === 3 ? 'Flawless kernel' : 'Machine survived'}</h1>
      ${panic ? '<p class="lede">Three mistakes and the machine went down. Real kernels panic when they hit a state they cannot recover from. Yours can try again.</p>' : ''}</div>
    <div class="rush-result">
      <section class="panel rush-score-card${panic ? ' kp-panic' : ''}"><div class="big-stars" aria-label="${kp.stars} of 3 stars">${'★'.repeat(kp.stars)}<span class="off">${'★'.repeat(3 - kp.stars)}</span></div>
        <div class="hud-score">${kp.finalScore}</div><p class="quiet">${kp.handled} events handled · ${kp.strikes} mistake${kp.strikes === 1 ? '' : 's'} · ★★ at most one mistake, ★★★ none</p>
        <div class="result-actions"><button class="btn" data-action="kp-again">Play again</button>${next && kp.stars ? `<button class="btn" data-action="kp-open" data-id="${next.id}">Next: ${esc(next.title)}</button>` : ''}${kp.mistakes.length ? '<button class="btn ghost" data-action="kp-open" data-id="k5">Practise your mistakes</button>' : ''}</div></section>
      <section class="panel"><h3>Cheat sheet</h3><div class="table-wrap"><table class="data"><tr><th>Event</th><th>Kind</th><th>Move</th></tr>
        ${seen.map((t) => `<tr><td>${esc(KP_SHORT[t])}</td><td>${esc(KINDS[EVENTS[t].kind].label)}</td><td class="small">${esc(moveWords({ type: t, actor: 'the program', target: 'the waiting program' }))}</td></tr>`).join('')}</table></div></section>
    </div>
    ${kp.mistakes.length ? `<section class="panel why-lost"><h3>Your mistakes, and why</h3><ul>${kp.mistakes.map((ev) => `<li><b>${esc(kDescribe(ev))}</b> Right move: ${esc(moveWords(ev))}.<br>${esc(kExplain(ev))}</li>`).join('')}</ul></section>` : ''}
    <section class="panel"><h3>Words</h3><dl class="terms">${KERNEL_TERMS.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl></section>`;
}

// ------------------------------------------------------------------ input: drag and drop, click, keys
const kpDrag = { proc: null, ghost: null, x0: 0, y0: 0, active: false };
document.addEventListener('pointerdown', (e) => {
  const el = e.target.closest('[data-proc]');
  if (!el || !kp || kp.phase !== 'play' || e.button > 0) return;
  Object.assign(kpDrag, { proc: el.dataset.proc, x0: e.clientX, y0: e.clientY, active: false, ghost: null });
});
document.addEventListener('pointermove', (e) => {
  if (!kpDrag.proc) return;
  if (!kpDrag.active && Math.hypot(e.clientX - kpDrag.x0, e.clientY - kpDrag.y0) < 8) return;
  if (!kpDrag.active) {
    kpDrag.active = true;
    const src = document.querySelector(`[data-proc="${CSS.escape(kpDrag.proc)}"]`);
    kpDrag.ghost = (src || document.createElement('span')).cloneNode(true);
    kpDrag.ghost.classList.add('drag-ghost'); document.body.appendChild(kpDrag.ghost); document.body.classList.add('dragging');
  }
  kpDrag.ghost.style.left = `${e.clientX}px`; kpDrag.ghost.style.top = `${e.clientY}px`;
  document.querySelectorAll('.kp-zone.over').forEach((z) => z.classList.remove('over'));
  const over = document.elementFromPoint(e.clientX, e.clientY);
  const z = over && over.closest('[data-zone]');
  if (z) z.classList.add('over');
});
document.addEventListener('pointerup', (e) => {
  if (!kpDrag.proc) return;
  const was = kpDrag.active, proc = kpDrag.proc;
  if (kpDrag.ghost) kpDrag.ghost.remove();
  document.body.classList.remove('dragging');
  kpDrag.proc = null; kpDrag.active = false;
  if (!was) return; // a click: handled by the click listener
  const over = document.elementFromPoint(e.clientX, e.clientY);
  const z = over && over.closest('[data-zone]');
  kpDrag.justDropped = true; setTimeout(() => { kpDrag.justDropped = false; }, 0);
  if (z) handle({ kind: 'drag', proc, zone: z.dataset.zone });
  else renderKp();
});
document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-action], [data-proc], [data-zone]');
  if (!el) return;
  const a = el.dataset.action;
  if (a === 'kp-home') { renderKpMap(); window.scrollTo(0, 0); return; }
  if (a === 'kp-open') { openKp(el.dataset.id); window.scrollTo(0, 0); return; }
  if (!kp) return;
  if (a === 'kp-start') startKp();
  else if (a === 'kp-again') { openKp(kp.level.id); window.scrollTo(0, 0); }
  else if (a === 'kp-pause') { kp.paused = !kp.paused; renderKp(); }
  else if (a === 'kp-resume') handle({ kind: 'resume' });
  else if (kp.phase === 'play' && !kpDrag.justDropped && el.dataset.proc) { kp.selected = el.dataset.proc === kp.selected ? null : el.dataset.proc; renderKp(); }
  else if (kp.phase === 'play' && el.dataset.zone && kp.selected) handle({ kind: 'drag', proc: kp.selected, zone: el.dataset.zone });
});
document.addEventListener('keydown', (e) => {
  if (!kp || kp.phase !== 'play' || e.target.closest('input, textarea, select')) return;
  if (e.code === 'Space') { e.preventDefault(); kp.paused = !kp.paused; renderKp(); }
  else if (e.key === 'Enter' && e.target.dataset && e.target.dataset.proc) { kp.selected = e.target.dataset.proc; renderKp(); }
});
document.addEventListener('visibilitychange', () => { if (document.hidden && kp && kp.phase === 'play' && !kp.paused) { kp.paused = true; renderKp(); } });
