// Local data layer (IndexedDB) and application services: remote execution, sync and key handling.
import { openDB, type DBSchema } from 'idb';
import { useSyncExternalStore } from 'react';
import {
  Gateway, DEFAULT_POLICY, decide, deriveVaultKey, seal, open, mergeRecords, fingerprint, laplaceReport,
  runLocal, NetworkError, type Policy, type TransmissionEvent, type Conflict, type Envelope, type Decision, type Operation,
} from '../privacy-engine/index.ts';
import { BUILTIN_CATEGORIES, OPERATIONS, buildClassifier, adviceOperation, engineText, type ServerEngine, type Category, type Transaction } from '../finance/model.ts';
import { DEFAULT_SHARE, validateAdvice, type Advice, type Built, type ShareSettings } from '../finance/insight.ts';
import { byCategory, months } from '../finance/analytics.ts';

export interface Insight {
  id: string; at: number;
  status: 'queued' | 'done' | 'failed' | 'cancelled';
  built: Built;
  advice?: Advice;
  source?: { engine: 'claude' | 'rules' | 'device'; label: string };
  sentAt?: number;
  rawBytes?: number;    // size of the records the summary was made from
  error?: string;
  attempts?: number;
  standing?: boolean;   // sent under the one-time permission rather than a per-request approval
}
export interface LedgerEntry { id: string; at: number; kind: 'local' | 'remote' | 'queued' | 'blocked' | 'denied' | 'share-request'; operation: string; detail: string }

interface Settings {
  policy: Policy; share: ShareSettings; budgets: Record<string, number>;
  goal: number;              // monthly savings target, 0 when none; this device only
  session: { token: string; userId: number; email: string } | null;
  vaultKey: CryptoKey | null;
  syncBase: Record<string, string>; syncVersion: number; lastSync: number | null; syncedHash: string;
  conflicts: Conflict<Transaction | Category>[];
  statsSentFor: string | null;
  engine: ServerEngine;      // last engine the server reported
  engineLabel: string | null;
  advicePermission: 'unasked' | 'allowed' | 'declined';
  askEveryTime: boolean;
}
const DEFAULTS: Settings = {
  policy: DEFAULT_POLICY, share: DEFAULT_SHARE, budgets: {}, goal: 0, session: null, vaultKey: null,
  syncBase: {}, syncVersion: 0, lastSync: null, syncedHash: '', conflicts: [], statsSentFor: null, engine: null, engineLabel: null, advicePermission: 'unasked', askEveryTime: false,
};

interface Schema extends DBSchema {
  transactions: { key: string; value: Transaction };
  categories: { key: string; value: Category };
  insights: { key: string; value: Insight };
  transmissions: { key: string; value: TransmissionEvent };
  ledger: { key: string; value: LedgerEntry };
  settings: { key: string; value: unknown };
}

const dbPromise = openDB<Schema>('data-shadow', 1, {
  upgrade(db) {
    for (const s of ['transactions', 'categories', 'insights', 'transmissions', 'ledger'] as const) db.createObjectStore(s, { keyPath: 'id' });
    db.createObjectStore('settings');
  },
});

export interface State extends Settings {
  ready: boolean; online: boolean; syncing: boolean; syncError: string | null; pendingSync: boolean;
  transactions: Transaction[]; categories: Category[]; insights: Insight[]; transmissions: TransmissionEvent[]; ledger: LedgerEntry[];
}

let state: State = { ...DEFAULTS, ready: false, online: navigator.onLine, syncing: false, syncError: null, pendingSync: false, transactions: [], categories: BUILTIN_CATEGORIES, insights: [], transmissions: [], ledger: [] };
const listeners = new Set<() => void>();
const channel = new BroadcastChannel('data-shadow');

const byId = <T extends { id: string }>(l: T[]) => [...l].sort((a, b) => (a.id < b.id ? -1 : 1));
const vaultContents = () => ({
  transactions: byId(state.transactions), categories: byId(state.categories.filter(c => c.custom)), budgets: state.budgets,
});
const contentHash = () => fingerprint(vaultContents());

function set(patch: Partial<State>) {
  state = { ...state, ...patch };
  if (['transactions', 'categories', 'budgets', 'session', 'vaultKey', 'syncedHash'].some(k => k in patch)) {
    state.pendingSync = !!state.session && !!state.vaultKey && contentHash() !== state.syncedHash;
  }
  listeners.forEach(l => l());
}
export const getState = () => state;
export const useStore = () => useSyncExternalStore(l => { listeners.add(l); return () => listeners.delete(l); }, getState);

async function load() {
  const db = await dbPromise;
  const settings: Record<string, unknown> = {};
  for (const k of Object.keys(DEFAULTS)) {
    const v = await db.get('settings', k);
    settings[k] = v === undefined ? DEFAULTS[k as keyof Settings] : v;
  }
  const custom = await db.getAll('categories');
  set({
    ...(settings as unknown as Settings), ready: true,
    transactions: await db.getAll('transactions'),
    categories: [...BUILTIN_CATEGORIES, ...custom],
    insights: (await db.getAll('insights')).sort((a, b) => b.at - a.at),
    transmissions: (await db.getAll('transmissions')).sort((a, b) => b.at - a.at),
    ledger: (await db.getAll('ledger')).sort((a, b) => b.at - a.at),
  });
}
const announce = () => channel.postMessage('changed');

async function setting<K extends keyof Settings>(key: K, value: Settings[K]) {
  await (await dbPromise).put('settings', value, key);
  set({ [key]: value } as Partial<State>);
  announce();
}

export async function log(kind: LedgerEntry['kind'], operation: string, detail: string) {
  const entry: LedgerEntry = { id: crypto.randomUUID(), at: Date.now(), kind, operation, detail };
  await (await dbPromise).put('ledger', entry);
  set({ ledger: [entry, ...state.ledger] });
}

const gateway = new Gateway(async e => {
  await (await dbPromise).put('transmissions', e);
  set({ transmissions: [e, ...state.transmissions.filter(x => x.id !== e.id)] });
});

export function evaluate(op: Operation, wantRemote = false): Decision {
  let policy = state.policy;
  if (op.id === OPERATIONS.advice.id) {
    op = adviceOperation(state.engine);
    if (!state.askEveryTime) {
      // One standing, revocable permission instead of a question per request.
      op = { ...op, remote: { ...op.remote!, consent: 'standing' } };
      if (state.advicePermission === 'allowed') policy = { ...policy, standingConsents: [...policy.standingConsents, op.id] };
    }
  }
  return decide(op, buildClassifier(state.categories), policy, { online: state.online, wantRemote });
}

/** Ask the engine, then run on the device. */
export const execute = <T>(op: Operation, compute: () => T) => runLocal(evaluate(op), compute);

const labelOf = (id: string) => Object.values(OPERATIONS).find(o => o.id === id)?.label ?? id;
export const record = (d: Decision, what: string) =>
  log(d.target === 'local' || d.target === 'remote' ? d.target : d.target === 'queue' ? 'queued' : 'blocked', labelOf(d.operationId), `${what}. ${d.reason}`);

/** Execute and log in one step, for actions outside rendering. */
export function perform<T>(op: Operation, compute: () => T, what: string): T {
  const { decision, value } = execute(op, compute);
  void record(decision, what);
  return value;
}

// ---------- transactions, categories, budgets ----------

export async function saveTransactions(list: Transaction[], verb = 'Saved') {
  const { decision } = execute(OPERATIONS.addTransaction, () => null);
  const db = await dbPromise;
  const tx = db.transaction('transactions', 'readwrite');
  for (const t of list) await tx.store.put(t);
  await tx.done;
  const ids = new Set(list.map(t => t.id));
  set({ transactions: [...state.transactions.filter(t => !ids.has(t.id)), ...list] });
  announce();
  await record(decision, `${verb} ${list.length} record(s) in IndexedDB`);
  scheduleSync();
}
/** Tombstone rather than remove, so the deletion reaches other devices. */
export const deleteTransactions = (list: Transaction[]) =>
  saveTransactions(list.map(t => ({ ...t, description: '', amount: 0, deleted: true, updatedAt: Date.now() })), 'Deleted');

export async function saveCategory(c: Category) {
  await (await dbPromise).put('categories', c);
  set({ categories: [...state.categories.filter(x => x.id !== c.id), c] });
  announce(); scheduleSync();
}
export async function setBudgets(b: Record<string, number>) { await setting('budgets', b); await record(evaluate(OPERATIONS.budget), 'Updated budgets'); scheduleSync(); }

export const setGoal = (v: number) => setting('goal', v);

export async function deleteCategory(c: Category) {
  const moved = state.transactions.filter(x => !x.deleted && x.category === c.id).map(x => ({ ...x, category: 'other', corrected: false, updatedAt: Date.now() }));
  if (moved.length) await saveTransactions(moved, 'Moved to Other');
  await saveCategory({ ...c, name: '(deleted)', keywords: [], deleted: true, updatedAt: Date.now() });
}
export const setAskEveryTime = (v: boolean) => setting('askEveryTime', v);
export async function setAdvicePermission(v: Settings['advicePermission']) {
  await setting('advicePermission', v);
  await log(v === 'allowed' ? 'share-request' : 'denied', OPERATIONS.advice.label,
    v === 'allowed' ? 'You gave permission to send rounded totals for advice.' : v === 'declined' ? 'Permission for server advice is off.' : 'Permission reset: you will be asked again.');
}
export const setPolicy = (p: Policy) => setting('policy', p);
export const setShare = (s: ShareSettings) => setting('share', s);

// ---------- remote analysis ----------

/** Status check carrying no user data; tells the UI what the server is really running. */
async function refreshEngine() {
  try {
    const { ai } = await (await fetch('/api/health', { signal: AbortSignal.timeout(5000) })).json();
    if (ai.engine !== state.engine) await setting('engine', ai.engine);
    if (ai.label !== state.engineLabel) await setting('engineLabel', ai.label);
  } catch { /* keep the last known engine */ }
}

const QUEUE_TTL = 7 * 86_400_000;
const inFlight = new Set<string>();
// A slow request may already have reached the server, so automatic resends are capped.
const MAX_ATTEMPTS = 3;

let retryTimer: ReturnType<typeof setTimeout> | undefined;
let retryDelay = 30_000;
/** Online but slow or unreachable: try queued work again later, backing off to 5 minutes. */
function scheduleRetry() {
  if (retryTimer) return;
  retryTimer = setTimeout(async () => {
    retryTimer = undefined;
    retryDelay = Math.min(retryDelay * 2, 300_000);
    if (state.online) await flushQueue();
  }, retryDelay);
}
async function flushQueue() {
  for (const i of state.insights.filter(x => x.status === 'queued')) await transmitInsight(i);
  await sync();
}

async function putInsight(i: Insight) {
  await (await dbPromise).put('insights', i);
  set({ insights: [i, ...state.insights.filter(x => x.id !== i.id)].sort((a, b) => b.at - a.at) });
  announce();
}

/** Re-checks the current policy at send time, so revoking consent also stops queued requests. */
async function transmitInsight(i: Insight) {
  if (inFlight.has(i.id)) return;
  inFlight.add(i.id);
  try {
    const d = evaluate(OPERATIONS.advice, true);
    const nowBlocked = i.built.packet.items.map(x => i.built.refs[x.ref].category)
      .filter(c => state.policy.blockedClasses.includes(`category:${c}`) || (['tobacco', 'alcohol', 'medical'].includes(c) && !state.share.shareSensitive.includes(c)));
    const stale = Date.now() - i.at > QUEUE_TTL;
    const withdrawn = !!i.standing && (state.advicePermission !== 'allowed' || state.askEveryTime);
    if (d.target === 'blocked' || nowBlocked.length || stale || withdrawn) {
      const why = withdrawn ? 'You withdrew permission before this was sent.' : stale ? 'The queued request expired after 7 days.' : nowBlocked.length ? `Sharing was revoked for: ${nowBlocked.join(', ')}.` : d.reason;
      await log('blocked', OPERATIONS.advice.label, why);
      await putInsight({ ...i, status: 'cancelled', error: why });
      return;
    }
    if (d.target === 'queue') { await record(d, 'Analysis request held'); return; }
    const res = await gateway.send<Advice & { source: { engine: 'claude' | 'rules'; label: string }; error?: string }>('POST', '/api/analyze', {
      purpose: `Server analysis (${engineText(state.engine).short})`, dataCategory: 'Rounded spending totals', transformation: 'Aggregated, rounded, pseudonymised insight packet',
      reason: d.reason, consent: i.standing ? 'Your standing permission for advice (revocable)' : `Approved by you on ${new Date(i.at).toLocaleString()}`, timeoutMs: 90_000, decision: d, approved: !i.standing,
    }, i.built.packet);
    if (res.status !== 200) throw new Error(res.data?.error ?? `Server returned ${res.status}`);
    const advice = validateAdvice(res.data, i.built.packet);
    await putInsight({ ...i, status: 'done', advice, source: res.data.source, error: undefined, sentAt: Date.now() });
    retryDelay = 30_000;
    await log('remote', OPERATIONS.advice.label, res.data.source.label);
  } catch (e) {
    // A slow or failed network keeps it queued; a server refusal is final until the user retries.
    const attempts = (i.attempts ?? 0) + 1;
    if (e instanceof NetworkError && attempts < MAX_ATTEMPTS) {
      await log('queued', OPERATIONS.advice.label, `${e.message}. Will retry (attempt ${attempts} of ${MAX_ATTEMPTS}).`);
      await putInsight({ ...i, status: 'queued', attempts, error: `${e.message}. Retrying automatically.` });
      scheduleRetry();
    } else await putInsight({ ...i, status: 'failed', error: e instanceof Error ? e.message : 'Failed' });
  } finally { inFlight.delete(i.id); }
}

export async function approveInsight(built: Built, rawBytes?: number) {
  await log('share-request', OPERATIONS.advice.label, `Approved ${built.packet.items.length} aggregated item(s)`);
  const i: Insight = { id: built.packet.requestId, at: Date.now(), status: 'queued', built, standing: !state.askEveryTime, rawBytes };
  await putInsight(i);
  await transmitInsight(i);
  return i.id;
}
export async function denyInsight(built: Built, advice: Advice) {
  await log('share-request', OPERATIONS.advice.label, 'Asked to share');
  await log('denied', OPERATIONS.advice.label, 'You declined. Nothing was transmitted; analysed on the device instead.');
  await putInsight({ id: built.packet.requestId, at: Date.now(), status: 'done', built, advice, source: { engine: 'device', label: 'On-device rules. Nothing was transmitted.' } });
}
/** Advice without asking anyone: permission is off, or policy blocks sending. */
export async function adviseLocally(built: Built, advice: Advice) {
  await log('local', OPERATIONS.advice.label, 'Server advice is not permitted, so this was worked out on the device.');
  await putInsight({ id: built.packet.requestId, at: Date.now(), status: 'done', built, advice, source: { engine: 'device', label: 'On-device rules. Nothing was transmitted.' } });
}
export const retryInsight = (i: Insight) => transmitInsight({ ...i, status: 'queued', error: undefined, attempts: 0 });
export async function cancelInsight(i: Insight) { await putInsight({ ...i, status: 'cancelled', error: 'Cancelled by you' }); }

// ---------- account, keys, sync ----------

const authMeta = { dataCategory: 'Account credentials', transformation: 'None (the password is hashed by the server)', reason: 'Authentication requires the server', consent: 'You submitted the form' };

export async function signIn(email: string, password: string, register: boolean) {
  const d = evaluate(OPERATIONS.auth);
  if (d.target !== 'remote') { await record(d, 'Sign-in not sent'); throw new Error(d.reason); }
  const res = await gateway.send<{ token: string; userId: number; error?: string }>('POST', register ? '/api/register' : '/api/login', { purpose: register ? 'Create account' : 'Sign in', ...authMeta, decision: d }, { email, password });
  if (res.status >= 300) throw new Error(res.data?.error ?? 'Sign in failed');
  if (state.session?.userId !== res.data.userId) { await setting('syncBase', {}); await setting('syncVersion', 0); await setting('syncedHash', ''); await setting('vaultKey', null); }
  await setting('session', { token: res.data.token, userId: res.data.userId, email });
  await record(d, register ? 'Created account' : 'Signed in');
}
export async function signOut() {
  const d = evaluate(OPERATIONS.auth);
  if (state.session && d.target !== 'remote') await record(d, 'Signed out on this device only');
  else if (state.session) await gateway.send('POST', '/api/logout', { purpose: 'Sign out', decision: d, ...authMeta, dataCategory: 'Session token', transformation: 'None' }, {}, state.session.token).catch(() => {});
  await setting('session', null);
  await setting('vaultKey', null);
}

const vaultMeta = { dataCategory: 'Encrypted vault', transformation: 'AES-256-GCM on this device', reason: OPERATIONS.backup.remote!.benefit, consent: 'Standing consent for backup (revocable)', timeoutMs: 30_000 };
const aad = (userId: number) => `data-shadow:vault:${userId}`;
type Vault = ReturnType<typeof vaultContents>;

/** Verifies the key against any existing backup before storing it, then merges. */
export async function enableBackup(recoveryKey: string) {
  const s = state.session;
  if (!s) throw new Error('Sign in first.');
  const d = evaluate(OPERATIONS.backup);
  if (d.target !== 'remote') { await record(d, 'Backup not started'); throw new Error(d.reason); }
  const key = await deriveVaultKey(recoveryKey);
  const res = await gateway.send<{ version: number; envelope: Envelope | null }>('GET', '/api/vault', { purpose: 'Check for backup', ...vaultMeta, decision: d, approved: true }, undefined, s.token);
  if (res.status !== 200) throw new Error('Could not reach your backup.');
  if (res.data.envelope) {
    try { await open(key, res.data.envelope, aad(s.userId)); }
    catch { throw new Error('That recovery key cannot decrypt the existing backup.'); }
  }
  await setting('vaultKey', key);
  if (!state.policy.standingConsents.includes(OPERATIONS.backup.id)) await setPolicy({ ...state.policy, standingConsents: [...state.policy.standingConsents, OPERATIONS.backup.id] });
  await sync();
}

export async function sync() {
  await navigator.locks.request('data-shadow-sync', async () => {
    const { session, vaultKey } = state;
    if (!session || !vaultKey) return;
    const d = evaluate(OPERATIONS.backup);
    if (d.target !== 'remote' || d.needsApproval) {
      const why = d.target === 'remote' || (d.target === 'queue' && d.needsApproval) ? { ...d, target: 'blocked' as const, reason: 'Standing consent for backup is off.' } : d;
      await record(why, 'Backup sync not sent');
      return;
    }
    set({ syncing: true, syncError: null });
    try {
      for (let attempt = 0; attempt < 3; attempt++) {
        const got = await gateway.send<{ version: number; envelope: Envelope | null }>('GET', '/api/vault', { purpose: 'Fetch encrypted backup', ...vaultMeta, decision: d }, undefined, session.token);
        if (got.status === 401) throw new Error('Your session expired. Sign in again.');
        if (got.status !== 200) throw new Error('Could not fetch the backup.');
        let remoteHash = got.data.version === state.syncVersion ? state.syncedHash : '';
        if (got.data.envelope && got.data.version !== state.syncVersion) {
          const remote = await open<Vault>(vaultKey, got.data.envelope, aad(session.userId));
          const t = mergeRecords(state.transactions, remote.transactions, state.syncBase);
          const c = mergeRecords(state.categories.filter(x => x.custom), remote.categories, state.syncBase);
          const db = await dbPromise;
          for (const r of t.records) await db.put('transactions', r);
          for (const r of c.records) await db.put('categories', r);
          set({ transactions: t.records, categories: [...BUILTIN_CATEGORIES, ...c.records] });
          await setting('budgets', { ...remote.budgets, ...state.budgets });
          remoteHash = fingerprint({ transactions: byId(remote.transactions), categories: byId(remote.categories), budgets: remote.budgets });
          if (t.conflicts.length || c.conflicts.length) await setting('conflicts', [...t.conflicts, ...c.conflicts, ...state.conflicts]);
        }
        const contents = vaultContents();
        const hash = fingerprint(contents);
        let version = got.data.version;
        if (!got.data.envelope || hash !== remoteHash) {
          const put = await gateway.send<{ version: number }>('PUT', '/api/vault', { purpose: 'Upload encrypted backup', ...vaultMeta, decision: d },
            { baseVersion: version, envelope: await seal(vaultKey, contents, aad(session.userId)) }, session.token);
          if (put.status === 409) continue;
          if (put.status !== 200) throw new Error('Upload failed.');
          version = put.data.version;
          await log('remote', OPERATIONS.backup.label, `Uploaded ciphertext, version ${version}`);
        }
        await setting('syncBase', Object.fromEntries([...contents.transactions, ...contents.categories].map(r => [r.id, fingerprint(r)])));
        await setting('syncVersion', version);
        await setting('syncedHash', hash);
        await setting('lastSync', Date.now());
        announce();
        return;
      }
      throw new Error('Another device kept saving. Try again.');
    } catch (e) {
      if (e instanceof NetworkError) {
        await log('queued', OPERATIONS.backup.label, `${e.message}. Changes are kept and will retry.`);
        scheduleRetry();
      }
      set({ syncError: e instanceof NetworkError ? 'Server slow or unreachable. Changes are kept and will sync later.' : (e as Error).message });
    } finally { set({ syncing: false }); }
  });
}

let timer: ReturnType<typeof setTimeout> | undefined;
function scheduleSync() { clearTimeout(timer); timer = setTimeout(() => void sync(), 1500); }

export async function resolveConflict(c: Conflict<Transaction | Category>, useOther: boolean) {
  await setting('conflicts', state.conflicts.filter(x => x !== c));
  if (!useOther) return;
  const other = { ...c.discarded, updatedAt: Date.now() };
  if ('amount' in other) await saveTransactions([other], 'Restored other version of');
  else await saveCategory(other);
}

// ---------- optional statistics ----------

export const STAT_CATEGORIES = ['groceries', 'dining', 'transport', 'entertainment'];
export const STAT = { epsilon: 1, clip: 10000 };
export function previewStats() {
  const month = months(state.transactions).at(-1);
  const spent = byCategory(state.transactions, month);
  return { month: month ?? null, noisy: laplaceReport(STAT_CATEGORIES.map(c => spent[c] ?? 0), STAT.clip, STAT.epsilon) };
}
export async function sendStats(month: string, values: number[]) {
  const d = evaluate(OPERATIONS.stats);
  if (d.target !== 'remote') { await record(d, 'Statistics not sent'); throw new Error(d.reason); }
  if (state.statsSentFor === month) throw new Error('Already contributed for this month. Repeating would weaken the privacy guarantee.');
  const res = await gateway.send('POST', '/api/stats', { purpose: 'Community statistics', dataCategory: 'Noised statistics', transformation: `Laplace noise, ε=${STAT.epsilon}, clipped to ₹${STAT.clip}`, reason: d.reason, consent: 'You approved this report', decision: d, approved: true }, { values });
  if (res.status !== 200) throw new Error('Server rejected the report.');
  await setting('statsSentFor', month);
  await log('remote', OPERATIONS.stats.label, 'Sent one noisy report');
}

export async function fetchAverages() {
  const d = evaluate(OPERATIONS.readStats);
  if (d.target !== 'remote') { await record(d, 'Averages not requested'); throw new Error(d.reason); }
  const res = await gateway.send<{ minimumReports: number; categories: { category: string; reports: number; mean: number }[] }>('GET', '/api/stats',
    { purpose: 'Read community averages', dataCategory: 'Public information', transformation: 'None (no user data sent)', reason: d.reason, consent: 'You asked for it', decision: d });
  if (res.status !== 200) throw new Error('Could not read averages.');
  await record(d, 'Read community averages');
  return res.data;
}

export async function wipeDevice() {
  const db = await dbPromise;
  for (const s of ['transactions', 'categories', 'insights', 'transmissions', 'ledger', 'settings'] as const) await db.clear(s);
  announce();
  location.reload();
}

async function reconnect() {
  set({ online: true });
  retryDelay = 30_000;
  await refreshEngine();
  await flushQueue();
}

export async function start() {
  channel.onmessage = () => void load();
  addEventListener('online', () => void reconnect());
  addEventListener('offline', () => set({ online: false }));
  await load();
  if (state.online) await reconnect();
}
