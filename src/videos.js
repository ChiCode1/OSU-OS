// Videos shown under each Learn chapter ("Videos for this chapter"). Every entry is a real YouTube video whose
// title and channel were checked against YouTube when it was added (2026-12-06); test/videos.test.js checks the
// shape. Keep two to four per chapter, from channels students can trust, and say in `note` what it adds.
// To add one: copy the 11-character id from the watch?v= link and write the title exactly as YouTube shows it.

export const CHAPTER_VIDEOS = {
  processes: [
    { id: '26QPDBe-NB8', channel: 'CrashCourse', title: 'Operating Systems: Crash Course Computer Science #18', note: 'Big-picture start: what an OS is and how it got here, including multitasking.' },
    { id: 'jZ_6PXoaoxo', channel: 'Neso Academy', title: 'Process State', note: 'The new, ready, running, waiting and terminated states, the textbook way.' },
    { id: 'O2tV9q6784k', channel: 'Core Dumped', title: 'The Fancy Algorithms That Make Your Computer Feel Smoother', note: 'Animated tour of CPU scheduling: preemption, round robin, multilevel feedback queues.' },
  ],
  memory: [
    { id: 'fGP6VHxqkIM', channel: 'BitLemon', title: 'Virtual Memory Explained (including Paging)', note: 'Animated: virtual addresses, pages, frames and the page table.' },
    { id: 'zNPVmTGt7Ds', channel: 'BitLemon', title: 'MultiLevel Page Tables: How Virtual Memory is Optimized (Animation)', note: 'Why real page tables have more than one level.' },
    { id: 'qcBIvnQt0Bw', channel: 'David Black-Schaffer', title: 'Virtual Memory: 1 Introduction', note: 'Go deeper: first of a university lecture series that continues through TLBs.' },
  ],
  storage: [
    { id: 'KN8YgJnShPM', channel: 'CrashCourse', title: 'Files & File Systems: Crash Course Computer Science #20', note: 'Files, directories and how a file system keeps track of blocks.' },
    { id: 'wtdnatmVdIg', channel: 'Branch Education', title: 'How do Hard Disk Drives Work?', note: 'Inside a hard drive: platters, the head and why seeking is slow.' },
    { id: '5Mh3o886qpg', channel: 'Branch Education', title: 'How do SSDs Work?', note: 'Inside an SSD: flash cells, pages and blocks.' },
  ],
  hardware: [
    { id: '2beOYY4S0B8', channel: 'Ben Dicken', title: 'How Operating Systems ACTUALLY work (kernel mode vs. user mode)', note: 'From CPU instructions to user mode, kernel mode and system calls.' },
    { id: 'lhToWeuWWfw', channel: 'Neso Academy', title: 'System Calls', note: 'How a program asks the kernel for something, with examples.' },
    { id: 'DlEa8kd7n3Q', channel: 'Ben Eater', title: 'Hardware interrupts', note: 'Go deeper: interrupts on a real breadboard computer.' },
    { id: 'fLS99zJDHOc', channel: 'LiveOverflow', title: 'Syscalls, Kernel vs. User Mode and Linux Kernel Source Code - bin 0x09', note: 'Go deeper: follows a system call into the Linux source.' },
  ],
  security: [
    { id: 'bPVaOlJ6ln0', channel: 'CrashCourse', title: 'Cybersecurity: Crash Course Computer Science #31', note: 'Authentication, access control and isolation.' },
    { id: '1S0aBV-Waeo', channel: 'Computerphile', title: 'Running a Buffer Overflow Attack - Computerphile', note: 'Why memory defenses exist: a buffer overflow, step by step.' },
  ],
  virtualization: [
    { id: 'LMAEbB2a50M', channel: 'IBM Technology', title: 'What is a Hypervisor?', note: 'Type 1 and type 2 hypervisors.' },
    { id: 'cjXI-yxqGTI', channel: 'IBM Technology', title: "Containers vs VMs: What's the difference?", note: 'What each one shares, and when to use which.' },
  ],
  concurrency: [
    { id: '5sw9XJokAqw', channel: 'Core Dumped', title: 'Threads On Multicore Systems', note: 'What threads are, and what changes when there is more than one core.' },
    { id: 'QAzuAn3nFGo', channel: 'Core Dumped', title: 'The 80’s Algorithm to Avoid Race Conditions (and Why It Failed)', note: 'Race conditions and critical sections, and why getting mutual exclusion from plain code is so hard.' },
    { id: 'NbwbQQB7xNQ', channel: 'Gary Explains', title: 'Dining Philosophers Problem with Solution', note: 'The classic deadlock puzzle from activity 2, with a fix.' },
  ],
};

export const videoUrl = (v) => `https://www.youtube.com/watch?v=${v.id}`;
