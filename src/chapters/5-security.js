// Chapter 5 — Security: keeping programs and people out of each other's business.
// Scope: how an OS protects programs and users from each other. Defenses and concepts only; no attack code.
// Scenes: isolation, permission checks, ACLs vs capabilities, least privilege, defenses against memory bugs.
// Activities: who-can-open-it quiz, set the permissions, least privilege, ACL or capability.
// Every permission answer comes from src/sim/security.js (tested in test/security.test.js).
// Runs in its own block scope (see build.mjs).

function shuffle(arr) { const a = arr.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
const USERS = { sam: ['students', 'team'], alex: ['team'], jo: ['students'] };
const who = (u) => ({ user: u, groups: USERS[u] });
const lsLine = (f, name) => `-${f.mode}  ${f.owner}  ${f.group}  ${name}`;
const CLS_WORD = { owner: 'owner', group: 'group', other: 'everyone else' };

// ------------------------------------------------------------------ scenes
const EX = { file: { owner: 'sam', group: 'team', mode: 'rw-r-----' }, user: 'alex' };
const EX_R = permits(who(EX.user), EX.file, 'r'), EX_W = permits(who(EX.user), EX.file, 'w');
const SCENES = [
  {
    id: 'isolation', title: 'Why the browser cannot read your passwords',
    steps: [
      'Your browser and your password manager are two processes. Each has its own page table (Chapter 2), mapping its addresses to its own frames of RAM.',
      'The browser tries to read the password manager\'s memory. But no address in the browser\'s page table leads there, so the MMU has nothing to translate it to. The access faults.',
      'The only way across is a system call: the browser asks the kernel. The kernel checks whether this process is allowed, and here the answer is no.',
      'This is the core of OS security: hardware isolation (separate page tables, user mode) plus the kernel checking every request that crosses a boundary.',
    ],
    build(stage) {
      stage.innerHTML = `<svg viewBox="0 0 800 320" class="scene-svg" role="img" aria-label="Two isolated processes">
        <g class="k1-b"><rect x="20" y="30" width="200" height="90" rx="10"/><text x="120" y="66">Browser</text><text x="120" y="92" class="small">its own page table</text></g>
        <g class="k1-p"><rect x="20" y="200" width="200" height="90" rx="10"/><text x="120" y="236">Password manager</text><text x="120" y="262" class="small">its own page table</text></g>
        <g class="k1-mmu"><rect x="300" y="115" width="150" height="80" rx="10"/><text x="375" y="152">MMU</text><text x="375" y="176" class="small">no mapping</text></g>
        <g class="k1-kernel fade"><rect x="300" y="10" width="150" height="70" rx="10" class="accent"/><text x="375" y="42">Kernel</text><text x="375" y="64" class="small">checks permission</text></g>
        <g><rect x="540" y="30" width="240" height="260" rx="10"/><text x="660" y="58">Physical RAM</text>
          <g class="k1-fb"><rect x="565" y="80" width="190" height="70" rx="6"/><text x="660" y="120" class="small">browser's frames</text></g>
          <g class="k1-fp"><rect x="565" y="180" width="190" height="80" rx="6"/><text x="660" y="225" class="small">password manager's frames</text></g></g>
        <path d="M220 75 C 400 75, 400 115, 563 115"/><path d="M220 245 C 400 245, 400 220, 563 220"/>
      </svg><div class="token k1-tok" style="left:15%;top:23%">read secrets</div>`;
      const tok = stage.querySelector('.k1-tok'), g = (s) => stage.querySelector(s);
      return {
        step(i) {
          g('.k1-kernel').classList.toggle('show', i >= 2);
          g('.k1-mmu').classList.toggle('bad', i === 1);
          g('.k1-kernel').classList.toggle('bad', i === 2);
          tok.style.opacity = i === 1 || i === 2 ? '1' : '0';
          if (i === 0) { setStagePos(tok, 120, 75); ping(g('.k1-b')); ping(g('.k1-p'), 250); }
          if (i === 1) { setStagePos(tok, 120, 75); glide(tok, [375, 155], { onArrive: () => ping(g('.k1-mmu')) }); }
          if (i === 2) { setStagePos(tok, 120, 75); tok.textContent = 'system call'; glide(tok, [375, 45], { onArrive: () => ping(g('.k1-kernel')) }); }
          else tok.textContent = 'read secrets';
          if (i === 3) { ping(g('.k1-fb')); ping(g('.k1-fp'), 200); }
        },
      };
    },
  },
  {
    id: 'check', title: 'How a permission check works',
    steps: [
      `Every file has an owner, a group, and nine permission bits. Here: ${lsLine(EX.file, 'report.txt')}. That reads as: the owner may read and write, the group may read, everyone else gets nothing.`,
      `${EX.user} wants to open it. First question: is ${EX.user} the owner? No, the owner is ${EX.file.owner}.`,
      `Next: is ${EX.user} in the file's group, ${EX.file.group}? Yes. So the group bits apply, and only the group bits: ${EX_R.bits}.`,
      `Reading needs r: ${EX_R.allowed ? 'allowed' : 'denied'}. Writing needs w: ${EX_W.allowed ? 'allowed' : 'denied'}. The kernel picks exactly one class (owner, else group, else everyone else) and never mixes them.`,
    ],
    build(stage) {
      const box = (k, x, y, w, l1, l2) => `<g class="k2-b" data-k="${k}"><rect x="${x}" y="${y}" width="${w}" height="64" rx="10"/><text x="${x + w / 2}" y="${y + 28}">${l1}</text><text x="${x + w / 2}" y="${y + 50}" class="small">${l2}</text></g>`;
      stage.innerHTML = `<svg viewBox="0 0 800 320" class="scene-svg" role="img" aria-label="Deciding which permission bits apply">
        <text x="400" y="34" class="mono-t">${lsLine(EX.file, 'report.txt')}</text>
        ${box('owner', 30, 80, 220, `Is ${EX.user} the owner?`, `owner is ${EX.file.owner}: no`)}
        ${box('group', 290, 80, 220, `In group ${EX.file.group}?`, `${EX.user} is in ${USERS[EX.user].join(', ')}: yes`)}
        ${box('bits', 550, 80, 220, 'Use the group bits', `${EX_R.bits}`)}
        ${box('read', 420, 220, 160, 'read', EX_R.allowed ? 'allowed' : 'denied')}
        ${box('write', 610, 220, 160, 'write', EX_W.allowed ? 'allowed' : 'denied')}
        <path d="M250 112 H288"/><path d="M510 112 H548"/><path d="M620 144 L520 218"/><path d="M690 144 L690 218"/>
      </svg><div class="token k2-tok" style="left:17.5%;top:58%">${EX.user}</div>`;
      const tok = stage.querySelector('.k2-tok'), b = (k) => stage.querySelector(`.k2-b[data-k="${k}"]`);
      return {
        step(i) {
          stage.querySelectorAll('.k2-b').forEach((g) => g.classList.remove('hl', 'bad'));
          if (i === 0) setStagePos(tok, 140, 185);
          if (i === 1) glide(tok, [140, 185], { onArrive: () => { b('owner').classList.add('bad'); ping(b('owner')); } });
          if (i === 2) { b('owner').classList.add('bad'); glide(tok, [400, 185], { onArrive: () => { b('group').classList.add('hl'); b('bits').classList.add('hl'); ping(b('bits')); } }); }
          if (i === 3) {
            b('owner').classList.add('bad'); b('group').classList.add('hl'); b('bits').classList.add('hl');
            glide(tok, [500, 300], { onArrive: () => { b('read').classList.add(EX_R.allowed ? 'hl' : 'bad'); b('write').classList.add(EX_W.allowed ? 'hl' : 'bad'); ping(b('read')); ping(b('write'), 200); } });
          }
        },
      };
    },
  },
  {
    id: 'acl-cap', title: 'Two ways to store the same rules',
    steps: [
      'Every access rule is a cell in a big table: who (rows) can do what to which thing (columns). Real systems never store the whole table; it is far too big and mostly empty.',
      'Access control lists store each column with its object. The file keeps its own list of who may do what. That makes it easy to answer "who can read payroll?" and to revoke one person\'s access.',
      'Capabilities store each row with its subject. The process holds a set of unforgeable tokens, one for each thing it may use. That makes it easy to see everything one program can touch, and to hand a right to a helper.',
      'Most operating systems mix both. Unix checks a file\'s permission bits (ACL-style) once, at open(), then hands back a file descriptor that works like a capability for every read and write after that.',
    ],
    build(stage) {
      const subj = ['Sam', 'Alex', 'Backup app'], obj = ['notes.txt', 'payroll.xlsx', 'photos/'];
      const cell = [['read, write', '—', 'read'], ['read', 'read, write', '—'], ['read', 'read', 'read']];
      stage.innerHTML = `<div class="k3"><table class="k3-m"><tr><th></th>${obj.map((o, c) => `<th data-c="${c}">${o}</th>`).join('')}</tr>
        ${subj.map((s, r) => `<tr><th data-r="${r}">${s}</th>${cell[r].map((v, c) => `<td data-r="${r}" data-c="${c}">${v}</td>`).join('')}</tr>`).join('')}</table>
        <div class="k3-note"></div></div>`;
      const note = stage.querySelector('.k3-note');
      const mark = (pred) => stage.querySelectorAll('.k3-m td, .k3-m th').forEach((el) => el.classList.toggle('on', pred(el)));
      return {
        step(i) {
          if (i === 0) { mark(() => false); note.textContent = 'The full access matrix'; }
          if (i === 1) { mark((el) => el.dataset.c === '1'); note.textContent = 'ACL: payroll.xlsx keeps its own column'; ping(note); }
          if (i === 2) { mark((el) => el.dataset.r === '2'); note.textContent = 'Capabilities: the backup app holds its own row'; ping(note); }
          if (i === 3) { mark(() => false); note.textContent = 'Unix: checked at open(), then a descriptor'; }
        },
      };
    },
  },
  {
    id: 'least', title: 'Least privilege',
    steps: [
      'A photo editor asks for permissions. Suppose it gets everything it asks for: photos, camera, microphone, contacts, location, and the internet.',
      'Months later, an update contains a bug, or an attacker takes over the app. The damage is limited only by what the app was allowed to do, and here that is everything.',
      'Now grant only what the features need: photos, camera, and the internet for cloud backup. The same bug runs again.',
      'It can still misuse those three, but the microphone, contacts and location stay locked. Least privilege does not prevent bugs; it limits how much any one bug can hurt.',
    ],
    build(stage) {
      const perms = APP_PERMISSIONS;
      stage.innerHTML = `<div class="k4">
        <div class="k4-app"><b>Photo editor</b><span class="small quiet k4-state">all permissions</span></div>
        <div class="k4-doors">${perms.map((p) => `<div class="k4-door" data-p="${p.id}"><span>${p.label}</span><span class="k4-lock"></span></div>`).join('')}</div>
      </div><div class="token k4-tok" style="left:14%;top:50%;opacity:0">bug</div>`;
      const tok = stage.querySelector('.k4-tok'), doors = [...stage.querySelectorAll('.k4-door')];
      const need = new Set(['photos', 'camera', 'network']);
      let stepId = 0;
      const setDoors = (open) => doors.forEach((d) => { const o = open(d.dataset.p); d.classList.toggle('open', o); d.classList.toggle('locked', !o); d.querySelector('.k4-lock').textContent = o ? 'granted' : 'locked'; });
      const tour = (id, open) => {
        // the bug visits each permission in turn; granted ones light up as misused
        tok.style.opacity = '1'; setStagePos(tok, ...elCenter(stage, stage.querySelector('.k4-app'))); // measured, so it also works when the layout reflows on phones
        let chain = Promise.resolve();
        doors.forEach((d) => { chain = chain.then(() => id === stepId && glide(tok, elCenter(stage, d), { duration: 420, onArrive: () => { if (id !== stepId) return; d.classList.toggle('misused', open(d.dataset.p)); ping(d); } })); });
        chain.then(() => setTimeout(() => { if (id === stepId) tok.style.opacity = '0'; }, 500)); // tour over: get out of the way
      };
      return {
        step(i) {
          const id = ++stepId;
          doors.forEach((d) => d.classList.remove('misused'));
          const all = () => true, min = (p) => need.has(p);
          setDoors(i <= 1 ? all : min);
          stage.querySelector('.k4-state').textContent = i <= 1 ? 'all permissions' : 'only what its features need';
          tok.style.opacity = '0';
          if (i === 1) tour(id, all);
          if (i === 3) tour(id, min);
        },
        stop() { stepId++; },
      };
    },
  },
  {
    id: 'memory-bugs', title: 'Layers of defense against memory bugs',
    steps: [
      'A function keeps a small buffer on the stack, right next to bookkeeping the program relies on, such as the address to return to when the function ends.',
      'If the program copies input into the buffer without checking its length, extra bytes spill past the end and overwrite whatever is next. That is a buffer overflow.',
      'Defense 1, the stack canary: the compiler puts a secret value between the buffer and the return address, and checks it before returning. If the overflow changed it, the program stops instead of continuing with corrupted data.',
      'Defense 2: memory that holds data, like the stack, is marked non-executable (NX, also called DEP). Defense 3, ASLR: the OS places code and data at random addresses each run, so an attacker cannot predict where anything is. Each layer catches what the others miss.',
    ],
    build(stage) {
      stage.innerHTML = `<div class="k5">
        <div class="k5-stack"><span class="label">Stack frame</span>
          <div class="k5-row ret"><span>return address</span><span class="mono k5-addr">0x7ffd4a10</span></div>
          <div class="k5-row can"><span>canary</span><span class="mono k5-can">5a91c3e2</span></div>
          <div class="k5-row buf"><span>buffer (16 bytes)</span><span class="mono k5-buf"></span></div>
          <div class="k5-flags"><span class="k5-nx">stack: not executable</span><span class="k5-aslr">addresses randomized</span></div></div>
        <div class="k5-side"><span class="label">What happens</span><p class="k5-msg">The function runs normally.</p></div>
      </div>`;
      const q = (s) => stage.querySelector(s);
      let stepId = 0;
      return {
        step(i) {
          const id = ++stepId;
          stage.classList.toggle('k5-nx-on', i >= 3); stage.classList.toggle('k5-aslr-on', i >= 3);
          q('.k5-row.can').classList.toggle('show', i >= 2);
          q('.k5-row.can').classList.remove('bad'); q('.k5-row.ret').classList.remove('bad');
          q('.k5-buf').textContent = i === 0 ? 'hello' : '';
          q('.k5-can').textContent = '5a91c3e2'; q('.k5-addr').textContent = i >= 3 ? '0x7f3c91b0' : '0x7ffd4a10';
          q('.k5-msg').textContent = ['The function runs normally.', 'Input longer than 16 bytes spills past the buffer.', 'The overflow hits the canary first.', 'Several layers, each independent.'][i];
          if (i === 1 || i === 2) {
            const chip = flyChip(stage, 'too-long input', [400, 300], q('.k5-row.buf'), { keep: false, onArrive: () => {
              if (id !== stepId) return;
              q('.k5-buf').textContent = 'xxxxxxxxxxxxxxxx…';
              const hit = i === 2 ? q('.k5-row.can') : q('.k5-row.ret');
              hit.classList.add('bad'); ping(hit);
              if (i === 2) { q('.k5-can').textContent = '78787878'; q('.k5-msg').textContent = 'Canary changed: the program stops safely instead of returning.'; }
              else q('.k5-msg').textContent = 'Without protection, the return address is overwritten.';
            } });
            void chip;
          }
        },
        stop() { stepId++; },
      };
    },
  },
];

// ------------------------------------------------------------------ activities
const ACTS = [
  { id: 's1', title: 'Who can open it?', kind: 'perm-quiz', situation: 'Each question shows a file the way ls -l prints it, and a user. Decide whether the kernel allows the access.', goals: [{ kind: 'score', n: 6, label: 'Get at least 6 of 7 right' }],
    lesson: 'Find the one class that applies (owner, else group, else everyone else), then read only those three bits. Being the owner does not borrow the group\'s bits, even if the owner is also in the group.' },
  { id: 's2', title: 'Set the permissions', kind: 'perm-set', situation: 'Sam is handing in a team report. Sam must be able to read and edit it, teammates may read it, and nobody else may see it. It is a document, so nobody needs to run it.', goals: [{ kind: 'allPass', label: 'Every access test matches' }],
    lesson: 'rw-r----- is mode 640: owner read+write (4+2=6), group read (4), others nothing (0). Giving out the fewest permissions that still work is least privilege applied to files.' },
  { id: 's3', title: 'Least privilege', kind: 'least', situation: 'You are installing a photo editor. It can edit photos from your library, take new photos, and back edits up to the cloud. Decide which permissions to grant.', goals: [{ kind: 'features', label: 'All three features work' }, { kind: 'noExtra', label: 'Nothing extra granted' }],
    lesson: 'Grant exactly what the features need: photo library, camera, and internet access. If the app is ever compromised, the microphone, your contacts and your location stay out of reach.' },
  { id: 's4', title: 'ACL or capability?', kind: 'model-quiz', situation: 'For each task, which way of storing permissions makes it easier: an access control list kept with the object, or capabilities held by the subject?', goals: [{ kind: 'score', n: 4, label: 'Get at least 4 of 5 right' }], realOS: true,
    lesson: 'ACLs answer "who can use this thing?" and make revoking easy. Capabilities answer "what can this program use?" and make passing rights around easy. Real systems combine them.' },
];

const MODEL_QS = [
  { q: 'Show everyone who can read payroll.xlsx.', a: 'acl', why: 'An ACL is stored with the file, so the answer is right there. With capabilities you would have to search every subject.' },
  { q: 'Let a program hand a helper program the right to write one log file, and nothing else.', a: 'cap', why: 'A capability is a token you can pass along. It carries exactly one right to exactly one thing.' },
  { q: 'Take away Alex\'s access to a shared folder, right now.', a: 'acl', why: 'Remove Alex from the folder\'s list and it takes effect immediately. Capabilities that were already handed out are hard to track down and revoke.' },
  { q: 'List every file a sandboxed app could ever touch.', a: 'cap', why: 'The app\'s capabilities are its complete list of rights.' },
  { q: 'After open() succeeds, a process reads the file through a file descriptor without the kernel rechecking the permission bits. Which model is the descriptor like?', a: 'cap', why: 'A file descriptor is a capability-like handle: holding it is what lets you use the file. This is why permissions changed after open() do not affect a file that is already open.' },
];

const MISUSE = { photos: 'read every photo you have', camera: 'take pictures without you knowing', mic: 'record what you say', contacts: 'copy everyone in your contacts', location: 'track where you are', network: 'send anything it can read off the device' };

const REAL_OS = [
  ['Unix and Linux', 'Owner/group/other permission bits on every file, plus optional POSIX ACLs (getfacl and setfacl) for finer control. Linux also splits root\'s powers into separate capabilities (for example CAP_NET_BIND_SERVICE), so a program can get one superpower without all of them.'],
  ['Windows', 'Every file, registry key and process has a security descriptor with an ACL (a DACL) listing which users and groups may do what.'],
  ['Phones', 'Android and iOS give each app its own sandbox and ask you for permissions such as camera or location at the moment they are needed, often with options like "only while using the app".'],
  ['Sandboxing', 'Browsers like Chrome run each site in a separate, restricted process (site isolation), so a compromised page cannot reach other sites or your files.'],
  ['Memory defenses', 'ASLR, non-executable memory (NX/DEP) and stack canaries are standard in Windows, macOS, Linux, iOS and Android, and in compilers such as GCC, Clang and MSVC.'],
];

// ------------------------------------------------------------------ activity state
const S = () => learn.sec;
const act = () => ACTS.find((x) => x.id === S().id);
function genPermQuestions() {
  // 7 questions, a mix of yes and no, including one "owner held to owner bits" trick
  const names = ['report.txt', 'grades.csv', 'build.sh', 'notes.md', 'demo.mp4', 'run-tests', 'budget.xlsx'];
  const bits = () => [...'rwx'].map((c) => (Math.random() < 0.5 ? c : '-')).join('');
  const qs = [];
  let guard = 0;
  while (qs.length < 7 && guard++ < 5000) {
    const wantYes = qs.length % 2 === 0;
    const trick = qs.length === 3;
    const file = { owner: shuffle(Object.keys(USERS))[0], group: shuffle(['team', 'students'])[0], mode: bits() + bits() + bits() };
    const user = trick ? file.owner : shuffle(Object.keys(USERS))[0];
    const access = shuffle(['r', 'w', 'x'])[0];
    const res = permits(who(user), file, access);
    if (trick) { // the owner is denied, although the owner is in the group and the group bits would allow it
      const grp = file.mode.slice(3, 6)['rwx'.indexOf(access)] !== '-';
      if (!(res.cls === 'owner' && !res.allowed && USERS[user].includes(file.group) && grp)) continue;
    } else if (res.allowed !== wantYes) continue;
    qs.push({ file, name: names[qs.length], user, access, res });
  }
  return shuffle(qs);
}
function startSec(id) {
  learn.sec = { id, i: 0, right: 0, last: null, qs: id === 's1' ? genPermQuestions() : id === 's4' ? shuffle(MODEL_QS) : null, mode: '---------', grant: new Set(), ran: false };
}

function renderSec() {
  const a = act(), idx = ACTS.indexOf(a);
  const steps = { 'perm-quiz': ['<b>Read</b> the file listing and the user.', '<b>Decide</b> which class applies.', '<b>Answer</b>, then read why.'], 'perm-set': ['<b>Read</b> the requirements.', '<b>Set</b> the nine permission bits.', '<b>Test</b> every access.'], least: ['<b>Read</b> what the app does.', '<b>Grant</b> permissions.', '<b>Run</b> it, including a buggy update.'], 'model-quiz': ['<b>Read</b> the task.', '<b>Pick</b> the model that makes it easy.', '<b>Learn</b> why.'] }[a.kind];
  $('#main').innerHTML = `
    <div class="level-head">
      <button class="link-btn" data-action="chapter-home">← Chapter 5</button>
      <p class="eyebrow">Try it · step ${idx + 1} of ${ACTS.length}</p>
      <h1>${esc(a.title)}</h1>
      <p class="lede">${esc(a.situation)}</p>
    </div>
    <ol class="how">${steps.map((s) => `<li>${s}</li>`).join('')}</ol>
    <section class="panel laptop-panel">
      <div class="goal-row"><span class="label">Goals</span><ul class="goals">${a.goals.map((g, i) => `<li data-g="${i}"><span class="goal-mark"></span>${esc(g.label)}</li>`).join('')}</ul></div>
      <div id="sec-stage"></div>
      <div id="sec-result"></div>
    </section>`;
  ({ 'perm-quiz': renderPermQuiz, 'perm-set': renderPermSet, least: renderLeast, 'model-quiz': renderModelQuiz })[a.kind]();
}

const markGoals = (passed) => document.querySelectorAll('.goals li').forEach((li, i) => { li.classList.toggle('pass', passed[i]); li.classList.toggle('fail', !passed[i]); });
function resultBox(a, all, extra, nudge) {
  const next = ACTS[ACTS.indexOf(a) + 1];
  if (all) {
    return `<div class="result-box pass"><h3>Every goal met</h3>${extra}<p>${esc(a.lesson)}</p>
      ${a.realOS ? `<div class="real-os"><span class="label">What real systems do</span>${REAL_OS.map(([k, v]) => `<div><b>${esc(k)}</b><p>${esc(v)}</p></div>`).join('')}</div>` : ''}
      <div class="result-actions">${next ? `<button class="btn" data-action="activity" data-id="${next.id}">Next step: ${esc(next.title)}</button>` : '<button class="btn" data-action="chapter-home">Back to Chapter 5</button><button class="btn ghost" data-action="learn-home">All chapters</button>'}</div></div>`;
  }
  return `<div class="result-box fail">${extra}${nudge ? `<div class="nudge"><span class="label">Try this</span><p>${esc(nudge)}</p></div>` : ''}</div>`;
}

// ---- s1: who can open it?
function renderPermQuiz() {
  const st = S(), q = st.qs[st.i];
  if (!q) return finishQuiz(st.right, st.qs.length);
  $('#sec-stage').innerHTML = `<div class="hwq"><span class="label">Question ${st.i + 1} of ${st.qs.length}</span>
    <div class="ls mono">${esc(lsLine(q.file, q.name))}</div>
    <p class="hwq-op">Can <b>${q.user}</b> ${ACCESS_WORDS[q.access]} ${esc(q.name)}?</p>
    <p class="small quiet">${q.user} is in: ${USERS[q.user].join(', ')}</p>
    <div class="result-actions"><button class="btn" data-action="sec-yes">Yes, allowed</button><button class="btn ghost" data-action="sec-no">No, denied</button></div></div>`;
  $('#sec-result').innerHTML = st.last || '';
}
function answerPerm(yes) {
  const st = S(), q = st.qs[st.i], r = q.res;
  const right = yes === r.allowed;
  if (right) st.right++;
  const why = r.cls === 'owner' ? `${q.user} owns the file, so only the owner bits count: ${r.bits}.` : r.cls === 'group' ? `${q.user} is not the owner (${q.file.owner}) but is in group ${q.file.group}, so only the group bits count: ${r.bits}.` : `${q.user} is not the owner and not in group ${q.file.group}, so the "everyone else" bits count: ${r.bits}.`;
  st.last = `<div class="predict-result ${right ? 'right' : 'wrong'}"><b>${right ? 'Correct.' : 'Not quite.'}</b> ${esc(why)} ${ACCESS_WORDS[q.access][0].toUpperCase() + ACCESS_WORDS[q.access].slice(1)} needs ${q.access}: <b>${r.allowed ? 'allowed' : 'denied'}</b>.</div>`;
  st.i++; renderPermQuiz();
}
function finishQuiz(right, total) {
  const a = act(), st = S();
  const passed = [right >= a.goals[0].n];
  markGoals(passed);
  if (passed[0]) markLearnDone(a.id);
  $('#sec-stage').innerHTML = `<div class="hwq"><p class="hwq-op">You got ${right} of ${total}.</p></div>`;
  $('#sec-result').innerHTML = (st.last || '') + resultBox(a, passed[0], '', passed[0] ? null : a.kind === 'perm-quiz' ? 'Ask "which ONE class applies?" first. Then look only at those three letters.' : 'Think about where each model stores its information: with the object (ACL), or with the subject (capability).') + (passed[0] ? '' : '<div class="result-actions"><button class="btn" data-action="sec-retry">Try again</button></div>');
}

// ---- s2: set the permissions
const TESTS = [['sam', 'r', true], ['sam', 'w', true], ['sam', 'x', false], ['alex', 'r', true], ['alex', 'w', false], ['alex', 'x', false], ['jo', 'r', false], ['jo', 'w', false], ['jo', 'x', false]];
function renderPermSet() {
  const st = S(), file = { owner: 'sam', group: 'team', mode: st.mode };
  const cells = ['owner (sam)', 'group (team)', 'everyone else'].map((label, c) => `<tr><th>${label}</th>${[...'rwx'].map((b, k) => { const i = c * 3 + k; return `<td><label class="permbox"><input type="checkbox" data-bit="${i}" id="bit-${i}" ${st.mode[i] !== '-' ? 'checked' : ''}> ${b}</label></td>`; }).join('')}</tr>`).join('');
  $('#sec-stage').innerHTML = `<div class="perm-set">
    <div><span class="label">Permission bits</span><table class="data perm-grid"><tr><th></th><th>read</th><th>write</th><th>run</th></tr>${cells}</table>
      <div class="ls mono">${esc(lsLine(file, 'team-report.docx'))}</div><p class="small quiet">Mode <b class="mono">${modeToOctal(st.mode)}</b></p>
      <button class="btn" data-action="sec-test">Test every access</button></div>
    <div><span class="label">Access tests</span><table class="data"><tr><th>Who</th><th>Wants to</th><th>Should be</th>${st.ran ? '<th>Kernel says</th>' : ''}</tr>
      ${TESTS.map(([u, acc, ok]) => { const r = permits(who(u), file, acc); return `<tr class="${st.ran ? (r.allowed === ok ? 'ok-row' : 'bad-row') : ''}"><td>${u}${u === 'alex' ? ' (team)' : u === 'jo' ? ' (not in team)' : ' (owner)'}</td><td>${ACCESS_WORDS[acc]}</td><td>${ok ? 'allowed' : 'denied'}</td>${st.ran ? `<td>${r.allowed ? 'allowed' : 'denied'} ${r.allowed === ok ? '✓' : '✗'}</td>` : ''}</tr>`; }).join('')}</table></div></div>`;
}
function testPermSet() {
  const a = act(), st = S(); st.ran = true; renderPermSet();
  const file = { owner: 'sam', group: 'team', mode: st.mode };
  const bad = TESTS.filter(([u, acc, ok]) => permits(who(u), file, acc).allowed !== ok);
  const passed = [bad.length === 0];
  markGoals(passed);
  if (passed[0]) markLearnDone(a.id);
  const nudge = bad.length ? `Look at the red rows. For example: ${bad[0][0]} ${permits(who(bad[0][0]), file, bad[0][1]).allowed ? 'can' : 'cannot'} ${ACCESS_WORDS[bad[0][1]]} it, but should ${bad[0][2] ? '' : 'not '}be able to. Which row of checkboxes controls ${bad[0][0]}?` : null;
  $('#sec-result').innerHTML = passed[0] ? resultBox(a, true, `<p>Mode ${modeToOctal(st.mode)} (${st.mode}).</p>`, null) : resultBox(a, false, `<h3>${bad.length} of ${TESTS.length} tests do not match yet</h3>`, nudge);
}

// ---- s3: least privilege
function renderLeast() {
  const st = S();
  $('#sec-stage').innerHTML = `<div class="perm-set">
    <div><span class="label">The app can</span><ul class="feat">${APP_FEATURES.map((f) => `<li>${esc(f.label)}</li>`).join('')}</ul>
      <span class="label">Grant permissions</span><div class="grant">${APP_PERMISSIONS.map((p) => `<label class="check" for="g-${p.id}"><input type="checkbox" id="g-${p.id}" data-perm="${p.id}" ${st.grant.has(p.id) ? 'checked' : ''}> <span>${esc(p.label)}</span></label>`).join('')}</div>
      <button class="btn" data-action="sec-least">Install and run it</button></div>
    <div id="least-out"><p class="quiet small">Grant permissions, then install the app. We will try every feature, then run a buggy update that misuses every permission it has.</p></div></div>`;
}
function runLeast() {
  const a = act(), st = S(), r = evaluateGrant([...st.grant]);
  const passed = [r.working.length === APP_FEATURES.length, r.extra.length === 0];
  markGoals(passed);
  const all = passed.every(Boolean);
  if (all) markLearnDone(a.id);
  const permName = (id) => APP_PERMISSIONS.find((p) => p.id === id).label.toLowerCase();
  $('#least-out').innerHTML = `<span class="label">Features</span><ul class="feat">${APP_FEATURES.map((f) => { const b = r.broken.find((x) => x.id === f.id); return `<li class="${b ? 'bad-row' : 'ok-row'}">${b ? '✗' : '✓'} ${esc(f.label)}${b ? ` <span class="small">(needs ${b.missing.map(permName).join(' and ')})</span>` : ''}</li>`; }).join('')}</ul>
    <span class="label">A buggy update could</span><ul class="feat">${r.exposed.length ? r.exposed.map((p) => `<li class="${r.extra.includes(p) ? 'bad-row' : ''}">${esc(MISUSE[p])}${r.extra.includes(p) ? ' <span class="small">(no feature needed this)</span>' : ''}</li>`).join('') : '<li>nothing: it has no permissions</li>'}</ul>`;
  const nudge = !passed[0] ? 'Some features are broken. Check what each one needs (shown next to it in red).' : 'Every feature works, but the app holds permissions no feature uses. Each one is something a bug could misuse for nothing in return.';
  $('#sec-result').innerHTML = resultBox(a, all, all ? '' : `<h3>Not yet</h3>`, all ? null : nudge);
}

// ---- s4: ACL or capability?
function renderModelQuiz() {
  const st = S(), q = st.qs[st.i];
  if (!q) return finishQuiz(st.right, st.qs.length);
  $('#sec-stage').innerHTML = `<div class="hwq"><span class="label">Task ${st.i + 1} of ${st.qs.length}</span><p class="hwq-op">${esc(q.q)}</p>
    <div class="result-actions"><button class="btn" data-action="sec-acl">ACL (list kept with the object)</button><button class="btn ghost" data-action="sec-cap">Capability (token held by the subject)</button></div></div>`;
  $('#sec-result').innerHTML = st.last || '';
}
function answerModel(choice) {
  const st = S(), q = st.qs[st.i], right = choice === q.a;
  if (right) st.right++;
  st.last = `<div class="predict-result ${right ? 'right' : 'wrong'}"><b>${right ? 'Correct.' : 'Not quite.'}</b> ${q.a === 'acl' ? 'ACL.' : 'Capability.'} ${esc(q.why)}</div>`;
  st.i++; renderModelQuiz();
}

// ------------------------------------------------------------------ register
registerChapter({
  id: 'security', number: 5, part: 'applied', status: 'ready',
  title: 'Security',
  tagline: 'Keeping programs and people out of each other\'s business',
  intro: 'See how the OS keeps processes apart and decides who may touch what, then set the rules yourself.',
  scenes: SCENES,
  activities: ACTS.map((x) => ({ id: x.id, title: x.title })),
  startActivity(id) { startSec(id); },
  renderActivity() { renderSec(); },
  stop() {},
  topics: [
    'Protection vs security: mechanisms vs policy',
    'Isolation: kernel mode and separate address spaces',
    'Users, groups and file permissions',
    'Access control lists vs capabilities',
    'The principle of least privilege',
    'Memory-safety bugs and OS defenses: stack canaries, non-executable memory, ASLR',
    'Sandboxing',
  ],
  realWorld: 'Builds directly on Hardware (kernel mode) and Memory (each process has its own page table, so it cannot even name another process\'s memory).',
  handles: [
    { type: 'scene', title: 'Authentication: how login works', idea: 'Show password hashing with a salt: the OS stores a slow hash, not the password, and compares hashes at login. Explain why reused passwords are dangerous and why multi-factor helps.' },
    { type: 'activity', title: 'setuid and privilege escalation, safely', idea: 'Show how passwd can change a root-owned file through setuid, and why setuid programs must be tiny and careful. Keep it conceptual.' },
    { type: 'activity', title: 'Build a sandbox policy', idea: 'Give an app a policy (which files, which network hosts) and run requests against it, as in macOS App Sandbox or seccomp. Needs a small, tested policy-matching engine.' },
    { type: 'engine', title: 'POSIX ACL evaluation', idea: 'Extend src/sim/security.js with ACL entries and the mask entry, following POSIX.1e order (owner, named users, groups, other). Test against getfacl examples.' },
  ],
});

// ------------------------------------------------------------------ events (only while a Chapter 5 activity is open)
const inSec = () => learn.chapter === 'security' && learn.mode === 'activity' && learn.sec;
document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-action]');
  if (!el || el.disabled || !inSec()) return;
  const a = el.dataset.action;
  if (a === 'sec-yes') answerPerm(true);
  else if (a === 'sec-no') answerPerm(false);
  else if (a === 'sec-acl') answerModel('acl');
  else if (a === 'sec-cap') answerModel('cap');
  else if (a === 'sec-test') testPermSet();
  else if (a === 'sec-least') runLeast();
  else if (a === 'sec-retry') { startSec(S().id); renderSec(); }
});
document.addEventListener('change', (e) => {
  if (!inSec()) return;
  const st = S();
  if (e.target.dataset.bit !== undefined) {
    const i = Number(e.target.dataset.bit), m = [...st.mode];
    m[i] = e.target.checked ? 'rwx'[i % 3] : '-'; st.mode = m.join(''); st.ran = false;
    renderPermSet(); $('#sec-result').innerHTML = ''; document.querySelectorAll('.goals li').forEach((li) => li.classList.remove('pass', 'fail'));
  }
  if (e.target.dataset.perm) { e.target.checked ? st.grant.add(e.target.dataset.perm) : st.grant.delete(e.target.dataset.perm); }
});
