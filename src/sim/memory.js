// Engine for Chapter 2 (Memory): address translation with a single-level page table. Pure, no DOM.
// Tested in test/memory.test.js.

/**
 * Translate a virtual address.
 * @param vaddr     virtual address (number)
 * @param pageSize  bytes per page; must be a power of two (4096 for 4 KB)
 * @param table     page table: table[page] = { frame, valid }. A missing or invalid entry means the page
 *                  is not in memory, so the access is a page fault.
 * @returns {page, offset, offsetBits, valid, frame, paddr}  (frame and paddr are null on a page fault)
 */
export function translate(vaddr, pageSize, table) {
  if (!Number.isInteger(pageSize) || pageSize < 1 || (pageSize & (pageSize - 1)) !== 0) throw new Error('Page size must be a power of two.');
  if (!Number.isInteger(vaddr) || vaddr < 0) throw new Error('Virtual address must be a whole number 0 or more.');
  const offsetBits = Math.log2(pageSize);
  const page = Math.floor(vaddr / pageSize);
  const offset = vaddr % pageSize;
  const entry = table[page];
  const valid = !!(entry && entry.valid);
  const frame = valid ? entry.frame : null;
  return { page, offset, offsetBits, valid, frame, paddr: valid ? frame * pageSize + offset : null };
}

/** Format a number as 0x-prefixed upper-case hex, padded to at least `digits` digits. */
export function hex(n, digits = 4) { return `0x${n.toString(16).toUpperCase().padStart(digits, '0')}`; }
