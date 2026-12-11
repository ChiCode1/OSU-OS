// Tests for the MiniC compiler and machine (src/sim/minic.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mcCompile, mcNewContext, mcPushCall, mcRun, mcFormat, mcReadString, MiniCFault, MC_FN } from '../src/sim/minic.js';

/** A flat memory machine: data at 1000, stack below 9000. printf is the host's. */
function runC(src, { files = {}, budget = 2e6, host = {} } = {}) {
  const prog = mcCompile({ 'main.c': src, ...files }, 'main.c', { dataBase: 1000, host: new Set(['printf', ...Object.keys(host)]) });
  const mem = new Map();
  prog.image.forEach((v, i) => mem.set(1000 + i, v));
  const out = [];
  const env = {
    read: (ctx, a) => { if (a <= 0) throw new MiniCFault('null', a, false); return mem.get(a) ?? 0; },
    write: (ctx, a, v) => { if (a <= 0) throw new MiniCFault('null', a, true); mem.set(a, v); },
    call: (name, args, ctx) => {
      if (name === 'printf') { out.push(mcFormat(mcReadString(env, ctx, args[0]), args.slice(1), (x) => mcReadString(env, ctx, x))); return { value: 0 }; }
      return host[name](args, mem);
    },
    trapReturn: () => undefined,
  };
  const progs = { k: prog };
  const ctx = mcNewContext({ sp: 9000, stackLo: 5000 });
  mcPushCall(ctx, progs, 'k', -1, [], true, env); // global initializers
  let r = mcRun(ctx, budget, progs, env);
  if (r.status !== 'done') return { ...r, out: out.join('') };
  mcPushCall(ctx, progs, 'k', prog.fidx.main, [], true, env);
  r = mcRun(ctx, budget, progs, env);
  return { ...r, out: out.join(''), mem, prog };
}

test('Integer arithmetic follows C rules', () => {
  assert.equal(runC('int main() { printf("%d %d %d %d %d\\n", 7 / 2, -7 / 2, 7 % 3, -7 % 3, 2147483647 + 1); return 0; }').out, '3 -3 1 -1 -2147483648\n');
});

test('Pointers, &, *, pointer arithmetic and arrays', () => {
  const r = runC(`
    void swap(int *a, int *b) { int t = *a; *a = *b; *b = t; }
    int sum(int *p, int n) { int s = 0; for (int i = 0; i < n; i++) s += p[i]; return s; }
    int main() {
      int x = 1, y = 2; swap(&x, &y);
      int a[5] = {1, 2, 3, 4, 5};
      int *p = a + 1; p++;
      int grid[3][4]; grid[2][3] = 7;
      char s[] = "hey"; char *q = s; int n = 0; while (*q++) n++;
      printf("%d %d %d %d %d %d %d\\n", x, y, *p, sum(a, 5), &a[4] - &a[0], grid[2][3], n);
      return 0;
    }`);
  assert.equal(r.status, 'done', r.error && r.error.message);
  assert.equal(r.out, '2 1 3 15 4 7 3\n');
});

test('Structs, ->, struct assignment, enums, typedefs, #define and #include', () => {
  const files = { 'types.h': 'typedef unsigned int uint;\n#define NPROC 4\nenum state { UNUSED, RUNNABLE, ZOMBIE = 5 };\nstruct proc { int pid; enum state state; struct proc *parent; char name[8]; };\n' };
  const r = runC(`
    #include "types.h"
    struct proc proc[NPROC];
    struct proc *find(int pid) { struct proc *p; for (p = proc; p < &proc[NPROC]; p++) if (p->pid == pid) return p; return 0; }
    int main() {
      for (uint i = 0; i < NPROC; i++) { proc[i].pid = 10 + i; proc[i].state = RUNNABLE; proc[i].parent = &proc[0]; }
      struct proc *p = find(12);
      p->state = ZOMBIE;
      proc[3] = proc[2];
      printf("%d %d %d %d %d %d\\n", p - proc, proc[2].state, proc[3].pid, find(99) == 0, sizeof(struct proc), sizeof(proc));
      return 0;
    }`, { files });
  assert.equal(r.status, 'done', r.error && r.error.message);
  assert.equal(r.out, '2 5 12 1 11 44\n');
});

test('A syscall table of function pointers, with designated initializers', () => {
  const r = runC(`
    #define SYS_a 1
    #define SYS_b 3
    int sys_a(void) { return 100; }
    int sys_b(void) { return 300; }
    static int (*syscalls[])(void) = { [SYS_a] sys_a, [SYS_b] sys_b, };
    int main() {
      int total = 0;
      for (int n = 0; n < sizeof(syscalls) / sizeof(syscalls[0]); n++) if (syscalls[n]) total += syscalls[n]();
      printf("%d %d", total, sizeof(syscalls));
      return 0;
    }`);
  assert.equal(r.status, 'done', r.error && r.error.message);
  assert.equal(r.out, '400 4');
});

test('Compile errors name the file and line', () => {
  assert.throws(() => mcCompile({ 'a.c': 'int main() {\n  int x = 3\n  return x;\n}' }, 'a.c'), /a\.c:2: expected ';' at the end of this line/);
  assert.throws(() => mcCompile({ 'a.c': 'struct p { int x; };\nint f(struct p *q) {\n  return q.x;\n}' }, 'a.c'), /a\.c:3: \. needs a struct, but this is struct p \* \(use -> with a pointer\)/);
  assert.throws(() => mcCompile({ 'a.c': 'int main() { return nope(); }' }, 'a.c'), /undefined reference to 'nope'/);
  assert.throws(() => mcCompile({ 'a.c': 'int main() { return nope(); }' }, 'a.c', { syscalls: new Map() }), /kernel\/syscall\.h has no SYS_nope/);
  assert.throws(() => mcCompile({ 'a.c': '#define MAX(a,b) a\nint x;' }, 'a.c'), /function-like macros/);
  assert.throws(() => mcCompile({ 'a.c': 'int main() { switch (1) {} }' }, 'a.c'), /switch is not supported/);
});

test('Runtime errors and faults stop with a reason', () => {
  const r = runC('int main() {\n  int z = 0;\n  return 5 / z;\n}');
  assert.equal(r.status, 'error'); assert.equal(r.error.kind, 'div0'); assert.equal(r.error.where.line, 3);
  const n = runC('int main() { int *p = 0; return *p; }');
  assert.equal(n.status, 'fault'); assert.equal(n.fault.kind, 'null');
});

test('A faulting instruction is undone and runs again once the fault is fixed', () => {
  const prog = mcCompile({ 'a.c': 'int main() { int *p = (int *)50; *p = 7; return *p + 1; }' }, 'a.c', { dataBase: 1000 });
  const mem = new Map(); let mapped = false;
  const env = { read: (c, a) => { if (a === 50 && !mapped) throw new MiniCFault('page', a, false); return mem.get(a) ?? 0; }, write: (c, a, v) => { if (a === 50 && !mapped) throw new MiniCFault('page', a, true); mem.set(a, v); }, call: () => ({ value: 0 }), trapReturn: () => undefined };
  const ctx = mcNewContext({ sp: 9000, stackLo: 5000 });
  mcPushCall(ctx, { u: prog }, 'u', prog.fidx.main, [], false, env);
  const r1 = mcRun(ctx, 1000, { u: prog }, env);
  assert.equal(r1.status, 'fault'); assert.equal(r1.fault.write, true);
  mapped = true;
  assert.deepEqual(mcRun(ctx, 1000, { u: prog }, env).value, 8);
});

test('Traps: the host pushes a kernel call that returns to the interrupted code', () => {
  const user = mcCompile({ 'u.c': 'int main() { int r = getpid(); return r * 2; }' }, 'u.c', { dataBase: 0, syscalls: new Map([['getpid', 11]]) });
  const kern = mcCompile({ 'k.c': 'int a0; int usertrap(void) { a0 = 21; return 0; }' }, 'k.c', { dataBase: 2000 });
  const mem = new Map();
  const progs = { u: user, k: kern };
  let trapNum = null;
  const env = {
    read: (c, a) => mem.get(a) ?? 0, write: (c, a, v) => mem.set(a, v), call: () => ({ value: 0 }),
    ecall: (ctx, num) => { trapNum = num; mcPushCall(ctx, progs, 'k', kern.fidx.usertrap, [], true, env, 'syscall', { sp: 8000, stackLo: 7000 }); },
    trapReturn: (ctx, fr) => (fr.trap === 'syscall' ? mem.get(kern.globals.get('a0').addr) : undefined),
  };
  const ctx = mcNewContext({ sp: 600, stackLo: 500 });
  mcPushCall(ctx, progs, 'u', user.fidx.main, [], false, env);
  const r = mcRun(ctx, 1000, progs, env);
  assert.equal(trapNum, 11);
  assert.equal(r.value, 42);
  assert.equal(ctx.sp, 600); // back on the user stack
});

test('Function pointers are tagged values; a bad one is caught', () => {
  const r = runC('int f(void) { return 3; } int main() { int (*g)(void) = f; int (*h)(void) = (int (*)(void))5; printf("%d %d", g(), g == f); return h(); }');
  assert.equal(r.out, '3 1');
  assert.equal(r.status, 'error'); assert.equal(r.error.kind, 'badcall');
  assert.ok(MC_FN > 0x1000000);
});
