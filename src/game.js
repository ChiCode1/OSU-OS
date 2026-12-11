// CPU Rush — the scheduling game screen. Rules, workloads, scoring, rule compiling and loss explanations live in
// src/sim/arcade.js (tested); this file only draws, runs the clock, and turns input into engine calls.
//
// Shifts 1–4: the player schedules by hand (feel the problem).
// Shifts 5–8: the player writes a scheduling rule, which runs the shift on its own, like a real kernel
// scheduler, through the same engine as FCFS, SJF and the rest.
/* global SHIFTS, KIND_INFO, LIVES, startShift, liveScore, scoreRun, doomedNow, rivals, starsFor, summarize, POLICIES,
   createSim, shiftSetup, compileRule, describeRule, textbookName, explainLosses, RULE_KEYS, SLICES, TERMS, REAL_OS,
   $, esc, ganttHTML, colorMap, lab, runLab, renderStats */

const RUSH_KEY = 'osu-os-rush-v1';
function loadRush() {
  try { const p = JSON.parse(localStorage.getItem(RUSH_KEY)); if (p && p.stars) return p; } catch (e) { /* storage unavailable */ }
  return { stars: {}, best: {}, rules: {} };
}
let rushProgress = loadRush();
function saveRush() { try { localStorage.setItem(RUSH_KEY, JSON.stringify(rushProgress)); } catch (e) { /* ignore */ } }
const rushStars = () => Object.values(rushProgress.stars).reduce((a, b) => a + b, 0);

const TICK_MS = { 1: 900, 2: 450, 4: 200 };
const NEXT_SPEED = { 1: 2, 2: 4, 4: 1 };
let rush = null; // the shift being played

function stopGame() { if (rush && rush.timer) clearTimeout(rush.timer); if (rush) { rush.timer = null; rush.running = false; } }
const isRuleShift = (s) => s.mode === 'rule';

// ------------------------------------------------------------------ map
function renderRushMap() {
  stopGame(); rush = null;
  const cards = SHIFTS.map((s, i) => {
    const stars = rushProgress.stars[s.id] || 0;
    const locked = i > 0 && !(rushProgress.stars[SHIFTS[i - 1].id] >= 1);
    return `<button class="level-card rush-card${locked ? ' locked' : ''}${isRuleShift(s) ? ' rule-card' : ''}" data-action="rush-open" data-id="${s.id}" ${locked ? 'disabled' : ''}>
      <span class="rush-num">${i + 1}</span>
      <span class="rush-card-body"><b>${esc(s.title)}</b><span class="small quiet">${esc(newThing(i))}</span></span>
      <span class="kind-tag ${isRuleShift(s) ? 'k-rule' : 'k-hand'}">${isRuleShift(s) ? 'Write the rule' : 'By hand'}</span>
      <span class="stars" aria-label="${stars} of 3 stars">${'★'.repeat(stars)}<span class="off">${'★'.repeat(3 - stars)}</span></span>
      ${rushProgress.best[s.id] != null ? `<span class="small quiet">Best ${rushProgress.best[s.id]}</span>` : locked ? '<span class="small quiet">Earn a star on the last shift</span>' : ''}
    </button>`;
  }).join('');
  $('#main').innerHTML = `
    <div class="level-head"><button class="link-btn" data-action="arcade-home">← Arcade</button><p class="eyebrow">The scheduling game</p><h1>CPU Rush</h1>
      <p class="lede">The CPU scheduler is the part of the operating system that decides which program runs next. First you do its job by hand, so you feel why it is hard. Then you write the rule a real scheduler follows, and see whether it beats the textbook algorithms.</p></div>
    <div class="rush-how panel">
      <div><b>Shifts 1–4: by hand</b><p>Programs arrive in real time. Drag them onto a CPU core, or click them.</p></div>
      <div><b>Shifts 5–8: write the rule</b><p>A real scheduler is not a person: it is a rule the kernel applies thousands of times a second. Build yours, then watch it run.</p></div>
      <div><b>Keep them happy</b><p>Apps must start before their patience runs out; batch jobs must finish by their deadline. Each unhappy program costs ♥, and 3 ends the shift.</p></div>
      <div><b>Learn from the replay</b><p>After each shift: why each life was lost, how FCFS, SJF, Round Robin and others did, and what real operating systems do.</p></div>
    </div>
    <div class="rush-map">${cards}</div>
    <p class="quiet small">By hand: ★ survive · ★★ beat First-Come, First-Served · ★★★ match the best algorithm. Writing a rule: ★ survive · ★★ match the best algorithm · ★★★ beat every algorithm.</p>`;
}
function newThing(i) {
  return ['The basics', 'More traffic', 'Preemption', 'A timer (quantum)', 'Disk I/O', 'VIP priorities', 'Two cores', 'Context switches'][i] || '';
}

// ------------------------------------------------------------------ opening a shift
function openShift(id) {
  stopGame();
  const shift = SHIFTS.find((s) => s.id === id);
  const { programs } = shiftSetup(shift);
  rush = { shift, programs, meta: new Map(programs.map((p) => [p.id, p])), sim: null, running: false, timer: null,
    speed: isRuleShift(shift) ? 4 : (rush && rush.speed && rush.speed < 4 ? rush.speed : 1),
    mode: isRuleShift(shift) ? 'rule' : 'hand', rule: rushProgress.rules?.[id] || defaultRule(shift),
    doomed: new Set(), seenDone: new Set(), selected: null, toast: '', floats: [], phase: 'brief', colors: colorMap(programs) };
  if (rush.mode === 'rule') renderRuleBuilder(); else renderShiftBrief();
}
const defaultRule = () => ({ keys: ['queue', null, null], swap: false, slice: null });
function resetRun() {
  const s = rush.shift;
  if (rush.mode === 'rule') {
    const { config } = shiftSetup(s);
    rush.sim = createSim(rush.programs.map(({ id, arrival, bursts, priority }) => ({ id, arrival, bursts, priority })), config, compileRule(rush.rule, rush.programs, s));
  } else rush.sim = startShift(s).sim;
  Object.assign(rush, { doomed: new Set(), seenDone: new Set(), selected: null, toast: '', floats: [] });
  rush.sim.beginBoundary();
  if (rush.mode === 'rule') rush.sim.autoDecide();
}

function programsSummary() {
  const s = rush.shift, kinds = [...new Set(rush.programs.map((p) => p.kind))];
  return `${kinds.map((k) => `<div class="rush-kind"><span class="kind-tag k-${k}">${esc(KIND_INFO[k].label)}</span><p>${esc(KIND_INFO[k].rule)}</p></div>`).join('')}
    ${rush.programs.some((p) => p.vip) ? '<div class="rush-kind"><span class="kind-tag vip">★ VIP</span><p>Worth double, and one unit less patient.</p></div>' : ''}
    <p class="quiet small">${rush.programs.length} programs · ${s.cores} core${s.cores > 1 ? 's' : ''}${s.quantum ? ` · timer ${s.quantum} units` : ''}${s.contextSwitch ? ` · switch cost ${s.contextSwitch}` : ''}${rush.mode === 'hand' ? ` · ${s.preempt ? 'you can swap a running program out' : 'once a program starts, it runs to the end'}` : ''}</p>`;
}
function renderShiftBrief() {
  const s = rush.shift, i = SHIFTS.indexOf(s);
  $('#main').innerHTML = `
    <div class="level-head"><button class="link-btn" data-action="rush-map">← All shifts</button>
      <p class="eyebrow">Shift ${i + 1} of ${SHIFTS.length} · by hand</p><h1>${esc(s.title)}</h1><p class="lede">${esc(s.rule)}</p></div>
    <div class="rush-brief">
      <section class="panel"><h3>Tonight's programs</h3>${programsSummary()}</section>
      <section class="panel"><h3>Scoring</h3><p>${POINTS_TEXT}</p><p class="quiet small">Time runs on its own. Press <kbd>Space</kbd> to pause and think at any moment.</p>
        <div class="result-actions"><button class="btn" data-action="rush-start">Start shift</button></div></section>
    </div>`;
}
const POINTS_TEXT = '100 points for each happy program (VIPs 200). Happy programs in a row build a streak: +20 for the second, +40 for the third, and so on. An unhappy program breaks the streak and costs a life.';

// ------------------------------------------------------------------ the rule builder (shifts 5–8)
function renderRuleBuilder() {
  const s = rush.shift, i = SHIFTS.indexOf(s), r = rush.rule;
  const keyOpts = (sel, allowNone) => `${allowNone ? `<option value="" ${!sel ? 'selected' : ''}>nothing else</option>` : ''}${Object.entries(RULE_KEYS).map(([k, v]) => `<option value="${k}" ${sel === k ? 'selected' : ''}>${esc(v.label)}</option>`).join('')}`;
  $('#main').innerHTML = `
    <div class="level-head"><button class="link-btn" data-action="rush-map">← All shifts</button>
      <p class="eyebrow">Shift ${i + 1} of ${SHIFTS.length} · write the rule</p><h1>${esc(s.title)}</h1><p class="lede">${esc(s.rule)}</p></div>
    <div class="rush-brief">
      <section class="panel rule-builder"><h3>Your scheduling rule</h3>
        <p class="quiet">A real scheduler cannot stop and think. It applies one fixed rule every time a core frees up, a program arrives, or the timer fires. Build that rule here; it will run the whole shift on its own.</p>
        <div class="rule-rows">
          <label class="rule-row" for="rk0"><span class="rule-n">1</span><span>When a core is free, run the program that</span><select id="rk0">${keyOpts(r.keys[0], false)}</select></label>
          <label class="rule-row" for="rk1"><span class="rule-n">2</span><span>If that is a tie, the one that</span><select id="rk1">${keyOpts(r.keys[1], true)}</select></label>
          <label class="rule-row" for="rk2"><span class="rule-n">3</span><span>If still a tie, the one that</span><select id="rk2">${keyOpts(r.keys[2], true)}</select></label>
          ${s.preempt ? `<label class="rule-row check" for="rswap"><span class="rule-n">4</span><input type="checkbox" id="rswap" ${r.swap ? 'checked' : ''}><span><b>Swap</b> (preemption): if a waiting program beats a running one by this rule, take the core and give it to the waiting one.</span></label>` : ''}
          ${s.quantum ? '' : `<label class="rule-row" for="rslice"><span class="rule-n">${s.preempt ? 5 : 4}</span><span><b>Time slice</b> (quantum): a timer sends a running program to the back of the queue after</span><select id="rslice">${SLICES.map((q) => `<option value="${q ?? ''}" ${(r.slice ?? null) === q ? 'selected' : ''}>${q ? `${q} units` : 'no timer'}</option>`).join('')}</select></label>`}
        </div>
        <div id="rule-say"></div>
        <div class="result-actions"><button class="btn" data-action="rule-run">Run the shift with this rule</button></div>
      </section>
      <section class="panel"><h3>The building blocks</h3>
        ${Object.values(RULE_KEYS).map((k) => `<div class="block-def"><b>${esc(k.label)}</b><p class="small quiet">${esc(k.help)}</p></div>`).join('')}
        <h3>Tonight's programs</h3>${programsSummary()}
      </section>
    </div>`;
  renderRuleSay();
}
function readRule() {
  const v = (id) => ($(`#${id}`) ? $(`#${id}`).value || null : null);
  const keys = [v('rk0'), v('rk1'), v('rk2')];
  const seen = new Set(); // a key used twice adds nothing; drop repeats
  rush.rule = { keys: keys.map((k) => (k && !seen.has(k) ? (seen.add(k), k) : null)), swap: !!($('#rswap') && $('#rswap').checked), slice: v('rslice') ? Number(v('rslice')) : null };
}
function renderRuleSay() {
  const s = rush.shift, tb = textbookName(rush.rule, s);
  $('#rule-say').innerHTML = `<div class="rule-say"><span class="label">Your rule, in plain English</span><p>${esc(describeRule(rush.rule, s))}</p>
    ${tb ? `<p class="rule-tb">${tb.id ? 'This is exactly' : 'This is'} <b>${esc(tb.name)}</b>.</p>` : '<p class="rule-tb quiet">This is your own algorithm: no textbook name.</p>'}</div>`;
}

// ------------------------------------------------------------------ play loop
function startPlay() { resetRun(); rush.phase = 'play'; rush.running = true; renderPlay(); schedule(); }
function schedule() {
  if (rush.timer) clearTimeout(rush.timer);
  rush.timer = rush.running && rush.phase === 'play' ? setTimeout(advance, TICK_MS[rush.speed]) : null;
}
function advance() {
  const sim = rush.sim;
  // lives are lost the moment an outcome becomes certain (same rule as the final score, tested)
  for (const id of doomedNow(sim, rush.programs)) {
    if (rush.doomed.has(id)) continue;
    rush.doomed.add(id);
    note(rush.meta.get(id).kind === 'batch' ? `${id} missed its deadline` : `${id} ran out of patience`, 'bad');
  }
  if (rush.doomed.size >= LIVES) return endShift(true);
  sim.tick();
  sim.beginBoundary();
  if (rush.mode === 'rule') sim.autoDecide(); // the rule makes this instant's decisions, exactly like a built-in algorithm
  for (const p of sim.finished()) {
    if (rush.seenDone.has(p.id)) continue;
    rush.seenDone.add(p.id);
    if (!rush.doomed.has(p.id)) note(`${p.id} done`, 'good');
  }
  if (sim.isDone()) return endShift(false);
  renderPlay();
  schedule();
}
function note(text, kind) { rush.floats.push({ text, kind, at: Date.now() }); rush.floats = rush.floats.slice(-4); }

// ------------------------------------------------------------------ hand actions
function runOn(pid, coreIndex) {
  const sim = rush.sim, s = rush.shift;
  if (rush.phase !== 'play' || rush.mode !== 'hand') return;
  const p = sim.byId(pid);
  if (!p || p.status !== 'ready') return;
  let core = coreIndex != null ? sim.cores[coreIndex] : sim.freeCores()[0];
  if (!core && s.preempt && sim.cores.length === 1) core = sim.cores[0];
  if (!core) { rush.selected = pid; rush.toast = `All cores are busy. ${s.preempt ? `Click a core to swap ${pid} in.` : 'Wait for one to free up.'}`; return renderPlay(); }
  if (core.pid !== null) {
    if (!s.preempt) { rush.toast = s.quantum ? 'No swapping on this shift: wait for the timer.' : 'No swapping on this shift: a program runs until it is done.'; return renderPlay(); }
    if (core.switchLeft > 0) { rush.toast = 'That core is still loading its program. A context switch cannot be interrupted.'; return renderPlay(); }
    if (core.quantumUsed === 0) { rush.toast = `${core.pid} just started. It must run 1 unit before it can be swapped out.`; return renderPlay(); }
    sim.preempt(core.index);
  }
  sim.dispatch(core.index, pid);
  rush.selected = null; rush.toast = '';
  renderPlay();
}

// ------------------------------------------------------------------ board
function renderPlay() {
  const sim = rush.sim, s = rush.shift, t = sim.time, hand = rush.mode === 'hand';
  const live = liveScore(rush.programs, sim);
  const lives = Math.max(0, LIVES - rush.doomed.size);
  const card = (p, where) => {
    const m = rush.meta.get(p.id);
    const doomed = rush.doomed.has(p.id);
    let meter = '';
    if (m.kind === 'batch') {
      const due = m.deadline - t, slack = due - p.remaining;
      meter = `<span class="meter ${doomed ? 'gone' : slack <= 2 ? 'low' : ''}">${doomed ? 'late' : `due in ${due}`}</span>`;
    } else if (!p.burstStarted && (p.status === 'ready' || p.status === 'running')) {
      const left = m.patience - (t - p.burstReadyAt);
      meter = `<span class="meter ${doomed ? 'gone' : left <= 1 ? 'low' : ''}" title="Patience left">${doomed ? 'gave up' : `<span class="meter-k">patience</span> ${'●'.repeat(Math.max(0, left))}${'○'.repeat(Math.max(0, m.patience - Math.max(0, left)))}`}</span>`;
    } else meter = '<span class="meter ok">served</span>';
    const need = p.status === 'blocked' ? '' : `<span class="need" title="CPU units this turn needs">${'▮'.repeat(Math.min(p.remaining, 12))}<span class="mono small"> ${p.remaining}</span></span>`;
    const tag = `<span class="kind-tag k-${m.kind}">${esc(KIND_INFO[m.kind].label)}</span>${m.vip ? '<span class="kind-tag vip">★</span>' : ''}`;
    const inner = `<span class="pc-top"><b>${esc(p.id)}</b>${tag}</span>${need}${meter}`;
    if (where === 'ready' && hand) return `<button class="pcard${doomed ? ' doomed' : ''}${rush.selected === p.id ? ' sel' : ''}" data-pid="${esc(p.id)}" style="--c:${rush.colors[p.id]}" aria-label="Run ${esc(p.id)}">${inner}</button>`;
    return `<div class="pcard static${doomed ? ' doomed' : ''}" style="--c:${rush.colors[p.id]}">${inner}</div>`;
  };
  const kindOf = (id) => rush.meta.get(id).kind;
  const soon = sim.future().filter((p) => p.arrival - t <= 6).map((p) => `<div class="pcard ghost" style="--c:${rush.colors[p.id]}"><span class="pc-top"><b>${esc(p.id)}</b><span class="kind-tag k-${kindOf(p.id)}">${esc(KIND_INFO[kindOf(p.id)].label)}</span></span><span class="small quiet">in ${p.arrival - t}</span></div>`).join('');
  const coreTag = hand ? 'button' : 'div';
  const cores = sim.cores.map((c) => {
    if (c.pid === null) return `<${coreTag} class="core idle${hand && (rush.selected || sim.ready.length) ? ' wants' : ''}" data-core="${c.index}"><span class="label">Core ${c.index + 1}</span><span class="core-empty">${hand && sim.ready.length ? 'Idle: give me something!' : 'Idle'}</span></${coreTag}>`;
    const p = sim.byId(c.pid);
    const q = sim.quantumFor(p) ? `<span class="small quiet">timer ${Math.min(c.quantumUsed, sim.quantumFor(p))}/${sim.quantumFor(p)}</span>` : '';
    const total = p.bursts[p.phase], doneUnits = total - p.remaining;
    const bar = `<span class="core-bar" role="progressbar" aria-valuemin="0" aria-valuemax="${total}" aria-valuenow="${doneUnits}"><span style="width:${(doneUnits / total) * 100}%;background:${rush.colors[p.id]}"></span></span>`;
    return `<${coreTag} class="core busy" data-core="${c.index}"><span class="label">Core ${c.index + 1}${c.switchLeft > 0 ? ' · loading (context switch)' : ' · running'}</span>${card(p, 'core')}${bar}${q}</${coreTag}>`;
  }).join('');
  const blocked = sim.blocked().map((p) => `<div class="pcard static" style="--c:${rush.colors[p.id]}"><span class="pc-top"><b>${esc(p.id)}</b><span class="kind-tag k-io">Disk</span></span><span class="small quiet">back in ${p.remaining}</span></div>`).join('');
  const done = rush.programs.filter((p) => sim.byId(p.id).status === 'done');
  // the board redraws every tick, so each message resumes its fade from where it was (negative delay)
  const floats = rush.floats.filter((f) => Date.now() - f.at < 2500).map((f) => `<span class="float ${f.kind}" style="animation-delay:-${Date.now() - f.at}ms">${esc(f.text)}</span>`).join('');
  $('#main').innerHTML = `
    <div class="rush-hud">
      <div class="hud-l"><button class="link-btn" data-action="rush-map">← Shifts</button><b class="hud-title">${esc(s.title)}</b><span class="mono">t = ${t}</span></div>
      <div class="hud-m"><span class="hud-score" aria-label="Score">${live.score}</span>${live.streak > 1 ? `<span class="streak">streak ×${live.streak}</span>` : ''}</div>
      <div class="hud-r"><span class="lives" aria-label="${lives} lives left">${'♥'.repeat(lives)}<span class="off">${'♥'.repeat(LIVES - lives)}</span></span>
        <button class="btn ghost small-btn" data-action="rush-pause">${rush.running ? 'Pause' : 'Resume'}</button>
        <button class="btn ghost small-btn" data-action="rush-speed" aria-label="Speed">${rush.speed}×</button></div>
    </div>
    ${hand ? '' : `<div class="rule-banner"><span class="label">Your rule is scheduling</span><p>${esc(describeRule(rush.rule, s))}</p><button class="btn ghost small-btn" data-action="rule-edit">Stop and edit the rule</button></div>`}
    <div class="rush-floats" aria-live="polite">${floats}</div>
    ${!rush.running ? `<div class="rush-paused">Paused.${hand ? ' Take your time.' : ''} Press Space or Resume to continue.</div>` : ''}
    <div class="rush-board">
      <section class="lane arriving"><span class="label">Arriving soon</span><div class="lane-row">${soon || '<span class="quiet small">Nothing in sight</span>'}</div></section>
      <section class="lane ready"><span class="label">Ready queue (oldest first)</span><div class="lane-row">${sim.ready.map((p) => card(p, 'ready')).join('') || '<span class="quiet small">Empty</span>'}</div></section>
      <section class="lane cores cores-${sim.cores.length}">${cores}</section>
      ${s.work.mix.io ? `<section class="lane disk"><span class="label">Disk</span><div class="lane-row">${blocked || '<span class="quiet small">Idle</span>'}</div></section>` : ''}
      <section class="lane done"><span class="label">Finished ${done.length} of ${rush.programs.length}</span><div class="lane-row">${done.map((p) => `<span class="done-chip ${rush.doomed.has(p.id) ? 'bad' : 'good'}">${rush.doomed.has(p.id) ? '✗' : '✓'} ${esc(p.id)}</span>`).join('')}</div></section>
    </div>
    <p class="rush-toast" role="status">${esc(rush.toast)}</p>`;
}

// ------------------------------------------------------------------ end of shift
function endShift(outOfLives) {
  stopGame();
  rush.phase = 'over';
  const sim = rush.sim, s = rush.shift, ruleMode = rush.mode === 'rule';
  const rv = rivals(s);
  let run, stars;
  if (outOfLives) { run = { ...liveScore(rush.programs, sim), failed: true }; stars = 0; }
  else {
    run = scoreRun(rush.programs, summarize(sim));
    stars = starsFor(run, rv, rush.mode);
    if (stars > (rushProgress.stars[s.id] || 0)) rushProgress.stars[s.id] = stars;
    if (run.score > (rushProgress.best[s.id] ?? -1)) rushProgress.best[s.id] = run.score;
  }
  if (ruleMode) { rushProgress.rules = rushProgress.rules || {}; rushProgress.rules[s.id] = rush.rule; }
  saveRush(); renderStats();
  const best = Math.max(...rv.map((r) => r.score));
  const bestR = rv.filter((r) => r.score === best);
  const fcfs = rv.find((r) => r.id === 'fcfs');
  const i = SHIFTS.indexOf(s), next = SHIFTS[i + 1];
  const youName = ruleMode ? 'Your rule' : 'You';
  const table = [...rv.map((r) => ({ name: POLICIES[r.id].name, full: POLICIES[r.id].full, score: r.score, lost: r.lost, failed: r.failed, you: false })),
    { name: youName, full: outOfLives ? 'ran out of lives' : ruleMode ? (textbookName(rush.rule, s)?.name || 'your own algorithm') : 'your shift', score: run.score, lost: outOfLives ? LIVES : run.lost, failed: outOfLives, you: true }]
    .sort((a, b) => (a.failed - b.failed) || b.score - a.score || (b.you - a.you));
  const why = explainLosses(rush.programs, sim, rush.programs.filter((p) => rush.doomed.has(p.id)).map((p) => p.id), bestR[0]);
  const verdict = outOfLives ? 'Out of lives'
    : ruleMode ? (stars === 3 ? 'Your rule beat every algorithm' : stars === 2 ? 'Your rule matched the best algorithm' : 'Your rule survived the shift')
      : stars === 3 ? (run.score > best ? 'You beat every algorithm' : 'You matched the best algorithm') : stars === 2 ? 'You beat FCFS' : 'Shift survived';
  const scale = Math.max(sim.time, bestR[0].res.metrics.makespan);
  const ganttMine = `<div><span class="label">${ruleMode ? 'Your rule' : 'Your'} timeline${outOfLives ? ' (until you ran out of lives)' : ''}</span>${ganttHTML(sim.gantt, rush.colors, scale, { label: 'Your schedule' })}</div>`;
  const ganttBest = `<div><span class="label">${esc(POLICIES[bestR[0].id].name)}'s timeline</span>${ganttHTML(bestR[0].res.gantt, rush.colors, scale, { label: `${POLICIES[bestR[0].id].name} schedule` })}</div>`;
  const starNote = ruleMode
    ? `★★ needs ${best} (${bestR.map((r) => POLICIES[r.id].name).join(' or ')}). ★★★ needs more than every algorithm. Hint: think about who is about to give up.`
    : `★★ needs more than FCFS's ${fcfs.score}. ★★★ needs ${best} (${bestR.map((r) => POLICIES[r.id].name).join(' or ')}). Every algorithm here plays by your rules on this shift, so each score is reachable.`;
  $('#main').innerHTML = `
    <div class="level-head"><button class="link-btn" data-action="rush-map">← All shifts</button><p class="eyebrow">Shift ${i + 1} · ${esc(s.title)}</p>
      <h1>${verdict}</h1>${ruleMode ? `<p class="lede">${esc(describeRule(rush.rule, s))}</p>` : ''}</div>
    <div class="rush-result">
      <section class="panel rush-score-card">
        <div class="big-stars" aria-label="${stars} of 3 stars">${'★'.repeat(stars)}<span class="off">${'★'.repeat(3 - stars)}</span></div>
        <div class="hud-score">${run.score}</div><p class="quiet">points · ${outOfLives ? 'no lives left' : `${LIVES - run.lost} of ${LIVES} lives left`} · best streak ${run.bestStreak}</p>
        <div class="result-actions">${ruleMode ? '<button class="btn" data-action="rule-edit">Edit the rule</button>' : '<button class="btn" data-action="rush-retry">Play again</button>'}${next && stars > 0 ? `<button class="btn" data-action="rush-open" data-id="${next.id}">Next shift: ${esc(next.title)}</button>` : ''}<button class="btn ghost" data-action="rush-lab">Open in Scheduling Lab</button></div>
      </section>
      <section class="panel"><h3>Replay: the same shift, run by each algorithm</h3>
        <div class="table-wrap"><table class="data rush-table"><tr><th>Scheduler</th><th>Score</th><th>Unhappy</th><th></th></tr>
          ${table.map((r) => `<tr class="${r.you ? 'you' : ''}"><td><b>${esc(r.name)}</b> <span class="quiet small">${esc(r.full)}</span></td><td class="mono">${r.score}</td><td class="mono">${r.lost}</td><td>${r.failed ? '<span class="bad-text">out of lives</span>' : r.score === best && !r.you ? 'best' : ''}</td></tr>`).join('')}
        </table></div>
        <p class="small quiet">${starNote}</p>
      </section>
    </div>
    ${why.length ? `<section class="panel why-lost"><h3>Why ${why.length === 1 ? 'a life was' : `${why.length} lives were`} lost</h3><ul>${why.map((w) => `<li>${esc(w.text)}</li>`).join('')}</ul></section>` : ''}
    <section class="panel"><h3>What this shift teaches</h3><p>${esc(s.lesson)}</p><div class="rush-gantts">${ganttMine}${ganttBest}</div></section>
    <div class="rush-brief">
      <section class="panel real-os"><h3>What real operating systems do</h3><p>${esc(REAL_OS[s.id])}</p></section>
      <section class="panel"><h3>Game words, OS words</h3><dl class="terms">${TERMS.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl></section>
    </div>`;
}

// ------------------------------------------------------------------ input: clicks, drag and drop, keys
document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-action], .pcard[data-pid], .core[data-core]');
  if (!el) return;
  if (el.dataset.action === 'rush-open') { openShift(el.dataset.id); window.scrollTo(0, 0); return; }
  if (el.dataset.action === 'rush-map') { renderRushMap(); window.scrollTo(0, 0); return; }
  if (!rush) return;
  const a = el.dataset.action;
  if (a === 'rush-start') startPlay();
  else if (a === 'rush-retry') startPlay();
  else if (a === 'rule-run') { readRule(); if (!rush.rule.keys[0]) return; startPlay(); window.scrollTo(0, 0); }
  else if (a === 'rule-edit') { stopGame(); rush.phase = 'brief'; renderRuleBuilder(); window.scrollTo(0, 0); }
  else if (a === 'rush-pause') { rush.running = !rush.running; renderPlay(); schedule(); }
  else if (a === 'rush-speed') { rush.speed = NEXT_SPEED[rush.speed]; renderPlay(); schedule(); }
  else if (a === 'rush-lab') {
    lab.procs = rush.programs.map((p) => ({ id: p.id, arrival: p.arrival, bursts: [...p.bursts], priority: p.priority }));
    lab.config = { ...lab.config, cores: rush.shift.cores, contextSwitch: rush.shift.contextSwitch, quantum: rush.shift.quantum || 3 };
    lab.preset = ''; rush = null; location.hash = '#lab'; setTimeout(runLab, 0);
  }
  else if (rush.phase === 'play' && rush.mode === 'hand' && el.matches('.pcard[data-pid]')) { if (drag.moved) return; runOn(el.dataset.pid); }
  else if (rush.phase === 'play' && rush.mode === 'hand' && el.matches('.core[data-core]')) {
    if (rush.selected) runOn(rush.selected, Number(el.dataset.core));
    else if (rush.sim.ready.length === 0) { rush.toast = 'Nothing is waiting to run.'; renderPlay(); }
    else { rush.toast = 'Pick a program from the ready queue first, or drag one here.'; renderPlay(); }
  }
});
document.addEventListener('change', (e) => {
  if (!rush || rush.mode !== 'rule' || rush.phase !== 'brief' || !e.target.closest('.rule-builder')) return;
  readRule(); renderRuleSay();
});

// pointer-based drag (works with mouse, pen and touch); a short press without movement is a click
const drag = { pid: null, ghost: null, x0: 0, y0: 0, moved: false };
document.addEventListener('pointerdown', (e) => {
  const card = e.target.closest('.pcard[data-pid]');
  if (!card || !rush || rush.phase !== 'play' || rush.mode !== 'hand' || e.button > 0) return;
  Object.assign(drag, { pid: card.dataset.pid, x0: e.clientX, y0: e.clientY, moved: false, ghost: null });
});
document.addEventListener('pointermove', (e) => {
  if (!drag.pid) return;
  if (!drag.moved && Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) < 8) return;
  if (!drag.moved) {
    drag.moved = true;
    const src = document.querySelector(`.pcard[data-pid="${CSS.escape(drag.pid)}"]`);
    drag.ghost = (src || document.createElement('div')).cloneNode(true);
    drag.ghost.classList.add('drag-ghost');
    document.body.appendChild(drag.ghost);
    document.body.classList.add('dragging');
  }
  drag.ghost.style.left = `${e.clientX}px`; drag.ghost.style.top = `${e.clientY}px`;
  document.querySelectorAll('.core.over').forEach((c) => c.classList.remove('over'));
  const over = document.elementFromPoint(e.clientX, e.clientY);
  const core = over && over.closest('.core[data-core]');
  if (core) core.classList.add('over');
});
document.addEventListener('pointerup', (e) => {
  if (!drag.pid) return;
  const wasDrag = drag.moved, pid = drag.pid;
  if (drag.ghost) drag.ghost.remove();
  document.body.classList.remove('dragging');
  drag.pid = null;
  if (!wasDrag) return;
  const over = document.elementFromPoint(e.clientX, e.clientY);
  const core = over && over.closest('.core[data-core]');
  if (core) runOn(pid, Number(core.dataset.core));
  else renderPlay();
  setTimeout(() => { drag.moved = false; }, 0); // swallow the click that follows a drag
});
document.addEventListener('keydown', (e) => {
  if (!rush || rush.phase !== 'play' || e.target.closest('input, textarea, select')) return;
  if (e.code === 'Space') { e.preventDefault(); rush.running = !rush.running; renderPlay(); schedule(); }
});
document.addEventListener('visibilitychange', () => { if (document.hidden && rush && rush.phase === 'play' && rush.running) { rush.running = false; schedule(); renderPlay(); } });
