// OS Builder: build an operating system part by part, power on a simulated PC, and watch it boot and run tests.
// All rules, boot steps and test numbers live in src/sim/osbuild.js (tested); this file is the workbench UI.
/* global OB_STAGES, OB_SANDBOX, OB_VECTORS, OB_SYSCALLS, OB_LOAD_ADDRS, OB_QUANTA, OB_SCHED, OB_POLICIES, OB_DISK, OB_JOURNAL, OB_SHELL_CMDS, OB_CODE,
   OB_TICK_MS, OB_PAGING_WL, obNewBuild, obReferenceBuild, obRunStage, obSegments, obShell, obShellState, obCompile, $, esc, renderStats */

const OB_KEY = 'osu-os-builder-v1';
const OB_PART_NAMES = { boot: 'Bootloader', irq: 'Interrupts and system calls', mem: 'Memory manager', sched: 'Scheduler', drv: 'Device drivers', fs: 'File system', shell: 'Shell' };
function obLoad() {
  const fresh = { build: obNewBuild(), passed: {}, stage: 0, part: 'boot' };
  try {
    const p = JSON.parse(localStorage.getItem(OB_KEY));
    if (p && p.build) {
      const b = obNewBuild();
      for (const k of Object.keys(b)) b[k] = { ...b[k], ...(p.build[k] || {}) };
      b.irq.vec = { ...obNewBuild().irq.vec, ...(p.build.irq || {}).vec }; b.irq.calls = { ...obNewBuild().irq.calls, ...(p.build.irq || {}).calls };
      b.shell.cmds = { ...obNewBuild().shell.cmds, ...(p.build.shell || {}).cmds };
      return { ...fresh, ...p, build: b };
    }
  } catch (e) { /* storage unavailable */ }
  return fresh;
}
let ob = { ...obLoad(), result: null, shown: 0, timer: null, sh: null, shLines: [], codeErr: {} };
function obSave() { try { localStorage.setItem(OB_KEY, JSON.stringify({ build: ob.build, passed: ob.passed, stage: ob.stage, part: ob.part })); } catch (e) { /* ignore */ } }
function stopOb() { if (ob.timer) clearTimeout(ob.timer); ob.timer = null; stopKl(); }
const OB_LAB = OB_SANDBOX + 1; // the Kernel Lab stop, after the sandbox (src/game-lab.js)
const obPartsDone = () => OB_STAGES.filter((s, i) => ob.passed[i]).length;
const obUnlocked = (i) => i === 0 || (i === OB_LAB ? !!ob.passed[OB_SANDBOX - 1] : !!ob.passed[i - 1]);
const obCodeOpen = (part) => !!ob.passed[OB_STAGES.findIndex((s) => s.part === part)] || ob.stage === OB_SANDBOX;
const obMs = (t) => `${Math.round(t * OB_TICK_MS * 10) / 10} ms`;

// ------------------------------------------------------------------ the page
function renderBuilder() {
  stopOb();
  const st = ob.stage, isSandbox = st === OB_SANDBOX, stage = OB_STAGES[Math.min(st, OB_STAGES.length - 1)];
  const track = [...OB_STAGES, { id: 'sandbox', title: 'Sandbox' }, { id: 'lab', title: 'Kernel Lab' }].map((s, i) => {
    const locked = !obUnlocked(i), done = !!ob.passed[i];
    return `<button class="ob-stop${i === st ? ' on' : ''}${done ? ' done' : ''}" data-action="ob-stage" data-i="${i}" ${locked ? 'disabled' : ''} aria-current="${i === st}">
      <span class="ob-stop-n">${i < OB_SANDBOX ? i + 1 : i === OB_SANDBOX ? '★' : 'C'}</span><span class="ob-stop-t">${esc(s.title)}</span>${done ? '<span class="ob-tick" aria-label="passed">✓</span>' : locked ? `<span class="small quiet">${i === OB_LAB ? 'after stage 7' : 'locked'}</span>` : ''}</button>`;
  }).join('');
  const head = `
    <div class="level-head"><p class="eyebrow">OS Builder</p><h1>Build your own operating system</h1>
      <p class="lede">You are the OS engineer. Add one real part at a time, from the bootloader up to the shell, then power on a virtual PC and watch it boot what you built. When something breaks, the machine shows you exactly where and why.</p></div>
    <nav class="ob-track" aria-label="Build stages">${track}</nav>`;
  if (st === OB_LAB) { $('#main').innerHTML = head + klBodyHTML(); klAfterRender(); return; }
  $('#main').innerHTML = `${head}
    <section class="panel ob-brief">
      <div><p class="label">${isSandbox ? 'Sandbox' : `Stage ${st + 1} of ${OB_STAGES.length}`}</p><h2>${isSandbox ? 'Your whole OS' : esc(stage.title)}</h2>
        <p>${isSandbox ? 'Every part is open and every test from every stage runs, so a change in one part can break another (a regression). Try a different scheduler, take away a handler, or turn off the journal, and see what happens.' : esc(stage.intro)}</p></div>
      <div class="ob-goal"><span class="label">Goal</span><p>${isSandbox ? 'Pass all the tests from all seven stages at once, then explore.' : esc(stage.goal)}</p>
        ${isSandbox ? '<button class="btn ghost small-btn" data-action="ob-reference">Load a working OS to compare</button>' : ''}</div>
    </section>
    <div class="ob-bench">
      <section class="ob-left">
        <div class="panel"><div class="panel-head"><h3>Your OS</h3><span class="small quiet">Click a part to change it</span></div>${obStackHTML()}</div>
        <div class="panel ob-editor" id="ob-editor">${obEditorHTML(ob.part)}</div>
      </section>
      <section class="ob-right">
        <div class="panel ob-machine"><div class="panel-head"><h3>The machine</h3><span class="small quiet mono">CPU · 64 KB RAM · disk · timer · keyboard · screen</span></div>
          <div class="ob-power-row"><button class="btn ob-power" data-action="ob-power">⏻ Power on</button>${ob.timer || (ob.result && ob.shown < ob.result.boot.lines.length) ? '<button class="btn ghost small-btn" data-action="ob-skip">Skip ahead</button>' : ''}</div>
          <div class="ob-screen" id="ob-screen" role="log" aria-live="polite">${obScreenHTML()}</div>
          ${obShellInputHTML()}
        </div>
        <div id="ob-results">${obResultsHTML()}</div>
      </section>
    </div>`;
}

function obStackHTML() {
  const layers = ['shell', 'fs', 'drv', 'sched', 'mem', 'irq', 'boot'];
  const rows = layers.map((part) => {
    const i = OB_STAGES.findIndex((s) => s.part === part), avail = i <= ob.stage, cur = i === ob.stage;
    const blame = ob.result && obBlame() === part;
    return `<button class="ob-layer l-${part}${avail ? '' : ' locked'}${cur ? ' cur' : ''}${ob.part === part ? ' sel' : ''}${blame ? ' blame' : ''}" data-action="ob-part" data-part="${part}" ${avail ? '' : 'disabled'}>
      <span class="ob-layer-name">${esc(OB_PART_NAMES[part])}</span><span class="ob-layer-sum small">${avail ? esc(obSummary(part)) : `Stage ${i + 1}`}</span>${blame ? '<span class="ob-blame-tag">look here</span>' : ''}</button>`;
  });
  return `<div class="ob-stack"><div class="ob-ring small">user mode</div>${rows[0]}<div class="ob-ring small">kernel mode</div>${rows.slice(1).join('')}<div class="ob-hw"><b>Hardware</b> <span class="small">x86-style CPU · 16 frames of 4 KB · BIOS</span></div></div>`;
}

function obSummary(part) {
  const b = ob.build;
  if (part === 'boot') return b.boot.loader === 'none' ? 'empty' : `MBR${b.boot.signature ? '' : ', no signature'}${b.boot.a20 ? ', A20' : ''}${b.boot.pmode ? ', protected mode' : ''}, kernel at ${b.boot.loadAt}`;
  if (part === 'irq') { if (!b.irq.idt) return 'no IDT'; const n = OB_VECTORS.filter((v) => b.irq.vec[v.key]).length, c = OB_SYSCALLS.filter((s) => b.irq.calls[s.key]).length; return `IDT: ${n} of ${OB_VECTORS.length} handlers · ${c} system calls`; }
  if (part === 'mem') return b.mem.mode === 'none' ? 'none (physical addresses)' : `paging · ${OB_POLICIES[b.mem.policy].name} · ${b.mem.maxLoaded} in memory at once`;
  if (part === 'sched') return b.sched.policy === 'none' ? 'none' : `${OB_SCHED[b.sched.policy].name}${b.sched.policy === 'fcfs' ? '' : ` · quantum ${b.sched.quantum * OB_TICK_MS} ms`}${b.sched.policy === 'priority' && b.sched.aging ? ' · aging' : ''}`;
  if (part === 'drv') return [b.drv.console && 'console', b.drv.keyboard && 'keyboard', b.drv.disk !== 'none' && `disk (${OB_DISK[b.drv.disk].name.toLowerCase()})`].filter(Boolean).join(' · ') || 'none';
  if (part === 'fs') return b.fs.type === 'none' ? 'none' : `inode file system · ${OB_JOURNAL[b.fs.journal].name}`;
  if (part === 'shell') return b.shell.installed ? `/bin/sh · ${Object.keys(OB_SHELL_CMDS).filter((c) => b.shell.cmds[c]).length} commands${b.shell.custom.name ? ` + ${b.shell.custom.name}` : ''}` : 'not installed';
  return '';
}

// ------------------------------------------------------------------ part editors
const chk = (id, on, label, note = '') => `<label class="ob-opt"><input type="checkbox" data-ob="${id}" ${on ? 'checked' : ''}><span><b>${label}</b>${note ? `<span class="small quiet"> ${note}</span>` : ''}</span></label>`;
const radio = (name, id, val, on, label, note = '', disabled = false) => `<label class="ob-opt${disabled ? ' off' : ''}"><input type="radio" name="${name}" data-ob="${id}" value="${val}" ${on ? 'checked' : ''} ${disabled ? 'disabled' : ''}><span><b>${label}</b>${note ? `<span class="small quiet"> ${note}</span>` : ''}</span></label>`;

function obEditorHTML(part) {
  const b = ob.build;
  const head = `<div class="panel-head"><h3>${esc(OB_PART_NAMES[part])}</h3></div>`;
  if (part === 'boot') {
    const addrNote = { '0x00000': 'the very bottom of memory', '0x07C00': 'where the BIOS put the boot sector', '0x100000': '1 MB, above the BIOS area' };
    return `${head}<p class="small quiet">The bootloader is the 512 bytes in sector 0 of the disk.</p>
      <div class="ob-opts">${radio('ob-loader', 'boot.loader', 'none', b.boot.loader === 'none', 'Nothing in sector 0')}${radio('ob-loader', 'boot.loader', 'mbr', b.boot.loader === 'mbr', 'MBR bootloader', '512 bytes of 16-bit code')}</div>
      ${b.boot.loader === 'mbr' ? `<div class="ob-opts">${chk('boot.signature', b.boot.signature, 'End the sector with 0x55AA', 'the boot signature')}
        ${chk('boot.a20', b.boot.a20, 'Enable the A20 line', 'lets addresses go past 1 MB')}
        ${chk('boot.pmode', b.boot.pmode, 'Switch to 32-bit protected mode', 'load a GDT, set CR0.PE')}</div>
        <p class="label">Copy the kernel to</p><div class="ob-opts">${OB_LOAD_ADDRS.map((a) => radio('ob-load', 'boot.loadAt', a, b.boot.loadAt === a, a, addrNote[a])).join('')}</div>` : ''}`;
  }
  if (part === 'irq') {
    return `${head}<div class="ob-opts">${chk('irq.idt', b.irq.idt, 'Load an Interrupt Descriptor Table (lidt)', 'the CPU\'s list of handlers, one per vector')}</div>
      ${b.irq.idt ? `<p class="label">Handlers in the IDT</p><div class="ob-opts ob-two">${OB_VECTORS.map((v) => chk(`irq.vec.${v.key}`, b.irq.vec[v.key], `${v.vec} · ${esc(v.name)}`, `when ${esc(v.what)}`)).join('')}</div>` : ''}
      ${b.irq.idt && b.irq.vec.sys ? `<p class="label">System call table (what int 0x80 can do)</p><div class="ob-opts ob-two">${OB_SYSCALLS.map((s) => chk(`irq.calls.${s.key}`, b.irq.calls[s.key], `<span class="mono">${esc(s.sig)}</span>`, esc(s.what))).join('')}</div>` : ''}
      <p class="small quiet">A handler only costs memory, but every handler is code that has to be right. Real kernels fill all 256 entries.</p>`;
  }
  if (part === 'mem') {
    const code = obCodeOpen('mem');
    return `${head}<div class="ob-opts">${radio('ob-mm', 'mem.mode', 'none', b.mem.mode === 'none', 'No memory manager', 'every program sees physical memory')}${radio('ob-mm', 'mem.mode', 'paging', b.mem.mode === 'paging', 'Paging', '4 KB pages, a page table per program, kernel pages marked supervisor-only')}</div>
      ${b.mem.mode === 'paging' ? `<p class="label">When RAM is full, evict</p><div class="ob-opts">${Object.entries(OB_POLICIES).map(([k, p]) => radio('ob-pol', 'mem.policy', k, b.mem.policy === k, p.name, k === 'code' && !code ? 'unlocks when you pass this stage' : p.blurb, k === 'code' && !code)).join('')}</div>
        <label class="ob-row"><span class="label">Programs in memory at once</span><select data-ob="mem.maxLoaded">${[1, 2, 3].map((n) => `<option value="${n}" ${b.mem.maxLoaded === n ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
        <p class="small quiet">Load control: the others wait, swapped out to disk, until one finishes.</p>
        ${b.mem.policy === 'code' ? obCodeHTML('mem') : ''}` : ''}`;
  }
  if (part === 'sched') {
    const code = obCodeOpen('sched'), p = b.sched.policy;
    return `${head}<div class="ob-opts">${Object.entries(OB_SCHED).map(([k, s]) => radio('ob-sch', 'sched.policy', k, p === k, s.name, k === 'code' && !code ? 'unlocks when you pass this stage' : s.blurb, k === 'code' && !code)).join('')}</div>
      ${['rr', 'priority', 'mlfq', 'code'].includes(p) ? `<label class="ob-row"><span class="label">Quantum (time slice)</span><select data-ob="sched.quantum">${OB_QUANTA.map((q) => `<option value="${q}" ${b.sched.quantum === q ? 'selected' : ''}>${q * OB_TICK_MS} ms</option>`).join('')}</select></label>` : ''}
      ${p === 'priority' ? `<div class="ob-opts">${chk('sched.aging', b.sched.aging, 'Aging', 'a waiting program gains one priority level every 10 ms')}</div>` : ''}
      ${p === 'code' ? obCodeHTML('sched') : ''}
      <p class="small quiet">A context switch costs 0.1 ms. Music needs 2 ms of CPU every 10 ms.</p>`;
  }
  if (part === 'drv') {
    return `${head}<div class="ob-opts">${chk('drv.console', b.drv.console, 'Console (screen) driver', 'text, scrolling, a cursor')}${chk('drv.keyboard', b.drv.keyboard, 'Keyboard driver', 'turns IRQ 1 scancodes into characters')}</div>
      <p class="label">Disk driver</p><div class="ob-opts">${Object.entries(OB_DISK).map(([k, d]) => radio('ob-disk', 'drv.disk', k, b.drv.disk === k, d.name, d.blurb)).join('')}</div>
      <p class="small quiet">A disk block takes 1 ms. Interrupt and DMA drivers need the IRQ 14 handler.</p>`;
  }
  if (part === 'fs') {
    return `${head}<div class="ob-opts">${radio('ob-fs', 'fs.type', 'none', b.fs.type === 'none', 'No file system', 'the disk is just numbered blocks')}${radio('ob-fs', 'fs.type', 'inode', b.fs.type === 'inode', 'Inode file system', 'a bitmap of free blocks, an inode per file, directories of names')}</div>
      ${b.fs.type === 'inode' ? `<p class="label">Crash safety</p><div class="ob-opts">${Object.entries(OB_JOURNAL).map(([k, j]) => radio('ob-j', 'fs.journal', k, b.fs.journal === k, j.name, j.blurb)).join('')}</div>` : ''}`;
  }
  if (part === 'shell') {
    const code = obCodeOpen('shell');
    return `${head}<div class="ob-opts">${chk('shell.installed', b.shell.installed, 'Install /bin/sh', 'the first program the kernel starts')}</div>
      ${b.shell.installed ? `<p class="label">Built-in commands</p><div class="ob-opts ob-two">${Object.entries(OB_SHELL_CMDS).map(([k, c]) => chk(`shell.cmds.${k}`, b.shell.cmds[k], `<span class="mono">${esc(c.use)}</span>`, `${esc(c.what)} · uses ${c.needs.map((n) => `${n}()`).join(', ')}`)).join('')}</div>
        <p class="label">Your own command</p>${code ? `<label class="ob-row"><span class="small">Name</span><input data-ob="shell.custom.name" value="${esc(b.shell.custom.name)}" maxlength="12" placeholder="e.g. hello" spellcheck="false"></label>${obCodeHTML('shell')}` : '<p class="small quiet">Unlocks when you pass this stage.</p>'}` : ''}`;
  }
  return head;
}

function obCodeSrc(part) { const b = ob.build; return (part === 'shell' ? b.shell.custom.code : b[part].code) || OB_CODE[part].starter; }
function obCodeHTML(part) {
  return `<div class="ob-code"><label class="label" for="ob-code-${part}">Your code (JavaScript)</label>
    <textarea id="ob-code-${part}" class="ob-codebox" data-ob-code="${part}" spellcheck="false" rows="12">${esc(obCodeSrc(part))}</textarea>
    <div class="result-actions"><button class="btn ghost small-btn" data-action="ob-code-reset" data-part="${part}">Reset to starter</button></div>
    ${ob.codeErr[part] ? `<p class="ob-err small" role="alert">${esc(ob.codeErr[part])}</p>` : ''}</div>`;
}

function obSet(path, value) {
  const keys = path.split('.'); let o = ob.build;
  for (const k of keys.slice(0, -1)) o = o[k];
  o[keys.at(-1)] = value;
}

// ------------------------------------------------------------------ power on
const OB_WORKER_SRC = `onmessage = (e) => { const { src, fn, args } = e.data; try { const f = new Function("'use strict';" + src + ";return " + fn + ";")();
  const stub = { print() {}, files() { return ['readme.txt']; }, read() { return 'x'; }, write() {}, procs() { return [{ pid: 1, name: 'sh' }]; }, spawn() { return 2; } };
  f(...(args || [[], stub])); postMessage({ ok: true }); } catch (err) { postMessage({ ok: false, msg: String(err && err.message || err) }); } };`;

/** Compile the player's code and make sure it returns at all (in a worker, so an endless loop cannot freeze the page). */
function obCheckCode(part) {
  return new Promise((resolve) => {
    let fn;
    try { fn = obCompile(part, obCodeSrc(part)); } catch (e) { resolve({ err: `Your code does not compile: ${e.message}` }); return; }
    let w;
    try { w = new Worker(URL.createObjectURL(new Blob([OB_WORKER_SRC], { type: 'text/javascript' }))); } catch (e) { resolve({ fn }); return; } // no workers here: trust it
    const timer = setTimeout(() => { w.terminate(); resolve({ err: `Your ${OB_CODE[part].fn}() did not return within a second. Is there a loop that never ends?` }); }, 1000);
    w.onmessage = (e) => { clearTimeout(timer); w.terminate(); resolve(e.data.ok ? { fn } : { err: `Your ${OB_CODE[part].fn}() threw an error on a test call: ${e.data.msg}` }); };
    w.postMessage({ src: obCodeSrc(part), fn: OB_CODE[part].fn, args: OB_CODE[part].sample ? OB_CODE[part].sample() : null });
  });
}

async function obPower() {
  stopOb();
  const fns = {}; ob.codeErr = {};
  const b = ob.build, upTo = Math.min(ob.stage, OB_STAGES.length - 1);
  const want = [];
  if (b.sched.policy === 'code' && upTo >= 3) want.push(['sched', 'pickNext']);
  if (b.mem.mode === 'paging' && b.mem.policy === 'code' && upTo >= 2) want.push(['mem', 'chooseVictim']);
  if (b.shell.installed && b.shell.custom.name && upTo >= 6 && obCodeOpen('shell')) want.push(['shell', 'shellCmd']);
  for (const [part, key] of want) {
    const r = await obCheckCode(part);
    if (r.err) { ob.codeErr[part] = r.err; ob.part = part; ob.result = null; renderBuilder(); return; }
    fns[key] = r.fn;
  }
  ob.fns = fns;
  ob.result = obRunStage(b, ob.stage, fns);
  ob.shown = 0; ob.sh = null; ob.shLines = [];
  const newly = ob.result.pass && !ob.passed[ob.stage];
  if (ob.result.pass) { ob.passed[ob.stage] = true; obSave(); renderStats(); }
  ob.newly = newly;
  const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduce) ob.shown = ob.result.boot.lines.length;
  obTick();
}
function obTick() {
  ob.timer = null;
  const lines = ob.result.boot.lines;
  if (ob.shown < lines.length) ob.shown++;
  const more = ob.shown < lines.length;
  if (!more && ob.result.boot.ok && ob.stage >= 6 && !ob.sh) ob.sh = obShellState();
  if (more && ob.shown > 1) { const s = $('#ob-screen'); if (s) s.innerHTML = obScreenHTML(); } // only the screen changes mid-boot
  else renderBuilder(); // renderBuilder cancels timers, so the next tick is scheduled after it
  const s = $('#ob-screen'); if (s) s.scrollTop = s.scrollHeight;
  if (more) ob.timer = setTimeout(obTick, lines[ob.shown - 1].kind === 'bios' ? 140 : 90);
}
function obSkip() { stopOb(); if (ob.result) ob.shown = ob.result.boot.lines.length; obTick(); }

function obScreenHTML() {
  if (!ob.result) return '<p class="ob-off">Machine off. Choose your parts, then press Power on.</p>';
  const lines = ob.result.boot.lines.slice(0, ob.shown).map((l) => `<div class="ob-l ${l.kind}">${esc(l.text)}</div>`).join('');
  const sh = ob.shLines.map((l) => `<div class="ob-l ${l.kind}">${esc(l.text)}</div>`).join('');
  return lines + sh;
}
function obShellInputHTML() {
  if (!ob.sh || ob.timer) return '';
  return `<form class="ob-shell" data-ob-shell><label class="mono" for="ob-sh-in">sh$</label><input id="ob-sh-in" autocomplete="off" spellcheck="false" placeholder="try: help, ls, cat readme.txt, run music, ps"><button class="btn small-btn">Enter</button></form>`;
}
function obShellRun(line) {
  ob.shLines.push({ kind: 'cmd', text: `sh$ ${line}` });
  const r = obShell(ob.build, ob.sh, line, ob.fns && ob.fns.shellCmd);
  r.out.forEach((t) => ob.shLines.push({ kind: r.ok ? 'out' : 'err', text: t }));
  ob.shLines = ob.shLines.slice(-60);
  const s = $('#ob-screen'); if (s) { s.innerHTML = obScreenHTML(); s.scrollTop = s.scrollHeight; }
}

/** The part to blame for the first failure, if any. */
function obBlame() {
  const r = ob.result;
  if (!r || ob.shown < r.boot.lines.length) return null;
  if (!r.boot.ok) return r.boot.fail.part;
  for (const t of r.tests) for (const c of t.checks) if (!c.pass && c.part) return c.part;
  return null;
}

// ------------------------------------------------------------------ results
function obResultsHTML() {
  const r = ob.result;
  if (!r || ob.timer || ob.shown < r.boot.lines.length) return '';
  if (!r.boot.ok) {
    const f = r.boot.fail;
    return `<section class="panel ob-fail"><p class="label">Boot failed</p><h3>${esc(f.title)}</h3><p>${esc(f.why)}</p>
      <div class="result-actions"><button class="btn" data-action="ob-part" data-part="${f.part}">Fix it: ${esc(OB_PART_NAMES[f.part])}</button></div></section>`;
  }
  const blame = obBlame();
  const isSandbox = ob.stage === OB_SANDBOX, next = ob.stage + 1;
  const head = r.pass
    ? `<section class="panel ob-pass"><p class="label">${isSandbox ? 'Every test from every stage' : 'Stage passed'}</p><h3>${isSandbox ? 'Your OS passes everything.' : `${esc(OB_PART_NAMES[OB_STAGES[ob.stage].part])} works.`}</h3>
        ${!isSandbox && obCodeOpen(OB_STAGES[ob.stage].part) && OB_CODE[OB_STAGES[ob.stage].part] && ob.newly ? `<p>Unlocked: write this part yourself in JavaScript (choose <b>My code</b>).</p>` : ''}
        <div class="result-actions">${!isSandbox ? `<button class="btn" data-action="ob-stage" data-i="${next}">${next === OB_SANDBOX ? 'Open the sandbox' : `Next: ${esc(OB_STAGES[next].title)}`}</button>` : ''}</div></section>`
    : `<section class="panel ob-fail"><p class="label">Booted, but not every test passed</p><h3>Look at: ${esc(OB_PART_NAMES[blame] || 'the tests below')}</h3>
        ${blame ? `<div class="result-actions"><button class="btn" data-action="ob-part" data-part="${blame}">Open ${esc(OB_PART_NAMES[blame])}</button></div>` : ''}</section>`;
  const tests = r.tests.map((t) => `<section class="panel ob-test"><div class="panel-head"><h3>${isSandbox ? `<span class="kind-tag">${esc(OB_STAGES[t.stage].title)}</span> ` : ''}${esc(t.title)}</h3></div>
    ${obVizHTML(t)}
    <ul class="ob-checks">${t.checks.map((c) => `<li class="${c.pass ? 'ok' : 'no'}"><span class="ob-mark" aria-label="${c.pass ? 'pass' : 'fail'}">${c.pass ? '✓' : '✗'}</span><div><b>${esc(c.text)}</b><p class="small">${esc(c.detail || '')}</p></div></li>`).join('')}</ul></section>`).join('');
  return head + tests;
}

const OB_COLORS = { music: 'var(--p5)', editor: 'var(--p0)', compiler: 'var(--p1)', compiler2: 'var(--p4)', backup: 'var(--p3)', copy: 'var(--p6)', irq: 'var(--ink)', switch: 'var(--muted)' };
function obVizHTML(t) {
  const v = t.viz;
  if (!v) return '';
  if (v.type === 'timeline') {
    const run = v.run, segs = obSegments(run.segs), T = run.ticks;
    const names = [...run.procs.map((p) => p.name), ...(segs.some((s) => s.name === 'irq') ? ['irq'] : []), 'switch'];
    const label = { irq: 'interrupts', switch: 'switching' };
    const H = 20, W = 1000, top = 4;
    const rows = names.map((n, i) => {
      const y = top + i * (H + 6);
      const rects = segs.filter((s) => s.name === n).map((s) => `<rect x="${(s.start / T) * W}" y="${y}" width="${Math.max(0.6, ((s.end - s.start) / T) * W)}" height="${H}" fill="${OB_COLORS[n] || 'var(--p2)'}"/>`).join('');
      const p = run.procs.find((x) => x.name === n);
      const marks = p && p.glitchAt ? p.glitchAt.map((g) => `<rect x="${(g / T) * W - 1.5}" y="${y + H - 7}" width="3" height="7" fill="var(--bad)"/>`).join('') : '';
      const keys = p && p.keys ? p.keys.map((k) => `<line x1="${(k / T) * W}" x2="${(k / T) * W}" y1="${y - 2}" y2="${y + H + 2}" stroke="var(--ink)" stroke-width="1.5" stroke-dasharray="2 2"/>`).join('') : '';
      return `<g><rect x="0" y="${y}" width="${W}" height="${H}" fill="var(--surface-2)"/>${rects}${keys}${marks}</g>`;
    }).join('');
    const h = top + names.length * (H + 6);
    const lab = names.map((n, i) => `<span style="height:${H + 6}px">${esc(label[n] || n)}</span>`).join('');
    const crash = run.crash ? `<p class="ob-err small">Machine went down at ${obMs(run.crash.t)}.</p>` : '';
    return `<div class="ob-tl"><div class="ob-tl-lab small mono" style="padding-top:${top}px">${lab}</div><svg viewBox="0 0 ${W} ${h}" preserveAspectRatio="none" style="height:${h}px" role="img" aria-label="Who had the CPU, over ${obMs(T)}">${rows}</svg></div>
      <div class="ob-tl-axis small mono"><span>0</span><span>${obMs(T / 2)}</span><span>${obMs(T)}</span></div>
      <p class="small quiet">Colored = has the CPU. ${run.procs.some((p) => p.keys) ? 'Dashed lines = key presses. ' : ''}${run.procs.some((p) => p.glitchAt && p.glitchAt.length) ? '<span class="ob-bad">Red marks = the music skipped.</span>' : ''}</p>${crash}`;
  }
  if (v.type === 'paging') {
    const r = v.run, max = Math.max(1, ...r.perTurn.map((x) => x.faults));
    const bars = r.perTurn.slice(0, 120).map((x) => `<span style="height:${Math.max(2, (x.faults / max) * 100)}%;background:${x.name === 'A' ? 'var(--p0)' : x.name === 'B' ? 'var(--p2)' : 'var(--p4)'}" title="${x.name}: ${x.faults} faults"></span>`).join('');
    return `<div class="ob-stats"><div><span class="big">${r.faults}</span><span class="small quiet">page faults</span></div><div><span class="big">${obMs(r.ticks)}</span><span class="small quiet">total time (budget ${obMs(OB_PAGING_WL.budget)})</span></div><div><span class="big">${Math.round((1500 / r.ticks) * 100)}%</span><span class="small quiet">of the time doing real work</span></div></div>
      <p class="label">Page faults in each turn (A, B, C)</p><div class="ob-bars">${bars}</div>`;
  }
  if (v.type === 'fs') {
    const r = v.run;
    const cell = (c) => `<li class="fs-${c.outcome.kind}" title="${esc(c.outcome.text)}"><span class="ob-fs-k">${c.outcome.kind}</span><span class="small">${c.written.length ? `on disk: ${c.written.map((w) => esc(r.labels[w])).join(' → ')}` : 'power cut before any write'}</span></li>`;
    const worst = r.cases.find((c) => c.outcome.kind === 'corrupt') || r.cases.find((c) => c.outcome.kind === 'leak');
    return `<p class="small">Each save writes ${r.writes} blocks${r.groups.length > 1 ? `, in ${r.groups.length} flushed groups` : ', in any order the disk likes'}. Below: every different set of writes that can be on disk when the power goes.</p>
      <div class="ob-stats"><div><span class="big ob-bad">${r.corrupt}</span><span class="small quiet">corrupt</span></div><div><span class="big">${r.leak}</span><span class="small quiet">lost blocks (need fsck)</span></div><div><span class="big">${r.saved + r.clean}</span><span class="small quiet">clean (saved, or not yet)</span></div></div>
      ${worst ? `<p class="small"><b>For example:</b> ${esc(worst.outcome.text)}</p>` : ''}
      <ul class="ob-fs">${r.cases.map(cell).join('')}</ul>`;
  }
  if (v.type === 'events') return `<ol class="ob-evs">${v.evs.map((e) => `<li class="${e.ok ? 'ok' : 'no'}"><b>${esc(e.title)}</b>${e.lines.map((l) => `<div class="small mono">${esc(l)}</div>`).join('')}</li>`).join('')}</ol>`;
  if (v.type === 'lines') return `<div class="ob-mini">${v.lines.map((l) => `<div class="small mono">${esc(l)}</div>`).join('')}</div>`;
  if (v.type === 'terminal') return `<div class="ob-screen ob-mini-screen">${v.lines.map((l) => `<div class="ob-l cmd">sh$ ${esc(l.in)}</div>${l.out.map((o) => `<div class="ob-l ${l.ok ? 'out' : 'err'}">${esc(o)}</div>`).join('')}`).join('')}</div>`;
  return '';
}

// ------------------------------------------------------------------ input
document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-action^="ob-"]');
  if (!el || el.disabled) return;
  const a = el.dataset.action;
  if (a === 'ob-stage') { ob.stage = Number(el.dataset.i); if (ob.stage === OB_LAB) { obSave(); renderBuilder(); window.scrollTo(0, 0); return; } ob.part = OB_STAGES[Math.min(ob.stage, OB_STAGES.length - 1)].part; ob.result = null; obSave(); renderBuilder(); window.scrollTo(0, 0); }
  else if (a === 'ob-part') { ob.part = el.dataset.part; obSave(); renderBuilder(); const ed = $('#ob-editor'); if (ed && window.innerWidth < 900) ed.scrollIntoView({ block: 'start' }); }
  else if (a === 'ob-power') obPower();
  else if (a === 'ob-skip') obSkip();
  else if (a === 'ob-code-reset') { const p = el.dataset.part; if (p === 'shell') ob.build.shell.custom.code = ''; else ob.build[p].code = ''; delete ob.codeErr[p]; obSave(); renderBuilder(); }
  else if (a === 'ob-reference') { ob.build = obReferenceBuild(); ob.result = null; obSave(); renderBuilder(); }
});
document.addEventListener('change', (e) => {
  const el = e.target.closest('[data-ob]');
  if (!el || !$('.ob-bench')) return;
  const path = el.dataset.ob;
  let v = el.type === 'checkbox' ? el.checked : el.value;
  if (path === 'mem.maxLoaded' || path === 'sched.quantum') v = Number(v);
  obSet(path, v);
  ob.result = null; ob.sh = null; ob.shLines = [];
  obSave(); renderBuilder();
});
document.addEventListener('input', (e) => {
  const el = e.target.closest('[data-ob-code]');
  if (!el) return;
  const part = el.dataset.obCode;
  if (part === 'shell') ob.build.shell.custom.code = el.value; else ob.build[part].code = el.value;
  obSave();
});
document.addEventListener('input', (e) => {
  const el = e.target.closest('[data-ob="shell.custom.name"]');
  if (!el) return;
  ob.build.shell.custom.name = el.value.trim().split(/\s+/)[0] || '';
  obSave();
});
document.addEventListener('submit', (e) => {
  const f = e.target.closest('[data-ob-shell]');
  if (!f) return;
  e.preventDefault();
  const inp = f.querySelector('input');
  if (inp.value.trim()) obShellRun(inp.value);
  inp.value = ''; inp.focus();
});
document.addEventListener('keydown', (e) => {
  const ta = e.target.closest && e.target.closest('.ob-codebox');
  if (ta && e.key === 'Tab') { e.preventDefault(); const s = ta.selectionStart; ta.setRangeText('  ', s, ta.selectionEnd, 'end'); ta.dispatchEvent(new Event('input', { bubbles: true })); }
});
