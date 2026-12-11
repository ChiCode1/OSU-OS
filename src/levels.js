// Presets for the Scheduling Lab. Every number in a note is checked by test/engine.test.js or the Rules page.
export const LAB_PRESETS = [
  { id: 'sgg-fcfs', name: 'Convoy effect (24, 3, 3)', note: 'Classic FCFS example. FCFS average wait 17, SJF 3.', config: { quantum: 4 },
    procs: [{ id: 'P1', arrival: 0, bursts: [24], priority: 0 }, { id: 'P2', arrival: 0, bursts: [3], priority: 0 }, { id: 'P3', arrival: 0, bursts: [3], priority: 0 }] },
  { id: 'sgg-sjf', name: 'SJF, all at time 0', note: 'Bursts 6, 8, 7, 3. SJF average wait 7.', config: {},
    procs: [{ id: 'P1', arrival: 0, bursts: [6], priority: 0 }, { id: 'P2', arrival: 0, bursts: [8], priority: 0 }, { id: 'P3', arrival: 0, bursts: [7], priority: 0 }, { id: 'P4', arrival: 0, bursts: [3], priority: 0 }] },
  { id: 'sgg-srtf', name: 'SRTF with arrivals', note: 'Arrivals 0–3, bursts 8, 4, 9, 5. SRTF average wait 6.5.', config: {},
    procs: [{ id: 'P1', arrival: 0, bursts: [8], priority: 0 }, { id: 'P2', arrival: 1, bursts: [4], priority: 0 }, { id: 'P3', arrival: 2, bursts: [9], priority: 0 }, { id: 'P4', arrival: 3, bursts: [5], priority: 0 }] },
  { id: 'sgg-prio', name: 'Priority, five processes', note: 'Bursts 10, 1, 2, 1, 5 with priorities 3, 1, 4, 5, 2. Priority average wait 8.2.', config: {},
    procs: [{ id: 'P1', arrival: 0, bursts: [10], priority: 3 }, { id: 'P2', arrival: 0, bursts: [1], priority: 1 }, { id: 'P3', arrival: 0, bursts: [2], priority: 4 }, { id: 'P4', arrival: 0, bursts: [1], priority: 5 }, { id: 'P5', arrival: 0, bursts: [5], priority: 2 }] },
  { id: 'io-mix', name: 'CPU-bound vs I/O-bound', note: 'One long CPU job and two jobs that alternate CPU and I/O.', config: { quantum: 2 },
    procs: [{ id: 'P1', arrival: 0, bursts: [10], priority: 3 }, { id: 'P2', arrival: 0, bursts: [1, 6, 1, 6, 1], priority: 1 }, { id: 'P3', arrival: 0, bursts: [2, 8, 2], priority: 2 }] },
  { id: 'starve', name: 'Starvation and aging', note: 'Turn on aging (interval 1) to watch the low-priority job get through.', config: { agingEvery: null },
    procs: [{ id: 'H1', arrival: 0, bursts: [2], priority: 1 }, { id: 'Old', arrival: 0, bursts: [1], priority: 5 }, { id: 'H2', arrival: 2, bursts: [2], priority: 1 }, { id: 'H3', arrival: 4, bursts: [2], priority: 1 }, { id: 'H4', arrival: 6, bursts: [2], priority: 1 }] },
];
