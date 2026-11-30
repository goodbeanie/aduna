// Saves the whole database to one file: node server/backup-db.js
// Needs pg_dump on the same machine. The rows are already sealed with DB_ENCRYPTION_KEY, so the file holds ciphertext, but it is useless
// without that key, so keep the key somewhere other than next to the backups.
//   BACKUP_DIR        where the files go (default data/backups)
//   BACKUP_KEEP_DAYS  older backups are deleted (default 14, 0 = keep all)
// Restore into an empty database: pg_restore --no-owner --dbname <database url> <file>
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const url = process.env.DATABASE_URL;
if (!url) { console.error('DATABASE_URL is not set.'); process.exit(1); }
const dir = process.env.BACKUP_DIR || path.join(__dirname, '..', 'data', 'backups');
const keepDays = process.env.BACKUP_KEEP_DAYS === undefined || process.env.BACKUP_KEEP_DAYS === '' ? 14 : Number(process.env.BACKUP_KEEP_DAYS) || 0;

fs.mkdirSync(dir, { recursive: true });
const stamp = new Date().toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-');
const file = path.join(dir, `aduna-${stamp}.dump`);

// pg_dump takes the connection as environment variables, so the password does not show in the process list
const u = new URL(url);
const env = { ...process.env, PGHOST: u.hostname, PGPORT: u.port || '5432', PGUSER: decodeURIComponent(u.username), PGPASSWORD: decodeURIComponent(u.password), PGDATABASE: decodeURIComponent(u.pathname.slice(1)) };
if (u.searchParams.get('sslmode')) env.PGSSLMODE = u.searchParams.get('sslmode');
const run = spawnSync('pg_dump', ['--format=custom', '--no-owner', '--file', file], { env, stdio: ['ignore', 'inherit', 'inherit'] });
if (run.error || run.status !== 0) {
  try { fs.unlinkSync(file); } catch {}
  console.error(run.error && run.error.code === 'ENOENT' ? 'pg_dump was not found. Install the PostgreSQL client tools (on Ubuntu: apt install postgresql-client).' : 'pg_dump failed, no backup was saved.');
  process.exit(1);
}
console.log(`Saved ${file} (${(fs.statSync(file).size / 1048576).toFixed(1)} MB)`);

if (keepDays > 0) {
  const cutoff = Date.now() - keepDays * 86_400_000;
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name);
    if (/^aduna-\d{8}-\d{6}\.dump$/.test(name) && fs.statSync(p).mtimeMs < cutoff) { fs.unlinkSync(p); console.log(`Deleted old backup ${name}`); }
  }
}
