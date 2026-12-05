import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import { createApp } from '../server/app.ts';
import { postgresStore } from '../server/store.ts';
import { createAnalyst } from '../server/ai.ts';
import { BUILTIN_CATEGORIES as cats } from '../src/finance/model.ts';
import { buildPacket, DEFAULT_SHARE } from '../src/finance/insight.ts';
import { demoTransactions } from '../src/finance/data.ts';
import { deriveVaultKey, generateRecoveryKey, seal } from '../src/privacy-engine/index.ts';

// Set TEST_DATABASE_URL to run these against Postgres (an empty database: statistics are counted).
const store = process.env.TEST_DATABASE_URL ? await postgresStore(process.env.TEST_DATABASE_URL) : undefined;
const { app, store: used } = createApp({ analyst: createAnalyst({}), store });
let server: Server, base: string;
before(async () => { server = app.listen(0, '127.0.0.1'); await new Promise(r => server.once('listening', r)); base = `http://127.0.0.1:${(server.address() as { port: number }).port}`; });
after(async () => { server.close(); await used.close(); });

const call = async (method: string, path: string, body?: unknown, token?: string) => {
  const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, data: await res.json() as any };
};

test('vault holds only ciphertext, enforces ownership and versions', async () => {
  assert.equal((await call('GET', '/api/vault')).status, 401);
  const a = (await call('POST', '/api/register', { email: 'a@example.com', password: 'password-one' })).data.token;
  const b = (await call('POST', '/api/register', { email: 'b@example.com', password: 'password-two' })).data.token;
  const envelope = await seal(await deriveVaultKey(generateRecoveryKey()), demoTransactions(cats), 'x');
  assert.equal((await call('PUT', '/api/vault', { baseVersion: 0, envelope }, a)).data.version, 1);
  assert.equal((await call('PUT', '/api/vault', { baseVersion: 0, envelope }, a)).status, 409);
  assert.equal((await call('PUT', '/api/vault', { baseVersion: 1, transactions: demoTransactions(cats) }, a)).status, 400);
  assert.equal((await call('GET', '/api/vault', undefined, b)).data.envelope, null);
  const userA = await used.findUser('a@example.com');
  const stored = JSON.stringify(await used.getVault(userA!.id)) + Buffer.from(envelope.data, 'base64').toString();
  assert.ok(!/Cigarette|Salary|House rent/.test(stored));
  assert.equal((await call('POST', '/api/login', { email: 'a@example.com', password: 'wrong-password' })).status, 401);
});

test('analysis accepts only insight packets and labels the engine honestly', async () => {
  const { packet } = buildPacket(demoTransactions(cats), cats, 'savings', DEFAULT_SHARE);
  const ok = await call('POST', '/api/analyze', packet);
  assert.equal(ok.status, 200);
  assert.equal(ok.data.source.engine, 'rules');
  assert.match(ok.data.source.label, /No AI model/);
  assert.equal((await call('POST', '/api/analyze', demoTransactions(cats))).status, 400);
  assert.equal((await call('POST', '/api/analyze', { ...packet, note: 'free text' })).status, 400);
});

test('statistics suppress small groups and rate limits apply', async () => {
  assert.equal((await call('POST', '/api/stats', { values: [1, 2, 3, 4] })).status, 200);
  assert.deepEqual((await call('GET', '/api/stats')).data.categories, []);
  let last = 0;
  for (let i = 0; i < 12; i++) last = (await call('POST', '/api/stats', { values: [1, 2, 3, 4] })).status;
  assert.equal(last, 429);
});

test('only one of two simultaneous saves wins', async () => {
  const token = (await call('POST', '/api/register', { email: 'c@example.com', password: 'password-three' })).data.token;
  assert.equal((await call('POST', '/api/register', { email: 'c@example.com', password: 'password-three' })).status, 409);
  const envelope = { v: 1, iv: 'AAAA', data: 'AAAA' };
  for (const baseVersion of [0, 1]) {
    const both = await Promise.all([1, 2].map(() => call('PUT', '/api/vault', { baseVersion, envelope }, token)));
    assert.deepEqual(both.map(r => r.status).sort(), [200, 409]);
  }
});
