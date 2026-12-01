/**
 * Local PostgreSQL for development / demo — no Docker or system Postgres needed.
 *
 *   npm run db          (from backend/)   or   npm run db  (from repo root)
 *   npm run db:reset    wipes the data dir and re-seeds from database/init/*.sql
 *   npm run db:stop     stops a running local cluster
 *
 * Listens on 127.0.0.1:5433, user/password/db = nateat/nateat/nateat.
 * Matches backend/.env: DATABASE_URL=postgresql://nateat:nateat@localhost:5433/nateat
 */
import EmbeddedPostgres from 'embedded-postgres';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(__dirname, '../.local-db');
const INIT_DIR = path.resolve(__dirname, '../../database/init');
const PORT = Number(process.env.LOCAL_DB_PORT || 5433);
const DB_NAME = 'nateat';

// --stop: cleanly stop a running cluster (used by `npm run demo` on Ctrl+C,
// since Windows can't deliver SIGINT to a child process).
if (process.argv.includes('--stop')) {
  const { execFileSync } = await import('node:child_process');
  const plat = process.platform === 'win32' ? 'windows' : process.platform;
  const { pg_ctl } = await import(`@embedded-postgres/${plat}-${process.arch}`);
  try {
    execFileSync(pg_ctl, ['stop', '-D', DATA_DIR, '-m', 'fast', '-w'], { stdio: 'inherit' });
  } catch {
    console.log('[local-db] Not running.');
  }
  process.exit(0);
}

if (process.argv.includes('--reset') && fs.existsSync(DATA_DIR)) {
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
  console.log('[local-db] Data directory wiped.');
}

const firstRun = !fs.existsSync(path.join(DATA_DIR, 'PG_VERSION'));

const pg = new EmbeddedPostgres({
  databaseDir: DATA_DIR,
  user: 'nateat',
  password: 'nateat',
  port: PORT,
  persistent: true,
  initdbFlags: ['--encoding=UTF8', '--locale=C'],
  onLog: () => {},
  onError: (e) => console.error('[local-db]', String(e).trim()),
});

async function main() {
  if (firstRun) {
    console.log('[local-db] Initialising new cluster...');
    await pg.initialise();
  }
  await pg.start();

  if (firstRun) {
    await pg.createDatabase(DB_NAME);
    const client = pg.getPgClient(DB_NAME, '127.0.0.1');
    await client.connect();
    const files = fs.readdirSync(INIT_DIR).filter((f) => f.endsWith('.sql')).sort();
    for (const file of files) {
      console.log(`[local-db] Applying ${file}`);
      await client.query(fs.readFileSync(path.join(INIT_DIR, file), 'utf8'));
    }
    await client.end();
  }

  console.log(`[local-db] PostgreSQL ready on 127.0.0.1:${PORT} (db=${DB_NAME}). Ctrl+C to stop.`);
}

async function shutdown() {
  console.log('\n[local-db] Stopping...');
  try { await pg.stop(); } catch { /* already stopped */ }
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

main().catch(async (err) => {
  console.error('[local-db] Failed:', err ?? 'PostgreSQL exited during startup');
  console.error(`[local-db] Port ${PORT} is probably already in use (another demo still running?).`);
  console.error('[local-db] Run `npm run db:stop`, or `npm run db:reset` to start from a fresh database.');
  try { await pg.stop(); } catch { /* ignore */ }
  process.exit(1);
});
