// OSU OS — Learn framework.
// Chapters are plug-in modules in src/chapters/. Each one calls registerChapter({...}) and the framework
// handles the overview page, the chapter page, the animated scene player, the page for chapters that are
// not built yet, and progress. See docs/CONTRIBUTING.md for the chapter contract.

const CHAPTERS = [];
const PARTS = [
  { id: 'theory', title: 'Part I · Theory', blurb: 'The three core abstractions an OS provides.' },
  { id: 'applied', title: 'Part II · Applied', blurb: 'How those abstractions meet real hardware, real attackers, and other operating systems.' },
];

/** Register a chapter. See docs/CONTRIBUTING.md for every field. */
function registerChapter(ch) {
  const required = ['id', 'number', 'part', 'title', 'tagline', 'status'];
  for (const f of required) if (ch[f] === undefined) throw new Error(`Chapter is missing "${f}"`);
  if (CHAPTERS.some((c) => c.id === ch.id)) throw new Error(`Two chapters use the id "${ch.id}"`);
  CHAPTERS.push({ scenes: [], activities: [], topics: [], handles: [], ...ch });
  CHAPTERS.sort((a, b) => a.number - b.number);
}

// mode: 'home' (all chapters) · 'scenes' (a built chapter) · 'activity' (a chapter's hands-on activity) · 'planned'
// Chapters may keep their own state on this object, namespaced (e.g. learn.laptop).
const learn = { mode: 'home', chapter: null, scene: 0, step: 0, ctrl: null, activity: null };
const curChapter = () => CHAPTERS.find((c) => c.id === learn.chapter);

function renderLearn() {
  stopLearn();
  const ch = curChapter();
  if (!ch || learn.mode === 'home') return renderLearnHome();
  if (ch.status !== 'ready' || learn.mode === 'planned') return renderPlanned(ch);
  if (learn.mode === 'activity') { ch.renderActivity(learn.activity); $('#main').insertAdjacentHTML('beforeend', videosHTML(ch)); watchTerms($('#main'), true); return; }
  return renderChapter(ch);
}

function stopLearn() {
  if (learn.ctrl && learn.ctrl.stop) learn.ctrl.stop();
  learn.ctrl = null;
  CHAPTERS.forEach((c) => c.stop && c.stop());
  if (termObserver) { termObserver.disconnect(); termObserver = null; } // other tabs are not annotated
}

// ------------------------------------------------------------------ overview of all chapters
// The home screen is a board-game path: one stop per chapter, in order. A chapter is "done" when every one of
// its activities is done; the first built chapter that is not done is where you are ("now").
const BOARD = [[6, 76], [19, 40], [32, 22], [47, 64], [61, 76], [75, 34], [93, 66]]; // stop centers, % of the board

function chapterProgress(c) {
  const done = c.activities.filter((a) => learnDone(c.id, a.id)).length;
  return { done, total: c.activities.length, complete: c.status === 'ready' && c.activities.length > 0 && done === c.activities.length };
}

/** A smooth path through the stops (Catmull-Rom converted to cubic Béziers), in a 1000×340 box. */
function boardPath(points) {
  const P = points.map(([x, y]) => [x * 10, y * 3.4]);
  let d = `M${P[0][0]} ${P[0][1]}`;
  for (let i = 0; i < P.length - 1; i++) {
    const p0 = P[i - 1] || P[i], p1 = P[i], p2 = P[i + 1], p3 = P[i + 2] || p2;
    d += ` C${p1[0] + (p2[0] - p0[0]) / 6} ${p1[1] + (p2[1] - p0[1]) / 6}, ${p2[0] - (p3[0] - p1[0]) / 6} ${p2[1] - (p3[1] - p1[1]) / 6}, ${p2[0]} ${p2[1]}`;
  }
  return d;
}

function renderLearnHome() {
  const chs = CHAPTERS.slice(0, BOARD.length);
  const prog = chs.map(chapterProgress);
  const nowIdx = chs.findIndex((c, i) => c.status === 'ready' && !prog[i].complete);
  const stop = (c, i) => {
    const st = prog[i].complete ? 'done' : i === nowIdx ? 'now' : c.status === 'ready' ? 'ready' : 'planned';
    const sub = c.status !== 'ready' ? 'not built yet' : prog[i].complete ? 'complete' : `${prog[i].done} of ${prog[i].total} done`;
    return `<button class="stop ${st}" data-action="open-chapter" data-id="${c.id}" style="left:${BOARD[i][0]}%;top:${BOARD[i][1]}%" aria-label="Chapter ${c.number}: ${esc(c.title)}, ${sub}">
      <span class="coin">${c.number}</span><span class="stop-text"><span class="stop-name">${esc(c.title)}</span><span class="stop-sub">${sub}</span></span></button>`;
  };
  const next = chs[nowIdx >= 0 ? nowIdx : 0];
  const np = chapterProgress(next);
  const pct = np.total ? Math.round((np.done / np.total) * 100) : 0;
  $('#main').innerHTML = `
    <section class="hero slim"><div>
      <p class="eyebrow">Learn</p>
      <h1>What is your computer actually doing?</h1>
      <p class="lede">Seven chapters on how an operating system really works. Watch each idea happen, then take over the machine and make the calls yourself.</p>
    </div></section>
    <section class="board-wrap" aria-label="Chapters">
      <div class="board">
        <svg class="path" viewBox="0 0 1000 340" preserveAspectRatio="none" aria-hidden="true"><path d="${boardPath(BOARD)}"/></svg>
        <span class="part-tag" style="left:2%;top:2%">Part I · Theory</span>
        <span class="part-tag" style="left:40%;top:2%">Part II · Applied</span>
        <span class="part-tag" style="left:82%;top:2%">Part III · Together</span>
        ${chs.map(stop).join('')}
      </div>
    </section>
    <section class="next-card">
      <div><p class="eyebrow">${nowIdx >= 0 ? 'Up next' : 'All built chapters complete'}</p><h2>Chapter ${next.number}: ${esc(next.title)}</h2><p class="quiet" style="margin:6px 0 10px">${esc(next.tagline)}</p>
        <div class="progress" aria-label="${np.done} of ${np.total} activities done"><i style="width:${pct}%"></i></div><p class="small quiet" style="margin:6px 0 0">${np.done} of ${np.total} activities done</p></div>
      <button class="btn" data-action="open-chapter" data-id="${next.id}">${np.done ? 'Continue' : 'Start'} chapter ${next.number}</button>
    </section>
    ${videosHTML(next)}
    <p class="quiet small">Dashed stops are chapters not built yet. Each one has a page of starting points for whoever builds it next (see docs/CONTRIBUTING.md in the project).</p>`;
}

// ------------------------------------------------------------------ a built chapter: scenes + activities
function tocHTML(ch) {
  const others = ch.handles.filter((h) => h.type !== 'engine');
  return `<nav class="toc" aria-label="Chapter ${ch.number} contents">
    <button class="link-btn" data-action="learn-home">← All chapters</button>
    <span class="label">Watch</span>
    ${ch.scenes.map((s, i) => `<button class="toc-item${learn.mode === 'scenes' && i === learn.scene ? ' on' : ''}" data-action="scene" data-i="${i}"><span class="mono">${ch.number}.${i + 1}</span> ${esc(s.title)}</button>`).join('')}
    <span class="label">Try it</span>
    ${ch.activities.map((a, i) => `<button class="toc-item${learn.mode === 'activity' && learn.activity === a.id ? ' on' : ''}" data-action="activity" data-id="${a.id}"><span class="mono">${i + 1}</span> ${esc(a.title)}${learnDone(ch.id, a.id) ? ' <span class="pass-mark">✓</span>' : ''}</button>`).join('')}
    ${chapterVideos(ch).length ? `<span class="label">Videos</span><button class="toc-item" data-action="to-videos">▶ ${chapterVideos(ch).length} videos for this chapter</button>` : ''}
    ${others.length ? `<span class="label">Not built yet</span><button class="toc-item off-link" data-action="planned-view">${others.length} ideas for this chapter →</button>` : ''}
  </nav>`;
}

function renderChapter(ch) {
  const sc = ch.scenes[learn.scene];
  $('#main').innerHTML = `
    <section class="hero slim"><div>
      <p class="eyebrow">Chapter ${ch.number} · ${esc(ch.title)}</p>
      <h1>${esc(ch.tagline)}</h1>
      ${ch.intro ? `<p class="lede">${esc(ch.intro)}</p>` : ''}
    </div></section>
    <div class="learn-grid">
      ${tocHTML(ch)}
      <section class="scene panel">
        <div class="scene-head"><h2>${esc(sc.title)}</h2><span class="mono quiet">${learn.step + 1} / ${sc.steps.length}</span></div>
        <div class="stage" id="stage"></div>
        <p class="caption" aria-live="polite">${captionHTML(sc.steps[learn.step])}</p>
        <div class="scene-nav">
          <button class="btn ghost" data-action="scene-prev" ${learn.scene === 0 && learn.step === 0 ? 'disabled' : ''}>Back</button>
          <div class="dots">${sc.steps.map((_, i) => `<span class="${i === learn.step ? 'on' : ''}"></span>`).join('')}</div>
          ${nextButtonHTML(ch, learn.scene, learn.step)}
        </div>
      </section>
    </div>
    ${videosHTML(ch)}`;
  learn.ctrl = sc.build($('#stage'));
  watchTerms($('#stage'));
  // apply the step on the next frame so the first state also animates in
  requestAnimationFrame(() => learn.ctrl && learn.ctrl.step(learn.step));
}

// Videos for the chapter (list in src/videos.js). Links open YouTube in a new tab; nothing is embedded.
const chapterVideos = (ch) => (typeof CHAPTER_VIDEOS !== 'undefined' && CHAPTER_VIDEOS[ch.id]) || [];
function videosHTML(ch) {
  const vs = chapterVideos(ch);
  if (!vs.length) return '';
  return `<section class="panel videos" id="chapter-videos"><h3>Videos for Chapter ${ch.number}: ${esc(ch.title)}</h3>
    <p class="quiet small">Short videos from other teachers that cover the same ideas another way. They open on YouTube in a new tab.</p>
    <div class="video-list">${vs.map((v) => `<a class="video-card" href="${esc(videoUrl(v))}" target="_blank" rel="noopener noreferrer">
      <span class="video-play" aria-hidden="true">▶</span><span><b>${esc(v.title)}</b><span class="small quiet">${esc(v.channel)}</span><span class="small">${esc(v.note)}</span></span></a>`).join('')}</div>
  </section>`;
}

function nextButtonHTML(ch, scene, step) {
  const last = scene === ch.scenes.length - 1 && step === ch.scenes[scene].steps.length - 1;
  if (last && ch.activities.length) return `<button class="btn" data-action="activity" data-id="${ch.activities[0].id}">Try it yourself</button>`;
  if (last) return '<button class="btn" data-action="learn-home">Back to all chapters</button>';
  return '<button class="btn" data-action="scene-next">Next</button>';
}

function learnStep(delta) {
  const ch = curChapter(), sc = ch.scenes[learn.scene];
  let s = learn.step + delta, i = learn.scene;
  if (s >= sc.steps.length) { i++; s = 0; }
  if (s < 0) { i--; s = i >= 0 ? ch.scenes[i].steps.length - 1 : 0; }
  if (i < 0 || i >= ch.scenes.length) return;
  if (i !== learn.scene) { learn.scene = i; learn.step = s; renderLearn(); return; }
  learn.step = s;
  $('.caption').innerHTML = captionHTML(sc.steps[s]);
  $('.scene-head .mono').textContent = `${s + 1} / ${sc.steps.length}`;
  document.querySelectorAll('.dots span').forEach((d, j) => d.classList.toggle('on', j === s));
  const nav = $('.scene-nav');
  nav.querySelector('[data-action=scene-prev]').disabled = learn.scene === 0 && s === 0;
  nav.lastElementChild.outerHTML = nextButtonHTML(ch, learn.scene, s);
  learn.ctrl.step(s);
}

// ------------------------------------------------------------------ a chapter that is not built yet (or a built chapter's open ideas)
function renderPlanned(ch) {
  const groups = [['scene', 'Animated scenes to build'], ['activity', 'Hands-on activities to build'], ['engine', 'Simulation code needed']];
  const handle = (h) => `<div class="handle"><b>${esc(h.title)}</b><p>${esc(h.idea)}</p>${h.verify ? `<p class="verify"><span class="label">Check against</span> ${esc(h.verify)}</p>` : ''}</div>`;
  $('#main').innerHTML = `
    <div class="level-head">
      <button class="link-btn" data-action="${ch.status === 'ready' ? 'chapter-home' : 'learn-home'}">← ${ch.status === 'ready' ? `Chapter ${ch.number}` : 'All chapters'}</button>
      <p class="eyebrow">Chapter ${ch.number} · ${ch.status === 'ready' ? 'Ideas not built yet' : 'Not built yet'}</p>
      <h1>${esc(ch.title)}</h1>
      <p class="lede">${esc(ch.tagline)}</p>
    </div>
    <div class="lab-grid">
      <section class="panel"><h3>What this chapter should teach</h3><ul class="topics">${ch.topics.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>
        ${ch.realWorld ? `<p class="quiet small">${esc(ch.realWorld)}</p>` : ''}</section>
      <section class="panel"><h3>How to build it</h3><ol class="rules">
        <li>Copy <span class="mono">src/chapters/_template.js</span> to a file named for this chapter, keeping id <span class="mono">${esc(ch.id)}</span>.</li>
        <li>Put any simulation logic in its own pure module with tests in <span class="mono">test/</span>. Every number a student sees must come from tested code.</li>
        <li>Build scenes first (they are easiest), then one activity. Change <span class="mono">status</span> to <span class="mono">'ready'</span> when there is at least one scene.</li>
        <li>Run <span class="mono">npm test</span> and <span class="mono">npm run build</span>. The full guide is <span class="mono">docs/CONTRIBUTING.md</span>.</li>
      </ol></section>
    </div>
    ${groups.map(([type, title]) => { const hs = ch.handles.filter((h) => h.type === type); return hs.length ? `<section class="panel"><h3>${title}</h3><div class="handles">${hs.map(handle).join('')}</div></section>` : ''; }).join('')}`;
}

// ------------------------------------------------------------------ progress (per-viewer convenience only)
const LEARN_KEY = 'osu-os-learn-v2';
function learnDone(chapterId, id) { try { return JSON.parse(localStorage.getItem(LEARN_KEY) || '{}')[`${chapterId}/${id}`] === true; } catch (e) { return false; } }
function markLearnDone(id) {
  try { const o = JSON.parse(localStorage.getItem(LEARN_KEY) || '{}'); o[`${learn.chapter}/${id}`] = true; localStorage.setItem(LEARN_KEY, JSON.stringify(o)); } catch (e) { /* ignore */ }
  renderStats(); // header counters
}

// ------------------------------------------------------------------ scene motion toolkit
// Scenes draw on an 800×320 stage. Motion is deliberately quiet: one smooth ease-in-out move along a gentle
// arc (or a smooth curve through waypoints), a slight lift while moving, and a soft highlight on the
// destination when it lands ("ping"). No trails, no bounces, no faces.
// All coordinates are stage units (0–800 × 0–320). With prefers-reduced-motion, things just appear in place.
const reducedMotion = () => !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
const stagePos = (el) => [parseFloat(el.style.left) * 8, parseFloat(el.style.top) * 3.2];
const EASE = 'cubic-bezier(.65, 0, .35, 1)'; // ease-in-out, used for every move
const SVGNS = 'http://www.w3.org/2000/svg';

/** Put a token at (x, y) right away. Cancels any move in flight, so a stale "on arrival" update can never fire. */
const setStagePos = (el, x, y) => {
  if (el._glide) { el._glide.forEach((a) => a.cancel()); el._glide = null; }
  el.style.left = `${(x / 800) * 100}%`; el.style.top = `${(y / 320) * 100}%`;
};

/** A smooth route through the points: a gentle arc for a single move, a smooth curve through waypoints. */
function routePath(P, arc) {
  if (P.length === 2) {
    const [[x0, y0], [x1, y1]] = P, mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
    const len = Math.hypot(x1 - x0, y1 - y0) || 1;
    let nx = -(y1 - y0) / len, ny = (x1 - x0) / len;
    if (ny > 0) { nx = -nx; ny = -ny; } // bow upward
    const lift = arc ?? Math.min(36, len * 0.14);
    return `M${x0} ${y0} Q${mx + nx * lift} ${my + ny * lift} ${x1} ${y1}`;
  }
  let d = `M${P[0][0]} ${P[0][1]}`;
  for (let i = 0; i < P.length - 1; i++) { // Catmull-Rom → cubic Bézier, softened so corners stay close to the waypoints
    const p0 = P[i - 1] || P[i], p1 = P[i], p2 = P[i + 1], p3 = P[i + 2] || p2, k = 1 / 8;
    d += ` C${p1[0] + (p2[0] - p0[0]) * k} ${p1[1] + (p2[1] - p0[1]) * k}, ${p2[0] - (p3[0] - p1[0]) * k} ${p2[1] - (p3[1] - p1[1]) * k}, ${p2[0]} ${p2[1]}`;
  }
  return d;
}

/** Points along a route, evenly spaced by distance (measured with an invisible SVG path). */
function sampleRoute(stageEl, P, arc, n) {
  const svg = document.createElementNS(SVGNS, 'svg');
  svg.setAttribute('viewBox', '0 0 800 320');
  svg.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden;visibility:hidden';
  const path = document.createElementNS(SVGNS, 'path');
  path.setAttribute('d', routePath(P, arc));
  svg.appendChild(path); stageEl.appendChild(svg);
  const L = path.getTotalLength();
  const pts = Array.from({ length: n + 1 }, (_, k) => { const p = path.getPointAtLength((L * k) / n); return [p.x, p.y]; });
  svg.remove();
  return { pts, L };
}

/**
 * Move a token to (x, y), or through waypoints [[x, y], ...]. Returns a Promise that resolves on arrival.
 * opts: { duration (ms; default scales with distance), arc (lift of a single move, stage units), delay (ms), onArrive() }
 */
function glide(el, to, opts = {}) {
  const pts = Array.isArray(to[0]) ? to : [to];
  const [ex, ey] = pts[pts.length - 1];
  const start = stagePos(el);
  setStagePos(el, ex, ey); // also cancels any earlier move of this token
  const stageEl = el.parentElement;
  if (reducedMotion() || Number.isNaN(start[0]) || !el.animate || !stageEl) { if (opts.onArrive) opts.onArrive(); return Promise.resolve(); }
  const P = [start, ...pts];
  if (Math.hypot(ex - start[0], ey - start[1]) < 1 && P.length === 2) { if (opts.onArrive) opts.onArrive(); return Promise.resolve(); }
  const box = stageEl.getBoundingClientRect(), sx = box.width / 800, sy = box.height / 320;
  const N = 28, { pts: route, L } = sampleRoute(stageEl, P, opts.arc, N);
  const duration = opts.duration || Math.round(Math.min(1100, 520 + L * ((sx + sy) / 2) * 0.9));
  const frames = route.map(([x, y], k) => {
    const lift = 1 + 0.05 * Math.sin((Math.PI * k) / N); // lifts slightly mid-move, settles on arrival
    return { offset: k / N, transform: `translate(-50%, -50%) translate(${(x - ex) * sx}px, ${(y - ey) * sy}px) scale(${lift})` };
  });
  const anim = el.animate(frames, { duration, delay: opts.delay || 0, easing: EASE, fill: 'backwards' });
  el._glide = [anim];
  return new Promise((resolve) => {
    anim.onfinish = () => { el._glide = null; if (opts.onArrive) opts.onArrive(); resolve(); };
    anim.oncancel = () => resolve();
  });
}

/** Flash an element (an SVG <g> or an HTML box) to show "this is where it landed" or "look here". */
function ping(el, delay = 0) {
  if (!el) return;
  setTimeout(() => { el.classList.remove('ping'); void el.getBoundingClientRect(); el.classList.add('ping'); setTimeout(() => el.classList.remove('ping'), 950); }, delay);
}

/** Center of an element, in stage units. */
function elCenter(stage, el) {
  const s = stage.getBoundingClientRect(), r = el.getBoundingClientRect();
  return [((r.left + r.width / 2 - s.left) / s.width) * 800, ((r.top + r.height / 2 - s.top) / s.height) * 320];
}

/**
 * Send a temporary labelled chip from one place to another (each a stage point [x, y] or an element), to show
 * where a value comes from. It fades out on arrival unless opts.keep. Takes the same opts as glide.
 */
function flyChip(stage, text, from, to, opts = {}) {
  const xy = (p) => (Array.isArray(p) ? p : elCenter(stage, p));
  const chip = document.createElement('div');
  chip.className = `token chip-fly${opts.cls ? ` ${opts.cls}` : ''}`;
  chip.textContent = text;
  stage.appendChild(chip);
  const [fx, fy] = xy(from);
  setStagePos(chip, fx, fy);
  return glide(chip, xy(to), { ...opts, onArrive: () => {
    if (opts.onArrive) opts.onArrive();
    if (opts.keep) return;
    if (chip.animate && !reducedMotion()) chip.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 350, delay: 250, fill: 'forwards' }).onfinish = () => chip.remove();
    else chip.remove();
  } });
}


// ------------------------------------------------------------------ shared animation helper
/** Re-render a container and slide every [data-flip] element from its old position to its new one. */
function flip(container, render) {
  const before = new Map([...container.querySelectorAll('[data-flip]')].map((el) => [el.dataset.flip, el.getBoundingClientRect()]));
  render();
  if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  container.querySelectorAll('[data-flip]').forEach((el) => {
    const b = before.get(el.dataset.flip);
    if (!el.animate) return;
    if (!b) { el.animate([{ opacity: 0, transform: 'scale(0.85)' }, { opacity: 1, transform: 'none' }], { duration: 220 }); return; }
    const r = el.getBoundingClientRect();
    const dx = b.left - r.left, dy = b.top - r.top;
    if (dx || dy) el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration: 320, easing: 'cubic-bezier(.2,.7,.2,1)' });
  });
}

// ------------------------------------------------------------------ navigation
document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-action]');
  if (!el || el.disabled) return;
  const a = el.dataset.action;
  const go = () => { if (location.hash !== '#learn') location.hash = '#learn'; else renderLearn(); window.scrollTo(0, 0); };
  if (a === 'learn-home') { learn.mode = 'home'; go(); }
  else if (a === 'open-chapter') { learn.chapter = el.dataset.id; learn.mode = curChapter().status === 'ready' ? 'scenes' : 'planned'; learn.scene = 0; learn.step = 0; go(); }
  else if (a === 'chapter-home') { learn.mode = 'scenes'; go(); }
  else if (a === 'planned-view') { learn.mode = 'planned'; go(); }
  else if (a === 'to-videos') { const v = document.getElementById('chapter-videos'); if (v) v.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
  else if (a === 'scene') { learn.mode = 'scenes'; learn.scene = Number(el.dataset.i); learn.step = 0; go(); }
  else if (a === 'scene-next') learnStep(1);
  else if (a === 'scene-prev') learnStep(-1);
  else if (a === 'activity') {
    const ch = curChapter();
    stopLearn();
    learn.mode = 'activity'; learn.activity = el.dataset.id;
    if (ch.startActivity) ch.startActivity(el.dataset.id);
    go();
  }
});

// ------------------------------------------------------------------ glossary: hover, focus or tap a term
// Terms come from src/glossary.js. Scene labels are matched automatically (and re-checked when a scene changes
// its text), so chapter authors get definitions for free; add new terms to the glossary, not to the scenes.
function captionHTML(text) {
  let out = '', i = 0;
  for (const m of proseTerms(text)) {
    out += `${esc(text.slice(i, m.start))}<span class="gloss" data-term="${m.key}" tabindex="0">${esc(text.slice(m.start, m.end))}</span>`;
    i = m.end;
  }
  return out + esc(text.slice(i));
}
// never annotate inside controls (their own click or focus must keep working) or flying tokens
const NO_TERMS = 'button, select, option, input, textarea, a, label, summary, nav, .token, .gloss';
// text blocks in activities whose sentences get their key terms marked
const PROSE_BLOCKS = '.lede, .how li, .result-box p, .predict-result, .nudge p, .real-os p, .hwq-op';
function annotateTerms(root, prose) {
  root.querySelectorAll('text, div, span, b, p, li, td, th').forEach((el) => {
    if (el.closest(NO_TERMS)) return;
    const own = el.tagName === 'text' ? el.textContent : [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join(' ');
    if (el.tagName !== 'text' && el.children.length && !own.trim()) return;
    const g = own.trim() ? findTerm(own) : null;
    if (g) {
      if (el.dataset.term !== g.key) { el.dataset.term = g.key; el.classList.add('gloss-t'); el.setAttribute('tabindex', '0'); }
    } else if (el.dataset.term) { delete el.dataset.term; el.classList.remove('gloss-t'); el.removeAttribute('tabindex'); }
  });
  if (prose) root.querySelectorAll(PROSE_BLOCKS).forEach(markProse);
}
/** Wrap key terms inside a block of sentences, once per term per block. Safe to call again: marked text is skipped. */
function markProse(block) {
  if (block.closest(NO_TERMS)) return;
  const used = new Set([...block.querySelectorAll('.gloss')].map((g) => g.dataset.term));
  const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT, { acceptNode: (n) => (n.parentElement.closest(NO_TERMS) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT) });
  const nodes = []; while (walker.nextNode()) nodes.push(walker.currentNode);
  for (const node of nodes) {
    const text = node.textContent, marks = proseTerms(text).filter((m) => !used.has(m.key));
    if (!marks.length) continue;
    const frag = document.createDocumentFragment(); let i = 0;
    for (const m of marks) {
      frag.append(text.slice(i, m.start));
      const span = document.createElement('span');
      span.className = 'gloss'; span.dataset.term = m.key; span.tabIndex = 0; span.textContent = text.slice(m.start, m.end);
      frag.append(span); used.add(m.key); i = m.end;
    }
    frag.append(text.slice(i));
    node.replaceWith(frag);
  }
}
let termObserver = null;
function watchTerms(stage, prose = false) {
  if (termObserver) termObserver.disconnect();
  let queued = false;
  const run = () => { queued = false; if (stage.isConnected) annotateTerms(stage, prose); };
  termObserver = new MutationObserver(() => { if (!queued) { queued = true; requestAnimationFrame(run); } });
  termObserver.observe(stage, { childList: true, subtree: true, characterData: true });
  requestAnimationFrame(run);
}
function glossTip() {
  let tip = document.getElementById('gloss-tip');
  if (!tip) { tip = document.createElement('div'); tip.id = 'gloss-tip'; tip.setAttribute('role', 'tooltip'); tip.hidden = true; document.body.appendChild(tip); }
  return tip;
}
let tipFor = null;
function showTerm(el) {
  const g = glossaryEntry(el.dataset.term);
  if (!g) return;
  const tip = glossTip();
  tip.innerHTML = `<b>${esc(g.term)}</b><span>${esc(g.def)}</span>`;
  tip.hidden = false; tipFor = el;
  el.setAttribute('aria-describedby', 'gloss-tip');
  const r = el.getBoundingClientRect(), w = tip.offsetWidth, h = tip.offsetHeight;
  const left = Math.min(Math.max(8, r.left + r.width / 2 - w / 2), window.innerWidth - w - 8);
  const top = r.top - h - 10 >= 8 ? r.top - h - 10 : r.bottom + 10; // above if it fits, else below
  tip.style.left = `${left}px`; tip.style.top = `${top}px`;
}
function hideTerm() { const tip = document.getElementById('gloss-tip'); if (tip) tip.hidden = true; if (tipFor) tipFor.removeAttribute('aria-describedby'); tipFor = null; }
document.addEventListener('pointerover', (e) => { const el = e.target.closest && e.target.closest('[data-term]'); if (el && el !== tipFor) showTerm(el); });
document.addEventListener('pointerout', (e) => { if (tipFor && e.target.closest && e.target.closest('[data-term]') === tipFor && !(e.relatedTarget && tipFor.contains(e.relatedTarget))) hideTerm(); });
document.addEventListener('pointerdown', (e) => { // touch: tap a term to show it, tap anywhere else to close
  const el = e.target.closest && e.target.closest('[data-term]');
  if (el) { if (e.pointerType !== 'mouse') showTerm(el); } else hideTerm();
});
document.addEventListener('focusin', (e) => { const el = e.target.closest && e.target.closest('[data-term]'); if (el) showTerm(el); });
document.addEventListener('focusout', (e) => { if (e.target === tipFor) hideTerm(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') hideTerm(); });
// scrolling closes a hover tooltip, but a focused term (keyboard users) keeps its tooltip and it follows the term
window.addEventListener('scroll', () => { if (tipFor && tipFor === document.activeElement) showTerm(tipFor); else hideTerm(); }, { passive: true });
window.addEventListener('hashchange', hideTerm);
