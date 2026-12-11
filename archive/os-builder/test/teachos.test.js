// Tests for TeachOS (src/sim/teachos.js + the C kernel in src/sim/teachos-src.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TK, TK_FILES, TK_TRIES, TK_EV, tkBoot, tkStep, tkShell, tkBusy, tkRunScript, tkRunUI, tkRunLine, tkPixel, tkInput, tkCrashTest, tkProcs, tkHasWork, tkMkfs, tkFsck, tkDiskFile, tkDiskList } from '../src/sim/teachos.js';

const files = (patch = {}) => ({ ...TK_FILES, ...patch });
const edit = (file, from, to) => { const s = TK_FILES[file]; assert.ok(s.includes(from), `${file} has no "${from.slice(0, 40)}"`); return { [file]: s.replace(from, to) }; };

// Reference solutions for every exercise (also the teacher's answer key).
export const SOLUTIONS = {
  hello: { 'hello.c': TK_FILES['hello.c'].replace('  exit(0);', '  printf("Hello from user space!\\n");\n  exit(0);') },
  getppid: {
    ...edit('kernel/syscall.h', '#define SYS_setprio 22   // not in xv6', '#define SYS_setprio 22   // not in xv6\n#define SYS_getppid 24'),
    ...{ 'kernel/syscall.c': TK_FILES['kernel/syscall.c'].replace('extern uint64 sys_setprio(void);', 'extern uint64 sys_setprio(void);\nextern uint64 sys_getppid(void);').replace('[SYS_setprio] sys_setprio,', '[SYS_setprio] sys_setprio,\n[SYS_getppid] sys_getppid,') },
    'kernel/sysproc.c': `${TK_FILES['kernel/sysproc.c']}\nuint64\nsys_getppid(void)\n{\n  return myproc()->parent->pid;\n}\n`,
  },
  fork: { 'forkdemo.c': TK_FILES['forkdemo.c'].replace('  int pid = fork();\n', '  int pid = fork();\n  if(pid == 0){\n    printf("child: hello\\n");\n    exit(0);\n  }\n  wait(0);\n  printf("parent: child finished\\n");\n') },
  zombie: { 'zombie.c': TK_FILES['zombie.c'].replace('main(void)\n{\n', 'main(void)\n{\n  if(fork() == 0)\n    exit(0);\n  sleep(1000);\n') },
  prio: edit('kernel/proc.c', `    for(p = proc; p < &proc[NPROC]; p++) {
      if(p->state == RUNNABLE) {
        // Switch to chosen process.  It is the process's job
        // to change its state and come back here.
        p->state = RUNNING;
        c->proc = p;
        swtch(p);

        // Process is done running for now.
        c->proc = 0;
      }
    }`, `    struct proc *best = 0;
    for(p = proc; p < &proc[NPROC]; p++)
      if(p->state == RUNNABLE && (best == 0 || p->priority < best->priority))
        best = p;
    if(best){
      best->state = RUNNING;
      c->proc = best;
      swtch(best);
      c->proc = 0;
    }`),
  lazy: {
    ...edit('kernel/sysproc.c', '  if(growproc(n) < 0)\n    return -1;\n  return addr;', '  myproc()->sz += n;\n  return addr;'),
    ...edit('kernel/trap.c', '  } else {\n    printf("usertrap(): unexpected', `  } else if((scause == SCAUSE_LOAD_PF || scause == SCAUSE_STORE_PF) && r_stval() < p->sz){
    char *mem = kalloc();
    if(mem == 0){
      setkilled(p);
    } else {
      memset(mem, 0, PGSIZE);
      mappages(p, pgrounddown(r_stval()), (uint64)mem, PTE_R|PTE_W|PTE_U);
    }
  } else {
    printf("usertrap(): unexpected`),
    ...edit('kernel/vm.c', '    if((*pte & PTE_V) == 0)\n      panic("uvmunmap: not mapped");', '    if((*pte & PTE_V) == 0)\n      continue;'),
  },
  draw: edit('hellogfx.c', '  clear(BLUE);\n', '  clear(BLUE);\n  fill(30, 30, 68, 30, RED);\n  text(36, 42, "MY OS", WHITE);\n'),
  button: edit('desktop.c', '      // Try this: count the click, draw the button GREEN, and show\n      // the number of clicks in the window. itoa(clicks, buf) gives the text.\n', '      clicks++;\n      draw_button(GREEN);\n      fill(24, 34, 40, 6, WHITE);\n      text(24, 34, itoa(clicks, buf), BLACK);\n'),
  poll: edit('kernel/input.c', 'sys_pollevent(void)\n{\n  return -1;\n}', `sys_pollevent(void)
{
  uint64 addr;
  struct event e;

  argaddr(0, &addr);
  if(ev_r == ev_w)
    return 0;
  e = events[ev_r % NEVENT];
  ev_r++;
  if(copyout(myproc(), addr, (char *)&e, sizeof(e)) < 0)
    return -1;
  return 1;
}`),
  savefile: edit('savefile.c', '  char *text = "Hi from my program\\n";\n\n  exit(0);', '  char *text = "Hi from my program\\n";\n  int fd = open("hello.txt", O_CREATE | O_WRONLY);\n  write(fd, text, strlen(text));\n  close(fd);\n  exit(0);'),
  bigfile: {
    'kernel/fs.c': TK_FILES['kernel/fs.c'].replace(`  return 0;   // xv6: panic("bmap: out of range")`, `  if(bn < NINDIRECT){
    // Load indirect block, allocating if necessary.
    if((addr = ip->addrs[NDIRECT]) == 0){
      addr = balloc();
      if(addr == 0)
        return 0;
      ip->addrs[NDIRECT] = addr;
    }
    bp = bread(addr);
    a = (uint*)bp->data;
    if((addr = a[bn]) == 0){
      addr = balloc();
      if(addr){
        a[bn] = addr;
        bwrite(bp);
      }
    }
    brelse(bp);
    return addr;
  }

  return 0;   // xv6: panic("bmap: out of range")`).replace(`  // block, then the indirect block itself, and set ip->addrs[NDIRECT] to 0.
`, `  // block, then the indirect block itself, and set ip->addrs[NDIRECT] to 0.
  if(ip->addrs[NDIRECT]){
    bp = bread(ip->addrs[NDIRECT]);
    a = (uint*)bp->data;
    for(j = 0; j < NINDIRECT; j++){
      if(a[j])
        bfree(a[j]);
    }
    brelse(bp);
    bfree(ip->addrs[NDIRECT]);
    ip->addrs[NDIRECT] = 0;
  }
`),
  },
  create: edit('kernel/sysfile.c', `  if(dirlink(dp, name, ip->inum) < 0)
    return create_fail(ip, dp);

  ip->nlink = 1;
  iupdate(ip);
`, `  ip->nlink = 1;
  iupdate(ip);

  if(dirlink(dp, name, ip->inum) < 0)
    return create_fail(ip, dp);
`),
};

test('The kernel compiles and boots: kinit frees every page, init is pid 1', () => {
  const b = tkBoot(files());
  assert.ok(b.m, b.error && b.error.message);
  assert.match(b.log.map((l) => l.text).join('\n'), /kinit: 32 pages of RAM free[\s\S]*init: pid 1 started/);
  const ps = tkProcs(b.m);
  assert.deepEqual(ps.map((p) => [p.pid, p.name, p.state]), [[1, 'init', 'RUNNABLE']]);
});

test('Programs run as real processes: printf goes through write(), getpid and uptime work', () => {
  const r = tkRunScript(files(), ['pid', 'uptime', 'ps']);
  assert.match(r.out, /I am process 2\n/);
  assert.match(r.out, /up \d+ ticks/);
  assert.match(r.out, /1 +- +(SLEEPING|RUNNABLE|RUNNING) .*init/);
  assert.equal(r.m.panic, null);
});

test('Every exercise fails on the starting files and passes with its solution', () => {
  assert.equal(TK_TRIES.length, 12);
  for (const t of TK_TRIES) {
    const before = t.check(files());
    assert.equal(before.pass, false, `${t.id} passes before any work: ${before.detail}`);
    const after = t.check(files(SOLUTIONS[t.id]));
    assert.equal(after.pass, true, `${t.id} fails with the solution: ${after.detail}\n${after.out || ''}`);
  }
});

test('Starting files show the problem each exercise is about', () => {
  assert.match(tkRunScript(files(), ['ppid']).out, /cc: ppid\.c:8: undefined reference to 'getppid'.*no SYS_getppid/);
  assert.match(tkRunScript(files(), ['lazy']).out, /lazy: sbrk failed/);
  const half = files(edit('kernel/syscall.h', '#define SYS_setprio 22   // not in xv6', '#define SYS_setprio 22   // not in xv6\n#define SYS_getppid 24'));
  assert.match(tkRunScript(half, ['ppid']).out, /2 ppid: unknown sys call 24\nmy parent is process -1/);
  const c = tkCrashTest(tkBoot(files()).m);
  assert.ok(c.corrupt > 0 && c.complete);
});

test('fork copies memory: each process has its own copy of a global', () => {
  const prog = '#include "kernel/types.h"\n#include "user/user.h"\nint g = 1;\nint main(void) { int st = 0; int pid = fork(); if (pid == 0) { g = 5; printf("child g=%d\\n", g); exit(7); } wait(&st); printf("parent g=%d status=%d\\n", g, st); exit(0); }';
  const r = tkRunScript(files({ 'f.c': prog }), ['f']);
  assert.match(r.out, /child g=5\n[\s\S]*parent g=1 status=7/);
  assert.equal(r.m.panic, null);
});

test('The timer preempts: two spinning programs share the CPU, and kill works at the next trap', () => {
  const { m } = tkBoot(files());
  assert.match(tkShell(m, 'spin &').out, /^\[2\]/);
  assert.match(tkShell(m, 'spin &').out, /^\[3\]/);
  tkStep(m, 50000);
  const runs = new Set(m.events.filter((e) => e.type === 'run').map((e) => e.pid));
  assert.ok(runs.has(2) && runs.has(3), 'both spinners got the CPU');
  tkShell(m, 'kill 2'); tkShell(m, 'kill 3');
  for (let i = 0; i < 10; i++) tkStep(m, 5000);
  assert.ok(!tkHasWork(m), tkProcs(m).map((p) => p.name).join(','));
});

test('Page faults: a bad pointer in user code kills the process with usertrap()\'s message', () => {
  const prog = '#include "kernel/types.h"\n#include "user/user.h"\nint main(void) { int *p = (int*)7000; *p = 1; printf("not reached\\n"); exit(0); }';
  const r = tkRunScript(files({ 'bad.c': prog }), ['bad', 'uptime']);
  assert.match(r.out, /usertrap\(\): unexpected scause 0xf pid=2 bad\n +stval=0x1b58/);
  assert.match(r.out, /up \d+ ticks/);
  const z = tkRunScript(files({ 'z.c': '#include "user/user.h"\nint main(void) { int a = 0; return 3 / a; }' }), ['z']);
  assert.match(z.out, /\(cpu: divide by zero at z\.c:2\)\nusertrap\(\): unexpected scause 0x2/);
});

test('Kernel bugs panic with a reason and a location', () => {
  const loop = tkBoot(files(edit('kernel/kalloc.c', '  r = kmem.freelist;\n  if(r)', '  r = 0;\n  if(r)')));
  assert.ok(loop.m); // kalloc always fails: boot works, programs cannot load
  assert.match(tkShell(loop.m, 'hello').out, /exec: out of memory/);
  const direct = tkRunScript(files(edit('kernel/file.c', '    if(copyin(myproc(), buf, addr + done, m) < 0)\n      return -1;', '    for(int i = 0; i < m; i++) buf[i] = ((char*)addr)[done + i];')), ['pid']);
  assert.match(direct.m.panic, /the kernel read user address \d+ directly; the kernel must use copyin\(\)/);
  const nocomp = tkBoot(files(edit('kernel/proc.c', 'p->state = ZOMBIE;', 'p->state = ZOMBIE')));
  assert.match(nocomp.error.message, /kernel\/proc\.c:\d+: expected ';'/);
  const badyield = tkRunScript(files(edit('kernel/proc.c', '  p->state = RUNNABLE;\n  sched();', '  sched();')), ['spin &', 'uptime']);
  assert.match(badyield.m.panic, /sched running \(at kernel\/proc\.c:\d+\)/);
});

test('Lazy allocation: only touched pages use RAM', () => {
  const r = tkRunScript(files(SOLUTIONS.lazy), ['lazy', 'vmstat']);
  assert.match(r.out, /got 40 pages and touched 2 of them: xy/);
  assert.equal(r.m.faults, 2);
  assert.match(r.out, /free pages: 32 of 32/);
});

test('Priority scheduling runs the important child first; round robin does not', () => {
  const order = (f) => [...tkRunScript(f, ['schedtest']).out.matchAll(/child (\d) done/g)].map((x) => Number(x[1]));
  assert.deepEqual(order(files(SOLUTIONS.prio)), [2, 0, 1]);
  assert.equal(order(files())[0], 0);
});

test('Careful write order leaves no corruption but some lost space', () => {
  const good = tkCrashTest(tkBoot(files(SOLUTIONS.create)).m);
  assert.equal(good.corrupt, 0);
  // create: inode, inode, directory block, the directory's inode (its new size makes the name visible);
  // write: bitmap, zeroing, data, inode
  assert.equal(good.cases.length, 9);
  assert.equal(good.leak, 6);
  assert.equal(good.cases[4].outcome.kind, 'partial');
  assert.ok(good.complete);
  const bad = tkCrashTest(tkBoot(files()).m);
  assert.equal(bad.corrupt, 1); // the root's new size makes the name visible while the inode's link count is still 0
  assert.equal(TK.PGSIZE, 128);
  void tkBusy;
});

test('The screen: fbmap maps it into the program, which draws by writing memory; the mouse reaches it by interrupt', () => {
  const r = tkRunUI(files(), 'paint', [{ run: 2500000 }, { ev: { type: TK_EV.DOWN, x: 4 * 8 + 3, y: 92 }, run: 400000 }, { ev: { type: TK_EV.UP, x: 35, y: 92 }, run: 200000 },
    { ev: { type: TK_EV.DOWN, x: 60, y: 40 }, run: 400000 }, { ev: { type: TK_EV.MOVE, x: 70, y: 40 }, run: 400000 }, { ev: { type: TK_EV.UP, x: 70, y: 40 }, run: 200000 }]);
  assert.equal(r.m.panic, null, r.out);
  assert.equal(tkPixel(r.m, 60, 40), 4); // drew in red (color 4, picked from the palette)
  assert.equal(tkPixel(r.m, 70, 40), 4);
  assert.equal(tkPixel(r.m, 65, 40), 4); // joined by a line
  assert.equal(tkPixel(r.m, 100, 20), 0);
  tkInput(r.m, { type: TK_EV.KEY, key: 113 });
  for (let i = 0; i < 40; i++) tkStep(r.m, 20000);
  assert.ok(!tkProcs(r.m).some((p) => p.name === 'paint'), 'q quits paint');
  // a user program cannot write the screen without fbmap(): that page is not in its page table
  const raw = tkRunScript(files({ 'raw.c': '#include "user/user.h"\nint main(void) { int *s = (int *)16384; s[0] = 4; exit(0); }' }), ['raw']);
  assert.match(raw.out, /usertrap\(\): unexpected scause 0xf/);
});

// ------------------------------------------------------------------ the file system
test('mkfs makes a clean disk with a root directory and a README', () => {
  const d = tkMkfs();
  const k = tkFsck(d);
  assert.deepEqual([k.corrupt, k.leak, k.files, k.dirs], [[], [], 1, 1]);
  assert.match(tkDiskFile(d, 'README').text, /^This is TeachOS's disk/);
  assert.deepEqual(tkDiskList(d, '/').map((e) => e.name), ['.', '..', 'README']);
});

test('Files: echo > makes a file, cat reads it, mkdir, ls, wc and rm work, and fsck stays clean', () => {
  const r = tkRunScript(files(), ['echo hello world > a.txt', 'cat a.txt', 'mkdir docs', 'echo "two  spaces" > docs/b.txt', 'ls docs', 'wc a.txt', 'wc < README', 'rm a.txt', 'cat a.txt', 'rm docs', 'ls', 'fsck']);
  assert.equal(r.m.panic, null, r.out);
  assert.match(r.out, /\$ cat a\.txt\nhello world\n/);
  assert.match(r.out, /b\.txt +2 \d+ 12\n/);
  assert.match(r.out, /1 2 12 a\.txt\n/);
  assert.match(r.out, /3 48 271 \n/);
  assert.match(r.out, /\$ cat a\.txt\ncat: cannot open a\.txt\n/);
  assert.match(r.out, /rm: docs failed to delete/); // not empty
  assert.match(r.out, /docs +1 \d+ 48\n/);
  assert.match(r.out, /fsck: 2 files, 2 directories, .* No problems\./);
  assert.equal(tkDiskFile(r.m.disk, 'docs/b.txt').text, 'two  spaces\n');
});

test('The disk keeps its files across a reboot', () => {
  const a = tkRunScript(files(), ['echo kept > keep.txt']);
  const b = tkRunScript(files(), ['cat keep.txt'], 8e6, { disk: a.m.disk });
  assert.match(b.out, /\$ cat keep\.txt\nkept\n/);
});

test('Open files: fork shares the file and its offset, and exit closes every file', () => {
  const prog = '#include "kernel/types.h"\n#include "kernel/fcntl.h"\n#include "user/user.h"\nint main(void) { int fd = open("log.txt", O_CREATE | O_WRONLY); if(fork() == 0){ write(fd, "child ", 6); exit(0); } wait(0); write(fd, "parent\\n", 7); close(fd); exit(0); }';
  const lines = ['log']; for (let i = 0; i < 20; i++) lines.push(`echo ${i} > n.txt`); // 20 runs: leaked files would fill ftable[NFILE]
  const r = tkRunScript(files({ 'log.c': prog }), lines);
  assert.equal(r.m.panic, null, r.out);
  assert.equal(tkDiskFile(r.m.disk, 'log.txt').text, 'child parent\n');
  assert.equal(tkDiskFile(r.m.disk, 'n.txt').text, '19\n');
  assert.match(tkRunScript(files(), ['echo x > nodir/x.txt']).out, /sh: cannot open nodir\/x\.txt/);
});

test('Without the indirect block, a file stops at NDIRECT blocks: paint saves only part of its picture', () => {
  const r = tkRunUI(files(), 'paint', [{ run: 2500000 }, { ev: { type: TK_EV.KEY, key: 115 }, run: 3000000 }]);
  assert.equal(r.m.panic, null, r.out);
  assert.match(r.m.out, /paint: saved only 1536 of 12288 cells/);
  assert.equal(tkDiskFile(r.m.disk, 'paint.img').size, 12 * 128);
  const fixed = tkRunUI(files(SOLUTIONS.bigfile), 'paint', [{ run: 2500000 }, { ev: { type: TK_EV.KEY, key: 115 }, run: 4000000 }, { ev: { type: TK_EV.KEY, key: 99 }, run: 1500000 }, { ev: { type: TK_EV.KEY, key: 108 }, run: 4000000 }]);
  assert.match(fixed.m.out, /paint: saved paint\.img \(12288 cells\)[\s\S]*paint: loaded 12288 cells/);
  assert.equal(tkPixel(fixed.m, 5, 92), 0); // the palette came back from the file
  assert.equal(tkPixel(fixed.m, 125, 92), 15);
  tkRunLine(fixed.m, 'ls');
  assert.match(fixed.m.out, /paint\.img +2 \d+ 12288\n/);
});

test('fsck finds a block the bitmap calls free, and a name that points at a free inode', () => {
  const a = tkRunScript(files(), ['echo data > f.txt']);
  const d = a.m.disk.slice();
  const f = tkDiskFile(d, 'f.txt');
  const blk = d[(TK.INODESTART + Math.floor(f.ino / TK.IPB)) * TK.BSIZE + (f.ino % TK.IPB) * 16 + 3];
  d[TK.BMAPSTART * TK.BSIZE + (blk >> 5)] &= ~(1 << (blk & 31));
  assert.match(tkFsck(d).corrupt[0], new RegExp(`uses block ${blk}, but the bitmap says block ${blk} is free`));
  const e = a.m.disk.slice();
  e[(TK.INODESTART + Math.floor(f.ino / TK.IPB)) * TK.BSIZE + (f.ino % TK.IPB) * 16] = 0;
  assert.match(tkFsck(e).corrupt[0], /f\.txt names inode \d+, which is free/);
  assert.match(tkShell(tkBoot(files(), { disk: e }).m, 'fsck').out, /CORRUPT: \/f\.txt names inode/);
});
