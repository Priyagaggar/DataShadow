import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { decide, DEFAULT_POLICY, Level, laplaceReport, mergeRecords, fingerprint, generateRecoveryKey, deriveVaultKey, seal, open, coarsen, runLocal, Gateway, NetworkError, NotPermittedError } from '../src/privacy-engine/index.ts';
import { BUILTIN_CATEGORIES as cats, OPERATIONS, buildClassifier, categorize } from '../src/finance/model.ts';
import { recurring, totals } from '../src/finance/analytics.ts';
import { buildPacket, validatePacket, validateAdvice, rulesAdvice, DEFAULT_SHARE } from '../src/finance/insight.ts';
import { savingsEstimate, goalProgress } from '../src/finance/savings.ts';
import { merchantKey, learned, categorizeWith, similarTo } from '../src/finance/learning.ts';
import { transformVisit, decideCare, healthClassifier } from '../src/health-example/adapter.ts';
import { demoTransactions } from '../src/finance/data.ts';
import { readStatement, toTransactions, withoutDuplicates, parseDate } from '../src/finance/statement.ts';

const cigarettes = ['2026-12-01', '2026-12-08', '2026-12-15', '2026-12-22'].map((date, i) => ({
  id: `c${i}`, date, description: 'Cigarette purchase', amount: 100, type: 'expense' as const, category: categorize('Cigarette purchase', cats), updatedAt: 1,
}));

test('classification and the weekly tobacco pattern', () => {
  assert.equal(cigarettes[0].category, 'tobacco');
  const [p] = recurring(cigarettes);
  assert.deepEqual([p.cadence, p.average, p.monthly, p.perMonth], ['weekly', 100, 400, 4]);
  assert.equal(totals(cigarettes).expense, 400);
  assert.equal(buildClassifier(cats).maxLevel(['category:medical']), Level.HIGHLY_SENSITIVE);
  assert.equal(buildClassifier(cats).maxLevel(['never-defined']), Level.HIGHLY_SENSITIVE);
});

test('decision engine: local first, consent, offline, policy', () => {
  const c = buildClassifier(cats);
  const run = (wantRemote: boolean, online = true, policy = DEFAULT_POLICY) => decide(OPERATIONS.advice, c, policy, { online, wantRemote });
  assert.equal(run(false).target, 'local');
  assert.equal(run(true).target, 'remote');
  assert.equal(run(true).needsApproval, true);
  assert.equal(run(true, false).target, 'queue');
  assert.equal(run(true, true, { ...DEFAULT_POLICY, allowRemote: false }).target, 'blocked');
  assert.equal(run(true, true, { ...DEFAULT_POLICY, maxRemoteLevel: Level.PERSONAL }).target, 'blocked');
  assert.equal(decide(OPERATIONS.totals, c, DEFAULT_POLICY, { online: true, wantRemote: true }).target, 'local');
  assert.equal(run(true).trace.length, 7);
});

test('packet carries no raw records and respects withholding', () => {
  const txs = [...demoTransactions(cats), ...cigarettes];
  const built = buildPacket(txs, cats, 'savings', DEFAULT_SHARE);
  const wire = JSON.stringify(built.packet);
  assert.ok(validatePacket(built.packet));
  for (const secret of ['Cigarette purchase', 'Apollo', 'Zomato', '2026-', 'medical', txs[0].id]) assert.ok(!wire.includes(secret), secret);
  assert.ok(built.withheldCategories.includes('Medical'));
  assert.equal(built.packet.monthlyIncome, null);
  assert.ok(!wire.includes('Salary'));
  assert.ok(!buildPacket(txs, cats, 'savings', DEFAULT_SHARE, ['category:tobacco']).packet.items.some(i => i.category === 'tobacco'));
});

test('custom category names are pseudonymised and validator rejects extras', () => {
  const custom = { id: 'u-1', name: 'Secret clinic', keywords: [], sensitivity: Level.SENSITIVE, custom: true, updatedAt: 1 };
  const txs = [{ ...cigarettes[0], category: 'u-1' }];
  const built = buildPacket(txs, [...cats, custom], 'savings', { ...DEFAULT_SHARE, shareSensitive: ['u-1'] });
  assert.equal(built.packet.items[0].category, 'custom-1');
  assert.ok(!JSON.stringify(built.packet).includes('Secret'));
  assert.ok(!validatePacket({ ...built.packet, transactions: txs }));
  assert.ok(!validatePacket({ ...built.packet, items: [{ ...built.packet.items[0], category: 'Secret clinic' }] }));
});

test('server responses are validated', () => {
  const { packet } = buildPacket(cigarettes, cats, 'habits', DEFAULT_SHARE);
  assert.equal(validateAdvice(rulesAdvice(packet), packet).recommendations[0].ref, 'p1');
  const bad = { ref: 'p9', title: 't', detail: 'd', monthlySaving: 1, priority: 'low' };
  assert.equal(validateAdvice({ summary: 's', recommendations: [bad, { ...bad, ref: 'p1', monthlySaving: 1e9 }] }, packet).recommendations.length, 0);
  assert.throws(() => validateAdvice({ nope: 1 }, packet));
});

test('encryption: only the right key and owner can open', async () => {
  const key = await deriveVaultKey(generateRecoveryKey());
  const env = await seal(key, { note: 'Cigarette purchase' }, 'user:1');
  assert.ok(!Buffer.from(env.data, 'base64').toString().includes('Cigarette'));
  assert.deepEqual(await open(key, env, 'user:1'), { note: 'Cigarette purchase' });
  await assert.rejects(open(await deriveVaultKey(generateRecoveryKey()), env, 'user:1'));
  await assert.rejects(open(key, env, 'user:2'));
});

test('three-way merge', () => {
  const r = (v: string, updatedAt: number) => ({ id: 'a', v, updatedAt });
  const base = { a: fingerprint(r('old', 1)) };
  assert.equal(mergeRecords([r('old', 1)], [r('new', 2)], base).records[0].v, 'new');
  assert.equal(mergeRecords([r('mine', 3)], [r('old', 1)], base).conflicts.length, 0);
  const both = mergeRecords([r('mine', 3)], [r('theirs', 2)], base);
  assert.deepEqual([both.records[0].v, both.conflicts.length], ['mine', 1]);
});

test('noise, coarsening and CSV', () => {
  assert.deepEqual(laplaceReport([50, 99999], 1000, 1, () => 0.5), [50, 1000]);
  assert.equal(coarsen(20, 100), 100);
  const csv = toTransactions(readStatement('date,description,amount\n2026-12-01,"Beer, cold",250\n2026-02-31,x,5\n'), cats);
  assert.deepEqual([csv.transactions.length, csv.transactions[0].category, csv.errors.length], [1, 'alcohol', 1]);
});

test('executor refuses to run non-local operations', () => {
  const c = buildClassifier(cats);
  const d = (op: typeof OPERATIONS.totals) => decide(op, c, DEFAULT_POLICY, { online: true });
  assert.equal(runLocal(d(OPERATIONS.totals), () => 5).value, 5);
  assert.throws(() => runLocal(d(OPERATIONS.backup), () => 5));
});

test('gateway times out a slow server and records it', async () => {
  const events: string[] = [];
  const slow = ((_u: string, init: RequestInit) => new Promise((_r, reject) => init.signal!.addEventListener('abort', () => reject(new Error('aborted'))))) as unknown as typeof fetch;
  const g = new Gateway(e => { events.push(String(e.status)); }, slow);
  const meta = { purpose: 'p', dataCategory: 'd', transformation: 't', reason: 'r', consent: 'c', timeoutMs: 20, decision: decide(OPERATIONS.backup, buildClassifier(cats), DEFAULT_POLICY, { online: true }), approved: true };
  await assert.rejects(g.send('POST', '/x', meta, {}), NetworkError);
  assert.deepEqual(events, ['pending', 'timeout']);
});

const read = (text: string) => toTransactions(readStatement(text), cats);
const brief = (r: ReturnType<typeof read>) => r.transactions.map(t => [t.date, t.type, t.amount]);

test('statements: preamble, bank column names, CR/DR', () => {
  const r = read('Account holder,Test User\nAccount number,000000000000\nIFSC,DEMO0000000\n\nDate,Remarks,Amount,Balance,Type\n2026-11-01,Salary,55000,73500,CR\n2026-11-02,UPI Cigarette shop,120,73380,DR\n');
  assert.deepEqual(brief(r), [['2026-11-01', 'income', 55000], ['2026-11-02', 'expense', 120]]);
  assert.ok(!JSON.stringify(r.transactions).includes('000000000000'));
});

test('statements: debit/credit columns, local date styles, other delimiters, signs', () => {
  assert.deepEqual(brief(read('Txn Date;Narration;Withdrawal Amt. (INR);Deposit Amt. (INR);Closing Balance\n05/11/2026;Rent;"14,000.00";;100\n06-Nov-26;Interest;;212.50;312\n;Total;14000;212;\n')),
    [['2026-11-05', 'expense', 14000], ['2026-11-06', 'income', 212.5]]);
  assert.deepEqual(brief(read('Date,Particulars,Amount\n11/25/2026,a,-10\n11/26/2026,b,20\n')), [['2026-11-25', 'expense', 10], ['2026-11-26', 'income', 20]]);
  assert.deepEqual(brief(read('Date,Details,Amount\n01/11/2026,a,500.00 Cr\n')), [['2026-11-01', 'income', 500]]);
  assert.equal(parseDate('31/02/2026'), null);
  assert.match(read('date,description,amount\n2026-11-01,x,5\n').assumption!, /treated as expenses/);
});

test('statements: unknown columns need mapping; duplicates and binary files', () => {
  const st = readStatement('Kab,Kya,Kitna\n2026-11-01,Chai,20\n');
  assert.equal(toTransactions(st, cats).transactions.length, 0);
  const mapped = toTransactions({ ...st, mapping: { ...st.mapping, date: 0, description: 1, amount: 2 } }, cats).transactions;
  assert.equal(mapped.length, 1);
  assert.equal(withoutDuplicates(mapped, mapped).skipped, 1);
  assert.equal(withoutDuplicates([...mapped, ...mapped], mapped).fresh.length, 1);
  assert.throws(() => readStatement('%PDF-1.7 ...'), /not a CSV/);
});

test('gateway sends nothing without permission from the engine', async () => {
  let calls = 0;
  const g = new Gateway(() => {}, (async () => { calls++; return new Response('{}'); }) as typeof fetch);
  const c = buildClassifier(cats);
  const send = (decision: ReturnType<typeof decide>, approved?: boolean) =>
    g.send('POST', '/x', { purpose: 'p', dataCategory: 'd', transformation: 't', reason: 'r', consent: 'c', decision, approved }, {});
  const advice = (policy = DEFAULT_POLICY, online = true) => decide(OPERATIONS.advice, c, policy, { online, wantRemote: true });
  await assert.rejects(send(decide(OPERATIONS.totals, c, DEFAULT_POLICY, { online: true }), true), NotPermittedError);
  await assert.rejects(send(advice({ ...DEFAULT_POLICY, allowRemote: false }), true), NotPermittedError);
  await assert.rejects(send(advice(DEFAULT_POLICY, false), true), NotPermittedError);
  await assert.rejects(send(advice()), NotPermittedError);
  assert.equal(calls, 0);
  await send(advice(), true);
  assert.equal(calls, 1);
});

test('no application code reaches the network except through the gateway', () => {
  const offenders = (readdirSync('src', { recursive: true }) as string[])
    .filter(file => /\.tsx?$/.test(file) && !file.endsWith('gateway.ts'))
    .flatMap(file => readFileSync(join('src', file), 'utf8').split('\n')
      .filter(line => /\bfetch\s*\(|XMLHttpRequest|sendBeacon|WebSocket|EventSource/.test(line))
      // The one exception: a status check that carries no user data.
      .filter(line => !line.includes("fetch('/api/health'"))
      .map(line => file + ': ' + line.trim()));
  assert.deepEqual(offenders, []);
});

test('the engine works for a second domain', () => {
  const visit = { name: 'Test Patient', age: 43, diagnosis: 'Type 2 diabetes', notes: 'private note' };
  assert.deepEqual(transformVisit(visit), { ageBand: '40-49', symptomGroup: 'metabolic' });
  assert.equal(healthClassifier().classify(visit)[0].level, Level.HIGHLY_SENSITIVE);
  assert.deepEqual([decideCare(true).target, decideCare(true).needsApproval, decideCare(false).target], ['remote', true, 'queue']);
  assert.ok(!readFileSync('src/health-example/adapter.ts', 'utf8').includes("../finance"));
});

test('savings estimate and goal', () => {
  const salary = { ...cigarettes[0], id: 's', description: 'Salary', amount: 1000, type: 'income' as const, category: 'salary' };
  const txs = [...cigarettes, salary];
  assert.deepEqual([savingsEstimate(txs, cats).monthly, savingsEstimate(txs, cats).yearly], [200, 2400]);
  const short = goalProgress(txs, cats, 700);
  assert.deepEqual([short.saved, short.gap, short.enough, short.pct], [600, 100, true, 86]);
  assert.equal(goalProgress(txs, cats, 5000).enough, false);
  assert.equal(goalProgress(txs, cats, 500).gap, 0);
  const medical = { ...cigarettes[0], category: 'medical' };
  assert.equal(savingsEstimate([medical], cats).yearly, 0);
});

test('category corrections are remembered for the same merchant', () => {
  assert.equal(merchantKey('UPI/4821/Sharma Stores/x@bank'), merchantKey('Sharma Stores'));
  assert.equal(merchantKey('UPI 12345'), '');
  const base = { date: '2026-12-01', amount: 10, type: 'expense' as const, category: 'other', updatedAt: 1 };
  const a = { ...base, id: 'a', description: 'Sharma Stores', category: 'groceries', corrected: true };
  const b = { ...base, id: 'b', description: 'UPI/99/Sharma Stores' };
  assert.deepEqual(similarTo(a, [a, b]).map(t => t.id), ['b']);
  const memory = learned([a, b], cats);
  assert.equal(categorizeWith(memory, 'UPI Sharma Stores', 'expense', cats), 'groceries');
  assert.equal(categorizeWith(memory, 'Sharma Stores', 'income', cats), 'other');
  assert.equal(learned([{ ...a, deleted: true }], cats).size, 0);
  const imported = toTransactions(readStatement('Date,Description,Amount\n02/12/2026,SHARMA STORES,50'), cats, memory);
  assert.equal(imported.transactions[0].category, 'groceries');
});
