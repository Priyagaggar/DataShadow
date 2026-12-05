// Three-way merge of record sets, independent of device clocks for conflict *detection*.

export interface Syncable { id: string; updatedAt: number; deleted?: boolean }
export interface Conflict<T> { id: string; kept: T; discarded: T; at: number }

const canonical = (v: unknown): string => JSON.stringify(v, (_k, x) =>
  x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x);

export function fingerprint(r: unknown): string {
  let h = 2166136261;
  for (const c of canonical(r)) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return (h >>> 0).toString(36);
}

/**
 * `base` maps id -> fingerprint at the last successful sync. A record changed on only one side wins;
 * changed on both sides keeps the newer edit and reports the other as a conflict for the user to review.
 */
export function mergeRecords<T extends Syncable>(local: T[], remote: T[], base: Record<string, string>) {
  const out = new Map(local.map(r => [r.id, r]));
  const conflicts: Conflict<T>[] = [];
  for (const r of remote) {
    const l = out.get(r.id);
    if (!l) { out.set(r.id, r); continue; }
    const lf = fingerprint(l), rf = fingerprint(r);
    if (lf === rf || rf === base[r.id]) continue;           // identical, or only local changed
    if (lf === base[r.id]) { out.set(r.id, r); continue; }  // only remote changed
    const remoteWins = r.updatedAt > l.updatedAt;
    out.set(r.id, remoteWins ? r : l);
    conflicts.push({ id: r.id, kept: remoteWins ? r : l, discarded: remoteWins ? l : r, at: Date.now() });
  }
  const records = [...out.values()];
  return { records, conflicts, base: Object.fromEntries(records.map(r => [r.id, fingerprint(r)])) };
}
