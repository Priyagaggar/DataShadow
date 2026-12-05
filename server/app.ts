// API server: authentication, ciphertext storage with optimistic concurrency, validated AI analysis,
// noisy statistics. Request bodies are never logged.
import express, { type Request, type Response, type NextFunction } from 'express';
import { randomBytes, scrypt, timingSafeEqual, createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { validatePacket } from '../src/finance/insight.ts';
import { createAnalyst, type Analyst } from './ai.ts';
import { sqliteStore, type Store } from './store.ts';

const scryptAsync = promisify(scrypt) as (p: string, s: Buffer, n: number) => Promise<Buffer>;
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
export const STAT_CATEGORIES = ['groceries', 'dining', 'transport', 'entertainment'];
const SESSION_MS = 7 * 86_400_000;

export interface Options { dbPath?: string; store?: Store; analyst?: Analyst; staticDir?: string }

export function createApp(options: Options = {}) {
  const local = options.store ? null : sqliteStore(options.dbPath);
  const store = options.store ?? local!;
  const analyst = options.analyst ?? createAnalyst();
  const app = express();
  app.disable('x-powered-by');
  // Behind one reverse proxy, rate limits must see the visitor's address rather than the proxy's.
  if (process.env.TRUST_PROXY === '1') app.set('trust proxy', 1);

  app.use((_req, res, next) => {
    res.set({
      'content-security-policy': "default-src 'self'; connect-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
    });
    next();
  });
  app.use('/api', (_req, res, next) => { res.set('cache-control', 'no-store'); next(); });
  app.use(express.json({ limit: '3mb' }));

  const hits = new Map<string, { count: number; reset: number }>();
  const limit = (name: string, max: number, windowMs = 60_000) => (req: Request, res: Response, next: NextFunction) => {
    const key = `${name}:${res.locals.userId ?? req.ip}`;
    const now = Date.now();
    let h = hits.get(key);
    if (!h || h.reset < now) hits.set(key, h = { count: 0, reset: now + windowMs });
    if (++h.count > max) return void res.status(429).json({ error: 'Too many requests, try again shortly.' });
    next();
  };

  const auth = async (req: Request, res: Response, next: NextFunction) => {
    const token = req.get('authorization')?.replace(/^Bearer /, '') ?? '';
    const userId = await store.sessionUser(sha(token), Date.now());
    if (userId === undefined) return void res.status(401).json({ error: 'Sign in required.' });
    res.locals.userId = userId;
    next();
  };

  const openSession = async (userId: number) => {
    const token = randomBytes(32).toString('hex');
    await store.createSession(sha(token), userId, Date.now() + SESSION_MS);
    return token;
  };
  const credentials = (b: unknown) => {
    const { email, password } = (b ?? {}) as Record<string, unknown>;
    if (typeof email !== 'string' || !/^\S+@\S+\.\S+$/.test(email) || email.length > 200) return null;
    if (typeof password !== 'string' || password.length < 8 || password.length > 200) return null;
    return { email: email.toLowerCase(), password };
  };

  app.get('/api/health', (_req, res) => { res.json({ ok: true, ai: analyst.info }); });

  app.post('/api/register', limit('auth', 10), async (req, res) => {
    const c = credentials(req.body);
    if (!c) return void res.status(400).json({ error: 'Enter a valid email and a password of at least 8 characters.' });
    const salt = randomBytes(16);
    const hash = await scryptAsync(c.password, salt, 64);
    const userId = await store.createUser(c.email, salt, hash);
    if (userId === null) return void res.status(409).json({ error: 'That email is already registered.' });
    res.status(201).json({ token: await openSession(userId), userId });
  });

  app.post('/api/login', limit('auth', 10), async (req, res) => {
    const c = credentials(req.body);
    const user = c ? await store.findUser(c.email) : undefined;
    // Hash even for unknown accounts so timing does not reveal which emails exist.
    const hash = await scryptAsync(c?.password ?? 'x', user ? Buffer.from(user.salt) : Buffer.alloc(16), 64);
    if (!user || !timingSafeEqual(hash, user.hash)) return void res.status(401).json({ error: 'Wrong email or password.' });
    res.json({ token: await openSession(user.id), userId: user.id });
  });

  app.post('/api/logout', auth, async (req, res) => {
    await store.deleteSession(sha(req.get('authorization')!.replace(/^Bearer /, '')));
    res.json({ ok: true });
  });

  // Returned to its owner only. This is literally everything the server holds for the vault.
  app.get('/api/vault', auth, async (_req, res) => {
    const row = await store.getVault(res.locals.userId);
    res.json(row ? { version: row.version, envelope: { v: 1, iv: row.iv, data: row.data }, updated: row.updated } : { version: 0, envelope: null });
  });

  app.put('/api/vault', auth, limit('vault', 60), async (req, res) => {
    const { baseVersion, envelope } = req.body ?? {};
    const b64 = /^[A-Za-z0-9+/]+=*$/;
    const ok = Number.isInteger(baseVersion) && envelope && Object.keys(req.body).length === 2 && Object.keys(envelope).length === 3
      && envelope.v === 1 && typeof envelope.iv === 'string' && b64.test(envelope.iv) && typeof envelope.data === 'string' && b64.test(envelope.data);
    if (!ok) return void res.status(400).json({ error: 'Only an encrypted envelope is accepted.' });
    if (!await store.putVault(res.locals.userId, baseVersion, envelope.iv, envelope.data, Date.now())) {
      return void res.status(409).json({ error: 'Another device saved first.', version: (await store.getVault(res.locals.userId))?.version ?? 0 });
    }
    res.json({ version: baseVersion + 1 });
  });

  app.delete('/api/vault', auth, async (_req, res) => {
    await store.deleteVault(res.locals.userId);
    res.json({ ok: true });
  });

  // No account needed: an insight request is deliberately not tied to an identity. Nothing is stored.
  app.post('/api/analyze', limit('analyze', 10), async (req, res) => {
    if (!validatePacket(req.body)) return void res.status(400).json({ error: 'Rejected: not a valid insight packet. Raw records and extra fields are not accepted.' });
    try { res.json(await analyst.analyze(req.body)); }
    catch (e) {
      console.error('analysis failed:', e instanceof Error ? e.name : 'unknown'); // name only, never the payload
      res.status(502).json({ error: e instanceof Error && e.name === 'AnalystError' ? e.message : 'The AI service is unavailable. Try again, or use the local analysis.' });
    }
  });

  // Reports are stored without any account reference.
  app.post('/api/stats', limit('stats', 5), async (req, res) => {
    const values = req.body?.values;
    if (!Array.isArray(values) || values.length !== STAT_CATEGORIES.length || !values.every(v => Number.isFinite(v) && Math.abs(v) < 1e8)) {
      return void res.status(400).json({ error: 'Invalid report.' });
    }
    await store.addStats(values.map((v: number, i: number) => [STAT_CATEGORIES[i], v] as [string, number]));
    res.json({ ok: true });
  });

  app.get('/api/stats', async (_req, res) => {
    const rows = await store.stats();
    // Small groups are suppressed.
    res.json({ minimumReports: 20, categories: rows.filter(r => r.reports >= 20).map(r => ({ category: r.category, reports: r.reports, mean: Math.max(0, Math.round(r.mean)) })) });
  });

  app.use('/api', (_req, res) => { res.status(404).json({ error: 'Not found' }); });

  const dist = options.staticDir ?? resolve(import.meta.dirname, '../dist');
  if (existsSync(join(dist, 'index.html'))) {
    app.use(express.static(dist));
    app.use((req, res, next) => req.method === 'GET' ? res.sendFile(join(dist, 'index.html')) : next());
  }

  app.use((_err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const status = (_err as { status?: number }).status;
    if (status && status < 500) return void res.status(status).json({ error: 'Bad request' });
    console.error('request failed:', _err instanceof Error ? _err.name : 'unknown'); // name only, never the payload
    res.status(500).json({ error: 'The server could not complete that.' });
  });
  return { app, store, db: local?.db };
}
