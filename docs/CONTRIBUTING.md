# Working on OSU OS

This is for students and anyone else changing the code. If you're teaching with the site, [TEACHING.md](TEACHING.md) is the one you want.

The short version: each chapter is one file in `src/chapters/`, simulation code lives in `src/sim/` and has tests, and every number a student sees has to come from code that a test checks.

## The chapters

| Part | Chapter | Scenes | Activities | Engine |
| --- | --- | --- | --- | --- |
| I. Theory | 1 Processes | 5 | 5 | `src/engine.js` |
| I. Theory | 2 Memory | 7 | 6 | `src/sim/alloc.js`, `memory.js`, `paging.js` |
| I. Theory | 3 Storage | 5 | 4 | `src/sim/disk.js`, `fs.js` |
| II. Applied | 4 Hardware | 5 | 4 | `src/sim/hw.js` |
| II. Applied | 5 Security | 5 | 4 | `src/sim/security.js` |
| II. Applied | 6 Virtualization | 5 | 3 | `src/sim/virt.js` (reuses Chapter 2's `translate()` and the Chapter 1 scheduler) |
| III. Together | 7 Concurrency | 5 | 3 | `src/sim/conc.js` and the Lock Step machine in `src/sim/threads.js` |

The first six follow the course's structure: three theory topics, then three applied ones. Chapter 7 came later and draws on the others, which is why it's in its own part. Don't renumber chapters casually. Lots of captions say "see Chapter 2" and so on.

Nothing here tries to cover the whole textbook. A chapter should teach its core ideas well and leave its "handles" list (ideas not built yet) for the next person.

## Rules we stick to

1. **Correct before pretty.** Every number on screen comes from tested code, or is a textbook value a test checks. Name the source in the test, for example `Silberschatz ch. 10`.
2. **Simulation code is pure.** It goes in `src/engine.js` or `src/sim/<name>.js`: no DOM, same output for the same input, tests in `test/`. The UI only shows what the simulation returns.
3. **When the textbooks disagree or don't say, pick a rule and write it down.** Chapter 1's tie-breaking rules are in `RULES` in `src/engine.js` and on the Rules page. Do the same for anything new.
4. **Use real things.** A music player and a compiler are easier to reason about than P1, P2 and P3. When you say what a real OS does, make sure you can back it up.
5. **One idea at a time.** One idea per scene step. Activities add one new setting at a time, ask for a prediction before each run, and explain failures with a concrete "Try this".

## Where things are

| Path | What it is |
| --- | --- |
| `src/engine.js` | CPU scheduling engine, used by Chapter 1, CPU Rush and the Scheduling Lab |
| `src/sim/` | Every other simulation engine |
| `src/chapters/N-id.js` | One file per chapter. `_template.js` is the starting point |
| `src/learn-core.js` | The Learn framework: chapter list, home page, scene player, videos panel, handles page, progress |
| `src/glossary.js` | Hover definitions |
| `src/videos.js` | The videos listed under each chapter |
| `src/practice.js` | The Practice screen. Generators, the checker and worked solutions are in `src/sim/practice.js` |
| `src/game.js` | CPU Rush (rules in `src/sim/arcade.js`) |
| `src/game-mem.js` | The Arcade hub and Page Fault Frenzy (rules in `src/sim/memgame.js`) |
| `src/game-lock.js` | Lock Step (rules in `src/sim/threads.js`) |
| `src/game-kernel.js` | Kernel Panic (rules in `src/sim/kernel.js`) |
| `src/game-rail.js` | Rail Yard prototype (rules in `src/sim/rail.js`) |
| `src/app.js`, `src/levels.js` | Routing, the Scheduling Lab and its presets, the Rules page |
| `src/template.html` | Page markup and all the CSS, with design tokens at the top |
| `build.mjs` | Bundles everything into `dist/osu-os.html` |
| `archive/os-builder/` | The old OS Builder section, removed from the site. Its README says how to put it back |

## Commands

```bash
npm test          # run every test
npm run build     # rebuild dist/osu-os.html
node serve.mjs    # preview at http://localhost:5180
```

Run the tests and rebuild before you share a new copy. The page doesn't rebuild itself, so reload the browser after each build.

## Building or finishing a chapter

1. Open the chapter in the app and read its topics and handles. The same text is in its file.
2. Write the simulation in `src/sim/` with tests first. The handles often list textbook values to test against.
3. Start from `src/chapters/_template.js`. Keep the chapter's `id`, `number` and `part`, and carry over any handles you didn't build.
4. Add scenes. A scene's `build(stage)` draws into an 800 × 320 stage and returns `step(i)`. Use the shared `.scene-svg` and `.token` styles.
5. Add activities following Chapter 1: read, predict, run, adjust, with explanations worked out from the simulation's result.
6. Add two to four videos for it in `src/videos.js` (see below).
7. Set `status: 'ready'`, run `npm test` and `npm run build`, and click through every scene and activity in the browser.

### How the build works

- Every `src/chapters/*.js` file is included automatically in file-name order, except ones starting with `_`. Each is wrapped in its own block, so chapters can reuse top-level names.
- Every `src/sim/*.js` file is also included automatically, before the chapters, but all in one scope. Top-level names there must be unique across all of `src/sim/`. Chapter 7 prefixes its helpers with `cc` for this reason.
- Chapter files can't `import`. They call `src/sim/` functions directly. Use `export function` or `export const` in sim files: the build strips `export`, and the tests import them as normal modules.
- Keep a chapter's state on the shared `learn` object under its own key (`learn.memory`, for example). Handle your own buttons with a `document` listener that checks `learn.chapter === '<your id>'`.

### The chapter object

`registerChapter({...})` takes:

| Field | Needed | Meaning |
| --- | --- | --- |
| `id` | yes | Unique id, like `memory` |
| `number` | yes | Chapter number, which sets the order |
| `part` | yes | `'theory'` or `'applied'` |
| `title`, `tagline` | yes | Name and a one-line summary |
| `status` | yes | `'ready'` (has at least one scene) or `'planned'` (shows the handles page) |
| `intro` | no | Sentence under the chapter heading |
| `scenes` | if ready | `[{id, title, steps: [caption, ...], build(stage) → {step(i), stop?()}}]` |
| `activities` | no | `[{id, title}]`, listed under "Try it" |
| `startActivity(id)`, `renderActivity(id)`, `stop()` | with activities | Called by the framework |
| `topics` | no | What the chapter should teach |
| `handles` | no | Ideas not built yet: `{type: 'scene' \| 'activity' \| 'engine', title, idea, verify?}` |
| `realWorld` | no | How the chapter connects to the others |

### Animation

Use the motion helpers in `src/learn-core.js` instead of CSS transitions, so every chapter moves the same way. Coordinates are in stage units (800 × 320).

| Helper | What it does |
| --- | --- |
| `glide(el, [x, y] or [[x, y], ...], opts)` | Moves a `.token` along a gentle arc or through waypoints. Returns a promise. `opts`: `delay`, `duration`, `arc`, `onArrive` |
| `flyChip(stage, text, from, to, opts)` | Sends a temporary labeled chip from one place to another, to show where a value comes from. Fades on arrival unless `keep: true` |
| `ping(el, delay)` | A soft highlight that fades, for "it landed here" |
| `setStagePos(el, x, y)` | Places a token instantly and cancels any move in progress |

Keep motion quiet: no trails, bounces or faces. Change the value a token shows only when it lands (`onArrive`), so students see where it came from. If a step runs several animations in sequence, guard them with a step counter so clicking Back or Next mid-animation can't apply a stale update. The TLB scene in `2-memory.js` shows how. All of this is skipped for people who've asked their system for reduced motion.

On phones, SVG scenes (`<svg class="scene-svg" viewBox="0 0 800 320">`) just scale down. HTML scenes can't shrink that far, so below 760px wide the stage lets them flow at their natural height. In HTML scenes, place tokens with `elCenter(stage, el)` rather than fixed coordinates, and add a `@media (max-width: 760px)` rule that stacks your columns.

## Glossary

Any label in a scene or activity that matches a term in `src/glossary.js` gets a dotted underline and shows its definition on hover, focus or tap. Terms inside captions and activity text are marked too, once per block. Buttons, menus and inputs are never marked. To add a term, give it a definition and the labels that mean it, set `prose: true` if it's safe to mark inside sentences, and add a case to `test/glossary.test.js`.

Watch out for terms that show up inside code. `mutex` has `prose: false` because it would otherwise underline part of `pthread_mutex_lock`.

## Videos

Each chapter lists two to four YouTube videos in `src/videos.js`. Before adding one, open it and check that the title and channel match what YouTube shows, and write the title exactly. Stick to channels students can trust, say in `note` what the video adds, and don't use the same video twice. `test/videos.test.js` checks the count, the id format and repeats, but it can't tell whether a video is any good. That part is up to you.

## Practice topics

To add a topic, write a generator in `src/sim/practice.js` that returns `intro`, `given`, `asks`, `steps` and optionally `viz`. List it in `PRACTICE_TOPICS` and `PR_GEN`, with one generator per level (`warm`, `exam`, `challenge`).

Two things matter more than anything else here:

- **Don't change an Exam generator once it's shipped.** Professors hand out codes, and a code has to give the same numbers next semester. Add a new level or topic instead.
- **Wrong answers are computed, not guessed.** Each ask can have `traps`: the answers a student gets from a common mistake, found by running the wrong method through the real engine and passed through `prTraps`. Choices get `whyNot` explanations instead. Test that every trap is actually wrong and that the generator never asks a question that has a tie.

## Arcade games

Put the rules, workloads and scoring in a pure `src/sim/<game>.js` that reuses a tested engine. Test that the game agrees with that engine, that every star can be earned, that random play and most rules can't get the top star, and that any explanation the game gives adds up. Pick workload seeds by searching against those tests. Then add the screen as `src/game-<name>.js`, list it in `build.mjs`, and give it a card in `renderArcade()`.

Ideas nobody has built yet: disk-arm scheduling (reuse `src/sim/disk.js`), a "trace the system call" game across Chapters 1 to 4, and more Lock Step levels (reader-writer locks, condition variables).

## Tests

Each engine has a test file in `test/` with the same name. A few are worth knowing about before you change the code they cover:

- `engine.test.js` checks the scheduler against Silberschatz chapter 5 and against invariants on 300 random workloads.
- `practice.test.js` generates 240 problems per topic and checks every answer against the engines. It also checks that every trap is wrong and that old problem codes still open the same problem.
- `threads.test.js` and `conc.test.js` count orderings by brute force. The textbook lost update has 20 orderings and only 2 give the right answer, the left-first dining philosophers can deadlock, and the fixes can't.
- `arcade.test.js`, `memgame.test.js`, `kernel.test.js` and `rail.test.js` check that each game is winnable and that it can't be won by clicking at random.

If a test fails after your change, believe the test until you can show the textbook says otherwise.
