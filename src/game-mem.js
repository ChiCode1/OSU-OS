// Page Fault Frenzy — the memory game screen, plus the Arcade hub that lists every game.
// Rules, reference strings, scoring, replacement rules and explanations live in src/sim/memgame.js (tested).
// Shifts 1–3: evict by hand (you can see what is coming). Shifts 4–6: write the replacement rule (no future).
/* global MEM_SHIFTS, MEM_ALGOS, REAL_ALGOS, MEM_KEYS, MEM_TERMS, MEM_REAL, memSetup, createPager, runPager, memScore, memRivals,
   memStars, compileMemRule, describeMemRule, memTextbookName, explainEvictions, eatNs,
   SHIFTS, rushProgress, renderRushMap, stopGame, $, esc, renderStats */

const PF_KEY = 'osu-os-mem-v1';
function loadPf() {
  try { const p = JSON.parse(localStorage.getItem(PF_KEY)); if (p && p.stars) return p; } catch (e) { /* storage unavailable */ }
  return { stars: {}, best: {}, rules: {} };
}
let pfProgress = loadPf();
function savePf() { try { localStorage.setItem(PF_KEY, JSON.stringify(pfProgress)); } catch (e) { /* ignore */ } }
const sumStars = (p) => Object.values(p.stars).reduce((a, b) => a + b, 0);
const arcadeStars = () => sumStars(rushProgress) + sumStars(pfProgress) + lkStars() + kpStars() + ryStars();
const arcadeMaxStars = () => (SHIFTS.length + MEM_SHIFTS.length + LOCK_LEVELS.length + KERNEL_LEVELS.length + RAIL_LEVELS.length) * 3;

const PF_TICK = { 1: 900, 2: 450, 4: 220 };
const PF_LOOKAHEAD = 10;
let pf = null;
function stopPf() { if (pf && pf.timer) clearTimeout(pf.timer); if (pf) { pf.timer = null; pf.running = false; } }

// ------------------------------------------------------------------ the Arcade hub
function renderArcade() {
  stopGame(); stopPf(); pf = null; stopLk(); lk = null; stopKp(); kp = null; stopRy(); ry = null;
  const game = (id, title, topic, blurb, stars, max, action) => `
    <button class="arcade-card" data-action="${action}">
      <span class="kind-tag">${esc(topic)}</span><b class="arcade-title">${esc(title)}</b><p>${esc(blurb)}</p>
      <span class="stars" aria-label="${stars} of ${max} stars">★ ${stars} / ${max}</span><span class="btn">Play</span>
    </button>`;
  $('#main').innerHTML = `
    <div class="level-head"><p class="eyebrow">Arcade</p><h1>Learn by playing</h1>
      <p class="lede">Each game puts you in the operating system's seat for one job. First you do the job by hand to feel why it is hard; then you write the rule a real OS follows and race it against the textbook algorithms.</p></div>
    <div class="arcade-grid">
      ${game('cpu', 'CPU Rush', 'Processes · CPU scheduling', 'Programs arrive in real time and all want the CPU. Decide who runs next, keep the users happy, then write your own scheduler.', sumStars(rushProgress), SHIFTS.length * 3, 'rush-home')}
      ${game('mem', 'Page Fault Frenzy', 'Memory · page replacement', 'RAM is full and the program needs one more page. Which page goes back to disk? Fewer disk trips wins, then write your own replacement rule.', sumStars(pfProgress), MEM_SHIFTS.length * 3, 'pf-home')}
      ${game('lock', 'Lock Step', 'Concurrency · races, locks, deadlock', 'Threads share memory and can be switched after any step. Find the orderings that break the code, then fix it and prove it correct by trying every ordering.', lkStars(), LOCK_LEVELS.length * 3, 'lk-home')}
      ${game('kernel', 'Kernel Panic', 'Kernel · system calls, interrupts, exceptions', 'You are the kernel. A program asks for a file, the timer fires, a program divides by zero: decide what the kernel does, and watch the processes move between running, ready and waiting.', kpStars(), KERNEL_LEVELS.length * 3, 'kp-home')}
      ${game('rail', 'Rail Yard (prototype)', 'Concurrency · races and deadlock', 'A train set where trains are threads and single tracks are shared data. Work the signals without a crash, then plan a timetable that never gridlocks.', ryStars(), RAIL_LEVELS.length * 3, 'ry-home')}
    </div>
    <p class="quiet small">Adding a game: see docs/CONTRIBUTING.md. Each game keeps its rules in src/sim/ with tests, so the scores stay correct.</p>`;
}

// ------------------------------------------------------------------ map
function renderPfMap() {
  stopPf(); pf = null;
  const cards = MEM_SHIFTS.map((s, i) => {
    const stars = pfProgress.stars[s.id] || 0;
    const locked = i > 0 && !(pfProgress.stars[MEM_SHIFTS[i - 1].id] >= 1);
    return `<button class="level-card rush-card${locked ? ' locked' : ''}" data-action="pf-open" data-id="${s.id}" ${locked ? 'disabled' : ''}>
      <span class="rush-num">${i + 1}</span>
      <span class="rush-card-body"><b>${esc(s.title)}</b></span>
      <span class="kind-tag ${s.mode === 'rule' ? 'k-rule' : 'k-hand'}">${s.mode === 'rule' ? 'Write the rule' : 'By hand'}</span>
      <span class="stars" aria-label="${stars} of 3 stars">${'★'.repeat(stars)}<span class="off">${'★'.repeat(3 - stars)}</span></span>
      ${pfProgress.best[s.id] != null ? `<span class="small quiet">Best: ${pfProgress.best[s.id]} disk trips</span>` : locked ? '<span class="small quiet">Earn a star on the last shift</span>' : ''}
    </button>`;
  }).join('');
  $('#main').innerHTML = `
    <div class="level-head"><button class="link-btn" data-action="arcade-home">← Arcade</button><p class="eyebrow">The memory game</p><h1>Page Fault Frenzy</h1>
      <p class="lede">A program reads and writes memory one page at a time, but RAM only holds a few pages. When it needs a page that is not in RAM, that is a page fault, and you decide which page goes back to disk. Every disk trip is slow, so fewer is better.</p></div>
    <div class="rush-how panel">
      <div><b>Shifts 1–3: by hand</b><p>On a fault, click the page to evict. You can see what the program will need next.</p></div>
      <div><b>Shifts 4–6: write the rule</b><p>A real OS cannot see the future. Build the rule it follows, then watch it run.</p></div>
      <div><b>Score: disk trips</b><p>One trip to read each missing page, plus one to save a dirty (written) page you evict. Lower is better.</p></div>
      <div><b>The replay</b><p>FIFO, LRU, Clock and OPT run the same program. OPT sees the future, so it is the yardstick, not a real option.</p></div>
    </div>
    <div class="rush-map pf-map">${cards}</div>
    <p class="quiet small">By hand: ★ match FIFO · ★★ match LRU · ★★★ match OPT. Writing a rule: ★ match FIFO · ★★ match the best real algorithm · ★★★ beat them all.</p>`;
}

// ------------------------------------------------------------------ opening a shift
function openPf(id) {
  stopPf();
  const shift = MEM_SHIFTS.find((s) => s.id === id);
  const { refs, frames } = memSetup(shift);
  pf = { shift, refs, frames, pg: null, mode: shift.mode, rule: pfProgress.rules?.[id] || { keys: ['fifo', null, null] },
    running: false, timer: null, speed: shift.mode === 'rule' ? 4 : (pf && pf.speed < 4 ? pf.speed : 1), phase: 'brief', floats: [], last: null };
  if (pf.mode === 'rule') renderPfRule(); else renderPfBrief();
}
function pfShiftFacts() {
  const s = pf.shift, writes = pf.refs.some((r) => r.write);
  return `<p class="quiet small">${pf.refs.length} memory references · RAM holds ${pf.frames} pages${writes ? ' · some references are writes (W), which make a page dirty' : ''}</p>`;
}
function renderPfBrief() {
  const s = pf.shift, i = MEM_SHIFTS.indexOf(s);
  $('#main').innerHTML = `
    <div class="level-head"><button class="link-btn" data-action="pf-home">← All shifts</button>
      <p class="eyebrow">Shift ${i + 1} of ${MEM_SHIFTS.length} · by hand</p><h1>${esc(s.title)}</h1><p class="lede">${esc(s.rule)}</p></div>
    <div class="rush-brief">
      <section class="panel"><h3>How it works</h3>
        <p>Pages already in RAM are hits and go by on their own. On a page fault with RAM full, the program stops until you click a page to evict (or press its number key).</p>${pfShiftFacts()}</section>
      <section class="panel"><h3>Scoring</h3><p>Each fault is one disk trip to read the page. Evicting a dirty page adds a trip to save it first. Fewest trips wins.</p><p class="quiet small">Press <kbd>Space</kbd> to pause.</p>
        <div class="result-actions"><button class="btn" data-action="pf-start">Start shift</button></div></section>
    </div>`;
}
function renderPfRule() {
  const s = pf.shift, i = MEM_SHIFTS.indexOf(s), r = pf.rule;
  const opts = (sel, none) => `${none ? `<option value="" ${!sel ? 'selected' : ''}>nothing else</option>` : ''}${Object.entries(MEM_KEYS).map(([k, v]) => `<option value="${k}" ${sel === k ? 'selected' : ''}>${esc(v.label)}</option>`).join('')}`;
  $('#main').innerHTML = `
    <div class="level-head"><button class="link-btn" data-action="pf-home">← All shifts</button>
      <p class="eyebrow">Shift ${i + 1} of ${MEM_SHIFTS.length} · write the rule</p><h1>${esc(s.title)}</h1><p class="lede">${esc(s.rule)}</p></div>
    <div class="rush-brief">
      <section class="panel rule-builder pf-builder"><h3>Your replacement rule</h3>
        <p class="quiet">The kernel runs this rule on every page fault when RAM is full. It can look at the pages in RAM and their history, but not at the future.</p>
        <div class="rule-rows">
          <label class="rule-row" for="pk0"><span class="rule-n">1</span><span>Evict the page that</span><select id="pk0">${opts(r.keys[0], false)}</select></label>
          <label class="rule-row" for="pk1"><span class="rule-n">2</span><span>If that is a tie, the one that</span><select id="pk1">${opts(r.keys[1], true)}</select></label>
          <label class="rule-row" for="pk2"><span class="rule-n">3</span><span>If still a tie, the one that</span><select id="pk2">${opts(r.keys[2], true)}</select></label>
        </div>
        <div id="pf-say"></div>
        <div class="result-actions"><button class="btn" data-action="pf-run">Run the shift with this rule</button></div>
      </section>
      <section class="panel"><h3>The building blocks</h3>
        ${Object.values(MEM_KEYS).map((k) => `<div class="block-def"><b>${esc(k.label)}</b><p class="small quiet">${esc(k.help)}</p></div>`).join('')}
        <p class="small quiet">Remaining ties go to the lowest RAM slot.</p>${pfShiftFacts()}
      </section>
    </div>`;
  renderPfSay();
}
function readPfRule() {
  const v = (id) => ($(`#${id}`) ? $(`#${id}`).value || null : null);
  const seen = new Set();
  pf.rule = { keys: [v('pk0'), v('pk1'), v('pk2')].map((k) => (k && !seen.has(k) ? (seen.add(k), k) : null)) };
}
function renderPfSay() {
  const tb = memTextbookName(pf.rule);
  $('#pf-say').innerHTML = `<div class="rule-say"><span class="label">Your rule, in plain English</span><p>${esc(describeMemRule(pf.rule))}</p>
    ${tb ? `<p class="rule-tb">${tb.id ? 'This is exactly' : 'This is'} <b>${esc(tb.name)}</b>.</p>` : '<p class="rule-tb quiet">This is your own algorithm: no textbook name.</p>'}</div>`;
}

// ------------------------------------------------------------------ play loop
function startPf() {
  pf.pg = createPager(pf.refs, pf.frames);
  pf.chooser = pf.mode === 'rule' ? compileMemRule(pf.rule) : null;
  Object.assign(pf, { phase: 'play', running: true, floats: [], last: null });
  renderPfPlay(); schedulePf();
}
function schedulePf() {
  if (pf.timer) clearTimeout(pf.timer);
  pf.timer = pf.running && pf.phase === 'play' ? setTimeout(advancePf, PF_TICK[pf.speed]) : null;
}
function advancePf() {
  const pg = pf.pg;
  if (pg.done()) return endPf();
  if (pg.needsChoice() && pf.mode === 'hand') { pf.phase = 'choose'; renderPfPlay(); return; } // a fault blocks the program until you choose
  takeStep(pg.needsChoice() ? pf.chooser(pg) : undefined);
}
function takeStep(slot) {
  const e = pf.pg.step(slot);
  pf.last = e;
  if (!e.hit) pfNote(e.evicted !== null ? `Fault: read page ${e.page}, evicted page ${e.evicted}` : `Fault: read page ${e.page} into a free slot`, 'bad');
  if (e.wroteBack) pfNote(`Page ${e.evicted} was dirty: written back first`, 'bad');
  if (pf.pg.done()) return endPf();
  pf.phase = 'play';
  renderPfPlay(); schedulePf();
}
function pfNote(text, kind) { pf.floats.push({ text, kind, at: Date.now() }); pf.floats = pf.floats.slice(-3); }

function renderPfPlay() {
  const pg = pf.pg, s = pf.shift, t = pg.t, choosing = pf.phase === 'choose';
  const sc = memScore(pg);
  const cur = pg.current();
  const ahead = pf.refs.slice(t + 1, t + 1 + PF_LOOKAHEAD);
  const chip = (r, extra = '') => `<span class="ref-chip${r.write ? ' w' : ''}${pg.mem.includes(r.page) ? ' in' : ''}${extra}">${r.page}${r.write ? '<sup>W</sup>' : ''}</span>`;
  const frames = Array.from({ length: pf.frames }, (_, i) => {
    const p = pg.mem[i];
    if (p === undefined) return `<div class="frame empty"><span class="label">Slot ${i + 1}</span><span class="quiet">free</span></div>`;
    const tag = choosing ? 'button' : 'div';
    const justIn = pf.last && pf.last.slot === i && !pf.last.hit;
    const nextIdx = ahead.findIndex((r) => r.page === p);
    return `<${tag} class="frame${choosing ? ' pick' : ''}${justIn ? ' just' : ''}${pf.last && pf.last.hit && pf.last.slot === i ? ' hit' : ''}" ${choosing ? `data-action="pf-evict" data-slot="${i}" aria-label="Evict page ${p}"` : ''}>
      <span class="label">Slot ${i + 1}${choosing ? ` · press ${i + 1}` : ''}</span>
      <span class="frame-page">${p}${pg.dirty.has(p) ? '<span class="dirty" title="Dirty: written since loading">D</span>' : ''}</span>
      <span class="small quiet">used ${t - pg.lastUsed.get(p) === 0 ? 'just now' : `${t - pg.lastUsed.get(p)} ago`} · ${pg.uses.get(p)}× · loaded at step ${pg.loadedAt.get(p) + 1}</span>
      ${pf.mode === 'hand' ? `<span class="small next-use">${nextIdx === -1 ? 'not in the next 10' : `needed in ${nextIdx + 1}`}</span>` : ''}
    </${tag}>`;
  }).join('');
  const floats = pf.floats.filter((f) => Date.now() - f.at < 2500).map((f) => `<span class="float ${f.kind}" style="animation-delay:-${Date.now() - f.at}ms">${esc(f.text)}</span>`).join('');
  $('#main').innerHTML = `
    <div class="rush-hud">
      <div class="hud-l"><button class="link-btn" data-action="pf-home">← Shifts</button><b class="hud-title">${esc(s.title)}</b><span class="mono">step ${Math.min(t + 1, pf.refs.length)} / ${pf.refs.length}</span></div>
      <div class="hud-m"><span class="hud-score" aria-label="Disk trips">${sc.trips}</span><span class="streak">disk trips</span></div>
      <div class="hud-r"><span class="small quiet">${sc.hits} hits · ${sc.faults} faults${sc.writebacks ? ` · ${sc.writebacks} write-backs` : ''}</span>
        <button class="btn ghost small-btn" data-action="pf-pause">${pf.running ? 'Pause' : 'Resume'}</button>
        <button class="btn ghost small-btn" data-action="pf-speed">${pf.speed}×</button></div>
    </div>
    ${pf.mode === 'rule' ? `<div class="rule-banner"><span class="label">Your rule is choosing</span><p>${esc(describeMemRule(pf.rule))}</p><button class="btn ghost small-btn" data-action="pf-edit">Stop and edit the rule</button></div>` : ''}
    <div class="rush-floats" aria-live="polite">${floats}</div>
    ${!pf.running && !choosing ? '<div class="rush-paused">Paused. Press Space or Resume to continue.</div>' : ''}
    <div class="rush-board">
      <section class="lane arriving"><span class="label">Coming up${pf.mode === 'rule' ? ' (your rule cannot see this)' : ''}</span><div class="lane-row ref-row">${ahead.map((r) => chip(r)).join('') || '<span class="quiet small">The end</span>'}</div></section>
      <section class="lane now ${choosing ? 'fault' : ''}"><span class="label">Now</span>
        ${cur ? `<p class="now-line">The program ${cur.write ? 'writes to' : 'reads'} page ${chip(cur, ' big')} ${pg.mem.includes(cur.page) ? '<b class="good-text">in RAM: hit</b>' : `<b class="bad-text">not in RAM: page fault</b>`}</p>` : ''}
        ${choosing ? `<p class="choose-line">RAM is full. Click a page to send back to disk${pg.mem.some((p) => pg.dirty.has(p)) ? ' (a D page costs an extra trip to save it)' : ''}.</p>` : ''}
      </section>
      <section class="lane frames-lane"><span class="label">RAM (${pf.frames} slots)</span><div class="frames frames-${pf.frames}">${frames}</div></section>
    </div>`;
}

// ------------------------------------------------------------------ end
function endPf() {
  stopPf();
  pf.phase = 'over';
  const s = pf.shift, pg = pf.pg, ruleMode = pf.mode === 'rule';
  const run = memScore(pg), rv = memRivals(s);
  const stars = memStars(run, rv, pf.mode);
  if (stars > (pfProgress.stars[s.id] || 0)) pfProgress.stars[s.id] = stars;
  if (pfProgress.best[s.id] == null || run.trips < pfProgress.best[s.id]) pfProgress.best[s.id] = run.trips;
  if (ruleMode) { pfProgress.rules = pfProgress.rules || {}; pfProgress.rules[s.id] = pf.rule; }
  savePf(); renderStats();
  const of = (id) => rv.find((r) => r.id === id);
  const bestReal = REAL_ALGOS.map(of).sort((a, b) => a.trips - b.trips)[0];
  const target = ruleMode ? bestReal : of('opt');
  // nothing to blame when the total already matches the target
  const why = run.trips > target.trips ? explainEvictions(pg, target, 3, ruleMode ? 'your rule' : 'you') : [];
  const i = MEM_SHIFTS.indexOf(s), next = MEM_SHIFTS[i + 1];
  const rows = [...rv.map((r) => ({ name: MEM_ALGOS[r.id].name, full: MEM_ALGOS[r.id].full, ...r, future: MEM_ALGOS[r.id].future })),
    { name: ruleMode ? 'Your rule' : 'You', full: ruleMode ? (memTextbookName(pf.rule)?.name || 'your own algorithm') : 'your choices', ...run, you: true }]
    .sort((a, b) => a.trips - b.trips || (b.you ? 1 : 0) - (a.you ? 1 : 0));
  // 'beat' when strictly fewer trips than the star's yardstick, 'matched' when equal
  const yard = ruleMode ? [null, of('fifo'), bestReal, null][stars] : [null, of('fifo'), of('lru'), of('opt')][stars];
  const word = (y) => (y && run.trips < y.trips ? 'beat' : 'matched');
  const verdict = ruleMode ? ['Your rule did worse than FIFO', `Your rule ${word(yard)} FIFO`, 'Your rule matched the best real algorithm', 'Your rule beat every real algorithm'][stars]
    : ['More trips than FIFO', `You ${word(yard)} FIFO`, `You ${word(yard)} LRU`, 'You matched OPT, the optimum'][stars];
  const p = run.faults / pf.refs.length, eat = eatNs(p);
  const strip = (log, label) => `<div class="pf-strip-row"><span class="label">${esc(label)}</span><div class="pf-strip">${log.map((e) => `<span class="cell ${e.hit ? 'hit' : e.wroteBack ? 'wb' : 'fault'}" title="step ${e.t + 1}: page ${e.page} ${e.hit ? 'hit' : 'fault'}${e.wroteBack ? ', write-back' : ''}">${e.page}</span>`).join('')}</div></div>`;
  $('#main').innerHTML = `
    <div class="level-head"><button class="link-btn" data-action="pf-home">← All shifts</button><p class="eyebrow">Shift ${i + 1} · ${esc(s.title)}</p>
      <h1>${verdict}</h1>${ruleMode ? `<p class="lede">${esc(describeMemRule(pf.rule))}</p>` : ''}</div>
    <div class="rush-result">
      <section class="panel rush-score-card">
        <div class="big-stars" aria-label="${stars} of 3 stars">${'★'.repeat(stars)}<span class="off">${'★'.repeat(3 - stars)}</span></div>
        <div class="hud-score">${run.trips}</div><p class="quiet">disk trips · ${run.faults} faults${run.writebacks ? ` + ${run.writebacks} write-backs` : ''} · ${run.hits} hits</p>
        <div class="result-actions">${ruleMode ? '<button class="btn" data-action="pf-edit">Edit the rule</button>' : '<button class="btn" data-action="pf-start">Play again</button>'}${next && stars > 0 ? `<button class="btn" data-action="pf-open" data-id="${next.id}">Next shift: ${esc(next.title)}</button>` : ''}</div>
      </section>
      <section class="panel"><h3>Replay: the same program, each algorithm</h3>
        <div class="table-wrap"><table class="data rush-table"><tr><th>Who</th><th>Disk trips</th><th>Faults</th><th>Write-backs</th></tr>
          ${rows.map((r) => `<tr class="${r.you ? 'you' : ''}"><td><b>${esc(r.name)}</b> <span class="quiet small">${esc(r.full)}${r.future ? ' (needs the future: impossible for a real OS)' : ''}</span></td><td class="mono">${r.trips}</td><td class="mono">${r.faults}</td><td class="mono">${r.writebacks}</td></tr>`).join('')}
        </table></div>
        <p class="small quiet">${ruleMode ? `★★ needs ${bestReal.trips} (${MEM_ALGOS[bestReal.id].name}); ★★★ needs fewer than every real algorithm.` : `★★ needs ${of('lru').trips} (LRU); ★★★ needs ${of('opt').trips} (OPT). You can see the next ${PF_LOOKAHEAD} references, which is enough to play like OPT.`}</p>
      </section>
    </div>
    ${why.length ? `<section class="panel why-lost"><h3>Your costliest evictions</h3><ul>${why.map((w) => `<li>${esc(w.text)}</li>`).join('')}</ul></section>` : ''}
    <section class="panel"><h3>What this shift teaches</h3><p>${esc(s.lesson)}</p>
      <div class="pf-strips">${strip(pg.log, ruleMode ? 'Your rule' : 'You')}${strip(target.pg.log, MEM_ALGOS[target.id].name)}</div>
      <p class="small quiet">Green: hit. Red: page fault. Dark red: fault plus a dirty write-back.</p>
      <p><b>Why it matters:</b> your fault rate was ${(p * 100).toFixed(1)}%. With the textbook numbers (200 ns per memory access, 8 ms to service a fault), the effective access time is (1 − p) × 200 ns + p × 8 ms = <b>${eat >= 1e6 ? `${(eat / 1e6).toFixed(2)} ms` : `${Math.round(eat).toLocaleString()} ns`}</b> per access, about ${Math.round(eat / 200).toLocaleString()} times slower than RAM alone.</p></section>
    <div class="rush-brief">
      <section class="panel real-os"><h3>What real operating systems do</h3><p>${esc(MEM_REAL[s.id])}</p></section>
      <section class="panel"><h3>Game words, OS words</h3><dl class="terms">${MEM_TERMS.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl></section>
    </div>`;
}

// ------------------------------------------------------------------ input
document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-action]');
  if (!el || el.disabled) return;
  const a = el.dataset.action;
  if (a === 'arcade-home') { renderArcade(); window.scrollTo(0, 0); }
  else if (a === 'rush-home') { stopPf(); pf = null; renderRushMap(); window.scrollTo(0, 0); }
  else if (a === 'pf-home') { renderPfMap(); window.scrollTo(0, 0); }
  else if (a === 'pf-open') { openPf(el.dataset.id); window.scrollTo(0, 0); }
  else if (!pf) return;
  else if (a === 'pf-start') { startPf(); window.scrollTo(0, 0); }
  else if (a === 'pf-run') { readPfRule(); if (pf.rule.keys[0]) { startPf(); window.scrollTo(0, 0); } }
  else if (a === 'pf-edit') { stopPf(); pf.phase = 'brief'; renderPfRule(); window.scrollTo(0, 0); }
  else if (a === 'pf-pause') { pf.running = !pf.running; renderPfPlay(); schedulePf(); }
  else if (a === 'pf-speed') { pf.speed = { 1: 2, 2: 4, 4: 1 }[pf.speed]; renderPfPlay(); schedulePf(); }
  else if (a === 'pf-evict' && pf.phase === 'choose') takeStep(Number(el.dataset.slot));
});
document.addEventListener('change', (e) => {
  if (pf && pf.mode === 'rule' && pf.phase === 'brief' && e.target.closest('.pf-builder')) { readPfRule(); renderPfSay(); }
});
document.addEventListener('keydown', (e) => {
  if (!pf || e.target.closest('input, textarea, select')) return;
  if (pf.phase === 'choose' && /^[1-9]$/.test(e.key) && Number(e.key) <= pf.frames) { e.preventDefault(); takeStep(Number(e.key) - 1); }
  else if (pf.phase === 'play' && e.code === 'Space') { e.preventDefault(); pf.running = !pf.running; renderPfPlay(); schedulePf(); }
});
document.addEventListener('visibilitychange', () => { if (document.hidden && pf && pf.phase === 'play' && pf.running) { pf.running = false; schedulePf(); renderPfPlay(); } });
