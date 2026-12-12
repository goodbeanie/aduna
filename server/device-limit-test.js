// The optional accounts-per-browser limit: node server/device-limit-test.js
const assert = require('assert');
const { cleanup } = require('./test-env');
process.env.MAX_ACCOUNTS_PER_PERSON = '1'; // there is no limit by default; this test is about the optional limit
const S = require('./security');
const { httpServer, ready } = require('./index');
const store = require('./db'); // read store.db at the moment it is needed: it is replaced when the database loads

let base;
// a tiny cookie jar: one per "browser"
const jar = () => ({ cookie: '' });
async function signup(j, username, extra = {}) {
  const r = await fetch(base + '/api/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(j.cookie ? { Cookie: j.cookie } : {}) },
    body: JSON.stringify({ username, password: 'password123', publicKey: 'k', encPrivKey: { salt: 'a', iv: 'b', data: 'c' }, ...extra }),
  });
  for (const c of r.headers.getSetCookie()) if (c.startsWith('aduna_device=')) j.cookie = c.split(';')[0];
  return { status: r.status, headers: r.headers, ...(await r.json()) };
}
const step = (m) => console.log('✓', m);

(async () => {
  // helpers
  const t = S.newDeviceToken();
  assert.ok(/^[A-Za-z0-9_-]{43}$/.test(t));
  assert.strictEqual(S.readDeviceCookie({ cookie: 'aduna_device=' + t }, false), t);
  assert.strictEqual(S.readDeviceCookie({ cookie: 'aduna_device=short' }, false), '', 'a malformed value is ignored');
  assert.strictEqual(S.readDeviceCookie({ cookie: '__Host-aduna_device=' + t }, false), '', 'over http only the plain name counts');
  assert.ok(/HttpOnly/.test(S.deviceCookie(t)) && /Secure/.test(S.deviceCookie(t, { secure: true })));
  assert.ok(/^[0-9a-f]{64}$/.test(S.deviceKey(t)) && S.deviceKey(t) !== t);
  step('the device cookie is validated, httpOnly, and only its hash is kept');

  await ready;
  await new Promise((r) => httpServer.listen(0, r));
  base = 'http://127.0.0.1:' + httpServer.address().port;

  const a = jar();
  let r = await signup(a, 'devone');
  assert.strictEqual(r.status, 200); assert.ok(a.cookie.startsWith('aduna_device='), 'the first sign-up sets the device cookie');
  step('the first account works and sets the cookie');

  r = await signup(a, 'devtwo');
  assert.strictEqual(r.status, 403); assert.strictEqual(r.code, 'account_limit');
  assert.ok(!Object.values(store.db.users).some((u) => u.username === 'devtwo')); step('a second account on the same browser is refused and makes nothing');

  const stored = Object.values(store.db.users).find((u) => u.username === 'devone');
  assert.ok(/^[0-9a-f]{64}$/.test(stored.deviceKey) && !a.cookie.includes(stored.deviceKey)); step('the account keeps a hash, not the cookie');

  const b = jar();
  r = await signup(b, 'devfour');
  assert.strictEqual(r.status, 200); step('a different browser starts its own count');

  stored.deleted = true;
  r = await signup(a, 'devfive');
  assert.strictEqual(r.status, 200); step('deleting the account frees the place');

  const id1 = 'a'.repeat(64), id2 = 'b'.repeat(64);
  assert.strictEqual(S.readAppDeviceId(id1), id1);
  assert.strictEqual(S.readAppDeviceId('short'), '', 'a malformed app id is ignored');
  assert.strictEqual(S.readAppDeviceId('A'.repeat(64)), '', 'only lowercase hex counts');
  assert.ok(/^[0-9a-f]{64}$/.test(S.appDeviceKey(id1)) && S.appDeviceKey(id1) !== id1);
  step('the app id is validated and hashed again');

  r = await signup(jar(), 'appone', { deviceId: id1 });
  assert.strictEqual(r.status, 200);
  r = await signup(jar(), 'apptwo', { deviceId: id1 });
  assert.strictEqual(r.status, 403); assert.strictEqual(r.code, 'account_limit');
  assert.ok(!Object.values(store.db.users).some((u) => u.username === 'apptwo')); step('the same app id is refused even with fresh cookies');

  const app1 = Object.values(store.db.users).find((u) => u.username === 'appone');
  assert.ok(/^[0-9a-f]{64}$/.test(app1.appDeviceKey) && app1.appDeviceKey !== id1); step('the account keeps a hash of the app id, not the id');

  r = await signup(jar(), 'appthree', { deviceId: id2 });
  assert.strictEqual(r.status, 200); step('a different app id is a different device');

  r = await signup(jar(), 'appfour', { deviceId: 'not-an-id' });
  assert.strictEqual(r.status, 200); step('a bad app id is ignored and the cookie rule still applies');

  app1.deleted = true;
  r = await signup(jar(), 'appfive', { deviceId: id1 });
  assert.strictEqual(r.status, 200); step('deleting the account frees the app id');

  // an account from before these checks has no ids: signing in and opening the app fill in what is missing
  const old = Object.values(store.db.users).find((u) => u.username === 'appthree');
  delete old.deviceKey; delete old.appDeviceKey;
  const login = await fetch(base + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'appthree', password: 'password123' }) });
  assert.strictEqual(login.status, 200);
  const dev = login.headers.getSetCookie().find((c) => c.startsWith('aduna_device='));
  assert.ok(dev, 'signing in hands out a device cookie');
  assert.strictEqual(old.deviceKey, S.deviceKey(dev.split(';')[0].split('=')[1]));
  assert.ok(!old.appDeviceKey, 'the website sends no app id');
  step('signing in gives an old account its browser id');

  const auth = { 'Content-Type': 'application/json', Authorization: 'Bearer ' + (await login.json()).token };
  const opened = (body, cookie) => fetch(base + '/api/me/device', { method: 'POST', headers: { ...auth, ...(cookie ? { Cookie: cookie } : {}) }, body: JSON.stringify(body) });
  assert.strictEqual((await opened({ deviceId: 'not-an-id' })).status, 200);
  assert.ok(!old.appDeviceKey, 'a bad app id is ignored');
  await opened({ deviceId: id2 });
  assert.strictEqual(old.appDeviceKey, S.appDeviceKey(id2)); step('opening the app records its device id');
  await opened({ deviceId: 'd'.repeat(64) });
  assert.strictEqual(old.appDeviceKey, S.appDeviceKey(id2)); step('an id that is already stored is not replaced');

  delete old.deviceKey;
  const seen = S.newDeviceToken();
  await opened({}, 'aduna_device=' + seen);
  assert.strictEqual(old.deviceKey, S.deviceKey(seen)); step('opening Aduna in a browser records the cookie it already has');
  assert.strictEqual((await fetch(base + '/api/me/device', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status, 401); step('signed-out callers are refused');

  // the cookie is handed out on the first page load, before anyone signs up
  const page = (cookie, accept = 'text/html') => fetch(base + '/login', { headers: { Accept: accept, ...(cookie ? { Cookie: cookie } : {}) } });
  const given = (res) => res.headers.getSetCookie().find((c) => c.startsWith('aduna_device='));
  const first = given(await page(''));
  assert.ok(first && /HttpOnly/.test(first), 'a first page load sets the device cookie');
  const mine = first.split(';')[0];
  assert.ok(!given(await page(mine)), 'a browser that already has one is not given another');
  assert.ok(!given(await page('', '*/*')) && !given(await fetch(base + '/api/auth-options')) && !given(await fetch(base + '/assets/x.js', { headers: { Accept: 'text/html' } })), 'scripts, the API and assets get none');
  step('the first page load hands out the device cookie, once');
  const visitor = { cookie: mine };
  r = await signup(visitor, 'pagevisit');
  assert.strictEqual(r.status, 200);
  assert.strictEqual(Object.values(store.db.users).find((u) => u.username === 'pagevisit').deviceKey, S.deviceKey(mine.split('=')[1]));
  step('an account made after a page load keeps the hash of that cookie');

  console.log('\ndevice-limit-test: all passed');
})().catch((e) => { console.error('FAIL', e); process.exitCode = 1; }).finally(async () => { httpServer.close(); await cleanup(); process.exit(process.exitCode || 0); });
