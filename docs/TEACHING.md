# Teaching with OSU OS

This is for whoever is running the class. It covers what each part of the site is for, how to hand out the same practice problem to everyone, and what the site doesn't do.

## Getting it to students

Build it (`npm run build`) and share `dist/osu-os.html`. It's a single file with everything inside it, so students can download it and double-click it, or you can host it anywhere that serves a web page. There are no logins.

Progress is saved in the student's browser. If they switch computers, clear their browser data or use a private window, they start over. That's fine for practice, but it means you can't use the site's progress bars to check who did what. If you want proof of work, have students submit answers to a Practice code (below) or a screenshot of a finished activity.

## How a chapter is laid out

Every chapter has the same three pieces.

**Scenes** are short animations you step through with Next and Back. Each step shows one change and explains it underneath. They work well projected in lecture, since you control the pace. Hovering a dotted-underlined word shows its definition.

**Activities** ("Try it") ask students to predict what will happen, run it, and adjust. Most have goals at the top, and a chapter's progress bar fills as activities are finished. They're short enough to do in the last part of a class period.

**Videos** are two to four YouTube links per chapter from channels like CrashCourse, Neso Academy and Core Dumped. They're optional, and useful when a student wants the same idea explained by someone else.

At the bottom of each chapter there's a "handles" list: things the chapter should teach but doesn't yet. You can skip those in class. They're there for students who want to build something.

## What's in each chapter

**1. Processes.** One CPU running many programs, what a process is, process states, context switches and the scheduling problem. Activities walk through FCFS, Round Robin, priorities and MLFQ using a music player, a compiler and similar programs, so students see why each algorithm exists before they see its name.

**2. Memory.** The biggest chapter: logical vs physical addresses, contiguous allocation and fragmentation, pages and frames, address translation, the TLB and page faults. Activities cover placing programs in holes, translating addresses, page replacement by hand and by policy, and Bélády's anomaly.

**3. Storage.** Disks as numbered blocks, inodes, what `open()` actually does, hard drives vs SSDs, and crash consistency. Activities: moving the disk arm, the elevator algorithm, pulling the plug mid-write, and journaling.

**4. Hardware.** User and kernel mode, a system call from start to finish, interrupts, polling vs interrupts vs DMA, and booting. Activities include deciding which operations a user program may do and which trap into the kernel, putting the steps of a system call in order, and ranking how far away different data lives.

**5. Security.** Process isolation, how a permission check works, ACLs vs capabilities, least privilege and defenses against memory bugs. Activities use real `ls -l` output and ask students to read and set Unix permissions.

**6. Virtualization.** What a VM is, trap and emulate, why x86 was hard to virtualize, two-level address translation, and containers vs VMs. The last activity has VMs sharing one core under a deadline.

**7. Concurrency.** Threads, a lost update shown one step at a time, locks, semaphores and deadlock. Activities: tick every value a shared variable can end with, the dining philosophers (the site tries every possible ordering to show whether a rule can deadlock), and spotting deadlocks in resource-allocation graphs.

Chapter 7 sits at the end because it pulls from Chapters 1 and 2, but it only really needs Chapter 1. If your syllabus covers synchronization right after scheduling, as Silberschatz does, you can assign it second.

## Practice problems

Practice is the part most likely to help on exams. Pick a topic and a level and it makes a new problem:

- **Warm-up**: small problems and the basic algorithms.
- **Exam**: typical exam size.
- **Challenge**: harder variants, like scheduling with I/O, two-level page tables, Clock replacement, C-SCAN and C-LOOK, and four resource types in the banker's algorithm.

Students type answers the way they'd write them on paper. The checker accepts fractions, decimals, hex and sequences like `P1 P3 P4 P0 P2`. When a wrong answer matches a common mistake (using SJF where SRTF was asked, giving turnaround time instead of waiting time, forgetting to convert ms to ns), it says so. There's a full worked solution with a picture for every problem.

### Giving everyone the same problem

Each problem shows a code like `sched-e4821`. The first part is the topic, the letter is the level (`w`, `e` or `c`) and the number picks the values. Anyone who types that code into "Have a problem code?" on the Practice page gets exactly the same problem. So you can:

- put a code on a slide and work it together in class,
- assign two or three codes as homework and collect the answers,
- give each student a different code so they can't copy each other.

Hit "Copy code" on any problem to grab its code. If the site is hosted, a link ending in `#practice-sched-e4821` opens the problem directly.

Exam-level codes are kept stable, so a code you use this semester will give the same numbers next semester.

### Topics

| Topic | Code prefix | Goes with |
| --- | --- | --- |
| CPU scheduling | `sched` | Chapter 1 |
| Address translation | `translate` | Chapter 2 |
| Page replacement | `replace` | Chapter 2 |
| Effective access time | `eat` | Chapter 2 |
| Contiguous allocation | `alloc` | Chapter 2 |
| Disk scheduling | `disk` | Chapter 3 |
| Banker's algorithm | `banker` | Chapter 7 |

## The Arcade

The games are optional but students tend to like them, and each one ends by showing what a real OS would have done.

| Game | Topic | Pairs with |
| --- | --- | --- |
| CPU Rush | Scheduling: be the scheduler by hand, then write the scheduling rule | Chapter 1 |
| Page Fault Frenzy | Choosing which page to evict, then writing a replacement policy | Chapter 2 |
| Kernel Panic | Handling system calls, interrupts and exceptions as the kernel | Chapter 4 |
| Lock Step | Scheduling two threads to break code, then fixing it with locks | Chapter 7 |
| Rail Yard | Trains as threads, single tracks as critical sections (prototype) | Chapter 7 |

## The Scheduling Lab

Type in any set of processes (arrival time, CPU and I/O bursts, priority) and it runs every algorithm side by side with Gantt charts and per-process times. It's handy for checking your own exam keys, or for answering "what if" questions in lecture.

The Rules and checks page lists exactly how ties are broken. If an answer from the site disagrees with your key, check that page first. It's usually a tie-break convention, and it's worth telling students which one you'll grade by.

## Known limits

- There's no gradebook, LMS integration or class roster. Everything stays in the student's own browser.
- The course covers the core ideas of each topic, not every section of the textbook. Each chapter's handles list says what's missing.
- Rail Yard has two levels and is still rough.
- The videos are links to YouTube. If one gets taken down, it needs replacing in `src/videos.js`.

If you find a wrong answer anywhere, that's a bug worth reporting. Note the page and the problem code if there is one.
