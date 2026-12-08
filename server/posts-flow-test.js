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
  for (let i = 0; i < 10; i++) { r = await putPicture(makePng(16, 16), T(cat)); assert.strictEqual(r.status, 200, JSON.stringify(r)); waiting.push(r.image.id); }
  assert.strictEqual((await putPicture(makePng(16, 16), T(cat))).status, 429, 'ten waiting pictures at most');
  for (const w of waiting) assert.strictEqual((await call(`/posts/image/${w}`, { method: 'DELETE', token: T(cat) })).status, 200);
  step('ten pictures can wait for a post');

  // ---- videos (ffmpeg is swapped for a stand-in: the real one is tested in postvideo-test.js) ----
  const videoLib = require('./postvideo');
  const realMakeVideo = videoLib.makePostVideo;
  let madeVideos = 0;
  const fakeMp4 = (n) => Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom', 'latin1'), Buffer.alloc(40, n)]);
  videoLib.makePostVideo = async (buf) => {
    if (buf.toString('latin1') === 'too long') throw Object.assign(new Error('Videos can be 30 seconds at most'), { status: 400 });
    return { buf: fakeMp4(++madeVideos), width: 720, height: 1280, duration: 12.5 };
  };
  const putVideo = async (buf, token, type = 'video/mp4') => {
    const res = await fetch(base + '/api/posts/video', { method: 'PUT', headers: { 'Content-Type': type, Authorization: 'Bearer ' + token }, body: buf });
    return { status: res.status, ...(await res.json().catch(() => ({}))) };
  };
  try {
    const post = (u, body) => call('/posts', { method: 'POST', token: T(u), body }); // the shared helper is declared further down
    assert.strictEqual((await putVideo(Buffer.from('x'), 'nope')).status, 401, 'a video needs a login');
    assert.strictEqual((await putVideo(Buffer.from('not a video'), T(cat), 'image/png')).status, 400, 'only video types are read');
    r = await putVideo(Buffer.from('too long'), T(cat));
    assert.deepStrictEqual([r.status, r.error], [400, 'Videos can be 30 seconds at most'], 'what the video code says is what the person is told');
    r = await putVideo(Buffer.from('a video'), T(cat));
    assert.strictEqual(r.status, 200, JSON.stringify(r));
    const vid = r.video;
    assert.deepStrictEqual([vid.width, vid.height, vid.duration], [720, 1280, 12.5]);
    assert.strictEqual((await putVideo(Buffer.from('another'), T(cat))).status, 429, 'one video waits for its post at a time');
    const played = await fetch(base + '/api/posts/video/' + vid.id);
    assert.strictEqual(played.status, 200);
    assert.deepStrictEqual([played.headers.get('content-type'), played.headers.get('accept-ranges')], ['video/mp4', 'bytes']);
    assert.strictEqual(Buffer.from(await played.arrayBuffer()).length, fakeMp4(1).length);
    const part = await fetch(base + '/api/posts/video/' + vid.id, { headers: { Range: 'bytes=4-11' } });
    assert.deepStrictEqual([part.status, part.headers.get('content-range'), Buffer.from(await part.arrayBuffer()).toString('latin1')], [206, `bytes 4-11/${fakeMp4(1).length}`, 'ftypisom']);
    assert.strictEqual((await fetch(base + '/api/posts/video/' + vid.id, { headers: { Range: 'bytes=9999-' } })).status, 416);
    assert.strictEqual((await fetch(base + '/api/posts/video/' + pic.id)).status, 404, 'a picture is not served as a video, even though an AVIF file also starts with ftyp');
    assert.strictEqual((await fetch(base + '/api/posts/video/' + 'f'.repeat(32))).status, 404);
    assert.strictEqual((await call(`/posts/video/${vid.id}`, { method: 'DELETE', token: T(bob) })).status, 404, 'only its owner discards it');
    assert.strictEqual((await post(bob, { text: 'not mine', video: vid.id })).status, 400, 'somebody else\'s video');
    assert.strictEqual((await post(cat, { text: 'bad', video: 12 })).status, 400, 'not an id');
    assert.strictEqual((await post(cat, { text: 'bad', video: 'f'.repeat(32) })).status, 400, 'never uploaded');
    r = await post(cat, { text: '', video: vid.id });
    assert.strictEqual(r.status, 200, 'a video alone is a post: ' + JSON.stringify(r));
    const pVideo = r.post;
    assert.deepStrictEqual(pVideo.video, { id: vid.id, width: 720, height: 1280, duration: 12.5 });
    assert.deepStrictEqual(pVideo.images, []);
    assert.deepStrictEqual((await call(`/posts/${pVideo.id}`, { token: T(ann) })).post.video, pVideo.video, 'and a reader gets it too');
    assert.ok(referencedImages().has(vid.id), 'the video counts as used, so the clean-up at startup keeps it');
    assert.strictEqual((await post(cat, { text: 'again', video: vid.id })).status, 400, 'a used video cannot go into another post');
    assert.strictEqual((await call(`/posts/${pVideo.id}`, { method: 'DELETE', token: T(cat) })).status, 200);
    assert.ok(!(await store.getImage(vid.id)), 'the video goes with its post');

    // a video and a picture are not one post; a discarded video is deleted
    r = await putVideo(Buffer.from('second'), T(bob));
    assert.strictEqual(r.status, 200, JSON.stringify(r));
    const bobVideo = r.video;
    r = await putPicture(makePng(20, 20), T(bob));
    assert.strictEqual(r.status, 200, JSON.stringify(r));
    const bobPic = r.image;
    assert.strictEqual((await post(bob, { text: 'both', video: bobVideo.id, images: [bobPic.id] })).status, 400, 'pictures or a video, not both');
    assert.strictEqual((await call(`/posts/video/${bobVideo.id}`, { method: 'DELETE', token: T(bob) })).status, 200);
    assert.ok(!(await store.getImage(bobVideo.id)), 'a discarded video is deleted');
    assert.strictEqual((await call(`/posts/image/${bobPic.id}`, { method: 'DELETE', token: T(bob) })).status, 200);

    // what a video holds over 2 MB is counted in its author's storage, and goes when the post does
    const bigMp4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom', 'latin1'), Buffer.alloc(3 * 1024 * 1024, 7)]);
    videoLib.makePostVideo = async () => ({ buf: bigMp4, width: 720, height: 1280, duration: 20 });
    const base0 = (await store.userStorage(id(cat))).postMedia;
    r = await putVideo(Buffer.from('big'), T(cat));
    assert.strictEqual(r.status, 200, JSON.stringify(r));
    r = await post(cat, { text: '', video: r.video.id });
    assert.strictEqual(r.status, 200, JSON.stringify(r));
    const bigPost = r.post;
    const withBig = await store.userStorage(id(cat));
    assert.strictEqual(withBig.postMedia - base0, store.postOverflow(bigMp4.length), 'the part over 2 MB is the author\'s');
    assert.ok(withBig.total >= withBig.postMedia, 'and it is in the total the storage bar shows');
    assert.strictEqual((await store.userStorage(id(bob))).postMedia, 0, 'nobody else is charged, and small pictures and videos cost nothing here');
    assert.strictEqual((await call(`/posts/${bigPost.id}`, { method: 'DELETE', token: T(cat) })).status, 200);
    assert.strictEqual((await store.userStorage(id(cat))).postMedia, base0, 'deleting the post gives it back');
  } finally {
    videoLib.makePostVideo = realMakeVideo;
  }
  step('a video is made small, checked, stored and played in pieces, and goes with its post');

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
  assert.deepStrictEqual(p1.images, [{ id: pic.id, width: 1440, height: 720 }], 'the older single picture is a list of one');
  assert.strictEqual(p1.author.id, id(ann));
  assert.deepStrictEqual([p1.attach.kind, p1.attach.name, p1.attach.code, p1.attach.members, p1.attach.unavailable], ['server', 'Chess Club', store.db.servers[pubSrv.id].inviteCode, 2, undefined]);
  assert.strictEqual((await post(ann, { text: 'again', image: pic.id })).status, 400, 'a picture goes into one post');
  assert.strictEqual((await post(bob, { text: 'mine now', image: pic.id })).status, 400, 'and not into somebody else\'s');
  assert.strictEqual((await post(ann, { text: 'x', image: 'f'.repeat(32) })).status, 400, 'an id that was never uploaded');
  step('a post carries its picture and a live server card');

  // ---- a post with several pictures ----
  const many = [];
  for (let i = 0; i < 10; i++) { r = await putPicture(makePng(40 + i, 30), T(bob)); assert.strictEqual(r.status, 200, JSON.stringify(r)); many.push(r.image); }
  const ids = many.map((x) => x.id);
  assert.strictEqual((await putPicture(makePng(8, 8), T(bob))).status, 429, 'ten are waiting, so no eleventh upload');
  assert.strictEqual((await post(bob, { text: 'too many', images: [...ids, 'f'.repeat(32)] })).status, 400, 'eleven pictures in a post');
  assert.strictEqual((await post(bob, { text: 'not yours', images: [ids[0], pic.id] })).status, 400, 'one of them is somebody else\'s');
  assert.strictEqual((await post(bob, { text: 'never uploaded', images: [ids[0], 'f'.repeat(32)] })).status, 400);
  assert.strictEqual((await post(bob, { text: 'bad', images: 'abc' })).status, 400, 'not a list');
  assert.strictEqual((await post(bob, { text: 'bad', images: [{ $ne: 1 }] })).status, 400, 'not ids');
  assert.ok(await store.getImage(ids[0]), 'a refused post leaves the pictures waiting');
  const order = [ids[3], ids[0], ids[9], ids[1]];
  r = await post(bob, { text: '', images: order, attach: null });
  assert.strictEqual(r.status, 200, 'pictures alone are a post: ' + JSON.stringify(r));
  const pMany = r.post;
  assert.deepStrictEqual(pMany.images.map((x) => x.id), order, 'shown in the order they were sent');
  assert.deepStrictEqual(pMany.images.map((x) => [x.width, x.height]), [[43, 30], [40, 30], [49, 30], [41, 30]]);
  assert.deepStrictEqual([pMany.image, pMany.width, pMany.height], [ids[3], 43, 30], 'the first one is also in the older fields');
  assert.strictEqual((await post(bob, { text: 'again', images: [ids[3]] })).status, 400, 'a used picture cannot go into another post');
  assert.deepStrictEqual((await call(`/posts/${pMany.id}`, { token: T(cat) })).post.images.map((x) => x.id), order, 'and a reader gets the same list');
  for (const i of order) assert.ok(referencedImages().has(i), 'every picture counts as used');
  const spare = ids.filter((x) => !order.includes(x));
  r = await post(bob, { text: 'six more', images: [...spare, spare[0]] }); // a repeated id counts once
  assert.strictEqual(r.status, 200, JSON.stringify(r));
  assert.deepStrictEqual(r.post.images.map((x) => x.id), spare);
  const pSix = r.post;
  assert.strictEqual((await call('/posts/analytics?scope=mine', { token: T(bob) })).totals.pictures, 2, 'the analytics count posts with pictures');
  assert.strictEqual((await call(`/posts/${pMany.id}`, { method: 'DELETE', token: T(bob) })).status, 200);
  for (const i of order) assert.ok(!(await store.getImage(i)), 'every picture goes with its post');
  assert.ok(await store.getImage(spare[0]), 'and only that post\'s pictures');
  assert.strictEqual((await call(`/posts/${pSix.id}`, { method: 'DELETE', token: T(bob) })).status, 200);
  for (const i of spare) assert.ok(!(await store.getImage(i)));
  step('a post carries up to ten pictures, in order, and deleting it deletes them all');

  // ---- a post with a song ----
  const music = require('./music');
  const apple = { tid: 111, title: 'Midnight City', artist: 'M83', art: 'https://is1-ssl.mzstatic.com/image/thumb/x/200x200bb.jpg', preview: 'https://audio-ssl.itunes.apple.com/itunes-assets/AudioPreview/v4/x/mzaf_1.plus.aac.p.m4a', link: 'https://music.apple.com/us/album/midnight-city/1?i=111' };
  const realLookup = music.lookup;
  let asked = [];
  music.lookup = async (tid) => { asked.push(tid); if (tid === 999) throw new Error('offline'); return tid === 111 ? { ...apple } : null; }; // no network in the test
  r = await post(ann, { text: '', song: { tid: 111 } });
  assert.strictEqual(r.status, 200, 'a song alone is a post: ' + JSON.stringify(r));
  const pSong = r.post;
  assert.deepStrictEqual(pSong.song, { kind: 'track', tid: 111, title: 'Midnight City', artist: 'M83', art: apple.art, url: apple.preview, link: apple.link });
  assert.deepStrictEqual(asked, [111], 'the server looked the song up itself');
  r = await post(ann, { text: 'with a part', song: { tid: 111, start: 4, end: 20 }, images: [] });
  assert.deepStrictEqual([r.status, r.post.song.start, r.post.song.end], [200, 4, 20], JSON.stringify(r));
  const pPart = r.post;
  r = await post(ann, { text: 'Look and listen', song: { tid: 111, title: 'Forged', preview: 'https://evil.example/a.m4a', art: 'https://evil.example/a.jpg' } });
  assert.strictEqual(r.status, 200, JSON.stringify(r));
  assert.deepStrictEqual([r.post.song.title, r.post.song.url, r.post.song.art], ['Midnight City', apple.preview, apple.art], 'only what Apple said is kept, never what the browser sent');
  const pFake = r.post;
  assert.strictEqual((await post(ann, { text: 'x', song: { tid: 222 } })).status, 404, 'no such song, or it has no preview');
  assert.strictEqual((await post(ann, { text: 'x', song: { tid: 999 } })).status, 502, 'Apple could not be reached');
  assert.strictEqual((await post(ann, { text: 'x', song: { tid: 'abc' } })).status, 400);
  assert.strictEqual((await post(ann, { text: 'x', song: 'nope' })).status, 400);
  assert.strictEqual((await post(ann, { text: 'x', song: { tid: 111, start: 4, end: 5 } })).status, 400, 'a part has to be at least 3 seconds');
  asked = [];
  assert.strictEqual((await post(ann, { text: 'x'.repeat(2001), song: { tid: 111 } })).status, 400);
  assert.deepStrictEqual(asked, [], 'a post that is refused anyway does not ask Apple');
  const withPic = await putPicture(makePng(20, 20), T(ann));
  r = await post(ann, { text: 'both', images: [withPic.image.id], song: { tid: 111 } });
  assert.strictEqual(r.status, 200, JSON.stringify(r));
  assert.deepStrictEqual([r.post.images.length, r.post.song.tid], [1, 111], 'a picture and a song in one post');
  const pBoth = r.post;
  r = await post(ann, { text: 'song fails', images: [(await putPicture(makePng(21, 21), T(ann))).image.id], song: { tid: 999 } });
  assert.strictEqual(r.status, 502);
  assert.strictEqual((await call(`/posts/${pBoth.id}`, { token: T(cat) })).post.song.title, 'Midnight City', 'and a reader gets the song too');
  r = await call('/posts?scope=song&song=111', { token: T(cat) });
  assert.strictEqual(r.status, 200, JSON.stringify(r));
  assert.deepStrictEqual(r.posts.map((x) => x.id).sort(), [pSong, pPart, pFake, pBoth].map((x) => x.id).sort(), 'the song page lists every post with that song, and nothing else');
  assert.strictEqual(r.total, 4);
  assert.strictEqual((await call('/posts?scope=song&song=abc', { token: T(cat) })).status, 400);
  for (const x of [pSong, pPart, pFake, pBoth]) assert.strictEqual((await call(`/posts/${x.id}`, { method: 'DELETE', token: T(ann) })).status, 200);
  music.lookup = realLookup;
  step('a post can carry a song from Apple with its 30 second preview, looked up by the server from the track id');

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

  // ---- views ----
  const view = (pid, u) => call(`/posts/${pid}/view`, { method: 'POST', token: u ? T(u) : undefined });
  assert.strictEqual((await view(p1.id, ann)).status, 200);
  assert.strictEqual(store.db.posts[p1.id].views, undefined, 'the author looking at their own post is not a view');
  assert.strictEqual((await view(p1.id, cat)).status, 200);
  assert.strictEqual((await view(p1.id, cat)).status, 200);
  assert.strictEqual(store.db.posts[p1.id].views, 1, 'the same person again straight away counts once');
  assert.strictEqual((await view(p1.id, bob)).status, 200);
  assert.deepStrictEqual([store.db.posts[p1.id].views, store.db.posts[p1.id].viewers], [2, [id(cat), id(bob)]], 'two views from two people');
  assert.strictEqual((await view('nothing', cat)).status, 404, 'no such post');
  assert.strictEqual((await view(p1.id)).status, 401, 'it needs a login');
  r = await call('/posts/analytics?scope=mine', { token: T(ann) });
  assert.deepStrictEqual([r.totals.views, r.totals.viewers], [2, 2], 'the analytics show the views and the people');
  assert.strictEqual(r.daily[r.daily.length - 1].views, 2, 'on today\'s bar');
  assert.strictEqual(r.topPosts.find((p) => p.id === p1.id).views, 2, 'and on the post');
  step('a view is counted once per person, never for the author, and shows in the analytics');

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
