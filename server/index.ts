import { mkdirSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createApp } from './app.ts';
import { postgresStore } from './store.ts';

const root = resolve(import.meta.dirname, '..');
if (existsSync(join(root, '.env'))) process.loadEnvFile(join(root, '.env'));
const dataDir = process.env.DATA_DIR ?? join(root, 'data');
mkdirSync(dataDir, { recursive: true });

const port = Number(process.env.PORT ?? 8787);
// Loopback by default. Put TLS in front before exposing this anywhere else.
const store = process.env.DATABASE_URL ? await postgresStore(process.env.DATABASE_URL) : undefined;
createApp({ store, dbPath: join(dataDir, 'shadow.db') }).app.listen(port, process.env.HOST ?? '127.0.0.1', () => {
  console.log(`DataShadow server on http://localhost:${port} (${store ? 'Postgres' : 'SQLite'})`);
});
