// The TeachOS source tree: an xv6-shaped kernel and user programs, in the Kernel Lab's C subset.
// Function names, structure and comments follow MIT's xv6 (RISC-V) where they can, so students who later read
// xv6 recognise it. Differences are marked "(not in xv6)" or explained where they happen.

export const TK_KERNEL_C = ['kernel/string.c', 'kernel/kalloc.c', 'kernel/vm.c', 'kernel/proc.c', 'kernel/syscall.c', 'kernel/sysproc.c', 'kernel/trap.c', 'kernel/fs.c'];

export const TK_FILES = {
  'readme.txt': `Welcome to TeachOS, a small kernel shaped like MIT's xv6.
Type help for commands. Programs are C files: type a name to compile and run it (hello runs hello.c).
The source files live on the host (your computer), like xv6's source tree: list them with  src  or  src kernel,
open one with  edit NAME. After changing the kernel, type  reboot  to boot your version.

TeachOS has its own disk, with a real file system (kernel/fs.c). Files you make there stay after a reboot:
  echo hello > a.txt    cat a.txt    ls    mkdir docs    ls docs    rm a.txt    wc README
ls, cat, echo, rm, mkdir and wc are C programs in user/. fsck checks the disk; mkfs makes a fresh one.

The machine: one CPU, 32 pages of RAM (128 cells each), a 128 x 96 screen in 16 colors,
a keyboard and a mouse. Programs that draw: hellogfx, desktop, paint, bounce (see user/gfx.h).
Memory holds 32-bit cells, and every int, char and pointer takes one cell, so sizeof(char) == 1 == sizeof(int).`,

  // ------------------------------------------------------------------ headers
  'kernel/types.h': `typedef unsigned int   uint;
typedef unsigned short ushort;
typedef unsigned char  uchar;
typedef unsigned long  uint64;   // 64 bits in xv6; one 32-bit cell here
typedef uint64 pte_t;
`,
  'kernel/param.h': `#define NPROC        8   // maximum number of processes (xv6: 64)
#define NCPU         1   // maximum number of CPUs (xv6: 8)
#define NOFILE      16   // open files per process
#define NFILE       32   // open files per system (xv6: 100)
#define NINODE      16   // maximum number of active i-nodes (xv6: 50)
#define NBUF         8   // size of disk block cache (xv6: 30)
#define ROOTDEV      1   // device number of file system root disk
#define FSSIZE     512   // size of file system in blocks (xv6: 2000)
#define MAXPATH     64   // maximum file path name (xv6: 128)
`,
  'kernel/memlayout.h': `// The machine's memory map. Addresses count 32-bit cells.
// These match the simulated hardware: changing them breaks the machine.

#define PGSIZE    128                  // cells per page (xv6: 4096 bytes)
#define NPAGE     256                  // pages in a user address space (entries in its page table)
#define MAXVA     (128 * PGSIZE)       // ordinary user memory (data, stack, sbrk) stays below this
#define VASIZE    (NPAGE * PGSIZE)     // all user virtual addresses: 0 .. VASIZE-1
#define KERNBASE  0x10000              // kernel code, data and stacks
#define PHYSBASE  0x20000              // physical RAM, mapped 1:1 into the kernel (like xv6's direct map)
#define NFRAME    32                   // pages of physical RAM
#define PHYSTOP   (PHYSBASE + NFRAME * PGSIZE)

// The screen (see screen.c)
#define FBBASE    0x30000              // the screen's memory (a physical address)
#define FBW       128                  // pixels across
#define FBH       96                   // pixels down
#define FBSIZE    (FBW * FBH)          // one cell per pixel: 96 pages
#define FBVA      MAXVA                // where fbmap() puts the screen in a process
`,
  'kernel/riscv.h': `// Trap causes, as the CPU reports them in the scause register (RISC-V values).
#define SCAUSE_ILLEGAL   2            // illegal instruction (this CPU also uses it for divide by zero;
                                      // real RISC-V divides by zero without trapping)
#define SCAUSE_ECALL     8            // ecall from user mode: a system call
#define SCAUSE_LOAD_PF   13           // load page fault
#define SCAUSE_STORE_PF  15           // store page fault
#define INTR_TIMER       0x80000005   // supervisor timer interrupt
#define INTR_EXTERNAL    0x80000009   // supervisor external interrupt: a device (here, keyboard and mouse)

// Page table entry bits (the same as RISC-V Sv39).
#define PTE_V (1 << 0) // valid
#define PTE_R (1 << 1)
#define PTE_W (1 << 2)
#define PTE_X (1 << 3)
#define PTE_U (1 << 4) // user can access

// A PTE holds the physical page number from bit 10 up, and the flags below.
// (xv6 writes these as macros: PA2PTE, PTE2PA, PTE_FLAGS, PGROUNDUP, PGROUNDDOWN.)
uint64 pa2pte(uint64 pa) { return (pa / PGSIZE) << 10; }
uint64 pte2pa(pte_t pte) { return (pte >> 10) * PGSIZE; }
int pte_flags(pte_t pte) { return pte & 0x3FF; }
uint64 pgrounddown(uint64 a) { return a - a % PGSIZE; }
uint64 pgroundup(uint64 a) { return pgrounddown(a + PGSIZE - 1); }
`,
  'kernel/proc.h': `// Saved user registers for a trap. xv6 saves all 32; these are the ones
// system calls use. The CPU keeps the rest (pc, sp, ...) for you here.
struct trapframe {
  uint64 a0;   // system call arguments; a0 is also the return value
  uint64 a1;
  uint64 a2;
  uint64 a3;
  uint64 a4;
  uint64 a5;
  uint64 a7;   // system call number
};

enum procstate { UNUSED, USED, SLEEPING, RUNNABLE, RUNNING, ZOMBIE };

struct file;

// Per-process state
struct proc {
  enum procstate state;        // Process state
  void *chan;                  // If non-zero, sleeping on chan
  int killed;                  // If non-zero, have been killed
  int xstate;                  // Exit status to be returned to parent's wait
  int pid;                     // Process ID
  struct proc *parent;         // Parent process
  int priority;                // Lower number = more important (not in xv6)
  uint64 sz;                   // Size of process memory (cells)
  pte_t pagetable[NPAGE];      // User page table (one level; RISC-V Sv39 has three)
  struct trapframe *trapframe; // saved user registers
  struct file *ofile[NOFILE];  // Open files
  char name[16];               // Process name (debugging)
};

// Per-CPU state.
struct cpu {
  struct proc *proc;           // The process running on this cpu, or null.
};
`,
  'kernel/syscall.h': `// System call numbers (the same as xv6's where they exist)
#define SYS_fork    1
#define SYS_exit    2
#define SYS_wait    3
#define SYS_read    5
#define SYS_kill    6
#define SYS_fstat   8
#define SYS_dup    10
#define SYS_getpid 11
#define SYS_sbrk   12
#define SYS_sleep  13
#define SYS_uptime 14
#define SYS_open   15
#define SYS_write  16
#define SYS_unlink 18
#define SYS_mkdir  20
#define SYS_close  21
#define SYS_setprio 22   // not in xv6
#define SYS_fbmap   25   // not in xv6: map the screen (screen.c)
#define SYS_getevent 26  // not in xv6: wait for a key or mouse event (input.c)
#define SYS_pollevent 27 // not in xv6: the next event, without waiting
`,
  'kernel/defs.h': `struct buf;
struct cpu;
struct file;
struct inode;
struct proc;
struct stat;

// The machine (hardware and firmware the kernel calls)
void            swtch(struct proc*);   // swtch(p): run p; swtch(0): back to the scheduler
uint64          r_scause(void);        // why the last trap happened
uint64          r_stval(void);         // the faulting address, for page faults
void            intr_on(void);         // enable device interrupts
void            consolewrite(char*, int);
void            copy_registers(struct proc*);  // copy the current process's user registers (pc, sp) to another
struct event;
int             input_read(struct event*);     // the input device: copy its next event; 1 if there was one
int             printf(char*, ...);
void            panic(char*);

void            virtio_disk_rw(struct buf*, int);  // the disk: read (0) or write (1) block b->blockno

// bio.c
void            binit(void);
struct buf*     bread(uint);
void            brelse(struct buf*);
void            bwrite(struct buf*);

// file.c
struct file*    filealloc(void);
void            fileclose(struct file*);
struct file*    filedup(struct file*);
int             fileread(struct file*, uint64, int);
int             filestat(struct file*, uint64);
int             filewrite(struct file*, uint64, int);
void            stdfiles(struct proc*);

// fs.c
void            fsinit(void);
int             dirlink(struct inode*, char*, uint);
struct inode*   dirlookup(struct inode*, char*, uint*);
struct inode*   ialloc(short);
struct inode*   idup(struct inode*);
void            ilock(struct inode*);
void            iput(struct inode*);
void            itrunc(struct inode*);
void            iupdate(struct inode*);
int             namecmp(char*, char*);
struct inode*   namei(char*);
struct inode*   nameiparent(char*, char*);
int             readi(struct inode*, int, uint64, uint, uint);
void            stati(struct inode*, struct stat*);
int             writei(struct inode*, int, uint64, uint, uint);

// sysfile.c
struct inode*   create(char*, short);
int             kopen(struct proc*, char*, int);

// kalloc.c
void*           kalloc(void);
void            kfree(void *);
void            kinit(void);
int             kfreecount(void);

// proc.c
int             fork(void);
void            exit(int);
int             wait(uint64);
int             kill(int);
void            setkilled(struct proc*);
int             killed(struct proc*);
int             growproc(int);
struct cpu*     mycpu(void);
struct proc*    myproc(void);
void            scheduler(void);
void            sched(void);
void            sleep(void*);
void            wakeup(void*);
void            yield(void);
struct proc*    allocproc(void);
void            freeproc(struct proc*);
void            userinit(void);
int             either_copyout(int, uint64, void*, uint64);
int             either_copyin(void*, int, uint64, uint64);

// string.c
void*           memset(void*, int, uint);
void*           memmove(void*, void*, uint);
int             strlen(char*);
int             strncmp(char*, char*, uint);
char*           strncpy(char*, char*, int);
char*           safestrcpy(char*, char*, int);

// syscall.c
void            argint(int, int*);
int             argstr(int, char*, int);
void            argaddr(int, uint64 *);
int             fetchstr(uint64, char*, int);
void            syscall(void);

// trap.c
extern uint     ticks;
void            usertrap(void);
void            kerneltrap(void);
void            clockintr(void);
void            devintr(void);

// input.c
void            inputintr(void);

// vm.c
pte_t *         walk(struct proc*, uint64);
uint64          walkaddr(struct proc*, uint64);
int             mappages(struct proc*, uint64, uint64, int);
uint64          uvmalloc(struct proc*, uint64, uint64);
uint64          uvmdealloc(struct proc*, uint64, uint64);
void            uvmunmap(struct proc*, uint64, uint64, int);
void            uvmfree(struct proc*, uint64);
int             uvmcopy(struct proc*, struct proc*, uint64);
void            uvmclear(struct proc*, uint64);
int             copyout(struct proc*, uint64, char *, uint64);
int             copyin(struct proc*, char *, uint64, uint64);
int             copyinstr(struct proc*, char *, uint64, uint64);
`,

  // ------------------------------------------------------------------ kernel code
  'kernel/string.c': `#include "types.h"

void*
memset(void *dst, int c, uint n)
{
  char *cdst = (char *) dst;
  for(uint i = 0; i < n; i++){
    cdst[i] = c;
  }
  return dst;
}

void*
memmove(void *dst, void *src, uint n)
{
  char *s;
  char *d;

  if(n == 0)
    return dst;
  s = src;
  d = dst;
  if(s < d && s + n > d){
    s += n;
    d += n;
    while(n-- > 0)
      *--d = *--s;
  } else
    while(n-- > 0)
      *d++ = *s++;
  return dst;
}

int
strlen(char *s)
{
  int n;
  for(n = 0; s[n]; n++)
    ;
  return n;
}

int
strncmp(char *p, char *q, uint n)
{
  while(n > 0 && *p && *p == *q){
    n--;
    p++;
    q++;
  }
  if(n == 0)
    return 0;
  return *p - *q;
}

char*
strncpy(char *s, char *t, int n)
{
  char *os = s;
  while(n-- > 0 && (*s++ = *t++) != 0)
    ;
  while(n-- > 0)
    *s++ = 0;
  return os;
}

// Like strncpy but guaranteed to NUL-terminate.
char*
safestrcpy(char *s, char *t, int n)
{
  char *os = s;
  if(n <= 0)
    return os;
  while(--n > 0 && (*s++ = *t++) != 0)
    ;
  *s = 0;
  return os;
}
`,
  'kernel/kalloc.c': `// Physical memory allocator, for user processes and page-table pages.
// Allocates whole pages. The free pages form a linked list, threaded through the pages themselves.

#include "types.h"
#include "param.h"
#include "memlayout.h"
#include "riscv.h"
#include "defs.h"

struct run {
  struct run *next;
};

struct {
  struct run *freelist;
} kmem;

void freerange(void *pa_start, void *pa_end);

void
kinit()
{
  freerange((void*)PHYSBASE, (void*)PHYSTOP);
}

void
freerange(void *pa_start, void *pa_end)
{
  char *p;
  p = (char*)pgroundup((uint64)pa_start);
  for(; p + PGSIZE <= (char*)pa_end; p += PGSIZE)
    kfree(p);
}

// Free the page of physical memory pointed at by pa,
// which normally should have been returned by a call to kalloc().
void
kfree(void *pa)
{
  struct run *r;

  if(((uint64)pa % PGSIZE) != 0 || (uint64)pa < PHYSBASE || (uint64)pa >= PHYSTOP)
    panic("kfree");

  // Fill with junk to catch dangling refs.
  memset(pa, 1, PGSIZE);

  r = (struct run*)pa;
  r->next = kmem.freelist;
  kmem.freelist = r;
}

// Allocate one page of physical memory.
// Returns a pointer that the kernel can use, or 0 if the memory cannot be allocated.
void *
kalloc(void)
{
  struct run *r;

  r = kmem.freelist;
  if(r)
    kmem.freelist = r->next;

  if(r)
    memset((char*)r, 5, PGSIZE); // fill with junk
  return (void*)r;
}

// How many pages are free (not in xv6; used by vmstat).
int
kfreecount(void)
{
  int n = 0;
  for(struct run *r = kmem.freelist; r; r = r->next)
    n++;
  return n;
}
`,
  'kernel/vm.c': `#include "types.h"
#include "param.h"
#include "memlayout.h"
#include "riscv.h"
#include "proc.h"
#include "defs.h"

// Each process has a one-level page table: pagetable[i] is the PTE for virtual page i.
// (RISC-V Sv39, which xv6 uses, has three levels; walk() would follow them.)
// On every user memory access the hardware reads this PTE: it must be valid (PTE_V)
// and user-accessible (PTE_U), and writable (PTE_W) for a store, or the CPU raises a page fault.

// Return the address of the PTE for virtual address va.
pte_t *
walk(struct proc *p, uint64 va)
{
  if(va < 0 || va >= VASIZE)
    panic("walk");
  return &p->pagetable[va / PGSIZE];
}

// Look up a virtual address, return the physical address, or 0 if not mapped.
// Can only be used to look up user pages.
uint64
walkaddr(struct proc *p, uint64 va)
{
  pte_t *pte;

  if(va < 0 || va >= VASIZE)
    return 0;
  pte = walk(p, va);
  if((*pte & PTE_V) == 0)
    return 0;
  if((*pte & PTE_U) == 0)
    return 0;
  return pte2pa(*pte);
}

// Create a PTE for virtual address va that refers to physical address pa.
int
mappages(struct proc *p, uint64 va, uint64 pa, int perm)
{
  pte_t *pte = walk(p, va);
  if(*pte & PTE_V)
    panic("mappages: remap");
  *pte = pa2pte(pa) | perm | PTE_V;
  return 0;
}

// Remove npages of mappings starting from va. va must be page-aligned.
// Optionally free the physical memory.
void
uvmunmap(struct proc *p, uint64 va, uint64 npages, int do_free)
{
  uint64 a;
  pte_t *pte;

  for(a = va; a < va + npages*PGSIZE; a += PGSIZE){
    pte = walk(p, a);
    if((*pte & PTE_V) == 0)
      panic("uvmunmap: not mapped");
    if(do_free){
      uint64 pa = pte2pa(*pte);
      kfree((void*)pa);
    }
    *pte = 0;
  }
}

// Allocate PTEs and physical memory to grow a process from oldsz to newsz,
// which need not be page aligned. Returns new size or 0 on error.
uint64
uvmalloc(struct proc *p, uint64 oldsz, uint64 newsz)
{
  char *mem;
  uint64 a;

  if(newsz < oldsz)
    return oldsz;
  if(newsz > MAXVA)
    return 0;

  oldsz = pgroundup(oldsz);
  for(a = oldsz; a < newsz; a += PGSIZE){
    mem = kalloc();
    if(mem == 0){
      uvmdealloc(p, a, oldsz);
      return 0;
    }
    memset(mem, 0, PGSIZE);
    mappages(p, a, (uint64)mem, PTE_R|PTE_W|PTE_U);
  }
  return newsz;
}

// Deallocate user pages to bring the process size from oldsz to newsz.
uint64
uvmdealloc(struct proc *p, uint64 oldsz, uint64 newsz)
{
  if(newsz >= oldsz)
    return oldsz;

  if(pgroundup(newsz) < pgroundup(oldsz)){
    int npages = (pgroundup(oldsz) - pgroundup(newsz)) / PGSIZE;
    uvmunmap(p, pgroundup(newsz), npages, 1);
  }
  return newsz;
}

// Free user memory pages.
void
uvmfree(struct proc *p, uint64 sz)
{
  if(sz > 0)
    uvmunmap(p, 0, pgroundup(sz)/PGSIZE, 1);
}

// Given a parent process, copy its memory into a child's page table.
// Copies both the page table and the physical memory.
// returns 0 on success, -1 on failure; frees any allocated pages on failure.
int
uvmcopy(struct proc *old, struct proc *new, uint64 sz)
{
  pte_t *pte;
  uint64 pa, i;
  int flags;
  char *mem;

  for(i = 0; i < sz; i += PGSIZE){
    pte = walk(old, i);
    if((*pte & PTE_V) == 0)
      panic("uvmcopy: page not present");
    pa = pte2pa(*pte);
    flags = pte_flags(*pte);
    if((mem = kalloc()) == 0){
      uvmunmap(new, 0, i / PGSIZE, 1);
      return -1;
    }
    memmove(mem, (char*)pa, PGSIZE);
    mappages(new, i, (uint64)mem, flags);
  }
  return 0;
}

// mark a PTE invalid for user access. used by exec for the user stack guard page.
void
uvmclear(struct proc *p, uint64 va)
{
  pte_t *pte = walk(p, va);
  *pte &= ~PTE_U;
}

// Copy from kernel to user. Copy len cells from src to virtual address dstva.
// Return 0 on success, -1 on error.
int
copyout(struct proc *p, uint64 dstva, char *src, uint64 len)
{
  uint64 n, va0, pa0;

  while(len > 0){
    va0 = pgrounddown(dstva);
    pa0 = walkaddr(p, va0);
    if(pa0 == 0)
      return -1;
    n = PGSIZE - (dstva - va0);
    if(n > len)
      n = len;
    memmove((void *)(pa0 + (dstva - va0)), src, n);
    len -= n;
    src += n;
    dstva = va0 + PGSIZE;
  }
  return 0;
}

// Copy from user to kernel. Copy len cells to dst from virtual address srcva.
// Return 0 on success, -1 on error.
int
copyin(struct proc *p, char *dst, uint64 srcva, uint64 len)
{
  uint64 n, va0, pa0;

  while(len > 0){
    va0 = pgrounddown(srcva);
    pa0 = walkaddr(p, va0);
    if(pa0 == 0)
      return -1;
    n = PGSIZE - (srcva - va0);
    if(n > len)
      n = len;
    memmove(dst, (void *)(pa0 + (srcva - va0)), n);
    len -= n;
    dst += n;
    srcva = va0 + PGSIZE;
  }
  return 0;
}

// Copy a null-terminated string from user to kernel, up to max cells.
// Return 0 on success, -1 on error.
int
copyinstr(struct proc *p, char *dst, uint64 srcva, uint64 max)
{
  uint64 n, va0, pa0;
  int got_null = 0;

  while(got_null == 0 && max > 0){
    va0 = pgrounddown(srcva);
    pa0 = walkaddr(p, va0);
    if(pa0 == 0)
      return -1;
    n = PGSIZE - (srcva - va0);
    if(n > max)
      n = max;

    char *q = (char *) (pa0 + (srcva - va0));
    while(n > 0){
      if(*q == 0){
        *dst = 0;
        got_null = 1;
        break;
      } else {
        *dst = *q;
      }
      --n;
      --max;
      q++;
      dst++;
    }

    srcva = va0 + PGSIZE;
  }
  if(got_null){
    return 0;
  } else {
    return -1;
  }
}
`,
  'kernel/proc.c': `#include "types.h"
#include "param.h"
#include "memlayout.h"
#include "riscv.h"
#include "proc.h"
#include "defs.h"

struct cpu cpus[NCPU];

struct proc proc[NPROC];
struct trapframe trapframes[NPROC];   // xv6 gives each process a whole page for this

struct proc *initproc;

int nextpid = 1;

// Return this CPU's cpu struct.
struct cpu*
mycpu(void)
{
  return &cpus[0];
}

// Return the current struct proc *, or zero if none.
struct proc*
myproc(void)
{
  return mycpu()->proc;
}

int
allocpid()
{
  int pid = nextpid;
  nextpid = nextpid + 1;
  return pid;
}

// Look in the process table for an UNUSED proc.
// If found, initialize state required to run in the kernel and return it.
// If there are no free procs, return 0.
struct proc*
allocproc(void)
{
  struct proc *p;

  for(p = proc; p < &proc[NPROC]; p++){
    if(p->state == UNUSED){
      p->pid = allocpid();
      p->state = USED;
      p->killed = 0;
      p->xstate = 0;
      p->chan = 0;
      p->parent = 0;
      p->priority = 10;
      p->sz = 0;
      p->trapframe = &trapframes[p - proc];
      for(int i = 0; i < NPAGE; i++)
        p->pagetable[i] = 0;
      for(int fd = 0; fd < NOFILE; fd++)
        p->ofile[fd] = 0;
      return p;
    }
  }
  return 0;
}

// free a proc structure and the data hanging from it, including user pages.
void
freeproc(struct proc *p)
{
  if(p->sz)
    uvmfree(p, p->sz);
  p->sz = 0;
  p->pid = 0;
  p->parent = 0;
  p->name[0] = 0;
  p->chan = 0;
  p->killed = 0;
  p->xstate = 0;
  p->state = UNUSED;
}

// Set up the first process, init (pid 1).
// In xv6, init is the user program user/init.c, which starts the shell.
// Here the shell is part of the machine, so init runs initmain() below, in the kernel.
void
userinit(void)
{
  struct proc *p;

  p = allocproc();
  initproc = p;
  safestrcpy(p->name, "init", sizeof(p->name));
  p->state = RUNNABLE;
}

// What init does forever: wait for children, so that zombies are freed.
// The shell's programs are init's children, and so is every orphan.
void
initmain(void)
{
  for(;;){
    if(wait(0) < 0)
      sleep(initproc);   // no children right now: sleep until one is given to us
  }
}

// Grow or shrink user memory by n cells.
// Return 0 on success, -1 on failure.
int
growproc(int n)
{
  uint64 sz;
  struct proc *p = myproc();

  sz = p->sz;
  if(n > 0){
    if((sz = uvmalloc(p, sz, sz + n)) == 0) {
      return -1;
    }
  } else if(n < 0){
    sz = uvmdealloc(p, sz, sz + n);
  }
  p->sz = sz;
  return 0;
}

// Create a new process, copying the parent.
int
fork(void)
{
  int pid;
  struct proc *np;
  struct proc *p = myproc();

  // Allocate process.
  if((np = allocproc()) == 0){
    return -1;
  }

  // Copy user memory from parent to child.
  if(uvmcopy(p, np, p->sz) < 0){
    freeproc(np);
    return -1;
  }
  np->sz = p->sz;

  // copy saved user registers.
  *(np->trapframe) = *(p->trapframe);
  copy_registers(np);   // and the ones the CPU keeps (pc, sp)

  // Cause fork to return 0 in the child.
  np->trapframe->a0 = 0;

  // increment reference counts on open file descriptors.
  for(int i = 0; i < NOFILE; i++)
    if(p->ofile[i])
      np->ofile[i] = filedup(p->ofile[i]);

  safestrcpy(np->name, p->name, sizeof(p->name));

  pid = np->pid;
  np->parent = p;
  np->priority = p->priority;
  np->state = RUNNABLE;

  return pid;
}

// Pass p's abandoned children to init.
void
reparent(struct proc *p)
{
  struct proc *pp;

  for(pp = proc; pp < &proc[NPROC]; pp++){
    if(pp->parent == p){
      pp->parent = initproc;
      wakeup(initproc);
    }
  }
}

// Exit the current process. Does not return.
// An exited process remains in the zombie state
// until its parent calls wait().
void
exit(int status)
{
  struct proc *p = myproc();

  if(p == initproc)
    panic("init exiting");

  // Close all open files.
  for(int fd = 0; fd < NOFILE; fd++){
    if(p->ofile[fd]){
      struct file *f = p->ofile[fd];
      fileclose(f);
      p->ofile[fd] = 0;
    }
  }

  // Give any children to init.
  reparent(p);

  // Parent might be sleeping in wait().
  wakeup(p->parent);

  p->xstate = status;
  p->state = ZOMBIE;

  // Jump into the scheduler, never to return.
  sched();
  panic("zombie exit");
}

// Wait for a child process to exit and return its pid.
// Return -1 if this process has no children.
int
wait(uint64 addr)
{
  struct proc *pp;
  int havekids, pid;
  struct proc *p = myproc();

  for(;;){
    // Scan through table looking for exited children.
    havekids = 0;
    for(pp = proc; pp < &proc[NPROC]; pp++){
      if(pp->parent == p){
        havekids = 1;
        if(pp->state == ZOMBIE){
          // Found one.
          pid = pp->pid;
          if(addr != 0 && copyout(p, addr, (char *)&pp->xstate, 1) < 0)
            return -1;
          freeproc(pp);
          return pid;
        }
      }
    }

    // No point waiting if we don't have any children.
    if(!havekids || killed(p)){
      return -1;
    }

    // Wait for a child to exit.
    sleep(p);
  }
}

// Per-CPU process scheduler.
// Each CPU calls scheduler() after setting itself up.
// Scheduler never returns.  It loops, doing:
//  - choose a process to run.
//  - swtch to start running that process.
//  - eventually that process transfers control
//    via swtch back to the scheduler.
void
scheduler(void)
{
  struct proc *p;
  struct cpu *c = mycpu();

  c->proc = 0;
  for(;;){
    // The most recent process to run may have had interrupts
    // turned off; enable them to avoid a deadlock if all
    // processes are waiting.
    intr_on();

    for(p = proc; p < &proc[NPROC]; p++) {
      if(p->state == RUNNABLE) {
        // Switch to chosen process.  It is the process's job
        // to change its state and come back here.
        p->state = RUNNING;
        c->proc = p;
        swtch(p);

        // Process is done running for now.
        c->proc = 0;
      }
    }
  }
}

// Switch to scheduler. The process must already have changed p->state.
// (xv6 calls swtch(&p->context, &mycpu()->context) and checks the locks it holds.)
void
sched(void)
{
  struct proc *p = myproc();

  if(p->state == RUNNING)
    panic("sched running");
  swtch(0);
}

// Give up the CPU for one scheduling round.
void
yield(void)
{
  struct proc *p = myproc();
  p->state = RUNNABLE;
  sched();
}

// Sleep on channel chan; wake up when someone calls wakeup(chan).
// (xv6 also passes a lock. With one CPU, and no interrupts while the kernel
// runs a process, nothing can slip in between here, so this kernel needs none.)
void
sleep(void *chan)
{
  struct proc *p = myproc();

  p->chan = chan;
  p->state = SLEEPING;

  sched();

  // Tidy up.
  p->chan = 0;
}

// Wake up all processes sleeping on channel chan.
void
wakeup(void *chan)
{
  struct proc *p;

  for(p = proc; p < &proc[NPROC]; p++) {
    if(p != myproc()){
      if(p->state == SLEEPING && p->chan == chan) {
        p->state = RUNNABLE;
      }
    }
  }
}

// Kill the process with the given pid.
// The victim won't exit until it tries to return
// to user space (see usertrap() in trap.c).
int
kill(int pid)
{
  struct proc *p;

  for(p = proc; p < &proc[NPROC]; p++){
    if(p->pid == pid && p->state != UNUSED){
      p->killed = 1;
      if(p->state == SLEEPING){
        // Wake process from sleep().
        p->state = RUNNABLE;
      }
      return 0;
    }
  }
  return -1;
}

void
setkilled(struct proc *p)
{
  p->killed = 1;
}

int
killed(struct proc *p)
{
  return p->killed;
}

// Copy to either a user address, or kernel address,
// depending on usr_dst.
// Returns 0 on success, -1 on error.
int
either_copyout(int user_dst, uint64 dst, void *src, uint64 len)
{
  struct proc *p = myproc();
  if(user_dst){
    return copyout(p, dst, src, len);
  } else {
    memmove((char *)dst, src, len);
    return 0;
  }
}

// Copy from either a user address, or kernel address,
// depending on usr_src.
// Returns 0 on success, -1 on error.
int
either_copyin(void *dst, int user_src, uint64 src, uint64 len)
{
  struct proc *p = myproc();
  if(user_src){
    return copyin(p, dst, src, len);
  } else {
    memmove(dst, (char*)src, len);
    return 0;
  }
}
`,
  'kernel/syscall.c': `#include "types.h"
#include "param.h"
#include "memlayout.h"
#include "riscv.h"
#include "proc.h"
#include "syscall.h"
#include "defs.h"

// Fetch the nul-terminated string at addr from the current process.
// Returns length of string, not including nul, or -1 for error.
int
fetchstr(uint64 addr, char *buf, int max)
{
  struct proc *p = myproc();
  if(copyinstr(p, buf, addr, max) < 0)
    return -1;
  return strlen(buf);
}

static uint64
argraw(int n)
{
  struct proc *p = myproc();
  if(n == 0) return p->trapframe->a0;
  if(n == 1) return p->trapframe->a1;
  if(n == 2) return p->trapframe->a2;
  if(n == 3) return p->trapframe->a3;
  if(n == 4) return p->trapframe->a4;
  if(n == 5) return p->trapframe->a5;
  panic("argraw");
  return -1;
}

// Fetch the nth 32-bit system call argument.
void
argint(int n, int *ip)
{
  *ip = argraw(n);
}

// Retrieve an argument as a pointer.
// Doesn't check for legality, since
// copyin/copyout will do that.
void
argaddr(int n, uint64 *ip)
{
  *ip = argraw(n);
}

// Fetch the nth word-sized system call argument as a null-terminated string.
// Copies into buf, at most max.
// Returns string length if OK (including nul), -1 if error.
int
argstr(int n, char *buf, int max)
{
  uint64 addr;
  argaddr(n, &addr);
  return fetchstr(addr, buf, max);
}

// Prototypes for the functions that handle system calls.
extern uint64 sys_fork(void);
extern uint64 sys_exit(void);
extern uint64 sys_wait(void);
extern uint64 sys_read(void);
extern uint64 sys_kill(void);
extern uint64 sys_fstat(void);
extern uint64 sys_dup(void);
extern uint64 sys_getpid(void);
extern uint64 sys_sbrk(void);
extern uint64 sys_sleep(void);
extern uint64 sys_uptime(void);
extern uint64 sys_open(void);
extern uint64 sys_write(void);
extern uint64 sys_unlink(void);
extern uint64 sys_mkdir(void);
extern uint64 sys_close(void);
extern uint64 sys_setprio(void);
extern uint64 sys_fbmap(void);
extern uint64 sys_getevent(void);
extern uint64 sys_pollevent(void);

// An array mapping syscall numbers from syscall.h
// to the function that handles the system call.
static uint64 (*syscalls[])(void) = {
[SYS_fork]    sys_fork,
[SYS_exit]    sys_exit,
[SYS_wait]    sys_wait,
[SYS_read]    sys_read,
[SYS_kill]    sys_kill,
[SYS_fstat]   sys_fstat,
[SYS_dup]     sys_dup,
[SYS_getpid]  sys_getpid,
[SYS_sbrk]    sys_sbrk,
[SYS_sleep]   sys_sleep,
[SYS_uptime]  sys_uptime,
[SYS_open]    sys_open,
[SYS_write]   sys_write,
[SYS_unlink]  sys_unlink,
[SYS_mkdir]   sys_mkdir,
[SYS_close]   sys_close,
[SYS_setprio] sys_setprio,
[SYS_fbmap]   sys_fbmap,
[SYS_getevent] sys_getevent,
[SYS_pollevent] sys_pollevent,
};

void
syscall(void)
{
  int num;
  struct proc *p = myproc();

  num = p->trapframe->a7;
  if(num > 0 && num < sizeof(syscalls) / sizeof(syscalls[0]) && syscalls[num]) {
    // Use num to lookup the system call function for num, call it,
    // and store its return value in p->trapframe->a0
    p->trapframe->a0 = syscalls[num]();
  } else {
    printf("%d %s: unknown sys call %d\\n",
            p->pid, p->name, num);
    p->trapframe->a0 = -1;
  }
}
`,
  'kernel/sysproc.c': `#include "types.h"
#include "param.h"
#include "memlayout.h"
#include "riscv.h"
#include "proc.h"
#include "defs.h"

uint64
sys_exit(void)
{
  int n;
  argint(0, &n);
  exit(n);
  return 0;  // not reached
}

uint64
sys_getpid(void)
{
  return myproc()->pid;
}

uint64
sys_fork(void)
{
  return fork();
}

uint64
sys_wait(void)
{
  uint64 p;
  argaddr(0, &p);
  return wait(p);
}

uint64
sys_sbrk(void)
{
  uint64 addr;
  int n;

  argint(0, &n);
  addr = myproc()->sz;
  if(growproc(n) < 0)
    return -1;
  return addr;
}

uint64
sys_sleep(void)
{
  int n;
  uint ticks0;

  argint(0, &n);
  if(n < 0)
    n = 0;
  ticks0 = ticks;
  while(ticks - ticks0 < n){
    if(killed(myproc())){
      return -1;
    }
    sleep(&ticks);
  }
  return 0;
}

uint64
sys_kill(void)
{
  int pid;

  argint(0, &pid);
  return kill(pid);
}

// return how many clock tick interrupts have occurred
// since start.
uint64
sys_uptime(void)
{
  return ticks;
}

// setprio(n): set this process's priority. Lower = more important. (not in xv6)
uint64
sys_setprio(void)
{
  int n;
  argint(0, &n);
  myproc()->priority = n;
  return 0;
}
`,
  'kernel/trap.c': `#include "types.h"
#include "param.h"
#include "memlayout.h"
#include "riscv.h"
#include "proc.h"
#include "defs.h"

uint ticks;

void
clockintr()
{
  ticks++;
  wakeup(&ticks);
}

//
// handle an interrupt, exception, or system call from user space.
// the CPU switched to this process's kernel stack and calls this
// (in xv6, via the trampoline code in trampoline.S).
//
void
usertrap(void)
{
  struct proc *p = myproc();
  uint64 scause = r_scause();

  if(scause == SCAUSE_ECALL){
    // system call

    if(killed(p))
      exit(-1);

    syscall();
  } else if(scause == INTR_TIMER){
    clockintr();

    // give up the CPU: this is how a process is preempted.
    yield();
  } else if(scause == INTR_EXTERNAL){
    // a device: the keyboard or the mouse
    devintr();
  } else {
    printf("usertrap(): unexpected scause 0x%lx pid=%d %s\\n", scause, p->pid, p->name);
    printf("            stval=0x%lx\\n", r_stval());
    setkilled(p);
  }

  if(killed(p))
    exit(-1);

  // return to user space (in xv6, usertrapret() and the trampoline)
}

// interrupts that arrive while the kernel is running:
// on this machine, only while the scheduler loop is looking for work.
void
kerneltrap()
{
  uint64 scause = r_scause();
  if(scause == INTR_TIMER)
    clockintr();
  else if(scause == INTR_EXTERNAL)
    devintr();
  else
    panic("kerneltrap");
}

// A device interrupted. (xv6 asks the interrupt controller, the PLIC,
// which device it was; this machine has one: the keyboard and mouse.)
void
devintr(void)
{
  inputintr();
}
`,
  'kernel/fs.c': `// File system implementation.  Five layers:
//   + Blocks: allocator for raw disk blocks.
//   + Files: inode allocator, reading, writing, metadata.
//   + Directories: inode with special contents (list of other inodes!)
//   + Names: paths like /docs/notes.txt for convenient naming.
// (bio.c, the buffer cache, is the layer underneath; sysfile.c is the layer above.)
//
// xv6 has one more layer, the log (log.c): it groups each system call's
// writes into one transaction, so that a crash leaves all of them or none.
// This kernel has no log, so the ORDER of the writes is what keeps the
// disk consistent. Type  crashtest  to pull the power at every moment, and
// fsck  to check the disk.
//
// The disk, as mkfs makes it (like xv6's mkfs/mkfs.c):
//   [ boot block | super block | inode blocks | bitmap block | data blocks ]
//         0            1           2 .. 9           10          11 .. 511

#include "types.h"
#include "riscv.h"
#include "param.h"
#include "stat.h"
#include "fs.h"
#include "buf.h"
#include "file.h"
#include "defs.h"

// there should be one superblock per disk device, but we run with
// only one device
struct superblock sb;

static struct inode* iget(uint inum);

// Read the super block.
static void
readsb(struct superblock *sbp)
{
  struct buf *bp;

  bp = bread(1);
  memmove(sbp, bp->data, sizeof(struct superblock));
  brelse(bp);
}

// Init fs
void
fsinit(void) {
  readsb(&sb);
  if(sb.magic != FSMAGIC)
    panic("invalid file system");
}

// Block containing inode i, and the bitmap block holding the bit for block b.
// (xv6 writes these as the macros IBLOCK and BBLOCK.)
uint
iblock(uint i)
{
  return i / IPB + sb.inodestart;
}

uint
bblock(uint b)
{
  return b / BPB + sb.bmapstart;
}

static uint
min(uint a, uint b)
{
  return a < b ? a : b;
}

// Zero a block.
static void
bzero(int bno)
{
  struct buf *bp;

  bp = bread(bno);
  memset(bp->data, 0, BSIZE);
  bwrite(bp);   // xv6: log_write(bp)
  brelse(bp);
}

// Blocks.

// Allocate a zeroed disk block.
// returns 0 if out of disk space.
// (Each bitmap cell holds 32 bits; xv6 uses bytes of 8.)
static uint
balloc(void)
{
  int b, bi, m;
  struct buf *bp;

  bp = 0;
  for(b = 0; b < sb.size; b += BPB){
    bp = bread(bblock(b));
    for(bi = 0; bi < BPB && b + bi < sb.size; bi++){
      m = 1 << (bi % 32);
      if((bp->data[bi/32] & m) == 0){  // Is block free?
        bp->data[bi/32] |= m;  // Mark block in use.
        bwrite(bp);
        brelse(bp);
        bzero(b + bi);
        return b + bi;
      }
    }
    brelse(bp);
  }
  printf("balloc: out of blocks\\n");
  return 0;
}

// Free a disk block.
static void
bfree(int b)
{
  struct buf *bp;
  int bi, m;

  bp = bread(bblock(b));
  bi = b % BPB;
  m = 1 << (bi % 32);
  if((bp->data[bi/32] & m) == 0)
    panic("freeing free block");
  bp->data[bi/32] &= ~m;
  bwrite(bp);
  brelse(bp);
}

// Inodes.
//
// An inode describes a single unnamed file.
// The inode disk structure holds metadata: the file's type,
// its size, the number of links referring to it, and the
// list of blocks holding the file's content.
//
// The inodes are laid out sequentially on disk at block
// sb.inodestart. Each inode has a number, indicating its
// position on the disk.
//
// The kernel keeps a table of in-use inodes in memory
// to provide a place for synchronizing access
// to inodes used by multiple processes. The in-memory
// inodes include book-keeping information that is
// not stored on disk: ip->ref and ip->valid.
//
// * Allocation: an inode is allocated if its type (on disk)
//   is non-zero. ialloc() allocates, and iput() frees if
//   the reference and link counts have fallen to zero.
//
// * Referencing in table: an entry in the inode table
//   is free if ip->ref is zero. Otherwise ip->ref tracks
//   the number of in-memory pointers to the entry (open
//   files and code that is using it). iget() finds or
//   creates a table entry and increments its ref; iput()
//   decrements ref.
//
// * Valid: the information (type, size, &c) in an inode
//   table entry is only correct when ip->valid is 1.
//   ilock() reads the inode from the disk and sets ip->valid.
//
// (xv6 also gives each inode a sleep-lock, taken by ilock() and released by
// iunlock(). This kernel runs one process at a time and its disk never makes
// a process sleep, so it needs no locks: ilock() only reads the inode in.)

struct inode inode[NINODE];   // xv6: itable

// Allocate an inode on the disk.
// Mark it as allocated by giving it type type.
// Returns an allocated and referenced inode,
// or NULL if there is no free inode.
struct inode*
ialloc(short type)
{
  int inum;
  struct buf *bp;
  struct dinode *dip;

  for(inum = 1; inum < sb.ninodes; inum++){
    bp = bread(iblock(inum));
    dip = (struct dinode*)bp->data + inum%IPB;
    if(dip->type == 0){  // a free inode
      memset(dip, 0, sizeof(struct dinode));
      dip->type = type;
      bwrite(bp);   // mark it allocated on the disk (xv6: log_write)
      brelse(bp);
      return iget(inum);
    }
    brelse(bp);
  }
  printf("ialloc: no inodes\\n");
  return 0;
}

// Copy a modified in-memory inode to disk.
// Must be called after every change to an ip->xxx field
// that lives on disk.
void
iupdate(struct inode *ip)
{
  struct buf *bp;
  struct dinode *dip;

  bp = bread(iblock(ip->inum));
  dip = (struct dinode*)bp->data + ip->inum%IPB;
  dip->type = ip->type;
  dip->nlink = ip->nlink;
  dip->size = ip->size;
  memmove(dip->addrs, ip->addrs, NDIRECT+1);
  bwrite(bp);
  brelse(bp);
}

// Find the inode with number inum and return the in-memory copy.
// Does not read it from disk.
static struct inode*
iget(uint inum)
{
  struct inode *ip;
  struct inode *empty;

  // Is the inode already in the table?
  empty = 0;
  for(ip = &inode[0]; ip < &inode[NINODE]; ip++){
    if(ip->ref > 0 && ip->inum == inum){
      ip->ref++;
      return ip;
    }
    if(empty == 0 && ip->ref == 0)    // Remember empty slot.
      empty = ip;
  }

  // Recycle an inode entry.
  if(empty == 0)
    panic("iget: no inodes");

  ip = empty;
  ip->dev = ROOTDEV;
  ip->inum = inum;
  ip->ref = 1;
  ip->valid = 0;
  return ip;
}

// Increment reference count for ip.
// Returns ip to enable ip = idup(ip1) idiom.
struct inode*
idup(struct inode *ip)
{
  ip->ref++;
  return ip;
}

// Read the inode from disk, if it has not been read yet.
void
ilock(struct inode *ip)
{
  struct buf *bp;
  struct dinode *dip;

  if(ip == 0 || ip->ref < 1)
    panic("ilock");

  if(ip->valid == 0){
    bp = bread(iblock(ip->inum));
    dip = (struct dinode*)bp->data + ip->inum%IPB;
    ip->type = dip->type;
    ip->nlink = dip->nlink;
    ip->size = dip->size;
    memmove(ip->addrs, dip->addrs, NDIRECT+1);
    brelse(bp);
    ip->valid = 1;
    if(ip->type == 0)
      panic("ilock: no type");
  }
}

// Drop a reference to an in-memory inode.
// If that was the last reference, the inode table entry can
// be recycled.
// If that was the last reference and the inode has no links
// to it, free the inode (and its content) on disk.
// (xv6's iunlockput() is iunlock() followed by this.)
void
iput(struct inode *ip)
{
  if(ip->ref == 1 && ip->valid && ip->nlink == 0){
    // inode has no links and no other references: truncate and free.
    itrunc(ip);
    ip->type = 0;
    iupdate(ip);
    ip->valid = 0;
  }

  ip->ref--;
}

// Inode content
//
// The content (data) associated with each inode is stored
// in blocks on the disk. The first NDIRECT block numbers
// are listed in ip->addrs[].  The next NINDIRECT blocks are
// listed in block ip->addrs[NDIRECT].

// Return the disk block address of the nth block in inode ip.
// If there is no such block, bmap allocates one.
// returns 0 if out of disk space, or if the file cannot be that big.
static uint
bmap(struct inode *ip, uint bn)
{
  uint addr;
  uint *a;
  struct buf *bp;

  if(bn < NDIRECT){
    if((addr = ip->addrs[bn]) == 0){
      addr = balloc();
      if(addr == 0)
        return 0;
      ip->addrs[bn] = addr;
    }
    return addr;
  }
  bn -= NDIRECT;

  // Try this (bigger files): this kernel stops at NDIRECT blocks.
  // If bn < NINDIRECT, the block's number is entry bn of the indirect
  // block, whose own number is ip->addrs[NDIRECT]. Allocate the indirect
  // block if it is 0 yet; read it with bread() and look at it as a uint
  // array, a = (uint*)bp->data; if a[bn] is 0, balloc() one, store it
  // and bwrite() the indirect block; brelse() it; return the address.

  return 0;   // xv6: panic("bmap: out of range")
}

// Truncate inode (discard contents).
void
itrunc(struct inode *ip)
{
  int i, j;
  struct buf *bp;
  uint *a;

  for(i = 0; i < NDIRECT; i++){
    if(ip->addrs[i]){
      bfree(ip->addrs[i]);
      ip->addrs[i] = 0;
    }
  }

  // Try this (bigger files): free every block listed in the indirect
  // block, then the indirect block itself, and set ip->addrs[NDIRECT] to 0.

  ip->size = 0;
  iupdate(ip);
}

// Copy stat information from inode.
void
stati(struct inode *ip, struct stat *st)
{
  st->dev = ip->dev;
  st->ino = ip->inum;
  st->type = ip->type;
  st->nlink = ip->nlink;
  st->size = ip->size;
}

// Read data from inode.
// If user_dst==1, then dst is a user virtual address;
// otherwise, dst is a kernel address.
int
readi(struct inode *ip, int user_dst, uint64 dst, uint off, uint n)
{
  uint tot, m;
  struct buf *bp;

  if(off > ip->size || off + n < off)
    return 0;
  if(off + n > ip->size)
    n = ip->size - off;

  for(tot = 0; tot < n; tot += m){
    uint addr = bmap(ip, off/BSIZE);
    if(addr == 0)
      break;
    bp = bread(addr);
    m = min(n - tot, BSIZE - off%BSIZE);
    if(either_copyout(user_dst, dst, bp->data + (off % BSIZE), m) == -1) {
      brelse(bp);
      tot = -1;
      break;
    }
    brelse(bp);
    off += m;
    dst += m;
  }
  return tot;
}

// Write data to inode.
// If user_src==1, then src is a user virtual address;
// otherwise, src is a kernel address.
// Returns the number of cells successfully written.
// If the return value is less than the requested n,
// there was an error of some kind.
int
writei(struct inode *ip, int user_src, uint64 src, uint off, uint n)
{
  uint tot, m;
  struct buf *bp;

  if(off > ip->size || off + n < off)
    return -1;
  if(off + n > MAXFILE*BSIZE)
    return -1;

  for(tot = 0; tot < n; tot += m){
    uint addr = bmap(ip, off/BSIZE);
    if(addr == 0)
      break;
    bp = bread(addr);
    m = min(n - tot, BSIZE - off%BSIZE);
    if(either_copyin(bp->data + (off % BSIZE), user_src, src, m) == -1) {
      brelse(bp);
      break;
    }
    bwrite(bp);   // xv6: log_write(bp)
    brelse(bp);
    off += m;
    src += m;
  }

  if(off > ip->size)
    ip->size = off;

  // write the i-node back to disk even if the size didn't change
  // because the loop above might have called bmap() and added a new
  // block to ip->addrs[].
  iupdate(ip);

  return tot;
}

// Directories

int
namecmp(char *s, char *t)
{
  return strncmp(s, t, DIRSIZ);
}

// Look for a directory entry in a directory.
// If found, set *poff to the offset of the entry.
struct inode*
dirlookup(struct inode *dp, char *name, uint *poff)
{
  uint off, inum;
  struct dirent de;

  if(dp->type != T_DIR)
    panic("dirlookup not DIR");

  for(off = 0; off < dp->size; off += sizeof(de)){
    if(readi(dp, 0, (uint64)&de, off, sizeof(de)) != sizeof(de))
      panic("dirlookup read");
    if(de.inum == 0)
      continue;
    if(namecmp(name, de.name) == 0){
      // entry matches path element
      if(poff)
        *poff = off;
      inum = de.inum;
      return iget(inum);
    }
  }

  return 0;
}

// Write a new directory entry (name, inum) into the directory dp.
// Returns 0 on success, -1 on failure (e.g. out of disk blocks).
int
dirlink(struct inode *dp, char *name, uint inum)
{
  int off;
  struct dirent de;
  struct inode *ip;

  // Check that name is not present.
  if((ip = dirlookup(dp, name, 0)) != 0){
    iput(ip);
    return -1;
  }

  // Look for an empty dirent.
  for(off = 0; off < dp->size; off += sizeof(de)){
    if(readi(dp, 0, (uint64)&de, off, sizeof(de)) != sizeof(de))
      panic("dirlink read");
    if(de.inum == 0)
      break;
  }

  strncpy(de.name, name, DIRSIZ);
  de.inum = inum;
  if(writei(dp, 0, (uint64)&de, off, sizeof(de)) != sizeof(de))
    return -1;

  return 0;
}

// Paths

// Copy the next path element from path into name.
// Return a pointer to the element following the copied one.
// The returned path has no leading slashes,
// so the caller can check *path=='\\0' to see if the name is the last one.
// If no name to remove, return 0.
//
// Examples:
//   skipelem("a/bb/c", name) = "bb/c", setting name = "a"
//   skipelem("///a//bb", name) = "bb", setting name = "a"
//   skipelem("a", name) = "", setting name = "a"
//   skipelem("", name) = skipelem("////", name) = 0
//
static char*
skipelem(char *path, char *name)
{
  char *s;
  int len;

  while(*path == '/')
    path++;
  if(*path == 0)
    return 0;
  s = path;
  while(*path != '/' && *path != 0)
    path++;
  len = path - s;
  if(len >= DIRSIZ)
    memmove(name, s, DIRSIZ);
  else {
    memmove(name, s, len);
    name[len] = 0;
  }
  while(*path == '/')
    path++;
  return path;
}

// Look up and return the inode for a path name.
// If parent != 0, return the inode for the parent and copy the final
// path element into name, which must have room for DIRSIZ cells.
// (xv6 starts a path without a leading / at the current directory,
// p->cwd. This kernel has no current directory: every path starts at the root.)
static struct inode*
namex(char *path, int nameiparent, char *name)
{
  struct inode *ip;
  struct inode *next;

  ip = iget(ROOTINO);

  while((path = skipelem(path, name)) != 0){
    ilock(ip);
    if(ip->type != T_DIR){
      iput(ip);
      return 0;
    }
    if(nameiparent && *path == 0){
      // Stop one level early.
      return ip;
    }
    if((next = dirlookup(ip, name, 0)) == 0){
      iput(ip);
      return 0;
    }
    iput(ip);
    ip = next;
  }
  if(nameiparent){
    iput(ip);
    return 0;
  }
  return ip;
}

struct inode*
namei(char *path)
{
  char name[DIRSIZ];
  return namex(path, 0, name);
}

struct inode*
nameiparent(char *path, char *name)
{
  return namex(path, 1, name);
}
`,

  // ------------------------------------------------------------------ user space
  'user/user.h': `// system calls
int fork(void);
int exit(int);
int wait(int*);
int write(int, void*, int);
int read(int, void*, int);
int close(int);
int kill(int);
int open(char*, int);
int unlink(char*);
struct stat;
int fstat(int fd, struct stat*);
int mkdir(char*);
int dup(int);
int getpid(void);
char* sbrk(int);
int sleep(int);
int uptime(void);
int setprio(int);              // not in xv6
struct event;
int fbmap(void);               // not in xv6: map the screen, return its address
int getevent(struct event*);   // not in xv6: wait for a key or mouse event
int pollevent(struct event*);  // not in xv6: 1 and the next event, or 0 if none

// ulib.c (the user library)
int strlen(char*);
char* strcpy(char*, char*);
int strcmp(char*, char*);
void* memset(void*, int, int);
void* memmove(void*, void*, int);
int atoi(char*);
int printf(char*, ...);
int fprintf(int, char*, ...);
`,
  'hello.c': `#include "kernel/types.h"
#include "user/user.h"

// Try this: make this program print  Hello from user space!
// Then type  hello  to compile and run it.

int
main(void)
{
  exit(0);
}
`,
  'pid.c': `#include "kernel/types.h"
#include "user/user.h"

int
main(void)
{
  printf("I am process %d\\n", getpid());
  exit(0);
}
`,
  'ppid.c': `#include "kernel/types.h"
#include "user/user.h"

// Uses a system call that does not exist yet: getppid().
int
main(void)
{
  printf("my parent is process %d\\n", getppid());
  exit(0);
}
`,
  'forkdemo.c': `#include "kernel/types.h"
#include "user/user.h"

// Try this: fork a child process.
// The child prints  child: hello  and exits.
// The parent waits for the child, then prints  parent: child finished
//
// fork() returns 0 in the child, and the child's pid in the parent.
// wait(0) sleeps until a child exits, and returns its pid.

int
main(void)
{
  int pid = fork();

  exit(0);
}
`,
  'zombie.c': `#include "kernel/types.h"
#include "user/user.h"

// Try this: make a zombie.
// Fork a child that exits straight away. The parent should sleep(1000)
// (a few seconds) and then exit WITHOUT calling wait().
// Run it in the background with  zombie &  and type  ps  quickly.

int
main(void)
{

  exit(0);
}
`,
  'schedtest.c': `#include "kernel/types.h"
#include "user/user.h"

// Three children do the same amount of work.
// Child 2 is important: priority 1. The others get priority 5.
// (Lower number = more important. A child inherits its parent's priority.)
int
main(void)
{
  for(int i = 0; i < 3; i++){
    if(i == 2) setprio(1); else setprio(5);
    if(fork() == 0){
      int x = 0;
      for(int k = 0; k < 5000; k++)
        x = x + k;
      printf("child %d done\\n", i);
      exit(0);
    }
  }
  for(int i = 0; i < 3; i++)
    wait(0);
  exit(0);
}
`,
  'lazy.c': `#include "kernel/types.h"
#include "user/user.h"

#define PGSIZE 128

// Asks for 40 pages, but only touches 2 of them.
int
main(void)
{
  char *a = sbrk(40 * PGSIZE);
  if(a == (char*)-1){
    printf("lazy: sbrk failed: not enough memory for 40 pages\\n");
    exit(1);
  }
  a[0] = 'x';
  a[39 * PGSIZE] = 'y';
  printf("lazy: got 40 pages and touched 2 of them: %c%c\\n", a[0], a[39 * PGSIZE]);
  exit(0);
}
`,
  'uptime.c': `#include "kernel/types.h"
#include "user/user.h"

int
main(void)
{
  printf("up %d ticks\\n", uptime());
  exit(0);
}
`,
  'spin.c': `#include "kernel/types.h"
#include "user/user.h"

// Runs forever. Start it with  spin &  then watch it in  ps , and  kill  it.
int
main(void)
{
  int n = 0;
  for(;;)
    n++;
}
`,
};
// ------------------------------------------------------------------ the screen and input devices (and a UI library)
// A 3x5 pixel font for characters 32..127, drawn for this project. Each glyph is 5 rows of 3 pixels, '#' = on.
const TK_GLYPHS = {
  ' ': '... ... ... ... ...', '!': '.#. .#. .#. ... .#.', '"': '#.# #.# ... ... ...', '#': '#.# ### #.# ### #.#', '$': '.## ##. .#. .## ##.',
  '%': '#.. ..# .#. #.. ..#', '&': '.#. #.# .#. #.# .##', "'": '.#. .#. ... ... ...', '(': '..# .#. .#. .#. ..#', ')': '#.. .#. .#. .#. #..',
  '*': '... #.# .#. #.# ...', '+': '... .#. ### .#. ...', ',': '... ... ... .#. #..', '-': '... ... ### ... ...', '.': '... ... ... ... .#.',
  '/': '..# ..# .#. #.. #..', 0: '### #.# #.# #.# ###', 1: '.#. ##. .#. .#. ###', 2: '### ..# ### #.. ###', 3: '### ..# .## ..# ###',
  4: '#.# #.# ### ..# ..#', 5: '### #.. ### ..# ###', 6: '### #.. ### #.# ###', 7: '### ..# ..# .#. .#.', 8: '### #.# ### #.# ###',
  9: '### #.# ### ..# ###', ':': '... .#. ... .#. ...', ';': '... .#. ... .#. #..', '<': '..# .#. #.. .#. ..#', '=': '... ### ... ### ...',
  '>': '#.. .#. ..# .#. #..', '?': '### ..# .#. ... .#.', '@': '### #.# #.# #.. ###', A: '.#. #.# ### #.# #.#', B: '##. #.# ##. #.# ##.',
  C: '.## #.. #.. #.. .##', D: '##. #.# #.# #.# ##.', E: '### #.. ##. #.. ###', F: '### #.. ##. #.. #..', G: '.## #.. #.# #.# .##',
  H: '#.# #.# ### #.# #.#', I: '### .#. .#. .#. ###', J: '..# ..# ..# #.# .#.', K: '#.# #.# ##. #.# #.#', L: '#.. #.. #.. #.. ###',
  M: '#.# ### ### #.# #.#', N: '##. #.# #.# #.# #.#', O: '.#. #.# #.# #.# .#.', P: '##. #.# ##. #.. #..', Q: '.#. #.# #.# ##. .##',
  R: '##. #.# ##. #.# #.#', S: '.## #.. .#. ..# ##.', T: '### .#. .#. .#. .#.', U: '#.# #.# #.# #.# ###', V: '#.# #.# #.# #.# .#.',
  W: '#.# #.# ### ### #.#', X: '#.# #.# .#. #.# #.#', Y: '#.# #.# .#. .#. .#.', Z: '### ..# .#. #.. ###', '[': '##. #.. #.. #.. ##.',
  '\\': '#.. #.. .#. ..# ..#', ']': '.## ..# ..# ..# .##', '^': '.#. #.# ... ... ...', _: '... ... ... ... ###', '`': '#.. .#. ... ... ...',
  '{': '.## .#. ##. .#. .##', '|': '.#. .#. .#. .#. .#.', '}': '##. .#. .## .#. ##.', '~': '... ##. .## ... ...',
};
const tkGlyphBits = (c) => { const g = TK_GLYPHS[c] || TK_GLYPHS[c.toUpperCase()] || TK_GLYPHS[' ']; return [...g.replace(/ /g, '')].reduce((n, ch) => n * 2 + (ch === '#' ? 1 : 0), 0); };
const TK_FONT_C = Array.from({ length: 96 }, (_, i) => tkGlyphBits(String.fromCharCode(32 + i))).map((n, i) => `${n}${i < 95 ? ',' : ''}${i % 12 === 11 ? '\n  ' : ' '}`).join('');

TK_KERNEL_C.push('kernel/screen.c', 'kernel/input.c');
Object.assign(TK_FILES, {
  'kernel/event.h': `// A key press or a mouse event from the input device.
// (Shared by the kernel and user programs, like xv6's kernel/stat.h.)
struct event {
  int type;   // EV_KEY, EV_DOWN, EV_UP or EV_MOVE
  int x;      // mouse position, in screen pixels
  int y;
  int key;    // for EV_KEY: the character, or one of the KEY_ codes
};

#define EV_KEY    1
#define EV_DOWN   2   // a mouse button went down
#define EV_UP     3   // ... and came back up
#define EV_MOVE   4   // the mouse moved while a button was down

#define KEY_ENTER 10
#define KEY_ESC   27
#define KEY_UP    128
#define KEY_DOWN  129
#define KEY_LEFT  130
#define KEY_RIGHT 131
`,
  'kernel/screen.c': `// The screen: FBW x FBH pixels, one cell per pixel, holding a color 0-15.
// Its memory sits at physical address FBBASE, the way a PC's VGA memory sits at 0xA0000.
// The hardware shows whatever is in that memory. There is no driver to call:
// fbmap() maps those physical pages into the calling process, at virtual
// address FBVA, so the program draws by writing memory.
// (Linux does the same with mmap() on /dev/fb0.)

#include "types.h"
#include "param.h"
#include "memlayout.h"
#include "riscv.h"
#include "proc.h"
#include "defs.h"

uint64
sys_fbmap(void)
{
  struct proc *p = myproc();

  for(int i = 0; i < FBSIZE / PGSIZE; i++){
    pte_t *pte = walk(p, FBVA + i*PGSIZE);
    if((*pte & PTE_V) == 0)
      mappages(p, FBVA + i*PGSIZE, FBBASE + i*PGSIZE, PTE_R|PTE_W|PTE_U);
  }
  return FBVA;
}
`,
  'kernel/input.c': `// The input driver: keyboard and mouse.
// When the user presses a key or clicks the screen, the input device raises an
// interrupt; devintr() in trap.c calls inputintr(), which copies the device's
// events into a buffer and wakes up any process waiting in getevent().
// (xv6's console driver works the same way: uartintr() -> consoleintr() -> wakeup.)

#include "types.h"
#include "param.h"
#include "memlayout.h"
#include "riscv.h"
#include "proc.h"
#include "event.h"
#include "defs.h"

#define NEVENT 32

struct event events[NEVENT];  // a ring buffer of events
uint ev_r;                    // index of the next event to read
uint ev_w;                    // index of the next free slot

void
inputintr(void)
{
  struct event e;

  while(input_read(&e)){       // read the device's next event, if it has one
    if(ev_w - ev_r < NEVENT){  // drop events if the buffer is full
      events[ev_w % NEVENT] = e;
      ev_w++;
    }
  }
  wakeup(&ev_r);
}

// getevent(&e): wait for the next key or mouse event, and copy it to e.
uint64
sys_getevent(void)
{
  uint64 addr;
  struct event e;

  argaddr(0, &addr);
  while(ev_r == ev_w){
    if(killed(myproc()))
      return -1;
    sleep(&ev_r);
  }
  e = events[ev_r % NEVENT];
  ev_r++;
  if(copyout(myproc(), addr, (char *)&e, sizeof(e)) < 0)
    return -1;
  return 0;
}

// pollevent(&e): like getevent(), but it never waits.
// It should return 1 and copy the next event to e, or return 0 if there is none.
// Try this: write it.
uint64
sys_pollevent(void)
{
  return -1;
}
`,
  'user/gfx.h': `// The graphics library: draw on the screen by writing its memory.
// (In a real system this would be a .c file linked into your program.)
//
//   gfx_init()                      map the screen into this program (fbmap)
//   clear(color)                    fill the whole screen
//   pixel(x, y, color)              one pixel
//   fill(x, y, w, h, color)         a filled rectangle
//   box(x, y, w, h, color)          a rectangle outline
//   line(x0, y0, x1, y1, color)     a straight line
//   text(x, y, "WORDS", color)      text, 4 pixels per character
//   inside(&e, x, y, w, h)          is the mouse event e inside this rectangle?
//   itoa(n, buf)                    turn a number into text

#include "kernel/event.h"

#define W 128
#define H 96

enum { BLACK, BLUE, GREEN, CYAN, RED, MAGENTA, BROWN, LIGHTGRAY,
       DARKGRAY, LIGHTBLUE, LIGHTGREEN, LIGHTCYAN, LIGHTRED, PINK, YELLOW, WHITE };

int *screen;   // the screen's pixels, row by row: screen[y * W + x]

// 3x5 pixel font for characters 32..127: 15 bits per character, row by row.
int font[96] = {
  ${TK_FONT_C}};

void
gfx_init(void)
{
  screen = (int *) fbmap();
}

void
pixel(int x, int y, int c)
{
  if(x >= 0 && x < W && y >= 0 && y < H)
    screen[y * W + x] = c;
}

void
fill(int x, int y, int w, int h, int c)
{
  int x1 = x + w;
  int y1 = y + h;
  if(x < 0) x = 0;
  if(y < 0) y = 0;
  if(x1 > W) x1 = W;
  if(y1 > H) y1 = H;
  for(int yy = y; yy < y1; yy++){
    int *row = screen + yy * W;
    for(int xx = x; xx < x1; xx++)
      row[xx] = c;
  }
}

void
clear(int c)
{
  fill(0, 0, W, H, c);
}

void
box(int x, int y, int w, int h, int c)
{
  fill(x, y, w, 1, c);
  fill(x, y + h - 1, w, 1, c);
  fill(x, y, 1, h, c);
  fill(x + w - 1, y, 1, h, c);
}

// Bresenham's line algorithm: step along the longer direction, one pixel at a time.
void
line(int x0, int y0, int x1, int y1, int c)
{
  int dx = x1 > x0 ? x1 - x0 : x0 - x1;
  int dy = y1 > y0 ? y0 - y1 : y1 - y0;   // negative
  int sx = x0 < x1 ? 1 : -1;
  int sy = y0 < y1 ? 1 : -1;
  int err = dx + dy;
  for(;;){
    pixel(x0, y0, c);
    if(x0 == x1 && y0 == y1)
      break;
    int e2 = 2 * err;
    if(e2 >= dy){ err += dy; x0 += sx; }
    if(e2 <= dx){ err += dx; y0 += sy; }
  }
}

void
glyph(int x, int y, int ch, int c)
{
  if(ch >= 'a' && ch <= 'z')
    ch = ch - 'a' + 'A';
  if(ch < 32 || ch > 127)
    return;
  int bits = font[ch - 32];
  for(int r = 0; r < 5; r++)
    for(int k = 0; k < 3; k++)
      if((bits >> (14 - (r * 3 + k))) & 1)
        pixel(x + k, y + r, c);
}

void
text(int x, int y, char *s, int c)
{
  for(int i = 0; s[i]; i++)
    glyph(x + i * 4, y, s[i], c);
}

int
inside(struct event *e, int x, int y, int w, int h)
{
  return e->x >= x && e->x < x + w && e->y >= y && e->y < y + h;
}

char*
itoa(int n, char *buf)
{
  char tmp[12];
  int i = 0, j = 0;
  int neg = n < 0;
  if(neg)
    n = -n;
  if(n == 0)
    tmp[i++] = '0';
  while(n > 0){
    tmp[i++] = '0' + n % 10;
    n = n / 10;
  }
  if(neg)
    buf[j++] = '-';
  while(i > 0)
    buf[j++] = tmp[--i];
  buf[j] = 0;
  return buf;
}
`,
  'hellogfx.c': `#include "kernel/types.h"
#include "user/user.h"
#include "user/gfx.h"

// Your first picture. Run it, then click the screen and press q to quit.
// Try this: draw a RED filled box, and write some text inside it.
// fill(x, y, width, height, color) and text(x, y, "WORDS", color) are in user/gfx.h.

int
main(void)
{
  struct event e;

  gfx_init();
  clear(BLUE);
  text(4, 4, "HELLO FROM MY OS", WHITE);
  text(4, 88, "PRESS Q TO QUIT", LIGHTGRAY);

  for(;;){
    getevent(&e);
    if(e.type == EV_KEY && e.key == 'q')
      break;
  }
  exit(0);
}
`,
  'desktop.c': `#include "kernel/types.h"
#include "user/user.h"
#include "user/gfx.h"

// A tiny desktop: a menu bar, a window and a button. q quits.

#define BX 44   // the button: x, y, width, height
#define BY 50
#define BW 40
#define BH 13

int clicks = 0;

void
draw_button(int color)
{
  fill(BX, BY, BW, BH, color);
  box(BX, BY, BW, BH, BLACK);
  text(BX + 10, BY + 4, "CLICK", BLACK);
}

void
draw(void)
{
  clear(CYAN);                    // the desktop
  fill(0, 0, W, 9, LIGHTGRAY);    // the menu bar
  text(2, 2, "MY OS", BLACK);
  fill(20, 20, 88, 56, WHITE);    // a window
  fill(20, 20, 88, 9, BLUE);      // its title bar
  text(23, 22, "HELLO WINDOW", WHITE);
  draw_button(LIGHTGRAY);
}

int
main(void)
{
  struct event e;
  char buf[12];

  gfx_init();
  draw();
  for(;;){
    getevent(&e);
    if(e.type == EV_KEY && e.key == 'q')
      break;
    if(e.type == EV_DOWN && inside(&e, BX, BY, BW, BH)){
      // Try this: count the click, draw the button GREEN, and show
      // the number of clicks in the window. itoa(clicks, buf) gives the text.
    }
  }
  exit(0);
}
`,
  'bounce.c': `#include "kernel/types.h"
#include "user/user.h"
#include "user/gfx.h"

// A ball bounces around the screen. Arrow keys steer it; q quits.
// It checks for keys with pollevent(), because getevent() would stop
// the animation while it waits.

int
main(void)
{
  struct event e;
  int x = 10, y = 20, dx = 1, dy = 1;

  gfx_init();
  clear(BLACK);
  text(2, 2, "BOUNCE  ARROWS STEER  Q QUITS", WHITE);
  for(;;){
    fill(x, y, 4, 4, BLACK);
    x += dx;
    y += dy;
    if(x <= 0 || x >= W - 4) dx = -dx;
    if(y <= 9 || y >= H - 4) dy = -dy;
    fill(x, y, 4, 4, YELLOW);

    while(pollevent(&e) == 1){
      if(e.type == EV_KEY && e.key == 'q')
        exit(0);
      if(e.type == EV_KEY && e.key == KEY_LEFT) dx = -1;
      if(e.type == EV_KEY && e.key == KEY_RIGHT) dx = 1;
      if(e.type == EV_KEY && e.key == KEY_UP) dy = -1;
      if(e.type == EV_KEY && e.key == KEY_DOWN) dy = 1;
    }
    sleep(10);
  }
}
`,
  'paint.c': `#include "kernel/types.h"
#include "kernel/fcntl.h"
#include "user/user.h"
#include "user/gfx.h"

// Paint: click a color at the bottom, then draw with the mouse. c clears, q quits.
// s saves the picture to the file paint.img on the disk, and l loads it back.
// (One cell per pixel: W * H = 12288 cells, 96 disk blocks.)

void
save(void)
{
  int fd = open("paint.img", O_CREATE | O_WRONLY | O_TRUNC);
  if(fd < 0){
    printf("paint: cannot create paint.img\\n");
    return;
  }
  int n = write(fd, screen, W * H);
  close(fd);
  if(n == W * H)
    printf("paint: saved paint.img (%d cells)\\n", n);
  else
    printf("paint: saved only %d of %d cells: the file system cannot make a file this big\\n", n, W * H);
}

void
load(void)
{
  int fd = open("paint.img", O_RDONLY);
  if(fd < 0){
    printf("paint: there is no paint.img yet: press s to save first\\n");
    return;
  }
  int n = read(fd, screen, W * H);
  close(fd);
  printf("paint: loaded %d cells from paint.img\\n", n);
}

void
palette(void)
{
  for(int i = 0; i < 16; i++)
    fill(i * 8, H - 8, 8, 8, i);
  fill(0, H - 9, W, 1, DARKGRAY);
}

int
main(void)
{
  struct event e;
  int color = WHITE, down = 0;
  int lastx = 0, lasty = 0;   // where the mouse was: join the points with a line

  gfx_init();
  clear(BLACK);
  palette();
  for(;;){
    getevent(&e);
    if(e.type == EV_KEY && e.key == 'q')
      break;
    if(e.type == EV_KEY && e.key == 'c'){
      clear(BLACK);
      palette();
    }
    if(e.type == EV_KEY && e.key == 's')
      save();
    if(e.type == EV_KEY && e.key == 'l')
      load();
    if(e.type == EV_DOWN && e.y >= H - 8){
      color = e.x / 8;
    } else if(e.type == EV_DOWN){
      down = 1;
      lastx = e.x;
      lasty = e.y;
      pixel(e.x, e.y, color);
    }
    if(e.type == EV_UP)
      down = 0;
    if(down && e.type == EV_MOVE && e.y < H - 9){
      line(lastx, lasty, e.x, e.y, color);
      lastx = e.x;
      lasty = e.y;
    }
  }
  exit(0);
}
`,
});
// ------------------------------------------------------------------ the file system (xv6's fs.h, bio.c, fs.c, file.c, sysfile.c)
TK_KERNEL_C.push('kernel/bio.c', 'kernel/file.c', 'kernel/sysfile.c');
Object.assign(TK_FILES, {
  'kernel/stat.h': `#define T_DIR     1   // Directory
#define T_FILE    2   // File

struct stat {
  int dev;     // File system's disk device
  uint ino;    // Inode number
  short type;  // Type of file
  short nlink; // Number of links to file
  uint64 size; // Size of file in cells
};
`,
  'kernel/fcntl.h': `#define O_RDONLY  0x000
#define O_WRONLY  0x001
#define O_RDWR    0x002
#define O_CREATE  0x200
#define O_TRUNC   0x400
`,
  'kernel/fs.h': `// On-disk file system format.
// Both the kernel and user programs use this header file.
// Sizes count 32-bit cells, like everything on this machine.

#define ROOTINO  1   // root i-number
#define BSIZE 128    // block size (xv6: 1024 bytes)

// Disk layout:
// [ boot block | super block | inode blocks | free bit map | data blocks ]
// (xv6 also has log blocks, after the super block.)
//
// mkfs computes the super block and builds an initial file system. The
// super block describes the disk layout:
struct superblock {
  uint magic;        // Must be FSMAGIC
  uint size;         // Size of file system image (blocks)
  uint nblocks;      // Number of data blocks
  uint ninodes;      // Number of inodes.
  uint inodestart;   // Block number of first inode block
  uint bmapstart;    // Block number of first free map block
};

#define FSMAGIC 0x10203040

#define NDIRECT 12
#define NINDIRECT (BSIZE / sizeof(uint))
#define MAXFILE (NDIRECT + NINDIRECT)

// On-disk inode structure
struct dinode {
  short type;           // File type (0: free)
  short nlink;          // Number of links to inode in file system
  uint size;            // Size of file (cells)
  uint addrs[NDIRECT+1];   // Data block addresses
};

// Inodes per block.
#define IPB           (BSIZE / sizeof(struct dinode))

// Bitmap bits per block (32 bits in each cell)
#define BPB           (BSIZE*32)

// Directory is a file containing a sequence of dirent structures.
#define DIRSIZ 15

struct dirent {
  ushort inum;
  char name[DIRSIZ];
};
`,
  'kernel/buf.h': `struct buf {
  int valid;   // has data been read from disk?
  uint blockno;
  uint refcnt;
  struct buf *prev; // LRU cache list
  struct buf *next;
  uchar data[BSIZE];
};
`,
  'kernel/file.h': `// An open file. Several file descriptors (in one process or after fork,
// in several) can share one struct file, and so its offset.
#define FD_NONE    0
#define FD_CONSOLE 1   // xv6: FD_DEVICE, with the console as device 1
#define FD_INODE   2

struct file {
  int type;
  int ref; // reference count
  char readable;
  char writable;
  struct inode *ip;  // FD_INODE
  uint off;          // FD_INODE
};

// in-memory copy of an inode
struct inode {
  uint dev;           // Device number
  uint inum;          // Inode number
  int ref;            // Reference count
  int valid;          // inode has been read from disk?

  short type;         // copy of disk inode
  short nlink;
  uint size;
  uint addrs[NDIRECT+1];
};
`,
  'kernel/bio.c': `// Buffer cache.
//
// The buffer cache is a linked list of buf structures holding
// cached copies of disk block contents.  Caching disk blocks
// in memory reduces the number of disk reads and also provides
// a synchronization point for disk blocks used by multiple processes.
//
// Interface:
// * To get a buffer for a particular disk block, call bread.
// * After changing buffer data, call bwrite to write it to disk.
// * When done with the buffer, call brelse.
// * Do not use the buffer after calling brelse.
//
// (xv6 also gives each buffer a sleep-lock, and its disk driver sleeps until
// the disk's interrupt says a read or write is done. This disk finishes at
// once, and one process runs at a time, so this cache needs no locks.)

#include "types.h"
#include "param.h"
#include "fs.h"
#include "buf.h"
#include "defs.h"

struct buf bufs[NBUF];

// Linked list of all buffers, through prev/next.
// Sorted by how recently the buffer was used.
// head.next is most recent, head.prev is least.
struct buf head;

void
binit(void)
{
  struct buf *b;

  // Create linked list of buffers
  head.prev = &head;
  head.next = &head;
  for(b = bufs; b < &bufs[NBUF]; b++){
    b->blockno = -1;   // holds no block yet
    b->next = head.next;
    b->prev = &head;
    head.next->prev = b;
    head.next = b;
  }
}

// Look through buffer cache for block blockno.
// If not found, allocate a buffer.
static struct buf*
bget(uint blockno)
{
  struct buf *b;

  // Is the block already cached?
  for(b = head.next; b != &head; b = b->next){
    if(b->blockno == blockno){
      b->refcnt++;
      return b;
    }
  }

  // Not cached.
  // Recycle the least recently used (LRU) unused buffer.
  for(b = head.prev; b != &head; b = b->prev){
    if(b->refcnt == 0) {
      b->blockno = blockno;
      b->valid = 0;
      b->refcnt = 1;
      return b;
    }
  }
  panic("bget: no buffers");
  return 0;
}

// Return a buffer with the contents of the indicated block.
// (xv6's bread also takes a device number.)
struct buf*
bread(uint blockno)
{
  struct buf *b;

  b = bget(blockno);
  if(!b->valid) {
    virtio_disk_rw(b, 0);
    b->valid = 1;
  }
  return b;
}

// Write b's contents to disk.
void
bwrite(struct buf *b)
{
  virtio_disk_rw(b, 1);
}

// Release a buffer.
// Move to the head of the most-recently-used list.
void
brelse(struct buf *b)
{
  if(b->refcnt < 1)
    panic("brelse");

  b->refcnt--;
  if (b->refcnt == 0) {
    // no one is waiting for it.
    b->next->prev = b->prev;
    b->prev->next = b->next;
    b->next = head.next;
    b->prev = &head;
    head.next->prev = b;
    head.next = b;
  }
}
`,
  'kernel/file.c': `//
// Support functions for system calls that involve file descriptors.
//

#include "types.h"
#include "riscv.h"
#include "param.h"
#include "memlayout.h"
#include "proc.h"
#include "fs.h"
#include "stat.h"
#include "file.h"
#include "defs.h"

struct file ftable[NFILE];   // xv6: ftable.file

// Allocate a file structure.
struct file*
filealloc(void)
{
  struct file *f;

  for(f = ftable; f < &ftable[NFILE]; f++){
    if(f->ref == 0){
      f->ref = 1;
      return f;
    }
  }
  return 0;
}

// Increment ref count for file f.
struct file*
filedup(struct file *f)
{
  if(f->ref < 1)
    panic("filedup");
  f->ref++;
  return f;
}

// Close file f.  (Decrement ref count, close when reaches 0.)
void
fileclose(struct file *f)
{
  if(f->ref < 1)
    panic("fileclose");
  f->ref--;
  if(f->ref > 0)
    return;
  if(f->type == FD_INODE)
    iput(f->ip);
  f->type = FD_NONE;
  f->ip = 0;
}

// Give process p file descriptors 0, 1 and 2, all on the console.
// (not in xv6: there, init opens the console once, and every process
// inherits descriptors 0, 1 and 2 from its parent through fork.)
void
stdfiles(struct proc *p)
{
  struct file *f = filealloc();
  if(f == 0)
    panic("stdfiles: no files");
  f->type = FD_CONSOLE;
  f->readable = 1;
  f->writable = 1;
  p->ofile[0] = f;
  p->ofile[1] = filedup(f);
  p->ofile[2] = filedup(f);
}

// Get metadata about file f.
// addr is a user virtual address, pointing to a struct stat.
int
filestat(struct file *f, uint64 addr)
{
  struct proc *p = myproc();
  struct stat st;

  if(f->type == FD_INODE){
    ilock(f->ip);
    stati(f->ip, &st);
    if(copyout(p, addr, (char *)&st, sizeof(st)) < 0)
      return -1;
    return 0;
  }
  return -1;
}

// Write n cells from user address addr to the console.
// (xv6: consolewrite() in console.c, which sends them to the UART.)
static int
console_write(uint64 addr, int n)
{
  char buf[64];

  for(int done = 0; done < n; done += 64){
    int m = n - done;
    if(m > 64)
      m = 64;
    if(copyin(myproc(), buf, addr + done, m) < 0)
      return -1;
    consolewrite(buf, m);
  }
  return n;
}

// Read from file f.
// addr is a user virtual address.
int
fileread(struct file *f, uint64 addr, int n)
{
  int r = 0;

  if(f->readable == 0)
    return -1;

  if(f->type == FD_CONSOLE){
    // The terminal does not send its keys to programs on this machine
    // (programs read the keyboard with getevent()), so the console reads
    // like an empty file.
    r = 0;
  } else if(f->type == FD_INODE){
    ilock(f->ip);
    if((r = readi(f->ip, 1, addr, f->off, n)) > 0)
      f->off += r;
  } else {
    panic("fileread");
  }

  return r;
}

// Write to file f.
// addr is a user virtual address.
// Returns how many cells were written. (xv6 returns -1 unless all n were.)
int
filewrite(struct file *f, uint64 addr, int n)
{
  int r = 0;

  if(f->writable == 0)
    return -1;

  if(f->type == FD_CONSOLE){
    r = console_write(addr, n);
  } else if(f->type == FD_INODE){
    // xv6 writes a few blocks at a time here, so that one
    // system call never overflows the log. This kernel has no log.
    ilock(f->ip);
    if((r = writei(f->ip, 1, addr, f->off, n)) > 0)
      f->off += r;
  } else {
    panic("filewrite");
  }

  return r;
}
`,
  'kernel/sysfile.c': `//
// File-system system calls.
// Mostly argument checking, since we don't trust
// user code, and calls into file.c and fs.c.
//

#include "types.h"
#include "riscv.h"
#include "param.h"
#include "memlayout.h"
#include "proc.h"
#include "stat.h"
#include "fs.h"
#include "file.h"
#include "fcntl.h"
#include "defs.h"

// Fetch the nth word-sized system call argument as a file descriptor
// and return both the descriptor and the corresponding struct file.
static int
argfd(int n, int *pfd, struct file **pf)
{
  int fd;
  struct file *f;

  argint(n, &fd);
  if(fd < 0 || fd >= NOFILE || (f = myproc()->ofile[fd]) == 0)
    return -1;
  if(pfd)
    *pfd = fd;
  if(pf)
    *pf = f;
  return 0;
}

// Allocate a file descriptor for the given file.
// Takes over file reference from caller on success.
// (xv6's fdalloc uses myproc(); this one takes the process, for kopen.)
static int
fdalloc(struct proc *p, struct file *f)
{
  int fd;

  for(fd = 0; fd < NOFILE; fd++){
    if(p->ofile[fd] == 0){
      p->ofile[fd] = f;
      return fd;
    }
  }
  return -1;
}

uint64
sys_dup(void)
{
  struct file *f;
  int fd;

  if(argfd(0, 0, &f) < 0)
    return -1;
  if((fd = fdalloc(myproc(), f)) < 0)
    return -1;
  filedup(f);
  return fd;
}

uint64
sys_read(void)
{
  struct file *f;
  int n;
  uint64 p;

  argaddr(1, &p);
  argint(2, &n);
  if(argfd(0, 0, &f) < 0)
    return -1;
  return fileread(f, p, n);
}

uint64
sys_write(void)
{
  struct file *f;
  int n;
  uint64 p;

  argaddr(1, &p);
  argint(2, &n);
  if(argfd(0, 0, &f) < 0)
    return -1;

  return filewrite(f, p, n);
}

uint64
sys_close(void)
{
  int fd;
  struct file *f;

  if(argfd(0, &fd, &f) < 0)
    return -1;
  myproc()->ofile[fd] = 0;
  fileclose(f);
  return 0;
}

uint64
sys_fstat(void)
{
  struct file *f;
  uint64 st; // user pointer to struct stat

  argaddr(1, &st);
  if(argfd(0, 0, &f) < 0)
    return -1;
  return filestat(f, st);
}

// Is the directory dp empty except for "." and ".." ?
static int
isdirempty(struct inode *dp)
{
  int off;
  struct dirent de;

  for(off=2*sizeof(de); off<dp->size; off+=sizeof(de)){
    if(readi(dp, 0, (uint64)&de, off, sizeof(de)) != sizeof(de))
      panic("isdirempty: readi");
    if(de.inum != 0)
      return 0;
  }
  return 1;
}

uint64
sys_unlink(void)
{
  struct inode *ip;
  struct inode *dp;
  struct dirent de;
  char name[DIRSIZ];
  char path[MAXPATH];
  uint off;

  if(argstr(0, path, MAXPATH) < 0)
    return -1;

  if((dp = nameiparent(path, name)) == 0)
    return -1;

  ilock(dp);

  // Cannot unlink "." or "..".
  if(namecmp(name, ".") == 0 || namecmp(name, "..") == 0 || (ip = dirlookup(dp, name, &off)) == 0){
    iput(dp);
    return -1;
  }

  ilock(ip);

  if(ip->nlink < 1)
    panic("unlink: nlink < 1");
  if(ip->type == T_DIR && !isdirempty(ip)){
    iput(ip);   // a directory must be empty before it can go
    iput(dp);
    return -1;
  }

  memset(&de, 0, sizeof(de));
  if(writei(dp, 0, (uint64)&de, off, sizeof(de)) != sizeof(de))
    panic("unlink: writei");
  if(ip->type == T_DIR){
    dp->nlink--;
    iupdate(dp);
  }
  iput(dp);

  ip->nlink--;
  iupdate(ip);
  iput(ip);   // frees the file if nothing has it open

  return 0;
}

// Undo a half-made create(): the new inode gets no link, so iput() frees it.
static struct inode*
create_fail(struct inode *ip, struct inode *dp)
{
  ip->nlink = 0;
  iupdate(ip);
  iput(ip);
  iput(dp);
  return 0;
}

// Make a new file or directory called path, of the given type.
// Returns its inode, read in and referenced, or 0.
// (xv6's create also takes a device's major and minor numbers.)
struct inode*
create(char *path, short type)
{
  struct inode *ip;
  struct inode *dp;
  char name[DIRSIZ];

  if((dp = nameiparent(path, name)) == 0)
    return 0;

  ilock(dp);

  if((ip = dirlookup(dp, name, 0)) != 0){
    iput(dp);
    ilock(ip);
    if(type == T_FILE && ip->type == T_FILE)
      return ip;
    iput(ip);
    return 0;
  }

  if((ip = ialloc(type)) == 0){
    iput(dp);
    return 0;
  }

  ilock(ip);

  // Try this (crash-safe create): every iupdate() and dirlink() below
  // writes a block to the disk, and the power can fail between any two.
  // Type  crashtest . Rule: a directory entry must never name an inode
  // whose link count on the disk is still 0.

  if(dirlink(dp, name, ip->inum) < 0)
    return create_fail(ip, dp);

  ip->nlink = 1;
  iupdate(ip);

  if(type == T_DIR){  // Create . and .. entries.
    // No ip->nlink++ for ".": avoid cyclic ref count.
    if(dirlink(ip, ".", ip->inum) < 0 || dirlink(ip, "..", dp->inum) < 0)
      return create_fail(ip, dp);
    // now that success is guaranteed:
    dp->nlink++;  // for ".."
    iupdate(dp);
  }

  iput(dp);
  return ip;
}

// Open path for process p, and return the new file descriptor, or -1.
// (In xv6 this is the body of sys_open, for myproc(). It takes p here so
// that the shell, which is part of the machine, can open the files for
// > and < in the programs it starts. xv6's sh.c does that itself, in the
// child after fork: close(1), then open(file).)
int
kopen(struct proc *p, char *path, int omode)
{
  int fd;
  struct file *f;
  struct inode *ip;

  if(omode & O_CREATE){
    ip = create(path, T_FILE);
    if(ip == 0)
      return -1;
  } else {
    if((ip = namei(path)) == 0)
      return -1;
    ilock(ip);
    if(ip->type == T_DIR && omode != O_RDONLY){
      iput(ip);
      return -1;
    }
  }

  if((f = filealloc()) == 0 || (fd = fdalloc(p, f)) < 0){
    if(f)
      fileclose(f);
    iput(ip);
    return -1;
  }

  f->type = FD_INODE;
  f->off = 0;
  f->ip = ip;
  f->readable = !(omode & O_WRONLY);
  f->writable = (omode & O_WRONLY) || (omode & O_RDWR);

  if((omode & O_TRUNC) && ip->type == T_FILE){
    itrunc(ip);
  }

  return fd;
}

uint64
sys_open(void)
{
  char path[MAXPATH];
  int omode;

  argint(1, &omode);
  if(argstr(0, path, MAXPATH) < 0)
    return -1;
  return kopen(myproc(), path, omode);
}

uint64
sys_mkdir(void)
{
  char path[MAXPATH];
  struct inode *ip;

  if(argstr(0, path, MAXPATH) < 0 || (ip = create(path, T_DIR)) == 0)
    return -1;
  iput(ip);
  return 0;
}
`,

  // ------------------------------------------------------------------ user programs that use files (xv6's user/)
  'user/ls.c': `#include "kernel/types.h"
#include "kernel/stat.h"
#include "kernel/fs.h"
#include "kernel/fcntl.h"
#include "user/user.h"

// ls: list a directory, or describe a file. For each name it prints
// the type (1 directory, 2 file), the inode number and the size in cells.

char buf[64];
char padded[DIRSIZ+1];
struct dirent de;
struct stat st;

// (xv6 has stat() in user/ulib.c.)
int
stat(char *n, struct stat *s)
{
  int fd;
  int r;

  fd = open(n, O_RDONLY);
  if(fd < 0)
    return -1;
  r = fstat(fd, s);
  close(fd);
  return r;
}

char*
fmtname(char *path)
{
  char *p;

  // Find first character after last slash.
  for(p = path + strlen(path); p >= path && *p != '/'; p--)
    ;
  p++;

  // Return blank-padded name.
  if(strlen(p) >= DIRSIZ)
    return p;
  memmove(padded, p, strlen(p));
  memset(padded + strlen(p), ' ', DIRSIZ - strlen(p));
  padded[DIRSIZ] = 0;
  return padded;
}

void
ls(char *path)
{
  char *p;
  int fd;

  if((fd = open(path, O_RDONLY)) < 0){
    fprintf(2, "ls: cannot open %s\\n", path);
    return;
  }

  if(fstat(fd, &st) < 0){
    fprintf(2, "ls: cannot stat %s\\n", path);
    close(fd);
    return;
  }

  if(st.type == T_FILE){
    printf("%s %d %d %d\\n", fmtname(path), st.type, st.ino, st.size);
  } else if(strlen(path) + 1 + DIRSIZ + 1 > sizeof(buf)){
    printf("ls: path too long\\n");
  } else {
    strcpy(buf, path);
    p = buf + strlen(buf);
    *p++ = '/';
    while(read(fd, &de, sizeof(de)) == sizeof(de)){
      if(de.inum == 0)
        continue;
      memmove(p, de.name, DIRSIZ);
      p[DIRSIZ] = 0;
      if(stat(buf, &st) < 0){
        printf("ls: cannot stat %s\\n", buf);
        continue;
      }
      printf("%s %d %d %d\\n", fmtname(buf), st.type, st.ino, st.size);
    }
  }
  close(fd);
}

int
main(int argc, char *argv[])
{
  int i;

  if(argc < 2){
    ls("/");   // xv6: ls(".")
    exit(0);
  }
  for(i = 1; i < argc; i++)
    ls(argv[i]);
  exit(0);
}
`,
  'user/cat.c': `#include "kernel/types.h"
#include "kernel/fcntl.h"
#include "user/user.h"

char buf[128];

void
cat(int fd)
{
  int n;

  while((n = read(fd, buf, sizeof(buf))) > 0) {
    if (write(1, buf, n) != n) {
      fprintf(2, "cat: write error\\n");
      exit(1);
    }
  }
  if(n < 0){
    fprintf(2, "cat: read error\\n");
    exit(1);
  }
}

int
main(int argc, char *argv[])
{
  int fd, i;

  if(argc <= 1){
    cat(0);
    exit(0);
  }

  for(i = 1; i < argc; i++){
    if((fd = open(argv[i], O_RDONLY)) < 0){
      fprintf(2, "cat: cannot open %s\\n", argv[i]);
      exit(1);
    }
    cat(fd);
    close(fd);
  }
  exit(0);
}
`,
  'user/echo.c': `#include "kernel/types.h"
#include "user/user.h"

int
main(int argc, char *argv[])
{
  int i;

  for(i = 1; i < argc; i++){
    write(1, argv[i], strlen(argv[i]));
    if(i + 1 < argc){
      write(1, " ", 1);
    } else {
      write(1, "\\n", 1);
    }
  }
  exit(0);
}
`,
  'user/rm.c': `#include "kernel/types.h"
#include "user/user.h"

int
main(int argc, char *argv[])
{
  int i;

  if(argc < 2){
    fprintf(2, "Usage: rm files...\\n");
    exit(1);
  }

  for(i = 1; i < argc; i++){
    if(unlink(argv[i]) < 0){
      fprintf(2, "rm: %s failed to delete\\n", argv[i]);
      break;
    }
  }

  exit(0);
}
`,
  'user/mkdir.c': `#include "kernel/types.h"
#include "user/user.h"

int
main(int argc, char *argv[])
{
  int i;

  if(argc < 2){
    fprintf(2, "Usage: mkdir files...\\n");
    exit(1);
  }

  for(i = 1; i < argc; i++){
    if(mkdir(argv[i]) < 0){
      fprintf(2, "mkdir: %s failed to create\\n", argv[i]);
      break;
    }
  }

  exit(0);
}
`,
  'user/wc.c': `#include "kernel/types.h"
#include "kernel/fcntl.h"
#include "user/user.h"

// wc: count lines, words and cells (characters).

char buf[128];

void
wc(int fd, char *name)
{
  int i, n;
  int l = 0, w = 0, c = 0;
  int inword = 0;

  while((n = read(fd, buf, sizeof(buf))) > 0){
    for(i = 0; i < n; i++){
      c++;
      if(buf[i] == '\\n')
        l++;
      if(buf[i] == ' ' || buf[i] == '\\n' || buf[i] == '\\t' || buf[i] == '\\r')
        inword = 0;
      else if(!inword){
        w++;
        inword = 1;
      }
    }
  }
  if(n < 0){
    printf("wc: read error\\n");
    exit(1);
  }
  printf("%d %d %d %s\\n", l, w, c, name);
}

int
main(int argc, char *argv[])
{
  int fd, i;

  if(argc <= 1){
    wc(0, "");
    exit(0);
  }

  for(i = 1; i < argc; i++){
    if((fd = open(argv[i], O_RDONLY)) < 0){
      printf("wc: cannot open %s\\n", argv[i]);
      exit(1);
    }
    wc(fd, argv[i]);
    close(fd);
  }
  exit(0);
}
`,
  'savefile.c': `#include "kernel/types.h"
#include "kernel/fcntl.h"
#include "user/user.h"

// Try this: make this program create the file hello.txt on the disk,
// holding the line in text. Then type  savefile , then  ls  and
// cat hello.txt . The file is still there after a reboot.

int
main(void)
{
  char *text = "Hi from my program\\n";

  exit(0);
}
`,
});
export const TK_READONLY = new Set(['readme.txt']);
