// Chapter 2 — Memory: every program thinks it has the whole machine to itself.
// Scenes: virtual vs physical addresses, one block per program, fragmentation, pages and frames, translation,
// the TLB, page faults.
// Activities: find a hole (contiguous allocation), translate addresses (quiz), watch page faults, pick victims by
// hand, compare policies, Bélády's anomaly. Every number shown comes from src/sim/alloc.js, src/sim/memory.js or
// src/sim/paging.js, which are tested in test/alloc.test.js, test/memory.test.js and test/starter-engines.test.js.
// Runs in its own block scope (see build.mjs).

// ------------------------------------------------------------------ shared data
const PAGE = 4096; // 4 KB pages, as on x86-64 and most systems
const MUSIC_TABLE = { 0: { frame: 5, valid: true }, 1: { frame: 2, valid: true }, 2: { frame: 0, valid: false }, 3: { frame: 7, valid: true }, 4: { frame: 0, valid: false }, 5: { frame: 0, valid: true } };
const SGG = [7, 0, 1, 2, 0, 3, 0, 4, 2, 3, 0, 3, 2, 1, 2, 0, 1, 7, 0, 1]; // Silberschatz, ch. 10
const BELADY = [1, 2, 3, 4, 1, 2, 5, 1, 2, 3, 4, 5];
const POLICY_NAMES = { fifo: 'FIFO (evict the oldest page)', lru: 'LRU (evict the least recently used page)', clock: 'Clock (second chance)', opt: 'Optimal (evict the page needed furthest in the future)' };
const pt = (x, y) => ({ left: `${(x / 800) * 100}%`, top: `${(y / 320) * 100}%` });
const place = (el, x, y, opts) => glide(el, [x, y], opts); // animated move (see glide in learn-core.js)

// ---- contiguous allocation (scenes 2.2 and 2.3, activity m0): every state comes from src/sim/alloc.js (tested)
const AL_KB = 720 / 1024; // stage units per KB: RAM is drawn from x = 40 to 760
const AL = { blk: (mem, n) => mem.blocks.find((b) => b.name === n) };
AL.s1 = [['Browser', 190], ['Music', 100], ['Editor', 200]].reduce((m, [n, s]) => allocPlace(m, allocChoose(m, s, 'first'), n, s), ALLOC_START);
AL.s3 = allocFree(AL.s1, 'Browser');
AL.music = AL.blk(AL.s1, 'Music');
AL.holes = allocHoles(AL.s3);
AL.holeSizes = AL.holes.map((h) => h.size);
AL.picks = ['first', 'best', 'worst'].map((policy) => ({ policy, start: AL.s3.blocks[allocChoose(AL.s3, 150, policy)].start }));
AL.pickText = (() => {
  const by = AL.holes.map((h) => ({ h, names: AL.picks.filter((p) => p.start === h.start).map((p) => ALLOC_NAMES[p.policy].toLowerCase()) })).filter((x) => x.names.length);
  return `Here ${by.map((x) => `${x.names.join(' and ')} choose${x.names.length === 1 ? 's' : ''} the ${x.h.size} KB hole`).join(', and ')}.`.replace(/^Here f/, 'Here f');
})();
const FR = (() => {
  const run = allocSimulate(ALLOC_START, ALLOC_TRACE, 'first');
  const fail = run.failures[0];
  const mem = run.steps[fail.i].mem; // the request failed, so memory is as it was just before it
  const { mem: compacted, moved } = allocCompact(mem, ['OS']);
  const pages = Math.ceil(fail.size / 4);
  let left = pages * 4;
  const pieces = [];
  for (const h of allocHoles(mem)) { const take = Math.min(Math.floor(h.size / 4) * 4, left); if (take > 0) { pieces.push({ start: h.start, size: take }); left -= take; } }
  return { fail, mem, compacted, moved, pages, pieces };
})();
/** RAM as a bar of blocks. opts: y, hl (names to highlight; null = holes), fresh (names that fade in), only ('used' | 'holes'). */
function memBarSVG(mem, opts = {}) {
  const y = opts.y ?? 140, h = 64;
  return mem.blocks.filter((b) => !opts.only || (opts.only === 'used') === !!b.name).map((b) => {
    const x = 40 + b.start * AL_KB, w = b.size * AL_KB;
    const cls = b.name === 'OS' ? 'al-os' : b.name ? 'al-used' : 'al-hole';
    const label = w > 44 ? `<text x="${x + w / 2}" y="${y + 28}"${w > 84 ? '' : ' class="small"'}>${esc(b.name || 'free')}</text><text x="${x + w / 2}" y="${y + 50}" class="small">${b.size} KB</text>` : '';
    return `<g class="al-blk ${cls}${(opts.hl || []).includes(b.name) ? ' hl' : ''}${(opts.fresh || []).includes(b.name) ? ' al-fresh' : ''}" data-n="${esc(b.name || '')}" style="--d:${Math.max(0, (opts.fresh || []).indexOf(b.name)) * 220}ms"><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="4"/>${label}</g>`;
  }).join('');
}

// ------------------------------------------------------------------ scenes
const T3 = translate(0x3A7F, PAGE, MUSIC_TABLE); // the worked example in scene 2.5, computed by the tested engine
const SCENES = [
  {
    id: 'same-address', title: 'Same address, different places',
    steps: [
      'The music player stores its volume setting at address 0x1000.',
      'The editor stores the letter you just typed at address 0x1000 too. Same number.',
      'If both went straight to RAM location 0x1000, the editor would overwrite the music\'s volume. Every program would have to avoid every other program\'s addresses.',
      'Instead, the addresses a program uses are virtual. The MMU (memory management unit, part of the CPU) translates each one to a physical address in RAM, and the translation is different for each process.',
      'Each process has its own private map, so one process cannot even name another\'s memory. That is the basis of isolation, which the Security chapter builds on.',
    ],
    build(stage) {
      stage.innerHTML = `<svg viewBox="0 0 800 320" class="scene-svg" role="img" aria-label="Two programs using the same virtual address">
        <g><rect x="30" y="40" width="200" height="80" rx="8"/><text x="130" y="74">Music</text><text x="130" y="100" class="small">uses address 0x1000</text></g>
        <g><rect x="30" y="200" width="200" height="80" rx="8"/><text x="130" y="234">Editor</text><text x="130" y="260" class="small">uses address 0x1000</text></g>
        <g class="fade s21-mmu"><path d="M230 80 L320 150"/><path d="M230 240 L320 170"/><path d="M470 160 L560 160"/>
          <rect x="320" y="125" width="150" height="70" rx="8" class="accent"/><text x="395" y="158">MMU</text><text x="395" y="180" class="small">translates</text></g>
        <g class="fade s21-maps"><text x="395" y="232" class="small">Music: 0x1000 → frame 4</text><text x="395" y="252" class="small">Editor: 0x1000 → frame 2</text></g>
        <rect x="560" y="10" width="210" height="300" rx="8"/><text x="665" y="34">Physical RAM</text>
        ${[0, 1, 2, 3, 4, 5].map((i) => `<g class="s21-frame" data-f="${i}"><rect x="575" y="${46 + i * 43}" width="180" height="36" rx="4"/><text x="590" y="${69 + i * 43}" class="k">frame ${i}</text></g>`).join('')}
      </svg>
      <div class="token s21-m">volume = 7</div><div class="token s21-e alt">'h'</div>`;
      const m = stage.querySelector('.s21-m'), e = stage.querySelector('.s21-e');
      const frame = (i) => stage.querySelector(`.s21-frame[data-f="${i}"]`);
      return {
        step(i) {
          stage.querySelector('.s21-mmu').classList.toggle('show', i >= 3);
          stage.querySelector('.s21-maps').classList.toggle('show', i >= 4);
          frame(1).classList.toggle('bad', i === 2);
          frame(2).classList.toggle('hl', i >= 3); frame(4).classList.toggle('hl', i >= 3);
          m.style.opacity = '1'; e.style.opacity = i >= 1 ? '1' : '0';
          if (i <= 1) { place(m, 300, 80); place(e, 300, 240); if (i === 1) ping(e, 100); }
          // both values head for the same RAM spot: they collide, and the frame flashes red
          if (i === 2) { place(m, 700, 98); place(e, 718, 118, { delay: 250, onArrive: () => ping(frame(1)) }); }
          // through the MMU instead: each one goes via the MMU to its own frame
          if (i >= 3) { place(m, 712, 236, { onArrive: () => ping(frame(4)) }); place(e, 712, 150, { delay: 200, onArrive: () => ping(frame(2)) }); if (i === 3) ping(stage.querySelector('.s21-mmu')); } // right half of the frame, clear of its label
        },
      };
    },
  },
  {
    id: 'contiguous', title: 'One block per program',
    steps: [
      'Before paging, the simplest way to share RAM was to give each program one unbroken block. On this 1 MB machine, the OS keeps the first 128 KB for itself.',
      `Programs start one after another, and each gets the next free block: the browser (${AL.blk(AL.s1, 'Browser').size} KB), the music player (${AL.blk(AL.s1, 'Music').size} KB), the editor (${AL.blk(AL.s1, 'Editor').size} KB).`,
      `The CPU checks every address against two registers: base, where the block starts (${AL.music.start} KB for the music player), and limit, its size (${AL.music.size} KB). Address 40 KB becomes ${AL.music.start} + 40 = ${AL.music.start + 40} KB. Address 120 KB is past the limit, so the CPU traps: no program can reach another's block.`,
      'The browser exits. Its block becomes a hole: free memory with programs on both sides.',
      `Chat needs 150 KB, and two holes are big enough: ${AL.holeSizes.join(' KB and ')} KB. First fit takes the first hole that fits, best fit the smallest, worst fit the largest. ${AL.pickText}`,
    ],
    build(stage) {
      stage.innerHTML = `<svg viewBox="0 0 800 320" class="scene-svg" role="img" aria-label="Programs in contiguous blocks of RAM">
        <text x="400" y="40" class="small">Physical RAM, 0 to 1024 KB</text>
        <g class="s2c-bar"></g>
        <text x="40" y="236" class="small l">0</text><text x="760" y="236" class="small" style="text-anchor:end">1024 KB</text>
        <g class="fade s2c-regs"><text x="${40 + (AL.music.start + AL.music.size / 2) * AL_KB}" y="92" class="small">base ${AL.music.start} KB · limit ${AL.music.size} KB</text>
          <path d="M${40 + AL.music.start * AL_KB} 104 V118 M${40 + AL.music.start * AL_KB} 111 H${40 + (AL.music.start + AL.music.size) * AL_KB} M${40 + (AL.music.start + AL.music.size) * AL_KB} 104 V118"/></g>
        <g class="s2c-picks"></g>
      </svg>`;
      const bar = stage.querySelector('.s2c-bar'), picks = stage.querySelector('.s2c-picks');
      let last = -1;
      return {
        step(i) {
          const mem = i === 0 ? ALLOC_START : i <= 2 ? AL.s1 : AL.s3;
          bar.innerHTML = memBarSVG(mem, { y: 140, fresh: i === 1 && last < 1 ? ['Browser', 'Music', 'Editor'] : [], hl: i === 2 ? ['Music'] : i === 3 ? [null] : [] });
          stage.querySelector('.s2c-regs').classList.toggle('show', i === 2);
          picks.innerHTML = i === 4 ? AL.holes.map((h) => `<g class="s2c-pick"><text x="${40 + (h.start + h.size / 2) * AL_KB}" y="262" class="small">${esc(AL.picks.filter((p) => p.start === h.start).map((p) => ALLOC_NAMES[p.policy].toLowerCase()).join(' · ') || ' ')}</text></g>`).join('') : '';
          if (i === 3 && last < 3) ping(bar.querySelector('.al-hole'));
          last = i;
        },
      };
    },
  },
  {
    id: 'fragmentation', title: 'Holes everywhere',
    steps: [
      `Later the same day, many programs have started and exited, placed by first fit. The free memory is now ${allocStats(FR.mem).holes} holes, scattered between programs.`,
      `The backup needs ${FR.fail.size} KB. ${FR.fail.free} KB is free in total, but the biggest hole is only ${FR.fail.largest} KB, and a program's block must be in one piece. The backup is turned away. This is external fragmentation.`,
      `Compaction: the OS slides the programs down so the holes merge into one ${FR.fail.free} KB hole, and now the backup fits. But the OS had to copy ${FR.moved} KB, stop each program it moved, and update its base register.`,
      `Paging avoids the problem. The backup's ${FR.pages} pages (4 KB each) can go in any ${FR.pages} free frames, wherever they are. The waste moves inside: the last page of a program may be partly empty (internal fragmentation), less than one page per program.`,
      'Textbooks report that first fit can leave about a third of memory unusable this way: for every N blocks in use, about N/2 more are lost to holes (the 50-percent rule). That is a big reason programs get paged memory on modern systems. The same placement choices remain inside programs, where malloc picks holes in the heap.',
    ],
    build(stage) {
      const used = FR.mem.blocks.filter((b) => b.name);
      const dx = Object.fromEntries(used.map((b) => [b.name, (FR.compacted.blocks.find((c) => c.name === b.name).start - b.start) * AL_KB]));
      const top = FR.compacted.blocks[FR.compacted.blocks.length - 1];
      stage.innerHTML = `<svg viewBox="0 0 800 320" class="scene-svg" role="img" aria-label="External fragmentation, compaction and paging">
        <g class="fade s2f-req"><rect x="300" y="40" width="200" height="44" rx="8" class="s2f-reqbox"/><text x="400" y="68">Backup needs ${FR.fail.size} KB</text></g>
        <g class="s2f-holes">${memBarSVG(FR.mem, { y: 130, only: 'holes' })}</g>
        <g class="fade s2f-merged"><g class="al-blk al-hole"><rect x="${40 + top.start * AL_KB}" y="130" width="${top.size * AL_KB}" height="64" rx="4"/></g></g>
        <g class="s2f-used">${memBarSVG(FR.mem, { y: 130, only: 'used' })}</g>
        <g class="fade s2f-fit"><g class="al-blk al-new"><rect x="${40 + top.start * AL_KB}" y="130" width="${FR.fail.size * AL_KB}" height="64" rx="4"/><text x="${40 + (top.start + FR.fail.size / 2) * AL_KB}" y="168">Backup</text></g></g>
        <g class="fade s2f-pages">${FR.pieces.map((p) => `<g class="al-blk al-new"><rect x="${40 + p.start * AL_KB}" y="130" width="${p.size * AL_KB}" height="64" rx="4"/>${p.size * AL_KB > 46 ? `<text x="${40 + (p.start + p.size / 2) * AL_KB}" y="160" class="small">Backup</text><text x="${40 + (p.start + p.size / 2) * AL_KB}" y="180" class="small">${p.size / 4} pages</text>` : ''}</g>`).join('')}</g>
        <text x="40" y="226" class="small l">0</text><text x="760" y="226" class="small" style="text-anchor:end">1024 KB</text>
        <text x="400" y="270" class="small s2f-note"></text>
      </svg>`;
      const q = (s) => stage.querySelector(s);
      return {
        step(i) {
          q('.s2f-req').classList.toggle('show', i >= 1 && i <= 3);
          q('.s2f-req').classList.toggle('bad', i === 1);
          stage.querySelectorAll('.s2f-used .al-blk').forEach((g) => { g.style.transform = i === 2 ? `translateX(${dx[g.dataset.n] || 0}px)` : ''; });
          q('.s2f-holes').style.opacity = i === 2 ? '0' : '1';
          q('.s2f-merged').classList.toggle('show', i === 2);
          q('.s2f-fit').classList.toggle('show', i === 2);
          q('.s2f-pages').classList.toggle('show', i === 3);
          q('.s2f-holes').classList.toggle('nolabel', i === 3); // the holes are partly filled now: their sizes no longer apply
          stage.querySelectorAll('.s2f-holes .al-hole').forEach((g) => g.classList.toggle('hl', i === 0 || i === 1));
          q('.s2f-note').textContent = i <= 1 ? `free: ${FR.fail.free} KB in ${allocStats(FR.mem).holes} holes · biggest hole: ${FR.fail.largest} KB` : i === 2 ? `copied ${FR.moved} KB to make one hole` : i === 3 ? `${FR.pages} pages in ${FR.pieces.length} separate places, no copying` : '';
        },
      };
    },
  },
  {
    id: 'pages-frames', title: 'Pages and frames',
    steps: [
      'The OS manages memory in fixed-size chunks. A process\'s virtual memory is cut into pages, usually 4 KB each.',
      'Physical RAM is cut into frames of the same size. Any page can go in any frame, so a program\'s pages can be scattered all over RAM.',
      'The page table records which frame holds each page. Every process has its own page table, and its PCB from Chapter 1 points to it.',
      'Some pages are not in RAM at all and are marked invalid. Their contents are on disk, or they have not been used yet. Touching one causes a page fault (scene 2.7).',
    ],
    build(stage) {
      const rows = [0, 1, 2, 3, 4, 5];
      const ok = (p) => MUSIC_TABLE[p].valid;
      stage.innerHTML = `<svg viewBox="0 0 800 320" class="scene-svg" role="img" aria-label="Pages mapped to frames through a page table">
        <text x="115" y="22" class="small">Music's virtual memory</text>
        ${rows.map((p) => `<g class="s22-page${ok(p) ? '' : ' inv'}"><rect x="30" y="${36 + p * 46}" width="170" height="38" rx="4"/><text x="115" y="${61 + p * 46}">page ${p}</text></g>`).join('')}
        <g class="fade s22-pt"><text x="380" y="22" class="small">Music's page table</text>
          ${rows.map((p) => `<g class="s22-row${ok(p) ? '' : ' inv'}" style="--d:${p * 90}ms"><rect x="290" y="${36 + p * 46}" width="180" height="38" rx="4"/><text x="380" y="${61 + p * 46}">${p} → ${ok(p) ? `frame ${MUSIC_TABLE[p].frame}` : 'invalid'}</text></g>`).join('')}</g>
        <g class="fade s22-ram"><text x="670" y="22" class="small">Physical RAM</text>
          ${[0, 1, 2, 3, 4, 5, 6, 7].map((f) => { const owner = rows.find((p) => ok(p) && MUSIC_TABLE[p].frame === f); return `<g class="s22-frame${owner !== undefined ? ' own' : ''}"><rect x="570" y="${34 + f * 35}" width="200" height="29" rx="4"/><text x="585" y="${54 + f * 35}" class="k">frame ${f}${owner !== undefined ? `<tspan class="own-lbl">  ← page ${owner}</tspan>` : ''}</text></g>`; }).join('')}</g>
      </svg>`;
      let last = 0;
      const frames = stage.querySelectorAll('.s22-frame'), pages = stage.querySelectorAll('.s22-page');
      return {
        step(i) {
          stage.querySelector('.s22-ram').classList.toggle('show', i >= 1);
          stage.querySelector('.s22-pt').classList.toggle('show', i >= 2);
          stage.classList.toggle('s22-mapped', i >= 2);
          stage.classList.toggle('s22-invalid', i >= 3);
          // each page travels through its page-table row to the frame that holds it
          if (i === 2 && last < 2) {
            rows.filter(ok).forEach((p, n) => {
              const f = MUSIC_TABLE[p].frame;
              flyChip(stage, `page ${p}`, [115, 55 + p * 46], [[380, 55 + p * 46], [670, 48.5 + f * 35]], { delay: 300 + n * 260, onArrive: () => { frames[f].classList.add('got'); ping(frames[f]); } });
            });
          }
          if (i < 2) frames.forEach((fr) => fr.classList.remove('got')); // labels reappear only when their page lands
          if (i >= 2 && last >= 2) frames.forEach((fr) => fr.classList.add('got'));
          // the invalid pages shake: there is nowhere for them to go
          if (i === 3 && last < 3) rows.filter((p) => !ok(p)).forEach((p) => ping(pages[p], 200));
          last = i;
        },
      };
    },
  },
  {
    id: 'translate', title: 'Translating an address',
    steps: [
      `The music player reads address ${hex(0x3A7F)}.`,
      `With 4 KB pages, the last 12 bits are the offset inside the page. In hex that is exactly the last 3 digits: ${hex(T3.offset, 3)}. The rest is the page number: ${T3.page}.`,
      `The MMU looks up page ${T3.page} in the page table. It is in frame ${T3.frame}.`,
      `Keep the offset and swap the page number for the frame number: the physical address is ${hex(T3.paddr)}.`,
      'This happens on every single memory access, billions of times per second. That is why it is done in hardware.',
    ],
    build(stage) {
      const v = hex(0x3A7F).slice(2), p = hex(T3.paddr).slice(2);
      stage.innerHTML = `<div class="s23">
        <div class="s23-col"><span class="label">Virtual address</span>
          <div class="s23-addr mono"><span class="x">0x</span><span class="pg">${v.slice(0, -3)}</span><span class="off">${v.slice(-3)}</span></div>
          <div class="s23-parts fade"><span class="pg">page ${T3.page}</span><span class="off">offset ${hex(T3.offset, 3)}</span></div></div>
        <div class="s23-col"><span class="label">Page table</span>
          <table class="s23-table mono">${[0, 1, 2, 3, 4, 5].map((r) => `<tr class="${r === T3.page ? 'target' : ''}${MUSIC_TABLE[r].valid ? '' : ' inv'}"><td>${r}</td><td>${MUSIC_TABLE[r].valid ? `frame ${MUSIC_TABLE[r].frame}` : 'invalid'}</td></tr>`).join('')}</table></div>
        <div class="s23-col"><span class="label">Physical address</span>
          <div class="s23-addr mono fade s23-out"><span class="x">0x</span><span class="fr">${p.slice(0, -3)}</span><span class="off">${p.slice(-3)}</span></div>
          <div class="s23-parts fade s23-out"><span class="fr">frame ${T3.frame}</span><span class="off">same offset</span></div></div>
      </div>`;
      let last = 0;
      const q = (sel) => stage.querySelector(sel);
      const reveal = (on) => stage.querySelectorAll('.s23-out').forEach((el) => el.classList.toggle('show', on));
      return {
        step(i) {
          stage.classList.toggle('s23-split', i >= 1);
          q('.s23-parts').classList.toggle('show', i >= 1);
          // the page number travels to the page table, and its row lights up when it lands
          if (i === 2 && last < 2) { stage.classList.remove('s23-look'); flyChip(stage, String(T3.page), q('.s23-col .s23-addr .pg'), q('.s23-table tr.target'), { onArrive: () => { stage.classList.add('s23-look'); ping(q('.s23-table tr.target td')); } }); }
          else stage.classList.toggle('s23-look', i >= 2);
          // the frame number comes from the table, the offset comes straight across; the answer appears when both land
          if (i === 3 && last < 3) {
            reveal(false);
            const outAddr = stage.querySelectorAll('.s23-addr')[1];
            flyChip(stage, String(T3.frame), q('.s23-table tr.target'), outAddr.querySelector('.fr'), { cls: 'alt' });
            flyChip(stage, hex(T3.offset, 3).slice(2), stage.querySelector('.s23-addr .off'), outAddr.querySelector('.off'), { delay: 250, onArrive: () => { reveal(true); ping(outAddr); } });
          } else if (i !== 3 || last >= 3) reveal(i >= 3);
          last = i;
        },
      };
    },
  },
  {
    id: 'tlb', title: 'The TLB: a shortcut',
    steps: [
      'The page table itself lives in RAM. Looking it up on every access would mean two trips to memory for every one the program asked for.',
      'So the CPU keeps a small, very fast cache of recent translations: the TLB (translation lookaside buffer).',
      'TLB hit: the translation for page 3 is already there, so there is no extra trip. Programs touch the same pages again and again (locality), so most lookups hit.',
      'TLB miss: page 1 is not in the TLB. The CPU walks the page table in RAM, then keeps the translation in the TLB for next time.',
    ],
    build(stage) {
      stage.innerHTML = `<svg viewBox="0 0 800 320" class="scene-svg" role="img" aria-label="TLB hit and miss">
        <rect x="30" y="30" width="320" height="260" rx="8"/><text x="190" y="58">CPU</text>
        <g class="fade s24-tlb"><rect x="60" y="120" width="260" height="150" rx="8" class="accent"/><text x="190" y="146" class="small">TLB (recent translations)</text>
          <g class="s24-row" data-r="3"><rect x="80" y="160" width="220" height="28" rx="4"/><text x="190" y="180" class="small">page 3 → frame 7</text></g>
          <g class="s24-row" data-r="0"><rect x="80" y="194" width="220" height="28" rx="4"/><text x="190" y="214" class="small">page 0 → frame 5</text></g>
          <g class="s24-row fade" data-r="1"><rect x="80" y="228" width="220" height="28" rx="4"/><text x="190" y="248" class="small">page 1 → frame 2</text></g></g>
        <rect x="470" y="30" width="300" height="260" rx="8"/><text x="620" y="58">RAM</text>
        <g class="s24-pt"><rect x="500" y="110" width="240" height="150" rx="8"/><text x="620" y="140" class="small">Page table (every page)</text>
          <text x="620" y="175" class="small">0 → 5 · 1 → 2 · 2 → invalid</text><text x="620" y="200" class="small">3 → 7 · 4 → invalid · 5 → 0</text></g>
        <path class="s24-trip" d="M350 160 H468" marker-end="url(#s24a)"/>
        <defs><marker id="s24a" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" class="arrowhead"/></marker></defs>
      </svg>
      <div class="token s24-tok">page 3?</div>`;
      const tok = stage.querySelector('.s24-tok');
      const row = (r) => stage.querySelector(`.s24-row[data-r="${r}"]`);
      let stepId = 0;
      return {
        step(i) {
          const id = ++stepId; // a later step cancels this one's remaining hops
          const then = (fn) => () => { if (id === stepId) fn(); };
          stage.querySelector('.s24-tlb').classList.toggle('show', i >= 1);
          stage.querySelector('.s24-pt').classList.toggle('hl', i === 0);
          stage.querySelector('.s24-trip').classList.toggle('on', i === 0 || i === 3);
          row(3).classList.remove('hl'); row(1).classList.toggle('show', false); row(1).classList.remove('hl');
          setStagePos(tok, 190, 95);
          tok.textContent = i === 3 ? 'page 1?' : 'page 3?';
          ping(tok);
          // no TLB yet: every lookup is a trip to the page table in RAM
          if (i === 0) place(tok, 620, 230, { delay: 300, onArrive: then(() => ping(stage.querySelector('.s24-pt'))) });
          // hit: the answer is right there in the TLB
          if (i === 2) place(tok, 330, 174, { delay: 300, onArrive: then(() => { row(3).classList.add('hl'); ping(row(3)); }) });
          // miss: check the TLB (not there), walk the page table in RAM, then remember the answer in the TLB
          if (i === 3) {
            place(tok, 330, 214, { delay: 300 })
              .then(then(() => place(tok, 620, 230, { onArrive: then(() => ping(stage.querySelector('.s24-pt'))) })))
              .then(then(() => setTimeout(then(() => { row(1).classList.add('show', 'hl'); place(tok, 330, 242, { onArrive: then(() => ping(row(1))) }); }), 1300)));
          }
        },
        stop() { stepId++; },
      };
    },
  },
  {
    id: 'fault', title: 'A page fault',
    steps: [
      'The music player touches page 4, which its page table marks invalid: it is not in RAM.',
      'The MMU cannot translate the address, so the CPU traps into the kernel. This trap is a page fault.',
      'The kernel needs a free frame. Here frame 6 is free. If none were free, it would have to evict a page, and which page to pick is the subject of the activities.',
      'The kernel reads the page from disk. That is slow, so the music player goes to the Waiting state from Chapter 1 and other processes run in the meantime.',
      'When the data arrives, the kernel puts it in the frame, marks page 4 valid, and restarts the instruction. The program never notices; it just ran a little slower.',
    ],
    build(stage) {
      stage.innerHTML = `<svg viewBox="0 0 800 320" class="scene-svg" role="img" aria-label="Handling a page fault">
        <g class="s25-proc"><rect x="20" y="40" width="160" height="76" rx="8"/><text x="100" y="72">Music</text><text x="100" y="98" class="small s25-state">Running</text></g>
        <g class="s25-mmu"><rect x="240" y="40" width="150" height="76" rx="8"/><text x="315" y="84">MMU</text></g>
        <g class="s25-kernel fade"><rect x="450" y="40" width="170" height="76" rx="8" class="accent"/><text x="535" y="72">Kernel</text><text x="535" y="98" class="small">page fault handler</text></g>
        <path d="M180 78 H238"/><path class="fade s25-trap" d="M390 78 H448"/>
        ${[4, 5, 6, 7].map((f, i) => `<g class="s25-frame" data-f="${f}"><rect x="${150 + i * 110}" y="210" width="100" height="70" rx="6"/><text x="${200 + i * 110}" y="236" class="small">frame ${f}</text><text x="${200 + i * 110}" y="262" class="small">${f === 6 ? 'free' : 'in use'}</text></g>`).join('')}
        <g class="s25-disk"><rect x="640" y="150" width="140" height="130" rx="8"/><text x="710" y="180">Disk</text></g>
      </svg>
      <div class="token s25-tok">page 4</div>`;
      const tok = stage.querySelector('.s25-tok');
      return {
        step(i) {
          stage.querySelector('.s25-kernel').classList.toggle('show', i >= 1);
          stage.querySelector('.s25-trap').classList.toggle('show', i >= 1);
          stage.querySelector('.s25-mmu').classList.toggle('bad', i === 1);
          stage.querySelector('.s25-frame[data-f="6"]').classList.toggle('hl', i >= 2);
          stage.querySelector('.s25-disk').classList.toggle('hl', i === 3);
          stage.querySelector('.s25-state').textContent = i === 3 ? 'Waiting' : 'Running';
          stage.querySelector('.s25-proc').classList.toggle('bad', i === 3);
          const g = (sel) => stage.querySelector(sel);
          if (i === 0) place(tok, 100, 140, { onArrive: () => ping(g('.s25-proc')) });
          if (i === 1) place(tok, 315, 140, { onArrive: () => { ping(g('.s25-mmu')); ping(g('.s25-kernel'), 350); } });
          if (i === 2) place(tok, 535, 140, { onArrive: () => ping(g('.s25-frame[data-f="6"]')) });
          if (i === 3) place(tok, 710, 235, { onArrive: () => ping(g('.s25-disk')) });
          if (i === 4) place(tok, 420, 262, { onArrive: () => ping(g('.s25-frame[data-f="6"]')) }); // lands in frame 6
        },
      };
    },
  },
];

// ------------------------------------------------------------------ activities
const ALLOC_HOW_LONG = {
  first: 'First fit scans from address 0 and takes the first hole big enough. It is fast, and tends to leave small holes near the start.',
  best: 'Best fit takes the smallest hole that is big enough (the lowest address if two are the same size). It leaves the smallest leftover, which can be too small to use.',
  worst: 'Worst fit takes the largest hole, so the leftover is as big as possible. It breaks up the big holes first.',
  next: 'Next fit is first fit that starts searching where the last placement ended, and wraps around to address 0.',
};
const yesNo = (q, yesTest, yes = 'Yes', no = 'No') => ({ q, options: [{ label: yes, test: yesTest }, { label: no, test: (r) => !yesTest(r) }] });
const ACTS = [
  {
    id: 'm0', title: 'Find a hole', kind: 'alloc', knob: 'place',
    situation: 'No paging yet: every program needs one unbroken block of RAM. The machine has 1024 KB and the OS uses the first 128 KB. Programs start and exit in the order on the tape, and you choose the rule the OS uses to pick a hole for each one.',
    task: 'Pick a placement policy, predict, and run. Find a policy that fits every program.',
    predict: yesNo('Will every program get a block of memory with this policy?', (r) => r.failures.length === 0),
    goals: [{ kind: 'allFit', label: 'Find a policy that fits every program' }, { kind: 'tries', n: 2, label: 'Try at least 2 policies' }],
    nudge: 'Look at the moment it fails: enough memory is free, but it is split into holes. Which policy fills the smallest hole that fits, so the big holes stay in one piece?',
    lesson: 'Best fit won here: it filled small holes snugly and kept a big hole whole for the backup. It does not always win. On other workloads it leaves slivers too small for anything, and first fit or worst fit does better. No placement rule prevents external fragmentation. Compaction fixes it by copying memory, which is slow. Paging avoids it, because any free frame can hold any page.',
  },
  {
    id: 'm1', title: 'Translate the address', kind: 'quiz',
    situation: 'This is exactly what the MMU does on every memory access, and a classic exam question. The page size is 4 KB, so the last 3 hex digits of an address are the offset.',
    task: 'Use the page table to turn each virtual address into a physical address, or say it causes a page fault.',
    goals: [{ kind: 'correct', n: 3, label: 'Get 3 right' }],
    lesson: 'Split the address into page and offset, look up the page, and swap in the frame number. An invalid entry means a page fault, which the kernel handles by loading the page from disk.',
  },
  {
    id: 'm2', title: 'Watch page faults', kind: 'run', policy: 'fifo', frames: 3, refs: SGG, knob: null,
    situation: 'A program touches 6 different pages, in the order on the tape, but only 3 frames of RAM are free. When a page it needs is not in RAM, that is a page fault: the page must be read from disk, and something already in RAM may have to go. This OS evicts the page that has been in RAM the longest (FIFO).',
    task: 'Nothing to change. Predict, then watch the pages move between disk and RAM.',
    predict: { q: 'Out of these 20 memory accesses, how many will be page faults?', options: [{ label: 'Fewer than 5', test: (r) => r.faults < 5 }, { label: '5 to 10', test: (r) => r.faults >= 5 && r.faults <= 10 }, { label: 'More than 10', test: (r) => r.faults > 10 }] },
    goals: [{ kind: 'runs', n: 1, label: 'Run it once and watch' }],
    lesson: 'The first 3 faults are unavoidable because RAM starts empty. Most of the rest happen because FIFO evicts the oldest page even when it is still being used heavily. Watch page 0: it gets thrown out and has to come right back.',
  },
  {
    id: 'm3', title: 'You pick the victim', kind: 'manual', frames: 3, refs: SGG,
    situation: 'Same program, same 3 frames. This time you are the OS: whenever RAM is full and a new page is needed, you choose which page to evict.',
    // Goal is the optimum (9): random evictions beat FIFO's 15 about 78% of the time, so "beat FIFO" alone
    // teaches nothing. Random evictions reach 9 only about 1% of the time.
    task: 'Click a page in RAM to evict it. Find a way to get down to 9 page faults. No strategy can do better.',
    goals: [{ kind: 'faultsAtMost', max: 14, label: 'Beat FIFO (15 faults)' }, { kind: 'faultsAtMost', max: 9, label: 'Reach the best possible: 9' }],
    nudge: 'Before you evict, look ahead on the tape. Of the pages in RAM, which one is needed again last, or never? Turn on "Show when each page is next needed" to see it.',
    lesson: 'That rule (evict the page that will not be needed for the longest time) is the Optimal algorithm, and nothing can beat it. You could use it because you can see the whole tape. A real OS cannot see the future, so it has to guess from the past. That is the next step.',
  },
  {
    id: 'm4', title: 'Learn from the past', kind: 'run', frames: 3, refs: SGG, knob: 'policy',
    situation: 'A real OS cannot see the future. But programs tend to reuse pages they used recently (locality). So a page that was used recently will probably be used again soon.',
    task: 'Choose a replacement policy that uses the past to guess the future. Get down to 12 faults or fewer.',
    predict: yesNo('Will this policy cause fewer page faults than FIFO\'s 15?', (r) => r.faults < 15),
    goals: [{ kind: 'faultsAtMost', max: 12, label: '12 page faults or fewer' }],
    nudge: 'Watch page 0 again: it is used over and over. Which policy keeps pages that were used recently, not just pages that arrived recently?',
    lesson: 'LRU (least recently used) evicts the page untouched for the longest time, betting that the past predicts the future. It got 12 here, against 9 for the impossible Optimal. Clock is a cheaper approximation real systems use: one "used recently" bit per page instead of exact timestamps. Its accuracy depends on the workload.',
    clockNote: 'This simulator\'s Clock: every page has a reference bit, which is set when the page is loaded or used. A hand sweeps around the frames. A page whose bit is set gets a second chance (the bit is cleared and the hand moves on), and the first page with a clear bit is evicted. Textbooks differ in small details, so other versions can give slightly different counts.',
  },
  {
    id: 'm5', title: 'More RAM, more faults?', kind: 'run', policy: 'fifo', refs: BELADY, knob: 'frames',
    situation: 'A different program, still with FIFO. Surely giving it more RAM can only help?',
    task: 'Run it with 3 frames and with 4 frames. Predict each time.',
    predict: { q: 'With this many frames, how many page faults will there be?', options: [{ label: 'Fewer than 9', test: (r) => r.faults < 9 }, { label: 'Exactly 9', test: (r) => r.faults === 9 }, { label: 'More than 9', test: (r) => r.faults > 9 }] },
    goals: [{ kind: 'tries', n: 2, label: 'Try both 3 and 4 frames' }],
    lesson: 'With 4 frames, FIFO had 10 faults, one more than with 3. This is Bélády\'s anomaly (1969). It cannot happen with LRU or Optimal: on this same program, LRU goes from 10 faults to 8 when you add a frame. With LRU, the pages in RAM with 3 frames are always also in RAM with 4. FIFO has no such guarantee.',
    realOS: true,
  },
];

const REAL_OS = [
  ['Page sizes', 'Most systems, including x86-64 and ARM computers, use 4 KB pages by default. They can also use "huge pages" (2 MB or 1 GB on x86-64) for programs that use a lot of memory, which means fewer TLB entries are needed.'],
  ['Page tables', 'An x86-64 page table is not one flat table. It is a tree, usually with 4 levels for 48-bit virtual addresses, and newer CPUs support 5 levels. Unused parts of the address space need no table at all.'],
  ['Linux', 'Approximates LRU with an active list and an inactive list of pages, moving pages between them based on recent use. Since kernel 6.1 it can use a multi-generational LRU (MGLRU), which sorts pages into several age groups.'],
  ['Windows', 'Gives each process a working set (the pages it currently holds in RAM) and trims pages that have not been used recently when memory runs low.'],
  ['macOS and Windows 10+', 'Before writing pages to disk, they compress rarely used pages in RAM, because compressing is much faster than a disk trip.'],
  ['Nobody runs Optimal', 'It needs to know the future. It is still useful as a yardstick: no algorithm can beat it.'],
];

// ------------------------------------------------------------------ activity state and rendering
const S = () => learn.mem;
function startMem(id) {
  const a = ACTS.find((x) => x.id === id);
  learn.mem = { id, place: 'first', policy: 'fifo', frames: 3, prediction: null, runs: 0, tried: new Set(), correct: 0, play: null, run: null, manual: null, showNext: false, quiz: null, answered: false };
  if (a.kind === 'manual') resetManual();
  if (a.kind === 'quiz') newQuestion();
}
const act = () => ACTS.find((x) => x.id === S().id);

function renderMem() {
  const a = act(), idx = ACTS.indexOf(a);
  const steps = a.kind === 'quiz'
    ? ['<b>Read</b> the address and the page table.', '<b>Answer</b> with the physical address, or "page fault".', '<b>Check</b> the worked answer.']
    : a.kind === 'manual'
      ? ['<b>Watch</b> the tape: it is the order the program touches pages.', '<b>Evict</b> a page whenever RAM is full.', '<b>Compare</b> with FIFO and Optimal.']
      : ['<b>Read</b> the situation and what you can change.', '<b>Predict</b> what will happen.', '<b>Run</b> it and watch pages move.', '<b>Adjust</b> and run again until every goal is green.'];
  $('#main').innerHTML = `
    <div class="level-head">
      <button class="link-btn" data-action="chapter-home">← Chapter 2</button>
      <p class="eyebrow">Try it · step ${idx + 1} of ${ACTS.length}</p>
      <h1>${esc(a.title)}</h1>
      <p class="lede">${esc(a.situation)}</p>
    </div>
    <ol class="how">${steps.map((s) => `<li>${s}</li>`).join('')}</ol>
    <div class="challenge-grid">
      <section class="panel settings" id="mem-side"></section>
      <section class="panel laptop-panel">
        <div class="goal-row"><span class="label">Goals</span><ul class="goals">${a.goals.map((g) => `<li data-goal="${g.kind}"><span class="goal-mark"></span>${esc(g.label)}</li>`).join('')}</ul></div>
        <div id="mem-stage"></div>
        <div class="play-controls" id="mem-controls"></div>
        <div id="mem-result"></div>
      </section>
    </div>`;
  renderSide();
  if (a.kind === 'quiz') renderQuiz();
  else if (a.kind === 'manual') renderManual();
  else if (a.kind === 'alloc') renderAlloc(null, 0);
  else renderPaging(null, 0);
}

function renderSide() {
  const a = act(), st = S();
  if (a.kind === 'quiz') { $('#mem-side').innerHTML = `<h3>How to translate</h3><ol class="rules small"><li>The offset is the last 3 hex digits (4 KB = 2<sup>12</sup> bytes = 0x1000).</li><li>The page number is everything before that.</li><li>Look the page up in the table. If it is invalid, the access is a page fault.</li><li>Physical address = frame number followed by the same offset.</li></ol><p class="quiet small">Score: <b>${st.correct}</b> right so far.</p>`; return; }
  if (a.kind === 'manual') {
    $('#mem-side').innerHTML = `<h3>Your controls</h3><p class="small">${esc(a.task)}</p>
      <label class="check" for="mem-next"><input type="checkbox" id="mem-next" ${st.showNext ? 'checked' : ''}> <span>Show when each page is next needed</span></label>
      <button class="btn ghost" data-action="mem-restart">Start over</button>`;
    return;
  }
  let knob = '<p class="quiet small">Nothing to change in this step.</p>';
  if (a.knob === 'policy') knob = `<label class="field-row" for="mset-policy">Replacement policy <select id="mset-policy">${['fifo', 'lru', 'clock'].map((p) => `<option value="${p}" ${st.policy === p ? 'selected' : ''}>${esc(POLICY_NAMES[p])}</option>`).join('')}</select></label>${st.policy === 'clock' ? `<p class="quiet small">${esc(a.clockNote)}</p>` : ''}<p class="quiet small">Optimal is not on the list: it needs to know the future.</p>`;
  if (a.knob === 'place') knob = `<label class="field-row" for="mset-place">Placement policy <select id="mset-place">${ALLOC_POLICIES.map((p) => `<option value="${p}" ${st.place === p ? 'selected' : ''}>${esc(ALLOC_NAMES[p])}</option>`).join('')}</select></label><p class="quiet small">${esc(ALLOC_HOW_LONG[st.place])}</p>`;
  if (a.knob === 'frames') knob = `<label class="field-row" for="mset-frames">Frames of RAM <select id="mset-frames">${[3, 4].map((f) => `<option ${st.frames === f ? 'selected' : ''}>${f}</option>`).join('')}</select></label>`;
  $('#mem-side').innerHTML = `
    <div class="step-block"><span class="step-num">1</span><div><h3>What you can change</h3><p class="small">${esc(a.task)}</p>
      <div class="fixed-alg small">${a.knob === 'place' ? 'RAM: <b>1024 KB</b>, the OS uses the first 128 KB · no paging' : a.knob === 'policy' ? 'RAM: <b>3 frames</b>' : `Policy: <b>${esc(POLICY_NAMES[a.policy])}</b>${a.knob === 'frames' ? '' : ' · <b>3 frames</b>'}`}</div>${knob}</div></div>
    <div class="step-block"><span class="step-num">2</span><div><h3>Your prediction</h3><fieldset class="predict"><legend>${esc(a.predict.q)}</legend>
      ${a.predict.options.map((o, i) => `<label class="check" for="mpred-${i}"><input type="radio" name="mpred" id="mpred-${i}" value="${i}" ${st.prediction === i ? 'checked' : ''}> <span>${esc(o.label)}</span></label>`).join('')}</fieldset></div></div>
    <div class="step-block"><span class="step-num">3</span><div><h3>Run</h3><button class="btn" data-action="mem-run" ${st.prediction == null ? 'disabled' : ''}>Run it</button>${st.prediction == null ? '<p class="quiet small">Make a prediction first.</p>' : ''}</div></div>`;
}

// ---- the paging view: request tape, RAM frames, disk; pages slide between them (flip)
function pagingHTML(refs, frames, nFrames, t, info, opts = {}) {
  const all = [...new Set(refs)].sort((x, y) => x - y);
  const onDisk = all.filter((p) => !frames.includes(p));
  const nextUse = (p) => { const i = refs.indexOf(p, t); return i === -1 ? 'never' : `step ${i + 1}`; };
  const slots = Array.from({ length: nFrames }, (_, i) => frames[i]);
  return `
    <div class="tape" aria-label="Pages the program touches, in order">${refs.map((p, i) => `<span class="cell${i < t ? (info[i].hit ? ' hit' : ' fault') : ''}${i === t ? ' cur' : ''}" title="step ${i + 1}">${p}</span>`).join('')}</div>
    <div class="tape-legend small quiet"><span class="cell hit">h</span> hit (already in RAM) <span class="cell fault">f</span> page fault <span class="cell cur">·</span> next</div>
    <div class="mem-floor">
      <div class="ram"><span class="label">RAM · ${nFrames} frames</span><div class="slots">${slots.map((p, i) => `<${opts.pick && p !== undefined ? 'button' : 'div'} class="slot${opts.pick && p !== undefined ? ' pick' : ''}${opts.lastIn === i ? ' fresh' : ''}" ${opts.pick && p !== undefined ? `data-action="mem-evict" data-slot="${i}" aria-label="Evict page ${p}"` : ''}><span class="k">frame ${i}</span>${p !== undefined ? `<span class="ptok" data-flip="pg${p}">page ${p}</span>${opts.showNext ? `<span class="nextuse">next: ${nextUse(p)}</span>` : ''}` : '<span class="quiet small">empty</span>'}</${opts.pick && p !== undefined ? 'button' : 'div'}>`).join('')}</div></div>
      <div class="disk"><span class="label">On disk (not in RAM)</span><div class="toks">${onDisk.map((p) => `<span class="ptok" data-flip="pg${p}">page ${p}</span>`).join('')}</div></div>
    </div>`;
}

function renderPaging(run, t) {
  const a = act(), st = S();
  const refs = a.refs, n = run ? run.frames : (a.knob === 'frames' ? st.frames : a.frames || 3);
  const frames = run && t > 0 ? run.res.steps[t - 1].frames : [];
  const info = run ? run.res.steps : [];
  const faults = info.slice(0, t).filter((s) => !s.hit).length;
  const last = run && t > 0 ? run.res.steps[t - 1] : null;
  flip($('#mem-stage'), () => {
    $('#mem-stage').innerHTML = pagingHTML(refs, frames, n, t, info, { lastIn: last && !last.hit ? frames.indexOf(last.page) : null })
      + `<p class="mem-status">${run ? (last ? `Step ${t}: page ${last.page} ${last.hit ? 'was already in RAM (hit).' : `was not in RAM: page fault${last.evicted !== null ? `, page ${last.evicted} evicted to make room` : ', loaded into a free frame'}.`}` : 'Ready.') : 'Make a prediction, then run it.'} <b>Page faults: ${faults}</b></p>`;
  });
  $('#mem-controls').innerHTML = run && t < refs.length ? '<button class="btn ghost" data-action="mem-skip">Skip to end</button>' : '';
}

function runPaging() {
  const a = act(), st = S();
  const policy = a.knob === 'policy' ? st.policy : a.policy;
  const frames = a.knob === 'frames' ? st.frames : a.frames;
  const res = simulatePaging(a.refs, frames, policy);
  st.runs++; st.tried.add(a.knob === 'frames' ? frames : policy);
  st.run = { res, frames, policy, prediction: st.prediction };
  st.prediction = null;
  st.play = { t: 0, timer: null };
  renderSide();
  $('#mem-result').innerHTML = '';
  document.querySelectorAll('.goals li').forEach((li) => li.classList.remove('pass', 'fail'));
  tickPaging();
}
function tickPaging() {
  const st = S(), p = st.play;
  renderPaging(st.run, p.t);
  if (p.t >= act().refs.length) return finishPaging();
  p.t++;
  p.timer = setTimeout(tickPaging, 650);
}

function goalMet(g, r) {
  const st = S();
  if (g.kind === 'runs') return st.runs >= g.n;
  if (g.kind === 'tries') return st.tried.size >= g.n;
  if (g.kind === 'correct') return st.correct >= g.n;
  if (g.kind === 'allFit') return r.failures.length === 0;
  if (g.kind === 'faultsBelow' || g.kind === 'faultsAtMost') return r.faults <= g.max;
  return false;
}

function resultHTML(a, passed, extra, nudgeOn) {
  const next = ACTS[ACTS.indexOf(a) + 1];
  if (passed) {
    return `<div class="result-box pass"><h3>${a.goals.some((g) => g.kind === 'runs' || g.kind === 'tries') ? 'What you just saw' : 'Every goal met'}</h3>${extra}<p>${esc(a.lesson)}</p>
      ${a.realOS ? `<div class="real-os"><span class="label">What real operating systems do</span>${REAL_OS.map(([k, v]) => `<div><b>${esc(k)}</b><p>${esc(v)}</p></div>`).join('')}</div>` : ''}
      <div class="result-actions">${next ? `<button class="btn" data-action="activity" data-id="${next.id}">Next step: ${esc(next.title)}</button>` : '<button class="btn" data-action="chapter-home">Back to Chapter 2</button><button class="btn ghost" data-action="learn-home">All chapters</button>'}</div></div>`;
  }
  return `<div class="result-box ${nudgeOn ? 'fail' : ''}">${extra}${nudgeOn && a.nudge ? `<div class="nudge"><span class="label">Try this</span><p>${esc(a.nudge)}</p></div>` : ''}</div>`;
}

function finishPaging() {
  const a = act(), st = S(), r = st.run.res;
  const passed = a.goals.map((g) => goalMet(g, r));
  document.querySelectorAll('.goals li').forEach((li, i) => { li.classList.toggle('pass', passed[i]); li.classList.toggle('fail', !passed[i]); });
  const all = passed.every(Boolean);
  if (all) markLearnDone(a.id);
  const opt = a.predict.options[st.run.prediction];
  const right = opt.test(r);
  const name = POLICY_NAMES[st.run.policy];
  const optimal = simulatePaging(a.refs, st.run.frames, 'opt').faults;
  const box = `<div class="predict-result ${right ? 'right' : 'wrong'}"><b>${right ? 'Your prediction was right.' : 'Not what you predicted.'}</b> You said: “${esc(opt.label)}”.<br><span class="small">This run: <b>${r.faults}</b> page faults with ${esc(name)} and ${st.run.frames} frames. For comparison, Optimal would have had ${optimal}.</span></div>`;
  let extra = '';
  if (a.knob === 'frames' && !all) extra = `<p>${st.run.frames} frames gave ${r.faults} faults. <b>Now try ${st.run.frames === 3 ? 4 : 3} frames</b>, make a new prediction, and run again.</p>`;
  if (a.knob === 'policy' && !all) extra = `<h3>Not yet</h3><p>${esc(name)} had ${r.faults} faults, and the goal is 12 or fewer.</p>`;
  $('#mem-result').innerHTML = box + resultHTML(a, all, extra, a.knob === 'policy' && !all);
  $('#mem-controls').innerHTML = '';
}

// ---- contiguous allocation activity: the tape of programs, RAM as a bar, and a placement policy
function runAlloc() {
  const st = S();
  const res = allocSimulate(ALLOC_START, ALLOC_TRACE, st.place);
  st.runs++; st.tried.add(st.place);
  st.run = { res, policy: st.place, prediction: st.prediction };
  st.prediction = null;
  st.play = { t: 0, timer: null };
  renderSide();
  $('#mem-result').innerHTML = '';
  document.querySelectorAll('.goals li').forEach((li) => li.classList.remove('pass', 'fail'));
  tickAlloc();
}
function tickAlloc() {
  const st = S(), p = st.play;
  renderAlloc(st.run, p.t);
  if (p.t >= ALLOC_TRACE.length) return finishAlloc();
  p.t++;
  p.timer = setTimeout(tickAlloc, 900);
}
function renderAlloc(run, t) {
  const steps = run ? run.res.steps : [];
  const s = run && t > 0 ? steps[t - 1] : null;
  const mem = s ? s.mem : ALLOC_START, stt = allocStats(mem);
  const away = steps.slice(0, t).filter((x) => x.failed).length;
  const neverRan = (name, upTo) => steps.slice(0, upTo).some((x) => x.failed && x.ev.name === name);
  const tape = ALLOC_TRACE.map((ev, i) => {
    const done = run && i < t ? steps[i] : null;
    const state = done ? (done.failed ? ' fail' : ' done') : '';
    return `<span class="al-ev${ev.op === 'exit' ? ' exit' : ''}${state}${run && i === t - 1 ? ' cur' : ''}">${ev.op === 'start' ? `${esc(ev.name)} <span class="mono">${ev.size} KB</span>` : `${esc(ev.name)} exits`}</span>`;
  }).join('');
  const bar = mem.blocks.map((b) => {
    const cls = b.name === 'OS' ? 'os' : b.name ? 'used' : 'hole';
    const fresh = s && s.ev.op === 'start' && !s.failed && b.name === s.ev.name ? ' fresh' : '';
    return `<div class="al-b ${cls}${fresh}" style="left:${(b.start / mem.total) * 100}%;width:${(b.size / mem.total) * 100}%" title="${esc(b.name || 'free')}: ${b.size} KB, starting at ${b.start} KB">${b.size >= 80 ? `<span>${esc(b.name || 'free')}</span><span class="mono">${b.size}</span>` : ''}</div>`;
  }).join('');
  let status = 'Make a prediction, then run it.';
  if (run && !s) status = 'Ready.';
  else if (s && s.ev.op === 'exit') status = neverRan(s.ev.name, t - 1) ? `${esc(s.ev.name)} would exit now, but it never got memory.` : `${esc(s.ev.name)} exited: its block is a hole now, merged with any hole next to it.`;
  else if (s && s.failed) status = `<b class="bad-text">${esc(s.ev.name)} needs ${s.ev.size} KB. ${s.stats.free} KB is free, but no hole is that big: turned away.</b>`;
  else if (s) status = `${esc(s.ev.name)} (${s.ev.size} KB) placed at ${s.placed} KB.`;
  $('#mem-stage').innerHTML = `<div class="al-tape" aria-label="Programs starting and exiting, in order">${tape}</div>
    <div class="al-bar" role="img" aria-label="RAM from 0 to 1024 KB: ${esc(mem.blocks.map((b) => `${b.name || 'free'} ${b.size} KB`).join(', '))}">${bar}</div>
    <div class="al-scale small quiet"><span>0</span><span>1024 KB</span></div>
    <p class="mem-status">${status} Free: ${stt.free} KB in ${stt.holes} hole${stt.holes === 1 ? '' : 's'}, the biggest ${stt.largest} KB. <b>Turned away: ${away}</b></p>`;
  $('#mem-controls').innerHTML = run && t < ALLOC_TRACE.length ? '<button class="btn ghost" data-action="mem-skip">Skip to end</button>' : '';
}
function finishAlloc() {
  const a = act(), st = S(), r = st.run.res;
  const passed = a.goals.map((g) => goalMet(g, r));
  document.querySelectorAll('.goals li').forEach((li, i) => { li.classList.toggle('pass', passed[i]); li.classList.toggle('fail', !passed[i]); });
  const all = passed.every(Boolean);
  if (all) markLearnDone(a.id);
  const opt = a.predict.options[st.run.prediction], right = opt.test(r);
  const name = ALLOC_NAMES[st.run.policy], n = r.failures.length;
  const box = `<div class="predict-result ${right ? 'right' : 'wrong'}"><b>${right ? 'Your prediction was right.' : 'Not what you predicted.'}</b> You said: “${esc(opt.label)}”.<br><span class="small">This run: ${esc(name)} turned away <b>${n}</b> program${n === 1 ? '' : 's'}.</span></div>`;
  // only the policies tried so far, so the table does not give the answer away; all of them once every goal is met
  const rows = ALLOC_POLICIES.filter((p) => all || st.tried.has(p)).map((p) => {
    const x = allocSimulate(ALLOC_START, ALLOC_TRACE, p), f = x.failures[0];
    return `<tr${p === st.run.policy ? ' class="goal-row-tr"' : ''}><td>${p === st.run.policy ? `<b>${esc(ALLOC_NAMES[p])}</b>` : esc(ALLOC_NAMES[p])}</td><td class="mono">${x.failures.length}</td><td class="small">${f ? `${esc(f.name)} needed ${f.size} KB: ${f.free} KB free, biggest hole ${f.largest} KB` : 'every program fit'}</td></tr>`;
  });
  const pg = allocSimulate(ALLOC_START, ALLOC_TRACE, 'paging');
  rows.push(`<tr><td>Paging (4 KB pages)</td><td class="mono">${pg.failures.length}</td><td class="small">any free frames will do; ${pg.internal} KB in all is wasted inside last pages</td></tr>`);
  const table = `<div class="table-wrap"><table class="data compare"><tr><th>Policy</th><th>Turned away</th><th>Why</th></tr>${rows.join('')}</table></div>`;
  let extra = table;
  if (n) {
    const f = r.failures[0], moved = allocCompact(r.steps[f.i].mem, ['OS']).moved;
    extra = `<h3>Not yet</h3><p>${esc(f.name)} needed ${f.size} KB. ${f.free} KB was free, but split into holes, and the biggest was ${f.largest} KB. That is external fragmentation. Compaction would have made room by copying ${moved} KB.</p>${table}`;
  } else if (!all) extra = `<p>${esc(name)} fit every program. <b>Now try another policy</b>, make a new prediction, and compare.</p>${table}`;
  $('#mem-result').innerHTML = box + resultHTML(a, all, extra, n > 0);
  $('#mem-controls').innerHTML = '';
}

// ---- manual replacement: the player chooses, then the choices are replayed through the tested engine
function resetManual() { learn.mem.manual = { t: 0, frames: [], choices: {}, info: [], waiting: false, done: false }; }
function advanceManual() {
  const a = act(), m = S().manual, refs = a.refs;
  while (m.t < refs.length) {
    const page = refs[m.t];
    if (m.frames.includes(page)) { m.info.push({ hit: true, page, evicted: null }); m.t++; continue; }
    if (m.frames.length < a.frames) { m.frames.push(page); m.info.push({ hit: false, page, evicted: null }); m.t++; continue; }
    m.waiting = true; return renderManual();
  }
  m.done = true; m.waiting = false; renderManual(); finishManual();
}
function evictManual(slot) {
  const a = act(), m = S().manual, page = a.refs[m.t];
  const evicted = m.frames[slot];
  m.choices[m.t] = slot; m.frames[slot] = page;
  m.info.push({ hit: false, page, evicted }); m.t++; m.waiting = false;
  m.lastSlot = slot;
  renderManual();
  setTimeout(advanceManual, 450);
}
function renderManual() {
  const a = act(), st = S(), m = st.manual;
  const faults = m.info.filter((s) => !s.hit).length;
  const last = m.info[m.info.length - 1];
  flip($('#mem-stage'), () => {
    $('#mem-stage').innerHTML = pagingHTML(a.refs, m.frames, a.frames, m.t, m.info, { pick: m.waiting, showNext: st.showNext, lastIn: m.lastSlot })
      + `<p class="mem-status">${m.waiting ? `<b>Page ${a.refs[m.t]} is needed, and RAM is full. Click the page to evict.</b>` : m.done ? 'Done.' : last ? `Page ${last.page} ${last.hit ? 'was already in RAM (hit).' : `loaded${last.evicted !== null ? `, page ${last.evicted} evicted` : ''}.`}` : 'Starting…'} <b>Page faults: ${faults}</b></p>`;
  });
  m.lastSlot = null;
}
function finishManual() {
  const a = act(), st = S(), m = st.manual;
  // the engine is the source of truth: replay the player's choices through simulatePaging
  const mine = simulatePaging(a.refs, a.frames, (mem, t) => m.choices[t]).faults;
  const fifo = simulatePaging(a.refs, a.frames, 'fifo').faults, lru = simulatePaging(a.refs, a.frames, 'lru').faults, opt = simulatePaging(a.refs, a.frames, 'opt').faults;
  const passed = a.goals.map((g) => goalMet(g, { faults: mine }));
  document.querySelectorAll('.goals li').forEach((li, i) => { li.classList.toggle('pass', passed[i]); li.classList.toggle('fail', !passed[i]); });
  const all = passed.every(Boolean);
  if (all) markLearnDone(a.id);
  const table = `<div class="table-wrap"><table class="data compare"><tr><th>Who chose</th><th>Page faults</th></tr>
    <tr class="goal-row-tr"><td><b>You</b></td><td class="mono"><b>${mine}</b></td></tr><tr><td>FIFO (oldest out)</td><td class="mono">${fifo}</td></tr><tr><td>LRU (least recently used out)</td><td class="mono">${lru}</td></tr><tr><td>Optimal (needed furthest in the future out)</td><td class="mono">${opt}</td></tr></table></div>`;
  const extra = all ? table : `<h3>Not yet: ${mine} faults</h3>${table}`;
  $('#mem-result').innerHTML = resultHTML(a, all, extra, !all) + (all ? '' : '<p class="quiet small">Press "Start over" to try again.</p>');
}

// ---- translation quiz
function shuffle(arr) { // Fisher–Yates: every order equally likely
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
function newQuestion() {
  const frames = shuffle([...Array(16).keys()]);
  const invalid = new Set(shuffle([...Array(8).keys()]).slice(0, 2));
  const table = {};
  for (let p = 0; p < 8; p++) table[p] = { frame: frames[p], valid: !invalid.has(p) };
  const vaddr = Math.floor(Math.random() * 8) * PAGE + Math.floor(Math.random() * PAGE);
  learn.mem.quiz = { table, vaddr, answer: translate(vaddr, PAGE, table), given: null };
  learn.mem.answered = false;
}
function renderQuiz() {
  const st = S(), q = st.quiz, r = q.answer;
  $('#mem-stage').innerHTML = `
    <div class="quiz">
      <div><span class="label">Virtual address</span><div class="quiz-addr mono">${hex(q.vaddr)}</div><p class="quiet small">Page size: 4 KB (0x1000 bytes)</p></div>
      <div><span class="label">Page table</span><table class="s23-table mono quiz-table">${Object.entries(q.table).map(([p, e]) => `<tr class="${st.answered && Number(p) === r.page ? 'target' : ''}${e.valid ? '' : ' inv'}"><td>page ${p}</td><td>${e.valid ? `frame ${hex(e.frame, 1)}` : 'invalid'}</td></tr>`).join('')}</table></div>
    </div>
    <div class="quiz-answer">
      <label for="mem-ans">Physical address</label><input id="mem-ans" class="mono" placeholder="0x…" ${st.answered ? 'disabled' : ''} value="${st.answered && q.given && q.given !== 'fault' ? esc(q.given) : ''}">
      <button class="btn" data-action="mem-check" ${st.answered ? 'disabled' : ''}>Check</button>
      <button class="btn ghost" data-action="mem-fault" ${st.answered ? 'disabled' : ''}>It's a page fault</button>
    </div>`;
  $('#mem-controls').innerHTML = '';
}
function checkQuiz(given) {
  const a = act(), st = S(), q = st.quiz, r = q.answer;
  if (st.answered) return;
  let right;
  if (given === 'fault') right = !r.valid;
  else {
    const n = parseInt(String(given).trim().replace(/^0x/i, ''), 16);
    if (!/^(0x)?[0-9a-f]+$/i.test(String(given).trim())) { $('#mem-result').innerHTML = '<div class="result-box fail"><p>Enter the address in hex, for example 0x7A7F, or press "It\'s a page fault".</p></div>'; return; }
    right = r.valid && n === r.paddr;
  }
  q.given = given; st.answered = true;
  if (right) st.correct++;
  const worked = r.valid
    ? `${hex(q.vaddr)} → page <b>${r.page}</b>, offset <b>${hex(r.offset, 3)}</b>. Page ${r.page} is in frame <b>${hex(r.frame, 1)}</b>, so the physical address is <b>${hex(r.paddr)}</b>.`
    : `${hex(q.vaddr)} → page <b>${r.page}</b>, offset ${hex(r.offset, 3)}. Page ${r.page} is marked <b>invalid</b>: it is not in RAM, so this access is a <b>page fault</b>. The kernel would load the page from disk and retry (scene 2.7).`;
  const passed = a.goals.map((g) => goalMet(g, null));
  document.querySelectorAll('.goals li').forEach((li, i) => li.classList.toggle('pass', passed[i]));
  const all = passed.every(Boolean);
  if (all) markLearnDone(a.id);
  renderSide(); renderQuiz();
  $('#mem-result').innerHTML = `<div class="predict-result ${right ? 'right' : 'wrong'}"><b>${right ? 'Correct.' : 'Not quite.'}</b> ${worked}</div>`
    + (all ? resultHTML(a, true, '', false) : '<div class="result-actions"><button class="btn" data-action="mem-new">Next address</button></div>');
}

// ------------------------------------------------------------------ register
registerChapter({
  id: 'memory', number: 2, part: 'theory', status: 'ready',
  title: 'Memory',
  tagline: 'Every program thinks it has the whole machine to itself',
  intro: 'Watch how the OS gives every process its own private memory: first as one block each, then in pages. Then decide which pages stay in RAM.',
  scenes: SCENES,
  activities: ACTS.map((x) => ({ id: x.id, title: x.title })),
  startActivity(id) { startMem(id); },
  renderActivity() { renderMem(); if (act().kind === 'manual' && S().manual.t === 0) advanceManual(); },
  stop() { if (learn.mem && learn.mem.play) clearTimeout(learn.mem.play.timer); },
  topics: [
    'Address spaces: why every process sees addresses starting at 0',
    'Virtual vs physical addresses, and the MMU that translates them',
    'Contiguous allocation: base and limit registers; first, best, worst and next fit; external and internal fragmentation; compaction',
    'Paging: pages, frames, page tables',
    'The TLB: caching translations',
    'Page faults and demand paging',
    'Page replacement: FIFO, LRU, Clock, optimal; Bélády\'s anomaly',
    'Thrashing and working sets',
  ],
  realWorld: 'Ties back to Chapter 1 (each PCB points to its page table) and forward to Security (isolation comes from separate page tables) and Virtualization (nested page tables).',
  handles: [
    { type: 'activity', title: 'Thrashing', idea: 'Run more and more programs on a laptop with fixed RAM. CPU utilization rises, then collapses as page faults dominate. The student finds the point where adding a program hurts. Could combine src/engine.js (CPU) with src/sim/paging.js (faults become I/O bursts).' },
    { type: 'scene', title: 'Multi-level page tables', idea: 'Why a flat table for a 48-bit address space would be huge, and how a 4-level tree only allocates the parts in use. Walk one address through all four levels.' },
    { type: 'activity', title: 'TLB hit rate', idea: 'Stream addresses with more or less locality and a TLB of a few entries. The student predicts the hit rate, then sees it measured. Needs a small, tested TLB simulator.' },
    { type: 'scene', title: 'Copy-on-write after fork()', idea: 'After fork(), parent and child share every page read-only. The first write to a page triggers a fault and a private copy. Connects to Chapter 1\'s fork() handle.' },
    { type: 'engine', title: 'Working-set / thrashing model', idea: 'A pure model of fault rate vs. number of resident processes for a given RAM size and per-process working set. Test that utilization peaks and then falls.' },
  ],
});

// ------------------------------------------------------------------ events (only while a Chapter 2 activity is open)
const inMem = () => learn.chapter === 'memory' && learn.mode === 'activity' && learn.mem;
document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-action]');
  if (!el || el.disabled || !inMem()) return;
  const a = el.dataset.action;
  if (a === 'mem-run') { if (S().play) clearTimeout(S().play.timer); if (act().kind === 'alloc') runAlloc(); else runPaging(); }
  else if (a === 'mem-skip' && S().play) { clearTimeout(S().play.timer); if (act().kind === 'alloc') { S().play.t = ALLOC_TRACE.length; tickAlloc(); } else { S().play.t = act().refs.length; tickPaging(); } }
  else if (a === 'mem-evict' && S().manual.waiting) evictManual(Number(el.dataset.slot));
  else if (a === 'mem-restart') { resetManual(); $('#mem-result').innerHTML = ''; document.querySelectorAll('.goals li').forEach((li) => li.classList.remove('pass', 'fail')); advanceManual(); }
  else if (a === 'mem-check') checkQuiz($('#mem-ans').value);
  else if (a === 'mem-fault') checkQuiz('fault');
  else if (a === 'mem-new') { newQuestion(); $('#mem-result').innerHTML = ''; renderQuiz(); }
});
document.addEventListener('change', (e) => {
  if (!inMem() || !e.target.id) return;
  const st = S();
  if (e.target.name === 'mpred') { st.prediction = Number(e.target.value); renderSide(); return; }
  if (e.target.id === 'mset-policy') { st.policy = e.target.value; st.prediction = null; renderSide(); renderPaging(null, 0); }
  if (e.target.id === 'mset-place') { st.place = e.target.value; st.prediction = null; renderSide(); renderAlloc(null, 0); }
  if (e.target.id === 'mset-frames') { st.frames = Number(e.target.value); st.prediction = null; renderSide(); renderPaging(null, 0); }
  if (e.target.id === 'mem-next') { st.showNext = e.target.checked; renderManual(); }
});
document.addEventListener('keydown', (e) => { if (inMem() && e.key === 'Enter' && e.target.id === 'mem-ans') checkQuiz(e.target.value); });
