/**
 * Applies database/init/*.sql (schema + demo seed) to DATABASE_URL if the
 * database is empty (no `users` table). Safe to run on every boot:
 *   node scripts/init-db.js && node server.js
 */
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { Client } = require('pg');

const INIT_DIR = path.resolve(__dirname, '../../database/init');

async function main() {
  if (!process.env.DATABASE_URL) {
    console.log('[init-db] DATABASE_URL not set — skipping.');
    return;
  }
  const client = new Client({
    connectionString: process.env.DATABASE_URL,
    ssl: process.env.DB_SSL === 'false' ? false : { rejectUnauthorized: false },
  });
  await client.connect();
  try {
    const { rows } = await client.query("SELECT to_regclass('public.users') AS t");
    if (rows[0].t) {
      console.log('[init-db] Schema already present — nothing to do.');
      return;
    }
    const files = fs.readdirSync(INIT_DIR).filter((f) => f.endsWith('.sql')).sort();
    for (const file of files) {
      console.log(`[init-db] Applying ${file}`);
      await client.query(fs.readFileSync(path.join(INIT_DIR, file), 'utf8'));
    }
    console.log('[init-db] Done.');
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error('[init-db] Failed:', err.message);
  process.exit(1);
});
