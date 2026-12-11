# OSU OS

Malachi Walton, Oklahoma State University

I made this for my operating systems class. It's an intro OS course that runs in a browser: you step through animations of how things like scheduling and paging actually work, and then you try them yourself. I learn better by poking at something than by reading about it, so that's what I tried to build.

There are seven chapters:

1. Processes
2. Memory
3. Storage
4. Hardware
5. Security
6. Virtualization
7. Concurrency

The first three are the theory part of the course and the next three are the applied part. Concurrency came last because it uses a bit of everything before it.

Besides the chapters there's a Practice page that makes exam-style problems (scheduling, address translation, page replacement, disk scheduling, the banker's algorithm and a few others). The numbers change every time, it tells you if your wrong answer matches a common mistake, and it shows a worked solution. Each problem has a code like `sched-e4821`, so if a professor puts a code on a slide, everyone gets the same problem.

There's also an Arcade with a few games where you play the OS: you schedule programs on the CPU, pick which page gets kicked out of memory, handle interrupts as the kernel, and schedule two threads until the shared data breaks. Rail Yard is the newest game and it's still a prototype.

## Running it

You need Node 18 or newer. Nothing else gets installed.

```
npm test
npm run build
node serve.mjs
```

`npm run build` puts everything into one file, `dist/osu-os.html`. You can open that file directly in a browser or put it on any web host. `node serve.mjs` serves it at http://localhost:5180 if you'd rather do that.

## Checking the answers

I didn't want a course that teaches wrong numbers, so everything on screen comes from simulation code with tests behind it. Most of the tests use the worked examples from Silberschatz, Galvin and Gagne's *Operating System Concepts*. For example, the scheduler has to get FCFS = 17 and SJF = 7 on the book's process set, and page replacement has to get 15, 12 and 9 faults for FIFO, LRU and optimal on the book's reference string. When the book doesn't say how to break a tie, I picked a rule and listed it on the Rules page in the app.

## More docs

- [docs/TEACHING.md](docs/TEACHING.md) is for anyone teaching with it: how to hand it out, how the practice codes work, and what it doesn't do.
- [docs/CONTRIBUTING.md](docs/CONTRIBUTING.md) is for anyone who wants to add to it. Each chapter is one file, so it's pretty easy to add one.

The OSU colors and logo follow the rules in [brand/README.md](brand/README.md). The videos linked in each chapter belong to their creators. I just link to them on YouTube.
