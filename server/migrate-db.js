// Copies everything from one Aduna database into another, for example from Neon to a Postgres on your own server.
//
//   FROM_DATABASE_URL=postgres://...old...  TO_DATABASE_URL=postgres://...new...  npm run db:migrate
//
// Stop the server that uses the old database first. It keeps its data in memory and saves in batches, so anything it writes after the copy is lost.
//
// Before you run it: start Aduna once against the NEW database (DATABASE_URL = the new address) and stop it again. That only makes the empty tables.
// The rows are copied exactly as they are. They are already sealed with DB_ENCRYPTION_KEY, so this tool never needs the key and never sees plain text,
// but the server that uses the new database must be started with the SAME key, or it refuses to start.
//
// It stops without copying anything if a table in the new database already has rows (add --force to copy anyway: rows with the same id are left
// alone, apart from the small `meta` table, which takes the old values so sessions and push keys carry over). It finishes by counting both sides.
const { Pool } = require('pg');

const FROM = process.env.FROM_DATABASE_URL, TO = process.env.TO_DATABASE_URL;
const FORCE = process.argv.includes('--force');
if (!FROM || !TO) { console.error('Set FROM_DATABASE_URL (the old database) and TO_DATABASE_URL (the new one).'); process.exit(1); }
if (FROM === TO) { console.error('FROM_DATABASE_URL and TO_DATABASE_URL are the same database.'); process.exit(1); }

const quote = (name) => '"' + String(name).replace(/"/g, '""') + '"';
const BATCH = { images: 25, files: 25 }; // these can hold the bytes themselves; the rest are small

async function tablesOf(pool) {
  const { rows } = await pool.query("SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY table_name");
  return rows.map((r) => r.table_name);
}
// the columns to copy, in order, without the ones the database numbers itself (the `seq` that keeps records in the order they were added)
async function columnsOf(pool, table) {
  const { rows } = await pool.query("SELECT column_name, column_default FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1 ORDER BY ordinal_position", [table]);
  return { all: rows.map((r) => r.column_name), copy: rows.filter((r) => !String(r.column_default || '').startsWith('nextval(')).map((r) => r.column_name) };
}
const count = async (pool, table) => Number((await pool.query(`SELECT COUNT(*) AS n FROM ${quote(table)}`)).rows[0].n);

(async () => {
  const from = new Pool({ connectionString: FROM, max: 2, connectionTimeoutMillis: 30_000 });
  const to = new Pool({ connectionString: TO, max: 2, connectionTimeoutMillis: 30_000 });
  let tables;
  try { tables = await tablesOf(from); }
  catch (e) { console.error('Could not read the old database: ' + e.message + '\nIf that says the quota was exceeded, Neon is still blocked: wait for its monthly reset (or upgrade for a month) and run this again.'); process.exit(1); }
  try { await to.query('SELECT 1'); } catch (e) { console.error('Could not reach the new database: ' + e.message); process.exit(1); }

  // make sure the new database is ready before anything is copied
  const have = new Set(await tablesOf(to));
  const missing = tables.filter((t) => !have.has(t));
  if (missing.length) { console.error('The new database has no table for: ' + missing.join(', ') + '\nStart Aduna once against the new database so it creates its tables, stop it, then run this again.'); process.exit(1); }
  if (!FORCE) {
    for (const t of tables) {
      if (t === 'meta') continue;
      const n = await count(to, t);
      if (n) { console.error(`The new database already has ${n} rows in "${t}". Nothing was copied. Run again with --force to copy anyway.`); process.exit(1); }
    }
  }

  for (const t of tables) {
    const src = await columnsOf(from, t), dst = await columnsOf(to, t);
    const gone = src.copy.filter((c) => !dst.all.includes(c));
    if (gone.length) { console.error(`"${t}" in the new database lacks the column(s) ${gone.join(', ')}. Start Aduna against it once so it adds them, then run this again.`); process.exit(1); }
    const key = src.copy[0]; // id, or key for `meta`
    const order = src.all.includes('seq') ? 'seq' : key;
    const cols = src.copy.map(quote).join(', ');
    const marks = src.copy.map((_, i) => '$' + (i + 1)).join(', ');
    const onConflict = t === 'meta'
      ? `ON CONFLICT (${quote(key)}) DO UPDATE SET ${src.copy.slice(1).map((c) => `${quote(c)} = EXCLUDED.${quote(c)}`).join(', ')}`
      : `ON CONFLICT (${quote(key)}) DO NOTHING`;
    const insert = `INSERT INTO ${quote(t)} (${cols}) VALUES (${marks}) ${onConflict}`;
    const size = BATCH[t] || 200;
    let done = 0;
    for (;;) {
      const { rows } = await from.query(`SELECT ${cols} FROM ${quote(t)} ORDER BY ${quote(order)} LIMIT ${size} OFFSET ${done}`);
      if (!rows.length) break;
      const c = await to.connect();
      try {
        await c.query('BEGIN');
        for (const r of rows) await c.query(insert, src.copy.map((k) => r[k]));
        await c.query('COMMIT');
      } catch (e) { try { await c.query('ROLLBACK'); } catch {} throw e; } finally { c.release(); }
      done += rows.length;
    }
    process.stdout.write(`${t}: ${done} rows copied\n`);
  }

  // count both sides
  let bad = 0;
  console.log('\ntable'.padEnd(16) + 'old'.padStart(8) + 'new'.padStart(8));
  for (const t of tables) {
    const a = await count(from, t), b = await count(to, t);
    const flag = b < a ? '   <-- fewer in the new one' : '';
    if (b < a) bad++;
    console.log(t.padEnd(15) + String(a).padStart(8) + String(b).padStart(8) + flag);
  }
  await from.end(); await to.end();
  if (bad) { console.error(`\n${bad} table(s) came out short. Do not switch over yet.`); process.exit(1); }
  console.log('\nDone. Every table has at least as many rows as before. Point DATABASE_URL at the new database and start Aduna with the same DB_ENCRYPTION_KEY.');
})().catch((e) => { console.error('Copy stopped: ' + e.message); process.exit(1); });
