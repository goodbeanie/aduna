// What the botting check looks for in one account: node server/botsignals-test.js
const assert = require('assert');
const { analyze, linkHosts, busiest, LIMITS } = require('./botsignals');

const now = Date.UTC(2026, 11, 11, 12);
const MIN = 60_000, DAY = 86_400_000;
const step = (m) => console.log('✓', m);
const user = (id, extra = {}) => ({ id, username: id, displayName: id, createdAt: now - 30 * DAY, ...extra });
const blocked = new Set(['evil.example']);
const own = new Set(['aduna.dpdns.org']);

let n = 0;
const msgs = {};
const say = (authorId, content, extra = {}) => { const id = 'm' + n++; msgs[id] = { id, authorId, channelId: 'c1', serverId: 's1', content, createdAt: now - MIN * 5 - n, mentions: [], ...extra }; };
const run = (users, extra = {}) => analyze({ users, messages: msgs, dms: {}, friendships: {}, now, blocked, own, ...extra });

// links
assert.deepStrictEqual(linkHosts('see https://Evil.Example/x and cheap.shop now', own), ['evil.example', 'cheap.shop']);
assert.deepStrictEqual(linkHosts('mail me@gmail.com, or https://aduna.dpdns.org/invite/abc, or www.aduna.dpdns.org', own), []);
step('links to other sites are found, own site and email addresses are not');

assert.strictEqual(busiest([0, 10_000, 20_000, 200_000], MIN), 3);
step('busiest minute');

// a normal person
say('chatty', 'hey, did anyone see the game last night?'); say('chatty', 'lol that was wild'); say('chatty', 'check this out https://youtu.be/abc');
let f = run([user('chatty')]);
assert.ok(!f.has('chatty')); step('someone chatting normally is not flagged');

// blocked link
say('phisher', 'free stuff here http://login.evil.example/claim');
f = run([user('phisher')]);
assert.strictEqual(f.get('phisher').risk, 'high');
assert.ok(f.get('phisher').reasons[0].includes('evil.example') && f.get('phisher').sample.includes('free stuff')); step('a link to a blocked site is high risk and shows the message');

// scam wording with a link
say('promo', 'FREE NITRO giveaway, click the link http://get-nitro.xyz');
f = run([user('promo')]);
assert.ok(f.get('promo').score >= 4 && f.get('promo').reasons.some((r) => /promo wording/.test(r))); step('scam wording with a link is flagged');

// repeats
for (let i = 0; i < 3; i++) say('repeater', 'join my server it is the best one');
assert.ok(run([user('repeater')]).get('repeater').reasons.some((r) => /same message sent 3 times/i.test(r)));
for (const c of ['c1', 'c2', 'c3']) say('spreader', 'hello everyone check my profile', { channelId: c });
assert.ok(run([user('spreader')]).get('spreader').reasons.some((r) => /3 channels/.test(r))); step('the same message again and in several channels is flagged');

// pings and bursts
for (let i = 0; i < LIMITS.pingMin; i++) say('pinger', 'look at this ' + i, { everyone: true });
assert.ok(run([user('pinger')]).get('pinger').reasons.some((r) => /ping everyone/.test(r)));
for (let i = 0; i < LIMITS.burstCount; i++) say('rapid', 'message number ' + i, { createdAt: now - MIN * 10 + i * 1000 });
assert.ok(run([user('rapid')]).get('rapid').reasons.some((r) => /inside a minute/.test(r))); step('pinging everyone and a burst of messages are flagged');

// a link in most messages
for (let i = 0; i < 4; i++) say('linky', 'new video https://example.org/' + i);
assert.ok(run([user('linky')]).get('linky').reasons.some((r) => /link to other sites/.test(r))); step('an account that mostly posts links is flagged');

// profile text
f = run([user('adbio', { bio: 'DM me for cheap followers, link in bio' }), user('linkname', { displayName: 'shop at cheap.shop' }), user('badlink', { links: [{ label: 'me', url: 'https://evil.example/me' }] }), user('plainbio', { bio: 'I like cats and long walks' }), user('friendlink', { links: [{ label: 'twitter', url: 'https://twitter.com/me' }] })]);
assert.ok(f.get('adbio').reasons.includes('Profile text sounds like an ad or a scam'));
assert.ok(f.get('linkname').reasons.includes('Link in the display name or bio'));
assert.strictEqual(f.get('badlink').risk, 'high');
assert.ok(!f.has('plainbio') && !f.has('friendlink')); step('profile ads and blocked links are flagged, ordinary profiles and links are not');

// reach
const dms = {}, friendships = {};
for (let i = 0; i < 12; i++) dms['d' + i] = { from: 'mass', to: 'p' + i, createdAt: now - MIN };
for (let i = 0; i < 30; i++) friendships['f' + i] = { from: 'asker', to: 'q' + i, createdAt: now - MIN };
friendships.old = { from: 'chatty', to: 'z', createdAt: now - 3 * DAY };
f = run([user('mass'), user('asker'), user('chatty')], { dms, friendships });
assert.ok(f.get('mass').reasons.some((r) => /Reached 12/.test(r)) && f.get('asker').risk === 'medium' && !f.has('chatty')); step('reaching many people in a day is flagged, old requests do not count');

// who is left out
say('boss', 'check https://evil.example');
f = run([user('boss'), user('gone', { deleted: true }), user('robot', { bot: true })], { skip: (u) => u.id === 'boss' });
assert.strictEqual(f.size, 0); step('skipped, deleted and bot accounts are never flagged');

// new account
say('fresh', 'free robux giveaway at https://get.top', { createdAt: now - MIN });
f = run([user('fresh', { createdAt: now - 2 * 3600_000 })]);
assert.ok(f.get('fresh').reasons.includes('Account is less than 3 days old')); step('a very new account gets a small extra mark');

// old messages
const old = { id: 'old1', authorId: 'ancient', channelId: 'c1', serverId: 's1', content: 'visit http://login.evil.example', createdAt: now - 40 * DAY, mentions: [] };
msgs.old1 = old;
assert.ok(!run([user('ancient')]).has('ancient')); step('messages older than two weeks are ignored');

console.log('\nbotsignals-test: all passed');
