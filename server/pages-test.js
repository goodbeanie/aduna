// Which page each address gives: node server/pages-test.js (needs the client built: npm run build)
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { cleanup } = require('./test-env');

const dist = path.join(__dirname, '..', 'client', 'dist');
if (!fs.existsSync(path.join(dist, 'index.html')) || !fs.existsSync(path.join(dist, 'landing.html'))) {
  console.log('pages-test: skipped, client/dist is not built');
  process.exit(0);
}
const appHtml = fs.readFileSync(path.join(dist, 'index.html'), 'utf8');
const landingHtml = fs.readFileSync(path.join(dist, 'landing.html'), 'utf8');
assert.notStrictEqual(appHtml, landingHtml);

const { httpServer, ready } = require('./index');
const step = (m) => console.log('✓', m);

let base;
const get = (p, { cookie, ua } = {}) => fetch(base + p, {
  redirect: 'manual',
  headers: { Accept: 'text/html', ...(cookie ? { Cookie: cookie } : {}), ...(ua ? { 'User-Agent': ua } : {}) },
});
const isApp = async (res, what) => { assert.strictEqual(res.status, 200, what); assert.strictEqual(await res.text(), appHtml, what + ' is the app'); };
const isLanding = async (res, what) => { assert.strictEqual(res.status, 200, what); assert.strictEqual(await res.text(), landingHtml, what + ' is the public page'); };
const goesTo = (res, where, what) => { assert.strictEqual(res.status, 302, what); assert.strictEqual(res.headers.get('location'), where, what); };

(async () => {
  await ready;
  await new Promise((r) => httpServer.listen(0, r));
  base = 'http://127.0.0.1:' + httpServer.address().port;

  const json = { 'Content-Type': 'application/json' };
  const made = await fetch(base + '/api/register', { method: 'POST', headers: json, body: JSON.stringify({ username: 'pageuser', password: 'password123', publicKey: 'k', encPrivKey: { salt: 'a', iv: 'b', data: 'c' } }) });
  assert.strictEqual(made.status, 200);
  const login = await fetch(base + '/api/login', { method: 'POST', headers: { ...json, 'X-Session': 'cookie' }, body: JSON.stringify({ username: 'pageuser', password: 'password123' }) });
  const cookie = login.headers.getSetCookie().find((c) => c.startsWith('aduna_session=')).split(';')[0];

  await isLanding(await get('/home'), '/home');
  await isLanding(await get('/home', { cookie }), '/home signed in');
  step('/home is the public page, for anyone');

  goesTo(await get('/'), '/home', 'signed-out /');
  const plain = await get('/');
  assert.ok(/no-store/.test(plain.headers.get('cache-control') || ''), 'the redirect is not cached');
  assert.ok(/cookie/i.test(plain.headers.get('vary') || '') && /user-agent/i.test(plain.headers.get('vary') || ''), '/ varies on the cookie and the app');
  step('a signed-out visit to / goes to /home');

  await isApp(await get('/', { cookie }), '/ signed in');
  step('a signed-in visit to / is the app');

  await isApp(await get('/?n=d:1'), '/?n= signed out');
  await isApp(await get('/?google=1'), '/?google=1 signed out');
  await isApp(await get('/?credits=paid'), '/?credits=paid signed out');
  step('a / with a query is the app, even signed out');

  const desktopUa = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) aduna-desktop/1.4.123 Chrome/124.0.0.0 Electron/30.0.0 Safari/537.36';
  const androidUa = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/124.0.0.0 Mobile Safari/537.36 AdunaAndroid/1.0';
  goesTo(await get('/', { ua: desktopUa }), '/login', 'desktop app signed out');
  goesTo(await get('/', { ua: androidUa }), '/login', 'Android app signed out');
  await isApp(await get('/', { ua: desktopUa, cookie }), 'desktop app signed in');
  await isApp(await get('/', { ua: androidUa, cookie }), 'Android app signed in');
  goesTo(await get('/', { ua: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0.0.0 Safari/537.36' }), '/home', 'a plain browser');
  step('the desktop and Android apps go to /login when signed out and get the app when signed in');

  goesTo(await get('/app'), '/', '/app');
  goesTo(await get('/app/'), '/', '/app/');
  goesTo(await get('/app?n=d:1&focus=1'), '/?n=d:1&focus=1', '/app with a notification target');
  goesTo(await get('/app?storage=paid&session_id=cs_1', { cookie }), '/?storage=paid&session_id=cs_1', '/app with a Stripe return');
  step('/app goes to / and keeps its query');

  for (const p of ['/login', '/register']) { await isApp(await get(p), p); await isApp(await get(p, { cookie }), p + ' signed in'); }
  step('/login and /register are the app');

  for (const p of ['/payments', '/affiliate', '/dev', '/art', '/posts', '/posts/abc123']) {
    goesTo(await get(p), '/login', p + ' signed out');
    assert.notStrictEqual((await get(p, { cookie })).status, 302, p + ' signed in stays');
  }
  step('pages that need an account send a signed-out visitor to /login');

  goesTo(await get('/admin'), '/', '/admin signed out');
  step('/admin sends everyone without the role to /');

  console.log('\npages-test: all passed');
})().catch((e) => { console.error('FAIL', e); process.exitCode = 1; }).finally(async () => { httpServer.close(); await cleanup(); process.exit(process.exitCode || 0); });
