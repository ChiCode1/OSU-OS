// Chapter 1 — Processes: how one CPU runs many programs.
// Animated scenes (process creation, states, context switch) and the laptop scheduling activity.
// Runs in its own block scope (see build.mjs), so names here cannot clash with other chapters.

// ------------------------------------------------------------------ the laptop workload
// Each app is a real kind of program. Time units stand for a few milliseconds each.
const rep = (pairs, n, last) => { const a = []; for (let i = 0; i < n; i++) a.push(...pairs); a.push(last); return a; };
const LAPTOP_APPS = [
  { id: 'Music', arrival: 0, bursts: rep([1, 3], 10, 1), kind: 'Interactive',
    what: 'Decodes a chunk of audio (1 unit of CPU), hands it to the sound card, then sleeps while it plays (3 units). If it waits more than 1 unit for the CPU after waking, the sound card runs dry and the music skips.' },
  { id: 'Editor', arrival: 2, bursts: rep([1, 5], 6, 1), kind: 'Interactive',
    what: 'Each keystroke wakes it for 1 unit to draw the letter, then it waits for your next keystroke (5 units). Any wait before it draws feels like lag.' },
  { id: 'Compiler', arrival: 1, bursts: [18], kind: 'Batch',
    what: 'Compiles your project: 18 units of pure CPU work in one go. You want it done, but you are not staring at it.' },
  { id: 'Backup', arrival: 0, bursts: [3, 2, 3, 2, 3, 2, 3], kind: 'Background',
    what: 'Compresses files (3 units of CPU) and writes them to disk (2 units of I/O), four times. Nobody is waiting on it.' },
];
const AUDIO_SLACK = 1; // music skips if a burst waits longer than this

// Five small steps. Each adds exactly one new setting. Every outcome below was checked in the engine:
// FCFS skips 2×; RR skips at every quantum (1–6); preemptive priority with Music on top: 0 skips;
// all four priorities: 6 of 256 settings meet all three goals; MLFQ: only a top quantum of 1 meets both goals.
const PRIO_LABELS = { 1: 'Highest', 2: 'High', 3: 'Normal', 4: 'Low' };
const yesNo = (q, yesTest, yes = 'Yes', no = 'No') => ({ q, options: [{ label: yes, test: yesTest }, { label: no, test: (a) => !yesTest(a) }] });
const CHALLENGES = [
  {
    id: 'c1', title: 'See the problem', alg: 'fcfs', knob: null,
    situation: 'Your laptop is playing music while a big compile and a backup run. Right now it uses first-come, first-served (FCFS): whoever is first in line gets the CPU and keeps it until it stops on its own.',
    task: 'Nothing to change yet. Predict what will happen, then run it and watch the music player.',
    predict: yesNo('Will the music skip?', (a) => a.value.glitches > 0, 'Yes, something will hog the CPU while Music waits', 'No, Music only needs 1 unit at a time, so it will fit in'),
    goals: [{ kind: 'runs', n: 1, label: 'Run it once and watch' }],
    lesson: 'The takeaway: a scheduler that never interrupts lets one long job block everything behind it, even a program that needs only 1 unit. Next: what if programs took turns?',
  },
  {
    id: 'c2', title: 'Take turns', alg: 'rr', knob: 'quantum',
    situation: 'Round Robin makes programs take turns. Each one runs for at most one quantum (a fixed number of units), then goes to the back of the line.',
    task: 'Choose the quantum, predict, and run. Try at least two different sizes and see whether any of them saves the music.',
    predict: yesNo('With this quantum, will the music skip?', (a) => a.value.glitches > 0),
    goals: [{ kind: 'tries', n: 2, label: 'Try at least two quantum sizes' }],
    lesson: 'Every quantum size skipped, even 1. With four programs in line, Music can land behind three others each time it wakes up. Taking turns is fair, but fair is not the same as fast. Music needs to cut in line.',
  },
  {
    id: 'c3', title: 'Let the music cut in line', alg: 'priority-p', knob: 'musicPriority',
    situation: 'Now each program has a priority, and the scheduler is preemptive: when a higher-priority program becomes ready, it immediately takes the CPU from a lower-priority one.',
    task: 'Set Music\'s priority so that it never skips. The other programs stay at Normal.',
    predict: yesNo('With this priority, will the music skip?', (a) => a.value.glitches > 0),
    goals: [{ kind: 'glitches', max: 0, label: 'Music never skips' }],
    nudge: 'Music has to outrank whatever might be holding the CPU when it wakes up. Equal priority means it waits its turn. Make it higher than Normal.',
    lesson: 'Priority plus preemption works. As soon as Music wakes up, it takes the CPU, runs its 1 unit, and goes back to sleep. It barely costs anyone else anything because it needs so little CPU. But look at the editor and the compile. They are not in great shape yet.',
  },
  {
    id: 'c4', title: 'Everyone wants something', alg: 'priority-p', knob: 'priorities',
    situation: 'You are typing notes while the music plays, and the compile has to be done by t=40 for your demo. The backup can take as long as it likes.',
    task: 'Set all four priorities to meet all three goals. Hint: think about who you, the person at the laptop, are actually waiting on.',
    predict: yesNo('With these priorities, will the compile finish by t=40?', (a) => a.value.compile <= 40),
    goals: [{ kind: 'glitches', max: 0, label: 'Music never skips' }, { kind: 'lag', max: 2, label: 'Typing lag of 2 units or less' }, { kind: 'compile', max: 40, label: 'Compile finishes by t=40' }],
    nudges: {
      glitches: 'Music must still outrank everything that could be running when it wakes up.',
      lag: 'The editor is interactive too: you wait on every keystroke. It needs to rank as high as the things you hear.',
      compile: 'Something nobody is waiting on is getting the CPU ahead of the compile. Which program is that? Rank it below the compiler.',
    },
    lesson: 'You ranked programs by how directly a person is waiting on them: what you hear and type first, then work you asked for, then background chores. Preemption makes the ranking take effect instantly. The backup finished last, and that is fine because nobody was waiting on it.',
    realOS: true,
  },
  {
    id: 'c5', title: 'When the OS is not told', alg: 'mlfq', knob: 'mlfqTop',
    situation: 'Programs do not always tell the OS how important they are. A Multilevel Feedback Queue (MLFQ) watches how they behave instead. Every program starts in the top queue. If it uses its whole turn there, it is probably a long CPU job, so it moves down to a lower queue. Higher queues always run first.',
    task: 'Choose how long a turn is in the top queue. Keep the music clean and the typing snappy without setting any priorities.',
    predict: yesNo('With this top-queue turn, will the music skip?', (a) => a.value.glitches > 0),
    goals: [{ kind: 'glitches', max: 0, label: 'Music never skips' }, { kind: 'lag', max: 2, label: 'Typing lag of 2 units or less' }],
    nudge: 'Music and the editor only ever need 1 unit before they sleep. The compiler and the backup need more. Pick a top-queue turn short enough that only the interactive programs finish within it.',
    lesson: 'With a turn of 1 unit, the compiler and the backup use up their turn right away and sink to lower queues. Music and the editor always finish within 1 unit and go to sleep, so they stay on top. The scheduler worked out which programs are interactive just by watching them. Real schedulers combine this kind of observation with hints from programs.',
    realOS: true,
  },
];

const REAL_OS = [
  ['macOS and iOS', 'Apps label their work with Quality-of-Service classes: User Interactive, User Initiated, Utility, and Background. The scheduler uses the labels to decide what runs first and even which cores to use. This is the same ranking that solves challenge 2.'],
  ['Windows', 'A preemptive priority scheduler with 32 levels. Threads get temporary priority boosts when their I/O completes or when the window you are using receives input. Audio and video threads can be boosted by the Multimedia Class Scheduler Service so music does not skip.'],
  ['Linux', 'The default scheduler since kernel 6.6 (2023) is EEVDF, which replaced CFS. It tracks how much CPU time each task has had compared with its fair share, weighted by its "nice" value, and runs tasks that are owed time with the earliest virtual deadlines first. Tasks that sleep a lot, like a music player, are owed time when they wake, so they get the CPU quickly. Audio servers can also request real-time priority.'],
  ['What none of them can do', 'Know the future. No real OS knows how long a burst will take, which is why SJF and SRTF are not on your menu here. Real schedulers infer behavior from the past, as MLFQ does, or get hints from the program, such as priorities and QoS labels.'],
];

// ------------------------------------------------------------------ explainer scenes
// Each scene builds a stage once; step(i) moves it to state i. CSS transitions do the animation.
const SCENES = [
  {
    id: 'one-cpu', title: 'One CPU, many programs',
    steps: [
      'Your laptop seems to run music, a browser, an editor and a compiler all at the same moment.',
      'Here is the same thing with time slowed down about 1,000×. One CPU core runs one program at a time, and it switches between them every few milliseconds. That happens so fast that everything looks simultaneous.',
      'The part of the operating system that decides who runs next is the scheduler. It lives in the kernel, the core of the OS that controls the hardware. Every time a program stops, the scheduler picks the next one.',
    ],
    build(stage) {
      const apps = ['Music', 'Browser', 'Editor', 'Compiler'];
      const xs = [70, 250, 430, 610];
      stage.innerHTML = `<svg viewBox="0 0 800 320" class="scene-svg" role="img" aria-label="Four programs sharing one CPU">
        ${apps.map((a, i) => `<g class="s1-app" data-i="${i}"><rect x="${xs[i]}" y="30" width="120" height="64" rx="8"/><text x="${xs[i] + 60}" y="68">${a}</text></g>`).join('')}
        ${apps.map((a, i) => `<line class="s1-wire" data-i="${i}" x1="${xs[i] + 60}" y1="94" x2="400" y2="200"/>`).join('')}
        <g class="s1-cpu"><rect x="300" y="200" width="200" height="70" rx="8"/><text x="400" y="230">CPU core</text><text class="s1-now" x="400" y="254"></text></g>
        <g class="s1-kernel"><rect x="520" y="205" width="230" height="60" rx="8"/><text x="635" y="231">Kernel: scheduler</text><text x="635" y="252" class="small">picks who runs next</text></g>
      </svg>
      <div class="token s1-tok" style="left:50%;top:73%">CPU</div>`;
      let timer = null, cur = 0, stepNow = 0;
      const wires = [...stage.querySelectorAll('.s1-wire')], tiles = [...stage.querySelectorAll('.s1-app')], now = stage.querySelector('.s1-now');
      const tok = stage.querySelector('.s1-tok');
      // the CPU hops from program to program; in step 3 the scheduler (kernel) flashes before each hop
      const show = (i) => {
        wires.forEach((w, j) => w.classList.toggle('on', j === i)); tiles.forEach((t, j) => t.classList.toggle('on', j === i));
        now.textContent = `running: ${apps[i]}`;
        if (stepNow >= 2) ping(stage.querySelector('.s1-kernel'));
        glide(tok, [xs[i] + 60, 118], { duration: 650, delay: stepNow >= 2 ? 250 : 0, onArrive: () => ping(tiles[i]) });
      };
      return {
        step(i) {
          clearInterval(timer); timer = null; stepNow = i;
          stage.classList.toggle('s1-blur', i === 0);
          stage.querySelector('.s1-kernel').classList.toggle('show', i >= 2);
          tok.style.opacity = i === 0 ? '0' : '1';
          if (i === 0) { wires.forEach((w) => w.classList.add('on')); tiles.forEach((t) => t.classList.add('on')); now.textContent = 'running: everything?'; }
          else { show(cur); timer = setInterval(() => { cur = (cur + 1) % 4; show(cur); }, i === 1 ? 1500 : 1900); }
        },
        stop() { clearInterval(timer); },
      };
    },
  },
  {
    id: 'process', title: 'A program becomes a process',
    steps: [
      'A program is just a file on disk: instructions waiting to be run. Here it is music.app.',
      'When you open it, the OS copies the program into memory and gives it its own address space: code, data, a heap for things it creates while running, and a stack for function calls.',
      'The OS also creates a Process Control Block (PCB), a record of everything it needs to manage this process: an ID, its state, where it is in the code (the program counter), its saved registers, and its open files.',
      'Process = program in execution + its state. You can run the same program twice and get two processes, each with its own memory and its own PCB.',
    ],
    build(stage) {
      stage.innerHTML = `<svg viewBox="0 0 800 320" class="scene-svg" role="img" aria-label="Loading a program into memory and creating a PCB">
        <g class="s2-disk"><rect x="30" y="90" width="170" height="140" rx="8"/><text x="115" y="80">Disk</text><rect class="file" x="55" y="140" width="120" height="40" rx="6"/><text x="115" y="166">music.app</text></g>
        <g class="s2-mem"><rect x="290" y="30" width="200" height="260" rx="8"/><text x="390" y="20">Memory (RAM)</text>
          <g class="seg" style="--d:0ms"><rect x="305" y="45" width="170" height="44" rx="4"/><text x="390" y="72">code</text></g>
          <g class="seg" style="--d:150ms"><rect x="305" y="95" width="170" height="44" rx="4"/><text x="390" y="122">data</text></g>
          <g class="seg" style="--d:300ms"><rect x="305" y="145" width="170" height="60" rx="4"/><text x="390" y="180">heap ↓</text></g>
          <g class="seg" style="--d:450ms"><rect x="305" y="225" width="170" height="50" rx="4"/><text x="390" y="255">stack ↑</text></g></g>
        <g class="s2-pcb"><rect x="526" y="30" width="260" height="260" rx="8"/><text x="656" y="20">PCB (kernel memory)</text>
          ${[['PID', '412'], ['State', 'Ready'], ['Program counter', '0x4000'], ['Registers', 'saved here'], ['Open files', 'song.mp3'], ['Priority', 'normal']].map(([k, v], i) => `<g class="field" style="--d:${i * 120}ms"><text x="542" y="${66 + i * 38}" class="k">${k}</text><text x="770" y="${66 + i * 38}" class="v">${v}</text></g>`).join('')}</g>
        <path class="s2-arrow a1" d="M200 160 H285"/><path class="s2-arrow a2" d="M490 160 H521"/>
      </svg>
      <div class="token s2-token" style="left:14.4%;top:50%">music.app</div><div class="token alt s2-token2" style="left:14.4%;top:50%;opacity:0">process 413</div>`;
      const tok = stage.querySelector('.s2-token'), tok2 = stage.querySelector('.s2-token2');
      let last = 0;
      return {
        step(i) {
          stage.querySelector('.s2-mem').classList.toggle('show', i >= 1);
          stage.querySelector('.a1').classList.toggle('show', i >= 1);
          stage.querySelector('.s2-pcb').classList.toggle('show', i >= 2);
          stage.querySelector('.a2').classList.toggle('show', i >= 2);
          stage.classList.toggle('s2-twice', i >= 3);
          if (i >= 1) {
            // the program travels from the disk, along the arrow, into memory, and becomes a process with eyes
            if (last < 1) glide(tok, [[245, 160], [390, 62]], { onArrive: () => { tok.textContent = 'process 412'; ping(stage.querySelector('.s2-mem')); } });
            else tok.textContent = 'process 412';
          } else { tok.textContent = 'music.app'; glide(tok, [115, 160]); }
          if (i === 2) ping(stage.querySelector('.s2-pcb'), 200);
          // run it twice: a second copy comes off the disk and gets its own memory
          if (i >= 3) { tok2.style.opacity = '1'; if (last < 3) { setStagePos(tok2, 115, 160); glide(tok2, [[245, 175], [390, 130]], { delay: 150 }); } }
          else tok2.style.opacity = '0';
          last = i;
        },
      };
    },
  },
  {
    id: 'states', title: 'The life of a process',
    steps: [
      'A new process is created when you open the music app.',
      'Admitted: it joins the ready queue. It is ready to run, waiting only for a CPU.',
      'Dispatched: the scheduler gives it the CPU. It is now running its code.',
      'It needs the next chunk of the song from disk, so it makes a system call to read. The disk is slow, so the process waits and gives up the CPU. The scheduler runs someone else meanwhile.',
      'The disk finishes and sends an interrupt. The kernel moves the process back to ready. It does not run immediately; it waits in line again.',
      'Dispatched again. It runs until something stops it.',
      'This time a timer interrupt fires: its time slice is over. Preemption puts it back in the ready queue so others get a turn.',
      'Eventually it is dispatched again and finishes (exit). The OS frees its memory and its PCB.',
    ],
    build(stage) {
      const N = { new: [90, 70], ready: [300, 70], running: [540, 70], waiting: [420, 250], done: [720, 70] };
      const node = (k, label) => `<g class="s3-node" data-k="${k}"><rect x="${N[k][0] - 70}" y="${N[k][1] - 30}" width="140" height="60" rx="30"/><text x="${N[k][0]}" y="${N[k][1] + 6}">${label}</text></g>`;
      const edge = (id, d, lx, ly, label) => `<g class="s3-edge" data-e="${id}"><path d="${d}" marker-end="url(#s3a)"/><text x="${lx}" y="${ly}" class="small">${label}</text></g>`;
      stage.innerHTML = `<svg viewBox="0 0 800 320" class="scene-svg" role="img" aria-label="Process state diagram">
        <defs><marker id="s3a" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" class="arrowhead"/></marker></defs>
        ${edge('admit', 'M160 70 H226', 193, 58, 'admitted')}
        ${edge('dispatch', 'M370 60 H466', 418, 46, 'dispatch')}
        ${edge('preempt', 'M470 84 H374', 418, 108, 'time slice over')}
        ${edge('io', 'M540 100 L465 220', 545, 165, 'waits for I/O')}
        ${edge('iodone', 'M385 220 L315 100', 255, 165, 'I/O done')}
        ${edge('exit', 'M610 70 H646', 628, 58, 'exit')}
        ${node('new', 'New')}${node('ready', 'Ready')}${node('running', 'Running')}${node('waiting', 'Waiting')}${node('done', 'Terminated')}
      </svg>
      <div class="token s3-token" style="left:11.25%;top:36.25%">Music</div>`;
      const seq = [['new', null], ['ready', 'admit'], ['running', 'dispatch'], ['waiting', 'io'], ['ready', 'iodone'], ['running', 'dispatch'], ['ready', 'preempt'], ['done', 'exit']];
      const tok = stage.querySelector('.s3-token');
      return {
        step(i) {
          const [k, e] = seq[i];
          // the edge lights up first, then Music travels it and lands just below the new state
          stage.querySelectorAll('.s3-edge').forEach((n) => n.classList.toggle('on', n.dataset.e === e));
          stage.querySelectorAll('.s3-node').forEach((n) => n.classList.remove('on'));
          glide(tok, [N[k][0], N[k][1] + 46], { delay: e ? 200 : 0, onArrive: () => {
            stage.querySelectorAll('.s3-node').forEach((n) => n.classList.toggle('on', n.dataset.k === k));
            ping(stage.querySelector(`.s3-node[data-k="${k}"]`));
          } });
        },
      };
    },
  },
  {
    id: 'switch', title: 'What a context switch really does',
    steps: [
      'The browser is running. The CPU\'s registers hold the browser\'s state: where it is in its code (PC), its stack pointer (SP), and the values it is working with (R1).',
      'A timer interrupt fires. The CPU stops the browser mid-instruction stream and jumps into the kernel.',
      'Save: the kernel copies the CPU registers into the browser\'s PCB, so it can resume later exactly where it stopped.',
      'Load: the scheduler picks Music and copies Music\'s saved registers from its PCB into the CPU.',
      'Music resumes exactly where it left off, as if it had never stopped. The save and the load did no useful work for any app. That is context-switch overhead: a few microseconds each, many thousands of times per second.',
    ],
    build(stage) {
      const regs = (x, y, cls) => ['PC', 'SP', 'R1'].map((r, i) => `<text x="${x}" y="${y + i * 34}" class="k">${r}</text><text x="${x + 150}" y="${y + i * 34}" class="v ${cls}" data-r="${r}"></text>`).join('');
      stage.innerHTML = `<svg viewBox="0 0 800 320" class="scene-svg" role="img" aria-label="Saving and restoring registers during a context switch">
        <g class="s4-pcb b"><rect x="20" y="40" width="220" height="170" rx="8"/><text x="130" y="30">Browser PCB</text>${regs(40, 90, 'pcbB')}</g>
        <g class="s4-pcb m"><rect x="560" y="40" width="220" height="170" rx="8"/><text x="670" y="30">Music PCB</text>${regs(580, 90, 'pcbM')}</g>
        <g class="s4-cpu"><rect x="290" y="120" width="220" height="170" rx="8"/><text x="400" y="110">CPU registers</text>${regs(310, 170, 'cpu')}<text class="s4-who" x="400" y="276"></text></g>
        <g class="s4-irq"><rect x="300" y="18" width="200" height="44" rx="22"/><text x="400" y="46">Timer interrupt</text></g>
      </svg>
      <div class="token packet s4-packet" style="left:50%;top:95%">registers</div>`;
      const B = { PC: '0x7f20', SP: '0xbf80', R1: '42' }, M = { PC: '0x4010', SP: '0xa100', R1: '7' };
      const set = (cls, vals) => stage.querySelectorAll(`.${cls}`).forEach((t) => { t.textContent = vals ? vals[t.dataset.r] : '—'; });
      const pk = stage.querySelector('.s4-packet');
      const g = (sel) => stage.querySelector(sel);
      return {
        step(i) {
          stage.querySelector('.s4-irq').classList.toggle('show', i === 1 || i === 2 || i === 3);
          pk.classList.toggle('show', i === 2 || i === 3);
          const who = stage.querySelector('.s4-who');
          // The packet carries the register values between boxes and parks just below them. Values appear in
          // their new home only when the packet lands, so you can see where they came from.
          if (i <= 1) { set('cpu', B); set('pcbB', null); set('pcbM', M); setStagePos(pk, 400, 305); who.textContent = i === 0 ? 'running: Browser' : 'kernel'; if (i === 1) ping(g('.s4-irq')); }
          if (i === 2) { set('cpu', null); set('pcbB', null); set('pcbM', M); setStagePos(pk, 400, 305); who.textContent = 'kernel: saving'; glide(pk, [130, 232], { onArrive: () => { set('pcbB', B); ping(g('.s4-pcb.b')); } }); }
          if (i === 3) { set('cpu', null); set('pcbB', B); set('pcbM', M); setStagePos(pk, 670, 232); who.textContent = 'kernel: loading'; glide(pk, [400, 305], { onArrive: () => { set('cpu', M); set('pcbM', null); ping(g('.s4-cpu')); } }); }
          if (i === 4) { set('cpu', M); set('pcbB', B); set('pcbM', null); setStagePos(pk, 400, 305); who.textContent = 'running: Music'; }
          stage.querySelector('.s4-pcb.b').classList.toggle('on', i === 2);
          stage.querySelector('.s4-pcb.m').classList.toggle('on', i === 3);
        },
      };
    },
  },
  {
    id: 'dilemma', title: 'The scheduler\'s dilemma',
    steps: [
      'A scheduler is judged on several goals at once. Responsiveness: the things you see, hear, and type into react right away.',
      'Throughput: big jobs like a compile finish as soon as possible.',
      'Fairness: no program is starved forever. These goals pull against each other, and every real scheduler is a compromise. Next, you will make that compromise yourself.',
    ],
    build(stage) {
      const cards = [['Responsive', 'Music never skips. Typing has no lag.'], ['Throughput', 'The compile finishes on time.'], ['Fair', 'Even the backup gets done.']];
      stage.innerHTML = `<div class="s5">${cards.map(([t, d], i) => `<div class="s5-card" data-i="${i}"><b>${t}</b><span>${d}</span></div>`).join('')}</div>`;
      return { step(i) { stage.querySelectorAll('.s5-card').forEach((c) => c.classList.toggle('show', Number(c.dataset.i) <= i)); } };
    },
  },
];

function defaultSettings() { return { quantum: 4, mlfqTop: 4, prio: { Music: 3, Editor: 3, Compiler: 3, Backup: 3 } }; }

// ------------------------------------------------------------------ challenge
function settingsToRun(ch, st) {
  const procs = LAPTOP_APPS.map((a) => ({ id: a.id, arrival: a.arrival, bursts: a.bursts, priority: st.prio[a.id] }));
  const cfg = { cores: 1, contextSwitch: 0, quantum: Number(st.quantum), mlfqQuanta: [Number(st.mlfqTop), Number(st.mlfqTop) * 2], agingEvery: null };
  return { procs, alg: ch.alg, cfg };
}
const knobValue = (ch, st) => ({ quantum: `quantum ${st.quantum}`, musicPriority: `Music ${PRIO_LABELS[st.prio.Music]}`, mlfqTop: `top turn ${st.mlfqTop}`, priorities: JSON.stringify(st.prio) }[ch.knob] || 'fixed');

function analyze(res) {
  const row = (id) => res.rows.find((r) => r.id === id);
  // when each CPU burst of an app became ready, from the trace (arrivals and I/O returns)
  const readyTimes = (id) => res.trace.filter((t) => (t.incoming || []).includes(id)).map((t) => t.time);
  const music = row('Music'), editor = row('Editor');
  const mt = readyTimes('Music'), et = readyTimes('Editor');
  const glitches = music.latencies.map((l, i) => ({ at: mt[i], wait: l })).filter((g) => g.wait > AUDIO_SLACK);
  const keys = editor.latencies.map((l, i) => ({ at: et[i], wait: l }));
  return {
    glitches, keys, lag: Math.max(...editor.latencies), compile: row('Compiler').completion, backup: row('Backup').completion,
    value: { glitches: glitches.length, lag: Math.max(...editor.latencies), compile: row('Compiler').completion },
  };
}

function whoRan(res, from, to, exclude) {
  const counts = {};
  res.gantt[0].slice(from, to).forEach((c) => { if (c && c.kind === 'run' && c.pid !== exclude) counts[c.pid] = (counts[c.pid] || 0) + 1; });
  return Object.entries(counts).sort((a, b) => b[1] - a[1]).map(([id, n]) => `${id} (${n} ${n === 1 ? 'unit' : 'units'})`).join(', ');
}

function policyWhy(ch, st, victim) {
  switch (ch.alg) {
    case 'fcfs': return 'FCFS never interrupts a running program, so it had to wait until that program stopped on its own.';
    case 'rr': return `Round Robin gives every program an equal turn of up to ${st.quantum} ${Number(st.quantum) === 1 ? 'unit' : 'units'}, so it waited for each program ahead of it in line.`;
    case 'priority-p': {
      const others = Object.keys(st.prio).filter((k) => k !== victim && st.prio[k] <= st.prio[victim]);
      return others.length ? `${victim} is ${PRIO_LABELS[st.prio[victim]]} priority, but ${others.map((k) => `${k} (${PRIO_LABELS[st.prio[k]]})`).join(', ')} ${others.length > 1 ? 'are' : 'is'} at the same level or higher, so ${victim} cannot cut in front of ${others.length > 1 ? 'them' : 'it'}.` : '';
    }
    case 'mlfq': return `A program only drops out of the top queue after using a whole ${st.mlfqTop}-unit turn there. Until then it competes with ${victim} as an equal.`;
    default: return '';
  }
}

function explainResult(ch, st, res, a) {
  const out = [];
  const kinds = new Set(ch.goals.map((g) => g.kind));
  const lim = (k) => (ch.goals.find((g) => g.kind === k) || {}).max;
  if (a.value.glitches > 0 && (kinds.has('glitches') || kinds.has('runs') || kinds.has('tries'))) {
    const f = a.glitches[0];
    out.push(`<li><b>The music skipped ${a.glitches.length} ${a.glitches.length === 1 ? 'time' : 'times'}.</b> The first skip: at t=${f.at} Music woke up to refill the sound card, but waited ${f.wait} units while ${esc(whoRan(res, f.at, f.at + f.wait))} ran. ${esc(policyWhy(ch, st, 'Music'))}</li>`);
  }
  if (kinds.has('lag') && a.value.lag > lim('lag')) {
    const worst = a.keys.reduce((m, k) => (k.wait > m.wait ? k : m), a.keys[0]);
    out.push(`<li><b>Typing lagged by up to ${worst.wait} units.</b> At t=${worst.at} you pressed a key, and the editor waited while ${esc(whoRan(res, worst.at, worst.at + worst.wait))} ran. ${esc(policyWhy(ch, st, 'Editor'))}</li>`);
  }
  if (kinds.has('compile') && a.value.compile > lim('compile')) {
    const row = res.rows.find((r) => r.id === 'Compiler');
    out.push(`<li><b>The compile finished at t=${a.value.compile}, after the t=${lim('compile')} deadline.</b> It spent ${row.waiting} units waiting while the CPU ran ${esc(whoRan(res, 1, a.value.compile, 'Compiler'))}.</li>`);
  }
  return out.join('');
}

function goalMet(g, a) {
  if (g.kind === 'runs') return learn.runs >= g.n;
  if (g.kind === 'tries') return learn.tried.size >= g.n;
  return a.value[g.kind] <= g.max;
}

function renderChallenge() {
  const ch = CHALLENGES.find((c) => c.id === learn.activity);
  if (!learn.settings) learn.settings = defaultSettings();
  if (!learn.tried) { learn.tried = new Set(); learn.runs = 0; learn.prediction = null; }
  const colors = colorMap(LAPTOP_APPS);
  const idx = CHALLENGES.indexOf(ch);
  const appsInfo = LAPTOP_APPS.map((a) => `<div class="app-info"><span class="dot" style="--c:${colors[a.id]}"></span><b>${a.id}</b> <span class="chip small">${a.kind}</span><p>${esc(a.what)}</p></div>`).join('');
  $('#main').innerHTML = `
    <div class="level-head">
      <button class="link-btn" data-action="chapter-home">← Chapter 1</button>
      <p class="eyebrow">Try it · step ${idx + 1} of ${CHALLENGES.length}</p>
      <h1>${esc(ch.title)}</h1>
      <p class="lede">${esc(ch.situation)}</p>
    </div>
    <ol class="how">
      <li><b>Read</b> the situation and what you can change.</li>
      <li><b>Predict</b> what will happen.</li>
      <li><b>Run</b> it and watch the laptop.</li>
      <li><b>Adjust</b> and run again until every goal is green.</li>
    </ol>
    <div class="challenge-grid">
      <section class="panel settings" id="settings"></section>
      <section class="panel laptop-panel">
        <div class="goal-row"><span class="label">Goals</span><ul class="goals">${ch.goals.map((g) => `<li data-goal="${g.kind}"><span class="goal-mark"></span>${esc(g.label)}</li>`).join('')}</ul></div>
        <div class="laptop" id="laptop"></div>
        <div class="play-controls" id="play-controls"></div>
        <div id="laptop-os"></div>
        <div id="laptop-result"></div>
        <details class="about"><summary>About these four programs</summary>${appsInfo}</details>
      </section>
    </div>`;
  renderSettings();
  renderLaptopFrame(null, 0);
}

function renderSettings() {
  const ch = CHALLENGES.find((c) => c.id === learn.activity), st = learn.settings;
  const colors = colorMap(LAPTOP_APPS);
  const prioSelect = (id) => `<select id="set-p-${id}">${[1, 2, 3, 4].map((v) => `<option value="${v}" ${st.prio[id] === v ? 'selected' : ''}>${PRIO_LABELS[v]}</option>`).join('')}</select>`;
  const appLabel = (id) => `<span><span class="dot" style="--c:${colors[id]}"></span>${id}</span>`;
  const algName = { fcfs: 'First-come, first-served', rr: 'Round Robin', 'priority-p': 'Preemptive priority', mlfq: 'Multilevel feedback queue' }[ch.alg];
  let knob;
  if (!ch.knob) knob = '<p class="quiet small">Nothing to change in this step.</p>';
  else if (ch.knob === 'quantum') knob = `<label class="field-row" for="set-q">Turn length (quantum) <select id="set-q">${[1, 2, 3, 4, 6].map((q) => `<option ${Number(st.quantum) === q ? 'selected' : ''}>${q}</option>`).join('')}</select></label><p class="quiet small">Each program runs for at most this many units, then goes to the back of the line.</p>`;
  else if (ch.knob === 'musicPriority') knob = `<label class="field-row" for="set-p-Music">${appLabel('Music')} ${prioSelect('Music')}</label>${['Editor', 'Compiler', 'Backup'].map((id) => `<div class="field-row">${appLabel(id)} <span class="quiet">Normal (fixed)</span></div>`).join('')}`;
  else if (ch.knob === 'priorities') knob = `${LAPTOP_APPS.map((a) => `<label class="field-row" for="set-p-${a.id}">${appLabel(a.id)} ${prioSelect(a.id)}</label>`).join('')}<p class="quiet small">Programs at the same level take turns in arrival order. A higher level always interrupts a lower one.</p>`;
  else if (ch.knob === 'mlfqTop') knob = `<label class="field-row" for="set-top">Top-queue turn <select id="set-top">${[1, 2, 4].map((q) => `<option ${Number(st.mlfqTop) === q ? 'selected' : ''}>${q}</option>`).join('')}</select></label><p class="quiet small">Three queues: the top turn you pick, a middle turn twice as long, and a bottom queue with no limit.</p>`;
  const p = ch.predict;
  $('#settings').innerHTML = `
    <div class="step-block"><span class="step-num">1</span><div><h3>What you can change</h3>
      <p class="small">${esc(ch.task)}</p>
      <div class="fixed-alg small">Scheduler: <b>${esc(algName)}</b></div>
      ${knob}</div></div>
    <div class="step-block"><span class="step-num">2</span><div><h3>Your prediction</h3>
      <fieldset class="predict"><legend>${esc(p.q)}</legend>
        ${p.options.map((o, i) => `<label class="check" for="pred-${i}"><input type="radio" name="pred" id="pred-${i}" value="${i}" ${learn.prediction === i ? 'checked' : ''}> <span>${esc(o.label)}</span></label>`).join('')}
      </fieldset></div></div>
    <div class="step-block"><span class="step-num">3</span><div><h3>Run</h3>
      <button class="btn" data-action="run-laptop" ${learn.prediction == null ? 'disabled' : ''}>Run the laptop</button>
      ${learn.prediction == null ? '<p class="quiet small">Make a prediction first.</p>' : ''}</div></div>`;
}

function readSettings() {
  const st = learn.settings;
  if ($('#set-q')) st.quantum = Number($('#set-q').value);
  if ($('#set-top')) st.mlfqTop = Number($('#set-top').value);
  LAPTOP_APPS.forEach((a) => { const el = $(`#set-p-${a.id}`); if (el) st.prio[a.id] = Number(el.value); });
}

function runLaptop() {
  const ch = CHALLENGES.find((c) => c.id === learn.activity);
  readSettings();
  const { procs, alg, cfg } = settingsToRun(ch, learn.settings);
  const res = runAlgorithm(procs, cfg, alg);
  const a = analyze(res);
  learn.runs++;
  learn.tried.add(knobValue(ch, learn.settings));
  learn.run = { res, a, settings: JSON.parse(JSON.stringify(learn.settings)), prediction: learn.prediction };
  learn.play = { t: 0, timer: null, speed: 260, end: res.metrics.makespan };
  learn.prediction = null;
  renderSettings();
  document.querySelectorAll('.goals li').forEach((li) => li.classList.remove('pass', 'fail'));
  $('#laptop-result').innerHTML = '';
  playTick();
}

function playTick() {
  const p = learn.play;
  renderLaptopFrame(learn.run, p.t);
  if (p.t >= p.end) return finishLaptop();
  p.t++;
  p.timer = setTimeout(playTick, p.speed);
}

function renderLaptopFrame(run, t) {
  const colors = colorMap(LAPTOP_APPS);
  const res = run && run.res, a = run && run.a;
  const cpuDone = (id) => (res ? res.gantt[0].slice(0, t).filter((c) => c && c.pid === id && c.kind === 'run').length : 0);
  const total = (id) => LAPTOP_APPS.find((x) => x.id === id).bursts.filter((_, i) => i % 2 === 0).reduce((s, b) => s + b, 0);
  const glitchesSoFar = a ? a.glitches.filter((g) => g.at + AUDIO_SLACK + 1 <= t) : [];
  const skipping = a ? a.glitches.some((g) => t >= g.at + AUDIO_SLACK + 1 && t < g.at + g.wait + 1) : false;
  const keysDone = a ? a.keys.filter((k) => k.at + k.wait + 1 <= t) : [];
  const lastKey = keysDone[keysDone.length - 1];
  const note = 'Notes: demo at 3pm';
  const running = res && t < res.gantt[0].length ? res.gantt[0][t] : null;
  const runId = running && running.kind === 'run' ? running.pid : null;
  const deadline = (CHALLENGES.find((c) => c.id === learn.activity).goals.find((g) => g.kind === 'compile') || {}).max;
  const comp = cpuDone('Compiler'), back = cpuDone('Backup');
  $('#laptop').innerHTML = `
    <div class="win music${skipping ? ' skip' : ''}${runId === 'Music' ? ' active' : ''}" style="--c:${colors.Music}"><div class="win-bar">Music</div>
      <div class="eq${res && t < (res.rows.find((r) => r.id === 'Music').completion) && !skipping ? ' playing' : ''}"><i></i><i></i><i></i><i></i><i></i></div>
      <div class="win-stat">${skipping ? '<b class="bad">Skipping!</b>' : res ? 'Playing' : 'Ready'} · skips: <b class="${glitchesSoFar.length ? 'bad' : ''}">${glitchesSoFar.length}</b></div></div>
    <div class="win editor${runId === 'Editor' ? ' active' : ''}" style="--c:${colors.Editor}"><div class="win-bar">Editor</div>
      <div class="typed mono">${esc(note.slice(0, Math.min(note.length, 7 + keysDone.length * 2)))}<span class="caret"></span></div>
      <div class="win-stat">${lastKey ? `typing lag on last key: <b class="${lastKey.wait > 2 ? 'bad' : ''}">${lastKey.wait}</b> ${lastKey.wait === 1 ? 'unit' : 'units'}` : 'waiting for you to type'}</div></div>
    <div class="win${runId === 'Compiler' ? ' active' : ''}" style="--c:${colors.Compiler}"><div class="win-bar">Compiler</div>
      <div class="bar"><i style="width:${(comp / total('Compiler')) * 100}%"></i></div>
      <div class="win-stat">${comp}/${total('Compiler')} units of work${deadline ? ` · deadline t=${deadline}` : ''}${comp === total('Compiler') && res ? ` · <b class="${res.rows.find((r) => r.id === 'Compiler').completion > (deadline || Infinity) ? 'bad' : 'good'}">done at t=${res.rows.find((r) => r.id === 'Compiler').completion}</b>` : ''}</div></div>
    <div class="win${runId === 'Backup' ? ' active' : ''}" style="--c:${colors.Backup}"><div class="win-bar">Backup</div>
      <div class="bar"><i style="width:${(back / total('Backup')) * 100}%"></i></div>
      <div class="win-stat">${back}/${total('Backup')} units of work${back === total('Backup') && res ? ` · done at t=${res.rows.find((r) => r.id === 'Backup').completion}` : ''}</div></div>`;
  // inside the OS: animated tokens moving between queue, CPU and I/O
  const snap = res ? res.snapshots[Math.min(t, res.snapshots.length - 1)] : null;
  const ended = res && t >= res.snapshots.length;
  const tok = (id, extra = '') => `<span class="otok" data-flip="${id}" style="--c:${colors[id]}">${id}${extra}</span>`;
  const readyIds = ended ? [] : snap ? snap.ready : LAPTOP_APPS.map((x) => x.id).filter((id) => LAPTOP_APPS.find((q) => q.id === id).arrival === 0);
  const cpuId = ended ? null : snap ? snap.cores[0].pid : null;
  const ioIds = ended ? [] : snap ? snap.blocked.map((b) => b.id) : [];
  flip($('#laptop-os'), () => {
    $('#laptop-os').innerHTML = `
      <div class="os-strip">
        <div class="os-lane"><span class="label">Ready queue</span><div class="toks">${readyIds.map((id) => tok(id)).join('') || '<span class="quiet small">empty</span>'}</div></div>
        <div class="os-lane cpu"><span class="label">CPU</span><div class="toks">${cpuId ? tok(cpuId) : '<span class="quiet small">idle</span>'}</div></div>
        <div class="os-lane"><span class="label">Waiting (I/O, sound card, keyboard)</span><div class="toks">${ioIds.map((id) => tok(id)).join('') || '<span class="quiet small">none</span>'}</div></div>
      </div>
      ${res ? ganttHTML(res.gantt.map((row) => row.slice(0, t)), colors, res.metrics.makespan, { now: t, label: 'CPU timeline' }) : '<p class="quiet small">Make your prediction on the left, then press Run. You will watch every time unit: who is waiting in line, who has the CPU, and who is asleep waiting on a device.</p>'}`;
  });
  $('#play-controls').innerHTML = res ? `<span class="mono">t = ${t}</span><button class="btn ghost" data-action="laptop-speed">${learn.play.speed > 100 ? 'Faster' : 'Slower'}</button><button class="btn ghost" data-action="laptop-skip">Skip to end</button>` : '';
  // live goal marks
  if (a) {
    const ch = CHALLENGES.find((c) => c.id === learn.activity);
    document.querySelectorAll('.goals li').forEach((li) => {
      const g = ch.goals.find((x) => x.kind === li.dataset.goal);
      const failedNow = g.kind === 'glitches' ? glitchesSoFar.length > g.max : g.kind === 'lag' ? keysDone.some((k) => k.wait > g.max) : g.kind === 'compile' ? t > g.max && comp < total('Compiler') : false;
      li.classList.toggle('fail', failedNow);
    });
  }
}

function finishLaptop() {
  const { res, a, settings, prediction } = learn.run;
  const ch = CHALLENGES.find((c) => c.id === learn.activity);
  const passed = ch.goals.map((g) => goalMet(g, a));
  document.querySelectorAll('.goals li').forEach((li, i) => { li.classList.toggle('fail', !passed[i]); li.classList.toggle('pass', passed[i]); });
  const all = passed.every(Boolean);
  if (all) markLearnDone(ch.id);
  const next = CHALLENGES[CHALLENGES.indexOf(ch) + 1];
  const opt = ch.predict.options[prediction];
  const right = opt.test(a);
  // only the numbers this step is about
  const kinds = ch.goals.map((g) => g.kind);
  const stats = 'This run: ' + [
    `music skipped <b>${a.value.glitches}</b> ${a.value.glitches === 1 ? 'time' : 'times'}`,
    kinds.includes('lag') ? `worst typing lag <b>${a.value.lag}</b> ${a.value.lag === 1 ? 'unit' : 'units'}` : null,
    kinds.includes('compile') ? `compile done at <b>t=${a.value.compile}</b>` : null,
  ].filter(Boolean).join(' · ') + '.';
  const predictBox = `<div class="predict-result ${right ? 'right' : 'wrong'}"><b>${right ? 'Your prediction was right.' : 'Not what you predicted.'}</b> You said: “${esc(opt.label)}”.<br><span class="small">${stats}</span></div>`;
  const why = explainResult(ch, settings, res, a);
  const failedGoals = ch.goals.filter((g, i) => !passed[i]);
  const nudge = ch.nudges ? failedGoals.map((g) => ch.nudges[g.kind]).filter(Boolean) : ch.nudge && failedGoals.length ? [ch.nudge] : [];
  let body;
  if (all) {
    body = `<div class="result-box pass"><h3>${ch.goals.some((g) => g.kind === 'runs' || g.kind === 'tries') ? 'What you just saw' : 'Every goal met'}</h3>
      ${why ? `<ul>${why}</ul>` : ''}<p>${esc(ch.lesson)}</p>
      ${ch.realOS ? `<div class="real-os"><span class="label">What real operating systems do</span>${REAL_OS.map(([k, v]) => `<div><b>${esc(k)}</b><p>${esc(v)}</p></div>`).join('')}</div>` : ''}
      <div class="result-actions">${next ? `<button class="btn" data-action="activity" data-id="${next.id}">Next step: ${esc(next.title)}</button>` : '<button class="btn" data-action="chapter-home">Back to Chapter 1</button><button class="btn ghost" data-action="to-drills">Play CPU Rush, the scheduling game</button>'}</div></div>`;
  } else if (ch.goals.some((g) => g.kind === 'tries')) {
    body = `<div class="result-box"><h3>What happened</h3>${why ? `<ul>${why}</ul>` : '<p>The music played cleanly this time.</p>'}<p><b>Now pick a different quantum</b>, make a new prediction, and run again.</p></div>`;
  } else {
    body = `<div class="result-box fail"><h3>Not yet. Here is what went wrong:</h3><ul>${why}</ul>${nudge.length ? `<div class="nudge"><span class="label">Try this</span>${nudge.map((n) => `<p>${esc(n)}</p>`).join('')}</div>` : ''}<p class="quiet small">Change the setting, make a new prediction, and run again.</p></div>`;
  }
  $('#laptop-result').innerHTML = predictBox + body;
}


// ------------------------------------------------------------------ register the chapter
registerChapter({
  id: 'processes', number: 1, part: 'theory', status: 'ready',
  title: 'Processes',
  tagline: 'How one CPU runs many programs',
  intro: 'Step through each idea, watch it happen, then take control of a laptop\'s scheduler.',
  scenes: SCENES,
  activities: CHALLENGES.map((c) => ({ id: c.id, title: c.title })),
  startActivity() { learn.settings = defaultSettings(); learn.run = null; learn.prediction = null; learn.runs = 0; learn.tried = new Set(); },
  renderActivity() { renderChallenge(); },
  stop() { if (learn.play) clearTimeout(learn.play.timer); },
  topics: ['Programs vs. processes, the PCB', 'Process states and transitions', 'Context switches', 'CPU scheduling and its trade-offs', 'Threads and concurrency (Chapter 7)', 'Inter-process communication'],
  handles: [
    { type: 'scene', title: 'fork() and exec()', idea: 'Animate a shell calling fork() (copying itself into a child process) and then exec() (replacing the child\'s program with ls). This connects to the Hardware chapter\'s system calls.' },
  ],
  realWorld: 'The scheduling engine behind this chapter (src/engine.js) is tested against the textbook\'s worked examples. The Scheduling Lab and the CPU Rush game use it too.',
});

// ------------------------------------------------------------------ activity events (only while a Chapter 1 activity is open)
const inLaptop = () => learn.chapter === 'processes' && learn.mode === 'activity';
document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-action]');
  if (!el || el.disabled || !inLaptop()) return;
  const a = el.dataset.action;
  if (a === 'run-laptop') { if (learn.play) clearTimeout(learn.play.timer); runLaptop(); }
  else if (a === 'laptop-skip' && learn.play) { clearTimeout(learn.play.timer); learn.play.t = learn.play.end; playTick(); }
  else if (a === 'laptop-speed' && learn.play) { learn.play.speed = learn.play.speed > 100 ? 70 : 260; el.textContent = learn.play.speed > 100 ? 'Faster' : 'Slower'; }
  else if (a === 'to-drills') { location.hash = '#game'; }
});
document.addEventListener('change', (e) => {
  if (!inLaptop() || !e.target.id) return;
  if (e.target.name === 'pred') { learn.prediction = Number(e.target.value); renderSettings(); return; }
  if (e.target.id.startsWith('set-')) { readSettings(); learn.prediction = null; renderSettings(); }
});
