// Tests for the Learn tab glossary (src/glossary.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GLOSSARY, findTerm, proseTerms, normalizeLabel } from '../src/glossary.js';

test('Every entry is complete and unique', () => {
  const keys = new Set();
  for (const g of GLOSSARY) {
    assert.ok(!keys.has(g.key), `duplicate ${g.key}`); keys.add(g.key);
    assert.ok(g.term && g.def && g.def.length >= 30, `${g.key} needs a real definition`);
    assert.ok(/[.!?]$/.test(g.def), `${g.key}: definition should be a full sentence`);
    for (const a of g.aliases || []) assert.equal(a, normalizeLabel(a), `${g.key}: alias "${a}" must be normalized`);
  }
});

test('Diagram labels resolve to the right term', () => {
  const cases = {
    'heap ↓': 'heap', 'stack ↑': 'stack', code: 'code', data: 'data', 'PCB (kernel memory)': 'pcb', 'Music PCB': 'pcb',
    'Program counter': 'pc', PC: 'pc', 'TLB (recent translations)': 'tlb', MMU: 'mmu', 'page 3': 'page', '← page 0': 'page',
    'frame 5': 'frame', 'frame 0 ← page 5': 'frame', "Music's page table": 'page-table', 'Page table (every page)': 'page-table',
    'Guest page table': 'guest-page-table', "Hypervisor's table": 'hypervisor-table', 'Real page table for VM 1': 'hypervisor-table',
    'running: Music': 'running', 'Kernel: scheduler': 'scheduler', 'inode 4': 'inode', 'home/': 'directory', '/home/sam/notes.txt': 'directory',
    '-rw-r----- sam team report.txt': 'mode-bits', 'USER MODE': 'user-mode', 'mode: kernel': 'kernel-mode', DMA: 'dma',
    'disk → handler': 'interrupt', 'page fault → handler': 'page-fault', canary: 'canary', 'stack: not executable': 'nx',
    'ACL: payroll.xlsx keeps its own column': 'acl', Hypervisor: 'hypervisor', 'namespaces · cgroups': 'namespaces', 'POPF does not trap': 'popf',
  };
  for (const [label, key] of Object.entries(cases)) assert.equal(findTerm(label)?.key, key, label);
  for (const label of ['Read', 'write', 'Alex', 'Disk reads', 'Even the backup gets done.', 'hello', '0x7f20', '']) assert.equal(findTerm(label), null, label);
});

test('Terms are marked inside caption sentences, once each, whole words only', () => {
  const s = 'The OS also creates a Process Control Block (PCB), a record of everything it needs. The PCB stays in the kernel.';
  const marks = proseTerms(s).map((m) => [s.slice(m.start, m.end), m.key]);
  assert.deepEqual(marks, [['Process Control Block', 'pcb'], ['kernel', 'kernel']]);
  // longest match wins and words inside other words are not marked
  const t = 'A page fault traps to the kernel. Kernels differ. The stacking order is not a stack frame.';
  assert.deepEqual(proseTerms(t).map((m) => t.slice(m.start, m.end)), ['page fault', 'kernel', 'stack frame']);
});

test('Algorithm and concept names are marked in sentences, everyday words are not', () => {
  const s = 'FCFS causes the convoy effect, SJF can cause starvation, and aging fixes it. With FIFO, Bélády\'s anomaly can appear. Look at the clock.';
  assert.deepEqual(proseTerms(s).map((m) => s.slice(m.start, m.end)), ['FCFS', 'convoy effect', 'SJF', 'starvation', 'aging', 'FIFO', 'Bélády\'s anomaly']);
  assert.equal(findTerm('LOOK')?.key, 'look'); // as a label it is the disk algorithm
});
