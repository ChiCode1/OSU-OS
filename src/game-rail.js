// Rail Yard (prototype) — concurrency as a train set, drawn on a canvas. Tracks, signals, block locks, crashes and
// gridlock live in src/sim/rail.js (tested). This file draws the scene, animates it and handles input. The
// simulation always advances in fixed 0.05 s steps, so what you see is exactly what the tested engine computes.
/* global RAIL_LEVELS, railInit, railStep, railDone, runPlan, planStars, liveStars, totalWait, pointAt, $, esc, renderStats */

const RY_KEY = 'osu-os-rail-v1';
function loadRy() { try { const p = JSON.parse(localStorage.getItem(RY_KEY)); if (p && p.stars) return p; } catch (e) { /* ignore */ } return { stars: {}, plans: {} }; }
let ryProgress = loadRy();
function saveRy() { try { localStorage.setItem(RY_KEY, JSON.stringify(ryProgress)); } catch (e) { /* ignore */ } }
const ryStars = () => Object.values(ryProgress.stars).reduce((a, b) => a + b, 0);

const RY_W = 900, RY_H = 360, RY_DT = 0.05;
let ry = null;
function stopRy() { if (ry && ry.raf) cancelAnimationFrame(ry.raf); if (ry) ry.raf = null; }

// ------------------------------------------------------------------ pages
function renderRyMap() {
  stopRy(); ry = null;
  $('#main').innerHTML = `
    <div class="level-head"><button class="link-btn" data-action="arcade-home">← Arcade</button><p class="eyebrow">Prototype · the concurrency train set</p><h1>Rail Yard</h1>
      <p class="lede">Trains are threads, and a single track is a piece of data only one of them may use at a time. Keep the railway moving without crashes or gridlock. This is a two-level prototype: play it and say whether it is fun.</p></div>
    <div class="rush-map pf-map">${RAIL_LEVELS.map((l, i) => {
      const st = ryProgress.stars[l.id] || 0;
      return `<button class="level-card rush-card" data-action="ry-open" data-id="${l.id}"><span class="rush-num">${i + 1}</span><span class="rush-card-body"><b>${esc(l.title)}</b><span class="small quiet">${l.kind === 'live' ? 'Live: work the signals' : 'Puzzle: plan the timetable'}</span></span>
        <span class="stars" aria-label="${st} of 3 stars">${'★'.repeat(st)}<span class="off">${'★'.repeat(3 - st)}</span></span></button>`;
    }).join('')}</div>`;
}

function openRy(id) {
  stopRy();
  const level = RAIL_LEVELS.find((l) => l.id === id);
  ry = { level, s: null, phase: 'ready', acc: 0, last: 0, raf: null, smoke: [], sparks: [], shake: 0, plan: { ...(ryProgress.plans[id] || level.defaultPlan || {}) }, result: null, colors: null };
  ry.s = railInit(level, ry.plan);
  renderRyPage();
  ry.raf = requestAnimationFrame(ryFrame);
}
function renderRyPage() {
  const lv = ry.level, i = RAIL_LEVELS.indexOf(lv), next = RAIL_LEVELS[i + 1];
  const plan = lv.kind === 'plan';
  const controls = plan
    ? `<div class="ry-plan">${lv.trains.map((t) => `<div class="ry-train-card"><b>${t.id}</b><span class="small quiet">${t.route === 'E' ? 'West → East' : 'East → West'}</span>
        <div class="ry-stepper"><button class="btn ghost small-btn" data-action="ry-dep" data-id="${t.id}" data-d="-1" ${ry.phase !== 'ready' ? 'disabled' : ''} aria-label="leave earlier">−</button><span class="mono">leaves at ${ry.plan[t.id]} s</span><button class="btn ghost small-btn" data-action="ry-dep" data-id="${t.id}" data-d="1" ${ry.phase !== 'ready' ? 'disabled' : ''} aria-label="leave later">+</button></div></div>`).join('')}</div>
      <div class="result-actions">${ry.phase === 'ready' ? '<button class="btn" data-action="ry-go">Go</button>' : '<button class="btn ghost" data-action="ry-edit">Edit the timetable</button>'}</div>`
    : `<div class="result-actions ry-signals">${Object.keys(lv.signals).map((k, n) => `<button class="btn ghost ry-sig" data-action="ry-sig" data-k="${k}">${k === 'west' ? 'West' : 'East'} signal <span class="kbd-hint">(${n ? 'L' : 'A'})</span></button>`).join('')}
      ${ry.phase === 'ready' ? '<button class="btn" data-action="ry-go">Start</button>' : '<button class="btn ghost" data-action="ry-retry">Restart</button>'}</div>`;
  const res = ry.result;
  const resultBox = res ? `<section class="panel ry-result ${res.stars ? 'pass' : 'fail'}">
      <div class="big-stars" aria-label="${res.stars} of 3 stars">${'★'.repeat(res.stars)}<span class="off">${'★'.repeat(3 - res.stars)}</span></div>
      <h3>${esc(res.title)}</h3><p>${esc(res.text)}</p>${res.stars ? `<p class="small quiet">${esc(res.bar)}</p>` : ''}
      <div class="result-actions"><button class="btn" data-action="${plan ? 'ry-edit' : 'ry-retry'}">${plan ? 'Change the timetable' : 'Try again'}</button>${next && res.stars ? `<button class="btn" data-action="ry-open" data-id="${next.id}">Next: ${esc(next.title)}</button>` : ''}</div>
      ${res.stars || res.showLesson ? `<p class="ry-lesson"><b>What happened, in OS terms:</b> ${esc(lv.lesson)}</p>` : ''}</section>` : '';
  $('#main').innerHTML = `
    <div class="level-head"><button class="link-btn" data-action="ry-home">← Rail Yard</button><p class="eyebrow">Level ${i + 1} of ${RAIL_LEVELS.length} · prototype</p><h1>${esc(lv.title)}</h1><p class="lede">${esc(lv.intro)}</p></div>
    <div class="ry-hud panel" id="ry-hud"></div>
    <div class="ry-stage"><canvas id="ry-canvas" width="${RY_W * 2}" height="${RY_H * 2}" aria-label="${esc(lv.title)} railway"></canvas></div>
    ${controls}${resultBox}`;
  updateHud();
}
function updateHud() {
  const el = $('#ry-hud'); if (!el || !ry) return;
  const lv = ry.level, s = ry.s, across = s.trains.filter((t) => t.state === 'arrived').length;
  el.innerHTML = lv.kind === 'live'
    ? `<span>Time <b class="mono">${s.t.toFixed(1)} s</b></span><span>Across <b>${across} / ${s.trains.length}</b></span><span>Waiting so far <b class="mono">${totalWait(s).toFixed(1)} s</b></span><span class="small quiet">★★ under ${lv.wait2} s waiting · ★★★ under ${lv.wait3} s</span>`
    : `<span>Time <b class="mono">${s.t.toFixed(1)} s</b></span><span>Arrived <b>${across} / ${s.trains.length}</b></span><span class="small quiet">★ no gridlock · ★★ all in by ${lv.target2} s · ★★★ by ${lv.target3} s</span>`;
  document.querySelectorAll('.ry-sig').forEach((b) => { const on = s.signals[b.dataset.k]; b.classList.toggle('green', on); b.classList.toggle('red', !on); });
}

// ------------------------------------------------------------------ the loop
function ryFrame(now) {
  if (!ry) return;
  const real = ry.last ? Math.max(0, Math.min(0.1, (now - ry.last) / 1000)) : 0; // never negative, never a huge jump
  ry.last = now;
  if (ry.phase === 'run') {
    ry.acc += real * (ry.level.kind === 'plan' ? 1.6 : 1);
    while (ry.acc >= RY_DT && ry.phase === 'run') {
      ry.acc -= RY_DT;
      railStep(ry.level, ry.s, RY_DT);
      if (ry.s.crash) { ryOnCrash(); break; }
      if (ry.s.deadlock) { ryOnDeadlock(); break; }
      if (railDone(ry.s)) { ryOnDone(); break; }
    }
    if (Math.floor(now / 200) !== ry.hudTick) { ry.hudTick = Math.floor(now / 200); updateHud(); }
  }
  ryDraw(real);
  ry.raf = requestAnimationFrame(ryFrame);
}
function ryFinish(result) {
  ry.phase = 'over'; ry.result = result;
  if (result.stars > (ryProgress.stars[ry.level.id] || 0)) { ryProgress.stars[ry.level.id] = result.stars; saveRy(); renderStats(); }
  renderRyPage();
}
function ryOnCrash() {
  const c = ry.s.crash, hit = ry.s.trains.filter((t) => c.trains.includes(t.id)).map((t) => pointAt(t.route[t.step].pts, t.pos));
  const mid = { x: hit.reduce((a2, p) => a2 + p.x, 0) / hit.length, y: hit.reduce((a2, p) => a2 + p.y, 0) / hit.length };
  for (let k = 0; k < 40; k++) ry.sparks.push({ x: mid.x, y: mid.y, vx: (Math.random() - 0.5) * 420, vy: (Math.random() - 0.8) * 380, life: 1 });
  ry.shake = 0.6;
  ryFinish({ stars: 0, title: 'Crash!', showLesson: true, text: `${c.trains.join(' and ')} were on the bridge at the same time. The bridge is a critical section: only one train may be on it. Both signals green at once let two in, which is a race condition.` });
}
function ryOnDeadlock() {
  const cyc = ry.s.deadlock.cycle;
  ryFinish({ stars: 0, title: 'Gridlock', showLesson: true, text: `Nobody can move: ${cyc.length ? cyc.map((id, k) => `${id} waits for ${cyc[(k + 1) % cyc.length]}`).join(', ') : 'every train waits for a track another train holds'}. That circle of waiting is a deadlock. Change when the trains leave so the circle can never close.` });
}
function ryOnDone() {
  const lv = ry.level;
  if (lv.kind === 'live') {
    const stars = liveStars(lv, ry.s), w = totalWait(ry.s);
    ryFinish({ stars, title: 'Everyone across', text: `All ${ry.s.trains.length} trains crossed with no crash. Trains spent ${w.toFixed(1)} s waiting at red signals in total.`, bar: stars < 3 ? `★★★ needs under ${lv.wait3} s of waiting: change a signal to green before a train gets there.` : 'Perfect signalling.' });
  } else {
    const fin = Math.max(...ry.s.trains.map((t) => t.arrived)), stars = planStars(lv, { finish: fin });
    ryFinish({ stars, title: 'Timetable works', text: `All four trains arrived, the last at ${fin.toFixed(1)} s, with no gridlock.`, bar: stars < 3 ? `★★★ needs every train in by ${lv.target3} s. Can two trains pass each other in the loop at the same time?` : 'The fastest possible timetable.' });
  }
}

// ------------------------------------------------------------------ drawing
function ryPalette() {
  const cs = getComputedStyle(document.documentElement), v = (n) => cs.getPropertyValue(n).trim();
  return { bg: v('--surface-2'), panel: v('--surface'), ink: v('--ink'), ol: v('--ol'), line: v('--line'), muted: v('--muted'), accent: v('--accent'), good: v('--good'), bad: v('--bad'),
    trains: ['--p0', '--p2', '--p3', '--p5', '--p6', '--p4', '--p7', '--p1'].map(v), water: v('--p6') };
}
function ryOffset(pts, off) { // a polyline shifted sideways by `off`, for drawing two rails
  return pts.map((p, i) => {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return [p[0] - ((b[1] - a[1]) / len) * off, p[1] + ((b[0] - a[0]) / len) * off];
  });
}
function ryStroke(ctx, pts) { ctx.beginPath(); pts.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]))); ctx.stroke(); }
function ryTrack(ctx, pts, c) {
  ctx.strokeStyle = c.line; ctx.lineWidth = 16; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.setLineDash([3, 9]); ryStroke(ctx, pts); ctx.setLineDash([]); // sleepers
  ctx.strokeStyle = c.ol; ctx.lineWidth = 2.5; ryStroke(ctx, ryOffset(pts, 5)); ryStroke(ctx, ryOffset(pts, -5));
}
function ryColor(c, id) { const n = [...id].reduce((a, ch) => a + ch.charCodeAt(0), 0); return c.trains[n % c.trains.length]; }
function ryTrain(ctx, c, tr, x, y, angle, stuck) {
  ctx.save(); ctx.translate(x, y); ctx.rotate(angle);
  const col = ryColor(c, tr.id);
  ctx.fillStyle = col; ctx.strokeStyle = stuck ? c.bad : c.ol; ctx.lineWidth = stuck ? 4 : 2.5;
  ryRound(ctx, -26, -11, 46, 22, 6); ctx.fill(); ctx.stroke(); // body
  ctx.fillStyle = c.panel; ctx.lineWidth = 2; ctx.strokeStyle = c.ol; ryRound(ctx, -22, -7, 12, 14, 3); ctx.fill(); ctx.stroke(); // cab window
  ctx.fillStyle = c.ol; ctx.fillRect(10, -15, 7, 6); // chimney
  ctx.beginPath(); ctx.moveTo(20, -11); ctx.lineTo(28, 0); ctx.lineTo(20, 11); ctx.closePath(); ctx.fillStyle = col; ctx.fill(); ctx.stroke(); // nose
  ctx.restore();
  ctx.fillStyle = c.ink; ctx.font = '700 13px Rubik, sans-serif'; ctx.textAlign = 'center'; ctx.fillText(tr.id, x, y - 20);
}
function ryRound(ctx, x, y, w, h, r) { ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); }

function ryDraw(real) {
  const cv = $('#ry-canvas'); if (!cv) return;
  const ctx = cv.getContext('2d');
  if (!ry.colors || Math.random() < 0.02) ry.colors = ryPalette();
  const c = ry.colors, lv = ry.level, s = ry.s;
  ctx.setTransform(2, 0, 0, 2, 0, 0);
  ctx.fillStyle = c.bg; ctx.fillRect(0, 0, RY_W, RY_H);
  if (ry.shake > 0) { ry.shake -= real; ctx.translate((Math.random() - 0.5) * 12 * ry.shake, (Math.random() - 0.5) * 12 * ry.shake); }
  // scenery
  if (lv.id === 'r1') {
    ctx.fillStyle = c.water; ctx.globalAlpha = 0.35; ctx.fillRect(360, 196, 180, 160); ctx.globalAlpha = 1;
    ctx.fillStyle = c.muted; ctx.font = '600 13px Rubik, sans-serif'; ctx.textAlign = 'center'; ctx.fillText('river', 450, 300);
    for (const [x, y] of [[20, 90], [20, 270], [880, 90], [880, 270]]) { ctx.fillStyle = c.ol; ctx.beginPath(); ctx.arc(x, y, 24, 0, Math.PI * 2); ctx.fill(); } // tunnels
  }
  if (lv.stations) for (const [name, [x, y]] of Object.entries(lv.stations)) {
    ctx.fillStyle = c.panel; ctx.strokeStyle = c.ol; ctx.lineWidth = 2.5; ryRound(ctx, x - 50, y + 22, 100, 30, 8); ctx.fill(); ctx.stroke();
    ctx.fillStyle = c.ink; ctx.font = '700 14px Rubik, sans-serif'; ctx.textAlign = 'center'; ctx.fillText(`${name} station`, x, y + 42);
  }
  for (const sec of Object.values(lv.sections)) ryTrack(ctx, sec.pts, c);
  if (lv.id === 'r1') { ctx.strokeStyle = c.ol; ctx.lineWidth = 3; ryStroke(ctx, [[340, 164], [560, 164]]); ryStroke(ctx, [[340, 196], [560, 196]]); } // bridge rails
  ctx.fillStyle = c.muted; ctx.font = '600 12px Rubik, sans-serif'; ctx.textAlign = 'center';
  for (const sec of Object.values(lv.sections)) if (sec.label) { const p = pointAt(sec.pts, 60); ctx.fillText(sec.label, sec.pts.length > 2 && sec.label.startsWith('loop') ? (sec.pts[1][0] + sec.pts[2][0]) / 2 : (sec.pts[0][0] + sec.pts[sec.pts.length - 1][0]) / 2, (sec.label.startsWith('loop') ? (sec.pts[1][1] < 180 ? sec.pts[1][1] - 14 : sec.pts[1][1] + 24) : sec.manual ? p.y + 36 : p.y - 18)); }
  // signals (live level)
  for (const [k, g] of Object.entries(lv.signals || {})) {
    const on = s.signals[k], [x, y] = g.at;
    ctx.strokeStyle = c.ol; ctx.lineWidth = 3; ryStroke(ctx, [[x, y + 14], [x, y + 34]]);
    ctx.fillStyle = c.ol; ryRound(ctx, x - 14, y - 16, 28, 32, 8); ctx.fill();
    ctx.fillStyle = on ? c.good : c.bad; ctx.beginPath(); ctx.arc(x, y, 9, 0, Math.PI * 2); ctx.fill();
    if (ry.phase === 'run' || ry.phase === 'ready') { ctx.fillStyle = c.muted; ctx.font = '600 11px Rubik, sans-serif'; ctx.fillText('tap', x, y + 48); }
  }
  // trains waiting at stations (plan level, before they leave)
  const stuck = new Set(s.deadlock ? s.deadlock.trains : []), cyc = s.deadlock ? s.deadlock.cycle : [];
  const atStation = {};
  for (const tr of s.trains) {
    if (tr.state === 'arrived') continue;
    if (tr.state === 'scheduled') {
      if (lv.kind !== 'plan') continue;
      const st = tr.routeName === 'E' ? 'West' : 'East', n = (atStation[st] = (atStation[st] || 0) + 1) - 1, [sx, sy] = lv.stations[st];
      const x = st === 'West' ? sx - 40 - n * 60 : sx + 40 + n * 60;
      ryTrain(ctx, c, tr, x, sy, st === 'West' ? 0 : Math.PI, stuck.has(tr.id));
      ctx.fillStyle = c.muted; ctx.font = '600 11px IBM Plex Mono, monospace'; ctx.fillText(`${tr.depart} s`, x, sy + 30);
      tr._xy = [x, sy];
      continue;
    }
    // a train waiting at the end of its track is drawn just behind the junction, on its own branch, so waiting trains never overlap
    const stepLen = tr.route[tr.step].len, atEnd = tr.state === 'stopped' && tr.pos >= stepLen - 0.5;
    const p = pointAt(tr.route[tr.step].pts, atEnd ? Math.max(0, stepLen - 38) : tr.pos);
    ryTrain(ctx, c, tr, p.x, p.y, p.angle, stuck.has(tr.id));
    tr._xy = [p.x, p.y];
    if (tr.state === 'moving' && Math.random() < 0.6) ry.smoke.push({ x: p.x + Math.cos(p.angle) * 13, y: p.y + Math.sin(p.angle) * 13 - 14, r: 5, life: 1 });
  }
  // the cycle of waiting, as arrows
  if (cyc.length) {
    ctx.strokeStyle = c.bad; ctx.lineWidth = 3; ctx.setLineDash([7, 6]);
    const byId = Object.fromEntries(s.trains.map((t) => [t.id, t]));
    cyc.forEach((id, k) => { const a = byId[id]._xy, b = byId[cyc[(k + 1) % cyc.length]]._xy; if (a && b) ryArrow(ctx, a, b, c.bad); });
    ctx.setLineDash([]);
  }
  // smoke and sparks
  for (const p of ry.smoke) { p.life -= real * 0.9; p.y -= real * 22; p.r += real * 9; }
  ry.smoke = ry.smoke.filter((p) => p.life > 0).slice(-120);
  for (const p of ry.smoke) { ctx.globalAlpha = Math.max(0, p.life) * 0.6; ctx.fillStyle = c.muted; ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2); ctx.fill(); }
  for (const p of ry.sparks) { p.life -= real * 0.8; p.x += p.vx * real; p.y += p.vy * real; p.vy += 600 * real; }
  ry.sparks = ry.sparks.filter((p) => p.life > 0);
  for (const p of ry.sparks) { ctx.globalAlpha = Math.max(0, p.life); ctx.fillStyle = Math.random() < 0.5 ? c.accent : c.bad; ctx.fillRect(p.x, p.y, 5, 5); }
  ctx.globalAlpha = 1;
  // big messages
  if (s.crash) ryBanner(ctx, c, 'CRASH!', c.bad);
  else if (s.deadlock) ryBanner(ctx, c, 'GRIDLOCK', c.bad);
  else if (ry.phase === 'ready') ryBanner(ctx, c, lv.kind === 'live' ? 'Press Start' : 'Set the timetable, then Go', c.accent, true);
}
function ryArrow(ctx, a, b, col) {
  const dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy) || 1, ux = dx / len, uy = dy / len;
  const s0 = [a[0] + ux * 30, a[1] + uy * 30], e0 = [b[0] - ux * 30, b[1] - uy * 30];
  ryStroke(ctx, [s0, e0]);
  ctx.setLineDash([]); ctx.fillStyle = col; ctx.beginPath(); ctx.moveTo(e0[0], e0[1]); ctx.lineTo(e0[0] - ux * 12 - uy * 7, e0[1] - uy * 12 + ux * 7); ctx.lineTo(e0[0] - ux * 12 + uy * 7, e0[1] - uy * 12 - ux * 7); ctx.closePath(); ctx.fill(); ctx.setLineDash([7, 6]);
}
function ryBanner(ctx, c, text, col, soft) {
  ctx.font = `${soft ? '700 20px Rubik' : '400 44px Bungee'}, sans-serif`; ctx.textAlign = 'center';
  const w = ctx.measureText(text).width + 40, x = RY_W / 2, y = soft ? 36 : 60;
  ctx.fillStyle = c.panel; ctx.strokeStyle = c.ol; ctx.lineWidth = 3; ryRound(ctx, x - w / 2, y - (soft ? 24 : 42), w, soft ? 36 : 56, 12); ctx.fill(); ctx.stroke();
  ctx.fillStyle = col; ctx.fillText(text, x, y + (soft ? 0 : 4));
}

// ------------------------------------------------------------------ input
function rySignal(k) { if (!ry || ry.level.kind !== 'live' || ry.phase === 'over') return; ry.s.signals[k] = !ry.s.signals[k]; updateHud(); }
document.addEventListener('click', (e) => {
  const cv = e.target.closest('#ry-canvas');
  if (cv && ry && ry.level.kind === 'live') {
    const r = cv.getBoundingClientRect(), x = ((e.clientX - r.left) / r.width) * RY_W, y = ((e.clientY - r.top) / r.height) * RY_H;
    for (const [k, g] of Object.entries(ry.level.signals)) if (Math.hypot(x - g.at[0], y - g.at[1]) < 34) rySignal(k);
    return;
  }
  const el = e.target.closest('[data-action]');
  if (!el || el.disabled) return;
  const a = el.dataset.action;
  if (a === 'ry-home') { renderRyMap(); window.scrollTo(0, 0); return; }
  if (a === 'ry-open') { openRy(el.dataset.id); window.scrollTo(0, 0); return; }
  if (!ry) return;
  if (a === 'ry-go') { if (ry.level.kind === 'plan') { ryProgress.plans[ry.level.id] = { ...ry.plan }; saveRy(); ry.s = railInit(ry.level, ry.plan); } ry.phase = 'run'; ry.acc = 0; renderRyPage(); }
  else if (a === 'ry-retry') { ry.s = railInit(ry.level); ry.phase = 'run'; ry.result = null; ry.sparks = []; ry.acc = 0; renderRyPage(); }
  else if (a === 'ry-edit') { ry.s = railInit(ry.level, ry.plan); ry.phase = 'ready'; ry.result = null; ry.sparks = []; renderRyPage(); }
  else if (a === 'ry-dep') { const id = el.dataset.id; ry.plan[id] = Math.max(0, Math.min(ry.level.maxDelay, ry.plan[id] + Number(el.dataset.d))); ry.s = railInit(ry.level, ry.plan); renderRyPage(); }
  else if (a === 'ry-sig') rySignal(el.dataset.k);
});
document.addEventListener('keydown', (e) => {
  if (!ry || ry.level.kind !== 'live' || e.target.closest('input, textarea, select')) return;
  if (e.key === 'a' || e.key === 'A') { e.preventDefault(); rySignal('west'); }
  if (e.key === 'l' || e.key === 'L') { e.preventDefault(); rySignal('east'); }
});
document.addEventListener('visibilitychange', () => { if (document.hidden && ry && ry.phase === 'run') { ry.last = 0; } });
