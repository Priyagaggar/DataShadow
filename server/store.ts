// Server storage. SQLite by default (nothing to install); Postgres when DATABASE_URL is set,
// so several server instances can share one database. Neither ever holds readable records.
import { DatabaseSync } from 'node:sqlite';

export interface User { id: number; salt: Uint8Array; hash: Uint8Array }
export interface Vault { version: number; iv: string; data: string; updated: number }
export interface StatRow { category: string; reports: number; mean: number }

export interface Store {
  /** Returns the new id, or null when the email is taken. */
  createUser(email: string, salt: Buffer, hash: Buffer): Promise<number | null>;
  findUser(email: string): Promise<User | undefined>;
  createSession(tokenHash: string, userId: number, expires: number): Promise<void>;
  sessionUser(tokenHash: string, now: number): Promise<number | undefined>;
  deleteSession(tokenHash: string): Promise<void>;
  getVault(userId: number): Promise<Vault | undefined>;
  /** Writes only if the stored version still equals baseVersion, in one statement. */
  putVault(userId: number, baseVersion: number, iv: string, data: string, updated: number): Promise<boolean>;
  deleteVault(userId: number): Promise<void>;
  addStats(rows: [category: string, value: number][]): Promise<void>;
  stats(): Promise<StatRow[]>;
  close(): Promise<void>;
}

export function sqliteStore(path = ':memory:'): Store & { db: DatabaseSync } {
  const db = new DatabaseSync(path);
  db.exec(`
    CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, email TEXT UNIQUE NOT NULL, salt BLOB NOT NULL, hash BLOB NOT NULL);
    CREATE TABLE IF NOT EXISTS sessions(token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL, expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS vaults(user_id INTEGER PRIMARY KEY, version INTEGER NOT NULL, iv TEXT NOT NULL, data TEXT NOT NULL, updated INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS stats(id INTEGER PRIMARY KEY, category TEXT NOT NULL, value REAL NOT NULL);
  `);
  return {
    db,
    async createUser(email, salt, hash) {
      const r = db.prepare('INSERT INTO users(email, salt, hash) VALUES (?, ?, ?) ON CONFLICT(email) DO NOTHING').run(email, salt, hash);
      return r.changes ? Number(r.lastInsertRowid) : null;
    },
    async findUser(email) { return db.prepare('SELECT id, salt, hash FROM users WHERE email = ?').get(email) as User | undefined; },
    async createSession(tokenHash, userId, expires) { db.prepare('INSERT INTO sessions VALUES (?, ?, ?)').run(tokenHash, userId, expires); },
    async sessionUser(tokenHash, now) {
      return (db.prepare('SELECT user_id FROM sessions WHERE token_hash = ? AND expires > ?').get(tokenHash, now) as { user_id: number } | undefined)?.user_id;
    },
    async deleteSession(tokenHash) { db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash); },
    async getVault(userId) { return db.prepare('SELECT version, iv, data, updated FROM vaults WHERE user_id = ?').get(userId) as Vault | undefined; },
    async putVault(userId, base, iv, data, updated) {
      const r = base === 0
        ? db.prepare('INSERT INTO vaults VALUES (?, 1, ?, ?, ?) ON CONFLICT(user_id) DO NOTHING').run(userId, iv, data, updated)
        : db.prepare('UPDATE vaults SET version = version + 1, iv = ?, data = ?, updated = ? WHERE user_id = ? AND version = ?').run(iv, data, updated, userId, base);
      return r.changes === 1;
    },
    async deleteVault(userId) { db.prepare('DELETE FROM vaults WHERE user_id = ?').run(userId); },
    async addStats(rows) {
      const insert = db.prepare('INSERT INTO stats(category, value) VALUES (?, ?)');
      for (const [c, v] of rows) insert.run(c, v);
    },
    async stats() { return db.prepare('SELECT category, COUNT(*) AS reports, AVG(value) AS mean FROM stats GROUP BY category').all() as unknown as StatRow[]; },
    async close() { db.close(); },
  };
}

export async function postgresStore(connectionString: string): Promise<Store> {
  const { default: pg } = await import('pg');
  const pool = new pg.Pool({ connectionString, max: 10, connectionTimeoutMillis: 10_000 });
  // An idle connection dropping must not crash the server. Log the type only.
  pool.on('error', e => console.error('database connection error:', e.name));
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users(id SERIAL PRIMARY KEY, email TEXT UNIQUE NOT NULL, salt BYTEA NOT NULL, hash BYTEA NOT NULL);
    CREATE TABLE IF NOT EXISTS sessions(token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL, expires BIGINT NOT NULL);
    CREATE TABLE IF NOT EXISTS vaults(user_id INTEGER PRIMARY KEY, version INTEGER NOT NULL, iv TEXT NOT NULL, data TEXT NOT NULL, updated BIGINT NOT NULL);
    CREATE TABLE IF NOT EXISTS stats(id SERIAL PRIMARY KEY, category TEXT NOT NULL, value DOUBLE PRECISION NOT NULL);
  `);
  const rows = async <T>(sql: string, values: unknown[] = []) => (await pool.query(sql, values)).rows as T[];
  const changed = async (sql: string, values: unknown[]) => (await pool.query(sql, values)).rowCount === 1;
  return {
    async createUser(email, salt, hash) {
      return (await rows<{ id: number }>('INSERT INTO users(email, salt, hash) VALUES ($1, $2, $3) ON CONFLICT(email) DO NOTHING RETURNING id', [email, salt, hash]))[0]?.id ?? null;
    },
    async findUser(email) { return (await rows<User>('SELECT id, salt, hash FROM users WHERE email = $1', [email]))[0]; },
    async createSession(t, userId, expires) { await pool.query('INSERT INTO sessions VALUES ($1, $2, $3)', [t, userId, expires]); },
    async sessionUser(t, now) { return (await rows<{ user_id: number }>('SELECT user_id FROM sessions WHERE token_hash = $1 AND expires > $2', [t, now]))[0]?.user_id; },
    async deleteSession(t) { await pool.query('DELETE FROM sessions WHERE token_hash = $1', [t]); },
    async getVault(userId) {
      const r = (await rows<Vault>('SELECT version, iv, data, updated FROM vaults WHERE user_id = $1', [userId]))[0];
      return r && { ...r, updated: Number(r.updated) }; // BIGINT arrives as text
    },
    async putVault(userId, base, iv, data, updated) {
      return base === 0
        ? changed('INSERT INTO vaults VALUES ($1, 1, $2, $3, $4) ON CONFLICT(user_id) DO NOTHING', [userId, iv, data, updated])
        : changed('UPDATE vaults SET version = version + 1, iv = $1, data = $2, updated = $3 WHERE user_id = $4 AND version = $5', [iv, data, updated, userId, base]);
    },
    async deleteVault(userId) { await pool.query('DELETE FROM vaults WHERE user_id = $1', [userId]); },
    async addStats(list) {
      await pool.query(`INSERT INTO stats(category, value) VALUES ${list.map((_, i) => `($${i * 2 + 1}, $${i * 2 + 2})`).join(', ')}`, list.flat());
    },
    async stats() { return rows<StatRow>('SELECT category, COUNT(*)::int AS reports, AVG(value)::float8 AS mean FROM stats GROUP BY category'); },
    close: () => pool.end(),
  };
}
