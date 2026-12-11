// Engines for Chapter 6 (Virtualization). Pure, no DOM. Tested in test/virt.test.js.
// Built on the tested engines from earlier chapters: address translation (Chapter 2) and the CPU
// scheduler (Chapter 1). The build strips these imports and bundles everything into one scope.
import { translate } from './memory.js';
import { runAlgorithm } from '../engine.js';

/**
 * Two-level address translation, as with nested/extended page tables:
 * guest virtual → (guest's page table) → guest "physical" → (hypervisor's table) → host physical.
 * A missing guest mapping is a guest page fault (the guest OS handles it); a missing host mapping is a
 * fault the hypervisor handles (on Intel, an EPT violation).
 */
export function translate2(gva, pageSize, guestTable, hostTable) {
  const guest = translate(gva, pageSize, guestTable);
  if (!guest.valid) return { guest, host: null, fault: 'guest', hpa: null };
  const host = translate(guest.paddr, pageSize, hostTable);
  if (!host.valid) return { guest, host, fault: 'host', hpa: null };
  return { guest, host, fault: null, hpa: host.paddr };
}

/**
 * Several VMs share one physical core. The hypervisor gives each VM's virtual CPU a time slice in turn
 * (Round Robin). VM 1 runs a job needing `work` units of CPU; the other VMs are always busy.
 * Steal time = time VM 1 was ready to run but the hypervisor was running another VM.
 */
export function cloudRun(vms, { work = 10, slice = 2 } = {}) {
  const procs = Array.from({ length: vms }, (_, i) => ({ id: `VM ${i + 1}`, arrival: 0, bursts: [i === 0 ? work : work * vms * 4], priority: 0 }));
  const res = runAlgorithm(procs, { quantum: slice }, 'rr');
  const done = res.rows[0].completion;
  // only the part of the timeline up to VM 1 finishing matters here
  return { done, steal: done - work, gantt: res.gantt.map((row) => row.slice(0, done)), vms, work, slice };
}

// VM or container? Each answer comes with the reason, which is what the activity teaches.
export const VM_SCENARIOS = [
  { q: 'Run a Windows-only program on a Linux server.', a: 'vm', why: 'Containers share the host\'s kernel, and a Linux kernel cannot run Windows programs. A VM brings its own Windows kernel.' },
  { q: 'Start 50 copies of a web service in a few seconds.', a: 'container', why: 'A container is just isolated processes on the running kernel: nothing to boot, so it starts in about the time it takes to start a process.' },
  { q: 'Run an untrusted customer\'s code on the same machine as other customers.', a: 'vm', why: 'Containers on one host share a single kernel, so one kernel bug can expose all of them. A VM puts a hypervisor and a separate kernel between tenants, a much smaller and stronger boundary.' },
  { q: 'Ship an app with its exact library versions so it runs the same on every Linux server.', a: 'container', why: 'A container image packages the app with its files and libraries, while still using the host\'s Linux kernel.' },
  { q: 'Try a different kernel version without risking your own machine.', a: 'vm', why: 'Containers all use the host\'s kernel, so they cannot run a different one. A VM boots any kernel you like.' },
  { q: 'Give each of a dozen small services its own CPU and memory limits on one Linux host.', a: 'container', why: 'That is exactly what Linux cgroups do for containers, with almost no overhead.' },
];
