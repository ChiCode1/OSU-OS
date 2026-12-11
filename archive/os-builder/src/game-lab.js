// Kernel Lab (the last stop in OS Builder): a terminal into TeachOS, an editor for user programs and kernel source in
// C, and "Try this" exercises with automatic checks. The kernel, shell and checks live in src/sim/teachos.js (tested);
// the C compiler and machine in src/sim/minic.js (tested). This file is the screen.
/* global TK, TK_EV, TK_PALETTE, TK_FILES, TK_TRIES, TK_KERNEL_FILES, TK_READONLY, tkBoot, tkStep, tkShell, tkBusy, tkHasWork, tkInput, tkScreenOwner, tkMkfs, tkFsck, $, esc, renderBuilder */

// v1 was the earlier, simpler kernel; v2 saved every file. v3 saves only the files you changed or made,
// so updated starter files and kernel sources still reach you.
const KL_KEY = 'osu-os-kernellab-v3';
// TeachOS's disk, saved apart from the source files: only the blocks that are not all zero, as { block: [cells] }.
const KL_DISK_KEY = 'osu-os-kernellab-disk-v1';
function klLoadDisk() {
  try {
    const p = JSON.parse(localStorage.getItem(KL_DISK_KEY));
    if (p && p.blocks) { const d = new Int32Array(TK.FSSIZE * TK.BSIZE); for (const [b, cells] of Object.entries(p.blocks)) d.set(cells.slice(0, TK.BSIZE), Number(b) * TK.BSIZE); return d; }
  } catch (e) { /* storage unavailable or damaged: a fresh disk */ }
  return tkMkfs();
}
function klSaveDisk() {
  const d = kl.disk;
  if (!d) return;
  const blocks = {};
  for (let b = 0; b < TK.FSSIZE; b++) { const blk = d.subarray(b * TK.BSIZE, (b + 1) * TK.BSIZE); if (blk.some((x) => x !== 0)) blocks[b] = Array.from(blk); }
  try { localStorage.setItem(KL_DISK_KEY, JSON.stringify({ blocks })); } catch (e) { /* full or unavailable: the disk lasts until the page closes */ }
  if (kl.m) kl.m.diskDirty = false;
}
const KL_INSNS_PER_FRAME = 120000, KL_FRAME_MS = 40;
const KL_RGB = TK_PALETTE.map((h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)));
function klLoad() {
  try { const p = JSON.parse(localStorage.getItem(KL_KEY)); if (p && p.files) return { files: { ...TK_FILES, ...p.files }, done: p.done || {}, sel: p.sel || TK_TRIES[0].id, editFile: p.editFile || TK_TRIES[0].file }; } catch (e) { /* storage unavailable */ }
  return { files: { ...TK_FILES }, done: {}, sel: TK_TRIES[0].id, editFile: TK_TRIES[0].file };
}
let kl = { ...klLoad(), disk: null, m: null, bootLog: [], booted: null, timer: null, results: {}, revertArm: null, shown: 0, history: [], hpos: 0 };
function klSave() {
  const changed = Object.fromEntries(Object.entries(kl.files).filter(([f, t]) => TK_FILES[f] !== t));
  try { localStorage.setItem(KL_KEY, JSON.stringify({ files: changed, done: kl.done, sel: kl.sel, editFile: kl.editFile })); } catch (e) { /* ignore */ }
}
function stopKl() { if (kl.timer) clearInterval(kl.timer); kl.timer = null; }

function klBoot(freshDisk) {
  if (freshDisk) { kl.disk = tkMkfs(); klSaveDisk(); } else if (!kl.disk) kl.disk = klLoadDisk();
  const b = tkBoot(kl.files, { disk: kl.disk }); // the machine writes this same disk, so files outlive a reboot
  kl.bootLog = b.log; kl.m = b.m || null; kl.bootError = b.error || null;
  kl.booted = Object.fromEntries(TK_KERNEL_FILES.map((f) => [f, kl.files[f]]));
  kl.shown = -1;
}
const klKernelChanged = () => kl.booted && TK_KERNEL_FILES.some((f) => kl.files[f] !== kl.booted[f]);

// ------------------------------------------------------------------ screen
function klBodyHTML() {
  if (!kl.m && !kl.bootError) klBoot();
  const topics = [...new Set(TK_TRIES.map((t) => t.topic))];
  const list = topics.map((tp) => `<p class="label kl-topic">${esc(tp)}</p>${TK_TRIES.filter((t) => t.topic === tp).map((t) => `<button class="kl-try${t.id === kl.sel ? ' on' : ''}${kl.done[t.id] ? ' done' : ''}" data-action="kl-try" data-id="${t.id}"><span>${esc(t.title)}</span>${kl.done[t.id] ? '<span class="ob-tick" aria-label="done">✓</span>' : ''}</button>`).join('')}`).join('');
  const t = TK_TRIES.find((x) => x.id === kl.sel) || TK_TRIES[0];
  const res = kl.results[t.id];
  const doneCount = TK_TRIES.filter((x) => kl.done[x.id]).length;
  return `
    <section class="panel ob-brief">
      <div><p class="label">Kernel Lab</p><h2>Code inside a running kernel</h2>
        <p>TeachOS is a small kernel shaped like MIT's xv6, running on a simulated CPU in this page. Its process table, <span class="mono">fork</span>, <span class="mono">exit</span>, <span class="mono">wait</span>, <span class="mono">sleep</span>, the scheduler loop, the system call table, page tables, the page allocator and a file system on its own disk are C files in <span class="mono">kernel/</span> that you can read and change. Write programs, run them from the shell, change the kernel, and type <span class="mono">reboot</span> to boot your version.</p></div>
      <div class="ob-goal"><span class="label">Progress</span><p>${doneCount} of ${TK_TRIES.length} exercises done</p><p class="small">Real C: pointers, structs, arrays, function pointers, <span class="mono">#include</span>, <span class="mono">#define</span>. Not here: switch, goto, unions, floats. Memory is 32-bit cells, so <span class="mono">sizeof(char)</span> is 1 cell, like <span class="mono">int</span>.</p></div>
    </section>
    <div class="kl-bench">
      <section class="kl-left">
        <div class="panel"><h3>Try this</h3><div class="kl-tries">${list}</div></div>
        <div class="panel kl-card">
          <p class="label">${esc(t.topic)}</p><h3>${esc(t.title)}</h3>
          <p class="kl-goal">${esc(t.goal)}</p>
          <ol class="kl-steps">${t.steps.map((s) => `<li>${klCodeWords(s)}</li>`).join('')}</ol>
          <details><summary>Why it matters</summary><p class="small">${esc(t.why)}</p></details>
          <div class="result-actions"><button class="btn ghost small-btn" data-action="kl-open" data-file="${esc(t.file)}">Open ${esc(t.file)}</button><button class="btn small-btn" data-action="kl-check" data-id="${t.id}">Check my work</button></div>
          ${res ? `<div class="kl-result ${res.pass ? 'ok' : 'no'}" role="status"><b>${res.pass ? '✓ Done.' : '✗ Not yet.'}</b> ${esc(res.detail)}</div>` : ''}
        </div>
      </section>
      <section class="kl-right">
        <div class="panel">
          <div class="panel-head"><h3>Screen</h3><span class="small quiet" id="kl-scr-who"></span></div>
          <canvas id="kl-fb" class="kl-fb" width="${TK.FBW}" height="${TK.FBH}" tabindex="0" aria-label="The machine's screen, ${TK.FBW} by ${TK.FBH} pixels. Click it to send mouse clicks and key presses to the program that is drawing."></canvas>
          <p class="small quiet">Click the screen to give it the keyboard. Programs that draw: <span class="mono">hellogfx</span>, <span class="mono">desktop</span>, <span class="mono">paint</span> (s saves to the disk, l loads), <span class="mono">bounce</span> (library: <span class="mono">user/gfx.h</span>).</p>
        </div>
        <div class="panel">
          <div class="panel-head"><h3>Terminal</h3><span class="small quiet" id="kl-disk">${klDiskText()}</span><div class="result-actions"><button class="btn ghost small-btn" data-action="kl-ctrlc" ${kl.m && tkBusy(kl.m) ? '' : 'disabled'}>Ctrl-C</button><button class="btn ghost small-btn" data-action="kl-reboot">Reboot</button></div></div>
          ${klKernelChanged() ? '<p class="kl-banner small">You changed the kernel source. Type <span class="mono">reboot</span> to run your new kernel.</p>' : ''}
          <div class="ob-screen kl-screen" id="kl-screen" role="log" aria-live="polite" tabindex="0"></div>
          <form class="ob-shell" data-kl-shell><label class="mono" for="kl-in">$</label><input id="kl-in" autocomplete="off" spellcheck="false" placeholder="try: help, ls, echo hi > a.txt, hello"><button class="btn small-btn">Enter</button></form>
        </div>
        <div class="panel">${klEditorHTML()}</div>
      </section>
    </div>`;
}
function klDiskText() {
  if (!kl.disk) return '';
  const f = tkFsck(kl.disk);
  return `Disk: ${f.files} file${f.files === 1 ? '' : 's'}, ${f.freeBlocks} free blocks${f.corrupt.length ? ', fsck finds problems' : ''}. Saved in this browser.`;
}
// Code in step text sits between two spaces on each side; it also ends before " :", " ,", " ." or " ;" (as in "type  ls : ...").
function klCodeWords(s) { return esc(s).replace(/ {2}(\S.*?)(?= {2}| [:,.;](?:\s|$)|$)(?: {2})?/g, (_, code) => ` <span class="mono kl-code">${code.trimEnd()}</span> `); }

function klEditorHTML() {
  const f = kl.editFile;
  const names = Object.keys(kl.files).sort((a, b) => (a.includes('/') - b.includes('/')) || a.localeCompare(b));
  const opts = names.map((n) => `<option value="${esc(n)}" ${n === f ? 'selected' : ''}>${esc(n)}</option>`).join('');
  const ro = TK_READONLY.has(f), isKernel = TK_KERNEL_FILES.includes(f), orig = f in TK_FILES;
  const text = kl.files[f] ?? '';
  const lines = text.split('\n').length;
  return `<div class="panel-head"><h3>Editor</h3><div class="kl-ed-tools"><label class="sr-only" for="kl-file">File</label><select id="kl-file" data-kl-file>${opts}</select>
      ${orig && !ro ? `<button class="btn ghost small-btn" data-action="kl-revert">${kl.revertArm === f ? 'Click again to revert' : 'Revert to original'}</button>` : ''}</div></div>
    <p class="small quiet">${ro ? 'Read-only.' : isKernel ? 'Kernel source: saved as you type; type <span class="mono">reboot</span> in the terminal to run it.' : f.endsWith('.c') ? `Saved as you type. Run it by typing <span class="mono">${esc(f.replace(/\.c$/, ''))}</span> in the terminal.` : 'Saved as you type.'}</p>
    <div class="kl-ed"><pre class="kl-gutter" id="kl-gutter" aria-hidden="true">${Array.from({ length: lines }, (_, i) => i + 1).join('\n')}</pre>
      <textarea id="kl-code" class="ob-codebox kl-code-area" spellcheck="false" ${ro ? 'readonly' : ''} aria-label="Contents of ${esc(f)}" rows="18">${esc(text)}</textarea></div>`;
}

function klScreenText() {
  const boot = kl.bootLog.map((l) => l.text).join('\n');
  return `${boot}\n${kl.m ? kl.m.out : kl.downOut || ''}`;
}
function klPaintScreen(force) {
  const s = $('#kl-screen');
  if (!s) return;
  const len = kl.m ? kl.m.out.length : (kl.downOut || '').length;
  if (!force && len === kl.shown) return;
  kl.shown = len;
  if (kl.m && kl.m.out.length > 40000) kl.m.out = kl.m.out.slice(-30000);
  s.textContent = klScreenText();
  s.scrollTop = s.scrollHeight;
  const busy = kl.m && tkBusy(kl.m);
  const inp = $('#kl-in'), cc = document.querySelector('[data-action="kl-ctrlc"]');
  if (inp) { inp.disabled = !!busy; inp.placeholder = busy ? 'running… (Ctrl-C stops it)' : kl.m && kl.m.panic ? 'kernel panic: type reboot' : 'try: help, ls, echo hi > a.txt, hello'; if (!busy && document.activeElement === document.body) inp.focus({ preventScroll: true }); }
  if (cc) cc.disabled = !busy;
}

/** Called after the Builder draws the Lab: start the clock and fill the screen. */
function klAfterRender() {
  klPaintScreen(true);
  klDrawScreen(true);
  stopKl();
  kl.timer = setInterval(() => {
    const k = kl.m;
    if (!k || k.panic || document.hidden) return;
    if (!tkHasWork(k)) { if (k.diskDirty) { klSaveDisk(); const dk = $('#kl-disk'); if (dk) dk.textContent = klDiskText(); } return; }
    const wasBusy = tkBusy(k);
    tkStep(k, KL_INSNS_PER_FRAME);
    klDrawScreen();
    if (k.diskDirty && Date.now() - (kl.diskSavedAt || 0) > 1000) { kl.diskSavedAt = Date.now(); klSaveDisk(); const dk = $('#kl-disk'); if (dk) dk.textContent = klDiskText(); }
    if (wasBusy && !tkBusy(k)) { kl.shown = -1; const inp = $('#kl-in'); klPaintScreen(); if (inp && document.activeElement !== $('#kl-fb')) inp.focus({ preventScroll: true }); } else klPaintScreen();
  }, KL_FRAME_MS);
}

/** Copy the screen's memory to the canvas, through the 16-color palette. */
function klDrawScreen(force) {
  const c = $('#kl-fb'), m = kl.m;
  if (!c || !m) return;
  if (!force && !m.fbDirty) return;
  m.fbDirty = false;
  const g = c.getContext('2d'), img = g.createImageData(TK.FBW, TK.FBH), d = img.data;
  for (let i = 0; i < TK.FBSIZE; i++) { const rgb = KL_RGB[m.fb[i] & 15]; d[i * 4] = rgb[0]; d[i * 4 + 1] = rgb[1]; d[i * 4 + 2] = rgb[2]; d[i * 4 + 3] = 255; }
  g.putImageData(img, 0, 0);
  const who = $('#kl-scr-who'), owner = tkScreenOwner(m);
  if (who) who.textContent = owner ? `drawn by pid ${owner.pid} ${owner.name}` : 'no program has the screen';
}

// ---- the keyboard and mouse: events go to the machine's input device, which interrupts the kernel
const klMouse = { down: false, x: -1, y: -1 };
function klFbXY(e) {
  const r = $('#kl-fb').getBoundingClientRect();
  return { x: Math.max(0, Math.min(TK.FBW - 1, Math.floor(((e.clientX - r.left) / r.width) * TK.FBW))), y: Math.max(0, Math.min(TK.FBH - 1, Math.floor(((e.clientY - r.top) / r.height) * TK.FBH))) };
}
const KL_KEYS = { Enter: TK_EV.ENTER, Escape: TK_EV.ESC, Backspace: 8, Tab: 9, ArrowUp: TK_EV.UP_ARROW, ArrowDown: TK_EV.DOWN_ARROW, ArrowLeft: TK_EV.LEFT, ArrowRight: TK_EV.RIGHT };
document.addEventListener('pointerdown', (e) => {
  if (e.target.id !== 'kl-fb' || !kl.m) return;
  e.target.focus({ preventScroll: true });
  e.target.setPointerCapture(e.pointerId);
  const p = klFbXY(e); klMouse.down = true; klMouse.x = p.x; klMouse.y = p.y;
  tkInput(kl.m, { type: TK_EV.DOWN, ...p });
});
document.addEventListener('pointermove', (e) => {
  if (e.target.id !== 'kl-fb' || !kl.m || !klMouse.down) return;
  const p = klFbXY(e);
  if (p.x === klMouse.x && p.y === klMouse.y) return;
  klMouse.x = p.x; klMouse.y = p.y;
  tkInput(kl.m, { type: TK_EV.MOVE, ...p });
});
document.addEventListener('pointerup', (e) => {
  if (e.target.id !== 'kl-fb' || !kl.m || !klMouse.down) return;
  klMouse.down = false;
  tkInput(kl.m, { type: TK_EV.UP, ...klFbXY(e) });
});
document.addEventListener('keydown', (e) => {
  if (e.target.id !== 'kl-fb' || !kl.m || e.ctrlKey || e.metaKey || e.altKey) return;
  const key = e.key.length === 1 ? e.key.charCodeAt(0) : KL_KEYS[e.key];
  if (key == null) return;
  e.preventDefault();
  tkInput(kl.m, { type: TK_EV.KEY, key, x: klMouse.x, y: klMouse.y });
});

function klRun(line) {
  const k = kl.m;
  if (!k) {
    if (line.trim() === 'reboot' || line.trim() === 'mkfs') { kl.downOut = ''; klBoot(line.trim() === 'mkfs'); renderBuilder(); return; }
    kl.downOut = `${kl.downOut || ''}$ ${line}\nThe kernel did not boot. Fix the error above, then type reboot.\n`;
    klPaintScreen(true); return;
  }
  k.out += `$ ${line}\n`;
  const r = tkShell(k, line);
  k.out += r.out;
  if (r.clear) k.out = '';
  if (r.edit) { klOpen(r.edit, true); return; }
  if (r.reboot) { klSaveDisk(); klBoot(!!r.mkfs); renderBuilder(); return; }
  if (k.diskDirty) { klSaveDisk(); const dk = $('#kl-disk'); if (dk) dk.textContent = klDiskText(); }
  klPaintScreen(true);
}
function klOpen(file, fromShell) {
  if (!(file in kl.files)) {
    if (file.startsWith('kernel/')) { if (kl.m) { kl.m.out += `edit: ${file}: the kernel's files are ${TK_KERNEL_FILES.join(', ')}\n`; klPaintScreen(true); } return; }
    kl.files[file] = file.endsWith('.c') ? '#include "kernel/types.h"\n#include "user/user.h"\n\nint\nmain(void)\n{\n  printf("hi\\n");\n  exit(0);\n}\n' : '';
  }
  kl.editFile = file; klSave();
  renderBuilder();
  const ta = $('#kl-code'); if (ta && !fromShell) ta.focus({ preventScroll: true });
  if (ta && fromShell) ta.closest('.panel').scrollIntoView({ block: 'nearest' });
}

// ------------------------------------------------------------------ input
document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-action^="kl-"]');
  if (!el || el.disabled) return;
  const a = el.dataset.action;
  if (a === 'kl-try') { const t = TK_TRIES.find((x) => x.id === el.dataset.id); kl.sel = t.id; kl.editFile = t.file; klSave(); renderBuilder(); }
  else if (a === 'kl-open') klOpen(el.dataset.file);
  else if (a === 'kl-check') {
    const t = TK_TRIES.find((x) => x.id === el.dataset.id);
    let r;
    try { r = t.check(kl.files); } catch (err) { r = { pass: false, detail: String(err.message || err) }; }
    kl.results[t.id] = r;
    if (r.pass) kl.done[t.id] = true;
    klSave(); renderBuilder();
  } else if (a === 'kl-reboot') klRun('reboot');
  else if (a === 'kl-ctrlc') { if (kl.m && kl.m.fg) { tkShell(kl.m, `kill ${kl.m.fg}`); kl.m.out += '^C\n'; klPaintScreen(true); } }
  else if (a === 'kl-revert') {
    const f = kl.editFile;
    if (kl.revertArm !== f) { kl.revertArm = f; renderBuilder(); setTimeout(() => { if (kl.revertArm === f) { kl.revertArm = null; if ($('.kl-bench')) renderBuilder(); } }, 4000); return; }
    kl.revertArm = null; kl.files[f] = TK_FILES[f]; klSave(); renderBuilder();
  }
});
document.addEventListener('submit', (e) => {
  const f = e.target.closest('[data-kl-shell]');
  if (!f) return;
  e.preventDefault();
  const inp = f.querySelector('input'), line = inp.value;
  inp.value = '';
  if (line.trim()) { kl.history.push(line); kl.hpos = kl.history.length; }
  klRun(line);
});
document.addEventListener('keydown', (e) => {
  if (e.target.id === 'kl-in' && (e.key === 'ArrowUp' || e.key === 'ArrowDown') && kl.history.length) {
    e.preventDefault();
    kl.hpos = Math.max(0, Math.min(kl.history.length, kl.hpos + (e.key === 'ArrowUp' ? -1 : 1)));
    e.target.value = kl.history[kl.hpos] ?? '';
  } else if (e.target.id === 'kl-in' && e.key === 'c' && e.ctrlKey && kl.m && kl.m.fg) { e.preventDefault(); document.querySelector('[data-action="kl-ctrlc"]')?.click(); }
  else if (e.target.id === 'kl-code' && e.key === 'Tab') { e.preventDefault(); const ta = e.target, s = ta.selectionStart; ta.setRangeText('  ', s, ta.selectionEnd, 'end'); ta.dispatchEvent(new Event('input', { bubbles: true })); }
});
document.addEventListener('input', (e) => {
  if (e.target.id !== 'kl-code') return;
  const f = kl.editFile;
  if (TK_READONLY.has(f)) return;
  const before = klKernelChanged();
  kl.files[f] = e.target.value; klSave();
  const g = $('#kl-gutter'); if (g) { const n = e.target.value.split('\n').length; if (g.textContent.split('\n').length !== n) g.textContent = Array.from({ length: n }, (_, i) => i + 1).join('\n'); }
  if (before !== klKernelChanged()) { const ta = e.target, pos = ta.selectionStart, top = ta.scrollTop; renderBuilder(); const t2 = $('#kl-code'); if (t2) { t2.focus({ preventScroll: true }); t2.setSelectionRange(pos, pos); t2.scrollTop = top; } }
});
document.addEventListener('scroll', (e) => { if (e.target.id === 'kl-code') { const g = $('#kl-gutter'); if (g) g.scrollTop = e.target.scrollTop; } }, true);
document.addEventListener('change', (e) => { if (e.target.matches('[data-kl-file]')) { kl.editFile = e.target.value; klSave(); renderBuilder(); } });
