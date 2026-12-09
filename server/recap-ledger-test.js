// The recap's running totals without a database: node server/recap-ledger-test.js
const assert = require('assert');
const L = require('./recap-ledger');
const R = require('./recap');
const step = (m) => console.log('✓', m);
const at = (y, m, d, h = 12) => Date.UTC(y, m - 1, d, h);

const people = () => ({
  ann: { id: 'ann', username: 'ann', createdAt: at(2026, 1, 5) },
  bob: { id: 'bob', username: 'bob', createdAt: at(2026, 2, 5) },
  bot: { id: 'bot', username: 'bot', bot: true },
  gone: { id: 'gone', username: 'gone', deleted: true },
});
const started = (users) => {
  const led = L.createLedger();
  led.attach({ users: () => users });
  led.enable();
  return led;
};

{
  const users = people(), led = started(users);
  led.recordCreated('messages', { id: 'm1', authorId: 'ann', content: 'hi 😀😀', attachments: [{ id: 'f' }], createdAt: at(2026, 3, 1, 23) });
  led.recordCreated('dms', { id: 'd1', from: 'bob', to: 'ann', ciphertext: 'x', files: [], createdAt: at(2026, 3, 2, 8) });
  led.recordCreated('messages', { id: 'm2', authorId: 'bot', content: 'beep', createdAt: at(2026, 3, 1) });
  led.recordCreated('messages', { id: 'm3', authorId: 'gone', content: 'bye', createdAt: at(2026, 3, 1) });
  const a = users.ann.recap[2026];
  assert.strictEqual(a.messages, 1);
  assert.strictEqual(a.files, 1);
  assert.deepStrictEqual(a.emoji, { '😀': 2 });
  assert.deepStrictEqual(a.hours, { 23: 1 });
  assert.deepStrictEqual(a.days, { '03-01': 1 }, 'a person keeps the day without the year');
  assert.strictEqual(users.bob.recap[2026].messages, 1);
  assert.strictEqual(users.bot.recap, undefined, 'bots count for nothing');
  assert.strictEqual(users.gone.recap, undefined, 'neither do people who are gone');
  const t = led.totals();
  assert.strictEqual(t.years[2026].messages, 2);
  assert.strictEqual(t.years[2026].privateMessages, 1);
  assert.strictEqual(t.all.messages, 2);
  assert.strictEqual(t.years[2026].days['2026-03-01'], 1, 'everyone keeps the full date');
  assert.strictEqual(led.dirty, true);
  step('messages: counted on the person and for everyone, bots and deleted accounts left out');
}
{
  const users = people(), led = L.createLedger();
  led.attach({ users: () => users });
  led.recordCreated('messages', { id: 'm1', authorId: 'ann', content: 'x', createdAt: at(2026, 3, 1) });
  assert.strictEqual(users.ann.recap, undefined, 'nothing is counted before enable()');
  led.enable();
  led.recordCreated('messages', null);
  led.recordCreated('nope', {});
  assert.strictEqual(led.dirty, false, 'a bad record counts for nothing and does not throw');
  step('hooks: off until enabled, and a bad record is ignored');
}
{
  const users = people(), led = started(users);
  led.recordCreated('messages', { id: 'a', authorId: 'ann', content: 'old', createdAt: at(2026, 12, 31, 23) });
  led.recordCreated('messages', { id: 'b', authorId: 'ann', content: 'new', createdAt: at(2027, 1, 1, 0) });
  assert.strictEqual(users.ann.recap[2026].messages, 1);
  assert.strictEqual(users.ann.recap[2027].messages, 1, 'the new year starts from nothing');
  assert.strictEqual(led.totals().years[2026].messages, 1);
  assert.strictEqual(led.totals().years[2027].messages, 1);
  assert.strictEqual(led.totals().all.messages, 2, 'all time keeps going');
  assert.strictEqual(led.forBuild(2027).year.messages, 1);
  assert.strictEqual(led.forBuild(2030).year, null);
  step('yearly reset: each year has its own numbers, all time never resets');
}
{
  const users = people(), led = started(users);
  led.reacted('ann', at(2026, 4, 1));
  led.reacted('bot', at(2026, 4, 1));
  led.voted('bob', at(2026, 4, 1));
  led.call({ outcome: 'completed', a: 'ann', b: 'bob', seconds: 600, startedAt: at(2026, 4, 2) });
  led.call({ outcome: 'completed', a: 'ann', b: 'bob', seconds: 100, startedAt: at(2026, 4, 3) });
  led.call({ outcome: 'missed', a: 'ann', b: 'bob', seconds: 0, startedAt: at(2026, 4, 3) });
  led.call({ outcome: 'completed', group: true, a: 'ann', b: null, seconds: 999, startedAt: at(2026, 4, 3) });
  led.friends('ann', 'bob', at(2026, 4, 4));
  led.joined(users.ann);
  led.joined(users.bot);
  led.serverMade(at(2026, 5, 1));
  const y = led.totals().years[2026];
  assert.strictEqual(y.reactions, 1, 'a bot reacting is not counted');
  assert.strictEqual(y.pollVotes, 1);
  assert.strictEqual(y.callSeconds, 700, 'only answered 1:1 calls');
  assert.strictEqual(y.longestCall, 600, 'longest is the biggest, not a sum');
  assert.strictEqual(y.friendships, 1);
  assert.strictEqual(y.joined, 1);
  assert.strictEqual(y.serversCreated, 1);
  assert.strictEqual(users.ann.recap[2026].callSeconds, 700);
  assert.strictEqual(users.bob.recap[2026].friends, 1);
  step('reactions, votes, calls, friends, joins and servers');
}
{
  const users = people(), led = started(users);
  const post = { id: 'p1', authorId: 'ann', createdAt: at(2026, 6, 1), likes: [], comments: [], viewers: [] };
  led.post(post);
  led.postLiked(post, 'bob', at(2026, 6, 2));
  led.postLiked(post, 'bob', at(2026, 6, 3));
  led.postLiked(post, 'ann', at(2026, 6, 3));
  led.postCommented(post, 'bob', at(2026, 6, 2), true);
  led.postCommented(post, 'bob', at(2026, 6, 2), false);
  led.postViewed(post, 'bob', at(2026, 6, 2), true);
  led.postViewed(post, 'bob', at(2026, 6, 4), false);
  led.postShared(post, 'bob', at(2026, 6, 2));
  const a = users.ann.recap[2026], b = users.bob.recap[2026];
  assert.strictEqual(a.posts, 1);
  assert.strictEqual(a.postLikes, 1, 'liking, taking it back and liking again counts once; the author does not count');
  assert.strictEqual(a.postComments, 2, 'every comment counts for the author');
  assert.strictEqual(a.postViews, 2, 'every view counts for the author');
  assert.strictEqual(b.postsLiked, 1);
  assert.strictEqual(b.postsCommented, 1, 'one post commented on, however many comments');
  assert.strictEqual(b.postsViewed, 1);
  assert.strictEqual(b.postsShared, 1);
  assert.strictEqual(users.ann.recap[2026].postsLiked, undefined, 'the author liking their own post counts for nothing');
  step('posts: likes once per person, comments and views for the author, different posts for the viewer');
}
{
  const users = people(), led = started(users);
  led.seed({ users }, at(2026, 1, 1)); // a record only counts as saved once it has been seeded
  led.recordCreated('messages', { id: 'm1', authorId: 'ann', content: 'x', createdAt: at(2026, 3, 1) });
  const json = led.dump();
  const again = L.createLedger();
  assert.strictEqual(again.load(json), true);
  assert.deepStrictEqual(again.totals(), led.totals(), 'what is saved is what comes back');
  assert.strictEqual(again.dirty, false);
  assert.strictEqual(again.load('{not json'), false);
  assert.strictEqual(again.load(JSON.stringify({ v: 1, seededAt: null, years: {}, all: {} })), false, 'a record that was never seeded is not trusted');
  assert.strictEqual(again.load(JSON.stringify({ v: 2, seededAt: 1, years: {}, all: {} })), false, 'an unknown version is not trusted');
  step('saving: dump and load round trip, a bad record is refused');
}
{
  const users = people();
  const db = {
    users,
    messages: {
      m1: { id: 'm1', authorId: 'ann', content: 'a', createdAt: at(2025, 12, 31), reactions: { '👍': ['bob', 'bot'] } },
      m2: { id: 'm2', authorId: 'ann', content: 'b', createdAt: at(2026, 2, 1), poll: { options: [{ votes: ['bob'] }, { votes: ['bob', 'ann'] }] } },
    },
    dms: { d1: { id: 'd1', from: 'bob', to: 'ann', files: ['x', 'y'], createdAt: at(2026, 2, 2) } },
    gmsgs: {},
    calllog: { c1: { id: 'c1', outcome: 'completed', a: 'ann', b: 'bob', seconds: 60, startedAt: at(2026, 2, 3) } },
    friendships: { 'ann:bob': { from: 'ann', to: 'bob', status: 'friends', acceptedAt: at(2026, 2, 4) }, 'ann:x': { from: 'ann', to: 'x', status: 'pending' } },
    posts: { p1: { id: 'p1', authorId: 'ann', createdAt: at(2026, 3, 1), likes: ['bob', 'ann'], comments: [{ id: 'c', by: 'bob' }, { id: 'd', by: 'ann' }], views: 4, viewers: ['bob'], shares: ['bob'] } },
    servers: { s1: { id: 's1', createdAt: at(2026, 3, 5) }, s2: { id: 's2' } },
  };
  users.ann.recap = { 2026: { messages: 999, credits: 7 } };
  const led = L.createLedger();
  led.seed(db, at(2026, 8, 1));
  led.attach({ users: () => users });
  const t = led.totals();
  assert.strictEqual(t.seededAt, at(2026, 8, 1));
  assert.strictEqual(users.ann.recap[2026].messages, 1, 'a seed starts the numbers over, so seeding twice cannot count twice');
  assert.strictEqual(users.ann.recap[2026].credits, 7, 'and leaves the counters it does not own alone');
  assert.strictEqual(t.years[2025].messages, 1, 'each thing goes under the year it was made');
  assert.strictEqual(t.years[2026].messages, 2);
  assert.strictEqual(t.years[2025].reactions, 1);
  assert.strictEqual(t.years[2026].pollVotes, 2, 'each person once per poll');
  assert.strictEqual(t.years[2026].callSeconds, 60);
  assert.strictEqual(t.years[2026].friendships, 1);
  assert.strictEqual(t.years[2026].serversCreated, 1, 'a server with no date cannot be placed in a year');
  assert.strictEqual(t.years[2026].postLikes, 1);
  assert.strictEqual(t.years[2026].postComments, 1);
  assert.strictEqual(t.years[2026].postViews, 4);
  assert.deepStrictEqual(db.posts.p1.recapLikes.sort(), ['ann', 'bob'], 'the seed remembers who it counted');
  led.seed(db, at(2026, 8, 2));
  assert.strictEqual(led.totals().years[2026].messages, 2, 'seeding again gives the same totals');
  led.enable();
  led.postLiked(db.posts.p1, 'bob', at(2026, 8, 3));
  assert.strictEqual(led.totals().years[2026].postLikes, 1, 'a like the seed already counted is not counted again');
  step('seed: counts what is there under the year it was made, safe to repeat');
}
{
  const users = people();
  const db = { users, messages: { m1: { id: 'm1', authorId: 'ann', content: 'hi', createdAt: at(2026, 3, 1) }, m2: { id: 'm2', authorId: 'ann', content: 'yo', createdAt: at(2026, 3, 2) } } };
  const led = L.createLedger();
  led.seed(db, at(2026, 8, 1));
  led.attach({ users: () => users });
  led.enable();
  delete db.messages.m1;
  const built = R.buildAll({ users, messages: db.messages }, 2026, () => 0, { ledger: led.forBuild(2026) });
  assert.strictEqual(built.global.messages, 2, 'a deleted message is still in the numbers');
  assert.strictEqual(built.users.ann.messages, 2);
  assert.strictEqual(built.global.allTime.messages, 2);
  const plain = R.buildAll({ users, messages: db.messages }, 2026, () => 0);
  assert.strictEqual(plain.global.messages, 1, 'without the totals it is what is left, as before');
  assert.strictEqual(plain.global.allTime, undefined);
  step('recap: what was deleted still counts, and all time is added');
}
{
  const led = L.createLedger();
  const bucket = {};
  L.put(bucket, { emoji: { a: 1, b: 1, c: 1 } }, { emoji: 2 });
  assert.deepStrictEqual(bucket.emoji, { a: 1, b: 1 }, 'a full map takes no new keys');
  L.put(bucket, { emoji: { a: 2 } }, { emoji: 2 });
  assert.strictEqual(bucket.emoji.a, 3, 'but the keys it has keep counting');
  L.put(bucket, { longestCall: 5 }, {}); L.put(bucket, { longestCall: 3 }, {});
  assert.strictEqual(bucket.longestCall, 5);
  L.put(bucket, { messages: -4, files: NaN }, {});
  assert.strictEqual(bucket.messages, undefined);
  void led;
  step('put: caps, maximums and bad numbers');
}

console.log('recap ledger tests passed');
