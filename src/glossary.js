// Glossary for the Learn tab: hover, focus or tap a term in a scene to see its definition.
// Pure data and matching, no DOM. Tested in test/glossary.test.js.
//
// Each entry: key, term (shown as the tooltip title), def (one or two plain sentences), aliases (diagram labels
// that mean this term, already normalized: lower case, no arrows, no trailing "(…)"), patterns (regexes for
// labels like "page 3"), prose (true if the term is safe to mark inside caption sentences: unambiguous words only).

export const GLOSSARY = [
  // ---- processes
  { key: 'process', term: 'Process', prose: false, aliases: ['process'], def: 'A program in execution: its code plus everything that changes as it runs (registers, memory, open files). Running the same program twice gives two processes.' },
  { key: 'program', term: 'Program', aliases: ['program'], def: 'A file of instructions on disk. It does nothing until the OS loads it into memory and runs it as a process.' },
  { key: 'code', term: 'Code (text segment)', aliases: ['code'], def: 'The program\'s machine instructions, copied from the executable file. Usually marked read-only so a bug cannot overwrite it.' },
  { key: 'data', term: 'Data segment', aliases: ['data'], def: 'Global and static variables. They exist for the whole run of the program, so their size is fixed when it starts.' },
  { key: 'heap', term: 'Heap', prose: true, aliases: ['heap'], def: 'Memory the program asks for while it runs (malloc in C, new in Java or C++). It grows toward the stack as the program allocates more, and the program (or a garbage collector) must give it back.' },
  { key: 'stack', term: 'Stack', prose: true, aliases: ['stack'], def: 'Holds one frame per active function call: its local variables, arguments and the return address. A call pushes a frame and a return pops it. It grows toward the heap.' },
  { key: 'pcb', term: 'Process Control Block (PCB)', prose: true, aliases: ['pcb', 'browser pcb', 'music pcb'], patterns: [/\bpcb\b/], def: 'The kernel\'s record for one process: its ID, state, saved program counter and registers, memory information, open files and scheduling details. It lives in kernel memory, out of the process\'s reach.' },
  { key: 'pid', term: 'PID (process ID)', aliases: ['pid'], def: 'The number the OS uses to name a process, for example in kill 412 or in Task Manager.' },
  { key: 'state', term: 'Process state', aliases: ['state'], def: 'Where a process is in its life: new, ready (waiting for a CPU), running, waiting (blocked, usually on I/O) or terminated.' },
  { key: 'new', term: 'New', aliases: ['new'], def: 'The process is being created: the OS is setting up its PCB and memory.' },
  { key: 'ready', term: 'Ready', aliases: ['ready'], def: 'The process could run right now and is waiting in the ready queue for a CPU.' },
  { key: 'running', term: 'Running', aliases: ['running'], patterns: [/^running: /], def: 'The process\'s instructions are executing on a CPU core right now. One core runs one process at a time.' },
  { key: 'waiting', term: 'Waiting (blocked)', aliases: ['waiting'], def: 'The process cannot continue until something happens, usually an I/O operation finishing. It does not use the CPU while it waits.' },
  { key: 'terminated', term: 'Terminated', aliases: ['terminated'], def: 'The process has finished. The OS frees its memory and keeps the PCB only until the parent collects its exit status.' },
  { key: 'admitted', term: 'Admitted', aliases: ['admitted'], def: 'The OS finishes creating the process and puts it in the ready queue.' },
  { key: 'dispatch', term: 'Dispatch', aliases: ['dispatch'], def: 'The scheduler picks a ready process and gives it the CPU, restoring its saved registers.' },
  { key: 'exit', term: 'Exit', aliases: ['exit'], def: 'The process ends, by finishing normally or being killed, and becomes terminated.' },
  { key: 'waits-io', term: 'Waits for I/O', aliases: ['waits for i/o'], def: 'The process asks for a slow operation (disk, network, keyboard) and gives up the CPU until it completes.' },
  { key: 'io-done', term: 'I/O done', aliases: ['i/o done'], def: 'The device finished the operation and sent an interrupt; the waiting process becomes ready again.' },
  { key: 'time-slice', term: 'Time slice (quantum)', prose: true, aliases: ['time slice over', 'time slice', 'quantum'], def: 'The longest a process may run before the timer interrupt lets the scheduler switch to someone else. Real systems use a few milliseconds.' },
  { key: 'pc', term: 'Program counter (PC)', prose: true, aliases: ['pc', 'program counter'], def: 'A CPU register holding the address of the next instruction to run. Saving it is how a process can pause and later continue exactly where it was.' },
  { key: 'sp', term: 'Stack pointer (SP)', aliases: ['sp'], def: 'A CPU register holding the address of the top of the current stack.' },
  { key: 'registers', term: 'Registers', prose: true, aliases: ['registers', 'cpu registers', 'r1'], def: 'A handful of tiny, very fast storage slots inside the CPU that instructions work on directly. On a context switch the kernel saves them into the PCB.' },
  { key: 'open-files', term: 'Open files', aliases: ['open files'], def: 'The files the process currently has open. The PCB keeps a table of them, which is why a program refers to an open file by a small number (a file descriptor).' },
  { key: 'priority', term: 'Priority', aliases: ['priority'], def: 'How important a process is to the scheduler. On Unix you can lower your own process\'s priority with nice.' },
  { key: 'scheduler', term: 'Scheduler', prose: true, aliases: ['scheduler', 'kernel: scheduler', 'picks who runs next'], def: 'The part of the kernel that decides which ready process runs next on each CPU core.' },
  { key: 'ready-queue', term: 'Ready queue', prose: true, aliases: ['ready queue'], def: 'The list of processes that are ready to run and waiting for a CPU core.' },
  { key: 'context-switch', term: 'Context switch', prose: true, aliases: ['context switch', 'kernel: saving', 'kernel: loading', 'saved here'], def: 'Switching a CPU from one process to another: the kernel saves the running process\'s registers in its PCB and loads the next process\'s. It takes time but does no useful work.' },
  { key: 'timer-interrupt', term: 'Timer interrupt', prose: true, aliases: ['timer interrupt', 'timer → handler'], def: 'A hardware timer interrupts the CPU at regular intervals, which hands control back to the kernel even if a program never gives it up. This is what makes preemption possible.' },
  { key: 'cpu', term: 'CPU', aliases: ['cpu', 'cpu core', 'real cpu'], def: 'The processor. Each core fetches and executes one stream of instructions at a time.' },
  { key: 'throughput', term: 'Throughput', prose: true, aliases: ['throughput'], def: 'How much work gets finished per unit of time, for example jobs per minute.' },
  { key: 'responsive', term: 'Responsiveness', aliases: ['responsive'], def: 'How quickly a program reacts when you use it. Schedulers measure it as response time: the wait before a process first gets the CPU.' },
  { key: 'fair', term: 'Fairness', aliases: ['fair'], def: 'Every process gets a reasonable share of the CPU and none waits forever (no starvation).' },

  // ---- memory
  { key: 'ram', term: 'RAM (physical memory)', aliases: ['ram', 'physical ram', 'memory'], def: 'The computer\'s main memory. Fast but limited and lost when the power goes off. The OS divides it into frames and shares it among processes.' },
  { key: 'virtual-memory', term: 'Virtual memory', prose: true, aliases: ['virtual memory'], patterns: [/virtual memory$/], def: 'Each process gets its own private range of addresses that look like a whole memory. The hardware and OS map them onto real RAM (or disk) behind the scenes.' },
  { key: 'virtual-address', term: 'Virtual address', prose: true, aliases: ['virtual address', 'uses address 0x1000'], def: 'An address as a program sees it. The MMU translates it to a physical address on every memory access.' },
  { key: 'physical-address', term: 'Physical address', prose: true, aliases: ['physical address'], def: 'An actual location in RAM, after translation.' },
  { key: 'page', term: 'Page', aliases: ['page'], patterns: [/^← ?page \d+$/, /^page \d+$/], def: 'A fixed-size piece of virtual memory, commonly 4 KB. Virtual memory is managed one page at a time.' },
  { key: 'frame', term: 'Frame', aliases: ['frame'], patterns: [/^frame \d+$/, /^frame \d+ ← page \d+$/], def: 'A page-sized slot of physical RAM. The page table records which frame holds each page.' },
  { key: 'offset', term: 'Offset', prose: true, aliases: ['offset', 'same offset'], patterns: [/^offset 0x/], def: 'The position of a byte inside its page. Translation replaces the page number with a frame number and keeps the offset unchanged.' },
  { key: 'guest-page-table', term: 'Guest page table', aliases: ['guest page table'], def: 'The page table the guest OS inside a virtual machine maintains. It maps guest virtual addresses to what the guest believes are physical addresses.' },
  { key: 'hypervisor-table', term: 'Hypervisor\'s page table', aliases: ['hypervisor\'s table', 'real page table for vm 1'], def: 'The table the hypervisor keeps for each VM, mapping the guest\'s "physical" addresses to real RAM. Intel calls the hardware version EPT, AMD calls it NPT.' },
  { key: 'page-table', term: 'Page table', prose: true, aliases: ['page table'], patterns: [/page table/], def: 'A per-process table, kept by the OS and read by the MMU, mapping each virtual page to the physical frame that holds it, plus bits for valid, writable and so on.' },
  { key: 'tlb', term: 'TLB (translation lookaside buffer)', prose: true, aliases: ['tlb'], def: 'A small cache inside the CPU of recent page-table lookups. A hit avoids reading the page table from memory, which makes translation nearly free.' },
  { key: 'mmu', term: 'MMU (memory management unit)', prose: true, aliases: ['mmu', 'translates'], def: 'Hardware in the CPU that translates every virtual address to a physical one using the page table, and raises a fault if the access is not allowed.' },
  { key: 'invalid', term: 'Invalid entry', aliases: ['invalid', 'no mapping'], patterns: [/→ invalid$/], def: 'The page is not mapped to RAM right now. Touching it causes a page fault, and the OS decides what to do.' },
  { key: 'page-fault', term: 'Page fault', prose: true, aliases: ['page fault', 'page fault handler', 'page fault → handler'], def: 'The program touched a page that is not in RAM (or not allowed). The CPU traps to the kernel, which loads the page from disk or stops the program.' },
  { key: 'free-frame', term: 'Free frame', aliases: ['free'], def: 'A frame of RAM not holding any page yet, available to load one into.' },

  // ---- storage
  { key: 'inode', term: 'Inode', prose: true, aliases: ['inode', 'inode table'], patterns: [/^inode \d+$/, /^read inode of$/], def: 'A file\'s record on a Unix-style file system: owner, permissions, size, times and where its data blocks are. The file name is not in the inode; it lives in a directory.' },
  { key: 'superblock', term: 'Superblock', prose: true, aliases: ['superblock'], def: 'The block that describes the whole file system: its size, block size, and where the inode table and free-space maps are.' },
  { key: 'bitmap', term: 'Free-space bitmap', aliases: ['bitmap', 'free-space bitmaps'], def: 'One bit per block (or inode) saying whether it is in use, so the file system can find free space quickly.' },
  { key: 'data-blocks', term: 'Data blocks', aliases: ['data blocks', 'block 7'], patterns: [/^block \d+$/], def: 'Fixed-size pieces of the disk (often 4 KB) that hold file contents and directory entries.' },
  { key: 'direct', term: 'Direct pointers', aliases: ['direct ×12', 'direct'], def: 'Block addresses stored right in the inode. Twelve of them cover a small file with no extra lookups.' },
  { key: 'indirect', term: 'Indirect block', aliases: ['indirect', 'indirect block', '1024 pointers'], def: 'A block that holds nothing but pointers to data blocks, so the inode can reach much bigger files.' },
  { key: 'double-indirect', term: 'Double indirect', aliases: ['double indirect'], def: 'A pointer to a block of pointers to blocks of pointers: two levels, for very large files.' },
  { key: 'triple-indirect', term: 'Triple indirect', aliases: ['triple indirect'], def: 'Three levels of pointer blocks, for the largest files.' },
  { key: 'directory', term: 'Directory', prose: true, aliases: ['read entries of'], patterns: [/^[a-z]+\/$/, /^\/home/], def: 'A special file that lists names and the inode number each name refers to. Opening /home/sam/notes.txt means reading one directory after another.' },
  { key: 'hdd', term: 'Hard drive (HDD)', aliases: ['hard drive'], def: 'Spinning magnetic platters with a moving arm. Reading a random spot means waiting for the arm and the spin, several milliseconds.' },
  { key: 'ssd', term: 'SSD', aliases: ['ssd'], def: 'Flash memory with no moving parts: much faster random reads, but data is written in pages and erased in larger blocks, which its controller (the FTL) manages.' },
  { key: 'mode-bits', term: 'Permission bits', aliases: ['mode', 'rw-r--r--', 'r--', 'read, write'], patterns: [/^-?[r-][w-][x-][r-][w-][x-][r-][w-][x-]/], def: 'Who may read (r), write (w) or execute (x) a file, given for the owner, the group and everyone else.' },
  { key: 'owner', term: 'Owner', aliases: ['owner'], def: 'The user a file belongs to. The owner\'s permission bits apply to them, and they can change the file\'s permissions.' },
  { key: 'journal', term: 'Journaling', prose: true, aliases: ['journal', 'journaling'], def: 'The file system first writes what it is about to change to a log (the journal). After a crash it replays or discards the log instead of checking the whole disk.' },

  // ---- hardware
  { key: 'kernel', term: 'Kernel', prose: true, aliases: ['kernel'], def: 'The core of the operating system. It runs in kernel mode with full control of the hardware and provides services to programs through system calls.' },
  { key: 'user-mode', term: 'User mode', prose: true, aliases: ['user mode', 'mode: user'], def: 'The CPU mode ordinary programs run in. Privileged instructions (talking to devices, changing page tables, turning off interrupts) are refused.' },
  { key: 'kernel-mode', term: 'Kernel mode', prose: true, aliases: ['kernel mode', 'mode: kernel'], def: 'The CPU mode the kernel runs in, where every instruction is allowed. The CPU switches into it only through a system call, interrupt or exception.' },
  { key: 'syscall', term: 'System call', prose: true, aliases: ['system call', 'syscall instruction', 'syscall handler', 'calls read'], def: 'A program\'s request for a kernel service, such as read() or open(). A special instruction switches to kernel mode and jumps to the kernel\'s handler.' },
  { key: 'interrupt', term: 'Interrupt', prose: true, aliases: ['interrupt', 'interrupts', 'keyboard → handler', 'disk → handler', 'one interrupt at the end', 'interrupt per block'], def: 'A signal from a device (a key press, a finished disk read, the timer) that makes the CPU pause what it is doing and run the kernel\'s handler for it.' },
  { key: 'exception', term: 'Exception (trap)', prose: false, aliases: ['exception'], def: 'The CPU itself stops a program because of what it just did: dividing by zero, touching a page that is not mapped, or a privileged instruction in user mode. The kernel handles it.' },
  { key: 'interrupt-table', term: 'Interrupt table', aliases: ['interrupt table'], def: 'A table, set up by the kernel at boot, of which handler to run for each kind of interrupt, exception and system call. Programs cannot change it.' },
  { key: 'dma', term: 'DMA (direct memory access)', prose: true, aliases: ['dma'], def: 'A device copies data straight into RAM without the CPU moving each byte, then sends one interrupt when the whole transfer is done.' },
  { key: 'controller', term: 'Device controller', aliases: ['controller'], def: 'The hardware on a device that runs it and talks to the CPU through registers, interrupts and DMA.' },
  { key: 'driver', term: 'Device driver', prose: true, aliases: ['disk driver', 'driver'], def: 'Kernel code that knows how to operate one kind of device, so the rest of the OS can use a common interface.' },
  { key: 'firmware', term: 'Firmware (UEFI/BIOS)', aliases: ['firmware', 'uefi'], def: 'Software stored on the motherboard that runs first at power-on: it checks the hardware and starts the bootloader.' },
  { key: 'bootloader', term: 'Bootloader', prose: true, aliases: ['bootloader', 'grub / windows boot mgr'], def: 'A small program the firmware starts. It loads the kernel into memory and jumps to it. GRUB and Windows Boot Manager are examples.' },
  { key: 'init', term: 'First process (init / systemd)', aliases: ['first process', 'init / systemd → login'], def: 'The first user-space process the kernel starts. It starts every other service and the login screen.' },
  { key: 'libc', term: 'C library', aliases: ['c library'], def: 'Ordinary functions like read() and printf() that programs call. They set up the arguments and execute the actual system call instruction.' },

  // ---- security
  { key: 'canary', term: 'Stack canary', prose: true, aliases: ['canary'], def: 'A random value placed before the return address. If an overflow changes it, the program is stopped before it can return to an attacker\'s address.' },
  { key: 'return-address', term: 'Return address', prose: true, aliases: ['return address'], def: 'Where the CPU continues when the current function returns. Overwriting it is the classic way a buffer overflow takes control.' },
  { key: 'stack-frame', term: 'Stack frame', prose: true, aliases: ['stack frame'], def: 'The part of the stack that belongs to one function call: its locals, saved registers and return address.' },
  { key: 'buffer', term: 'Buffer', aliases: ['buffer'], def: 'A fixed-size area of memory for data. Copying in more than fits (an overflow) spills into whatever is next to it.' },
  { key: 'nx', term: 'Non-executable stack (NX)', aliases: ['stack: not executable'], def: 'The page table marks stack pages "no execute", so code an attacker writes there cannot run.' },
  { key: 'aslr', term: 'ASLR', prose: true, aliases: ['addresses randomized'], def: 'Address space layout randomization: the stack, heap and libraries load at different addresses each run, so an attacker cannot guess where things are.' },
  { key: 'acl', term: 'Access control list (ACL)', prose: true, aliases: ['acl'], patterns: [/^acl:/], def: 'A list attached to each object saying which users may do what with it.' },
  { key: 'capability', term: 'Capability', prose: true, aliases: ['capability'], def: 'An unforgeable token held by a user or process that grants specific rights to an object. Whoever holds it may use it.' },
  { key: 'access-matrix', term: 'Access matrix', prose: true, aliases: ['the full access matrix'], def: 'A table of every user against every object, with the allowed operations in each cell. ACLs store it by column; capabilities store it by row.' },
  { key: 'least-privilege', term: 'Least privilege', prose: true, aliases: ['only what its features need', 'all permissions'], def: 'Give each program only the permissions it needs, so a bug or an attacker inside it can do less damage.' },

  // ---- virtualization
  { key: 'hypervisor', term: 'Hypervisor (virtual machine monitor)', prose: true, aliases: ['hypervisor', 'handles the trap'], def: 'Software that runs virtual machines and shares the real hardware between them. Type 1 runs directly on the hardware; type 2 runs as an app on a normal OS.' },
  { key: 'vm', term: 'Virtual machine', prose: true, aliases: ['virtual machines', 'virtual machine'], def: 'A complete simulated computer that runs its own operating system, provided by a hypervisor.' },
  { key: 'guest-kernel', term: 'Guest kernel', aliases: ['guest kernel', 'thinks it is in charge'], def: 'The kernel of the operating system running inside a virtual machine. It believes it controls the hardware, but the hypervisor does.' },
  { key: 'guest-virtual', term: 'Guest virtual address', aliases: ['guest virtual'], def: 'An address as a program inside a VM sees it. The guest\'s page table translates it first.' },
  { key: 'guest-physical', term: 'Guest physical address', aliases: ['guest physical'], def: 'What the guest OS thinks is a RAM address. The hypervisor translates it again to a real one.' },
  { key: 'host-physical', term: 'Host physical address', aliases: ['host physical'], def: 'The actual RAM address, after both translations.' },
  { key: 'trap-emulate', term: 'Trap and emulate', prose: true, aliases: ['trap and emulate'], def: 'The guest kernel runs in user mode; each privileged instruction traps to the hypervisor, which does the equivalent work for that VM and returns.' },
  { key: 'popf', term: 'POPF', aliases: ['popf does not trap', 'the problem'], def: 'An x86 instruction that, in user mode, silently ignores a change to the interrupt flag instead of trapping. Instructions like it made classic x86 hard to virtualize.' },
  { key: 'binary-translation', term: 'Binary translation', prose: true, aliases: ['binary translation', '1999 · vmware'], def: 'The hypervisor rewrites the guest kernel\'s problem instructions on the fly into safe code. VMware used it from 1999.' },
  { key: 'paravirtualization', term: 'Paravirtualization', prose: true, aliases: ['paravirtualization', '2003 · xen'], def: 'The guest OS is modified to call the hypervisor directly (hypercalls) instead of using instructions that would not trap. Xen made it popular in 2003.' },
  { key: 'vtx', term: 'Hardware virtualization (VT-x, AMD-V)', aliases: ['hardware support', '2005–06 · vt-x, amd-v'], def: 'CPU features from 2005 and 2006 that add a separate mode for guests, in which sensitive instructions reliably exit to the hypervisor.' },
  { key: 'container', term: 'Container', prose: true, aliases: ['containers'], def: 'A group of ordinary processes on a shared host kernel, isolated from others with namespaces and limited with cgroups. Lighter than a VM, but it cannot run a different kernel.' },
  { key: 'host-kernel', term: 'Host kernel', aliases: ['host kernel'], def: 'The one real kernel that every container on the machine shares.' },
  { key: 'namespaces', term: 'Namespaces and cgroups', prose: true, aliases: ['namespaces · cgroups', 'namespaces', 'cgroups'], def: 'Linux features behind containers. Namespaces give a group of processes its own view of process IDs, files and network; cgroups limit how much CPU and memory it can use.' },
  // ---- algorithms and recurring ideas (mostly seen in the Try it activities)
  { key: 'preemption', term: 'Preemption', prose: true, aliases: ['preemption', 'preempt', 'preemptive'], def: 'Taking the CPU away from a running process before it finishes or blocks, usually because the timer fired or something more urgent arrived.' },
  { key: 'starvation', term: 'Starvation', prose: true, aliases: ['starvation'], def: 'A process waits indefinitely because others keep being chosen ahead of it.' },
  { key: 'aging', term: 'Aging', prose: true, aliases: ['aging'], def: 'Raising a waiting process\'s priority the longer it waits, so it cannot starve.' },
  { key: 'convoy', term: 'Convoy effect', prose: true, aliases: ['convoy effect'], def: 'Many short processes stuck waiting behind one long one, which is what First-Come, First-Served does when a long job arrives first.' },
  { key: 'fcfs', term: 'FCFS (First-Come, First-Served)', prose: true, aliases: ['fcfs', 'first-come, first-served'], def: 'Run processes in the order they arrive, each until it finishes or blocks. Simple and fair in order, but short jobs can wait behind long ones.' },
  { key: 'sjf', term: 'SJF (Shortest Job First)', prose: true, aliases: ['sjf', 'shortest job first'], def: 'When the CPU is free, run the process with the shortest next CPU burst. It gives the lowest average waiting time when all jobs are available at once, but long jobs can starve.' },
  { key: 'srtf', term: 'SRTF (Shortest Remaining Time First)', prose: true, aliases: ['srtf', 'shortest remaining time first'], def: 'Preemptive SJF: if a job arrives with less time left than the running one, it takes the CPU.' },
  { key: 'rr', term: 'Round Robin', prose: true, aliases: ['round robin'], def: 'Each ready process runs for at most one time slice, then goes to the back of the queue. Good response time; more context switches.' },
  { key: 'mlfq', term: 'MLFQ (multilevel feedback queue)', prose: true, aliases: ['mlfq', 'multilevel feedback queue'], def: 'Several queues from high to low priority. A process that uses its whole time slice moves down, so short interactive jobs stay near the top without the scheduler knowing job lengths.' },
  { key: 'fifo', term: 'FIFO (first in, first out)', prose: true, aliases: ['fifo'], def: 'Handle things in arrival order. As a page-replacement policy it evicts the page that has been in memory longest, even if it is in constant use.' },
  { key: 'lru', term: 'LRU (least recently used)', prose: true, aliases: ['lru', 'least recently used'], def: 'Evict the page that has gone unused the longest, betting that the recent past predicts the near future.' },
  { key: 'opt', term: 'OPT (optimal replacement)', prose: true, aliases: ['opt'], def: 'Evict the page that will not be needed for the longest time. It gives the fewest faults possible but needs to know the future, so it is a yardstick rather than something an OS can run.' },
  { key: 'clock', term: 'Clock (second chance)', prose: false, aliases: ['clock', 'second chance'], def: 'A cheap approximation of LRU. A hand sweeps over the frames; a page whose reference bit is set gets a second chance (the bit is cleared) and the hand moves on.' },
  { key: 'belady', term: 'Bélády\'s anomaly', prose: true, aliases: ['bélády\'s anomaly', 'belady\'s anomaly', 'bélády'], def: 'With FIFO replacement, giving a process more frames can cause more page faults. LRU and OPT never behave this way.' },
  { key: 'locality', term: 'Locality of reference', prose: true, aliases: ['locality'], def: 'Programs tend to reuse the same memory soon (temporal locality) and to use memory near what they just used (spatial locality). Caches, TLBs and paging all rely on it.' },
  { key: 'working-set', term: 'Working set', prose: true, aliases: ['working set'], def: 'The pages a process has used recently: roughly what it needs in RAM to run without constant page faults.' },
  { key: 'thrashing', term: 'Thrashing', prose: true, aliases: ['thrashing'], def: 'The working sets of the running processes do not fit in RAM, so the system spends most of its time paging instead of doing useful work.' },
  { key: 'polling', term: 'Polling', prose: true, aliases: ['polling'], def: 'The CPU repeatedly checks a device\'s status register to see whether it is done, instead of waiting for an interrupt. Fine for very fast devices, wasteful for slow ones.' },
  { key: 'disk-arm', term: 'Disk arm and seek', prose: true, aliases: ['disk arm', 'seek', 'seek time'], def: 'A hard disk reads with heads on a moving arm. Moving the arm to the right track (a seek) takes milliseconds, which is why disk schedulers try to keep arm movement short.' },
  { key: 'sstf', term: 'SSTF (Shortest Seek Time First)', prose: true, aliases: ['sstf'], def: 'Serve the request closest to the disk arm next. Short seeks on average, but requests far away can starve.' },
  { key: 'scan', term: 'SCAN (elevator)', prose: false, aliases: ['scan'], def: 'The disk arm sweeps toward one end serving every request on the way, then reverses, like an elevator. No request waits forever.' },
  { key: 'look', term: 'LOOK', prose: false, aliases: ['look'], def: 'Like SCAN, but the arm turns around at the last request in its direction instead of travelling to the edge of the disk.' },
  { key: 'crash-consistency', term: 'Crash consistency', prose: false, aliases: ['crash consistency'], def: 'Keeping the file system\'s structures in agreement even if power fails between two related writes. Write ordering, journaling and fsck are the classic tools.' },
  { key: 'fsck', term: 'fsck', prose: true, aliases: ['fsck'], def: 'The file system check: after a crash it scans the whole disk to find and repair structures that disagree. Slow on big disks, which is why journaling replaced it as the normal recovery path.' },
  // ---- concurrency (Chapter 7)
  { key: 'thread', term: 'Thread', aliases: ['thread', 'thread 1', 'thread 2'], def: 'One stream of execution inside a process, with its own program counter, registers and stack. Threads of one process share its code, globals, heap and open files.' },
  { key: 'race-condition', term: 'Race condition', prose: true, aliases: ['race condition'], def: 'A bug where the result depends on the order in which threads happen to run, so some orderings give the wrong answer.' },
  { key: 'critical-section', term: 'Critical section', prose: true, aliases: ['critical section'], def: 'Code that touches shared data and must not run in two threads at the same time.' },
  { key: 'mutex', term: 'Lock (mutex)', prose: false, aliases: ['mutex', 'lock m', 'lock a', 'lock b'], def: 'Gives mutual exclusion: only the thread holding it may continue past lock(); any other thread that calls lock() waits until it is unlocked.' },
  { key: 'mutual-exclusion', term: 'Mutual exclusion', prose: true, aliases: ['mutual exclusion'], def: 'At most one thread is inside a critical section at a time. It is also the first of the four conditions for deadlock.' },
  { key: 'semaphore', term: 'Semaphore', prose: true, aliases: ['semaphore'], def: 'A counter with two operations: wait() takes one, or blocks while it is 0, and signal() gives one back and wakes a waiting thread.' },
  { key: 'deadlock', term: 'Deadlock', prose: true, aliases: ['deadlock'], def: 'A set of threads or processes each waiting for something another one in the set holds, so none of them can ever continue.' },
  { key: 'circular-wait', term: 'Circular wait', prose: true, aliases: ['circular wait'], def: 'A cycle of waiting: A waits for B, B waits for C, and so on back to A. Taking locks in one agreed order makes a cycle impossible.' },
  { key: 'hold-and-wait', term: 'Hold and wait', prose: true, aliases: ['hold and wait'], def: 'A thread keeps the resources it already holds while it waits for another one. One of the four conditions for deadlock.' },];

const BY_KEY = new Map(GLOSSARY.map((g) => [g.key, g]));
const ALIAS = new Map();
for (const g of GLOSSARY) for (const a of g.aliases || []) if (!ALIAS.has(a)) ALIAS.set(a, g.key);

/** Normalize a diagram label: lower case, no arrows, no trailing "(…)", single spaces. */
export function normalizeLabel(s) {
  return String(s).toLowerCase().replace(/[↑↓]/g, '').replace(/\s*\([^)]*\)\s*$/, '').replace(/\s+/g, ' ').trim();
}

/** The glossary entry a diagram label refers to, or null. */
export function findTerm(label) {
  const raw = String(label).toLowerCase().replace(/\s+/g, ' ').trim(), n = normalizeLabel(label);
  if (!n) return null;
  const key = ALIAS.get(raw) || ALIAS.get(n) || (GLOSSARY.find((g) => (g.patterns || []).some((re) => re.test(n) || re.test(raw))) || {}).key;
  return key ? BY_KEY.get(key) : null;
}

export const glossaryEntry = (key) => BY_KEY.get(key) || null;

// terms safe to mark inside sentences, longest first so "page table" wins over "page"
const PROSE = GLOSSARY.filter((g) => g.prose).flatMap((g) => [g.term.replace(/\s*\(.*\)$/, ''), ...(g.aliases || [])]
  .filter((a) => /^[a-zÀ-ſ][a-zÀ-ſ' ,-]+$/i.test(a) && a.length > 2).map((a) => ({ text: a.toLowerCase(), key: g.key })))
  .sort((a, b) => b.text.length - a.text.length);

/**
 * Find glossary terms inside a sentence. Returns non-overlapping [{start, end, key}], marking each term only
 * the first time it appears, as whole words, case-insensitive.
 */
export function proseTerms(text) {
  const low = String(text).toLowerCase(), taken = [], used = new Set();
  for (const { text: t, key } of PROSE) {
    if (used.has(key)) continue;
    const re = new RegExp(`(^|[^a-z])(${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})(s|es)?(?![a-z])`, 'i');
    const m = re.exec(low);
    if (!m) continue;
    const start = m.index + m[1].length, end = start + m[2].length + (m[3] || '').length;
    if (taken.some((x) => start < x.end && end > x.start)) continue;
    taken.push({ start, end, key }); used.add(key);
  }
  return taken.sort((a, b) => a.start - b.start);
}
