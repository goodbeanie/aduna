// A person deleting their own account (POST /api/me/delete): hidden for 3 days, restorable, then gone for good. node server/account-delete-test.js
const assert = require('assert');
const { cleanup } = require('./test-env');
const { httpServer, ready, deletionSweep } = require('./index');
const { io: connect } = require('socket.io-client');
const store = require('./db');
require('./features').REGISTRY.find((f) => f.id === 'account-delete').live = true; // the route is gated until a release lists it

let base;
async function call(p, { method = 'GET', body, token } = {}) {
  const r = await fetch(base + '/api' + p, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, ...(await r.json().catch(() => ({}))) };
}
const once = (s, ev, ms = 3000) => new Promise((res, rej) => { const t = setTimeout(() => rej(new Error('timed out waiting for ' + ev)), ms); s.once(ev, (x) => { clearTimeout(t); res(x); }); });
const ack = (s, ev, p) => new Promise((res) => s.emit(ev, p, res));
const step = (m) => console.log('✓', m);
const reg = async (u) => { const r = await call('/register', { method: 'POST', body: { username: u, email: u + '@example.com', password: 'password123', publicKey: 'pk' + u, encPrivKey: { salt: 'a', iv: 'b', data: 'c' } } }); assert.strictEqual(r.status, 200, 'register ' + u); return r; };
// the server allows 8 socket events per 5 s per connection, so each section takes fresh connections
const sock = async (token) => { const s = connect(base, { auth: { token }, extraHeaders: { origin: base } }); await once(s, 'connect'); return s; };
const upload = async (token, kind, target, bytes) => {
  const r = await fetch(`${base}/api/files?kind=${kind}&target=${target}`, { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/octet-stream' }, body: bytes });
  return { status: r.status, ...(await r.json()) };
};
const getFile = (token, id) => fetch(`${base}/api/files/${id}`, { headers: { Authorization: 'Bearer ' + token } });

ready.then(() => httpServer.listen(0, async () => {
  base = 'http://127.0.0.1:' + httpServer.address().port;
  try {
    const alice = await reg('ad_alice'), bob = await reg('ad_bob'), carol = await reg('ad_carol');
    const A = alice.user.id, B = bob.user.id, C = carol.user.id;
    const hub = (await call('/servers', { method: 'POST', token: alice.token, body: { name: 'Hub' } })).server;
    const cid = hub.channels[0].id;
    for (const u of [bob, carol]) assert.strictEqual((await call('/servers/join', { method: 'POST', token: u.token, body: { code: hub.inviteCode } })).status, 200);
    const mine = (await call('/servers', { method: 'POST', token: bob.token, body: { name: 'BobsPlace' } })).server;

    await call('/friends/request', { method: 'POST', token: bob.token, body: { username: 'ad_alice' } });
    assert.strictEqual((await call(`/friends/${B}/accept`, { method: 'POST', token: alice.token })).status, 200);
    await call('/friends/request', { method: 'POST', token: bob.token, body: { username: 'ad_carol' } });
    assert.strictEqual((await call(`/friends/${B}/accept`, { method: 'POST', token: carol.token })).status, 200);

    // channel: alice's message and poll, bob and carol react and vote, bob writes a message and sends a file
    let sa = await sock(alice.token), sb = await sock(bob.token), sc = await sock(carol.token);
    let next = once(sb, 'message:new');
    assert.ok((await ack(sa, 'message:send', { channelId: cid, content: 'hello everyone' })).ok);
    const m1 = await next;
    next = once(sb, 'message:new');
    assert.ok((await ack(sa, 'message:send', { channelId: cid, content: '', poll: { question: 'Pizza?', options: ['Yes', 'No'], multi: false } })).ok);
    const m2 = await next;
    for (const s of [sb, sc]) {
      assert.ok((await ack(s, 'reaction:toggle', { kind: 'channel', messageId: m1.id, emoji: '👍' })).ok);
      assert.ok((await ack(s, 'poll:vote', { messageId: m2.id, options: ['o0'] })).ok);
    }
    assert.ok((await ack(sb, 'message:send', { channelId: cid, content: 'from bob' })).ok);
    const up = await upload(bob.token, 'channel', cid, Buffer.from('bob-file-' + 'x'.repeat(50)));
    assert.strictEqual(up.status, 200);
    assert.ok((await ack(sb, 'message:send', { channelId: cid, content: 'a file', attachments: [{ id: up.id, name: 'a.txt', type: 'text/plain' }] })).ok);
    [sa, sb, sc].forEach((s) => s.close());

    // direct messages: bob to alice, alice to bob, bob to carol
    sa = await sock(alice.token); sb = await sock(bob.token);
    assert.ok((await ack(sb, 'dm:send', { to: A, ciphertext: 'ct1', iv: 'iv' })).ok);
    assert.ok((await ack(sa, 'dm:send', { to: B, ciphertext: 'ct2', iv: 'iv' })).ok);
    assert.ok((await ack(sb, 'dm:send', { to: C, ciphertext: 'ct3', iv: 'iv' })).ok);
    [sa, sb].forEach((s) => s.close());
    assert.strictEqual(Object.values(store.db.dms).length, 3);

    // records that only the database tests can reach: games, an artist's items, and what bob left in Hub
    store.db.wordle[B] = { marker: 1 };
    store.db.badges.it_free = { id: 'it_free', kind: 'badge', name: 'Splash', artistId: B, status: 'approved', price: 50, image: null };
    store.db.badges.it_sold = { id: 'it_sold', kind: 'badge', name: 'Wave', artistId: B, createdBy: B, status: 'approved', price: 70, image: null };
    store.db.users[C].badges = ['it_sold'];
    const hubRec = store.db.servers[hub.id];
    hubRec.sounds = [{ id: 's1', name: 'honk', emoji: '', audio: 'a'.repeat(16), mime: 'audio/wav', by: B, at: 1 }];
    hubRec.webhooks = [{ id: 'h1', name: 'ci', kind: 'generic', userId: B, by: 'ad_bob', tokenHash: 'x', createdAt: 1, lastUsedAt: null, uses: 0 }];
    const soon = Date.now() + 3600_000;
    hubRec.gatherings = [
      { id: 'g1', title: 'bob night', by: B, at: 1, startsAt: soon, endsAt: soon + 3600_000, rsvps: { [B]: 'yes' }, reminded: {} },
      { id: 'g2', title: 'carol night', by: C, at: 1, startsAt: soon, endsAt: soon + 3600_000, rsvps: { [C]: 'yes', [B]: 'maybe' }, reminded: {} },
    ];
    hubRec.automodLog = [{ id: 'l1', at: 1, userId: B, channelId: cid, rule: 'words', what: 'x', action: 'blocked', preview: 'secret words' }, { id: 'l2', at: 2, userId: C, channelId: cid, rule: 'words', what: 'x', action: 'blocked', preview: 'other' }];
    hubRec.channels[0].todos = [{ id: 't1', text: 'bob task', by: B, at: 1, done: false, doneBy: null }, { id: 't2', text: 'carol task', by: C, at: 1, done: true, doneBy: B, doneAt: 2 }];
    // what other people kept about bob, and what bob filed
    store.db.users[C].blocked = [B, A]; store.db.users[C].mutedDms = [B]; store.db.users[C].hiddenDms = { [B]: 1, [A]: 2 };
    const ends = Date.now() + 3600_000;
    hubRec.boosts = [{ id: 'b1', userId: B, level: 1, credits: 0, startedAt: 1, endsAt: ends }, { id: 'b2', userId: C, level: 1, credits: 0, startedAt: 1, endsAt: ends }];
    hubRec.reports = [{ by: B, reason: 'spam', at: 1 }, { by: C, reason: 'spam', at: 2 }];
    store.db.users[A].reports = [{ by: B, reason: 'spam', at: 1 }];

    // the checks before anything is deleted
    let r = await call('/me/delete', { method: 'POST', token: bob.token, body: { confirm: 'someone_else', password: 'password123' } });
    assert.strictEqual(r.status, 400, 'the username has to be typed exactly');
    r = await call('/me/delete', { method: 'POST', token: bob.token, body: { confirm: 'ad_bob', password: 'wrong password' } });
    assert.ok(r.status >= 400 && r.status < 500, 'a wrong password deletes nothing, got ' + r.status);
    assert.ok(!store.db.users[B].deleted, 'still there after the refusals');
    assert.strictEqual((await call('/me/delete', { method: 'POST', body: { confirm: 'ad_bob', password: 'password123' } })).status, 401, 'signed-out requests are refused');
    step('the username and password are both needed');

    const asked = Date.now();
    r = await call('/me/delete', { method: 'POST', token: bob.token, body: { confirm: 'AD_BOB', password: 'password123' } });
    assert.strictEqual(r.status, 200, JSON.stringify(r));
    assert.ok(Math.abs(r.due - (asked + 3 * 24 * 3600_000)) < 60_000, 'due in 3 days');
    assert.ok(store.db.users[B].pendingDelete && !store.db.users[B].deleted, 'waiting, not deleted');
    assert.strictEqual((await call('/servers', { token: bob.token })).status, 401, 'every session is gone');
    assert.strictEqual(Object.values(store.db.dms).length, 3, 'nothing is erased yet');
    assert.ok(store.db.servers[mine.id], 'their server is still there');
    step('asking to delete hides the account, signs it out and erases nothing yet');

    assert.deepStrictEqual((await call('/friends', { token: alice.token })).friends.map((f) => f.id), [], 'not in alice\'s friends');
    assert.strictEqual((await call(`/users/${B}`, { token: alice.token })).status, 404, 'no profile');
    assert.deepStrictEqual((await call('/dms', { token: alice.token })).conversations, [], 'no chat in the list');
    assert.strictEqual((await call(`/dms/${B}/messages`, { token: alice.token })).status, 404, 'no chat history');
    assert.ok(!(await call(`/channels/${cid}/messages`, { token: alice.token })).messages.some((m) => m.authorId === B), 'nothing they wrote in the channel');
    const hubSeen = (await call('/servers', { token: alice.token })).servers.find((x) => x.id === hub.id);
    assert.ok(!hubSeen.members.some((m) => m.id === B), 'not in the member list');
    assert.strictEqual((await call('/friends/request', { method: 'POST', token: alice.token, body: { username: 'ad_bob' } })).status, 404, 'cannot be found to add');
    sa = await sock(alice.token);
    assert.ok((await ack(sa, 'dm:send', { to: B, ciphertext: 'ct9', iv: 'iv' })).error, 'no new messages to them');
    sa.close();
    assert.strictEqual(Object.values(store.db.dms).length, 3, 'and nothing was saved');
    step('friends, profile, chats, channel history and member lists no longer show them');

    r = await call('/login', { method: 'POST', body: { username: 'ad_bob', password: 'password123' } });
    assert.deepStrictEqual([r.status, r.code], [403, 'pending_deletion']);
    assert.ok(r.deleteAt > Date.now(), 'the page is told when it ends');
    assert.strictEqual((await call('/login', { method: 'POST', body: { username: 'ad_bob', password: 'nope' } })).status, 401, 'a wrong password is told nothing');
    assert.strictEqual((await call('/restore-account', { method: 'POST', body: { username: 'ad_bob', password: 'nope' } })).status, 401, 'restoring needs the password');
    assert.ok(store.db.users[B].pendingDelete, 'still waiting after a wrong password');
    step('logging in says the account is scheduled for deletion, and only to the right password');

    r = await call('/restore-account', { method: 'POST', body: { username: 'ad_bob', password: 'password123' } });
    assert.strictEqual(r.status, 200, JSON.stringify(r));
    assert.ok(r.token && !store.db.users[B].pendingDelete, 'restored and signed in');
    assert.strictEqual((await call('/servers', { token: r.token })).status, 200);
    assert.deepStrictEqual((await call('/friends', { token: alice.token })).friends.map((f) => f.id), [B], 'back in the friends list');
    assert.strictEqual((await call(`/users/${B}`, { token: alice.token })).status, 200, 'and the profile');
    assert.strictEqual((await call(`/dms/${B}/messages`, { token: alice.token })).messages.length, 2, 'the chat with its messages is back');
    assert.strictEqual((await call('/restore-account', { method: 'POST', body: { username: 'ad_bob', password: 'password123' } })).status, 400, 'nothing to restore twice');
    step('restoring brings everything back');

    r = await call('/me/delete', { method: 'POST', token: (await call('/login', { method: 'POST', body: { username: 'ad_bob', password: 'password123' } })).token, body: { confirm: 'ad_bob', password: 'password123' } });
    assert.strictEqual(r.status, 200, JSON.stringify(r));
    assert.deepStrictEqual(await deletionSweep(), { deleted: 0 }, 'not due yet');
    assert.ok(store.db.users[B].pendingDelete && Object.values(store.db.dms).length === 3, 'still waiting');
    store.db.users[B].pendingDelete.due = Date.now() - 1000;
    assert.deepStrictEqual(await deletionSweep(), { deleted: 1 }, 'the 3 days are over');

    const u = store.db.users[B];
    assert.ok(u.deleted && !u.pendingDelete && !u.email && !u.bio && u.displayName === 'Deleted user' && u.username !== 'ad_bob', 'only the empty shell is left');
    assert.strictEqual((await call('/login', { method: 'POST', body: { username: 'ad_bob', password: 'password123' } })).status, 401, 'and it cannot be restored any more');
    step('after the 3 days the account is an empty shell');

    assert.strictEqual(Object.values(store.db.dms).length, 0, 'DMs are gone for the other people too');
    assert.ok(!Object.values(store.db.messages).some((m) => m.authorId === B), 'no channel message of theirs is left');
    assert.strictEqual((await getFile(alice.token, up.id)).status, 404, 'their file is gone');
    assert.ok(!store.db.servers[mine.id], 'a server they owned is deleted');
    assert.ok(!Object.values(store.db.friendships).some((f) => f.from === B || f.to === B), 'no friendships');
    assert.deepStrictEqual(store.db.servers[hub.id].members.sort(), [A, C].sort(), 'they left the server they did not own');
    step('messages, DMs, files, owned servers and friendships are gone');

    assert.deepStrictEqual(store.db.messages[m1.id].reactions['👍'], [C], 'their reaction on alice\'s message is taken off');
    assert.deepStrictEqual(store.db.messages[m2.id].poll.options[0].votes, [C], 'and their poll vote');
    assert.ok(!(B in store.db.wordle), 'their game record is gone');
    step('reactions, votes and game records are gone');

    assert.ok(!store.db.badges.it_free, 'an item nobody owns is deleted');
    assert.ok(store.db.badges.it_sold && store.db.badges.it_sold.price === null && !store.db.badges.it_sold.artistId && !store.db.badges.it_sold.createdBy, 'an item someone bought stays for them, off sale and unlinked');
    assert.deepStrictEqual(store.db.users[C].badges, ['it_sold'], 'the buyer keeps it');
    step('shop items: unsold ones go, bought ones stay for their owners');

    const h = store.db.servers[hub.id];
    assert.deepStrictEqual([h.sounds.length, h.webhooks.length], [0, 0], 'sounds and webhooks they made');
    assert.deepStrictEqual(h.gatherings.map((g) => g.id), ['g2'], 'their event is gone');
    assert.deepStrictEqual(Object.keys(h.gatherings[0].rsvps), [C], 'and their RSVP on someone else\'s');
    assert.deepStrictEqual(h.automodLog.map((l) => l.id), ['l2'], 'the automod log keeps nothing of theirs');
    assert.deepStrictEqual(h.channels[0].todos.map((t) => [t.id, t.doneBy]), [['t2', null]], 'their to-do items, and the ticks they made');
    step('what they added in a server they only belonged to is gone');

    const carolRec = store.db.users[C];
    assert.deepStrictEqual([carolRec.blocked, carolRec.mutedDms, carolRec.hiddenDms], [[A], [], { [A]: 2 }], 'other people no longer hold their id in blocks, mutes or hidden chats');
    assert.deepStrictEqual(h.boosts.map((x) => x.userId), [C], 'the boost they paid for is gone');
    assert.deepStrictEqual(h.reports.map((x) => x.by), [C], 'the reports they filed are gone');
    assert.deepStrictEqual(store.db.users[A].reports, [], 'including the one on an account');
    step('what other people kept about them, their boosts and their reports are gone');

    const again = await reg('ad_bob');
    assert.ok(again.token, 'the username and email can be registered again');
    step('the username is free again');

    console.log('ALL PASSED');
  } catch (e) { console.error('FAIL', e); process.exitCode = 1; }
  await cleanup();
  process.exit();
}));
