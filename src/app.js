// OSU OS — UI. Uses the engine and level data bundled ahead of this file.
/* global createSim, runAlgorithm, summarize, ganttSegments, parseBursts, validateProcesses, validateConfig,
   POLICIES, POLICY_ORDER, RULES, METRIC_INFO, LAB_PRESETS */

const $ = (sel, root = document) => root.querySelector(sel);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const fmt = (x) => (Number.isInteger(x) ? String(x) : (Math.round(x * 100) / 100).toFixed(2).replace(/\.?0+$/, ''));
const pct = (x) => `${Math.round(x * 100)}%`;


// ------------------------------------------------------------------ shared rendering helpers
function colorMap(procs) { const m = {}; procs.forEach((p, i) => { m[p.id] = `var(--p${i % 8})`; }); return m; }

function ganttHTML(gantt, colors, scale, opts = {}) {
  const T = Math.max(1, scale);
  const step = T <= 30 ? 1 : T <= 60 ? 5 : 10;
  const labelEvery = T <= 30 ? (T <= 16 ? 1 : 2) : step;
  let ticks = '';
  for (let t = 0; t <= T; t += step) {
    const show = t % labelEvery === 0 || t === T;
    ticks += `<span class="g-tick${show ? '' : ' minor'}" style="left:${(t / T) * 100}%">${show ? t : ''}</span>`;
  }
  const rows = gantt.map((row, ci) => {
    const segs = ganttSegments(row).filter((s) => s.kind !== 'idle').map((s) => {
      const left = (s.start / T) * 100, width = ((s.end - s.start) / T) * 100;
      const title = `${s.pid} ${s.kind === 'switch' ? 'context switch' : 'running'} t=${s.start}–${s.end}`;
      return `<div class="g-seg ${s.kind}" style="left:${left}%;width:${width}%;--c:${colors[s.pid]}" title="${esc(title)}"><span>${s.kind === 'switch' ? '' : esc(s.pid)}</span></div>`;
    }).join('');
    const now = opts.now != null ? `<div class="g-now" style="left:${(opts.now / T) * 100}%"></div>` : '';
    return `<div class="g-row"><div class="g-label">CPU ${ci}</div><div class="g-track">${segs}${now}</div></div>`;
  }).join('');
  return `<div class="gantt" role="img" aria-label="${esc(opts.label || 'Gantt chart')}">${rows}<div class="g-row g-axis"><div class="g-label">time</div><div class="g-track">${ticks}</div></div></div>`;
}

function processTableHTML(rows, highlight, colors, showPriority) {
  const head = `<tr><th>Process</th><th>Arrival</th>${showPriority ? '<th>Priority</th>' : ''}<th>CPU</th><th>I/O</th><th>First run</th><th>Completion</th><th class="${highlight === 'avgTurnaround' ? 'hl' : ''}">Turnaround</th><th class="${highlight === 'avgWaiting' || highlight === 'weightedWaiting' ? 'hl' : ''}">Waiting</th><th class="${highlight === 'avgResponse' ? 'hl' : ''}">Response</th></tr>`;
  const body = rows.map((r) => `<tr><td><span class="dot" style="--c:${colors[r.id]}"></span>${esc(r.id)}</td><td>${r.arrival}</td>${showPriority ? `<td>${r.priority}</td>` : ''}<td>${r.cpu}</td><td>${r.io}</td><td>${r.firstRun}</td><td>${r.completion}</td><td>${r.turnaround}</td><td>${r.waiting}</td><td>${r.response}</td></tr>`).join('');
  const n = rows.length, avg = (f) => fmt(rows.reduce((s, r) => s + r[f], 0) / n);
  const foot = `<tr class="avg"><td>Average</td><td></td>${showPriority ? '<td></td>' : ''}<td></td><td></td><td></td><td></td><td>${avg('turnaround')}</td><td>${avg('waiting')}</td><td>${avg('response')}</td></tr>`;
  return `<div class="table-wrap"><table class="data">${head}${body}${foot}</table></div>`;
}

function traceHTML(trace, policy) {
  const rows = trace.map((t) => {
    const ev = t.events.map((e) => `<div class="ev ev-${e.kind}">${esc(e.text)}</div>`).join('') || '<div class="ev quiet">—</div>';
    const dec = t.decisions.map((d) => `<div class="dec dec-${d.kind}">${esc(d.text)}</div>`).join('') || '<div class="dec quiet">No change.</div>';
    return `<tr><td class="t">${t.time}</td><td>${ev}</td><td class="mono">${t.readyBefore.length ? esc(t.readyBefore.join(', ')) : '<span class="quiet">empty</span>'}</td><td>${dec}</td></tr>`;
  }).join('');
  return `<div class="table-wrap"><table class="data trace"><tr><th>t</th><th>What happened</th><th>Ready queue</th><th>${esc(policy)} decided</th></tr>${rows}</table></div>`;
}

// ------------------------------------------------------------------ routing
const views = { learn: renderLearn, game: renderArcade, lab: renderLab, practice: renderPractice, rules: renderRules };
function route() {
  stopGame(); stopPf(); stopLk(); stopKp(); stopRy();
  if (location.hash === '#campaign') history.replaceState(null, '', '#game'); // old link to the drills
  stopLearn();
  const name = (location.hash || '#learn').slice(1).split('-')[0]; // #practice-sched-4821 opens one problem
  const view = views[name] ? name : 'learn';
  document.querySelectorAll('.nav a').forEach((a) => a.setAttribute('aria-current', a.dataset.view === view ? 'page' : 'false'));
  views[view]();
  renderStats();
}
window.addEventListener('hashchange', route);

function renderStats() {
  const stars = arcadeStars();
  const acts = CHAPTERS.flatMap((c) => c.activities.map((a) => learnDone(c.id, a.id)));
  $('#stats').innerHTML = `<span class="pill" title="Learn activities completed">${acts.filter(Boolean).length} of ${acts.length} activities</span><span class="pill" title="Stars from the Arcade games">★ ${stars} of ${arcadeMaxStars()} arcade stars</span><span class="pill" title="Practice problems solved">${practiceSolvedTotal()} practice solved</span>`;
}

// ------------------------------------------------------------------ teaching lab
const lab = {
  procs: LAB_PRESETS[0].procs.map((p) => ({ ...p, bursts: [...p.bursts] })),
  config: { cores: 1, contextSwitch: 0, quantum: 4, mlfqQuanta: [2, 4], agingEvery: null },
  selected: POLICY_ORDER.slice(),
  inspect: 'fcfs',
  results: null,
  errors: [],
  preset: LAB_PRESETS[0].id,
};

function loadPreset(id) {
  const pr = LAB_PRESETS.find((p) => p.id === id);
  lab.preset = id;
  lab.procs = pr.procs.map((p) => ({ ...p, bursts: [...p.bursts] }));
  lab.config = { cores: 1, contextSwitch: 0, quantum: 4, mlfqQuanta: [2, 4], agingEvery: null, ...pr.config };
}

function readLabForm() {
  const rows = [...document.querySelectorAll('#lab-rows tr')];
  const errors = [];
  lab.procs = rows.map((tr, i) => {
    const bursts = parseBursts(tr.querySelector('[name=bursts]').value);
    if (bursts === null) errors.push(`Row ${i + 1}: bursts must be numbers separated by spaces.`);
    return {
      id: tr.querySelector('[name=id]').value.trim(),
      arrival: Number(tr.querySelector('[name=arrival]').value),
      bursts: bursts || [],
      priority: Number(tr.querySelector('[name=priority]').value || 0),
    };
  });
  const num = (id) => Number($(id).value);
  const aging = $('#cfg-aging').value.trim();
  const mq = parseBursts($('#cfg-mlfq').value);
  lab.config = { cores: num('#cfg-cores'), contextSwitch: num('#cfg-cs'), quantum: num('#cfg-q'), mlfqQuanta: mq || [], agingEvery: aging === '' ? null : Number(aging) };
  lab.selected = POLICY_ORDER.filter((id) => $(`#alg-${id}`).checked);
  return errors;
}

function runLab() {
  const parseErrors = readLabForm();
  const errors = [...parseErrors, ...validateProcesses(lab.procs), ...validateConfig(lab.config, lab.selected)];
  if (!lab.selected.length) errors.push('Pick at least one algorithm.');
  lab.errors = errors;
  if (errors.length) { lab.results = null; return renderLab(); }
  lab.results = {};
  try {
    for (const id of lab.selected) lab.results[id] = runAlgorithm(lab.procs, lab.config, id);
  } catch (e) { lab.errors = [e.message]; lab.results = null; }
  if (lab.results && !lab.results[lab.inspect]) lab.inspect = lab.selected[0];
  renderLab();
}

function renderLab() {
  const c = lab.config;
  const rows = lab.procs.map((p, i) => `<tr>
      <td><input name="id" id="lab-id-${i}" value="${esc(p.id)}" aria-label="Process ${i + 1} name" maxlength="8"></td>
      <td><input name="arrival" id="lab-arr-${i}" type="number" min="0" step="1" value="${p.arrival}" aria-label="Process ${i + 1} arrival"></td>
      <td><input name="bursts" id="lab-b-${i}" value="${esc(p.bursts.join(' '))}" aria-label="Process ${i + 1} bursts" class="wide"></td>
      <td><input name="priority" id="lab-p-${i}" type="number" min="0" step="1" value="${p.priority ?? 0}" aria-label="Process ${i + 1} priority"></td>
      <td><button class="icon-btn" data-action="lab-remove" data-row="${i}" aria-label="Remove process ${i + 1}">×</button></td></tr>`).join('');
  const algs = POLICY_ORDER.map((id) => `<label class="check"><input type="checkbox" id="alg-${id}" ${lab.selected.includes(id) ? 'checked' : ''}> <span><b>${esc(POLICIES[id].name)}</b> ${esc(POLICIES[id].full)}</span></label>`).join('');
  const presetOpts = LAB_PRESETS.map((p) => `<option value="${p.id}" ${p.id === lab.preset ? 'selected' : ''}>${esc(p.name)}</option>`).join('');
  const presetNote = (LAB_PRESETS.find((p) => p.id === lab.preset) || {}).note || '';
  $('#main').innerHTML = `
    <section class="hero slim">
      <div>
        <p class="eyebrow">Teaching Lab</p>
        <h1>Run any workload through every algorithm.</h1>
        <p class="lede">Enter a process table, then compare Gantt charts, per-process times, and a step-by-step explanation of each decision. It uses the same engine as the game.</p>
      </div>
    </section>
    <div class="lab-grid">
      <section class="panel">
        <div class="panel-head"><h3>Workload</h3>
          <div class="preset"><label for="lab-preset">Example</label><select id="lab-preset">${presetOpts}</select><button class="btn ghost" data-action="lab-preset">Load</button></div></div>
        <p class="quiet small">${esc(presetNote)}</p>
        <div class="table-wrap"><table class="data edit"><thead><tr><th>Name</th><th>Arrival</th><th>Bursts <span class="quiet">(CPU I/O CPU …)</span></th><th>Priority</th><th></th></tr></thead><tbody id="lab-rows">${rows}</tbody></table></div>
        <button class="btn ghost" data-action="lab-add">Add process</button>
        <p class="quiet small">Bursts alternate CPU and I/O and must start and end with CPU. "4 2 3" means 4 units of CPU, 2 of I/O, then 3 of CPU. Lower priority number = higher priority.</p>
      </section>
      <section class="panel">
        <h3>Settings</h3>
        <div class="form-grid">
          <label for="cfg-cores">CPU cores</label><input id="cfg-cores" type="number" min="1" max="8" value="${c.cores}">
          <label for="cfg-cs">Context-switch cost</label><input id="cfg-cs" type="number" min="0" value="${c.contextSwitch}">
          <label for="cfg-q">Round Robin quantum</label><input id="cfg-q" type="number" min="1" value="${c.quantum ?? 4}">
          <label for="cfg-mlfq">MLFQ quanta</label><input id="cfg-mlfq" value="${esc((c.mlfqQuanta || []).join(', '))}" placeholder="2, 4">
          <label for="cfg-aging">Priority aging every</label><input id="cfg-aging" type="number" min="1" value="${c.agingEvery ?? ''}" placeholder="off">
        </div>
        <p class="quiet small">MLFQ quanta "2, 4" means three queues: quantum 2, quantum 4, then first-come, first-served.</p>
        <h3>Algorithms</h3>
        <div class="checks">${algs}</div>
        <button class="btn primary" data-action="lab-run">Run simulation</button>
      </section>
    </div>
    ${lab.errors.length ? `<div class="errors" role="alert"><b>Fix these first:</b><ul>${lab.errors.map((e) => `<li>${esc(e)}</li>`).join('')}</ul></div>` : ''}
    <div id="lab-results">${lab.results ? labResultsHTML() : ''}</div>`;
}

function labResultsHTML() {
  const ids = Object.keys(lab.results);
  const colors = colorMap(lab.procs);
  const cols = [['avgWaiting', 'Avg wait', fmt], ['avgTurnaround', 'Avg turnaround', fmt], ['avgResponse', 'Avg response', fmt], ['maxWaiting', 'Longest wait', fmt], ['makespan', 'Finish time', fmt], ['utilization', 'CPU utilization', pct, true], ['switches', 'Context switches', fmt]];
  const best = {};
  cols.forEach(([k, , , higher]) => { const vals = ids.map((id) => lab.results[id].metrics[k]); best[k] = higher ? Math.max(...vals) : Math.min(...vals); });
  const table = `<div class="table-wrap"><table class="data compare"><tr><th>Algorithm</th>${cols.map(([, l]) => `<th>${l}</th>`).join('')}</tr>${ids.map((id) => `<tr><td><b>${esc(POLICIES[id].name)}</b></td>${cols.map(([k, , f]) => `<td class="mono${Math.abs(lab.results[id].metrics[k] - best[k]) < 1e-9 ? ' best' : ''}">${f(lab.results[id].metrics[k])}</td>`).join('')}</tr>`).join('')}</table></div><p class="quiet small">Highlighted cells are the best in each column.</p>`;
  const r = lab.results[lab.inspect];
  const scale = Math.max(...ids.map((id) => lab.results[id].metrics.makespan));
  const tabs = ids.map((id) => `<button class="tab" role="tab" aria-selected="${id === lab.inspect}" data-action="lab-inspect" data-alg="${id}">${esc(POLICIES[id].name)}</button>`).join('');
  const showPrio = lab.procs.some((p) => p.priority);
  return `
    <section class="panel"><h3>Comparison</h3>${table}</section>
    <section class="panel">
      <div class="tabs" role="tablist">${tabs}</div>
      <h3>${esc(POLICIES[lab.inspect].full)}</h3>
      <p class="quiet">${esc(POLICIES[lab.inspect].blurb)}</p>
      ${ganttHTML(r.gantt, colors, scale, { label: `${POLICIES[lab.inspect].name} schedule` })}
      <p class="quiet small">Hatched blocks are context switches. All charts use the same time scale.</p>
      ${processTableHTML(r.rows, null, colors, showPrio)}
      <details open><summary>Step-by-step decisions</summary>${traceHTML(r.trace, POLICIES[lab.inspect].name)}</details>
    </section>`;
}

// ------------------------------------------------------------------ rules and checks
const CHECKS = [
  { name: 'FCFS, bursts 24, 3, 3', policy: 'fcfs', cfg: {}, procs: [['P1', 0, [24]], ['P2', 0, [3]], ['P3', 0, [3]]], metric: 'avgWaiting', expect: 17 },
  { name: 'SJF, bursts 6, 8, 7, 3', policy: 'sjf', cfg: {}, procs: [['P1', 0, [6]], ['P2', 0, [8]], ['P3', 0, [7]], ['P4', 0, [3]]], metric: 'avgWaiting', expect: 7 },
  { name: 'SJF with arrivals 0, 2, 4, 5', policy: 'sjf', cfg: {}, procs: [['P1', 0, [7]], ['P2', 2, [4]], ['P3', 4, [1]], ['P4', 5, [4]]], metric: 'avgWaiting', expect: 4 },
  { name: 'SRTF, arrivals 0–3, bursts 8, 4, 9, 5', policy: 'srtf', cfg: {}, procs: [['P1', 0, [8]], ['P2', 1, [4]], ['P3', 2, [9]], ['P4', 3, [5]]], metric: 'avgWaiting', expect: 6.5 },
  { name: 'SRTF with arrivals 0, 2, 4, 5', policy: 'srtf', cfg: {}, procs: [['P1', 0, [7]], ['P2', 2, [4]], ['P3', 4, [1]], ['P4', 5, [4]]], metric: 'avgWaiting', expect: 3 },
  { name: 'Round Robin q=4, bursts 24, 3, 3', policy: 'rr', cfg: { quantum: 4 }, procs: [['P1', 0, [24]], ['P2', 0, [3]], ['P3', 0, [3]]], metric: 'avgWaiting', expect: 17 / 3 },
  { name: 'Priority, five processes', policy: 'priority', cfg: {}, procs: [['P1', 0, [10], 3], ['P2', 0, [1], 1], ['P3', 0, [2], 4], ['P4', 0, [1], 5], ['P5', 0, [5], 2]], metric: 'avgWaiting', expect: 8.2 },
];

function renderRules() {
  const checks = CHECKS.map((c) => {
    const procs = c.procs.map(([id, arrival, bursts, priority]) => ({ id, arrival, bursts, priority: priority ?? 0 }));
    const got = runAlgorithm(procs, c.cfg, c.policy).metrics[c.metric];
    const ok = Math.abs(got - c.expect) < 1e-9;
    return `<tr><td>${esc(c.name)}</td><td>${esc(POLICIES[c.policy].name)}</td><td class="mono">${fmt(c.expect)}</td><td class="mono">${fmt(got)}</td><td class="${ok ? 'pass' : 'fail'}">${ok ? 'Pass' : 'Fail'}</td></tr>`;
  }).join('');
  $('#main').innerHTML = `
    <section class="hero slim"><div>
      <p class="eyebrow">Rules and checks</p>
      <h1>How the simulator decides.</h1>
      <p class="lede">Textbooks leave some details open, such as what happens when an arrival and a quantum expiry land on the same instant. These are the conventions the game and the Teaching Lab use, everywhere.</p>
    </div></section>
    <div class="lab-grid">
      <section class="panel"><h3>Conventions</h3><ol class="rules">${RULES.map((r) => `<li>${esc(r)}</li>`).join('')}</ol></section>
      <section class="panel"><h3>Metrics</h3><dl class="metrics">${Object.values(METRIC_INFO).map((m) => `<dt>${esc(m.label)}</dt><dd>${esc(m.formula)}</dd>`).join('')}<dt>CPU utilization</dt><dd>time the CPUs spent running processes ÷ (finish time × number of CPUs). Context switches count as idle.</dd><dt>Throughput</dt><dd>processes completed ÷ finish time</dd></dl></section>
    </div>
    <section class="panel"><h3>Textbook checks</h3><p class="quiet">Run live in your browser just now, using the same engine as the game. These are standard examples from Silberschatz, Galvin and Gagne, <i>Operating System Concepts</i>, chapter 5 (CPU Scheduling).</p>
      <div class="table-wrap"><table class="data"><tr><th>Example</th><th>Algorithm</th><th>Expected average wait</th><th>Simulator</th><th>Result</th></tr>${checks}</table></div>
      <p class="quiet small">The source project also has an automated test suite: tie-breaking rules, I/O, context switches, MLFQ, multicore, and invariants checked on 300 random workloads for every algorithm.</p></section>`;
}

// ------------------------------------------------------------------ events
document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-action]');
  if (!el || el.disabled) return;
  const a = el.dataset.action;
  if (a === 'lab-add') { readLabForm(); lab.procs.push({ id: `P${lab.procs.length + 1}`, arrival: 0, bursts: [3], priority: 0 }); renderLab(); }
  else if (a === 'lab-remove') { readLabForm(); lab.procs.splice(Number(el.dataset.row), 1); renderLab(); }
  else if (a === 'lab-preset') { loadPreset($('#lab-preset').value); lab.errors = []; renderLab(); runLab(); }
  else if (a === 'lab-run') { runLab(); }
  else if (a === 'lab-inspect') { lab.inspect = el.dataset.alg; $('#lab-results').innerHTML = labResultsHTML(); }
});

// ------------------------------------------------------------------ theme: light by default, dark if the viewer chose it
const THEME_KEY = 'osu-os-theme';
function applyTheme(dark) {
  if (dark) document.documentElement.dataset.osuTheme = 'dark'; else delete document.documentElement.dataset.osuTheme;
  const b = document.getElementById('theme-btn');
  if (b) { b.setAttribute('aria-pressed', String(dark)); b.textContent = dark ? 'Light mode' : 'Dark mode'; }
}
let savedTheme = null;
try { savedTheme = localStorage.getItem(THEME_KEY); } catch (e) { /* storage unavailable: stay light */ }
applyTheme(savedTheme === 'dark');
document.addEventListener('click', (e) => {
  if (!e.target.closest('#theme-btn')) return;
  const dark = document.documentElement.dataset.osuTheme !== 'dark';
  applyTheme(dark);
  try { localStorage.setItem(THEME_KEY, dark ? 'dark' : 'light'); } catch (err) { /* ignore */ }
});

runLabInitial();
route();
function runLabInitial() { lab.results = {}; for (const id of lab.selected) lab.results[id] = runAlgorithm(lab.procs, lab.config, id); }
