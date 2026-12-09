// Post rules without a database: node server/posts-test.js
const assert = require('assert');
const P = require('./posts');
const step = (m) => console.log('ok -', m);
const NOW = 1_700_000_000_000;
const DAY = 86_400_000;
const post = (o = {}) => P.makePost({ id: 'p1', authorId: 'ann', text: 'hello', now: NOW, ...o });

{
  assert.strictEqual(P.cleanText('  a\r\nb\u0007\u202e  ', 50), 'a\nb');
  assert.strictEqual(P.cleanText('a\n\n\n\n\nb', 50), 'a\n\nb', 'three blank lines become one');
  assert.strictEqual(P.cleanText('x'.repeat(11), 10), undefined, 'too long');
  assert.strictEqual(P.cleanText('😀'.repeat(10), 10), '😀'.repeat(10), 'counted in characters, not code units');
  for (const v of [5, null, undefined, {}, ['a']]) assert.strictEqual(P.cleanText(v, 10), null, 'not a string: ' + JSON.stringify(v));
  step('text is cleaned, trimmed and measured in characters');
}
{
  assert.deepStrictEqual(P.cleanInput({ text: ' hi ' }), { text: 'hi', attach: null, tags: [] });
  assert.deepStrictEqual(P.cleanInput({ text: '' }, { hasImage: true }), { text: '', attach: null, tags: [] }, 'a picture alone is a post');
  assert.deepStrictEqual(P.cleanInput({}, { hasImage: true }), { text: '', attach: null, tags: [] });
  assert.match(P.cleanInput({ text: '   ' }).error, /Write something/);
  assert.match(P.cleanInput({}).error, /Write something/);
  assert.match(P.cleanInput({ text: 7 }).error, /Bad text/);
  assert.match(P.cleanInput({ text: 'x'.repeat(2001) }).error, /2000/);
  for (const x of [null, undefined, 'x', [], 5]) assert.ok(P.cleanInput(x, { hasImage: true }).text === '', 'a bad body is an empty one: ' + JSON.stringify(x));
  step('a post needs text or a picture');
}
{
  const ok = P.cleanInput({ text: 'look', attach: { kind: 'server', id: 'abc_123', extra: 'dropped' } });
  assert.deepStrictEqual(ok.attach, { kind: 'server', id: 'abc_123' }, 'only kind and id are kept');
  assert.deepStrictEqual(P.cleanInput({ text: 'x', attach: { kind: 'item', id: 'shop-gem' } }).attach, { kind: 'item', id: 'shop-gem' });
  assert.strictEqual(P.cleanInput({ text: 'x', attach: null }).attach, null);
  for (const a of ['server', [], { kind: 'user', id: 'a' }, { kind: 'server' }, { kind: 'server', id: 5 }, { kind: 'server', id: '../x' }, { kind: 'item', id: 'a'.repeat(65) }, { kind: 'item', id: '' }]) {
    assert.match(P.cleanInput({ text: 'x', attach: a }).error, /Bad attachment/, JSON.stringify(a));
  }
  step('an attachment is a server or an item with a plain id');
}
{
  const domains = new Set(['bad.example']);
  const flagged = (t) => /nastyword/.test(t);
  assert.strictEqual(P.textProblem('', { flagged }), null);
  assert.strictEqual(P.textProblem('fine text https://good.example/x', { flagged, domains }), null);
  assert.match(P.textProblem('a nastyword here', { flagged }), /not allowed/);
  assert.match(P.textProblem('see https://bad.example/page', { domains }), /blocked/);
  assert.match(P.textProblem('see www.bad.example.', { domains }), /blocked/, 'no scheme, trailing dot');
  assert.match(P.textProblem('see https://sub.bad.example/x?a=1', { domains }), /blocked/, 'a subdomain of a blocked domain');
  assert.strictEqual(P.textProblem('see https://notbad.example/', { domains }), null, 'a different domain with the same ending');
  assert.deepStrictEqual(P.urlsIn('a http://x.example/a, and (www.y.example)! b'), ['http://x.example/a', 'https://www.y.example']);
  assert.strictEqual(P.urlsIn(Array.from({ length: 50 }, (_, i) => 'https://a' + i + '.example').join(' ')).length, 30, 'only the first 30 are looked at');
  step('text with a flagged word or a blocked link is refused');
}
{
  const servers = {
    pub: { id: 'pub', visibility: 'public', members: ['ann', 'bob'], ownerId: 'bob' },
    unl: { id: 'unl', visibility: 'unlisted', members: ['ann', 'bob'], ownerId: 'bob' },
    prv: { id: 'prv', visibility: 'private', members: ['ann'], ownerId: 'ann' },
    held: { id: 'held', visibility: 'public', members: ['ann'], ownerId: 'ann', listingHold: { state: 'hidden' } },
  };
  const items = { gem: { id: 'gem', price: 10 }, free: { id: 'free' } };
  const ctx = {
    server: (id) => servers[id], isMember: (s, uid) => s.members.includes(uid), isOwner: (s, uid) => s.ownerId === uid,
    item: (id) => items[id], forSale: (it) => it.price > 0,
  };
  const check = (kind, id, uid) => P.attachProblem({ kind, id }, uid, ctx);
  assert.strictEqual(P.attachProblem(null, 'ann', ctx), null);
  assert.strictEqual(check('server', 'pub', 'ann'), null, 'any member can attach a public server');
  assert.match(check('server', 'pub', 'zed'), /you are in/, 'not a member');
  assert.match(check('server', 'nope', 'ann'), /you are in/, 'no such server');
  assert.match(check('server', 'unl', 'ann'), /owner/, 'a member cannot attach an unlisted one');
  assert.strictEqual(check('server', 'unl', 'bob'), null, 'its owner can');
  assert.match(check('server', 'prv', 'ann'), /Private/, 'not even its owner');
  assert.match(check('server', 'held', 'ann'), /right now/, 'a held listing');
  assert.strictEqual(check('item', 'gem', 'ann'), null);
  assert.match(check('item', 'free', 'ann'), /not in the shop/);
  assert.match(check('item', 'nope', 'ann'), /not in the shop/);
  step('who can attach which server, and only items that are for sale');
}
{
  const p = post();
  assert.deepStrictEqual([p.likes, p.comments, p.reports, p.hidden, p.image, p.attach, p.createdAt], [[], [], [], false, null, null, NOW]);
  assert.strictEqual(P.toggleLike(p, 'bob'), true);
  assert.strictEqual(P.toggleLike(p, 'cat'), true);
  assert.deepStrictEqual(p.likes, ['bob', 'cat']);
  assert.strictEqual(P.toggleLike(p, 'bob'), false, 'a second tap takes it back');
  assert.deepStrictEqual(p.likes, ['cat']);
  p.likes = Array.from({ length: P.LIMITS.likes }, (_, i) => 'u' + i);
  assert.strictEqual(P.toggleLike(p, 'late'), false, 'the like list has a ceiling');
  assert.strictEqual(p.likes.length, P.LIMITS.likes);
  step('a like toggles, and the list is capped');
}
{
  const p = post();
  let r = P.addComment(p, { id: 'c1', by: 'bob', text: '  nice  ', now: NOW + 5 });
  assert.deepStrictEqual(r.comment, { id: 'c1', by: 'bob', text: 'nice', at: NOW + 5 });
  assert.match(P.addComment(p, { id: 'c2', by: 'bob', text: '   ' }).error, /Write a comment/);
  assert.match(P.addComment(p, { id: 'c2', by: 'bob', text: 'x'.repeat(501) }).error, /500/);
  assert.match(P.addComment(p, { id: 'c2', by: 'bob', text: 12 }).error, /Write a comment/);
  assert.strictEqual(p.comments.length, 1, 'refused comments are not kept');
  p.comments = Array.from({ length: P.LIMITS.comments }, (_, i) => ({ id: 'k' + i, by: 'x', text: 't', at: 0 }));
  assert.match(P.addComment(p, { id: 'c3', by: 'bob', text: 'one more' }).error, /too many/);
  step('comments are cleaned, limited and capped');
}
{
  const mk = () => { const p = post(); P.addComment(p, { id: 'c1', by: 'bob', text: 'hi' }); return p; };
  let p = mk();
  assert.strictEqual(P.removeComment(p, 'c1', 'cat').status, 403, 'a stranger cannot');
  assert.strictEqual(P.removeComment(p, 'zz', 'bob').status, 404);
  assert.deepStrictEqual(P.removeComment(p, 'c1', 'bob'), { ok: true }, 'the commenter can');
  p = mk();
  assert.deepStrictEqual(P.removeComment(p, 'c1', 'ann'), { ok: true }, 'the post author can');
  p = mk();
  assert.deepStrictEqual(P.removeComment(p, 'c1', 'mod', true), { ok: true }, 'a moderator can');
  assert.strictEqual(p.comments.length, 0);
  step('a comment goes when its writer, the post author or a moderator removes it');
}
{
  // replies: one level deep, always under a comment that has none of its own
  const p = post();
  P.addComment(p, { id: 'c1', by: 'bob', text: 'top', now: NOW + 1 });
  let r = P.addComment(p, { id: 'r1', by: 'cat', text: '  answer  ', parent: 'c1', now: NOW + 2 });
  assert.deepStrictEqual(r.comment, { id: 'r1', by: 'cat', text: 'answer', at: NOW + 2, parent: 'c1' });
  r = P.addComment(p, { id: 'r2', by: 'bob', text: 'to the reply', parent: 'r1', now: NOW + 3 });
  assert.strictEqual(r.comment.parent, 'c1', 'answering a reply hangs under the same comment');
  assert.strictEqual(P.addComment(p, { id: 'x', by: 'bob', text: 'hi', parent: 'nope' }).status, 404, 'no such comment');
  assert.strictEqual(P.addComment(p, { id: 'x', by: 'bob', text: 'hi', parent: 5 }).status, 404, 'a parent that is not an id');
  assert.match(P.addComment(p, { id: 'x', by: 'bob', text: '   ', parent: 'c1' }).error, /Write a comment/);
  assert.strictEqual(p.comments.length, 3, 'refused replies are not kept');
  assert.ok(!('parent' in p.comments[0]), 'a comment that is not a reply has no parent');
  // removing a comment takes its replies along, removing a reply leaves the rest
  assert.deepStrictEqual(P.removeComment(p, 'r1', 'cat'), { ok: true });
  assert.deepStrictEqual(p.comments.map((c) => c.id), ['c1', 'r2']);
  assert.deepStrictEqual(P.removeComment(p, 'c1', 'bob'), { ok: true });
  assert.strictEqual(p.comments.length, 0, 'the replies went with their comment');
  step('replies hang one level deep and go with the comment they answer');
}
{
  const p = post();
  P.addComment(p, { id: 'c1', by: 'bob', text: 'first', now: NOW + 1 });
  P.addComment(p, { id: 'c2', by: 'cat', text: 'second', now: NOW + 2 });
  assert.strictEqual(P.editComment(p, 'c1', 'cat', 'hijack').status, 403, 'not your comment');
  assert.strictEqual(P.editComment(p, 'c1', 'ann', 'hijack').status, 403, 'not even the post author');
  assert.strictEqual(P.editComment(p, 'zz', 'bob', 'x').status, 404);
  assert.match(P.editComment(p, 'c1', 'bob', '   ').error, /Write a comment/);
  assert.match(P.editComment(p, 'c1', 'bob', 12).error, /Write a comment/);
  assert.match(P.editComment(p, 'c1', 'bob', 'x'.repeat(501)).error, /500/);
  assert.strictEqual(p.comments[0].text, 'first', 'a refused edit changes nothing');
  assert.strictEqual(P.editComment(p, 'c1', 'bob', ' first ', NOW + 9).comment.edited, undefined, 'the same text is not an edit');
  const r = P.editComment(p, 'c1', 'bob', '  better  ', NOW + 10);
  assert.deepStrictEqual([r.comment.text, r.comment.edited, r.comment.at, r.comment.id], ['better', NOW + 10, NOW + 1, 'c1'], 'new text and an edited time, same place');
  assert.deepStrictEqual(p.comments.map((c) => c.id), ['c1', 'c2'], 'it keeps its place');
  step('only the writer edits a comment, and an edit is marked');
}
{
  const p = post();
  P.addComment(p, { id: 'c1', by: 'bob', text: 'hi' });
  assert.deepStrictEqual(P.toggleCommentLike(p, 'c1', 'ann'), { liked: true, likes: 1 });
  assert.deepStrictEqual(P.toggleCommentLike(p, 'c1', 'cat'), { liked: true, likes: 2 });
  assert.deepStrictEqual(P.toggleCommentLike(p, 'c1', 'ann'), { liked: false, likes: 1 }, 'a second tap takes it back');
  assert.deepStrictEqual(P.toggleCommentLike(p, 'c1', 'bob'), { liked: true, likes: 2 }, 'you can like your own');
  assert.strictEqual(P.toggleCommentLike(p, 'zz', 'ann').status, 404);
  p.comments[0].likes = Array.from({ length: P.LIMITS.likes }, (_, i) => 'u' + i);
  assert.deepStrictEqual(P.toggleCommentLike(p, 'c1', 'late'), { liked: false, likes: P.LIMITS.likes }, 'the list has a ceiling');
  const ctx = { user: (id) => ({ id }), viewerId: 'u1' };
  assert.deepStrictEqual([P.commentView(p.comments[0], ctx).likes, P.commentView(p.comments[0], ctx).liked, P.commentView(p.comments[0], { ...ctx, viewerId: 'zed' }).liked], [P.LIMITS.likes, true, false]);
  const q = post();
  P.addComment(q, { id: 'a', by: 'bob', text: 'old' });
  P.addComment(q, { id: 'b', by: 'cat', text: 'reply', parent: 'a' });
  P.editComment(q, 'a', 'bob', 'new', NOW + 3);
  assert.deepStrictEqual(P.commentView(q.comments[1], ctx), { id: 'b', user: { id: 'cat' }, text: 'reply', at: q.comments[1].at, mine: false, likes: 0, liked: false, parent: 'a' });
  assert.strictEqual(P.commentView(q.comments[0], ctx).edited, NOW + 3);
  step('a comment can be liked, and the app is told about replies and edits');
}
{
  const p = post({ authorId: 'ann' });
  P.addComment(p, { id: 'c1', by: 'bob', text: 'bob top' });
  P.addComment(p, { id: 'c2', by: 'cat', text: 'cat top' });
  P.addComment(p, { id: 'r1', by: 'cat', text: 'cat answers bob', parent: 'c1' });
  P.addComment(p, { id: 'r2', by: 'dan', text: 'dan answers cat', parent: 'c2' });
  P.toggleCommentLike(p, 'c2', 'bob'); P.toggleCommentLike(p, 'c2', 'dan');
  P.removeUser({ p }, 'bob');
  assert.deepStrictEqual(p.comments.map((c) => c.id), ['c2', 'r2'], 'their comments go, and the replies under them');
  assert.deepStrictEqual(p.comments[0].likes, ['dan'], 'their likes on other comments go');
  step('deleting a person removes their comments with the replies under them, and their comment likes');
}
{
  const old = NOW - 3 * DAY, young = NOW - 1000;
  const users = { a: { createdAt: old }, b: { createdAt: old }, c: { createdAt: old }, d: { createdAt: old }, n1: { createdAt: young }, n2: { createdAt: young }, n3: { createdAt: young } };
  const p = post();
  assert.match(P.report(p, 'ann', 'spam', '', users, NOW).error, /own post/);
  assert.match(P.report(p, 'a', 'nonsense', '', users, NOW).error, /reason/);
  assert.deepStrictEqual(P.report(p, 'a', 'spam', '  it sells things \u0007 ', users, NOW), { ok: true });
  assert.strictEqual(p.reports[0].details, 'it sells things', 'details are cleaned');
  assert.match(P.report(p, 'a', 'spam', '', users, NOW).error, /already/, 'one report each');
  for (const n of ['n1', 'n2', 'n3']) P.report(p, n, 'spam', '', users, NOW);
  assert.strictEqual(p.hidden, false, 'new accounts are kept but do not count');
  assert.strictEqual(p.reports.length, 4);
  P.report(p, 'b', 'illegal', undefined, users, NOW);
  assert.strictEqual(p.hidden, false, 'two established reporters are not enough');
  assert.ok(!('details' in p.reports[p.reports.length - 1]), 'no details, no field');
  P.report(p, 'c', 'other', null, users, NOW);
  assert.strictEqual(p.hidden, true, 'three established reporters hide it');
  const full = post({ id: 'p2' });
  full.reports = Array.from({ length: P.LIMITS.maxReports }, (_, i) => ({ by: 'r' + i, reason: 'spam', at: 0 }));
  assert.deepStrictEqual(P.report(full, 'd', 'spam', '', users, NOW), { ok: true });
  assert.strictEqual(full.reports.length, P.LIMITS.maxReports, 'the report list is capped');
  step('reports: one each, details cleaned, only established accounts hide a post');
}
{
  const p = post();
  const blocked = (a, b) => (a === 'ann' && b === 'bad') || (a === 'bad' && b === 'ann');
  assert.strictEqual(P.visibleTo(p, 'bob', { blockedEither: blocked }), true);
  assert.strictEqual(P.visibleTo(p, 'bad', { blockedEither: blocked }), false, 'a blocked pair sees nothing of each other');
  assert.strictEqual(P.visibleTo(p, 'ann', { blockedEither: () => true }), true, 'the author always sees their own');
  p.hidden = true;
  assert.strictEqual(P.visibleTo(p, 'bob'), false, 'a hidden post is not shown');
  assert.strictEqual(P.visibleTo(p, 'ann'), true, 'except to its author');
  assert.strictEqual(P.visibleTo(p, 'mod', { moderator: true }), true, 'and a moderator');
  assert.strictEqual(P.visibleTo(null, 'ann'), false);
  step('hidden and blocked posts are only seen by who may see them');
}
{
  const posts = {};
  const add = (id, authorId, createdAt) => { posts[id] = post({ id, authorId, now: createdAt }); };
  add('a', 'ann', 100); add('b', 'bob', 200); add('c', 'cat', 300); add('d', 'ann', 300); add('e', 'bob', 400);
  const ids = (r) => r.posts.map((p) => p.id);
  assert.deepStrictEqual(ids(P.feed(posts, { viewerId: 'zed' })), ['e', 'd', 'c', 'b', 'a'], 'newest first, a tie breaks by id');
  assert.deepStrictEqual(ids(P.feed(posts, { viewerId: 'ann', scope: 'friends', friends: new Set(['bob']) })), ['e', 'd', 'b', 'a'], 'friends and yourself');
  assert.deepStrictEqual(ids(P.feed(posts, { viewerId: 'zed', scope: 'friends' })), [], 'no friends, nothing');
  assert.deepStrictEqual(ids(P.feed(posts, { viewerId: 'zed', scope: 'user', userId: 'ann' })), ['d', 'a']);
  assert.deepStrictEqual(ids(P.feed(posts, { viewerId: 'zed', visible: (p) => p.id !== 'c' })), ['e', 'd', 'b', 'a'], 'the caller decides what is visible');
  const seen = [];
  let before = null, pages = 0;
  do {
    const r = P.feed(posts, { viewerId: 'zed', limit: 2, before });
    seen.push(...ids(r)); before = r.next; pages++;
  } while (before && pages < 10);
  assert.deepStrictEqual(seen, ['e', 'd', 'c', 'b', 'a'], 'pages follow each other with no gap or repeat, even across a tie');
  assert.strictEqual(pages, 3);
  assert.strictEqual(P.feed(posts, { viewerId: 'zed', limit: 5 }).next, null, 'no next page when it all fit');
  assert.strictEqual(P.feed(posts, { viewerId: 'zed', limit: 1000 }).posts.length, 5);
  assert.strictEqual(P.feed(posts, { viewerId: 'zed', limit: 0 }).posts.length, 1, 'at least one');
  assert.deepStrictEqual(ids(P.feed(posts, { viewerId: 'zed', before: 'garbage' })).length, 5, 'a bad cursor starts from the top');
  assert.deepStrictEqual(P.parseCursor('300.d'), { at: 300, id: 'd' });
  for (const c of [null, 5, '', '300', 'x.y', '300.', '1.2.3', '300.a b']) assert.strictEqual(P.parseCursor(c), null, String(c));
  assert.deepStrictEqual(P.feed({}, { viewerId: 'zed' }), { posts: [], next: null });
  const withSongs = { ...posts, b: { ...posts.b, song: { tid: 111 } }, d: { ...posts.d, song: { tid: 111 } }, e: { ...posts.e, song: { tid: 222 } } };
  const bySong = P.feed(withSongs, { viewerId: 'zed', scope: 'song', songTid: 111 });
  assert.deepStrictEqual([ids(bySong), bySong.total], [['d', 'b'], 2], 'scope song: the posts with that track, and how many');
  assert.deepStrictEqual(ids(P.feed(withSongs, { viewerId: 'zed', scope: 'song', songTid: 333 })), []);
  step('feeds: order, scopes, paging');
}
{
  const posts = { a: post({ id: 'a', authorId: 'ann', now: NOW - 2 * DAY }), b: post({ id: 'b', authorId: 'ann', now: NOW - 1000 }), c: post({ id: 'c', authorId: 'bob', now: NOW - 1000 }) };
  assert.strictEqual(P.countSince(posts, 'ann', NOW - DAY), 1);
  assert.strictEqual(P.countSince(posts, 'ann', 0), 2);
  assert.strictEqual(P.countSince({}, 'ann', 0), 0);
  step('the daily count only looks at one author and one window');
}
{
  const servers = {
    s1: { id: 's1', name: 'Chess', description: 'Games', iconImage: 'icon1', visibility: 'public', inviteCode: 'CODE1', members: ['a', 'b', 'c'] },
    s2: { id: 's2', name: 'Quiet', visibility: 'private', inviteCode: 'CODE2', members: ['a'] },
    s3: { id: 's3', name: 'Held', visibility: 'public', inviteCode: 'CODE3', members: [], listingHold: { state: 'hidden' } },
  };
  const items = { gem: { id: 'gem', kind: 'badge', name: 'Gem', price: 20, emoji: '💎', color: '#123456' }, fr: { id: 'fr', kind: 'frame', name: 'Frame', price: 0, image: 'img1' } };
  const ctx = { server: (id) => servers[id], memberCount: (s) => s.members.length, item: (id) => items[id], forSale: (it) => it.price > 0 };
  const v = (kind, id) => P.attachView({ kind, id }, ctx);
  assert.strictEqual(P.attachView(null, ctx), null);
  assert.deepStrictEqual([v('server', 's1').name, v('server', 's1').code, v('server', 's1').members, v('server', 's1').unavailable], ['Chess', 'CODE1', 3, undefined]);
  assert.deepStrictEqual(v('server', 's2'), { kind: 'server', id: 's2', name: 'Quiet', description: '', iconImage: null, bannerImage: null, theme: null, members: 1, unavailable: true }, 'a private server shows no invite code');
  assert.ok(v('server', 's3').unavailable && !('code' in v('server', 's3')), 'neither does a held one');
  assert.deepStrictEqual(v('server', 'gone'), { kind: 'server', id: 'gone', unavailable: true }, 'a deleted server leaves a bare card');
  const gem = v('item', 'gem');
  assert.deepStrictEqual([gem.name, gem.price, gem.itemKind, gem.unavailable], ['Gem', 20, 'badge', undefined]);
  assert.deepStrictEqual([v('item', 'fr').itemKind, v('item', 'fr').unavailable], ['frame', true], 'an item that left the shop is marked');
  assert.deepStrictEqual(v('item', 'gone'), { kind: 'item', id: 'gone', unavailable: true });
  assert.ok(!JSON.stringify(v('server', 's1')).includes('inviteCode'), 'the raw server record is not passed on');
  step('attachment cards come from what is true now');
}
{
  const p = post({ image: 'img1', width: 800, height: 600, attach: { kind: 'item', id: 'gem' } });
  P.toggleLike(p, 'bob');
  P.addComment(p, { id: 'c1', by: 'bob', text: 'hi' });
  const ctx = { user: (id) => ({ id }), viewerId: 'bob', attach: (a) => (a ? { card: a.id } : null) };
  const v = P.view(p, ctx);
  assert.deepStrictEqual(v, { id: 'p1', author: { id: 'ann' }, text: 'hello', tags: [], image: 'img1', width: 800, height: 600, images: [{ id: 'img1', width: 800, height: 600 }], song: null, attach: { card: 'gem' }, likes: 1, liked: true, interest: 0, comments: 1, shares: 0, following: false, mine: false, hidden: false, createdAt: NOW });
  assert.deepStrictEqual([P.view(p, { ...ctx, viewerId: 'ann' }).mine, P.view(p, { ...ctx, viewerId: 'ann' }).liked], [true, false]);
  assert.ok(!('reports' in v) && !JSON.stringify(v).includes('"by"'), 'who liked, who reported and the comments themselves are not in a post view');
  assert.deepStrictEqual(P.commentView(p.comments[0], ctx), { id: 'c1', user: { id: 'bob' }, text: 'hi', at: p.comments[0].at, mine: true, likes: 0, liked: false });
  assert.deepStrictEqual(P.view(post(), ctx).image, null);
  assert.deepStrictEqual(P.view(post(), ctx).images, [], 'no pictures, an empty list');
  step('what the app is told about a post and a comment');
}
{
  // several pictures in one post
  assert.strictEqual(P.LIMITS.images, 10);
  const pics = Array.from({ length: 3 }, (_, i) => ({ id: 'img' + i, width: 100 + i, height: 50 + i }));
  const p = post({ images: pics });
  assert.deepStrictEqual(p.images, pics, 'the pictures keep the order they were sent in');
  assert.deepStrictEqual([p.image, p.width, p.height], ['img0', 100, 50], 'the first one is also in the older fields');
  const ctx = { user: (id) => ({ id }), viewerId: 'bob', attach: () => null };
  assert.deepStrictEqual(P.view(p, ctx).images, pics);
  assert.strictEqual(P.view(p, ctx).image, 'img0');
  assert.deepStrictEqual(post({ images: Array.from({ length: 12 }, (_, i) => ({ id: 'i' + i })) }).images.length, 10, 'never more than ten are kept');
  assert.deepStrictEqual(post({ images: [{ id: 'x' }] }).images, [{ id: 'x', width: 0, height: 0 }], 'a missing size is 0');
  // the older single picture still works, and a post from before `images` existed reads as one picture
  assert.deepStrictEqual(post({ image: 'old', width: 8, height: 9 }).images, [{ id: 'old', width: 8, height: 9 }]);
  const legacy = { id: 'l', authorId: 'ann', text: '', image: 'oldpic', width: 640, height: 480, likes: [], comments: [], reports: [], createdAt: 1 };
  assert.deepStrictEqual(P.picturesOf(legacy), [{ id: 'oldpic', width: 640, height: 480 }]);
  assert.deepStrictEqual(P.view(legacy, ctx).images, [{ id: 'oldpic', width: 640, height: 480 }]);
  assert.deepStrictEqual([P.picturesOf(null), P.picturesOf({}), P.picturesOf({ images: [] })], [[], [], []]);
  // what a request may ask for
  assert.deepStrictEqual(P.cleanImageIds({}), { ids: [] });
  assert.deepStrictEqual(P.cleanImageIds(null), { ids: [] });
  assert.deepStrictEqual(P.cleanImageIds({ image: 'abc' }), { ids: ['abc'] }, 'the older single picture');
  assert.deepStrictEqual(P.cleanImageIds({ image: null, images: null }), { ids: [] });
  assert.deepStrictEqual(P.cleanImageIds({ images: ['a', 'b', 'a', 'c'] }), { ids: ['a', 'b', 'c'] }, 'a picture sent twice counts once, the order is kept');
  assert.deepStrictEqual(P.cleanImageIds({ images: ['a'], image: 'zzz' }), { ids: ['a'] }, 'the list wins');
  assert.deepStrictEqual(P.cleanImageIds({ images: Array.from({ length: 10 }, (_, i) => 'i' + i) }).ids.length, 10, 'ten is fine');
  assert.match(P.cleanImageIds({ images: Array.from({ length: 11 }, (_, i) => 'i' + i) }).error, /at most 10 pictures/, 'eleven is not');
  assert.match(P.cleanImageIds({ images: 'abc' }).error, /Bad pictures/);
  for (const bad of [[5], [null], [{}], ['../x'], [''], ['a'.repeat(65)], [['a']]]) assert.match(P.cleanImageIds({ images: bad }).error, /not ready/, JSON.stringify(bad));
  assert.match(P.cleanImageIds({ image: 5 }).error, /not ready/);
  assert.deepStrictEqual(P.cleanInput({}, { hasImage: true }), { text: '', attach: null, tags: [] }, 'pictures alone are a post');
  // keeping and deleting
  const posts = { a: post({ id: 'a', authorId: 'ann', images: [{ id: 'a1' }, { id: 'a2' }, { id: 'a3' }] }), b: post({ id: 'b', authorId: 'bob', image: 'old1' }), c: post({ id: 'c', authorId: 'bob', images: [{ id: 'c1' }] }) };
  assert.deepStrictEqual(P.imageIds(posts).sort(), ['a1', 'a2', 'a3', 'c1', 'old1'], 'every picture of every post counts as used');
  assert.deepStrictEqual(P.removeUser(posts, 'ann').sort(), ['a1', 'a2', 'a3'], 'every picture of a deleted post is handed back');
  assert.deepStrictEqual(P.imageIds(posts).sort(), ['c1', 'old1']);
  const o = P.overview({ a: post({ id: 'a', images: [{ id: 'a1' }, { id: 'a2' }] }), b: post({ id: 'b', image: 'old1' }), c: post({ id: 'c' }) }, {}, { now: NOW, days: 7 });
  assert.strictEqual(o.totals.pictures, 2, 'the analytics count posts with pictures, not pictures');
  step('a post can have up to ten pictures, and older single-picture posts read the same');
}
{
  // a song from Apple's iTunes Search API with its 30 second preview
  const track = {
    tid: 111, title: 'Midnight City', artist: 'M83', art: 'https://is1-ssl.mzstatic.com/image/thumb/x/200x200bb.jpg',
    preview: 'https://audio-ssl.itunes.apple.com/itunes-assets/AudioPreview/v4/x/y/mzaf_1.plus.aac.p.m4a', link: 'https://music.apple.com/us/album/midnight-city/1?i=111',
  };
  const ctx = { user: (id) => ({ id }), viewerId: 'bob', attach: () => null };
  const p = post({ song: track });
  assert.deepStrictEqual(P.view(p, ctx).song, { kind: 'track', tid: 111, title: 'Midnight City', artist: 'M83', art: track.art, url: track.preview, link: track.link }, 'the app gets the same shape as a profile song');
  assert.strictEqual(P.view(post(), ctx).song, null, 'no song, null');
  const part = P.view(post({ song: { ...track, start: 4, end: 20 } }), ctx).song;
  assert.deepStrictEqual([part.start, part.end], [4, 20], 'a picked part of the preview is kept');
  assert.ok(!('start' in P.view(p, ctx).song), 'and without one the whole preview plays');
  assert.strictEqual(post({ song: { ...track, preview: 'https://evil.example/a.m4a' } }).song, null, 'a sound from outside Apple is not kept');
  assert.strictEqual(post({ song: { ...track, preview: 'http://audio-ssl.itunes.apple.com/a.m4a' } }).song, null, 'nor one over plain http');
  assert.strictEqual(post({ song: { ...track, title: '' } }).song, null, 'a song without a title');
  assert.strictEqual(post({ song: 'nope' }).song, null);
  assert.strictEqual(post({ song: { ...track, tid: 'x' } }).song, null);
  assert.ok(!('evil' in post({ song: { ...track, evil: 'x' } }).song), 'only the known fields are kept');
  assert.strictEqual(post({ song: { ...track, art: 'https://evil.example/c.jpg' } }).song.art, '', 'a cover from outside Apple is dropped, the song stays');
  assert.strictEqual(P.view({ ...post(), song: { kind: 'track', tid: 1, title: 'x', artist: 'y', preview: 'https://evil.example/a.m4a' } }, ctx).song, null, 'a stored song edited by hand is checked on the way out');
  assert.strictEqual(P.view({ id: 'old', authorId: 'ann', text: 'hi', likes: [], comments: [], reports: [], createdAt: 1 }, ctx).song, null, 'a post from before songs existed');
  // what a request may ask for
  assert.deepStrictEqual(P.cleanSongPick({}), { pick: null });
  assert.deepStrictEqual(P.cleanSongPick(null), { pick: null });
  assert.deepStrictEqual(P.cleanSongPick({ song: null }), { pick: null });
  assert.deepStrictEqual(P.cleanSongPick({ song: { tid: 111 } }), { pick: { tid: 111, section: null } });
  assert.deepStrictEqual(P.cleanSongPick({ song: { tid: 111, start: 4, end: 20 } }), { pick: { tid: 111, section: { start: 4, end: 20 } } });
  assert.deepStrictEqual(P.cleanSongPick({ song: { tid: 111, start: 0, end: 30 } }), { pick: { tid: 111, section: null } }, 'all of the preview is no part');
  assert.match(P.cleanSongPick({ song: { tid: 111, start: 4 } }).error, /Pick the part/);
  assert.match(P.cleanSongPick({ song: { tid: 111, start: 4, end: 5 } }).error, /at least 3 seconds/);
  for (const bad of ['111', 0, -1, 1.5, null, undefined, {}, [111]]) assert.match(P.cleanSongPick({ song: { tid: bad } }).error, /Pick a song/, JSON.stringify(bad));
  for (const bad of ['x', 5, true, []]) assert.match(P.cleanSongPick({ song: bad }).error, /Pick a song/, JSON.stringify(bad));
  assert.deepStrictEqual(P.cleanInput({}, { hasImage: true }), { text: '', attach: null, tags: [] }, 'a song alone is a post (the route says so with hasImage)');
  assert.match(P.cleanInput({}).error, /picture or a song/);
  step('a post can carry a song with its 30 second preview, and only Apple\'s own addresses are kept');
}
{
  const token = (o) => 'recap:1:' + Buffer.from(JSON.stringify(o)).toString('base64url');
  const scenes = [['intro', 'Your 2026', '', '', 'c'], ['msgs', [1200, '', ''], 'messages sent', 'in a year', 'tl']];
  const song = { i: 'x1', u: 'https://audio-ssl.itunes.apple.com/a.m4a', t: 'Some Song' };
  const good = token({ k: 'm', y: 2026, c: ['#112233', '#445566'], a: 135, s: scenes, o: song });
  const ok = P.cleanRecap({ recap: good });
  assert.strictEqual(ok.recap, good);
  assert.ok(['Your 2026', 'messages sent', 'in a year', 'Some Song'].every((w) => ok.words.includes(w)), 'every piece of text is handed back to be checked');
  assert.deepStrictEqual(P.cleanRecap({}), { recap: null });
  assert.deepStrictEqual(P.cleanRecap({ recap: null }), { recap: null });
  assert.deepStrictEqual(P.cleanRecap(undefined), { recap: null });
  assert.ok(P.cleanRecap({ recap: token({ k: 'g', y: 2026, s: scenes, o: [song, song] }) }).recap, 'a list of songs is fine');
  const bad = [5, '', 'hello', 'recap:1:short', 'recap:1:' + '!'.repeat(30), 'recap:1:' + 'a'.repeat(30), 'recap:1:' + 'a'.repeat(1800),
    token({ k: 'x', y: 2026, s: scenes }), token({ k: 'm', y: 'now', s: scenes }), token({ k: 'm', y: 2026, s: [scenes[0]] }),
    token({ k: 'm', y: 2026, s: [scenes[0], [1, 2, 3]] }), token({ k: 'm', y: 2026, s: Array(33).fill(scenes[0]) }),
    token({ k: 'm', y: 2026, s: scenes, o: { u: 'https://evil.example/a.mp3', t: 'x' } }), token({ k: 'm', y: 2026, s: scenes, o: [null] })];
  for (const b of bad) assert.match(P.cleanRecap({ recap: b }).error, /could not be read/, String(b).slice(0, 40));
  assert.strictEqual(post({ recap: good }).recap, good, 'the post keeps its recap');
  assert.ok(!('recap' in post()), 'and other posts do not get the field');
  assert.strictEqual(P.view(post({ recap: good }), { viewerId: 'bob', user: () => null, attach: () => null }).recap, good, 'the app is sent it');
  step('a recap can be posted: the token is checked, its text is handed back to be filtered, and only Apple\'s song addresses pass');
}
{
  const posts = { a: post({ id: 'a', authorId: 'ann', image: 'imgA' }), b: post({ id: 'b', authorId: 'bob', image: 'imgB' }), c: post({ id: 'c', authorId: 'ann' }) };
  posts.b.likes = ['ann', 'cat'];
  P.addComment(posts.b, { id: 'c1', by: 'ann', text: 'mine' });
  P.addComment(posts.b, { id: 'c2', by: 'cat', text: 'theirs' });
  posts.b.reports = [{ by: 'ann', reason: 'spam', at: 0 }, { by: 'cat', reason: 'spam', at: 0 }];
  assert.deepStrictEqual(P.imageIds(posts).sort(), ['imgA', 'imgB']);
  assert.deepStrictEqual(P.imageIds(undefined), []);
  assert.deepStrictEqual(P.removeUser(posts, 'ann'), ['imgA'], 'the picture of a deleted post is handed back');
  assert.deepStrictEqual(Object.keys(posts), ['b']);
  assert.deepStrictEqual([posts.b.likes, posts.b.comments.map((c) => c.id), posts.b.reports.map((r) => r.by)], [['cat'], ['c2'], ['cat']], 'their likes, comments and reports on other posts go too');
  assert.deepStrictEqual(P.imageIds(posts), ['imgB']);
  step('deleting a person removes their posts and what they left on others');
}
{
  const a = post({ id: 'a1', authorId: 'ann', text: 'x'.repeat(100), now: NOW - 2 * DAY });
  a.likes.push('bob', 'cat'); a.shares.push('bob'); a.comments.push({ id: 'c1', by: 'bob', text: 'hi', at: NOW - 2 * DAY }, { id: 'c2', by: 'cat', text: 'yo', at: NOW });
  const b = post({ id: 'b1', authorId: 'bob', image: 'img', attach: { kind: 'server', id: 's' }, now: NOW });
  b.hidden = true; b.reports.push({ by: 'cat', reason: 'spam', at: NOW });
  const old = post({ id: 'o1', authorId: 'ann', now: NOW - 90 * DAY });
  const follows = { bob: { id: 'bob', to: ['ann', 'cat'] }, cat: { id: 'cat', to: ['ann'] } };
  const o = P.overview({ a1: a, b1: b, o1: old }, follows, { now: NOW, days: 7, top: 2 });
  assert.deepStrictEqual(o.totals, { posts: 3, authors: 2, likes: 2, comments: 2, shares: 1, views: 0, viewers: 0, pictures: 1, attached: 1, hidden: 1, reports: 1, follows: 3 });
  assert.strictEqual(o.daily.length, 7);
  assert.strictEqual(o.daily[6].day, new Date(NOW).toISOString().slice(0, 10), 'the last day is today');
  assert.strictEqual(o.daily.reduce((n, d) => n + d.posts, 0), 2, 'a post from 90 days ago is not in the last 7');
  assert.strictEqual(o.daily.reduce((n, d) => n + d.comments, 0), 2);
  assert.deepStrictEqual(o.topPosts.map((p) => p.id), ['a1', 'b1']);
  assert.strictEqual(o.topPosts[0].text.length, 80, 'the text is cut to a line');
  assert.deepStrictEqual(o.topAuthors.map((x) => x.authorId), ['ann', 'bob']);
  assert.deepStrictEqual(P.overview({}, {}, { now: NOW }).totals.posts, 0, 'nothing posted yet');
  const mine = P.overview({ a1: a, b1: b, o1: old }, follows, { now: NOW, days: 7, authorId: 'ann' });
  assert.deepStrictEqual([mine.totals.posts, mine.totals.likes, mine.totals.comments, mine.totals.follows], [2, 2, 2, 2], 'one person: their posts, and the people who follow them');
  assert.deepStrictEqual(mine.topAuthors.map((x) => x.authorId), ['ann']);
  const found = P.feed({ a1: a, b1: b }, { viewerId: 'cat', match: (p) => p.text.startsWith('xx') });
  assert.deepStrictEqual(found.posts.map((p) => p.id), ['a1'], 'a search keeps only the posts it matches');
  step('the analytics add up posts, engagement, follows and the last days');
}
{
  const a = post({ id: 'a1', authorId: 'ann', now: NOW - 2 * DAY });
  const b = post({ id: 'b1', authorId: 'bob', now: NOW });
  assert.strictEqual(P.markViewed(a, 'ann', NOW), false, 'the author looking at their own post is not a view');
  assert.strictEqual(a.views, undefined);
  assert.strictEqual(P.markViewed(a, 'bob', NOW), true);
  assert.strictEqual(P.markViewed(a, 'bob', NOW - DAY), true, 'the same person again is another view');
  assert.strictEqual(P.markViewed(a, 'cat', NOW - DAY), true);
  assert.strictEqual(P.markViewed(a, '', NOW), false);
  assert.strictEqual(P.markViewed(a, 42, NOW), false);
  assert.deepStrictEqual([a.views, a.viewers], [3, ['bob', 'cat']], 'every view counts, each person is listed once');
  const today = new Date(NOW).toISOString().slice(0, 10), yesterday = new Date(NOW - DAY).toISOString().slice(0, 10);
  assert.deepStrictEqual(a.viewDays, { [today]: 1, [yesterday]: 2 });
  P.markViewed(a, 'dan', NOW - (P.LIMITS.viewDays + 5) * DAY);
  P.markViewed(a, 'dan', NOW);
  assert.strictEqual(Object.keys(a.viewDays).length, 2, 'days older than the limit are forgotten');
  const legacy = { id: 'o', authorId: 'ann', text: 'old', image: null, likes: [], comments: [], reports: [], createdAt: 1 };
  assert.strictEqual(P.markViewed(legacy, 'bob', NOW), true, 'a post from before views existed takes its first view');
  assert.strictEqual(legacy.views, 1);
  P.markViewed(b, 'ann', NOW); P.markViewed(b, 'ann', NOW); P.markViewed(b, 'cat', NOW);
  const o = P.overview({ a1: a, b1: b }, {}, { now: NOW, days: 7 });
  assert.strictEqual(o.totals.views, 8, 'all views of all posts: five on the first, three on the second');
  assert.strictEqual(o.totals.viewers, 4, 'bob, cat and dan on the first post, ann and cat on the second: four different people');
  assert.strictEqual(o.daily.reduce((n, d) => n + d.views, 0), 7, 'the daily numbers cover the days shown: the view from 95 days ago was forgotten');
  assert.strictEqual(o.daily[6].views, 5, 'today: two on the first post and three on the second');
  assert.deepStrictEqual(o.topPosts.map((p) => [p.id, p.views]), [['a1', 5], ['b1', 3]], 'no likes or comments on either: the one with more views is first');
  assert.deepStrictEqual(P.overview({ a1: a, b1: b }, {}, { now: NOW, authorId: 'bob' }).totals.views, 3, 'one person: only the views of their posts');
  P.removeUser({ a1: a }, 'bob');
  assert.deepStrictEqual(a.viewers, ['cat', 'dan'], 'a deleted person leaves the viewer list, the count stays');
  step('views are counted per person and per day, and show in the analytics');
}
{
  assert.deepStrictEqual(P.hashtagsIn('Fishing #Fishing #fish_2 and #fishing again, a#b, mail@x.com, &#39; #'), ['fishing', 'fish_2']);
  assert.deepStrictEqual(P.hashtagsIn('(#start) line\n#next'), ['start', 'next'], 'after a bracket or a newline still counts');
  assert.deepStrictEqual(P.mentionsIn('hi @Ann_1, @ann_1 and @bo, mail me@x.com'), ['ann_1'], 'names are 3 to 20 characters, once each, and an address is not a tag');
  assert.deepStrictEqual(P.hashtagsIn(null), []);
  const many = (c, n) => Array.from({ length: n }, (_, i) => c + 'tag' + i).join(' ');
  assert.strictEqual(P.cleanInput({ text: many('#', 10) }).error, undefined);
  assert.match(P.cleanInput({ text: many('#', 11) }).error, /at most 10 hashtags/);
  assert.match(P.cleanInput({ text: many('@', 11) }).error, /at most 10 people/);
  const p = post({ text: 'cc @ann_1 @ghost' });
  assert.deepStrictEqual(P.view(p, { user: (id) => ({ id }), viewerId: 'bob', attach: () => null, mentions: (names) => Object.fromEntries(names.filter((n) => n === 'ann_1').map((n) => [n, 'u1'])) }).mentions, { ann_1: 'u1' });
  assert.ok(!('mentions' in P.view(post(), { user: (id) => ({ id }), viewerId: 'bob', attach: () => null, mentions: () => ({}) })), 'no names, no key');
  step('hashtags and tagged people are found in the text, and capped');
}
{
  assert.deepStrictEqual(P.cleanTags(['#Cats', 'dogs', 'cats', ' ', 'fish_2']).tags, ['cats', 'dogs', 'fish_2'], 'a leading # goes, lowercase, once each, blanks skipped');
  assert.deepStrictEqual(P.cleanTags(undefined).tags, []);
  assert.ok(P.cleanTags('cats').error && P.cleanTags([5]).error, 'a list of strings only');
  assert.ok(P.cleanTags(['two words']).error && P.cleanTags(['a-b']).error, 'one word of letters, numbers and _');
  assert.match(P.cleanTags(Array.from({ length: 11 }, (_, i) => 't' + i)).error, /at most 10 tags/);
  assert.deepStrictEqual(P.cleanInput({ text: 'hi', tags: ['#a'] }).tags, ['a']);
  const p = post({ text: 'in #text', tags: ['boxed', 'text'] });
  assert.deepStrictEqual(P.tagsOf(p), ['boxed', 'text'], 'the box and the text together, each once');
  assert.deepStrictEqual(P.view(p, { user: (id) => ({ id }), viewerId: 'bob', attach: () => null }).tags, ['boxed', 'text']);
  assert.deepStrictEqual(P.view(post(), { user: (id) => ({ id }), viewerId: 'bob', attach: () => null }).tags, [], 'posts from before the tags box have none');
  step('tags typed in their own box are cleaned, kept and found by search');
}
{
  const post = (id, authorId) => ({ id, authorId, createdAt: 1000, tags: [], likes: [], comments: [], reports: [] });
  const all = { a: post('a', 'ann'), b: post('b', 'bob') };
  const ids = (now) => P.feed(all, { viewerId: 'cat', scope: 'foryou', now }).posts.map((p) => p.id);
  assert.ok(P.setInterest(all.a, 'ann', 1).error, 'not on your own post');
  assert.ok(P.setInterest(all.a, 'cat', 5).error);
  assert.deepStrictEqual(P.setInterest(all.a, 'cat', -1, 5000), { interest: -1 });
  assert.deepStrictEqual(ids(6000), ['b'], 'left out of For you');
  assert.strictEqual(ids(4000).length, 2, 'a feed ranked before that keeps its pages');
  assert.deepStrictEqual(P.setInterest(all.a, 'cat', 0), { interest: 0 });
  assert.strictEqual(ids(6000).length, 2);
  console.log('ok - interested and not interested');
}

console.log('posts: all good');
