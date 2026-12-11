// Chapter 4 — Hardware: where the OS meets the chips it runs on.
// Scenes: user vs kernel mode, system calls, interrupts, moving data (polling/interrupts/DMA), booting.
// Activities: privileged-or-not quiz, put a system call in order, choose an I/O method, rank latencies.
// Numbers come from src/sim/hw.js (tested in test/hardware.test.js). The I/O activity uses a simplified
// model whose assumptions are shown on screen. Runs in its own block scope (see build.mjs).

const pt = (x, y) => ({ left: `${(x / 800) * 100}%`, top: `${(y / 320) * 100}%` });
const place = (el, x, y, opts) => glide(el, [x, y], opts); // animated move (see glide in learn-core.js)
function shuffle(arr) { const a = arr.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }

// ------------------------------------------------------------------ scenes
const SCENES = [
  {
    id: 'modes', title: 'Two modes, one CPU',
    steps: [
      'The CPU has a mode bit. Ordinary programs like the music player run in user mode.',
      'Some instructions are privileged. If a user-mode program tries one, such as turning off interrupts, the CPU refuses and traps into the kernel, which usually stops the program.',
      'The kernel runs in kernel mode, where everything is allowed: talking to devices, changing page tables, setting the timer.',
      'There are only three ways from user mode into kernel mode: a system call (on purpose), an interrupt (from a device or the timer), or an exception (such as a page fault). Each one lands at an address the kernel chose in advance, never one the program picks.',
    ],
    build(stage) {
      stage.innerHTML = `<svg viewBox="0 0 800 320" class="scene-svg" role="img" aria-label="User mode and kernel mode">
        <rect x="20" y="20" width="760" height="130" rx="8" class="band-user"/><text x="40" y="44" class="l small">USER MODE</text>
        <rect x="20" y="170" width="760" height="130" rx="8" class="band-kernel"/><text x="40" y="194" class="l small">KERNEL MODE</text>
        <g><rect x="80" y="60" width="180" height="64" rx="8"/><text x="170" y="98">Music player</text></g>
        <g class="h41-instr fade"><rect x="300" y="60" width="220" height="64" rx="8"/><text x="410" y="88" class="small">tries: turn off</text><text x="410" y="108" class="small">interrupts</text></g>
        <g class="h41-kernel"><rect x="300" y="210" width="220" height="64" rx="8" class="accent"/><text x="410" y="238">Kernel</text><text x="410" y="260" class="small">devices · page tables · timer</text></g>
        <g class="h41-doors fade"><text x="650" y="200" class="small">ways in:</text><text x="650" y="224" class="small">system call</text><text x="650" y="246" class="small">interrupt</text><text x="650" y="268" class="small">exception</text></g>
        <g class="h41-mode"><rect x="580" y="64" width="160" height="56" rx="28"/><text x="660" y="98" class="h41-mtext">mode: user</text></g>
      </svg><div class="token h41-tok">trap!</div>`;
      const tok = stage.querySelector('.h41-tok');
      return {
        step(i) {
          stage.querySelector('.h41-instr').classList.toggle('show', i === 1);
          stage.querySelector('.h41-instr').classList.toggle('bad', i === 1);
          stage.querySelector('.h41-kernel').classList.toggle('hl', i >= 2);
          stage.querySelector('.h41-doors').classList.toggle('show', i >= 3);
          stage.querySelector('.h41-mtext').textContent = i === 2 ? 'mode: kernel' : 'mode: user';
          stage.querySelector('.h41-mode').classList.toggle('hl', i === 2);
          tok.style.opacity = i === 1 ? '1' : '0';
          // the forbidden instruction bounces off the mode boundary and drops into the kernel
          if (i === 1) { setStagePos(tok, 410, 92); ping(stage.querySelector('.h41-instr')); glide(tok, [[410, 150], [410, 205]], { delay: 350, onArrive: () => ping(stage.querySelector('.h41-kernel')) }); }
        },
      };
    },
  },
  {
    id: 'syscall', title: 'A system call, end to end',
    steps: SYSCALL_STEPS,
    build(stage) {
      const B = { prog: [120, 85], lib: [330, 85], handler: [330, 235], driver: [540, 235], disk: [718, 235] };
      const W = { disk: 140 }; // the disk is hardware: it sits outside the kernel band, inside the frame
      const box = (k, label, sub) => { const w = W[k] || 170; return `<g class="h42-b" data-k="${k}"><rect x="${B[k][0] - w / 2}" y="${B[k][1] - 32}" width="${w}" height="64" rx="8"/><text x="${B[k][0]}" y="${B[k][1] - 4}">${label}</text><text x="${B[k][0]}" y="${B[k][1] + 18}" class="small">${sub}</text></g>`; };
      stage.innerHTML = `<svg viewBox="0 0 800 320" class="scene-svg" role="img" aria-label="The path of a read system call">
        <rect x="10" y="20" width="560" height="130" rx="8" class="band-user"/><text x="24" y="40" class="l small">USER MODE</text>
        <rect x="10" y="170" width="625" height="135" rx="8" class="band-kernel"/><text x="24" y="190" class="l small">KERNEL MODE</text>
        <text x="718" y="190" class="small">HARDWARE</text>
        ${box('prog', 'Program', 'calls read()')}${box('lib', 'C library', 'syscall instruction')}${box('handler', 'Syscall handler', 'checks arguments')}${box('driver', 'Disk driver', 'starts the read')}${box('disk', 'Disk', 'hardware')}
        <text x="120" y="140" class="small h42-state"></text>
      </svg><div class="token h42-tok">read()</div>`;
      const tok = stage.querySelector('.h42-tok');
      const at = [['prog', 'prog'], ['lib', 'lib'], ['handler', 'handler'], ['handler', 'handler'], ['driver', 'disk'], ['disk', 'handler'], ['prog', 'prog']];
      const label = ['read()', 'syscall', 'kernel mode', 'check', 'waiting…', 'interrupt', 'returns'];
      return {
        step(i) {
          const [k, hl] = at[i];
          // the call travels to the next box; that box flashes when it arrives (and the disk, while it works)
          place(tok, B[k][0], B[k][1] + 46, { onArrive: () => { ping(stage.querySelector(`.h42-b[data-k="${k}"]`)); if (hl !== k) ping(stage.querySelector(`.h42-b[data-k="${hl}"]`), 300); } });
          tok.textContent = label[i];
          stage.querySelectorAll('.h42-b').forEach((g) => g.classList.toggle('hl', g.dataset.k === hl || g.dataset.k === k));
          stage.querySelector('.h42-state').textContent = i === 4 || i === 5 ? 'process: blocked (Chapter 1: Waiting)' : '';
        },
      };
    },
  },
  {
    id: 'interrupts', title: 'Interrupts',
    steps: [
      'The CPU runs a program\'s instructions one after another.',
      'You press a key. The keyboard controller raises an interrupt: an electrical signal to the CPU that says "I need attention".',
      'The CPU finishes the instruction it is on, saves where it was, and switches to kernel mode.',
      'It looks up the right handler in the interrupt table, which the kernel filled in at boot, and runs it. The handler reads the key and queues it for the editor, so the editor becomes ready (Chapter 1).',
      'The handler returns, and the CPU restores the saved state. The program carries on as if nothing happened, unless the scheduler decides someone else should run. The timer interrupt works the same way, and it is how Chapter 1\'s scheduler takes the CPU back.',
    ],
    build(stage) {
      const instr = ['load r1, [count]', 'add r1, r1, 1', 'store [count], r1', 'compare r1, 100', 'jump if less'];
      stage.innerHTML = `<svg viewBox="0 0 800 320" class="scene-svg" role="img" aria-label="Handling an interrupt">
        <g><rect x="20" y="20" width="250" height="280" rx="8"/><text x="145" y="46">Program</text>
          ${instr.map((s, i) => `<g class="h43-i" data-i="${i}"><rect x="40" y="${62 + i * 44}" width="210" height="34" rx="4"/><text x="145" y="${84 + i * 44}" class="small mono-t">${s}</text></g>`).join('')}</g>
        <g class="h43-kb"><rect x="620" y="30" width="160" height="64" rx="8"/><text x="700" y="68">Keyboard</text></g>
        <path class="h43-irq fade" d="M620 62 H470"/>
        <g class="h43-tab fade"><rect x="320" y="110" width="250" height="150" rx="8"/><text x="445" y="136" class="small">interrupt table</text>
          ${['timer', 'keyboard', 'disk', 'page fault'].map((s, i) => `<g class="h43-row" data-r="${s}"><rect x="340" y="${148 + i * 26}" width="210" height="22" rx="3"/><text x="445" y="${164 + i * 26}" class="small">${s} → handler</text></g>`).join('')}</g>
        <g class="h43-saved fade"><rect x="600" y="200" width="180" height="70" rx="8"/><text x="690" y="230" class="small">saved: where the</text><text x="690" y="250" class="small">program was</text></g>
      </svg><div class="token h43-tok">IRQ</div>`;
      const tok = stage.querySelector('.h43-tok');
      let timer = null, cur = 0;
      const hlI = (n) => stage.querySelectorAll('.h43-i').forEach((g) => g.classList.toggle('hl', Number(g.dataset.i) === n));
      return {
        step(i) {
          clearInterval(timer);
          stage.querySelector('.h43-irq').classList.toggle('show', i >= 1 && i <= 3);
          stage.querySelector('.h43-kb').classList.toggle('hl', i === 1);
          stage.querySelector('.h43-saved').classList.toggle('show', i >= 2 && i <= 3);
          stage.querySelector('.h43-tab').classList.toggle('show', i === 3);
          stage.querySelector('.h43-row[data-r="keyboard"]').classList.toggle('hl', i === 3);
          tok.style.opacity = i >= 1 && i <= 3 ? '1' : '0';
          if (i === 0 || i === 4) { timer = setInterval(() => { cur = (cur + 1) % 5; hlI(cur); }, 700); hlI(cur); }
          else hlI(2);
          // the interrupt signal races down the wire, the CPU saves its place, then the table points to the handler
          if (i === 1) { setStagePos(tok, 700, 62); ping(stage.querySelector('.h43-kb')); place(tok, 480, 62, { delay: 200 }); }
          if (i === 2) place(tok, 290, 150, { onArrive: () => ping(stage.querySelector('.h43-saved')) });
          if (i === 3) place(tok, 445, 205, { onArrive: () => ping(stage.querySelector('.h43-row[data-r="keyboard"]')) });
        },
        stop() { clearInterval(timer); },
      };
    },
  },
  {
    id: 'moving-data', title: 'Moving data: polling, interrupts, DMA',
    steps: [
      'Polling: the CPU keeps asking the device "done yet?" until it is. Simple, but every question burns CPU time that a real program could have used.',
      'Interrupt-driven I/O: the CPU does other work, and the device interrupts when each piece of data is ready. The CPU then copies that piece into memory itself.',
      'DMA (direct memory access): the CPU tells a DMA controller "copy these blocks into RAM at this address" and goes back to work. The controller moves the data itself and interrupts once, at the very end.',
    ],
    build(stage) {
      stage.innerHTML = `<svg viewBox="0 0 800 320" class="scene-svg" role="img" aria-label="Three ways to move data">
        <g class="h44-cpu"><rect x="40" y="40" width="180" height="80" rx="8"/><text x="130" y="86">CPU</text></g>
        <g><rect x="580" y="40" width="180" height="80" rx="8"/><text x="670" y="86">Disk</text></g>
        <g><rect x="300" y="210" width="200" height="80" rx="8"/><text x="400" y="256">RAM</text></g>
        <g class="h44-dma fade"><rect x="580" y="210" width="180" height="80" rx="8" class="accent"/><text x="670" y="246">DMA</text><text x="670" y="268" class="small">controller</text></g>
        <path class="h44-p ask" d="M220 70 H578"/><path class="h44-p back" d="M578 92 H220"/><path class="h44-p cpu-ram" d="M150 120 L330 208"/><path class="h44-p dma-ram" d="M580 250 H502"/><path class="h44-p disk-dma" d="M670 120 V208"/>
        <text x="400" y="62" class="small h44-label"></text>
      </svg><div class="token h44-tok">data</div>`;
      stage.querySelector('.h44-tok').remove(); // this scene sends a stream of chips instead of one token
      let timers = [], stepId = 0;
      const on = (cls, v) => stage.querySelector(`.h44-p.${cls}`).classList.toggle('on', v);
      const cpu = stage.querySelector('.h44-cpu');
      const ramG = () => stage.querySelectorAll('.scene-svg > g')[2];
      // Each mode loops forever while its step is showing. Chips are short-lived, so loops never pile up.
      const loops = {
        // polling: a stream of "done yet?" questions from the CPU; now and then the data finally comes back
        0: (n) => { flyChip(stage, '?', [230, 70], [570, 70], { duration: 480, onArrive: () => ping(cpu) });
          if (n % 4 === 3) flyChip(stage, 'data', [570, 92], [[240, 92], [400, 210]], { delay: 300, onArrive: () => ping(ramG()) }); },
        // interrupt-driven: each block interrupts the CPU, and the CPU itself carries it to RAM
        1: (n, alive) => { if (n % 3) return; flyChip(stage, 'block', [670, 125], [230, 92], { onArrive: () => { if (!alive()) return; ping(cpu); flyChip(stage, 'block', [220, 110], [400, 210], { delay: 150, onArrive: () => ping(ramG()) }); } }); },
        // DMA: blocks stream through the DMA controller into RAM; the CPU hears about it once, at the end
        2: (n) => { flyChip(stage, 'block', [670, 125], [[670, 225], [505, 250]], { duration: 900, onArrive: () => ping(ramG()) });
          if (n % 6 === 5) flyChip(stage, 'done!', [600, 210], [230, 110], { cls: 'alt', delay: 600, onArrive: () => ping(cpu) }); },
      };
      return {
        step(i) {
          timers.forEach(clearInterval); timers = [];
          const id = ++stepId;
          stage.querySelectorAll('.chip-fly').forEach((c) => c.remove());
          stage.querySelector('.h44-dma').classList.toggle('show', i === 2);
          on('ask', i === 0); on('back', i <= 1); on('cpu-ram', i === 1); on('dma-ram', i === 2); on('disk-dma', i === 2);
          cpu.classList.toggle('bad', i === 0);
          stage.querySelector('.h44-label').textContent = ['"done yet?" "done yet?" "done yet?"', 'interrupt per block', 'one interrupt at the end'][i];
          let n = 0;
          const alive = () => id === stepId;
          const tick = () => { if (alive()) loops[i](n++, alive); };
          tick(); timers.push(setInterval(tick, i === 0 ? 520 : 600));
        },
        stop() { timers.forEach(clearInterval); stepId++; },
      };
    },
  },
  {
    id: 'boot', title: 'From power button to login screen',
    steps: [
      'Power on. The CPU starts running firmware (UEFI on modern PCs) stored on a chip on the motherboard. It checks the hardware and finds a disk to boot from.',
      'The firmware loads a bootloader from that disk, such as GRUB on Linux or the Windows Boot Manager. The bootloader\'s job is to find the kernel and load it into memory.',
      'The kernel takes over. It sets up memory management (Chapter 2), fills in the interrupt table, starts the timer, loads device drivers, and mounts the root file system (Chapter 3).',
      'The kernel starts the first user process (init or systemd on Linux), which starts every other service. Eventually one of them shows the login screen, and you are in user mode for good.',
    ],
    build(stage) {
      const st = [['Firmware', 'UEFI'], ['Bootloader', 'GRUB / Windows Boot Mgr'], ['Kernel', 'memory · interrupts · drivers'], ['First process', 'init / systemd → login']];
      stage.innerHTML = `<div class="boot">${st.map(([a, b], i) => `<div class="boot-step" data-i="${i}"><span class="mono">${i + 1}</span><b>${a}</b><span class="small quiet">${b}</span></div>`).join('<span class="boot-arrow">→</span>')}</div>`;
      return { step(i) { stage.querySelectorAll('.boot-step').forEach((s) => { const n = Number(s.dataset.i); s.classList.toggle('on', n === i); s.classList.toggle('past', n < i); }); } };
    },
  },
];

// ------------------------------------------------------------------ activities
const yesNo = (q, yesTest, yes = 'Yes', no = 'No') => ({ q, options: [{ label: yes, test: yesTest }, { label: no, test: (r) => !yesTest(r) }] });
const METHOD_NAMES = { polling: 'Polling', interrupts: 'Interrupt-driven I/O', dma: 'DMA' };
const ACTS = [
  {
    id: 'h1', title: 'Allowed or privileged?', kind: 'quiz',
    situation: 'A user-mode program tries each of these. Which ones does the CPU allow, and which are kernel-only, where the CPU stops the program and traps into the kernel?',
    goals: [{ kind: 'score', n: 7, label: 'Get at least 7 of 8 right' }],
    lesson: 'Everything that could let one program take over the machine is privileged: devices, the timer, interrupts, page tables, halting. Everything else stays in user mode, and the system-call instruction is the official doorway between the two.',
  },
  {
    id: 'h2', title: 'Put a system call in order', kind: 'order', items: SYSCALL_STEPS,
    situation: 'A program reads a file. Seven things happen between calling read() and getting the data back.',
    goals: [{ kind: 'mistakes', max: 2, label: 'Finish with 2 or fewer mistakes' }],
    lesson: 'A system call is a controlled trip into the kernel and back: arguments in registers, a trap to a fixed handler, checks, the driver, possibly a block while the device works, an interrupt when it finishes, and a return to user mode. If the data is already cached in RAM (Chapter 3), the middle steps are skipped and read() returns almost immediately.',
  },
  {
    id: 'h3', title: 'Don\'t waste the CPU', kind: 'io',
    situation: 'A music app is copying 8 blocks from a disk (one is ready every 10 units) while a game needs 70 units of CPU time. You want both done fast.',
    task: 'Choose how the CPU handles the transfer.',
    predict: yesNo('With this method, will the game finish by t=90?', (r) => r.computeDoneAt <= 90),
    goals: [{ kind: 'compute', max: 90, label: 'Game finishes by t=90' }, { kind: 'transfer', max: 85, label: 'Copy finishes by t=85' }],
    nudge: 'Look at the timeline. Which colors are CPU time spent on the copy rather than on the game? Find the method that hands the copying to dedicated hardware.',
    lesson: 'Polling wasted the CPU on checking. Interrupts freed it to work, but it still copied every block itself, so the cost grew with the size of the transfer. DMA hands the copying to a dedicated controller: the CPU pays a small setup cost and one interrupt, no matter how big the transfer is. That is why disks, network cards and GPUs all use DMA.',
    model: 'Model assumptions: each unit of time the CPU does one thing. Copying a block costs the CPU 2 units, taking an interrupt costs 1, and setting up DMA costs 2. Interrupt work runs before the game. Real costs vary by hardware; the shape of the result does not.',
  },
  {
    id: 'h4', title: 'How far away is the data?', kind: 'order', items: LATENCIES.map((l) => l.label), latency: true,
    situation: 'The CPU can only work on data that has reached it. Click these from fastest to slowest.',
    goals: [{ kind: 'mistakes', max: 1, label: 'Finish with 1 mistake or fewer' }],
    lesson: 'From the L1 cache to RAM to an SSD to a hard drive, each step is roughly 100 to 1,000 times slower than the one before, and a trip across the internet is slower still. That gap is the reason for caches (Chapter 2\'s TLB), for keeping recently used file data in RAM (Chapter 3), and for the OS running other work while a process waits on a disk or the network (Chapter 1).',
    realOS: true,
  },
];

const REAL_OS = [
  ['x86-64 privilege rings', 'x86 CPUs have four rings (0–3), but mainstream operating systems use only ring 0 for the kernel and ring 3 for programs. Hypervisors add another level, covered in the Virtualization chapter.'],
  ['System calls', 'Linux on x86-64 uses the syscall instruction, with the call number in a register; there are a few hundred system calls. On Windows, programs usually call documented APIs, which make the actual system calls underneath.'],
  ['Interrupts at scale', 'Modern devices use message-signaled interrupts (MSI-X), so a fast network card can send interrupts to many CPU cores. Under heavy load, Linux switches network cards from interrupts back to polling (NAPI), because the interrupts themselves become the bottleneck.'],
  ['DMA and the IOMMU', 'Because DMA writes straight into RAM, a buggy or malicious device could overwrite anything. An IOMMU gives devices their own page tables, the same idea as Chapter 2 applied to hardware.'],
  ['Latency numbers', 'The figures in step 4 are orders of magnitude from "Latency numbers every programmer should know" (Jeff Dean and Peter Norvig). Real values differ a lot between machines; the ratios are what matter.'],
];

// ------------------------------------------------------------------ activity state
const S = () => learn.hw;
const act = () => ACTS.find((x) => x.id === S().id);
function startHw(id) {
  const a = ACTS.find((x) => x.id === id);
  learn.hw = { id, prediction: null, run: null, timer: null, method: 'polling', quiz: a.kind === 'quiz' ? { order: shuffle(OPERATIONS), i: 0, right: 0, answers: [] } : null, ord: a.kind === 'order' ? { pool: shuffle(a.items.map((t, i) => ({ t, i }))), done: [], mistakes: 0, last: null } : null };
}

function renderHw() {
  const a = act(), idx = ACTS.indexOf(a);
  const steps = a.kind === 'io'
    ? ['<b>Read</b> the situation and what you can change.', '<b>Predict</b> what will happen.', '<b>Run</b> it and watch the CPU timeline.', '<b>Adjust</b> and run again until every goal is green.']
    : a.kind === 'quiz' ? ['<b>Read</b> the operation.', '<b>Decide</b>: allowed, or kernel only?', '<b>Learn</b> why from the answer.'] : ['<b>Read</b> all the items.', '<b>Click</b> them in order.', '<b>Learn</b> from any mistakes.'];
  $('#main').innerHTML = `
    <div class="level-head">
      <button class="link-btn" data-action="chapter-home">← Chapter 4</button>
      <p class="eyebrow">Try it · step ${idx + 1} of ${ACTS.length}</p>
      <h1>${esc(a.title)}</h1>
      <p class="lede">${esc(a.situation)}</p>
    </div>
    <ol class="how">${steps.map((s) => `<li>${s}</li>`).join('')}</ol>
    <div class="${a.kind === 'io' ? 'challenge-grid' : 'single-grid'}">
      ${a.kind === 'io' ? '<section class="panel settings" id="hw-side"></section>' : ''}
      <section class="panel laptop-panel">
        <div class="goal-row"><span class="label">Goals</span><ul class="goals">${a.goals.map((g, i) => `<li data-g="${i}"><span class="goal-mark"></span>${esc(g.label)}</li>`).join('')}</ul></div>
        <div id="hw-stage"></div>
        <div id="hw-result"></div>
      </section>
    </div>`;
  if (a.kind === 'io') { renderSide(); renderIO(null, 0); }
  if (a.kind === 'quiz') renderQuiz();
  if (a.kind === 'order') renderOrder();
}

function resultBox(a, all, extra, nudge) {
  const next = ACTS[ACTS.indexOf(a) + 1];
  if (all) {
    return `<div class="result-box pass"><h3>Every goal met</h3>${extra}<p>${esc(a.lesson)}</p>
      ${a.realOS ? `<div class="real-os"><span class="label">What real systems do</span>${REAL_OS.map(([k, v]) => `<div><b>${esc(k)}</b><p>${esc(v)}</p></div>`).join('')}</div>` : ''}
      <div class="result-actions">${next ? `<button class="btn" data-action="activity" data-id="${next.id}">Next step: ${esc(next.title)}</button>` : '<button class="btn" data-action="chapter-home">Back to Chapter 4</button><button class="btn ghost" data-action="learn-home">All chapters</button>'}</div></div>`;
  }
  return `<div class="result-box fail">${extra}${nudge ? `<div class="nudge"><span class="label">Try this</span><p>${esc(nudge)}</p></div>` : ''}</div>`;
}
const markGoals = (passed) => document.querySelectorAll('.goals li').forEach((li, i) => { li.classList.toggle('pass', passed[i]); li.classList.toggle('fail', !passed[i]); });

// ---- h1: privileged or not
function renderQuiz() {
  const q = S().quiz;
  if (q.i >= q.order.length) return finishQuiz();
  const op = q.order[q.i];
  $('#hw-stage').innerHTML = `<div class="hwq"><span class="label">Operation ${q.i + 1} of ${q.order.length}</span><p class="hwq-op">${esc(op.label)}</p>
    <div class="result-actions"><button class="btn" data-action="hw-answer" data-v="0">Allowed in user mode</button><button class="btn ghost" data-action="hw-answer" data-v="1">Kernel only</button></div>
    <p class="quiet small">Score so far: ${q.right} of ${q.i}</p></div>`;
  $('#hw-result').innerHTML = q.answers.length ? q.answers[q.answers.length - 1] : '';
}
function answerQuiz(v) {
  const q = S().quiz, op = q.order[q.i];
  const right = (v === 1) === op.privileged;
  if (right) q.right++;
  q.answers.push(`<div class="predict-result ${right ? 'right' : 'wrong'}"><b>${right ? 'Correct.' : 'Not quite.'}</b> "${esc(op.label)}" is <b>${op.privileged ? 'kernel only' : 'allowed in user mode'}</b>. ${esc(op.why)}</div>`);
  q.i++;
  renderQuiz();
}
function finishQuiz() {
  const a = act(), q = S().quiz;
  const passed = [q.right >= a.goals[0].n];
  markGoals(passed);
  if (passed[0]) markLearnDone(a.id);
  $('#hw-stage').innerHTML = `<div class="hwq"><p class="hwq-op">You got ${q.right} of ${q.order.length}.</p></div>`;
  $('#hw-result').innerHTML = q.answers[q.answers.length - 1] + resultBox(a, passed[0], '', null) + (passed[0] ? '' : '<div class="result-actions"><button class="btn" data-action="hw-retry">Try again</button></div><div class="table-wrap"><table class="data"><tr><th>Operation</th><th>Answer</th></tr>' + OPERATIONS.map((o) => `<tr><td>${esc(o.label)}</td><td>${o.privileged ? 'Kernel only' : 'Allowed'}</td></tr>`).join('') + '</table></div>');
}

// ---- h2 and h4: put things in order
function renderOrder() {
  const a = act(), o = S().ord;
  const remaining = o.pool.filter((x) => !o.done.includes(x.i));
  $('#hw-stage').innerHTML = `<div class="order-grid">
    <div><span class="label">${a.latency ? 'Fastest first' : 'In order'}</span><ol class="order-done">${o.done.map((i) => `<li>${esc(a.items[i])}${a.latency ? ` <span class="quiet small mono">${esc(humanTime(LATENCIES[i].ns))}*</span>` : ''}</li>`).join('')}</ol>${a.latency && o.done.length ? '<p class="quiet small">* if reading from the L1 cache took 1 second</p>' : ''}</div>
    <div><span class="label">${remaining.length ? 'Click the next one' : 'Done'}</span><div class="order-pool">${remaining.map((x) => `<button class="order-item${o.last === x.i ? ' shake' : ''}" data-action="hw-pick" data-i="${x.i}">${esc(x.t)}</button>`).join('')}</div>
      <p class="quiet small">Mistakes: <b>${o.mistakes}</b></p></div></div>`;
  o.last = null;
}
function pickOrder(i) {
  const a = act(), o = S().ord;
  if (i === o.done.length) o.done.push(i);
  else { o.mistakes++; o.last = i; }
  renderOrder();
  if (o.done.length === a.items.length) finishOrder();
}
function finishOrder() {
  const a = act(), o = S().ord;
  const passed = [o.mistakes <= a.goals[0].max];
  markGoals(passed);
  if (passed[0]) markLearnDone(a.id);
  const extra = a.latency ? `<p>Scaled so that an L1 cache read takes 1 second: RAM ${humanTime(LATENCIES[1].ns)}, SSD ${humanTime(LATENCIES[2].ns)}, hard drive seek ${humanTime(LATENCIES[3].ns)}, and a round trip across the Atlantic ${humanTime(LATENCIES[4].ns)}. These are rough orders of magnitude; real hardware varies.</p>` : '';
  $('#hw-result').innerHTML = passed[0] ? resultBox(a, true, extra, null) : `<div class="result-box fail"><h3>Done, with ${o.mistakes} mistakes</h3>${extra}<p>Read the finished order on the left, then try again.</p><div class="result-actions"><button class="btn" data-action="hw-retry">Try again</button></div></div>`;
}

// ---- h3: polling vs interrupts vs DMA
const IO_COLORS = { compute: 'var(--good)', poll: 'var(--bad)', copy: 'var(--p4)', isr: 'var(--p3)', setup: 'var(--p0)', idle: 'var(--line)' };
const IO_LABELS = { compute: 'game', poll: 'polling', copy: 'copying', isr: 'interrupt', setup: 'DMA setup', idle: 'idle' };
function renderSide() {
  const a = act(), st = S();
  $('#hw-side').innerHTML = `
    <div class="step-block"><span class="step-num">1</span><div><h3>What you can change</h3><p class="small">${esc(a.task)}</p>
      <label class="field-row" for="hset-method">I/O method <select id="hset-method">${Object.entries(METHOD_NAMES).map(([k, v]) => `<option value="${k}" ${st.method === k ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
      <p class="quiet small">${esc(a.model)}</p></div></div>
    <div class="step-block"><span class="step-num">2</span><div><h3>Your prediction</h3><fieldset class="predict"><legend>${esc(a.predict.q)}</legend>
      ${a.predict.options.map((o, i) => `<label class="check" for="hpred-${i}"><input type="radio" name="hpred" id="hpred-${i}" value="${i}" ${st.prediction === i ? 'checked' : ''}> <span>${esc(o.label)}</span></label>`).join('')}</fieldset></div></div>
    <div class="step-block"><span class="step-num">3</span><div><h3>Run</h3><button class="btn" data-action="hw-run" ${st.prediction == null ? 'disabled' : ''}>Run it</button>${st.prediction == null ? '<p class="quiet small">Make a prediction first.</p>' : ''}</div></div>`;
}
function renderIO(run, t) {
  const p = run ? run.res.params : simulateIO('dma').params;
  const T = run ? run.res.timeline.length : 160;
  const scale = Math.max(T, 160);
  const segs = [];
  if (run) run.res.timeline.slice(0, t).forEach((k, i) => { const l = segs[segs.length - 1]; if (l && l.k === k) l.e = i + 1; else segs.push({ k, s: i, e: i + 1 }); });
  const pct = (x) => `${(x / scale) * 100}%`;
  const ready = Array.from({ length: p.blocks }, (_, k) => (k + 1) * p.blockEvery);
  $('#hw-stage').innerHTML = `<div class="iot">
    <div class="iot-row"><span class="iot-l">Disk</span><div class="iot-track">${ready.map((r) => `<i class="iot-blk${run && r <= t ? ' on' : ''}" style="left:${pct(r)}" title="block ready at t=${r}"></i>`).join('')}</div></div>
    <div class="iot-row"><span class="iot-l">CPU</span><div class="iot-track">${segs.map((s) => `<i class="iot-seg" style="left:${pct(s.s)};width:${pct(s.e - s.s)};background:${IO_COLORS[s.k]}" title="${IO_LABELS[s.k]} t=${s.s}–${s.e}"></i>`).join('')}${run ? `<i class="iot-now" style="left:${pct(t)}"></i>` : ''}</div></div>
    <div class="iot-row"><span class="iot-l"></span><div class="iot-track axis">${[0, 40, 80, 120, 160].filter((x) => x <= scale).map((x) => `<span style="left:${pct(x)}">${x}</span>`).join('')}<i class="iot-deadline" style="left:${pct(90)}" title="game deadline t=90"></i></div></div>
    <div class="iot-legend">${Object.entries(IO_LABELS).map(([k, v]) => `<span><i style="background:${IO_COLORS[k]}"></i>${v}</span>`).join('')}<span><i class="dl"></i>game deadline (t=90)</span></div>
    <p class="mem-status">${run ? `t = ${t} · CPU spent on the game: <b>${run.res.timeline.slice(0, t).filter((k) => k === 'compute').length}</b> of 70 units · CPU spent on I/O: <b>${run.res.timeline.slice(0, t).filter((k) => !['compute', 'idle'].includes(k)).length}</b>` : 'Choose a method, predict, then run it.'}</p>
  </div>`;
}
function runIO() {
  const st = S();
  const res = simulateIO(st.method);
  st.run = { res, method: st.method, prediction: st.prediction }; st.prediction = null; renderSide();
  $('#hw-result').innerHTML = '<div class="play-controls"><button class="btn ghost" data-action="hw-skip">Skip to end</button></div>';
  document.querySelectorAll('.goals li').forEach((li) => li.classList.remove('pass', 'fail'));
  let t = 0;
  const tick = () => { renderIO(st.run, Math.min(t, res.timeline.length)); if (t >= res.timeline.length) return finishIO(); t += 2; st.timer = setTimeout(tick, 60); };
  st.skip = () => { clearTimeout(st.timer); t = res.timeline.length; tick(); };
  tick();
}
function finishIO() {
  const a = act(), st = S(), r = st.run.res;
  const passed = a.goals.map((g) => (g.kind === 'compute' ? r.computeDoneAt <= g.max : r.transferDoneAt <= g.max));
  markGoals(passed);
  const all = passed.every(Boolean);
  if (all) markLearnDone(a.id);
  const o = a.predict.options[st.run.prediction], right = o.test(r);
  const box = `<div class="predict-result ${right ? 'right' : 'wrong'}"><b>${right ? 'Your prediction was right.' : 'Not what you predicted.'}</b> You said: “${esc(o.label)}”.<br><span class="small">${METHOD_NAMES[st.run.method]}: game done at <b>t=${r.computeDoneAt}</b>, copy done at <b>t=${r.transferDoneAt}</b>, CPU time spent on the copy: <b>${r.ioUnits}</b> units.</span></div>`;
  const why = { polling: 'The CPU spent the whole transfer asking the disk whether the next block was ready (red), so the game could not start until the copy was over.', interrupts: 'The game ran while the disk worked, but every block cost an interrupt plus a copy by the CPU: 8 × 3 = 24 units taken from the game.', dma: 'The DMA controller did the copying. The CPU spent 2 units on setup and 1 on the final interrupt, and the game got everything else.' }[st.run.method];
  $('#hw-result').innerHTML = box + resultBox(a, all, `<p>${esc(why)}</p>`, all ? null : a.nudge);
}

// ------------------------------------------------------------------ register
registerChapter({
  id: 'hardware', number: 4, part: 'applied', status: 'ready',
  title: 'Hardware',
  tagline: 'Where the OS meets the chips it runs on',
  intro: 'See how the CPU keeps programs in their place, how they ask the kernel for help, and how data really moves.',
  scenes: SCENES,
  activities: ACTS.map((x) => ({ id: x.id, title: x.title })),
  startActivity(id) { startHw(id); },
  renderActivity() { renderHw(); },
  stop() { if (learn.hw && learn.hw.timer) clearTimeout(learn.hw.timer); },
  topics: [
    'User mode vs kernel mode, and why the CPU enforces it',
    'System calls: how a program asks the kernel for help',
    'Interrupts and traps',
    'I/O: polling vs interrupts vs DMA',
    'Device drivers',
    'The memory hierarchy: registers, caches, RAM, SSD, disk',
    'Booting: from power button to login screen',
  ],
  realWorld: 'This is where Chapter 1\'s timer interrupt, Chapter 2\'s MMU, and Chapter 3\'s disk transfers actually happen.',
  handles: [
    { type: 'scene', title: 'CPU caches and locality', idea: 'Show L1/L2/L3 caches filling with cache lines as a program walks an array by rows vs by columns. Same work, very different speed. Needs a small, tested cache simulator.' },
    { type: 'activity', title: 'When polling wins', idea: 'In the I/O model (src/sim/hw.js), make the device very fast. Interrupt overhead per block then exceeds the wait, and polling wins. That is why Linux NAPI switches to polling under load.' },
    { type: 'scene', title: 'Device drivers', idea: 'Show a driver as a translator between the kernel\'s generic "read block 9" and one device\'s specific registers and commands. Why most kernel code, and most kernel bugs, are drivers.' },
    { type: 'activity', title: 'Multicore and cache coherence', idea: 'Two cores each cache the same variable. One writes, and the other must see it. Animate invalidation messages (MESI-style). Connects to Chapter 1\'s concurrency handles.' },
  ],
});

// ------------------------------------------------------------------ events (only while a Chapter 4 activity is open)
const inHw = () => learn.chapter === 'hardware' && learn.mode === 'activity' && learn.hw;
document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-action]');
  if (!el || el.disabled || !inHw()) return;
  const a = el.dataset.action;
  if (a === 'hw-answer') answerQuiz(Number(el.dataset.v));
  else if (a === 'hw-pick') pickOrder(Number(el.dataset.i));
  else if (a === 'hw-retry') { startHw(S().id); renderHw(); }
  else if (a === 'hw-run') { clearTimeout(S().timer); runIO(); }
  else if (a === 'hw-skip' && S().skip) S().skip();
});
document.addEventListener('change', (e) => {
  if (!inHw() || !e.target.id) return;
  const st = S();
  if (e.target.name === 'hpred') { st.prediction = Number(e.target.value); renderSide(); return; }
  if (e.target.id === 'hset-method') { st.method = e.target.value; st.prediction = null; renderSide(); }
});
