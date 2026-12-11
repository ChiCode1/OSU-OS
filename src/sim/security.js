// Engines for Chapter 5 (Security): Unix permission checks and a least-privilege model. Pure, no DOM.
// Tested in test/security.test.js.

/** 'rwxr-x---' → '750' */
export function modeToOctal(mode) {
  if (!/^[r-][w-][x-][r-][w-][x-][r-][w-][x-]$/.test(mode)) throw new Error(`Bad mode ${mode}`);
  return [0, 3, 6].map((i) => [...mode.slice(i, i + 3)].reduce((n, c) => n * 2 + (c === '-' ? 0 : 1), 0)).join('');
}

/** '750' → 'rwxr-x---' */
export function octalToMode(oct) {
  if (!/^[0-7]{3}$/.test(oct)) throw new Error(`Bad octal mode ${oct}`);
  return [...oct].map((d) => { const n = Number(d); return `${n & 4 ? 'r' : '-'}${n & 2 ? 'w' : '-'}${n & 1 ? 'x' : '-'}`; }).join('');
}

/**
 * Classic Unix permission check (no root, no ACLs): the kernel picks exactly ONE class, in order —
 * owner if the user owns the file, else group if the user is in the file's group, else other — and then
 * looks only at that class's bits. So an owner whose own bits say no is refused even if the group bits say yes.
 * @param who  { user: 'sam', groups: ['students', 'team'] }
 * @param file { owner: 'sam', group: 'team', mode: 'rw-r-----' }
 * @param access 'r' | 'w' | 'x'
 * @returns {allowed, cls: 'owner'|'group'|'other', bits: 'rw-'}
 */
export function permits(who, file, access) {
  const idx = { r: 0, w: 1, x: 2 }[access];
  if (idx === undefined) throw new Error(`Bad access ${access}`);
  modeToOctal(file.mode); // validates
  const cls = who.user === file.owner ? 'owner' : who.groups.includes(file.group) ? 'group' : 'other';
  const bits = file.mode.slice({ owner: 0, group: 3, other: 6 }[cls], { owner: 3, group: 6, other: 9 }[cls]);
  return { allowed: bits[idx] !== '-', cls, bits };
}

export const ACCESS_WORDS = { r: 'read', w: 'write to', x: 'run' };

// ---- least privilege: an app asks for permissions; a bug in it can misuse whatever it was granted
export const APP_PERMISSIONS = [
  { id: 'photos', label: 'Photo library' },
  { id: 'camera', label: 'Camera' },
  { id: 'mic', label: 'Microphone' },
  { id: 'contacts', label: 'Contacts' },
  { id: 'location', label: 'Precise location' },
  { id: 'network', label: 'Internet access' },
];
export const APP_FEATURES = [
  { id: 'edit', label: 'Edit photos from your library', needs: ['photos'] },
  { id: 'shoot', label: 'Take a new photo', needs: ['camera'] },
  { id: 'cloud', label: 'Back up edited photos to the cloud', needs: ['photos', 'network'] },
];

/** What works and what a bug could misuse, for a set of granted permissions. */
export function evaluateGrant(granted, features = APP_FEATURES) {
  const g = new Set(granted);
  const working = features.filter((f) => f.needs.every((p) => g.has(p))).map((f) => f.id);
  const broken = features.filter((f) => !f.needs.every((p) => g.has(p))).map((f) => ({ id: f.id, missing: f.needs.filter((p) => !g.has(p)) }));
  const needed = new Set(features.flatMap((f) => f.needs));
  const extra = [...g].filter((p) => !needed.has(p));
  return { working, broken, extra, exposed: [...g] };
}
