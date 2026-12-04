// Channel permissions through the real server (needs TEST_DATABASE_URL like the other DB tests): node server/channelperms-flow-test.js
const assert = require('assert');
const { webcrypto: crypto } = require('crypto');
const { cleanup } = require('./test-env');
const { httpServer, ready } = require('./index');
const { io: connect } = require('socket.io-client');

let base;
async function call(p, { method = 'GET', body, token } = {}) {
  const r = await fetch(base + '/api' + p, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, ...(await r.json().catch(() => ({}))) };
}
const step = (m) => console.log('✓', m);
const once = (s, ev, ms = 8000) => new Promise((res, rej) => { const t = setTimeout(() => rej(new Error('timed out waiting for ' + ev)), ms); s.once(ev, (x) => { clearTimeout(t); res(x); }); });
async function makeUser(name) {
  const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveKey']);
  const pub = await crypto.subtle.exportKey('jwk', pair.publicKey);
  const r = await call('/register', { method: 'POST', body: { username: name, email: name + '@example.com', password: 'password123', publicKey: JSON.stringify({ kty: pub.kty, crv: pub.crv, x: pub.x, y: pub.y }), encPrivKey: { salt: 'a', iv: 'b', data: 'c' } } });
  assert.strictEqual(r.status, 200, 'register ' + JSON.stringify(r));
  return r;
}
const emit = (s, ev, p) => new Promise((res) => s.emit(ev, p, res));

(async () => {
  await ready;
  await new Promise((r) => httpServer.listen(0, r));
  base = 'http://localhost:' + httpServer.address().port;
  const owner = await makeUser('cpowner'), alice = await makeUser('cpalice');
  const T = (u) => u.token;
  const sv = (await call('/servers', { method: 'POST', body: { name: 'Side Rooms' }, token: T(owner) })).server;
  await call('/servers/join', { method: 'POST', body: { code: sv.inviteCode }, token: T(alice) });
  const id = sv.id;
  const add = async (name, type) => (await call(`/servers/${id}/channels`, { method: 'POST', body: { name, type }, token: T(owner) })).server.channels.find((c) => c.name === name).id;
  const secret = await add('secret', 'text'), lounge = await add('quiet', 'voice');
  const role = (await call(`/servers/${id}/roles`, { method: 'POST', body: { name: 'vip' }, token: T(owner) })).server.roles[0].id;
  const set = (cid, target, body, u = owner) => call(`/servers/${id}/channels/${cid}/permissions/${target}`, { method: 'PUT', body, token: T(u) });
  const seenBy = async (u) => (await call('/servers', { token: T(u) })).servers.find((s) => s.id === id).channels.map((c) => c.id);

  const sock = connect(base, { auth: { token: T(alice) }, extraHeaders: { origin: base } });
  await once(sock, 'connect');
  const got = [];
  sock.on('message:new', (m) => got.push(m.channelId));

  assert.strictEqual((await set(secret, 'everyone', { deny: ['viewChannel'] }, alice)).status, 403);
  const pushed = once(sock, 'server:update');
  assert.strictEqual((await set(secret, 'everyone', { deny: ['viewChannel'] })).status, 200);
  assert.ok(!(await pushed).channels.some((c) => c.id === secret));
  assert.ok(!(await seenBy(alice)).includes(secret));
  assert.ok((await seenBy(owner)).includes(secret));
  assert.strictEqual((await call(`/channels/${secret}/messages`, { token: T(alice) })).status, 403);
  assert.ok((await emit(sock, 'message:send', { channelId: secret, content: 'hi' })).error);
  const ownerSock = connect(base, { auth: { token: T(owner) }, extraHeaders: { origin: base } });
  await once(ownerSock, 'connect');
  assert.ok((await emit(ownerSock, 'message:send', { channelId: secret, content: 'quiet' })).ok);
  await new Promise((r) => setTimeout(r, 200));
  assert.ok(!got.includes(secret));
  step('a hidden channel is not listed, read, written or pushed to people without access');

  await set(secret, role, { allow: ['viewChannel'], deny: ['sendMessages'] });
  await call(`/servers/${id}/members/${alice.user.id}/roles`, { method: 'PUT', body: { roles: [role] }, token: T(owner) });
  assert.ok((await seenBy(alice)).includes(secret));
  assert.strictEqual((await call(`/channels/${secret}/messages`, { token: T(alice) })).status, 200);
  assert.ok((await emit(sock, 'message:send', { channelId: secret, content: 'hi' })).error);
  await emit(ownerSock, 'message:send', { channelId: secret, content: 'welcome' });
  await new Promise((r) => setTimeout(r, 200));
  assert.ok(got.includes(secret));
  step('a role opens the channel, and can still be read-only');

  assert.ok((await emit(sock, 'voice:join', { channelId: lounge })).ok);
  const kicked = once(sock, 'voice:kicked');
  await set(lounge, 'everyone', { deny: ['connect'] });
  await kicked;
  assert.ok((await emit(sock, 'voice:join', { channelId: lounge })).error);
  step('losing Connect drops someone from the voice channel');

  await call(`/servers/${id}/roles/${role}`, { method: 'DELETE', token: T(owner) });
  assert.ok(!(await seenBy(alice)).includes(secret));
  step('deleting a role takes its access with it');

  sock.close(); ownerSock.close();
  console.log('\nAll channel permission checks passed.');
  await cleanup();
  process.exit(0);
})().catch((e) => { console.error('\n✗ FAILED:', e); process.exit(1); });
