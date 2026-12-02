// Posts through the real server: node server/posts-flow-test.js (needs TEST_DATABASE_URL, see test-env.js, and the sharp package)
// A picture goes up and comes back as AVIF, a post carries it with a server or a shop item, and likes, comments, reports and deleting an account all clean up after themselves.
process.env.ADMIN_USERNAMES = 'postmod'; // read when the server module loads, so set first
const assert = require('assert');
const zlib = require('zlib');
const { cleanup } = require('./test-env');
const { httpServer, ready, store, referencedImages } = require('./index');
require('./features').REGISTRY.find((f) => f.id === 'social-posts').live = false; // the test checks the gate itself
let base;
const step = (m) => console.log('✓', m);
const DAY = 86_400_000;
async function call(p, { method = 'GET', body, token } = {}) {
  const r = await fetch(base + '/api' + p, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, ...(await r.json().catch(() => ({}))) };
}
async function putPicture(buf, token, type = 'image/png') {
  const r = await fetch(base + '/api/posts/image', { method: 'PUT', headers: { 'Content-Type': type, Authorization: 'Bearer ' + token }, body: buf });
  return { status: r.status, ...(await r.json().catch(() => ({}))) };
}
const reg = async (name) => {
  const r = await call('/register', { method: 'POST', body: { username: name, email: name + '@example.com', password: 'password123', publicKey: 'k', encPrivKey: { salt: 'a', iv: 'b', data: 'c' } } });
  assert.strictEqual(r.status, 200, 'register ' + JSON.stringify(r));
  return r;
};
function crc32(buf) { let crc = 0xffffffff; for (const byte of buf) { crc ^= byte; for (let k = 0; k < 8; k++) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1; } return (crc ^ 0xffffffff) >>> 0; }
function chunk(type, data) { const t = Buffer.from(type, 'latin1'), len = Buffer.alloc(4), crc = Buffer.alloc(4); len.writeUInt32BE(data.length); crc.writeUInt32BE(crc32(Buffer.concat([t, data]))); return Buffer.concat([len, t, data, crc]); }
let marker = 0;
function makePng(w, h) {
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('tEXt', Buffer.from('Comment\0m' + ++marker, 'latin1')), chunk('IDAT', zlib.deflateSync(Buffer.concat(Array.from({ length: h }, () => Buffer.concat([Buffer.from([0]), Buffer.alloc(w * 3, 0x7f)]))))), chunk('IEND', Buffer.alloc(0))]);
}

(async () => {
  await ready;
  await new Promise((r) => httpServer.listen(0, r));
  base = 'http://127.0.0.1:' + httpServer.address().port;
  const ann = await reg('postann'), bob = await reg('postbob'), cat = await reg('postcat'), mod = await reg('postmod');
  const T = (u) => u.token, id = (u) => u.user.id;
  const U = (u) => store.db.users[id(u)];

  // ---- behind the release ----
  assert.strictEqual((await call('/posts', { token: T(ann) })).status, 404, 'not released yet');
  assert.strictEqual((await call('/posts', { method: 'POST', token: T(ann), body: { text: 'hi' } })).status, 404);
  assert.strictEqual((await putPicture(makePng(8, 8), T(ann))).status, 404);
  store.db.releases.rposts = { id: 'rposts', status: 'public', features: ['social-posts'], date: '2026-11-30', createdAt: 1 };
  assert.strictEqual((await call('/posts', { token: T(ann) })).status, 404, 'published, but only moderators and up get in');
  assert.strictEqual((await call('/posts', { method: 'POST', token: T(ann), body: { text: 'hi' } })).status, 404);
  assert.deepStrictEqual(Object.keys((await call('/me', { token: T(ann) })).user.features || {}), [], 'and a normal account is not told about it');
  for (const u of [ann, bob, cat]) U(u).moderator = true;
  assert.strictEqual((await call('/posts', { token: T(ann) })).status, 200);
  assert.strictEqual((await call('/posts')).status, 401, 'and it needs a login');
  step('every route is a 404 until a published release lists social-posts, and then only for moderators and up');

  // ---- pictures ----
  let r = await putPicture(makePng(1600, 800), T(ann));
  assert.strictEqual(r.status, 200, JSON.stringify(r));
  const pic = r.image;
  assert.deepStrictEqual([pic.width, pic.height], [1440, 720], 'the long side is cut to 1440');
  const served = await fetch(base + '/api/images/' + pic.id);
  assert.strictEqual(served.status, 200);
  assert.strictEqual(served.headers.get('content-type'), 'image/avif');
  const bytes = Buffer.from(await served.arrayBuffer());
  assert.strictEqual(bytes.toString('latin1', 4, 8), 'ftyp', 'what is stored is an AVIF file');
  r = await putPicture(makePng(64, 32), T(ann));
  assert.deepStrictEqual([r.status, r.image.width, r.image.height], [200, 64, 32], 'a small picture is not enlarged');
  const small = r.image.id;
  assert.strictEqual((await putPicture(Buffer.from('not a picture'), T(ann))).status, 400);
  assert.strictEqual((await putPicture(Buffer.from('<svg/>'), T(ann), 'image/svg+xml')).status, 400, 'only PNG, JPEG and WebP go in');
  assert.strictEqual((await call(`/posts/image/${small}`, { method: 'DELETE', token: T(bob) })).status, 404, 'only its owner discards it');
  assert.strictEqual((await call(`/posts/image/${small}`, { method: 'DELETE', token: T(ann) })).status, 200);
  assert.ok(!(await store.getImage(small)), 'a discarded picture is deleted');
  step('a picture is checked, cut down, stored as AVIF and served');

  // ---- the limit on waiting pictures ----
  const waiting = [];
  for (let i = 0; i < 5; i++) { r = await putPicture(makePng(16, 16), T(cat)); assert.strictEqual(r.status, 200, JSON.stringify(r)); waiting.push(r.image.id); }
  assert.strictEqual((await putPicture(makePng(16, 16), T(cat))).status, 429, 'five waiting pictures at most');
  for (const w of waiting) assert.strictEqual((await call(`/posts/image/${w}`, { method: 'DELETE', token: T(cat) })).status, 200);
  step('five pictures can wait for a post');

  // ---- servers and shop items to attach ----
  const mk = async (name) => (await call('/servers', { method: 'POST', token: T(ann), body: { name } })).server;
  const pubSrv = await mk('Chess Club'), unlSrv = await mk('Hidden Club'), prvSrv = await mk('Secret Club');
  Object.assign(store.db.servers[pubSrv.id], { visibility: 'public', description: 'A friendly place to chat' });
  store.db.servers[unlSrv.id].visibility = 'unlisted';
  store.db.servers[prvSrv.id].visibility = 'private';
  store.db.servers[pubSrv.id].members.push(id(bob)); store.db.servers[unlSrv.id].members.push(id(bob));
  store.db.badges.postgem = { id: 'postgem', name: 'Gem', kind: 'badge', price: 50, emoji: '💎', color: '#123456' };
  store.db.badges.postfree = { id: 'postfree', name: 'Not for sale', kind: 'badge', emoji: '🎁', color: '#654321' };
  const post = (u, body) => call('/posts', { method: 'POST', token: T(u), body });

  // ---- a post with a picture and a server ----
  r = await post(ann, { text: '  Come play  ', image: pic.id, attach: { kind: 'server', id: pubSrv.id } });
  assert.strictEqual(r.status, 200, JSON.stringify(r));
  const p1 = r.post;
  assert.deepStrictEqual([p1.text, p1.image, p1.width, p1.height, p1.likes, p1.liked, p1.comments, p1.mine, p1.hidden], ['Come play', pic.id, 1440, 720, 0, false, 0, true, false]);
  assert.strictEqual(p1.author.id, id(ann));
  assert.deepStrictEqual([p1.attach.kind, p1.attach.name, p1.attach.code, p1.attach.members, p1.attach.unavailable], ['server', 'Chess Club', store.db.servers[pubSrv.id].inviteCode, 2, undefined]);
  assert.strictEqual((await post(ann, { text: 'again', image: pic.id })).status, 400, 'a picture goes into one post');
  assert.strictEqual((await post(bob, { text: 'mine now', image: pic.id })).status, 400, 'and not into somebody else\'s');
  assert.strictEqual((await post(ann, { text: 'x', image: 'f'.repeat(32) })).status, 400, 'an id that was never uploaded');
  step('a post carries its picture and a live server card');

  // ---- what can be attached ----
  assert.strictEqual((await post(ann, { text: 'x', attach: { kind: 'server', id: prvSrv.id } })).status, 400, 'private servers cannot');
  assert.strictEqual((await post(bob, { text: 'x', attach: { kind: 'server', id: unlSrv.id } })).status, 400, 'an unlisted one only by its owner');
  assert.strictEqual((await post(cat, { text: 'x', attach: { kind: 'server', id: pubSrv.id } })).status, 400, 'a server you are not in');
  assert.strictEqual((await post(ann, { text: 'x', attach: { kind: 'item', id: 'postfree' } })).status, 400, 'an item that is not for sale');
  assert.strictEqual((await post(ann, { text: 'x', attach: { kind: 'item', id: 'nope' } })).status, 400);
  assert.strictEqual((await post(ann, { text: 'x', attach: { kind: 'server', id: '../x' } })).status, 400);
  assert.strictEqual((await post(ann, {})).status, 400, 'nothing to post');
  assert.strictEqual((await post(ann, { text: 'x'.repeat(2001) })).status, 400);
  r = await post(bob, { text: 'my pick', attach: { kind: 'server', id: pubSrv.id } });
  assert.strictEqual(r.status, 200, 'any member can attach a public server: ' + JSON.stringify(r));
  const pBob = r.post;
  r = await post(ann, { text: 'Shiny', attach: { kind: 'item', id: 'postgem' } });
  assert.strictEqual(r.status, 200, JSON.stringify(r));
  const p2 = r.post;
  assert.deepStrictEqual([p2.attach.name, p2.attach.price, p2.attach.unavailable], ['Gem', 50, undefined]);
  store.db.badges.postgem.price = 80;
  assert.strictEqual((await call(`/posts/${p2.id}`, { token: T(cat) })).post.attach.price, 80, 'the card follows the shop');
  store.db.badges.postgem.shopEnds = Date.now() - 1000;
  assert.strictEqual((await call(`/posts/${p2.id}`, { token: T(cat) })).post.attach.unavailable, true, 'an item that left the shop cannot be bought from the post');
  store.db.servers[pubSrv.id].name = 'Chess Masters';
  assert.strictEqual((await call(`/posts/${p1.id}`, { token: T(cat) })).post.attach.name, 'Chess Masters', 'the server card follows the server');
  store.db.servers[pubSrv.id].visibility = 'private';
  const gone = (await call(`/posts/${p1.id}`, { token: T(cat) })).post.attach;
  assert.ok(gone.unavailable && !('code' in gone), 'a server that went private shows no invite code');
  store.db.servers[pubSrv.id].visibility = 'public';
  step('attachment rules, and cards that follow the server and the shop');

  // ---- feeds ----
  r = await post(ann, { text: 'plain words' });
  const p3 = r.post;
  const base0 = Date.now();
  [[p1, 1], [pBob, 2], [p2, 3], [p3, 4]].forEach(([p, n]) => { store.db.posts[p.id].createdAt = base0 + n * 1000; });
  r = await call('/posts', { token: T(cat) });
  assert.deepStrictEqual(r.posts.map((p) => p.id), [p3.id, p2.id, pBob.id, p1.id], 'newest first');
  assert.strictEqual(r.next, null);
  r = await call('/posts?limit=2', { token: T(cat) });
  assert.deepStrictEqual(r.posts.map((p) => p.id), [p3.id, p2.id]);
  assert.ok(r.next);
  r = await call('/posts?limit=2&before=' + encodeURIComponent(r.next), { token: T(cat) });
  assert.deepStrictEqual(r.posts.map((p) => p.id), [pBob.id, p1.id]);
  assert.strictEqual(r.next, null, 'no third page');
  r = await call('/posts?scope=user&user=' + id(ann), { token: T(cat) });
  assert.deepStrictEqual(r.posts.map((p) => p.id), [p3.id, p2.id, p1.id], 'one person\'s posts');
  assert.strictEqual((await call('/posts?scope=user&user=nobody', { token: T(cat) })).status, 404);
  assert.deepStrictEqual((await call('/posts?scope=friends', { token: T(cat) })).posts, [], 'no friends, an empty feed');
  store.db.friendships.postfr = { id: 'postfr', from: id(ann), to: id(cat), status: 'friends' };
  assert.deepStrictEqual((await call('/posts?scope=friends', { token: T(cat) })).posts.map((p) => p.id), [p3.id, p2.id, p1.id], 'a friend\'s posts');
  assert.deepStrictEqual((await call('/posts?scope=friends', { token: T(ann) })).posts.map((p) => p.id), [p3.id, p2.id, p1.id], 'your own posts are in your friends feed, bob\'s are not');
  assert.strictEqual((await call(`/posts/${p1.id}`, { token: T(cat) })).post.id, p1.id);
  assert.strictEqual((await call('/posts/nothing', { token: T(cat) })).status, 404);
  step('feeds: everyone, friends, one person, and paging');

  // ---- likes and comments ----
  r = await call(`/posts/${p1.id}/like`, { method: 'POST', token: T(cat) });
  assert.deepStrictEqual([r.liked, r.likes], [true, 1]);
  r = await call(`/posts/${p1.id}/like`, { method: 'POST', token: T(bob) });
  assert.deepStrictEqual([r.liked, r.likes], [true, 2]);
  r = await call(`/posts/${p1.id}/like`, { method: 'POST', token: T(cat) });
  assert.deepStrictEqual([r.liked, r.likes], [false, 1], 'a second tap takes it back');
  r = await call(`/posts/${p1.id}`, { token: T(bob) });
  assert.deepStrictEqual([r.post.likes, r.post.liked], [1, true]);
  r = await call(`/posts/${p1.id}/comments`, { method: 'POST', token: T(cat), body: { text: '  nice one  ' } });
  assert.strictEqual(r.status, 200, JSON.stringify(r));
  const c1 = r.comment;
  assert.deepStrictEqual([c1.text, c1.mine, r.comments], ['nice one', true, 1]);
  assert.strictEqual((await call(`/posts/${p1.id}/comments`, { method: 'POST', token: T(cat), body: { text: '   ' } })).status, 400);
  assert.strictEqual((await call(`/posts/${p1.id}/comments`, { method: 'POST', token: T(cat), body: { text: 'x'.repeat(501) } })).status, 400);
  r = await call(`/posts/${p1.id}/comments`, { token: T(ann) });
  assert.deepStrictEqual(r.comments.map((c) => [c.text, c.mine, c.user.id]), [['nice one', false, id(cat)]]);
  assert.strictEqual((await call(`/posts/${p1.id}`, { token: T(ann) })).post.comments, 1);
  assert.strictEqual((await call(`/posts/${p1.id}/comments/${c1.id}`, { method: 'DELETE', token: T(bob) })).status, 403, 'a stranger cannot remove it');
  assert.strictEqual((await call(`/posts/${p1.id}/comments/${c1.id}`, { method: 'DELETE', token: T(ann) })).status, 200, 'the post author can');
  assert.strictEqual((await call(`/posts/${p1.id}/comments/${c1.id}`, { method: 'DELETE', token: T(ann) })).status, 404);
  step('likes toggle, comments are cleaned and removed by their writer or the post author');

  // ---- replying to, editing and liking comments ----
  const cm = (path, method, u, body) => call(`/posts/${p1.id}/comments${path}`, { method, token: T(u), body });
  const listFor = (u) => call(`/posts/${p1.id}/comments`, { token: T(u) });
  r = await cm('', 'POST', cat, { text: 'first thoughts' });
  const t1 = r.comment;
  r = await cm('', 'POST', bob, { text: 'agreed', parent: t1.id });
  assert.strictEqual(r.status, 200, JSON.stringify(r));
  const a1 = r.comment;
  assert.deepStrictEqual([a1.parent, r.comments], [t1.id, 2]);
  r = await cm('', 'POST', cat, { text: 'thanks', parent: a1.id });
  const a2 = r.comment;
  assert.strictEqual(a2.parent, t1.id, 'an answer to a reply hangs under the same comment');
  assert.strictEqual((await cm('', 'POST', bob, { text: 'x', parent: 'f'.repeat(24) })).status, 404, 'no such comment to answer');
  assert.strictEqual((await cm('', 'POST', bob, { text: 'x', parent: { $ne: 1 } })).status, 404, 'a parent that is not an id');
  assert.strictEqual((await cm('', 'POST', bob, { text: '   ', parent: t1.id })).status, 400);
  r = await listFor(ann);
  assert.deepStrictEqual(r.comments.map((c) => [c.id, c.parent || null, c.likes, c.liked, c.edited]), [[t1.id, null, 0, false, undefined], [a1.id, t1.id, 0, false, undefined], [a2.id, t1.id, 0, false, undefined]]);

  r = await cm(`/${t1.id}`, 'PATCH', cat, { text: '  first thoughts, edited  ' });
  assert.strictEqual(r.status, 200, JSON.stringify(r));
  assert.deepStrictEqual([r.comment.text, r.comment.mine, typeof r.comment.edited], ['first thoughts, edited', true, 'number']);
  assert.strictEqual((await cm(`/${t1.id}`, 'PATCH', bob, { text: 'mine now' })).status, 403, 'only the writer edits');
  assert.strictEqual((await cm(`/${t1.id}`, 'PATCH', ann, { text: 'mine now' })).status, 403, 'not even the post author');
  assert.strictEqual((await cm(`/${t1.id}`, 'PATCH', mod, { text: 'mine now' })).status, 403, 'nor a moderator');
  assert.strictEqual((await cm(`/${t1.id}`, 'PATCH', cat, { text: '   ' })).status, 400);
  assert.strictEqual((await cm(`/${t1.id}`, 'PATCH', cat, { text: 'x'.repeat(501) })).status, 400);
  assert.strictEqual((await cm('/' + 'f'.repeat(24), 'PATCH', cat, { text: 'hi' })).status, 404);
  r = await listFor(bob);
  assert.deepStrictEqual([r.comments[0].text, typeof r.comments[0].edited, r.comments.length], ['first thoughts, edited', 'number', 3], 'everyone sees the new text, in the same place');

  const like = (u, c) => cm(`/${c.id}/like`, 'POST', u);
  r = await like(bob, t1); assert.deepStrictEqual([r.liked, r.likes], [true, 1]);
  r = await like(ann, t1); assert.deepStrictEqual([r.liked, r.likes], [true, 2]);
  r = await like(bob, t1); assert.deepStrictEqual([r.liked, r.likes], [false, 1], 'a second tap takes it back');
  r = await listFor(ann);
  assert.deepStrictEqual([r.comments[0].likes, r.comments[0].liked], [1, true]);
  r = await listFor(bob);
  assert.deepStrictEqual([r.comments[0].likes, r.comments[0].liked], [1, false], 'each person sees whether they liked it');
  assert.strictEqual((await like(bob, { id: 'f'.repeat(24) })).status, 404);
  assert.strictEqual((await call(`/posts/${p1.id}/comments/${t1.id}/like`, { method: 'POST' })).status, 401, 'it needs a login');

  assert.strictEqual((await cm(`/${a1.id}`, 'DELETE', cat)).status, 403, 'a stranger cannot remove a reply');
  r = await cm(`/${a1.id}`, 'DELETE', bob);
  assert.deepStrictEqual([r.status, r.comments], [200, 2], 'the writer removes their reply');
  r = await cm(`/${t1.id}`, 'DELETE', ann);
  assert.deepStrictEqual([r.status, r.comments], [200, 0], 'the post author removes a comment and the replies under it go too');
  assert.deepStrictEqual(store.db.posts[p1.id].comments, []);
  step('comments can be answered, edited by their writer, liked, and go with their replies');

  // ---- reports ----
  for (const u of [bob, cat, mod]) U(u).createdAt -= 2 * DAY; // only established accounts count toward hiding
  const rep = (u, reason = 'spam') => call(`/posts/${p3.id}/report`, { method: 'POST', token: T(u), body: { reason, details: 'looks like an advert' } });
  assert.strictEqual((await rep(ann)).status, 400, 'not your own');
  assert.strictEqual((await rep(bob, 'nonsense')).status, 400);
  assert.strictEqual((await rep(bob)).status, 200);
  assert.strictEqual((await rep(bob)).status, 400, 'once each');
  assert.strictEqual((await rep(cat)).status, 200);
  assert.strictEqual(store.db.posts[p3.id].hidden, false, 'two reports are not enough');
  assert.strictEqual((await rep(mod)).status, 200);
  assert.strictEqual(store.db.posts[p3.id].hidden, true, 'the third one hides it');
  assert.strictEqual((await call(`/posts/${p3.id}`, { token: T(cat) })).status, 404, 'a hidden post is gone for everybody else');
  assert.ok(!(await call('/posts', { token: T(cat) })).posts.some((p) => p.id === p3.id), 'and out of the feeds');
  assert.strictEqual((await call(`/posts/${p3.id}`, { token: T(ann) })).post.hidden, true, 'its author still sees it');
  assert.strictEqual((await call(`/posts/${p3.id}`, { token: T(mod) })).status, 200, 'and so does a moderator');
  step('three reports from established accounts hide a post');

  // ---- deleting a post ----
  assert.strictEqual((await call(`/posts/${p1.id}`, { method: 'DELETE', token: T(bob) })).status, 403);
  assert.ok(referencedImages().has(pic.id), 'a post picture counts as used');
  await store.pruneImages(referencedImages());
  assert.ok(await store.getImage(pic.id), 'so the clean-up at startup keeps it');
  assert.strictEqual((await call(`/posts/${p1.id}`, { method: 'DELETE', token: T(ann) })).status, 200);
  assert.ok(!(await store.getImage(pic.id)), 'the picture goes with its post');
  assert.strictEqual((await call(`/posts/${p1.id}`, { token: T(cat) })).status, 404);
  assert.strictEqual((await call(`/posts/${pBob.id}`, { method: 'DELETE', token: T(mod) })).status, 200, 'a moderator can remove any post');
  step('deleting a post deletes its picture');

  // ---- deleting an account ----
  r = await putPicture(makePng(32, 32), T(cat));
  assert.strictEqual(r.status, 200, JSON.stringify(r));
  const catPic = r.image.id;
  const pCat = (await post(cat, { text: 'bye soon', image: catPic })).post;
  await call(`/posts/${p2.id}/like`, { method: 'POST', token: T(cat) });
  await call(`/posts/${p2.id}/comments`, { method: 'POST', token: T(cat), body: { text: 'will go too' } });
  assert.strictEqual(store.db.posts[p2.id].likes.length, 1);
  r = await call(`/admin/users/${id(cat)}/delete`, { method: 'POST', token: T(mod), body: { confirm: 'postcat' } });
  assert.strictEqual(r.status, 200, JSON.stringify(r));
  assert.ok(!store.db.posts[pCat.id], 'their posts go');
  assert.ok(!(await store.getImage(catPic)), 'and their pictures');
  assert.deepStrictEqual([store.db.posts[p2.id].likes, store.db.posts[p2.id].comments], [[], []], 'their likes and comments on other posts go too');
  assert.ok(!store.db.posts[p3.id].reports.some((x) => x.by === id(cat)), 'and their reports');
  step('deleting an account removes its posts, pictures, likes and comments');

  console.log('\nposts-flow-test: all passed');
})().catch((e) => { console.error('FAIL', e); process.exitCode = 1; }).finally(async () => { httpServer.close(); await cleanup(); process.exit(process.exitCode || 0); });
