// Persistence: PostgreSQL (Neon or a server of your own), with every record encrypted at rest (AES-256-GCM).
//
// The rest of the server still talks to `store.db.users / servers / messages / dms / friendships`
// and calls `store.save()` after changing something. This module keeps those collections in memory
// and writes only the records that changed to Postgres, each one sealed with the master key.
// Whoever hosts the database (or anyone with a copy of it) only ever sees ciphertext.
//
// Required environment:
//   DATABASE_URL        Postgres connection string, e.g. postgres://aduna:password@localhost:5432/aduna (Neon: copy it from the dashboard, "Connect").
//   DB_ENCRYPTION_KEY   64 hex chars (32 bytes). In production this is required. For local development
//                       only, if it is not set a key is created once and kept in data/db.key.
// Optional:
//   JWT_SECRET          session signing secret. If unset, a random one is created and stored (encrypted)
//                       in the database, so sessions survive restarts and redeploys.
//   R2_BUCKET, R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY
//                       keep images and attachments in a Cloudflare R2 bucket instead of Postgres.
//   STORAGE_LIMIT_GB    with R2: the shared pool for everything (profile pictures, banners, emoji and attachments),
//                       default 4, 0 = no limit. When it is full, new attachments push out the oldest ones (server/storage.js makeRoom);
//                       the files of people with a storage plan are not counted in it.
//   VM_STORAGE_DIR      a folder on the server's own disk (the VM) that takes the files of FREE people when the R2 pool is full, and
//   VM_STORAGE_GB       how many GB you give it (default 0 = off). Needs R2. People with Plus always go to R2. While this is on and
//                       STORAGE_LIMIT_GB is not set, the R2 pool is what the money allows (server/storage-budget.js) instead of a fixed 4,
//                       and the free limit per person counts the VM's GB as room. The files are sealed like everything else.
//   POSTS_STORAGE_DIR   a folder on the server's own disk (the VM) where the pictures of posts are kept, instead of R2 or Postgres. Works with
//                       or without R2, is not counted in STORAGE_LIMIT_GB, and is sealed like everything else. If the disk is nearly full
//                       (under 2 GB left) new post pictures go to the usual place. Take the variable away and the pictures already in the
//                       folder stop loading, so keep it set, and back the folder up with the rest of the VM (it is not in the database).
//   POSTS_STORAGE_GB    how many GB the posts folder may hold (default unset or 0 = only the disk limit above). Once it is full, new post
//                       pictures go to the usual place instead, so posting keeps working. Read on every upload. A post video only counts
//                       for its first 2 MB here; the rest of it is counted in its author's own storage (Settings > Storage).
//   DB_SCHEMA           use a separate Postgres schema (used by the tests).
//
// Startup is asynchronous: call `await store.init()` before serving requests.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Pool, types } = require('pg');
const mediacheck = require('./mediacheck');

types.setTypeParser(20, (v) => Number(v)); // BIGINT (timestamps) -> number

const DATA_DIR = path.join(__dirname, '..', 'data');
const COLLECTIONS = ['users', 'servers', 'messages', 'dms', 'friendships', 'emojis', 'payments', 'bots', 'calllog', 'themes', 'groups', 'gmsgs', 'badges', 'artists', 'affiliates', 'wordle', 'contexto', 'puzzle', 'notices', 'applications', 'features', 'releases', 'linkblocks', 'switches', 'devthemes', 'posts', 'follows'];
const SCHEMA = process.env.DB_SCHEMA;
if (SCHEMA && !/^[a-z_][a-z0-9_]*$/i.test(SCHEMA)) throw new Error('DB_SCHEMA may only contain letters, digits and underscores');

let saveTimer = null;

// How the saves are paced. Every flush looks at every record, and on Render's free plan (a tenth of a CPU) that is the first thing to run out of room, so in
// production the debounced save waits longer (DB_SAVE_DELAY_MS, default 1000; 150 elsewhere), and between "full" passes it only re-checks recent
// messages: an older message that was edited, pinned or reacted to is written by the next full pass (DB_FULL_SCAN_MS, default 60000), and
// store.flush() (used wherever the order matters) and the shutdown save are always full passes. Set DB_FULL_SCAN_MS=0 to check everything every time.
const PROD = process.env.NODE_ENV === 'production';
const SAVE_DELAY_MS = Number(process.env.DB_SAVE_DELAY_MS) || (PROD ? 1000 : 150);
const FULL_SCAN_MS = process.env.DB_FULL_SCAN_MS !== undefined && process.env.DB_FULL_SCAN_MS !== '' ? Number(process.env.DB_FULL_SCAN_MS) || 0 : (PROD ? 60_000 : 0);
const RECENT_MS = 10 * 60_000;                      // a message younger than this is always checked
const QUICK_SKIP = new Set(['messages', 'dms', 'gmsgs']); // the big collections of records that rarely change after they are posted
let lastFullScan = 0;
// ---------- encryption ----------
function getMasterKey() {
  const fromEnv = process.env.DB_ENCRYPTION_KEY;
  if (fromEnv) {
    if (!/^[0-9a-fA-F]{64}$/.test(fromEnv)) throw new Error('DB_ENCRYPTION_KEY must be 64 hex characters (32 bytes). Generate one with: node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'hex\'))"');
    return Buffer.from(fromEnv, 'hex');
  }
  if (process.env.NODE_ENV === 'production')
    throw new Error('DB_ENCRYPTION_KEY is not set. In production it is required (a key file on a host with a temporary disk would be lost on the next deploy). Generate one with: node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'hex\'))"');
  // local development: keep a key next to the project
  const f = path.join(DATA_DIR, 'db.key');
  try {
    const k = Buffer.from(fs.readFileSync(f, 'utf8').trim(), 'hex');
    if (k.length === 32) return k;
  } catch {}
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const k = crypto.randomBytes(32);
  fs.writeFileSync(f, k.toString('hex'), { mode: 0o600 });
  console.log(`DB_ENCRYPTION_KEY not set: created a development key at ${f}`);
  return k;
}
let KEY = null;

// layout: iv (12) | auth tag (16) | ciphertext. The table and id are bound in as AAD, so a
// ciphertext copied onto another row (or table) fails to decrypt.
function seal(plain, aad) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', KEY, iv);
  c.setAAD(Buffer.from(aad));
  const ct = Buffer.concat([c.update(Buffer.isBuffer(plain) ? plain : Buffer.from(plain, 'utf8')), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), ct]);
}
function openRaw(blob, aad) {
  const d = crypto.createDecipheriv('aes-256-gcm', KEY, blob.subarray(0, 12));
  d.setAAD(Buffer.from(aad));
  d.setAuthTag(blob.subarray(12, 28));
  return Buffer.concat([d.update(blob.subarray(28)), d.final()]);
}
const open = (blob, aad) => openRaw(blob, aad).toString('utf8');

// ---------- database ----------
let pool = null;
const q = (text, params) => pool.query(text, params);

// null-prototype objects: an id like "constructor" or "__proto__" from a request must not find Object.prototype members
//
// Two collections also keep an index, so a request for one channel's messages or one person's DMs does not have to read every record in the database
// (on the free plan that scan, on every channel open, is real CPU). The collection still looks and acts like a plain id -> record object to the
// rest of the server; adding, replacing or deleting a record through it keeps the index right. The keys it indexes by (channelId, convo, from, to)
// are set when a record is made and never change. Read through messagesIn / dmsOfUser / dmsInConvo below.
const INDEXED = {
  messages: (m) => (m && typeof m.channelId === 'string' ? [m.channelId] : []),
  dms: (m) => (m ? [...(typeof m.convo === 'string' ? ['c:' + m.convo] : []), ...(typeof m.from === 'string' ? ['u:' + m.from] : []), ...(typeof m.to === 'string' && m.to !== m.from ? ['u:' + m.to] : [])] : []),
  gmsgs: () => [], // no index, but the same wrapper, so a new group message is noticed like a new message or DM (see setCreateHook)
};
// A record that is made for the first time (not replaced, and not read back from the database when the server starts) is announced to the hook set with
// setCreateHook(fn(collection, record)). The yearly recap counts messages with it, so deleting one later cannot take it out of the numbers.
// A hook that throws is ignored: saving a message must never fail because of it.
let createHook = null;
let loading = false;
function withIndex(target, keysOf, name) {
  const keys = new Map(); // key -> Set of record ids
  const add = (id, rec) => { for (const k of keysOf(rec)) { let s = keys.get(k); if (!s) keys.set(k, (s = new Set())); s.add(id); } };
  const drop = (id, rec) => { for (const k of keysOf(rec)) { const s = keys.get(k); if (s) { s.delete(id); if (!s.size) keys.delete(k); } } };
  const proxy = new Proxy(target, {
    set(t, id, rec) {
      const fresh = typeof id === 'string' && !(id in t);
      if (typeof id === 'string') { if (id in t) drop(id, t[id]); add(id, rec); }
      t[id] = rec;
      if (fresh && createHook && !loading) { try { createHook(name, rec); } catch { /* never breaks a save */ } }
      return true;
    },
    deleteProperty(t, id) { if (typeof id === 'string' && id in t) drop(id, t[id]); return delete t[id]; },
  });
  return { proxy, target, keys };
}
let indexes = {}; // collection -> { target, keys } for the current `db`
function empty() {
  const out = Object.fromEntries(COLLECTIONS.map((t) => [t, Object.create(null)]));
  indexes = {};
  for (const [t, keysOf] of Object.entries(INDEXED)) { const ix = withIndex(out[t], keysOf, t); indexes[t] = ix; out[t] = ix.proxy; }
  return out;
}
const indexed = (t, key) => { // the records filed under `key`, as a new array (safe to delete from while looping over it)
  const ix = indexes[t], out = [];
  if (!ix || db[t] !== ix.proxy) return Object.values(db[t]).filter((r) => INDEXED[t](r).includes(key)); // the collection was swapped for another object: the slow way
  const ids = ix.keys.get(key);
  if (ids) for (const id of ids) out.push(ix.target[id]);
  return out;
};
const messagesIn = (channelId) => indexed('messages', String(channelId));
const dmsOfUser = (uid) => indexed('dms', 'u:' + uid);
const dmsInConvo = (convo) => indexed('dms', 'c:' + convo);
let db = empty();
const written = Object.fromEntries(COLLECTIONS.map((t) => [t, new Map()])); // id -> JSON last persisted
let jwtSecret = null;
let vapidKeys = null; // { publicKey, privateKey } for Web Push (env VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY win)

async function load() {
  loading = true; // records read back from the database are not new: the create hook must not hear about them
  try {
    db = empty();
    for (const t of COLLECTIONS) {
      written[t].clear();
      const { rows } = await q(`SELECT id, data FROM ${t} ORDER BY seq`) // insertion order, like the in-memory objects
      for (const row of rows) {
        const json = open(row.data, `${t}:${row.id}`);
        db[t][row.id] = JSON.parse(json);
        written[t].set(row.id, json);
      }
    }
  } finally { loading = false; }
}

async function init() {
  if (pool) return;
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is not set. Set it to the connection string of a Postgres database (one on your own server, or a Neon project).');
  KEY = getMasterKey();
  r2Setup();
  diskSetup();
  postsDiskSetup();
  pool = new Pool({
    connectionString: url,
    max: Number(process.env.PG_POOL_MAX) || 5,
    keepAlive: true,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 20_000, // a sleeping Neon compute needs a moment to wake up
    ...(SCHEMA ? { options: `-c search_path=${SCHEMA}` } : {}),
  });
  // Neon closes idle connections; without this handler that would crash the process.
  pool.on('error', (e) => console.error('Postgres connection error (it will reconnect):', e.message));
  if (SCHEMA) {
    await new Pool({ connectionString: url, max: 1 }).query(`CREATE SCHEMA IF NOT EXISTS ${SCHEMA}`);
  }

  await q('CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value BYTEA NOT NULL)');
  for (const t of COLLECTIONS)
    await q(`CREATE TABLE IF NOT EXISTS ${t} (id TEXT PRIMARY KEY, data BYTEA NOT NULL, updated_at BIGINT NOT NULL, seq BIGSERIAL)`);
  // Uploaded images (profile pictures, banners, custom emoji). Read and written straight from the
  // database, encrypted like everything else.
  await q('CREATE TABLE IF NOT EXISTS images (id TEXT PRIMARY KEY, data BYTEA NOT NULL, created_at BIGINT NOT NULL)');
  // Message attachments. Bytes and metadata are both sealed. For DMs the bytes are already ciphertext
  // from the browser, so they are encrypted twice.
  await q('CREATE TABLE IF NOT EXISTS files (id TEXT PRIMARY KEY, data BYTEA NOT NULL, meta BYTEA NOT NULL, attached INTEGER NOT NULL DEFAULT 0, created_at BIGINT NOT NULL)');

  // size of the stored (sealed) bytes, used for the R2 storage limit
  await q('ALTER TABLE images ADD COLUMN IF NOT EXISTS size BIGINT NOT NULL DEFAULT 0');
  await q('ALTER TABLE files ADD COLUMN IF NOT EXISTS size BIGINT NOT NULL DEFAULT 0');
  // who uploaded the file (the same id the sealed meta holds, kept in the open so storage can be counted and listed per person)
  await q("ALTER TABLE files ADD COLUMN IF NOT EXISTS owner TEXT NOT NULL DEFAULT ''");
  await q('CREATE INDEX IF NOT EXISTS files_owner_idx ON files (owner, created_at)');
  // where the sealed bytes of a row with an empty `data` live: '' = the R2 bucket, 'vm' = the folder on the VM's disk (see the VM_STORAGE_* notes below)
  await q("ALTER TABLE images ADD COLUMN IF NOT EXISTS loc TEXT NOT NULL DEFAULT ''"); // images also have 'posts' = the POSTS_STORAGE_DIR folder
  await q("ALTER TABLE files ADD COLUMN IF NOT EXISTS loc TEXT NOT NULL DEFAULT ''");

  // Refuse to start with the wrong key instead of silently producing a broken database.
  const check = (await q('SELECT value FROM meta WHERE key = $1', ['keycheck'])).rows[0];
  if (check) {
    let ok = false;
    try { ok = open(check.value, 'meta:keycheck') === 'aduna'; } catch {}
    if (!ok) throw new Error('Cannot decrypt the database: DB_ENCRYPTION_KEY is wrong, or it is not the key this database was created with.');
  } else {
    await q('INSERT INTO meta (key, value) VALUES ($1, $2) ON CONFLICT (key) DO NOTHING', ['keycheck', seal('aduna', 'meta:keycheck')]);
  }

  // Files saved before `owner` had its own column: copy it out of the sealed meta once (they would otherwise count as nobody's).
  for (const r of (await q("SELECT id, meta FROM files WHERE owner = ''")).rows) {
    try {
      const m = JSON.parse(open(r.meta, `filemeta:${r.id}`));
      if (m && m.owner) await q('UPDATE files SET owner = $1 WHERE id = $2', [String(m.owner), r.id]);
    } catch { /* unreadable: it stays in the shared pool */ }
  }

  // session signing secret
  if (process.env.JWT_SECRET) jwtSecret = process.env.JWT_SECRET;
  else {
    let row = (await q('SELECT value FROM meta WHERE key = $1', ['jwtsecret'])).rows[0];
    if (!row) {
      await q('INSERT INTO meta (key, value) VALUES ($1, $2) ON CONFLICT (key) DO NOTHING', ['jwtsecret', seal(crypto.randomBytes(32).toString('hex'), 'meta:jwtsecret')]);
      row = (await q('SELECT value FROM meta WHERE key = $1', ['jwtsecret'])).rows[0];
    }
    jwtSecret = open(row.value, 'meta:jwtsecret');
  }

  // Web Push signing keys: from the environment, else generated once and kept (encrypted) in the database.
  if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) vapidKeys = { publicKey: process.env.VAPID_PUBLIC_KEY, privateKey: process.env.VAPID_PRIVATE_KEY };
  else {
    let row = (await q('SELECT value FROM meta WHERE key = $1', ['vapid'])).rows[0];
    if (!row) {
      const k = require('web-push').generateVAPIDKeys();
      await q('INSERT INTO meta (key, value) VALUES ($1, $2) ON CONFLICT (key) DO NOTHING', ['vapid', seal(JSON.stringify(k), 'meta:vapid')]);
      row = (await q('SELECT value FROM meta WHERE key = $1', ['vapid'])).rows[0];
    }
    vapidKeys = JSON.parse(open(row.value, 'meta:vapid'));
  }

  await load();
}

// Write every changed record in a single transaction. Flushes never overlap.
let flushChain = Promise.resolve();
function flush(opts) {
  clearTimeout(saveTimer);
  saveTimer = null;
  const quick = !!(opts && opts.quick); // only the timer asks for a quick pass; a direct store.flush() is always complete
  const run = flushChain.then(() => doFlush(quick));
  flushChain = run.catch(() => {});
  return run;
}

async function doFlush(quick) {
  if (!pool) return;
  const at = Date.now();
  const partial = !!quick && FULL_SCAN_MS > 0 && at - lastFullScan < FULL_SCAN_MS;
  const recentAfter = at - RECENT_MS;
  const ups = {}, dels = {}; // per collection
  const pending = [];        // [collection, id, json | null], applied to `written` after commit
  for (const t of COLLECTIONS) {
    const u = { ids: [], data: [] };
    const skipOld = partial && QUICK_SKIP.has(t);
    const cur = indexes[t] && db[t] === indexes[t].proxy ? indexes[t].target : db[t], was = written[t]; // the plain object under an indexed collection: walking it skips the proxy
    for (const id in cur) { // null-prototype objects: no inherited keys, and no array of all the entries
      const rec = cur[id];
      if (skipOld && rec && Number.isFinite(rec.createdAt) && rec.createdAt < recentAfter && was.has(id)) continue; // old and already stored: the next full pass re-checks it
      const json = JSON.stringify(rec);
      if (was.get(id) === json) continue;
      u.ids.push(id); u.data.push(seal(json, `${t}:${id}`));
      pending.push([t, id, json]);
    }
    const d = [];
    for (const id of was.keys()) if (!(id in cur)) d.push(id); // a deleted record is always noticed straight away
    for (const id of d) pending.push([t, id, null]);
    if (u.ids.length) ups[t] = u;
    if (d.length) dels[t] = d;
  }
  if (!pending.length) { if (!partial) lastFullScan = at; return; }
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    for (const [t, u] of Object.entries(ups))
      await c.query(
        `INSERT INTO ${t} (id, data, updated_at) SELECT x.id, x.data, $3 FROM unnest($1::text[], $2::bytea[]) AS x(id, data)
         ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = EXCLUDED.updated_at`, [u.ids, u.data, at]);
    for (const [t, ids] of Object.entries(dels)) await c.query(`DELETE FROM ${t} WHERE id = ANY($1::text[])`, [ids]);
    await c.query('COMMIT');
  } catch (e) {
    try { await c.query('ROLLBACK'); } catch {}
    throw e;
  } finally { c.release(); }
  // only mark records as persisted once the transaction has committed
  for (const [t, id, json] of pending) json === null ? written[t].delete(id) : written[t].set(id, json);
  if (!partial) lastFullScan = at;
}

function save() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    flush({ quick: true }).catch((e) => {
      console.error('Failed to save database (will retry):', e.message);
      saveTimer = setTimeout(() => { saveTimer = null; save(); }, 3000); // nothing is lost: unsaved records are re-sent
    });
  }, SAVE_DELAY_MS);
}

// ---------- blob storage: Cloudflare R2 (optional) ----------
// Images and attachments can live in a Cloudflare R2 bucket instead of Postgres, which keeps the Neon
// database small. The bytes are sealed (AES-256-GCM) before they are uploaded, so R2 only holds ciphertext.
// The Postgres row stays as the index (id, timestamps, attached flag) with an EMPTY `data` column; a row
// whose data is non-empty is stored in Postgres, so old rows keep working after you switch R2 on.
// Set R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY and R2_BUCKET to enable it.
// R2_ENDPOINT overrides the URL (used by the tests).
let r2 = null;
function r2Setup() {
  const { R2_BUCKET, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_ACCOUNT_ID, R2_ENDPOINT } = process.env;
  if (!R2_BUCKET) return;
  if (!R2_ACCESS_KEY_ID || !R2_SECRET_ACCESS_KEY || !(R2_ACCOUNT_ID || R2_ENDPOINT))
    throw new Error('R2_BUCKET is set, but R2_ACCOUNT_ID, R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY are also needed.');
  const { AwsClient } = require('aws4fetch');
  const client = new AwsClient({ accessKeyId: R2_ACCESS_KEY_ID, secretAccessKey: R2_SECRET_ACCESS_KEY, service: 's3', region: 'auto' });
  const host = (R2_ENDPOINT || `https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com`).replace(/\/$/, '');
  const base = `${host}/${R2_BUCKET}/`;
  const call = async (method, key, body) => {
    const r = await client.fetch(base + key, { method, body });
    if (!r.ok && !(method === 'DELETE' && r.status === 404)) throw new Error(`R2 ${method} ${key} failed: ${r.status}`);
    return r;
  };
  r2 = {
    put: (key, buf) => call('PUT', key, buf),
    get: async (key) => { const r = await client.fetch(base + key); if (r.status === 404) return null; if (!r.ok) throw new Error(`R2 GET ${key} failed: ${r.status}`); return Buffer.from(await r.arrayBuffer()); },
    del: (key) => call('DELETE', key),
  };
}
// Storage limit: new uploads are refused once the bytes held in R2 would pass STORAGE_LIMIT_GB
// (default 4; 0 turns the limit off). Read on every upload.
// With the VM disk on and STORAGE_LIMIT_GB left unset, the pool is what the budget allows (set by index.js through setPoolLimit; null until its
// first run, and then the default 4 applies).
let poolLimitFn = null;
const setPoolLimit = (fn) => { poolLimitFn = typeof fn === 'function' ? fn : null; };
const limitBytes = () => {
  const raw = process.env.STORAGE_LIMIT_GB;
  const unset = raw === undefined || raw === '';
  if (unset && disk && poolLimitFn) { const p = poolLimitFn(); const b = p === null || p === undefined ? NaN : Number(p); if (Number.isFinite(b) && b >= 0) return Math.max(1, b); } // 0 would mean "no limit" here, so 1 byte stands for "no room"
  const gb = unset ? 4 : Number(raw);
  return Number.isFinite(gb) && gb > 0 ? gb * 1024 ** 3 : 0;
};
async function r2BytesUsed() {
  const { rows } = await q(`SELECT (SELECT COALESCE(SUM(size), 0) FROM images WHERE octet_length(data) = 0 AND loc = '')
                          + (SELECT COALESCE(SUM(size), 0) FROM files WHERE octet_length(data) = 0 AND loc = '') AS n`);
  return Number(rows[0].n);
}
// People with a paid storage plan (set by index.js). Their files live outside the shared pool: they are capped per person
// (server/storage.js) instead, so they neither fill the pool nor get their files removed when it is full.
let protectedOwners = () => [];
const setProtectedOwners = (fn) => { protectedOwners = typeof fn === 'function' ? fn : () => []; };
// bytes in the shared pool: everything in R2 except the files of people with a storage plan
async function poolBytesUsed() {
  const { rows } = await q(`SELECT (SELECT COALESCE(SUM(size), 0) FROM images WHERE octet_length(data) = 0 AND loc = '')
                          + (SELECT COALESCE(SUM(size), 0) FROM files WHERE octet_length(data) = 0 AND loc = '' AND NOT (owner = ANY($1::text[]))) AS n`,
  [protectedOwners().map(String)]);
  return Number(rows[0].n);
}
// ---- the VM's disk: where the files of free people go once the R2 pool is full ----
// Same three calls as r2 (put, get, del) on a folder, plus how much room the disk has. Needs R2, VM_STORAGE_DIR and VM_STORAGE_GB (see the top).
let disk = null;
const DISK_KEY = /^(files|images)\/[0-9a-f]{32}$/;
const MIN_DISK_LEFT = 2 * 1024 ** 3; // the VM's own disk is never filled up: 2 GB stay free for the system
function diskSetup() {
  const dir = process.env.VM_STORAGE_DIR;
  const gb = Number(process.env.VM_STORAGE_GB);
  if (!dir || !(gb > 0) || !r2) return;
  const root = path.resolve(dir);
  fs.mkdirSync(path.join(root, 'files'), { recursive: true });
  fs.mkdirSync(path.join(root, 'images'), { recursive: true });
  const at = (key) => { if (!DISK_KEY.test(key)) throw new Error('Bad storage key'); return path.join(root, key); };
  disk = {
    root,
    limitBytes: gb * 1024 ** 3,
    async put(key, buf) { const f = at(key); await fs.promises.writeFile(f + '.tmp', buf); await fs.promises.rename(f + '.tmp', f); },
    async get(key) { try { return await fs.promises.readFile(at(key)); } catch (e) { if (e.code === 'ENOENT') return null; throw e; } },
    async del(key) { try { await fs.promises.unlink(at(key)); } catch (e) { if (e.code !== 'ENOENT') throw e; } },
    // what the disk itself has left, or null when this Node cannot tell
    async free() { try { const s = await fs.promises.statfs(root); return Number(s.bavail) * Number(s.bsize); } catch { return null; } },
  };
}
// ---- the posts folder (POSTS_STORAGE_DIR): the pictures of posts, on the VM's disk ----
let postsDisk = null;
function postsDiskSetup() {
  const dir = process.env.POSTS_STORAGE_DIR;
  if (!dir) return;
  const root = path.resolve(dir);
  fs.mkdirSync(path.join(root, 'images'), { recursive: true });
  const at = (key) => { if (!DISK_KEY.test(key) || !key.startsWith('images/')) throw new Error('Bad storage key'); return path.join(root, key); };
  postsDisk = {
    root,
    async put(key, buf) { const f = at(key); await fs.promises.writeFile(f + '.tmp', buf); await fs.promises.rename(f + '.tmp', f); },
    async get(key) { try { return await fs.promises.readFile(at(key)); } catch (e) { if (e.code === 'ENOENT') return null; throw e; } },
    async del(key) { try { await fs.promises.unlink(at(key)); } catch (e) { if (e.code !== 'ENOENT') throw e; } },
    async free() { try { const s = await fs.promises.statfs(root); return Number(s.bavail) * Number(s.bsize); } catch { return null; } },
  };
}
// A post picture or video only counts for its first 2 MB in the posts folder (each file on its own). The rest of it is counted in its author's storage (userStorage below).
const POST_FREE_BYTES = 2 * 1024 * 1024;
const SEAL_OVERHEAD = 28; // iv + auth tag
const postOverflow = (plainBytes) => Math.max(0, plainBytes + SEAL_OVERHEAD - POST_FREE_BYTES);
const postMediaIds = (uid = null) => Object.values(db.posts).filter((p) => p && (uid === null || p.authorId === uid)).flatMap((p) => [...(Array.isArray(p.images) ? p.images.map((i) => i && i.id) : []), p.image, p.video && p.video.id]).filter((id) => typeof id === 'string');
async function postExtraBytes(ids, inPostsOnly = false) {
  if (!ids.length) return 0;
  const { rows } = await q(`SELECT COALESCE(SUM(GREATEST(size - $2, 0)), 0) AS n FROM images WHERE id = ANY($1::text[])${inPostsOnly ? " AND loc = 'posts'" : ''}`, [ids, POST_FREE_BYTES]);
  return Number(rows[0].n);
}
async function postsBytesUsed() {
  const { rows } = await q("SELECT COALESCE(SUM(size), 0) AS n FROM images WHERE loc = 'posts'");
  return Number(rows[0].n) - (await postExtraBytes(postMediaIds(), true));
}
// room on the posts folder for a new file: `counted` bytes are what it adds to the folder's count (within POSTS_STORAGE_GB when that is set, read on
// every upload), `bytes` is what it takes on the disk, which is never filled up (2 GB stay free for the system)
async function postsRoom(counted, bytes = counted) {
  if (!postsDisk) return false;
  const gb = Number(process.env.POSTS_STORAGE_GB);
  if (gb > 0 && (await postsBytesUsed()) + counted > gb * 1024 ** 3) return false;
  const left = await postsDisk.free();
  return left === null || left - bytes >= MIN_DISK_LEFT;
}
async function vmBytesUsed() {
  const { rows } = await q(`SELECT (SELECT COALESCE(SUM(size), 0) FROM images WHERE loc = 'vm') + (SELECT COALESCE(SUM(size), 0) FROM files WHERE loc = 'vm') AS n`);
  return Number(rows[0].n);
}
// does the VM have room for `bytes` more (within what you gave it, and with the disk itself not nearly full)?
async function vmRoom(bytes) {
  if (!disk) return false;
  if ((await vmBytesUsed()) + bytes > disk.limitBytes) return false;
  const left = await disk.free();
  return left === null || left - bytes >= MIN_DISK_LEFT;
}
// 'r2' or 'vm' for a new file, or STORAGE_FULL. People with Plus are always kept in R2 (capped per person, not by the pool). Everybody else goes to
// R2 while the pool has room and to the VM when it does not.
async function chooseWhere(bytes, owner = null) {
  const max = limitBytes();
  if (!max) return 'r2';
  if (owner && protectedOwners().map(String).includes(String(owner))) return 'r2';
  if ((await poolBytesUsed()) + bytes <= max) return 'r2';
  if (await vmRoom(bytes)) return 'vm';
  const e = new Error('Storage is full');
  e.code = 'STORAGE_FULL';
  throw e;
}
const NOBYTES = Buffer.alloc(0);
// store sealed bytes: returns { data: what goes in the Postgres `data` column, loc: where the rest lives ('' = R2, 'vm' = the VM's disk) }
// `posts`: this is a picture or video of a post, which goes to the posts folder when POSTS_STORAGE_DIR is set (and its disk has room)
// `counted`: how many of its bytes count toward the posts folder's size (a video counts for its first 2 MB only)
async function placeBlob(key, sealed, owner = null, posts = false, counted = sealed.length) {
  if (posts && (await postsRoom(counted, sealed.length))) { await postsDisk.put(key, sealed); return { data: NOBYTES, loc: 'posts' }; }
  if (!r2) return { data: sealed, loc: '' };
  if ((await chooseWhere(sealed.length, owner)) === 'vm') { await disk.put(key, sealed); return { data: NOBYTES, loc: 'vm' }; }
  await r2.put(key, sealed);
  return { data: NOBYTES, loc: '' };
}
// read sealed bytes back for a row whose `data` column is `inline` and whose place is `loc`
async function getBlob(key, inline, loc = '') {
  if (inline && inline.length) return inline;
  if (loc === 'vm') return disk ? disk.get(key) : null;
  if (loc === 'posts') return postsDisk ? postsDisk.get(key) : null;
  return r2 ? r2.get(key) : null;
}
// delete the stored objects behind rows that were removed from Postgres, items = [{ key, loc }] (best effort: an orphan object is harmless)
async function dropBlobs(items) {
  await Promise.all(items.map(({ key, loc }) => Promise.resolve(loc === 'vm' ? (disk && disk.del(key)) : loc === 'posts' ? (postsDisk && postsDisk.del(key)) : (r2 && r2.del(key)))
    .catch((e) => console.error('Storage cleanup failed:', e.message))));
}

// ---------- images ----------
const imageId = () => crypto.randomBytes(16).toString('hex'); // unguessable: the id is the access token for the URL
// Everything anybody can see goes through here, so this is where the nudity check sits (server/mediacheck.js). Throws MEDIA_REFUSED (a 422).
// `checked`: the caller already ran the check on the picture this one was made from (post pictures are checked as uploaded, then converted to AVIF).
// `posts`: a picture or video of a post (see POSTS_STORAGE_DIR at the top); only its first 2 MB count for the posts folder.
async function putImage(buf, { checked = false, posts = false } = {}) {
  buf = require('./images').trimImage(buf); // nothing after the end of a PNG/JPEG/WebP is stored (a no-op for GIFs, audio and anything else)
  if (!checked) await mediacheck.guardPublic(buf);
  const iid = imageId();
  const sealed = seal(buf, `images:${iid}`);
  const { data, loc } = await placeBlob(`images/${iid}`, sealed, null, posts, Math.min(sealed.length, POST_FREE_BYTES));
  await q('INSERT INTO images (id, data, created_at, size, loc) VALUES ($1, $2, $3, $4, $5)', [iid, data, Date.now(), sealed.length, loc]);
  return iid;
}
async function getImage(iid) {
  if (!/^[0-9a-f]{32}$/.test(String(iid))) return null;
  const row = (await q('SELECT data, loc FROM images WHERE id = $1', [iid])).rows[0];
  if (!row) return null;
  const sealed = await getBlob(`images/${iid}`, row.data, row.loc);
  return sealed ? openRaw(sealed, `images:${iid}`) : null;
}
async function deleteImages(ids) {
  const v = (ids || []).filter((x) => /^[0-9a-f]{32}$/.test(String(x)));
  if (!v.length) return;
  const { rows } = await q('DELETE FROM images WHERE id = ANY($1::text[]) RETURNING id, octet_length(data) AS n, loc', [v]);
  await dropBlobs(rows.filter((r) => r.n === 0).map((r) => ({ key: `images/${r.id}`, loc: r.loc })));
}
const deleteImage = (iid) => (iid ? deleteImages([iid]) : Promise.resolve());
// remove images no user points at any more (e.g. left behind by a crash between write and save)
async function pruneImages(keep) {
  const { rows } = await q('SELECT id FROM images');
  await deleteImages(rows.map((r) => r.id).filter((x) => !keep.has(x)));
}

// ---------- attachments ----------
const FILE_ID = /^[0-9a-f]{32}$/;
async function putFile(buf, meta) {
  const fid = imageId();
  const sealed = seal(buf, `files:${fid}`);
  const { data, loc } = await placeBlob(`files/${fid}`, sealed, meta && meta.owner);
  await q('INSERT INTO files (id, data, meta, attached, created_at, size, owner, loc) VALUES ($1, $2, $3, 0, $4, $5, $6, $7)',
    [fid, data, seal(JSON.stringify(meta), `filemeta:${fid}`), Date.now(), sealed.length, String((meta && meta.owner) || ''), loc]);
  return fid;
}
// Files stored before the owner column existed: read the owner out of the sealed meta once. A file whose meta cannot be read gets '-'
// (nobody), so the loop always ends.
async function backfillFileOwners() {
  for (;;) {
    const { rows } = await q("SELECT id, meta FROM files WHERE owner = '' LIMIT 200");
    if (!rows.length) return;
    for (const r of rows) {
      let owner = '-';
      try { owner = String(JSON.parse(open(r.meta, `filemeta:${r.id}`)).owner || '-'); } catch { /* unreadable: stays '-' */ }
      await q('UPDATE files SET owner = $2 WHERE id = $1', [r.id, owner]);
    }
  }
}
// bytes a person has stored (sealed size, the same number the storage limit counts)
async function userFileBytes(uid) {
  const { rows } = await q('SELECT COALESCE(SUM(size), 0) AS n FROM files WHERE owner = $1', [String(uid)]);
  return Number(rows[0].n);
}
// bytes stored by everybody at once: Map(owner id -> bytes). One grouped query, used by the free-storage budget (server/storage-budget.js)
async function ownerBytes() {
  const { rows } = await q('SELECT owner, COALESCE(SUM(size), 0) AS n FROM files GROUP BY owner');
  return new Map(rows.map((r) => [String(r.owner), Number(r.n)]));
}
// the person's files, oldest first, with the file type that was saved with each one (mime and ext; older files have none)
async function userFiles(uid, limit = 2000) {
  const { rows } = await q('SELECT id, size, created_at, meta FROM files WHERE owner = $1 ORDER BY created_at ASC LIMIT $2', [String(uid), limit]);
  return rows.map((r) => {
    let m = {};
    try { m = JSON.parse(open(r.meta, `filemeta:${r.id}`)) || {}; } catch { /* unreadable: no type info */ }
    return { id: r.id, size: Number(r.size), created_at: Number(r.created_at), mime: typeof m.mime === 'string' ? m.mime : '', ext: typeof m.ext === 'string' ? m.ext : '', fname: typeof m.fname === 'string' ? m.fname : '' };
  });
}
async function fileMeta(fid) {
  if (!FILE_ID.test(String(fid))) return null;
  const row = (await q('SELECT meta, attached FROM files WHERE id = $1', [fid])).rows[0];
  return row ? { ...JSON.parse(open(row.meta, `filemeta:${fid}`)), attached: !!row.attached } : null;
}
async function getFileBytes(fid) {
  if (!FILE_ID.test(String(fid))) return null;
  const row = (await q('SELECT data, loc FROM files WHERE id = $1', [fid])).rows[0];
  if (!row) return null;
  const sealed = await getBlob(`files/${fid}`, row.data, row.loc);
  return sealed ? openRaw(sealed, `files:${fid}`) : null;
}
const validIds = (ids) => (ids || []).filter((f) => FILE_ID.test(String(f)));
async function markAttached(ids) {
  const v = validIds(ids);
  if (v.length) await q('UPDATE files SET attached = 1 WHERE id = ANY($1::text[])', [v]);
}
// returns the ids that were removed
async function deleteFiles(ids) {
  const v = validIds(ids);
  if (!v.length) return [];
  const { rows } = await q('DELETE FROM files WHERE id = ANY($1::text[]) RETURNING id, octet_length(data) AS n, loc', [v]);
  await dropBlobs(rows.filter((r) => r.n === 0).map((r) => ({ key: `files/${r.id}`, loc: r.loc })));
  return rows.map((r) => r.id);
}
// delete files past their age limit (attached or not); returns the ids that were removed
// Files up to thresholdBytes are kept smallMs, bigger ones only largeMs.
// `protect` is a list of owner ids whose files are never expired (people with a storage plan).
async function expireFiles({ smallMs, largeMs, thresholdBytes }, protect = []) {
  const now = Date.now();
  const { rows } = await q('SELECT id FROM files WHERE ((size > $1 AND created_at < $2) OR (size <= $1 AND created_at < $3)) AND NOT (owner = ANY($4::text[]))',
    [thresholdBytes, now - largeMs, now - smallMs, protect.map(String)]);
  return deleteFiles(rows.map((r) => r.id));
}
// remove files no message points at, once they are old enough that an in-flight send can't need them
async function pruneFiles(keep, minAgeMs = 3600_000) {
  const { rows } = await q('SELECT id FROM files WHERE created_at < $1', [Date.now() - minAgeMs]);
  await deleteFiles(rows.map((r) => r.id).filter((x) => !keep.has(x)));
}

// ---------- everything a person has stored (Settings > Storage) ----------
// A message weighs as much as its saved JSON (the string `written` already holds), so counting costs no extra encoding. One pass over the
// three message collections gives the numbers for everybody and is reused for a minute. Nothing here ever removes a message.
const USAGE_TTL_MS = 10_000;
let msgUsage = { at: 0, byUser: new Map() };
function messageUsage() {
  const at = Date.now();
  if (at - msgUsage.at < USAGE_TTL_MS) return msgUsage.byUser;
  const byUser = new Map();
  for (const [t, authorKey] of [['messages', 'authorId'], ['dms', 'from'], ['gmsgs', 'from']]) {
    const cur = indexes[t] && db[t] === indexes[t].proxy ? indexes[t].target : db[t];
    for (const rid in cur) {
      const uid = cur[rid] && cur[rid][authorKey];
      if (typeof uid !== 'string') continue;
      const json = written[t].get(rid);
      const e = byUser.get(uid) || { count: 0, bytes: 0 };
      e.count += 1; e.bytes += json ? json.length : 300; // 300: a message that is not saved yet
      byUser.set(uid, e);
    }
  }
  msgUsage = { at, byUser };
  return byUser;
}
// Everything on the profile: the still and the animated copy of the profile picture and of the banner, an uploaded profile song, and the
// profile's own text (username, display name, bio, pronouns, games, song title, colours, emoji ...), counted as the saved JSON of those fields.
const PROFILE_TEXT_FIELDS = ['username', 'displayName', 'bio', 'pronouns', 'games', 'avatarEmoji', 'avatarColor', 'accentColor', 'bannerColor', 'status', 'customStatus'];
async function profileImageBytes(u) {
  const keys = ['avatarImage', 'avatarAnim', 'bannerImage', 'bannerAnim'];
  const ids = keys.map((k) => u && u[k]).filter((x) => typeof x === 'string' && FILE_ID.test(x));
  const songId = u && u.song && typeof u.song.id === 'string' && FILE_ID.test(u.song.id) ? u.song.id : null;
  if (songId) ids.push(songId);
  const size = new Map();
  if (ids.length) for (const r of (await q('SELECT id, GREATEST(size, octet_length(data)) AS n FROM images WHERE id = ANY($1::text[])', [ids])).rows) size.set(r.id, Number(r.n));
  const sum = (...ks) => ks.reduce((n, k) => n + (size.get(u && u[k]) || 0), 0);
  let text = 0;
  if (u) {
    for (const k of PROFILE_TEXT_FIELDS) if (u[k] !== undefined && u[k] !== null) text += Buffer.byteLength(JSON.stringify(u[k]));
    if (u.song) text += Buffer.byteLength(JSON.stringify({ title: u.song.title, mime: u.song.mime, kind: u.song.kind }));
  }
  return { avatar: sum('avatarImage', 'avatarAnim'), banner: sum('bannerImage', 'bannerAnim'), song: songId ? size.get(songId) || 0 : 0, text };
}
// bytes by kind. `profile` is the picture, banner, song and profile text together (avatar and banner are kept for the two images alone).
// `postMedia` is the part of the person's post pictures and videos over 2 MB each (the first 2 MB of each is counted in the posts folder, not here).
// `total` is the number the storage bar shows and the upload limits count.
async function userStorage(uid) {
  const files = await userFileBytes(uid);
  const m = messageUsage().get(String(uid)) || { count: 0, bytes: 0 };
  const pic = await profileImageBytes(db.users[uid]);
  const profile = pic.avatar + pic.banner + pic.song + pic.text;
  const postMedia = await postExtraBytes(postMediaIds(String(uid)));
  return { files, messages: m.bytes, messageCount: m.count, avatar: pic.avatar, banner: pic.banner, profile, postMedia, total: files + m.bytes + profile + postMedia };
}

const id = () => crypto.randomBytes(8).toString('hex');
const inviteCode = () => crypto.randomBytes(4).toString('hex');

// Small sealed values kept in the meta table (the JWT secret and VAPID keys use the same table). The key is part of what is
// authenticated, so a row cannot be swapped for another. Used for the rate-limit state, which has usernames and addresses in it.
async function getMeta(key) {
  const row = (await q('SELECT value FROM meta WHERE key = $1', [key])).rows[0];
  if (!row) return null;
  try { return open(row.value, 'meta:' + key); } catch { return null; } // unreadable (other key): treated as absent
}
async function setMeta(key, value) {
  await q('INSERT INTO meta (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value', [key, seal(String(value), 'meta:' + key)]);
}

// flush pending writes on shutdown (Render sends SIGTERM on every deploy)
let closing = false;
const closeHooks = new Set(); // async functions that run first when the server shuts down (the rate limits save themselves here)
async function close() {
  if (closing || !pool) return;
  closing = true;
  for (const h of closeHooks) { try { await h(); } catch (e) { console.error('Shutdown step failed:', e.message); } }
  try { await flush(); } catch (e) { console.error('Final save failed:', e.message); }
  try { await pool.end(); } catch {}
}
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { close().finally(() => process.exit(0)); });

module.exports = {
  get db() { return db; },
  get jwtSecret() { return jwtSecret; },
  get vapid() { return vapidKeys; },
  init, close, save, flush, reload: load, id, inviteCode, query: q, getMeta, setMeta, closeHooks, messagesIn, dmsOfUser, dmsInConvo,
  setCreateHook: (fn) => { createHook = typeof fn === 'function' ? fn : null; }, // fn(collection, record) for each new message, DM or group message (see withIndex)
  putImage, getImage, deleteImage, pruneImages, putFile, fileMeta, getFileBytes, markAttached, deleteFiles, expireFiles, pruneFiles,
  backfillFileOwners, userFileBytes, userStorage, ownerBytes, userFiles, poolBytesUsed, setProtectedOwners, setPoolLimit, vmRoom, vmBytesUsed,
  get usingR2() { return !!r2; },
  get usingVm() { return !!disk; },
  get usingPostsDisk() { return !!postsDisk; },
  postsBytesUsed, postOverflow, POST_FREE_BYTES,
  get vmLimitBytes() { return disk ? disk.limitBytes : 0; },
  r2BytesUsed,
  storageLimitBytes: limitBytes,
  _seal: seal, _open: open,
};
