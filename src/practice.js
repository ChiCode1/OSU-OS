// Practice screen: exam-style problems with new numbers every time, at three levels (Warm-up, Exam, Challenge).
// Problems, answers, the checker and the worked solutions all come from src/sim/practice.js (tested in
// test/practice.test.js); this file only shows them. Every problem has a code (topic, level letter, number) in the
// address bar, so a professor can assign one and every student gets the same numbers: #practice-sched-e4821, or
// the code sched-e4821 typed into the Practice page. Older codes without a letter (sched-4821) are Exam problems.
/* global PRACTICE_TOPICS, PRACTICE_LEVELS, makePractice, practiceCheck, practiceAnswerText, practiceCode, parsePracticeCode,
   ganttHTML, colorMap, processTableHTML */

const PR_KEY = 'osu-os-practice-v1';
function loadPr() {
  let p = null;
  try { p = JSON.parse(localStorage.getItem(PR_KEY)); } catch (e) { /* storage unavailable */ }
  if (!p || !p.solved) p = { solved: {}, streak: {}, best: {} };
  if (!PRACTICE_LEVELS.some((l) => l.id === p.level)) p.level = 'warm';
  return p;
}
const prProgress = loadPr();
function savePr() { try { localStorage.setItem(PR_KEY, JSON.stringify(prProgress)); } catch (e) { /* ignore */ } }
// solved entries are codes like "e4821" (older saves stored a bare Exam number)
const prEntryLevel = (x) => (typeof x === 'number' ? 'e' : String(x)[0]);
const prSolvedCount = (topic, letter) => (prProgress.solved[topic] || []).filter((x) => !letter || prEntryLevel(x) === letter).length;
function practiceSolvedTotal() { return PRACTICE_TOPICS.reduce((s, t) => s + prSolvedCount(t.id), 0); }

let prState = null; // { problem, results: {askId: result}, values, shown: bool, solved: bool }
const prNewSeed = () => 1 + Math.floor(Math.random() * 9999);
const prLevel = (id) => PRACTICE_LEVELS.find((l) => l.id === id);
const prHash = (topic, level, seed) => `#practice-${topic}-${prLevel(level).letter}${seed}`;

function renderPractice() {
  const rest = (location.hash || '').slice(1).replace(/^practice-?/, '');
  const code = rest ? parsePracticeCode(rest) : null;
  const known = PRACTICE_TOPICS.find((t) => t.id === (code ? code.topic : rest));
  if (known && !code) { location.replace(prHash(known.id, prProgress.level, prNewSeed())); return; }
  if (code && (!prState || prState.problem.topic !== code.topic || prState.problem.seed !== code.seed || prState.problem.level !== code.level)) {
    prState = { problem: makePractice(code.topic, code.seed, code.level), results: {}, shown: false, solved: false };
  }
  if (!code) prState = null;
  const level = code ? code.level : prProgress.level;
  const cards = PRACTICE_TOPICS.map((t) => {
    const n = prSolvedCount(t.id);
    const by = PRACTICE_LEVELS.map((l) => [l, prSolvedCount(t.id, l.letter)]).filter(([, k]) => k).map(([l, k]) => `${l.title} ${k}`).join(' · ');
    return `<button class="pr-topic${known && known.id === t.id ? ' on' : ''}" data-action="pr-topic" data-topic="${t.id}" aria-pressed="${known && known.id === t.id ? 'true' : 'false'}">
      <span class="kind-tag">${esc(t.chapter)}</span><b>${esc(t.title)}</b><span class="small quiet">${esc(t.blurb)}</span>
      <span class="pr-count">${n ? `✓ ${n} solved` : 'Not started'}${prProgress.best[t.id] >= 3 ? ' · <span class="pr-mastered">mastered</span>' : ''}</span>${by ? `<span class="pr-by small quiet">${esc(by)}</span>` : ''}</button>`;
  }).join('');
  const levels = PRACTICE_LEVELS.map((l) => `<button class="pr-level${l.id === level ? ' on' : ''}" data-action="pr-level" data-level="${l.id}" aria-pressed="${l.id === level}"><b>${esc(l.title)}</b><span class="small">${esc(l.blurb)}</span></button>`).join('');
  $('#main').innerHTML = `
    <div class="level-head"><p class="eyebrow">Practice</p><h1>Exam-style problems, new numbers every time</h1>
      <p class="lede">The calculations you will see on homework and exams. Work each one on paper, type your answers, then check. Start with Warm-up, move to Exam, and try Challenge before a test. Every answer and every worked solution comes from the same tested engines as the rest of the course.</p></div>
    <div class="pr-levels" role="group" aria-label="Difficulty">${levels}</div>
    <form class="pr-go" onsubmit="return false"><label for="pr-code">Have a problem code?</label><input id="pr-code" placeholder="sched-e4821" autocomplete="off" spellcheck="false"><button class="btn ghost small-btn" data-action="pr-go">Open</button><span id="pr-go-msg" class="small" role="status"></span></form>
    <div class="pr-topics${known ? ' compact' : ''}">${cards}</div>
    <div id="pr-problem">${prState ? prProblemHTML() : '<section class="panel"><p class="quiet">Pick a level and a topic to get a problem. Solve three Exam or Challenge problems of a topic in a row, without opening the solution, to master it.</p></section>'}</div>`;
}

function prGivenHTML(g) {
  if (g.kind === 'table') return `<div class="table-wrap"><table class="data pr-given"><tr>${g.head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr>${g.rows.map((r) => `<tr>${r.map((c) => `<td class="mono">${esc(c)}</td>`).join('')}</tr>`).join('')}</table></div>`;
  if (g.kind === 'refs') return `<div class="pr-refs" aria-label="Reference string">${g.items.map((x) => `<span class="pr-ref mono">${x}</span>`).join('')}</div>`;
  return `<p class="pr-text mono">${esc(g.text)}</p>`;
}

function prAskHTML(ask) {
  const id = `pr-in-${ask.id}`;
  const st = prState.results[ask.id];
  const mark = st === undefined ? '' : st.ok ? '<span class="pr-mark ok" aria-label="correct">✓</span>' : '<span class="pr-mark no" aria-label="not right">✗</span>';
  const input = ask.kind === 'choice'
    ? `<select id="${id}" data-ask="${ask.id}"><option value="">choose…</option>${ask.options.map((o) => `<option value="${esc(o)}"${prState.values?.[ask.id] === o ? ' selected' : ''}>${esc(o)}</option>`).join('')}</select>`
    : `<input id="${id}" data-ask="${ask.id}" autocomplete="off" spellcheck="false" inputmode="${ask.kind === 'num' ? 'decimal' : 'text'}" value="${esc(prState.values?.[ask.id] ?? '')}">`;
  const hint = st && !st.ok && st.hint
    ? (st.diagnosed ? `<span class="pr-hint pr-diag small"><b>Likely slip:</b> ${esc(st.hint)}</span>` : `<span class="pr-hint small">${esc(st.hint)}</span>`)
    : st && !st.ok ? '<span class="pr-hint small">Not this one. Check your working, or open the solution.</span>' : '';
  const ans = prState.shown ? `<span class="pr-answer small">Answer: <b class="mono">${esc(practiceAnswerText(ask))}</b></span>` : '';
  return `<div class="pr-ask"><label for="${id}">${esc(ask.label)}</label><span class="pr-field">${input}${mark}</span>${hint}${ans}</div>`;
}

function prProblemHTML() {
  const p = prState.problem, topic = PRACTICE_TOPICS.find((t) => t.id === p.topic);
  const done = p.asks.filter((a) => prState.results[a.id]?.ok).length;
  const status = prState.solved ? `<p class="pr-status ok" role="status">Solved. ${prProgress.streak[p.topic] >= 2 ? `${prProgress.streak[p.topic]} in a row.` : ''}</p>`
    : Object.keys(prState.results).length ? `<p class="pr-status" role="status">${done} of ${p.asks.length} right so far.</p>` : '';
  return `<section class="panel pr-panel">
    <div class="panel-head"><h3>${esc(topic.title)} <span class="pr-lvl-tag pr-lvl-${p.level}">${esc(prLevel(p.level).title)}</span> <span class="quiet mono small">${practiceCode(p)}</span></h3>
      <div class="pr-tools"><button class="btn ghost small-btn" data-action="pr-copy" title="Copy this problem's code, so others can open the same numbers">Copy code</button><button class="btn ghost small-btn" data-action="pr-new">New problem</button></div></div>
    <p class="pr-intro">${esc(p.intro)}</p>
    ${p.given.map(prGivenHTML).join('')}
    ${p.note ? `<p class="quiet small">${esc(p.note)}</p>` : ''}
    <form class="pr-asks" data-pr-form onsubmit="return false">${p.asks.map(prAskHTML).join('')}</form>
    <div class="pr-actions"><button class="btn" data-action="pr-check">Check</button>
      ${prState.shown ? '' : '<button class="btn ghost" data-action="pr-show">Show solution</button>'}
      ${prState.solved || prState.shown ? '<button class="btn" data-action="pr-new">Next problem</button>' : ''}</div>
    ${status}
    ${prState.shown || prState.solved ? prSolutionHTML() : ''}
  </section>`;
}

function prSolutionHTML() {
  const p = prState.problem;
  return `<div class="pr-solution"><h3>Worked solution</h3>${prVizHTML(p.viz)}<ol class="pr-steps">${p.steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol></div>`;
}

function prVizHTML(viz) {
  if (!viz) return '';
  if (viz.type === 'gantt') {
    const colors = colorMap(viz.procs);
    return `${ganttHTML(viz.gantt, colors, viz.makespan, { label: 'Schedule' })}${processTableHTML(viz.rows, 'avgWaiting', colors, viz.procs.some((x) => x.priority))}`;
  }
  if (viz.type === 'frames') {
    const head = viz.steps.map((s, t) => `<th class="mono" title="reference ${t + 1}">${s.page}</th>`).join('');
    const rows = Array.from({ length: viz.frames }, (_, f) => `<tr><th>Frame ${f}</th>${viz.steps.map((s, t) => {
      const v = s.frames[f], prev = t ? viz.steps[t - 1].frames[f] : undefined;
      const fresh = !s.hit && v !== undefined && v !== prev;
      return `<td class="mono${fresh ? ' pr-new-page' : ''}">${v ?? ''}</td>`;
    }).join('')}</tr>`).join('');
    const foot = `<tr><th>Result</th>${viz.steps.map((s) => `<td class="${s.hit ? 'pr-hit' : 'pr-fault'}">${s.hit ? 'hit' : 'F'}</td>`).join('')}</tr>`;
    return `<div class="table-wrap"><table class="data pr-frames"><tr><th>Reference</th>${head}</tr>${rows}${foot}</table></div><p class="quiet small">Shaded cells are pages loaded on a fault (F).</p>`;
  }
  if (viz.type === 'disk') {
    const W = 640, X = (c) => 20 + (c / 199) * (W - 40), rowH = 26, H = 34 + rowH * (viz.path.length - 1) + 14;
    const pts = viz.path.map((c, i) => [X(c), 30 + i * rowH]);
    const ticks = [0, 50, 100, 150, 199].map((c) => `<line x1="${X(c)}" y1="18" x2="${X(c)}" y2="${H - 6}" class="pr-grid"/><text x="${X(c)}" y="12" class="pr-axis">${c}</text>`).join('');
    const dots = pts.map(([x, y], i) => `<circle cx="${x}" cy="${y}" r="${i ? 4.5 : 6}" class="${i ? 'pr-dot' : 'pr-head'}"/><text x="${x > W - 70 ? x - 10 : x + 10}" y="${y + 4}" class="pr-lbl"${x > W - 70 ? ' text-anchor="end"' : ''}>${viz.path[i]}</text>`).join('');
    return `<svg class="pr-disk" viewBox="0 0 ${W} ${H}" role="img" aria-label="Head path ${viz.path.join(', ')}">${ticks}<polyline points="${pts.map((q) => q.join(',')).join(' ')}" class="pr-path"/>${dots}</svg>`;
  }
  return '';
}

function prReadValues() {
  prState.values = {};
  document.querySelectorAll('[data-ask]').forEach((el) => { prState.values[el.dataset.ask] = el.value; });
}

function prCheck() {
  prReadValues();
  const p = prState.problem;
  p.asks.forEach((a) => { const r = practiceCheck(a, prState.values[a.id]); if (!r.empty) prState.results[a.id] = r; else delete prState.results[a.id]; });
  const allOk = p.asks.every((a) => prState.results[a.id]?.ok);
  if (allOk && !prState.solved) {
    prState.solved = true;
    if (!prState.shown) {
      const list = prProgress.solved[p.topic] || (prProgress.solved[p.topic] = []);
      const entry = `${prLevel(p.level).letter}${p.seed}`;
      if (!list.includes(entry) && !(p.level === 'exam' && list.includes(p.seed))) list.push(entry);
      if (p.level !== 'warm') { // mastery counts Exam and Challenge problems only
        prProgress.streak[p.topic] = (prProgress.streak[p.topic] || 0) + 1;
        prProgress.best[p.topic] = Math.max(prProgress.best[p.topic] || 0, prProgress.streak[p.topic]);
      }
      savePr();
    }
  }
  prRefresh();
}

function prRefresh() {
  const y = window.scrollY;
  renderPractice(); // typed values live in prState.values, so a full redraw keeps them and updates the topic counts
  window.scrollTo(0, y);
  if (typeof renderStats === 'function') renderStats();
}

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-action^="pr-"]');
  if (!el) return;
  const a = el.dataset.action;
  if (a === 'pr-go') { prGo(); return; }
  if (a === 'pr-level') {
    prProgress.level = el.dataset.level; savePr();
    if (prState) location.hash = prHash(prState.problem.topic, prProgress.level, prNewSeed()); else prRefresh();
    return;
  }
  if (a === 'pr-topic') location.hash = prHash(el.dataset.topic, prState ? prState.problem.level : prProgress.level, prNewSeed());
  else if (!prState) return;
  else if (a === 'pr-new') location.hash = prHash(prState.problem.topic, prState.problem.level, prNewSeed());
  else if (a === 'pr-check') prCheck();
  else if (a === 'pr-show') {
    prReadValues();
    if (!prState.solved && prState.problem.level !== 'warm') { prProgress.streak[prState.problem.topic] = 0; savePr(); }
    prState.shown = true; prRefresh();
  } else if (a === 'pr-copy') {
    const code = practiceCode(prState.problem);
    const show = (t) => { el.textContent = t; setTimeout(() => { el.textContent = 'Copy code'; }, 1800); };
    try { navigator.clipboard.writeText(code).then(() => show('Copied ' + code), () => show(code)); } catch (err) { show(code); }
  }
});
function prGo() {
  const c = parsePracticeCode(document.getElementById('pr-code').value);
  if (c) location.hash = prHash(c.topic, c.level, c.seed);
  else document.getElementById('pr-go-msg').textContent = `Codes look like sched-e4821 (w = Warm-up, e = Exam, c = Challenge). Topics: ${PRACTICE_TOPICS.map((t) => t.id).join(', ')}.`;
}
document.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.target.id === 'pr-code') { e.preventDefault(); prGo(); return; }
  if (e.key === 'Enter' && e.target.matches && e.target.matches('[data-ask]') && prState) { e.preventDefault(); prCheck(); }
});
