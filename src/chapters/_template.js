// Chapter template. Copy this file to src/chapters/<number>-<id>.js (for example 2-memory.js),
// replacing the planned stub that is already there, and fill it in.
// Files starting with "_" are not included in the build, so this template never shows up in the app.
//
// What you can use here (all defined before chapters load):
//   registerChapter(chapter)        register this chapter (call it once, at the bottom)
//   learn                           shared Learn state; keep your own fields namespaced, e.g. learn.memory = {...}
//   markLearnDone(activityId)       mark an activity complete for this viewer
//   $, esc, fmt, colorMap, flip     DOM helpers (flip animates [data-flip] elements between renders)
//   glide, flyChip, ping,           scene motion: smooth moves, chips showing where values come from,
//   setStagePos                     soft landing highlights (see "Animating scenes" in CONTRIBUTING)
//   ganttHTML(...)                  timeline chart used by Chapter 1
//   createSim, runAlgorithm, ...    the CPU scheduling engine (src/engine.js)
//   simulatePaging, scheduleDisk    starter engines from src/sim/ (every src/sim/*.js file is bundled automatically)
// Simulation logic goes in its own pure module (src/sim/<name>.js) with tests in test/. Do not import
// anything here: the build concatenates files, so src/sim functions are already in scope.
//
// Ground rule: every number a student sees must come from tested code, or from a textbook value that a test
// checks. Put the source of each textbook value in the test name.

// ------------------------------------------------------------------ scenes
// A scene is a short animated explanation. build(stage) draws it once into the given element and returns
// { step(i), stop?() }. step(i) moves the drawing to state i; CSS transitions do the animation. Keep one
// idea per step, and keep every caption to two or three plain sentences.
const SCENES = [
  {
    id: 'example', title: 'An example scene',
    steps: [
      'First caption: say what the student is looking at.',
      'Second caption: say what just changed, and why it matters.',
    ],
    build(stage) {
      stage.innerHTML = `<svg viewBox="0 0 800 320" class="scene-svg" role="img" aria-label="Example">
        <g class="ex-box"><rect x="100" y="120" width="160" height="70" rx="8"/><text x="180" y="160">Before</text></g>
        <g class="ex-box"><rect x="540" y="120" width="160" height="70" rx="8"/><text x="620" y="160">After</text></g>
      </svg>
      <div class="token" style="left:22.5%;top:30%">thing</div>`;
      const tok = stage.querySelector('.token');
      return {
        step(i) { glide(tok, i === 0 ? [180, 96] : [620, 96], { onArrive: () => ping(stage.querySelectorAll('.ex-box')[i]) }); }, // stage units: 800×320
      };
    },
  },
];

// ------------------------------------------------------------------ activities
// An activity is hands-on. The framework calls startActivity(id) once when it opens, then renderActivity(id)
// to draw it into #main. Follow Chapter 1's pattern: one new setting per activity, a prediction before every
// run, and an explanation plus a "Try this" nudge after a failure. Handle your own buttons with a document
// click listener that checks learn.chapter === '<your id>' && learn.mode === 'activity'.
const ACTIVITIES = [
  { id: 'example-activity', title: 'An example activity' },
];

function renderExampleActivity() {
  $('#main').innerHTML = `
    <div class="level-head">
      <button class="link-btn" data-action="chapter-home">← Back to the chapter</button>
      <h1>An example activity</h1>
      <p class="lede">Describe the situation, what the student can change, and what success looks like.</p>
    </div>
    <section class="panel"><p>Build the activity here.</p></section>`;
}

registerChapter({
  id: 'example',            // must match the stub you are replacing (memory, storage, hardware, security, virtualization)
  number: 99,               // chapter number; sets the order
  part: 'theory',           // 'theory' or 'applied'
  status: 'ready',          // 'planned' shows the handles page; 'ready' needs at least one scene
  title: 'Example',
  tagline: 'One line that says what this chapter is about',
  intro: 'Optional sentence under the chapter title.',
  scenes: SCENES,
  activities: ACTIVITIES,
  startActivity(id) { learn.example = { id }; },
  renderActivity(id) { renderExampleActivity(id); },
  stop() { /* clear any timers this chapter started */ },
  topics: ['What the chapter should teach, one line each'],
  realWorld: 'How this chapter connects to the others.',
  handles: [
    // Ideas not built yet. type: 'scene' | 'activity' | 'engine'. verify: a checkable fact plus its source.
    { type: 'scene', title: 'An idea for a future scene', idea: 'What it shows.', verify: 'A number a test can check (Source, ch. N).' },
  ],
});
