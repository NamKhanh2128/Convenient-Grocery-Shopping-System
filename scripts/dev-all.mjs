/**
 * One-command local demo:  npm run demo   (from the repo root)
 *
 * Starts, in order:
 *   1. Embedded PostgreSQL on 127.0.0.1:5433 (first run creates + seeds it)
 *   2. Backend API         http://localhost:3000
 *   3. User app            http://localhost:5173
 *   4. Admin app           http://localhost:5174
 * Ctrl+C stops everything.
 */
import { execSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const isWin = process.platform === 'win32';
const children = [];
const PORTS = { db: 5433, api: 3000, user: 5173, admin: 5174 };

/** PIDs listening on an exact local port (so :3000 never matches :30000). */
function listeningPids(port) {
  const pids = new Set();
  try {
    if (isWin) {
      const out = execSync('netstat -ano -p tcp', { encoding: 'utf8' }) +
        execSync('netstat -ano -p tcpv6', { encoding: 'utf8' });
      for (const line of out.split(/\r?\n/)) {
        const parts = line.trim().split(/\s+/);
        if (parts[3] !== 'LISTENING' || !parts[1]?.endsWith(`:${port}`)) continue;
        const pid = Number(parts[4]);
        if (pid > 0) pids.add(pid);
      }
    } else {
      const out = execSync(`lsof -ti tcp:${port} -sTCP:LISTEN`, { encoding: 'utf8' });
      for (const pid of out.split(/\s+/).map(Number)) if (pid > 0) pids.add(pid);
    }
  } catch { /* nothing listening */ }
  return [...pids];
}

/** Stop anything left over from a previous `npm run demo` (or another dev server). */
function freePorts() {
  // Stop PostgreSQL cleanly first so its data dir isn't left locked.
  spawnSync('node', ['scripts/local-db.mjs', '--stop'], { cwd: path.join(ROOT, 'backend'), stdio: 'ignore' });
  for (const [name, port] of Object.entries(PORTS)) {
    for (const pid of listeningPids(port)) {
      console.log(`[demo] Port ${port} (${name}) is busy — stopping old process ${pid}`);
      if (isWin) spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });
      else try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ }
    }
  }
}

function ensureEnv(dir, example, fallback) {
  const target = path.join(ROOT, dir, '.env');
  if (fs.existsSync(target)) return;
  const src = path.join(ROOT, dir, example);
  fs.writeFileSync(target, fallback ?? fs.readFileSync(src, 'utf8'));
  console.log(`[demo] Created ${dir}/.env`);
}

function run(name, color, cmd, args, cwd) {
  const child = isWin
    ? spawn([cmd, ...args].join(' '), { cwd: path.join(ROOT, cwd), shell: true, env: process.env })
    : spawn(cmd, args, { cwd: path.join(ROOT, cwd), env: process.env });
  const prefix = `\x1b[${color}m[${name}]\x1b[0m `;
  const pipe = (stream) => stream.on('data', (buf) => {
    for (const line of String(buf).split(/\r?\n/)) if (line.trim()) process.stdout.write(prefix + line + '\n');
  });
  pipe(child.stdout);
  pipe(child.stderr);
  child.on('exit', (code) => {
    console.log(`${prefix}exited (${code})`);
    if (!stopping) {
      console.error(`
[31m[demo] ${name} stopped unexpectedly — shutting everything down.[0m`);
      shutdown(1);
    }
  });
  children.push(child);
  return child;
}

function waitForPort(port, host = '127.0.0.1', timeoutMs = 120000) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const attempt = () => {
      const socket = net.connect(port, host);
      socket.once('connect', () => { socket.end(); resolve(); });
      socket.once('error', () => {
        socket.destroy();
        if (Date.now() - start > timeoutMs) reject(new Error(`Timed out waiting for ${host}:${port}`));
        else setTimeout(attempt, 500);
      });
    };
    attempt();
  });
}

let stopping = false;
function shutdown(exitCode = 0) {
  if (stopping) return;
  stopping = true;
  console.log('\n[demo] Stopping...');
  // Stop the apps, then shut PostgreSQL down cleanly with pg_ctl (a hard kill
  // would leave an orphaned postgres process holding port 5433).
  for (const child of children) {
    if (child.exitCode !== null) continue;
    if (isWin) spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F']);
    else child.kill('SIGINT');
  }
  spawnSync('node', ['scripts/local-db.mjs', '--stop'], { cwd: path.join(ROOT, 'backend'), stdio: 'inherit' });
  process.exit(exitCode);
}
process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

ensureEnv('backend', '.env.example', [
  'PORT=3000',
  'NODE_ENV=development',
  'JWT_SECRET=nateat-local-dev-jwt-secret',
  'JWT_SECRET_ACCESS=nateat-local-dev-access-secret',
  'JWT_SECRET_REFRESH=nateat-local-dev-refresh-secret',
  'ACCESS_TOKEN_EXPIRES_IN=15m',
  'REFRESH_TOKEN_EXPIRES_IN=7d',
  'DATABASE_URL=postgresql://nateat:nateat@127.0.0.1:5433/nateat',
  'DB_SSL=false',
  'DB_POOL_MAX=10',
  'FRONTEND_USER_URL=http://localhost:5173',
  'FRONTEND_ADMIN_URL=http://localhost:5174',
  '',
].join('\n'));
ensureEnv('frontend/frontend-user', '.env.example', 'VITE_API_BASE_URL=http://localhost:3000/api\n');
ensureEnv('frontend/frontend-admin', '.env.example', 'VITE_API_BASE_URL=http://localhost:3000\n');

freePorts();

const db = run('db', '36', 'npm', ['run', 'db'], 'backend');
// Wait for the ready line, not just the port: Postgres accepts connections
// slightly before it can serve queries ("the database system is starting up").
await new Promise((resolve) => {
  const onData = (buf) => { if (String(buf).includes('PostgreSQL ready')) { db.stdout.off('data', onData); resolve(); } };
  db.stdout.on('data', onData);
});
run('api', '32', 'node', ['server.js'], 'backend');
await waitForPort(PORTS.api);
run('user', '35', 'npm', ['run', 'dev'], 'frontend/frontend-user');
run('admin', '33', 'npm', ['run', 'dev'], 'frontend/frontend-admin');
await Promise.all([waitForPort(PORTS.user), waitForPort(PORTS.admin)]);
if (stopping) await new Promise(() => {});

console.log(`
\x1b[1m[demo] NATEAT is running\x1b[0m
  User app : http://localhost:5173   (user@nateat.vn, member@nateat.vn, namkhanh@nateat.vn — all User@123)
  Admin app: http://localhost:5174   (admin@nateat.vn / Admin@123)
  API      : http://localhost:3000/health
  Ctrl+C to stop. Reset demo data: npm run db:reset (while stopped)
`);
