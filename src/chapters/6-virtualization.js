// Chapter 6 — Virtualization: an operating system running inside another one.
// Scenes: what a VM is, trap-and-emulate, why x86 needed help, two translations, containers vs VMs.
// Activities: two-level address translation, VM or container, VMs sharing a core (steal time).
// Numbers come from src/sim/virt.js, which reuses Chapter 2's translate() and Chapter 1's scheduler
// (tested in test/virt.test.js). Runs in its own block scope (see build.mjs).

function shuffle(arr) { const a = arr.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
const PAGE = 4096;
const G_TABLE = { 2: { frame: 5, valid: true } }, H_TABLE = { 5: { frame: 9, valid: true } };
const T2 = translate2(0x2ABC, PAGE, G_TABLE, H_TABLE); // the worked example in scene 6.4, computed by the tested engine

// ------------------------------------------------------------------ scenes
const SCENES = [
  {
    id: 'what-vm', title: 'One machine, several operating systems',
    steps: [
      'Normally one operating system owns the hardware: the CPU, the memory, the disk.',
      'A hypervisor (also called a virtual machine monitor) slides in underneath. Now it is the only thing that truly owns the hardware.',
      'On top, each virtual machine runs a complete operating system of its own, such as Windows in one and Linux in another, each with its own apps.',
      'Each guest OS believes it has a whole machine to itself. The hypervisor shares out the real CPU time, memory and devices between them, much as an OS shares a machine between processes, one level down.',
    ],
    build(stage) {
      stage.innerHTML = `<div class="v1">
        <div class="v1-guests"><div class="v1-g" data-g="0"><b>Windows</b><span>apps</span></div><div class="v1-g" data-g="1"><b>Linux</b><span>apps</span></div></div>
        <div class="v1-os">One operating system</div>
        <div class="v1-hv">Hypervisor</div>
        <div class="v1-hw">Hardware: CPU, memory, disk</div></div>`;
      const q = (s) => stage.querySelector(s);
      return {
        step(i) {
          stage.classList.toggle('v1-on-hv', i >= 1); stage.classList.toggle('v1-on-g', i >= 2); stage.classList.toggle('v1-share', i >= 3);
          if (i === 1) ping(q('.v1-hv'), 300);
          if (i === 2) { ping(q('[data-g="0"]'), 300); ping(q('[data-g="1"]'), 550); }
          if (i === 3) ping(q('.v1-hv'));
        },
      };
    },
  },
  {
    id: 'trap', title: 'Trap and emulate',
    steps: [
      'The hypervisor runs the guest\'s kernel in user mode. Ordinary instructions, like adding two numbers, run directly on the real CPU at full speed.',
      'When the guest kernel tries something privileged, such as loading a new page table, the CPU refuses, because it is in user mode, and traps to the hypervisor.',
      'The hypervisor does the equivalent work for that VM only. Here it updates the real page table it keeps for VM 1.',
      'Then it returns to the guest, which carries on as if its instruction had simply worked. Popek and Goldberg (1974) showed this works as long as every sensitive instruction traps.',
    ],
    build(stage) {
      stage.innerHTML = `<svg viewBox="0 0 800 320" class="scene-svg" role="img" aria-label="Trap and emulate">
        <rect x="10" y="12" width="780" height="120" rx="10" class="band-user"/><text x="26" y="34" class="l small">USER MODE: the guest, including its kernel</text>
        <rect x="10" y="150" width="780" height="160" rx="10" class="band-kernel"/><text x="26" y="172" class="l small">HYPERVISOR</text>
        <g class="v2-gk"><rect x="40" y="50" width="220" height="64" rx="10"/><text x="150" y="80">Guest kernel (VM 1)</text><text x="150" y="102" class="small">thinks it is in charge</text></g>
        <g class="v2-cpu"><rect x="560" y="50" width="200" height="64" rx="10"/><text x="660" y="88">Real CPU</text></g>
        <g class="v2-hv"><rect x="40" y="200" width="260" height="76" rx="10" class="accent"/><text x="170" y="232">Hypervisor</text><text x="170" y="256" class="small">handles the trap</text></g>
        <g class="v2-pt"><rect x="480" y="200" width="280" height="76" rx="10"/><text x="620" y="232">Real page table for VM 1</text><text x="620" y="256" class="small v2-ptv">unchanged</text></g>
      </svg><div class="token v2-tok" style="left:37.5%;top:25.6%">add</div>`;
      const tok = stage.querySelector('.v2-tok'), q = (s) => stage.querySelector(s);
      let stepId = 0;
      return {
        step(i) {
          const id = ++stepId;
          q('.v2-ptv').textContent = i >= 2 ? 'updated for VM 1' : 'unchanged';
          // tokens park in the gaps between boxes so they never cover a label
          tok.style.opacity = '1';
          if (i === 0) { tok.textContent = 'add'; setStagePos(tok, 300, 82); glide(tok, [500, 82], { delay: 300, onArrive: () => ping(q('.v2-cpu')) }); }
          if (i === 1) { tok.textContent = 'load page table'; setStagePos(tok, 390, 82); glide(tok, [390, 238], { delay: 300, onArrive: () => { if (id === stepId) { q('.v2-gk').classList.add('bad'); ping(q('.v2-hv')); } } }); }
          else q('.v2-gk').classList.remove('bad');
          if (i === 2) { tok.textContent = 'emulate'; setStagePos(tok, 390, 238); glide(tok, [620, 238], { onArrive: () => { if (id !== stepId) return; ping(q('.v2-pt')); tok.style.opacity = '0'; } }); }
          if (i === 3) { tok.textContent = 'return'; setStagePos(tok, 390, 238); glide(tok, [390, 82], { onArrive: () => ping(q('.v2-gk')) }); }
        },
        stop() { stepId++; },
      };
    },
  },
  {
    id: 'x86', title: 'Why x86 needed help',
    steps: [
      'Classic x86 broke the rule: some sensitive instructions did not trap in user mode. For example, POPF run in user mode quietly ignores a change to the interrupt flag instead of trapping, so the hypervisor never finds out.',
      'VMware (1999) worked around it with binary translation: it rewrites the guest kernel\'s problem instructions on the fly into safe ones that call the hypervisor.',
      'Xen (2003) used paravirtualization: the guest kernel is modified to call the hypervisor directly (hypercalls) instead of using those instructions at all.',
      'Then the hardware fixed it: Intel VT-x (2005) and AMD-V (2006) added a separate mode for guests, in which sensitive instructions exit to the hypervisor reliably. Modern hypervisors rely on this.',
    ],
    build(stage) {
      const items = [['The problem', 'POPF does not trap'], ['1999 · VMware', 'binary translation'], ['2003 · Xen', 'paravirtualization'], ['2005–06 · VT-x, AMD-V', 'hardware support']];
      stage.innerHTML = `<div class="v3">${items.map(([a, b], i) => `<div class="v3-step" data-i="${i}"><b>${a}</b><span>${b}</span></div>`).join('<span class="v3-arrow">→</span>')}</div>`;
      return { step(i) { stage.querySelectorAll('.v3-step').forEach((s) => { const n = Number(s.dataset.i); s.classList.toggle('on', n === i); s.classList.toggle('past', n < i); }); ping(stage.querySelector(`.v3-step[data-i="${i}"]`)); } };
    },
  },
  {
    id: 'two-translations', title: 'Two translations',
    steps: [
      `A program inside the VM reads address ${hex(0x2ABC)}. That is a guest virtual address.`,
      `The guest OS's page table maps guest page ${T2.guest.page} to guest frame ${T2.guest.frame}: guest "physical" address ${hex(T2.guest.paddr)}. But that is not real memory; it is the VM's idea of memory.`,
      `The hypervisor's table maps guest frame ${T2.guest.frame} to real frame ${T2.host.frame}: host physical address ${hex(T2.hpa)}. The offset stays the same at every step.`,
      'Modern CPUs walk both tables in hardware (Intel calls it EPT, AMD calls it NPT), and the TLB caches the combined result, so most accesses cost no more than in a normal OS.',
    ],
    build(stage) {
      const addr = (n) => { const h = hex(n).slice(2); return `<span class="x">0x</span><span class="pg">${h.slice(0, -3)}</span><span class="off">${h.slice(-3)}</span>`; };
      stage.innerHTML = `<div class="v4">
        <div class="v4-col"><span class="label">Guest virtual</span><div class="v4-addr mono">${addr(0x2ABC)}</div></div>
        <div class="v4-tab"><span class="label">Guest page table</span><div class="mono small">page ${T2.guest.page} → frame ${T2.guest.frame}</div></div>
        <div class="v4-col"><span class="label">Guest physical</span><div class="v4-addr mono v4-gpa fadein">${addr(T2.guest.paddr)}</div></div>
        <div class="v4-tab v4-tab2"><span class="label">Hypervisor's table</span><div class="mono small">frame ${T2.guest.frame} → frame ${T2.host.frame}</div></div>
        <div class="v4-col"><span class="label">Host physical</span><div class="v4-addr mono v4-hpa fadein">${addr(T2.hpa)}</div></div></div>`;
      const q = (s) => stage.querySelector(s);
      let last = 0;
      return {
        step(i) {
          q('.v4-gpa').classList.toggle('show', i >= 1 && !(i === 1 && last < 1));
          q('.v4-hpa').classList.toggle('show', i >= 2 && !(i === 2 && last < 2));
          if (i === 1 && last < 1) flyChip(stage, `page ${T2.guest.page}`, q('.v4-col .v4-addr .pg'), q('.v4-tab'), { onArrive: () => { ping(q('.v4-tab')); flyChip(stage, `frame ${T2.guest.frame}`, q('.v4-tab'), q('.v4-gpa'), { onArrive: () => q('.v4-gpa').classList.add('show') }); } });
          if (i === 2 && last < 2) flyChip(stage, `frame ${T2.guest.frame}`, q('.v4-gpa'), q('.v4-tab2'), { onArrive: () => { ping(q('.v4-tab2')); flyChip(stage, `frame ${T2.host.frame}`, q('.v4-tab2'), q('.v4-hpa'), { onArrive: () => q('.v4-hpa').classList.add('show') }); } });
          last = i;
        },
      };
    },
  },
  {
    id: 'containers', title: 'Containers are not small VMs',
    steps: [
      'Each virtual machine carries a complete operating system, kernel and all, on top of the hypervisor.',
      'Containers skip that. They are ordinary processes on one shared host kernel, each with its own files and libraries.',
      'The kernel keeps containers apart with namespaces (each sees its own processes, files and network) and cgroups (each gets limited CPU and memory).',
      'So containers start in about the time it takes to start a process and use little memory, but they all share one kernel, and they can only run programs for that kernel. VMs are heavier but isolate more strongly.',
    ],
    build(stage) {
      const vmApp = (n) => `<div class="v5-unit"><span>app ${n}</span><span>libraries</span><span class="v5-k">guest kernel</span></div>`;
      const ctApp = (n) => `<div class="v5-unit"><span>app ${n}</span><span>libraries</span></div>`;
      stage.innerHTML = `<div class="v5">
        <div class="v5-side v5-vm"><span class="label">Virtual machines</span><div class="v5-units">${vmApp(1)}${vmApp(2)}</div><div class="v5-layer">Hypervisor</div><div class="v5-layer hw">Hardware</div></div>
        <div class="v5-side v5-ct"><span class="label">Containers</span><div class="v5-units">${ctApp(1)}${ctApp(2)}</div><div class="v5-layer v5-shared">Host kernel <span class="small">namespaces · cgroups</span></div><div class="v5-layer hw">Hardware</div></div></div>`;
      return {
        step(i) {
          stage.classList.toggle('v5-show-ct', i >= 1); stage.classList.toggle('v5-hl-k', i === 0); stage.classList.toggle('v5-hl-shared', i >= 2);
          if (i === 0) stage.querySelectorAll('.v5-vm .v5-k').forEach((k, n) => ping(k, n * 200));
          if (i === 2) ping(stage.querySelector('.v5-shared'));
        },
      };
    },
  },
];

// ------------------------------------------------------------------ activities
const yesNo = (q, yesTest, yes = 'Yes', no = 'No') => ({ q, options: [{ label: yes, test: yesTest }, { label: no, test: (r) => !yesTest(r) }] });
const DEADLINE = 25, WORK = 10, SLICE = 2;
const KMAX = [1, 2, 3, 4].filter((k) => cloudRun(k, { work: WORK, slice: SLICE }).done <= DEADLINE).pop();
const ACTS = [
  { id: 'v1', title: 'Translate it twice', kind: 'quiz2', situation: 'A program inside a VM reads an address. Translate it through the guest\'s page table, then through the hypervisor\'s table. Pages are 4 KB, so the last 3 hex digits are the offset.', goals: [{ kind: 'score', n: 3, label: 'Get 3 right in a row' }],
    lesson: 'Two lookups, same offset all the way through. A missing guest mapping is the guest OS\'s problem (a normal page fault). A missing hypervisor mapping is the hypervisor\'s, and the guest never even knows it happened.' },
  { id: 'v2', title: 'VM or container?', kind: 'vmquiz', situation: 'For each job, pick the better tool: a virtual machine (its own kernel) or a container (processes on the shared host kernel).', goals: [{ kind: 'score', n: 5, label: 'Get at least 5 of 6 right' }],
    lesson: 'Need a different kernel or a strong wall between strangers? Use a VM. Need fast, light, packaged apps on one OS? Use a container. Many clouds combine them, running containers inside VMs.' },
  { id: 'v3', title: 'Share one core', kind: 'cloud', situation: `A cloud provider puts several VMs on one physical CPU core. The hypervisor gives each VM a ${SLICE}-unit time slice in turn. VM 1 runs a job that needs ${WORK} units of CPU and must finish by t=${DEADLINE}. The other VMs are always busy.`,
    predict: yesNo(`With this many VMs on the core, will VM 1 finish by t=${DEADLINE}?`, (r) => r.done <= DEADLINE),
    goals: [{ kind: 'bracket', label: 'Find the most VMs that still meet the deadline' }], realOS: true,
    lesson: `Every extra VM on the core makes VM 1 wait longer for its turn. That waiting is steal time: VM 1 was ready to run, but the hypervisor was running someone else. Here ${KMAX} VMs fit. Inside a Linux VM you can see steal time as "st" in top, and cloud providers sell "dedicated" instances to avoid it.` },
];

const REAL_OS = [
  ['Type 1 hypervisors', 'Run directly on the hardware: VMware ESXi, Microsoft Hyper-V, Xen, and KVM (built into the Linux kernel). This is what clouds use.'],
  ['Type 2 hypervisors', 'Run as an app on a normal OS: VirtualBox, VMware Workstation and Fusion, Parallels.'],
  ['Containers', 'Docker and Kubernetes run containers using Linux namespaces and cgroups. On Mac and Windows, Docker runs a small Linux VM to provide the Linux kernel those containers need.'],
  ['MicroVMs', 'AWS built Firecracker, a minimal hypervisor that starts a VM in a fraction of a second, to run AWS Lambda functions with VM-strength isolation and nearly container-like speed.'],
  ['Steal time', 'Linux reports steal time as "st" in top and in /proc/stat, so a VM can tell when its hypervisor is giving the CPU to other VMs.'],
];

// ------------------------------------------------------------------ activity state
const S = () => learn.virt;
const act = () => ACTS.find((x) => x.id === S().id);
function newV1() {
  const gFrames = shuffle([...Array(8).keys()]), hFrames = shuffle([...Array(16).keys()]);
  const gInvalid = new Set(shuffle([...Array(6).keys()]).slice(0, 1));
  const guest = {}, host = {};
  for (let p = 0; p < 6; p++) guest[p] = { frame: gFrames[p], valid: !gInvalid.has(p) };
  const hInvalid = new Set(shuffle([...Array(8).keys()]).slice(0, 2));
  for (let f = 0; f < 8; f++) host[f] = { frame: hFrames[f], valid: !hInvalid.has(f) };
  const va = Math.floor(Math.random() * 6) * PAGE + Math.floor(Math.random() * PAGE);
  return { guest, host, va, r: translate2(va, PAGE, guest, host), answered: false };
}
function startVirt(id) {
  learn.virt = { id, right: 0, i: 0, last: null, q: id === 'v1' ? newV1() : null, qs: id === 'v2' ? shuffle(VM_SCENARIOS) : null, vms: 1, prediction: null, tried: new Map(), run: null, timer: null };
}

function renderVirt() {
  const a = act(), idx = ACTS.indexOf(a);
  const steps = { quiz2: ['<b>Read</b> the address and both tables.', '<b>Translate</b> twice, or name the fault.', '<b>Check</b> the worked answer.'], vmquiz: ['<b>Read</b> the job.', '<b>Pick</b> VM or container.', '<b>Learn</b> why.'], cloud: ['<b>Choose</b> how many VMs share the core.', '<b>Predict</b> whether VM 1 makes its deadline.', '<b>Run</b> it and watch the core.', '<b>Adjust</b> until you find the limit.'] }[a.kind];
  $('#main').innerHTML = `
    <div class="level-head">
      <button class="link-btn" data-action="chapter-home">← Chapter 6</button>
      <p class="eyebrow">Try it · step ${idx + 1} of ${ACTS.length}</p>
      <h1>${esc(a.title)}</h1>
      <p class="lede">${esc(a.situation)}</p>
    </div>
    <ol class="how">${steps.map((s) => `<li>${s}</li>`).join('')}</ol>
    <div class="${a.kind === 'cloud' ? 'challenge-grid' : 'single-grid'}">
      ${a.kind === 'cloud' ? '<section class="panel settings" id="virt-side"></section>' : ''}
      <section class="panel laptop-panel">
        <div class="goal-row"><span class="label">Goals</span><ul class="goals">${a.goals.map((g, i) => `<li data-g="${i}"><span class="goal-mark"></span>${esc(g.label)}</li>`).join('')}</ul></div>
        <div id="virt-stage"></div>
        <div id="virt-result"></div>
      </section>
    </div>`;
  ({ quiz2: renderV1, vmquiz: renderV2, cloud: () => { renderSide(); renderCloud(null); } })[a.kind]();
}

const markGoals = (passed) => document.querySelectorAll('.goals li').forEach((li, i) => { li.classList.toggle('pass', passed[i]); li.classList.toggle('fail', !passed[i]); });
function resultBox(a, all, extra, nudge) {
  const next = ACTS[ACTS.indexOf(a) + 1];
  if (all) {
    return `<div class="result-box pass"><h3>Every goal met</h3>${extra}<p>${esc(a.lesson)}</p>
      ${a.realOS ? `<div class="real-os"><span class="label">What real systems do</span>${REAL_OS.map(([k, v]) => `<div><b>${esc(k)}</b><p>${esc(v)}</p></div>`).join('')}</div>` : ''}
      <div class="result-actions">${next ? `<button class="btn" data-action="activity" data-id="${next.id}">Next step: ${esc(next.title)}</button>` : '<button class="btn" data-action="chapter-home">Back to Chapter 6</button><button class="btn ghost" data-action="learn-home">All chapters</button>'}</div></div>`;
  }
  return `<div class="result-box fail">${extra}${nudge ? `<div class="nudge"><span class="label">Try this</span><p>${esc(nudge)}</p></div>` : ''}</div>`;
}

// ---- v1: translate twice
function renderV1() {
  const st = S(), q = st.q, r = q.r;
  const table = (t, label, n, hlKey) => `<div><span class="label">${label}</span><table class="s23-table mono quiz-table">${Array.from({ length: n }, (_, k) => `<tr class="${st.q.answered && k === hlKey ? 'target' : ''}${t[k].valid ? '' : ' inv'}"><td>${k}</td><td>${t[k].valid ? `frame ${hex(t[k].frame, 1)}` : 'not mapped'}</td></tr>`).join('')}</table></div>`;
  $('#virt-stage').innerHTML = `<div class="v-quiz">
    <div><span class="label">Guest virtual address</span><div class="quiz-addr mono">${hex(q.va)}</div><p class="quiet small">Right in a row: <b>${st.right}</b></p></div>
    ${table(q.guest, 'Guest page table (page → guest frame)', 6, r.guest.page)}
    ${table(q.host, 'Hypervisor\'s table (guest frame → real frame)', 8, r.guest.valid ? r.guest.frame : -1)}</div>
    <div class="quiz-answer"><label for="v-ans">Host physical address</label><input id="v-ans" class="mono" placeholder="0x…" ${q.answered ? 'disabled' : ''}>
      <button class="btn" data-action="v-check" ${q.answered ? 'disabled' : ''}>Check</button>
      <button class="btn ghost" data-action="v-gfault" ${q.answered ? 'disabled' : ''}>Guest page fault</button>
      <button class="btn ghost" data-action="v-hfault" ${q.answered ? 'disabled' : ''}>Hypervisor fault</button></div>`;
}
function checkV1(given) {
  const a = act(), st = S(), q = st.q, r = q.r;
  if (q.answered) return;
  let right;
  if (given === 'guest' || given === 'host') right = r.fault === given;
  else {
    if (!/^(0x)?[0-9a-f]+$/i.test(String(given).trim())) { $('#virt-result').innerHTML = '<div class="result-box fail"><p>Enter the address in hex, for example 0x9ABC, or pick one of the fault buttons.</p></div>'; return; }
    right = !r.fault && parseInt(String(given).trim().replace(/^0x/i, ''), 16) === r.hpa;
  }
  q.answered = true; st.right = right ? st.right + 1 : 0; // a streak, so pressing one button every time cannot pass
  const g = r.guest;
  let worked = `${hex(q.va)} → guest page <b>${g.page}</b>, offset <b>${hex(g.offset, 3)}</b>. `;
  if (r.fault === 'guest') worked += `Guest page ${g.page} is not mapped: a <b>guest page fault</b>, handled by the guest OS as usual.`;
  else {
    worked += `Guest page ${g.page} → guest frame <b>${hex(g.frame, 1)}</b>, so the guest physical address is ${hex(g.paddr)}. `;
    worked += r.fault === 'host' ? `The hypervisor has not mapped guest frame ${hex(g.frame, 1)} to real memory: a <b>hypervisor fault</b>. The hypervisor fixes it, and the guest never notices.` : `Guest frame ${hex(g.frame, 1)} → real frame <b>${hex(r.host.frame, 1)}</b>, so the host physical address is <b>${hex(r.hpa)}</b>.`;
  }
  const passed = [st.right >= a.goals[0].n];
  document.querySelectorAll('.goals li').forEach((li, i) => li.classList.toggle('pass', passed[i]));
  if (passed[0]) markLearnDone(a.id);
  renderV1();
  $('#virt-result').innerHTML = `<div class="predict-result ${right ? 'right' : 'wrong'}"><b>${right ? 'Correct.' : 'Not quite.'}</b> ${worked}</div>` + (passed[0] ? resultBox(a, true, '', null) : '<div class="result-actions"><button class="btn" data-action="v-next">Next address</button></div>');
}

// ---- v2: VM or container
function renderV2() {
  const st = S(), q = st.qs[st.i];
  if (!q) {
    const a = act(), passed = [st.right >= a.goals[0].n];
    markGoals(passed); if (passed[0]) markLearnDone(a.id);
    $('#virt-stage').innerHTML = `<div class="hwq"><p class="hwq-op">You got ${st.right} of ${st.qs.length}.</p></div>`;
    $('#virt-result').innerHTML = (st.last || '') + resultBox(a, passed[0], '', passed[0] ? null : 'Ask two questions: does this need its own kernel, and does it need a strong wall between strangers? If either is yes, it is a VM.') + (passed[0] ? '' : '<div class="result-actions"><button class="btn" data-action="v-retry">Try again</button></div>');
    return;
  }
  $('#virt-stage').innerHTML = `<div class="hwq"><span class="label">Job ${st.i + 1} of ${st.qs.length}</span><p class="hwq-op">${esc(q.q)}</p>
    <div class="result-actions"><button class="btn" data-action="v-vm">Virtual machine</button><button class="btn ghost" data-action="v-ct">Container</button></div></div>`;
  $('#virt-result').innerHTML = st.last || '';
}
function answerV2(choice) {
  const st = S(), q = st.qs[st.i], right = choice === q.a;
  if (right) st.right++;
  st.last = `<div class="predict-result ${right ? 'right' : 'wrong'}"><b>${right ? 'Correct.' : 'Not quite.'}</b> ${q.a === 'vm' ? 'Virtual machine.' : 'Container.'} ${esc(q.why)}</div>`;
  st.i++; renderV2();
}

// ---- v3: share one core
function renderSide() {
  const a = act(), st = S();
  $('#virt-side').innerHTML = `
    <div class="step-block"><span class="step-num">1</span><div><h3>What you can change</h3>
      <label class="field-row" for="vset-k">VMs on this core <select id="vset-k">${[1, 2, 3, 4].map((k) => `<option ${st.vms === k ? 'selected' : ''}>${k}</option>`).join('')}</select></label>
      <p class="quiet small">Time slice: ${SLICE} units each, in turn. VM 1's job needs ${WORK} units.</p></div></div>
    <div class="step-block"><span class="step-num">2</span><div><h3>Your prediction</h3><fieldset class="predict"><legend>${esc(a.predict.q)}</legend>
      ${a.predict.options.map((o, i) => `<label class="check" for="vpred-${i}"><input type="radio" name="vpred" id="vpred-${i}" value="${i}" ${st.prediction === i ? 'checked' : ''}> <span>${esc(o.label)}</span></label>`).join('')}</fieldset></div></div>
    <div class="step-block"><span class="step-num">3</span><div><h3>Run</h3><button class="btn" data-action="v-run" ${st.prediction == null ? 'disabled' : ''}>Run it</button>${st.prediction == null ? '<p class="quiet small">Make a prediction first.</p>' : ''}</div></div>`;
}
function renderCloud(run, t) {
  if (!run) { $('#virt-stage').innerHTML = '<p class="quiet small">Choose how many VMs share the core, predict, then run it. You will see which VM the core is running at each moment.</p>'; return; }
  const procs = Array.from({ length: run.vms }, (_, i) => ({ id: `VM ${i + 1}` }));
  const scale = Math.max(DEADLINE + 3, run.done);
  $('#virt-stage').innerHTML = `${ganttHTML(run.gantt.map((row) => row.slice(0, t)), colorMap(procs), scale, { now: t, label: 'Physical core timeline' })}
    <div class="v-dl" style="--x:${(DEADLINE / scale) * 100}%"><span>deadline t=${DEADLINE}</span></div>
    <p class="mem-status">t = ${t} · VM 1 has run <b>${run.gantt[0].slice(0, t).filter((c) => c && c.pid === 'VM 1').length}</b> of ${WORK} units · steal time so far <b>${Math.max(0, t - run.gantt[0].slice(0, t).filter((c) => c && c.pid === 'VM 1').length)}</b></p>`;
}
function runCloud() {
  const st = S();
  const r = cloudRun(st.vms, { work: WORK, slice: SLICE });
  st.tried.set(st.vms, r.done <= DEADLINE);
  st.run = { ...r, prediction: st.prediction }; st.prediction = null; renderSide();
  $('#virt-result').innerHTML = '';
  let t = 0;
  const tick = () => { renderCloud(st.run, t); if (t >= r.done) return finishCloud(); t++; st.timer = setTimeout(tick, 140); };
  tick();
}
function finishCloud() {
  const a = act(), st = S(), r = st.run;
  const found = st.tried.get(KMAX) === true && st.tried.get(KMAX + 1) === false;
  const passed = [found];
  document.querySelectorAll('.goals li').forEach((li, i) => li.classList.toggle('pass', passed[i]));
  if (found) markLearnDone(a.id);
  const o = a.predict.options[r.prediction], right = o.test(r);
  const box = `<div class="predict-result ${right ? 'right' : 'wrong'}"><b>${right ? 'Your prediction was right.' : 'Not what you predicted.'}</b> You said: “${esc(o.label)}”.<br><span class="small">${r.vms} VM${r.vms > 1 ? 's' : ''}: VM 1 finished at <b>t=${r.done}</b> (${r.done <= DEADLINE ? 'in time' : 'too late'}). Steal time: <b>${r.steal}</b> units spent ready but waiting for the core.</span></div>`;
  const hint = !found ? (r.done <= DEADLINE ? `${r.vms} VM${r.vms > 1 ? 's' : ''} met the deadline. Try one more to see whether it still fits.` : `${r.vms} VMs missed the deadline. Try one fewer.`) : '';
  $('#virt-result').innerHTML = box + (found ? resultBox(a, true, '', null) : `<div class="result-box"><p>${esc(hint)}</p></div>`);
}

// ------------------------------------------------------------------ register
registerChapter({
  id: 'virtualization', number: 6, part: 'applied', status: 'ready',
  title: 'Virtualization',
  tagline: 'An operating system running inside another one',
  intro: 'Everything from the earlier chapters happens again one level down. See how a hypervisor pulls it off, then run the numbers yourself.',
  scenes: SCENES,
  activities: ACTS.map((x) => ({ id: x.id, title: x.title })),
  startActivity(id) { startVirt(id); },
  renderActivity() { renderVirt(); },
  stop() { if (learn.virt && learn.virt.timer) clearTimeout(learn.virt.timer); },
  topics: [
    'What a virtual machine is, and what a hypervisor does',
    'Type 1 (bare-metal) vs Type 2 (hosted) hypervisors',
    'Trap-and-emulate, and why early x86 made it hard',
    'Hardware support: Intel VT-x and AMD-V',
    'Virtualizing memory: shadow and nested page tables',
    'Containers vs virtual machines: namespaces and cgroups',
    'The cloud as a scheduler of virtual machines',
  ],
  realWorld: 'Every earlier chapter reappears one level down: the hypervisor schedules virtual CPUs (Processes), translates addresses twice (Memory), emulates disks (Storage), traps privileged instructions (Hardware), and isolates tenants (Security).',
  handles: [
    { type: 'scene', title: 'Shadow page tables', idea: 'Before EPT/NPT, hypervisors kept a combined "shadow" table and had to trap every guest page-table write to keep it in sync. Show why that was slow and how nested paging removed the traps.' },
    { type: 'activity', title: 'Overcommitting memory', idea: 'Give VMs more total RAM than the host has. Show ballooning (a driver inside the guest hands memory back) and page sharing (identical pages stored once). Reuse src/sim/paging.js for the host side.' },
    { type: 'activity', title: 'Live migration', idea: 'Move a running VM to another host: copy memory while it runs, re-copy the pages it dirtied, then pause briefly for the last few. The student tunes rounds versus downtime. Needs a small, tested dirty-page model.' },
    { type: 'engine', title: 'Proportional-share hypervisor scheduling', idea: 'Extend cloudRun in src/sim/virt.js with weights (VM 1 gets twice the share), as in Xen\'s credit scheduler or KVM on Linux\'s fair scheduler. Test that CPU time splits by weight.' },
  ],
});

// ------------------------------------------------------------------ events (only while a Chapter 6 activity is open)
const inVirt = () => learn.chapter === 'virtualization' && learn.mode === 'activity' && learn.virt;
document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-action]');
  if (!el || el.disabled || !inVirt()) return;
  const a = el.dataset.action, st = S();
  if (a === 'v-check') checkV1($('#v-ans').value);
  else if (a === 'v-gfault') checkV1('guest');
  else if (a === 'v-hfault') checkV1('host');
  else if (a === 'v-next') { st.q = newV1(); $('#virt-result').innerHTML = ''; renderV1(); }
  else if (a === 'v-vm') answerV2('vm');
  else if (a === 'v-ct') answerV2('container');
  else if (a === 'v-retry') { startVirt(st.id); renderVirt(); }
  else if (a === 'v-run') { clearTimeout(st.timer); runCloud(); }
});
document.addEventListener('change', (e) => {
  if (!inVirt()) return;
  const st = S();
  if (e.target.name === 'vpred') { st.prediction = Number(e.target.value); renderSide(); }
  if (e.target.id === 'vset-k') { st.vms = Number(e.target.value); st.prediction = null; renderSide(); }
});
document.addEventListener('keydown', (e) => { if (inVirt() && e.key === 'Enter' && e.target.id === 'v-ans') checkV1(e.target.value); });
