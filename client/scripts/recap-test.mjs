// The recap scenes without a browser: node client/scripts/recap-test.mjs
import assert from 'node:assert';
import { buildScenes, countText, shareText, inThird, recapToken, parseRecapShare, timeline, sceneAt, songWindows, songGain, ownSongs, SHARE_MAX, TOTAL_MS, GLOBAL_TOTAL_MS, totalMs } from '../src/recap.js';

const step = (m) => console.log('✓', m);
const keys = (s) => s.map((x) => x.key).join(',');
const mine = (extra = {}) => ({ messages: 1200, vcHours: 40, credits: 300, quests: 9, friends: 4, badges: 2, title: 'Night Owl', favoriteHour: 2, topEmoji: '🔥', ...extra });
const data = (m, g = {}) => ({ year: 2026, global: { users: 50, messages: 9000, vcHours: 700, busiestDay: '2026-03-14', topEmoji: '😂', ...g }, mine: m });
const servers = [{ name: 'Chess Club', gained: 1400 }, { name: 'Night Shift', gained: 900 }, { name: 'Art Room', gained: 300 }];
const icon = (c) => c.repeat(32);

{
  const s = buildScenes(data(mine()), 'mine');
  assert.strictEqual(keys(s), 'intro,messages,voice,credits,quests,friends,badges,emoji,outro');
  assert.deepStrictEqual(s.map((x) => x.anchor), ['c', 'tl', 'br', 'c', 'bl', 'tl', 'br', 'tr', 'bl']);
  assert.strictEqual(s[0].main.text, 'Your 2026 on Aduna');
  assert.ok(!s.some((x) => x.key === 'title'), 'no title scene any more');
  step('own recap: six stats, no two in a row in the same spot, and no title');
}
{
  const s = buildScenes(data(mine({ messages: null, vcHours: 0 })), 'mine');
  assert.strictEqual(keys(s), 'intro,credits,quests,friends,badges,emoji,outro');
  assert.deepStrictEqual(s.slice(1, 5).map((x) => x.anchor), ['c', 'tl', 'br', 'bl']);
  assert.ok(!JSON.stringify(s).includes('null'), 'a missing number never shows up');
  step('missing or zero stats are skipped, the next one takes the place');
}
{
  const s = buildScenes(data(mine({ topPercent: { vc: 12, messages: 30 } })), 'mine');
  const fun = s.find((x) => x.anchor === 'tr');
  assert.strictEqual(countText(fun.main, 0, true), 'Top 12%');
  step('the top percent line');
}
{
  const s = buildScenes(data(null), 'global');
  assert.strictEqual(s[0].main.text, 'Aduna in 2026');
  assert.strictEqual(s.find((x) => x.anchor === 'tr').main.text, 'March 14');
  assert.ok(!s.some((x) => x.key === 'servers'), 'no servers to name, no servers scene');
  assert.strictEqual(buildScenes(data(null), 'mine'), null);
  assert.strictEqual(buildScenes({ year: null, global: null, mine: null }, 'global'), null);
  step('global recap, and nothing when there is nothing to show');
}
{
  const s = buildScenes(data(null, { credits: 500, quests: 12, topServers: servers }), 'global');
  assert.strictEqual(keys(s), 'intro,messages,voice,credits,quests,servers,day,emoji,outro');
  assert.strictEqual(countText(s.find((x) => x.key === 'credits').main, 450 + 1500), '500');
  const list = s.find((x) => x.key === 'servers');
  assert.deepStrictEqual(list.main.list, servers.map((x) => ({ name: x.name, count: x.gained })));
  assert.notStrictEqual(list.anchor, s[s.indexOf(list) - 1].anchor, 'not in the same place as the scene before it');
  const junk = buildScenes(data(null, { topServers: [{ name: '', gained: 5 }, { name: 'Zero', gained: 0 }, null, { name: 'Big'.repeat(30), gained: 7 }] }), 'global');
  assert.deepStrictEqual(junk.find((x) => x.key === 'servers').main.list.map((x) => x.name.length), [32], 'bad rows are dropped and long names cut');
  assert.ok(!buildScenes(data(mine({ messages: 5 }), { topServers: servers }), 'mine').some((x) => x.key === 'servers'), 'own recap has no servers scene');
  assert.ok(shareText(s, 'global', 2026).includes('Fastest growing servers: Chess Club (+1,400), Night Shift (+900), Art Room (+300)'));
  step('global recap: more stats, and the fastest growing servers as one list');
}
{
  const s = buildScenes(data(null, { credits: 500, quests: 12, topServers: servers }), 'global');
  const tl = timeline(s, TOTAL_MS);
  const len = (i) => tl[i].to - tl[i].from;
  assert.strictEqual(tl[0].from, 0);
  assert.strictEqual(tl[tl.length - 1].to, TOTAL_MS);
  assert.ok(tl.every((x, i) => i === 0 || x.from === tl[i - 1].to), 'no gaps between scenes');
  assert.ok(len(5) > len(1) && len(0) < len(1), 'the servers list is longer than a stat, the intro shorter');
  assert.strictEqual(sceneAt(tl, 0), 0);
  assert.strictEqual(sceneAt(tl, tl[2].from), 2);
  assert.strictEqual(sceneAt(tl, TOTAL_MS), s.length - 1);
  const own = timeline(buildScenes(data(mine()), 'mine'));
  assert.strictEqual(own[own.length - 1].to, TOTAL_MS, 'someone\'s own recap is a minute too');
  step('the time is shared out by scene');
}
{
  assert.deepStrictEqual([totalMs('mine'), totalMs('global')], [60000, 120000]);
  const wins = songWindows(4, GLOBAL_TOTAL_MS);
  assert.deepStrictEqual(wins.map((w) => [w.from, w.to]), [[0, 31500], [28500, 61500], [58500, 91500], [88500, 120000]]);
  for (let t = 0; t <= GLOBAL_TOTAL_MS; t += 250) {
    const sum = wins.reduce((n, w) => n + songGain(w, t, GLOBAL_TOTAL_MS), 0);
    assert.ok(sum >= 0.99 && sum <= 1.01, 'four songs always add up to one');
  }
  const more = { credits: 500, quests: 12, friendships: 40, badges: 90, joinedThisYear: 30, activePeople: 40, serversCreated: 6, reactions: 800, privateMessages: 400, files: 70, polls: 5, pollVotes: 22, wheels: 3, wordle: 90, contexto: 40, puzzle: 60, posts: 80, postViews: 900, scrolls: 5000, busiestHour: 23, topServers: servers };
  const s = buildScenes(data(null, more), 'global');
  assert.strictEqual(keys(s), 'intro,messages,voice,credits,quests,friends,badges,joined,active,created,reactions,private,files,polls,wheels,wordle,contexto,puzzle,posts,views,scrolls,servers,day,hour,emoji,outro');
  assert.strictEqual(s.find((x) => x.key === 'polls').sub, '22 votes cast.');
  assert.ok(s.every((x, i) => i === 0 || x.anchor !== s[i - 1].anchor), 'no two scenes in a row in the same place');
  const songs = ['a', 'b', 'c', 'd'].map((c) => ({ url: 'https://audio-ssl.itunes.apple.com/' + c.repeat(140) + '.m4a', title: 'Song ' + c }));
  const t = recapToken(s, { kind: 'global', year: 2026, look: { colors: ['#112233', '#445566'], angle: 90 }, songs });
  assert.ok(t && t.length <= SHARE_MAX, 'the long one still fits in one message');
  const got = parseRecapShare(t);
  assert.ok(['messages', 'voice', 'posts', 'servers', 'outro'].every((k) => got.scenes.some((x) => x.key === k)), 'only extra stats are left out');
  step('everyone\'s recap is two minutes: more stats, four songs, and it still shares');
}
{
  assert.strictEqual(TOTAL_MS, 60000);
  const [only] = songWindows(1, TOTAL_MS);
  assert.strictEqual(only.to, TOTAL_MS, 'one song runs the whole 60 seconds (and loops)');
  const [a, b] = songWindows(2, TOTAL_MS);
  assert.deepStrictEqual([a.from, a.to, b.from, b.to], [0, 31500, 28500, 60000]);
  assert.deepStrictEqual([songGain(a, 30000, TOTAL_MS), songGain(b, 30000, TOTAL_MS)], [0.5, 0.5], 'they meet in the middle of the 60 seconds');
  assert.deepStrictEqual([songGain(b, 59000, TOTAL_MS), songGain(b, 60000, TOTAL_MS)], [1, 1], 'the end is left to the fade of the whole video');
  for (let t = 0; t <= TOTAL_MS; t += 250) {
    const sum = songGain(a, t, TOTAL_MS) + songGain(b, t, TOTAL_MS);
    assert.ok(sum >= 0.99 && sum <= 1.01, 'the two always add up to one song');
  }
  step('the cross-over is in the middle of the 60 seconds');
}
{
  const [only] = songWindows(1);
  assert.deepStrictEqual([songGain(only, 0), songGain(only, 20000), songGain(only, TOTAL_MS)], [1, 1, 1], 'one song is not faded here, the video fades it');
  const [a, b] = songWindows(2);
  assert.deepStrictEqual([songGain(a, 10000), songGain(b, 10000)], [1, 0]);
  assert.deepStrictEqual([songGain(a, 50000), songGain(b, 50000)], [0, 1]);
  assert.strictEqual(songGain(a, 27000), 1); assert.strictEqual(songGain(b, 27000), 0);
  assert.strictEqual(songGain(a, 33000), 0); assert.strictEqual(songGain(b, 33000), 1);
  step('two songs cross over in the middle');
}
{
  const s = buildScenes(data(mine()), 'mine');
  const num = s[1].main;
  assert.strictEqual(countText(num, 0), '0');
  assert.strictEqual(countText(num, 450 + 1500), '1,200');
  step('the number climbs from 0 to its value');
}
{
  const text = shareText(buildScenes(data(mine()), 'mine'), 'mine', 2026);
  assert.ok(text.startsWith('My 2026 on Aduna'));
  assert.ok(text.includes('1,200 messages sent'));
  assert.ok(!text.includes('Night Owl'));
  step('share text holds counts only');
}

{
  const look = { colors: ['#112233', '#445566', '#c9953a'], angle: 120 };
  const s = inThird(buildScenes(data(mine()), 'mine'), 'Sam');
  assert.strictEqual(s[0].main.text, "Sam's 2026 on Aduna");
  assert.strictEqual(s.find((x) => x.key === 'emoji').unit, "Sam's most-used emoji");
  const t = recapToken(s, { kind: 'mine', year: 2026, look, songs: [{ id: 'abc123', title: 'Night Drive' }] });
  assert.ok(t.startsWith('recap:1:') && t.length <= SHARE_MAX);
  const got = parseRecapShare(t);
  assert.strictEqual(got.kind, 'mine');
  assert.strictEqual(got.year, 2026);
  assert.deepStrictEqual(got.look, look);
  assert.deepStrictEqual(got.songs, [{ id: 'abc123', title: 'Night Drive' }]);
  assert.deepStrictEqual(got.scenes.map((x) => x.anchor), s.map((x) => x.anchor));
  assert.strictEqual(countText(got.scenes[1].main, 0, true), '1,200');
  assert.strictEqual(got.scenes.find((x) => x.key === 'emoji').main.text, '🔥', 'emoji survive the packing');
  step('a recap packs into a token and comes back the same');
}
{
  const look = { colors: ['#112233', '#445566'], angle: 90 };
  const s = buildScenes(data(null, { credits: 500, quests: 12, topServers: servers }), 'global');
  const songs = [{ id: 'one111', title: 'First' }, { id: 'two222', title: 'Second' }];
  const got = parseRecapShare(recapToken(s, { kind: 'global', year: 2026, look, songs }));
  assert.deepStrictEqual(got.songs, songs, 'two songs come back in order');
  assert.deepStrictEqual(got.scenes.find((x) => x.key === 'servers').main.list, servers.map((x) => ({ name: x.name, count: x.gained })));
  const long = [{ url: 'https://audio.example/' + 'a'.repeat(270), title: 'x'.repeat(60) }, { url: 'https://audio.example/' + 'b'.repeat(270), title: 'y'.repeat(60) }];
  const t = recapToken(s, { kind: 'global', year: 2026, look, songs: long });
  assert.ok(t.length <= SHARE_MAX, 'a token that is too long drops songs before it breaks');
  step('a global recap shares its servers list and both songs');
}
{
  const five = ['Chess Club', 'Night Shift', 'Art Room', 'Book Nook', 'Pixel Pals'].map((name, i) => ({ name, gained: 1000 - i * 100, icon: icon('abcde'[i]) }));
  const s = buildScenes(data(null, { credits: 500, quests: 12, friendships: 40, badges: 90, busiestHour: 23, topServers: [...five, { name: 'Sixth', gained: 1 }] }), 'global');
  assert.strictEqual(keys(s), 'intro,messages,voice,credits,quests,friends,badges,servers,day,hour,emoji,outro', 'all six stats, the servers, and three fun ones');
  assert.ok(s.every((x, i) => i === 0 || x.anchor !== s[i - 1].anchor), 'no two scenes in a row in the same place');
  const list = s.find((x) => x.key === 'servers').main.list;
  assert.strictEqual(list.length, 5, 'five servers at most');
  assert.deepStrictEqual(list.map((x) => x.icon), ['a', 'b', 'c', 'd', 'e'].map(icon), 'each server keeps its picture');
  assert.strictEqual(s.find((x) => x.key === 'hour').main.text, '23:00 UTC');
  const bad = buildScenes(data(null, { topServers: [{ name: 'A', gained: 3, icon: 'not-an-id' }, { name: 'B', gained: 2, icon: icon('f') }] }), 'global');
  assert.deepStrictEqual(bad.find((x) => x.key === 'servers').main.list, [{ name: 'A', count: 3 }, { name: 'B', count: 2, icon: icon('f') }], 'a server with no usable picture just has none');
  const noHour = buildScenes(data(null, {}), 'global');
  assert.ok(noHour.every((x, i) => i === 0 || x.anchor !== noHour[i - 1].anchor));
  step('global recap: six stats, five servers with pictures, busiest day, hour and emoji');

  const look = { colors: ['#112233', '#445566'], angle: 90 };
  const t = recapToken(s, { kind: 'global', year: 2026, look, songs: [] });
  assert.ok(t && t.length <= SHARE_MAX, 'the whole thing fits in one message');
  const got = parseRecapShare(t);
  assert.deepStrictEqual(got.scenes.find((x) => x.key === 'servers').main.list.map((x) => x.icon), ['a', 'b', 'c', 'd', 'e'].map(icon), 'the pictures survive the packing');
  assert.strictEqual(got.scenes.length, s.length);
  const songs = [{ url: 'https://audio.example/' + 'a'.repeat(270), title: 'x'.repeat(60) }, { url: 'https://audio.example/' + 'b'.repeat(270), title: 'y'.repeat(60) }];
  const tight = recapToken(s, { kind: 'global', year: 2026, look, songs });
  assert.ok(tight && tight.length <= SHARE_MAX, 'long song links are dropped first');
  step('a full global recap packs into one message, with its server pictures');
}
{
  assert.strictEqual(parseRecapShare('recap:1:not-a-real-token-at-all'), null);
  assert.strictEqual(parseRecapShare('hello'), null);
  const bad = (o) => parseRecapShare('recap:1:' + Buffer.from(JSON.stringify(o)).toString('base64url'));
  const scene = ['intro', 'Hi', '', '', 'c'];
  const ok = { k: 'g', y: 2026, c: ['#112233', '#445566'], a: 90, s: [scene, scene] };
  assert.ok(bad(ok));
  assert.strictEqual(bad({ ...ok, s: [scene] }), null, 'too few scenes');
  assert.strictEqual(bad({ ...ok, s: Array(33).fill(scene) }), null, 'too many scenes');
  assert.strictEqual(bad({ ...ok, s: [scene, ['x', 'y', '', '', 'zz']] }), null, 'unknown anchor');
  assert.strictEqual(bad({ ...ok, s: [scene, ['servers', [['A', 1], ['B', 2], ['C', 3], ['D', 4], ['E', 5], ['F', 6]], '', '', 'c']] }), null, 'more than five servers');
  assert.ok(bad({ ...ok, s: [scene, ['servers', [['A', 1], ['B', 2], ['C', 3], ['D', 4], ['E', 5]], '', '', 'c']] }), 'five is fine');
  assert.strictEqual(bad({ ...ok, s: [scene, ['servers', [['x'.repeat(41), 1]], '', '', 'c']] }), null, 'a server name that is too long');
  assert.strictEqual(bad({ ...ok, s: [scene, ['servers', [['A', -1]], '', '', 'c']] }), null, 'a negative count');
  assert.strictEqual(bad({ ...ok, s: [scene, ['servers', [['A', 1, 'javascript:alert(1)']], '', '', 'c']] }), null, 'a picture that is not an image id');
  assert.strictEqual(bad({ ...ok, s: [scene, ['servers', [['A', 1, icon('a'), 'x']], '', '', 'c']] }), null, 'a row with extra parts');
  assert.deepStrictEqual(bad({ ...ok, s: [scene, ['servers', [['A', 1, icon('a')]], '', '', 'c']] }).scenes[1].main.list, [{ name: 'A', count: 1, icon: icon('a') }]);
  assert.strictEqual(bad({ ...ok, y: 1 }), null);
  assert.strictEqual(bad({ ...ok, c: ['red', 'javascript:1'] }).look, null, 'bad colours fall back to the default look');
  assert.deepStrictEqual(bad({ ...ok, o: { u: 'http://x.example/a.mp3' } }).songs, [], 'only https song links');
  assert.deepStrictEqual(bad({ ...ok, o: { u: 'javascript:alert(1)' } }).songs, []);
  assert.strictEqual(bad({ ...ok, o: ['a', 'b', 'c', 'd', 'e'].map((i) => ({ i })) }).songs.length, 4, 'no more than four songs');
  step('a made-up token is refused or cleaned');
}

{
  const backers = [{ name: 'spark1', tier: 'spark', icon: icon('a') }, { name: 'plus1', tier: 'plus' }, { name: 'prem1', tier: 'premium' }, { name: 'plus2', tier: 'plus' }, { name: 'odd', tier: 'gold' }, { name: '', tier: 'plus' }, null];
  const s = buildScenes(data(null, { credits: 500, topServers: servers, supporters: backers }), 'global');
  assert.deepStrictEqual(keys(s).split(',').slice(-2), ['supporters', 'outro'], 'second to last');
  const crowd = s.find((x) => x.key === 'supporters');
  assert.deepStrictEqual(crowd.main.people.map((p) => p.name + ':' + p.tier), ['prem1:premium', 'plus1:plus', 'plus2:plus', 'spark1:spark'], 'highest rank first, unknown ranks and nameless rows dropped');
  assert.strictEqual(crowd.main.people[3].icon, icon('a'));
  assert.ok(s.every((x, i) => i === 0 || x.anchor !== s[i - 1].anchor), 'not in the same place as the scene before it');
  assert.ok(!buildScenes(data(mine(), { supporters: backers }), 'mine').some((x) => x.key === 'supporters'), 'own recap has no supporters scene');
  assert.ok(!buildScenes(data(null, { supporters: [] }), 'global').some((x) => x.key === 'supporters'), 'nobody to thank, no scene');
  const lens = (list) => { const sc = buildScenes(data(null, { supporters: list }), 'global'), tl = timeline(sc, TOTAL_MS), i = sc.findIndex((x) => x.key === 'supporters'); return tl[i].to - tl[i].from; };
  const many = Array.from({ length: 40 }, (_, i) => ({ name: 'p' + i, tier: 'spark' }));
  assert.ok(lens(many) > lens(backers.slice(0, 4)), 'a longer list gets more time');
  assert.strictEqual(timeline(buildScenes(data(null, { supporters: many }), 'global'), TOTAL_MS).at(-1).to, TOTAL_MS, 'still 60 seconds');
  assert.ok(!shareText(s, 'global', 2026).includes('supporters'), 'the share text leaves them out');
  const got = parseRecapShare(recapToken(s, { kind: 'global', year: 2026, look: { colors: ['#112233', '#445566'], angle: 90 }, songs: [] }));
  assert.strictEqual(got.scenes.length, s.length - 1, 'and so does a recap shared in a chat');
  assert.ok(!got.scenes.some((x) => x.key === 'supporters'));
  step('supporters: second to last, highest rank first, global only, more time for a longer list, not shared');
}

{
  const posty = { posts: 12, postLikes: 340, postComments: 25, postViews: 5000, postViewers: 410 };
  const s = buildScenes(data(mine(posty)), 'mine');
  assert.strictEqual(keys(s), 'intro,messages,voice,credits,quests,friends,badges,posts,views,emoji,outro', 'two post scenes after the other stats');
  const posts = s.find((x) => x.key === 'posts'), views = s.find((x) => x.key === 'views');
  assert.deepStrictEqual([posts.unit, posts.sub], ['posts shared', '340 likes and 25 comments on your posts.']);
  assert.deepStrictEqual([views.unit, views.sub], ['views on your posts', 'Seen by 410 different people.']);
  assert.ok(s.every((x, i) => i === 0 || x.anchor !== s[i - 1].anchor), 'no two scenes in a row in the same place');
  const third = inThird(s, 'Sam');
  assert.deepStrictEqual([third.find((x) => x.key === 'posts').sub, third.find((x) => x.key === 'views').unit], ['340 likes and 25 comments on their posts.', 'views on their posts']);
  const few = buildScenes(data(mine({ posts: 1, postLikes: 1, postViews: 0 })), 'mine');
  assert.strictEqual(few.find((x) => x.key === 'posts').sub, '1 like on your posts.');
  assert.ok(!few.some((x) => x.key === 'views'), 'no views counted, no views scene');
  assert.ok(!buildScenes(data(mine()), 'mine').some((x) => x.key === 'posts'), 'no posts, no post scenes');
  const g = buildScenes(data(null, { posts: 80, postLikes: 900, postViews: 12000, postViewers: 1 }), 'global');
  assert.deepStrictEqual([g.find((x) => x.key === 'posts').sub, g.find((x) => x.key === 'views').sub], ['900 likes on those posts.', 'Seen by 1 person.']);
  assert.ok(shareText(s, 'mine', 2026).includes('12 posts shared'));
  const t = recapToken(s, { kind: 'mine', year: 2026, look: { colors: ['#112233', '#445566'], angle: 90 }, songs: [] });
  assert.ok(t && t.length <= SHARE_MAX, 'it still fits in one message');
  assert.strictEqual(parseRecapShare(t).scenes.length, s.length);
  step('post stats: two scenes for a person and for everyone, in the right words, and they share');
}
{
  const viewer = { postsViewed: 640, postsLiked: 120, postsCommented: 18, scrolls: 4300 };
  const s = buildScenes(data(mine({ posts: 12, postLikes: 340, postViews: 5000, ...viewer })), 'mine');
  assert.strictEqual(keys(s), 'intro,messages,voice,credits,quests,friends,badges,posts,views,seen,liked,scrolls,emoji,outro', 'the viewer side comes after the creator side');
  const [seen, liked, scrolls] = ['seen', 'liked', 'scrolls'].map((k) => s.find((x) => x.key === k));
  assert.deepStrictEqual([seen.unit, seen.sub], ['posts viewed', '120 of them earned a like.']);
  assert.deepStrictEqual([liked.unit, liked.sub], ['posts liked', 'Plus 18 comments left behind.']);
  assert.deepStrictEqual([scrolls.unit, countText(scrolls.main, 0, true)], ['scrolls through the feed', '4,300']);
  assert.ok(s.every((x, i) => i === 0 || x.anchor !== s[i - 1].anchor), 'no two scenes in a row in the same place');
  assert.ok(!JSON.stringify(inThird(s, 'Sam').filter((x) => ['seen', 'liked', 'scrolls'].includes(x.key))).match(/\byou\b/i), 'nothing in the viewer lines that breaks when it is told about somebody else');
  const only = buildScenes(data({ postsViewed: 1 }), 'mine');
  assert.strictEqual(keys(only), 'intro,seen,outro', 'someone who only looked at posts still has a recap');
  assert.deepStrictEqual([only[1].unit, only[1].sub], ['post viewed', 'Plenty to look at.']);
  assert.ok(!buildScenes(data(mine({ postsViewed: 0, postsLiked: null, scrolls: 0 })), 'mine').some((x) => ['seen', 'liked', 'scrolls'].includes(x.key)), 'nothing counted, no viewer scenes');
  const g = buildScenes(data(null, { scrolls: 90000 }), 'global');
  assert.deepStrictEqual([g.find((x) => x.key === 'scrolls').unit, g.find((x) => x.key === 'scrolls').sub], ['scrolls through the feed', 'Across everyone on Aduna.']);
  assert.ok(!buildScenes(data(null), 'global').some((x) => x.key === 'scrolls'), 'no scrolls counted, no scene');
  const t = recapToken(s, { kind: 'mine', year: 2026, look: { colors: ['#112233', '#445566'], angle: 90 }, songs: [] });
  assert.ok(t && t.length <= SHARE_MAX, 'it still fits in one message');
  assert.strictEqual(parseRecapShare(t).scenes.length, s.length);
  const tl = timeline(s);
  assert.strictEqual(tl[tl.length - 1].to, TOTAL_MS, 'still exactly a minute with the extra scenes');
  step('viewer stats: posts viewed, liked and scrolls for a person, scrolls for everyone, and they share');
}
{
  const prof = { id: 'p1', title: 'Mine' }, post = { kind: 'track', tid: 7, title: 'Post Song', url: 'https://audio-ssl.itunes.apple.com/a.m4a' };
  const top = { id: 't1', title: 'Top' }, top2 = { id: 't2', title: 'Second' }, glob = { topSong: top, topSongs: [top, top2] };
  assert.deepStrictEqual(ownSongs({ postSong: post }, prof, glob), [prof, post], 'a song from a post comes second');
  assert.deepStrictEqual(ownSongs({ postSong: null }, prof, glob), [prof, top], 'no post song: the most popular profile song');
  assert.deepStrictEqual(ownSongs({}, top, glob), [top, top2], 'their own song is the most popular one: the next one fills in');
  assert.deepStrictEqual(ownSongs({}, { id: 'x', title: 'TOP' }, glob), [{ id: 'x', title: 'TOP' }, top2], 'the same title counts as the same song');
  assert.deepStrictEqual(ownSongs({ postSong: post }, null, glob), [post, top], 'no profile song: the post song leads');
  assert.deepStrictEqual(ownSongs({}, null, glob), [top, top2]);
  assert.deepStrictEqual(ownSongs({ postSong: { title: 'no link' } }, prof, glob), [prof, top], 'a song with nothing to play is skipped');
  assert.deepStrictEqual(ownSongs({}, null, {}), []);
  assert.deepStrictEqual(ownSongs(null, null, null), []);
  step('a person\'s two songs: profile song, then a post song or the most popular one, never the same twice');
}

console.log('recap scenes: all good');
