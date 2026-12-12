// Auto delete for botting: node server/botauto-test.js (needs TEST_DATABASE_URL like the other DB tests)
const assert = require('assert');
const { cleanup } = require('./test-env');
process.env.BOT_AUTO_DELETE = 'on';       // off by default in tests, read at each sign-up
process.env.ADMIN_USERNAMES = 'ba_admin'; // read when the server module loads, so set first
const { httpServer, ready } = require('./index');
const store = require('./db');

let base;
const blob = { salt: 'a', iv: 'b', data: 'c' };
const jar = () => ({ cookie: '' });
async function signup(j, username, extra = {}) {
  const r = await fetch(base + '/api/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(j.cookie ? { Cookie: j.cookie } : {}) },
    body: JSON.stringify({ username, password: 'password123', publicKey: 'k', encPrivKey: blob, ...extra }),
  });
  for (const c of r.headers.getSetCookie()) if (c.startsWith('aduna_device=')) j.cookie = c.split(';')[0];
  return { status: r.status, body: await r.json() };
}
const user = (name) => Object.values(store.db.users).find((u) => u.username === name);
const step = (m) => console.log('✓', m);

(async () => {
  await ready;
  await new Promise((r) => httpServer.listen(0, r));
  base = 'http://127.0.0.1:' + httpServer.address().port;
  let r;

  // two sign-ups from one browser in a row
  const a = jar();
  assert.strictEqual((await signup(a, 'ba_one')).status, 200);
  r = await signup(a, 'ba_two');
  assert.strictEqual(r.status, 403); assert.strictEqual(r.body.code, 'bot_signup');
  assert.ok(!user('ba_two'), 'the second account is never made');
  assert.ok(!user('ba_one'), 'the first account is gone under its own name');
  const shell = Object.values(store.db.users).find((u) => u.bottingHold && u.bottingHold.name === 'ba_one');
  assert.ok(shell && shell.deleted && !shell.deviceKey, 'only an empty shell is left, holding the name');
  step('a second sign-up within 10 seconds deletes the first account and makes none');

  r = await signup(jar(), 'ba_one');
  assert.strictEqual(r.status, 409); step('the deleted username is held');

  // far enough apart
  const b = jar();
  assert.strictEqual((await signup(b, 'ba_three')).status, 200);
  user('ba_three').createdAt = Date.now() - 11_000;
  assert.strictEqual((await signup(b, 'ba_four')).status, 200);
  assert.ok(user('ba_three') && !user('ba_three').deleted && user('ba_four')); step('sign-ups more than 10 seconds apart are both kept');

  // other browsers
  assert.strictEqual((await signup(jar(), 'ba_five')).status, 200);
  assert.strictEqual((await signup(jar(), 'ba_six')).status, 200); step('sign-ups from different browsers are left alone');

  // the same app device, fresh cookies
  const appId = 'd'.repeat(64);
  assert.strictEqual((await signup(jar(), 'ba_app1', { deviceId: appId })).status, 200);
  r = await signup(jar(), 'ba_app2', { deviceId: appId });
  assert.strictEqual(r.status, 403); assert.strictEqual(r.body.code, 'bot_signup');
  assert.ok(!user('ba_app1') && !user('ba_app2')); step('the same app device id counts, whatever the cookies');

  // an admin is never deleted
  const g = jar();
  assert.strictEqual((await signup(g, 'ba_admin')).status, 200);
  assert.strictEqual((await signup(g, 'ba_after')).status, 200);
  assert.ok(user('ba_admin') && !user('ba_admin').deleted && user('ba_after')); step('an admin account is never deleted, and a sign-up after it goes through');

  // the same name twice is a double click
  const h = jar();
  assert.strictEqual((await signup(h, 'ba_click')).status, 200);
  assert.strictEqual((await signup(h, 'ba_click')).status, 409);
  assert.ok(user('ba_click') && !user('ba_click').deleted); step('a repeated username is a refused double click and deletes nothing');

  // switched off
  process.env.BOT_AUTO_DELETE = 'off';
  const i = jar();
  assert.strictEqual((await signup(i, 'ba_off1')).status, 200);
  assert.strictEqual((await signup(i, 'ba_off2')).status, 200);
  assert.ok(user('ba_off1') && user('ba_off2')); step('BOT_AUTO_DELETE=off turns it off');
  process.env.BOT_AUTO_DELETE = 'on';

  // the log
  let log = '';
  for (let n = 0; n < 20 && !log.includes('auto delete for botting'); n++) { log = (await store.getMeta('adminlog')) || ''; if (!log.includes('auto delete for botting')) await new Promise((x) => setTimeout(x, 50)); }
  assert.ok(log.includes('auto delete for botting') && log.includes('ba_one')); step('each automatic deletion is written to the admin log');

  console.log('\nbotauto-test: all passed');
})().catch((e) => { console.error('FAIL', e); process.exitCode = 1; }).finally(async () => { httpServer.close(); await cleanup(); process.exit(process.exitCode || 0); });
