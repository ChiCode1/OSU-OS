// Lock Step — the concurrency game screen. The machine, levels and the every-ordering explorer live in
// src/sim/threads.js (tested); this file draws the threads, turns clicks into steps, and shows the proofs.
/* global LOCK_LEVELS, LOCK_TERMS, initState, step, runnable, blockedBy, isDone, currentOp, judge, explore, replay, predictOptions,
   $, esc, renderStats */

const LK_KEY = 'osu-os-lock-v1';
function loadLk() {
  try { const p = JSON.parse(localStorage.getItem(LK_KEY)); if (p && p.goals) return p; } catch (e) { /* storage unavailable */ }
  return { goals: {}, choice: {} };
}
let lkProgress = loadLk();
function saveLk() { try { localStorage.setItem(LK_KEY, JSON.stringify(lkProgress)); } catch (e) { /* ignore */ } }
const lkStarsFor = (id) => (lkProgress.goals[id] || []).length;
const lkStars = () => LOCK_LEVELS.reduce((a, l) => a + lkStarsFor(l.id), 0);

let lk = null;
function stopLk() { if (lk && lk.timer) clearTimeout(lk.timer); if (lk) lk.timer = null; }

// ------------------------------------------------------------------ map
function renderLkMap() {
  stopLk(); lk = null;
  const cards = LOCK_LEVELS.map((l, i) => {
    const stars = lkStarsFor(l.id);
    const locked = i > 0 && lkStarsFor(LOCK_LEVELS[i - 1].id) < 1;
    return `<button class="level-card rush-card${locked ? ' locked' : ''}" data-action="lk-open" data-id="${l.id}" ${locked ? 'disabled' : ''}>
      <span class="rush-num">${i + 1}</span><span class="rush-card-body"><b>${esc(l.title)}</b></span>
      <span class="kind-tag ${l.choices ? 'k-rule' : 'k-hand'}">${l.choices ? 'Fix the code' : 'Break it'}</span>
      <span class="stars" aria-label="${stars} of 3 stars">${'★'.repeat(stars)}<span class="off">${'★'.repeat(3 - stars)}</span></span>
      ${locked ? '<span class="small quiet">Earn a star on the last level</span>' : ''}
    </button>`;
  }).join('');
  $('#main').innerHTML = `
    <div class="level-head"><button class="link-btn" data-action="arcade-home">← Arcade</button><p class="eyebrow">The concurrency game</p><h1>Lock Step</h1>
      <p class="lede">Threads share memory, and the scheduler can switch between them after any single step. You play the scheduler: pick which thread runs next and find the orderings that break the program. Then fix the code, and the game proves it by trying every possible ordering.</p></div>
    <div class="rush-how panel">
      <div><b>One step at a time</b><p>Each line of code is one or more atomic steps. Click a thread's button to run its next step.</p></div>
      <div><b>Break it</b><p>Find an ordering that gives the wrong answer, gets threads stuck, or breaks a buffer.</p></div>
      <div><b>Fix it</b><p>Add locks or semaphores, or change their order, so that no ordering can go wrong.</p></div>
      <div><b>Proof, not luck</b><p>"It worked when I ran it" proves nothing. The game runs every possible ordering and counts the outcomes.</p></div>
    </div>
    <div class="rush-map pf-map">${cards}</div>
    <p class="quiet small">Each level has three goals; each goal is a star. Chapter 7 (Concurrency) in Learn explains the ideas behind these levels.</p>`;
}

// ------------------------------------------------------------------ level
function openLk(id) {
  stopLk();
  const level = LOCK_LEVELS.find((l) => l.id === id);
  const choice = lkProgress.choice[id] || level.defaultChoice;
  lk = { level, choice, s: null, undo: [], proof: null, predict: null, predicted: null, msg: '', timer: null, watching: false };
  resetLk(); renderLk();
}
function resetLk() {
  stopLk();
  lk.s = initState(lk.level.build(lk.choice)); lk.undo = []; lk.msg = ''; lk.watching = false; lk.watched = false;
}
const goalsDone = () => new Set(lkProgress.goals[lk.level.id] || []);
function award(i) {
  const id = lk.level.id, set = goalsDone();
  if (set.has(i)) return;
  set.add(i); lkProgress.goals[id] = [...set].sort(); saveLk(); renderStats();
}
function checkReach() {
  const j = judge(lk.level, lk.s);
  if (!j || lk.watching) return;
  lk.level.goals.forEach((g, i) => { if (g.kind === 'reach' && (g.when ?? lk.level.defaultChoice) === lk.choice && g.match(j)) award(i); });
}
function lkStep(t) {
  if (lk.watching || !runnable(lk.s).includes(t)) return;
  lk.undo.push(lk.s);
  lk.s = step(lk.s, t);
  checkReach();
  renderLk();
}

function opText(op) { return op ? op.text : 'finished'; }
function renderThreads() {
  const s = lk.s, j = judge(lk.level, s);
  return s.th.map((th, t) => {
    const pc = s.pcs[t], blk = blockedBy(s, t), done = isDone(s, t), op = currentOp(s, t);
    const lines = th.lines.map((text, li) => {
      const ops = th.ops.map((o, k) => ({ o, k })).filter((x) => x.o.line === li);
      const multi = ops.length > 1 || ops[0]?.o.text !== text;
      const here = ops.some((x) => x.k === pc);
      return `<div class="lk-line${here ? ' here' : ''}${ops.length && ops[ops.length - 1].k < pc ? ' past' : ''}"><code>${esc(text)}</code>
        ${multi ? `<div class="lk-ops">${ops.map((x) => `<span class="lk-op${x.k === pc ? ' here' : ''}${x.k < pc ? ' past' : ''}">${esc(x.o.text)}</span>`).join('')}</div>` : ''}</div>`;
    }).join('');
    const regs = Object.entries(s.regs[t]).map(([k, v]) => `${k} = ${v}`).join(' · ');
    const state = done ? '<span class="good-text">finished</span>' : blk ? `<span class="bad-text">waiting: ${blk.kind === 'lock' ? `lock ${blk.l} is held by ${esc(s.th[blk.holder].name)}` : `${blk.s} is 0`}</span>` : 'ready';
    const can = !j && !lk.watching && runnable(s).includes(t);
    return `<section class="lk-thread lane">
      <div class="lk-thread-head"><b>${esc(th.name)}</b><span class="small">${state}</span></div>
      <div class="lk-code">${lines}</div>
      <div class="small quiet">registers: ${regs || '—'}</div>
      <button class="btn" data-action="lk-step" data-t="${t}" ${can ? '' : 'disabled'}>Step ${esc(th.name)}${can ? `: ${esc(opText(op))}` : ''}<span class="kbd-hint"> (${t + 1})</span></button>
    </section>`;
  }).join('');
}
function renderShared() {
  const s = lk.s;
  const vars = Object.entries(s.vars).map(([k, v]) => `<div class="lk-var"><span class="label">${esc(k)}</span><b class="mono">${v}</b></div>`).join('');
  const locks = Object.entries(s.locks).map(([k, v]) => `<div class="lk-var"><span class="label">lock ${esc(k)}</span><b>${v === null ? 'free' : `held by ${esc(s.th[v].name)}`}</b></div>`).join('');
  const sems = Object.entries(s.sems).map(([k, v]) => `<div class="lk-var"><span class="label">semaphore ${esc(k)}</span><b class="mono">${v}</b></div>`).join('');
  const buf = Number.isFinite(s.cap) ? `<div class="lk-var"><span class="label">buffer (holds ${s.cap})</span><b class="mono">[${s.buf.map((x) => `item ${x}`).join(', ')}]</b></div>` : '';
  return `<section class="lane lk-shared"><span class="label">Shared memory</span><div class="lk-vars">${vars}${locks}${sems}${buf}</div></section>`;
}

function renderLk() {
  const lv = lk.level, s = lk.s, i = LOCK_LEVELS.indexOf(lv), done = goalsDone();
  const j = judge(lv, s);
  const next = LOCK_LEVELS[i + 1];
  const goalHtml = lv.goals.map((g, gi) => `<li class="${done.has(gi) ? 'pass' : ''}"><span class="goal-mark"></span>${esc(g.label)}${g.when && g.when !== lk.choice ? ` <span class="quiet small">(with “${esc(lv.choices.find((c) => c.id === g.when).label)}”)</span>` : ''}</li>`).join('');
  const chooser = lv.choices ? `<section class="panel lk-choose"><h3>The code</h3>
      <label class="rule-row" for="lk-choice"><span class="rule-n">✎</span><span>Synchronization</span><select id="lk-choice">${lv.choices.map((c) => `<option value="${c.id}" ${c.id === lk.choice ? 'selected' : ''}>${esc(c.label)}</option>`).join('')}</select></label>
      <div class="result-actions"><button class="btn" data-action="lk-prove">Prove it: try every ordering</button></div>
      ${lk.proof && lk.proof.choice === lk.choice ? proofHTML(lk.proof) : ''}</section>` : '';
  const end = j ? `<div class="predict-result ${j.good ? 'right' : 'wrong'}"><b>${j.good ? 'Correct.' : j.end === 'deadlock' ? 'Stuck.' : 'Broken.'}</b> ${esc(j.label)}<br><span class="small">${lk.watched ? 'The example ordering' : 'The order you chose'}: ${s.history.map((t) => esc(s.th[t].name.replace('Thread ', 'T'))).join(' → ')}</span></div>` : '';
  const predictGoal = lv.goals.findIndex((g) => g.kind === 'predict');
  let predict = '';
  if (predictGoal >= 0 && (j || done.size)) {
    const st = lk.predict || (lk.predict = explore(lv, lk.choice));
    const opts = predictOptions(st);
    predict = `<section class="panel lk-predict"><h3>Predict</h3><p>There are <b>${st.total}</b> possible orderings of these steps. How many of them give the right answer?</p>
      <div class="result-actions">${opts.map((o) => `<button class="btn ghost${lk.predicted === o ? (o === st.good ? ' right' : ' wrong') : ''}" data-action="lk-predict" data-n="${o}" ${lk.predicted != null ? 'disabled' : ''}>${o}</button>`).join('')}</div>
      ${lk.predicted != null ? `${lk.predicted === st.good ? '<p class="good-text"><b>Right.</b></p>' : '<p class="bad-text"><b>Not quite.</b></p>'}${statsHTML(st)}` : ''}</section>`;
  }
  $('#main').innerHTML = `
    <div class="level-head"><button class="link-btn" data-action="lk-home">← All levels</button><p class="eyebrow">Level ${i + 1} of ${LOCK_LEVELS.length}</p><h1>${esc(lv.title)}</h1><p class="lede">${esc(lv.intro)}</p></div>
    <div class="goal-row panel"><span class="label">Goals</span><ul class="goals">${goalHtml}</ul></div>
    ${chooser}
    <div class="lk-board">
      <div class="lk-threads">${renderThreads()}</div>
      ${renderShared()}
    </div>
    <div class="result-actions lk-controls"><button class="btn ghost" data-action="lk-undo" ${lk.undo.length && !lk.watching ? '' : 'disabled'}>Undo step</button><button class="btn ghost" data-action="lk-reset">Start over</button><button class="btn ghost" data-action="lk-random" ${j || lk.watching ? 'disabled' : ''}>Random step</button></div>
    ${end}
    ${predict}
    ${j || done.size ? `<section class="panel"><h3>What this level teaches</h3><p>${esc(lv.lesson)}</p></section>
      <div class="rush-brief"><section class="panel real-os"><h3>What real systems do</h3><p>${esc(lv.real)}</p></section>
      <section class="panel"><h3>Words</h3><dl class="terms">${LOCK_TERMS.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl></section></div>` : ''}
    ${done.size === 3 && next ? `<div class="result-actions"><button class="btn" data-action="lk-open" data-id="${next.id}">Next level: ${esc(next.title)}</button></div>` : done.size && next ? `<p class="quiet small">One star unlocks the next level: <button class="link-btn" data-action="lk-open" data-id="${next.id}">${esc(next.title)} →</button></p>` : ''}`;
}
function statsHTML(st) {
  return `<p>${st.total === 1 ? 'The only possible ordering:' : `All <b>${st.total}</b> orderings tried:`}</p><ul class="lk-stats">${st.outcomes.map((o) => `<li class="${o.good ? 'good-text' : 'bad-text'}"><b>${o.count}</b> ${o.count === 1 ? 'ordering' : 'orderings'}: ${esc(o.label)} <button class="link-btn" data-action="lk-watch" data-key="${esc(o.key)}">watch one</button></li>`).join('')}</ul>`;
}
function proofHTML(p) {
  const st = p.stats, ok = st.bad === 0 && st.deadlock === 0 && st.errors === 0;
  return `<div class="predict-result ${ok ? 'right' : 'wrong'}"><b>${ok ? 'Proved correct.' : 'Not correct.'}</b> ${ok ? (st.total === 1 ? 'The synchronization leaves only one possible ordering, and it works.' : `Every one of the ${st.total} possible orderings works.`) : `${st.total - st.good} of the ${st.total} possible orderings go wrong.`}</div>${statsHTML(st)}`;
}

/** Replay an example ordering, one step every half second, so the student sees how it goes wrong. */
function watch(key) {
  const st = (lk.proof && lk.proof.choice === lk.choice ? lk.proof.stats : null) || lk.predict;
  const o = st && st.outcomes.find((x) => x.key === key);
  if (!o) return;
  resetLk(); lk.watching = true; lk.watched = true;
  const sched = [...o.example];
  const tick = () => {
    if (!sched.length) { lk.watching = false; renderLk(); return; }
    lk.undo.push(lk.s); lk.s = step(lk.s, sched.shift()); renderLk();
    lk.timer = setTimeout(tick, 550);
  };
  renderLk(); lk.timer = setTimeout(tick, 400);
}

// ------------------------------------------------------------------ input
document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-action]');
  if (!el || el.disabled) return;
  const a = el.dataset.action;
  if (a === 'lk-home') { renderLkMap(); window.scrollTo(0, 0); return; }
  if (a === 'lk-open') { openLk(el.dataset.id); window.scrollTo(0, 0); return; }
  if (!lk) return;
  if (a === 'lk-step') lkStep(Number(el.dataset.t));
  else if (a === 'lk-undo') { if (lk.undo.length) { lk.s = lk.undo.pop(); renderLk(); } }
  else if (a === 'lk-reset') { resetLk(); renderLk(); }
  else if (a === 'lk-random') { const r = runnable(lk.s); if (r.length) lkStep(r[Math.floor(Math.random() * r.length)]); }
  else if (a === 'lk-predict') {
    lk.predicted = Number(el.dataset.n);
    const gi = lk.level.goals.findIndex((g) => g.kind === 'predict');
    if (lk.predicted === lk.predict.good) award(gi);
    renderLk();
  }
  else if (a === 'lk-prove') {
    const stats = explore(lk.level, lk.choice);
    lk.proof = { choice: lk.choice, stats };
    lk.level.goals.forEach((g, i) => { if (g.kind === 'prove' && g.test(stats, lk.choice)) award(i); });
    renderLk();
  }
  else if (a === 'lk-watch') watch(el.dataset.key);
});
document.addEventListener('change', (e) => {
  if (!lk || e.target.id !== 'lk-choice') return;
  lk.choice = e.target.value; lkProgress.choice[lk.level.id] = lk.choice; saveLk();
  lk.predict = null; resetLk(); renderLk();
});
document.addEventListener('keydown', (e) => {
  if (!lk || e.target.closest('input, textarea, select')) return;
  if (/^[1-9]$/.test(e.key) && Number(e.key) <= lk.s.th.length) { e.preventDefault(); lkStep(Number(e.key) - 1); }
});
