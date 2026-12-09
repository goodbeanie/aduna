'use strict';
// The yearly recap. Counts only: no message text is kept and nobody's name is attached to who they talked to. The only things it names are the
// public servers that grew the most and the people who supported Aduna that year. Emoji are counted while a
// server message is read and the text is dropped right after (DMs and group chats are encrypted, so they only count as messages).
// Pure, no Express and no database (recap-test.js). index.js builds it on 25 December and keeps one small file per person.
//
// What the server already knew: messages, dms, gmsgs, calllog, friendships, clips, servers, posts, wordle, contexto, puzzle, user.badges.
// Deleting any of those used to take it out of the numbers, so they are also counted as they happen (recap-ledger.js: a bucket on each person for the year,
// and totals for everyone per year and for all time, which never reset). buildAll takes the larger of what is left and what was counted (opts.ledger).
// What it did not, so it is counted on the user from now on (u.recap[year]): credits earned, quests completed, badges earned, scrolls through the posts feed
// (the app sends them in batches: POST /api/posts/scrolls), and time in server
// voice channels and group calls (each person's own stay, from when someone else was there). Calls in a DM come from the call log, which keeps the
// newest 200 per conversation. Day and hour are UTC. Friendships use the day they were accepted (older ones only have the day of the request).
// A badge count of null means nothing was counted yet; badgesHeld is how many the person holds today.
const fs = require('fs');
const path = require('path');
const music = require('./music');
const supporterLib = require('./supporter');

const EMOJI = /\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic})*/gu;
const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;
const CLIP_STATES = new Set(['live', 'expired']);
const VOICE_TICK_MS = 30_000;

const yearOf = (ms) => new Date(ms).getUTCFullYear();
const inYear = (ms, y) => Number.isFinite(ms) && yearOf(ms) === y;

// ---------- counters kept on the user ----------
function slot(u, at) {
  const all = u.recap || (u.recap = {}), y = yearOf(at);
  return all[y] || (all[y] = {});
}
function bump(u, key, n, at = Date.now()) {
  if (!u || !(n > 0)) return;
  const c = slot(u, at);
  c[key] = (c[key] || 0) + n;
}
function atLeast(u, key, n, at = Date.now()) {
  if (!u || !(n > 0)) return;
  const c = slot(u, at);
  if (!(c[key] >= n)) c[key] = n;
}
// null when nothing was ever counted, so "0" is never shown for something the server was not watching
const counter = (u, y, key) => { const c = u.recap && u.recap[y]; return c && Number.isFinite(c[key]) ? c[key] : null; };

// Who is in a server voice channel, sampled on a timer. Joins, leaves, kicks and dropped connections all look the same from here.
function createVoiceMeter({ now = Date.now, tickMs = VOICE_TICK_MS } = {}) {
  const sessions = new Map(); // uid -> { since, last }
  return {
    // returns [{ uid, add (seconds since the last tick), session (seconds in this stay so far) }]
    tick(present) {
      const t = now(), here = new Set(present), out = [];
      for (const uid of here) {
        const s = sessions.get(uid);
        if (!s) { sessions.set(uid, { since: t, last: t }); continue; }
        out.push({ uid, add: Math.min(Math.round((t - s.last) / 1000), Math.round(tickMs / 500)), session: Math.round((t - s.since) / 1000) });
        s.last = t;
      }
      for (const uid of [...sessions.keys()]) if (!here.has(uid)) sessions.delete(uid);
      return out;
    },
  };
}

// ---------- the numbers ----------
// The key with the highest count; a tie is settled at random.
function pickTop(counts, rng = Math.random) {
  let best = 0, tied = [];
  for (const [k, n] of counts) {
    if (n > best) { best = n; tied = [k]; } else if (n === best && n > 0) tied.push(k);
  }
  return tied.length ? tied[Math.floor(rng() * tied.length)] : null;
}
function pickTopN(counts, n, rng = Math.random) {
  const left = new Map(counts), out = [];
  while (out.length < n) {
    const k = pickTop(left, rng);
    if (k === null) break;
    out.push(k);
    left.delete(k);
  }
  return out;
}

// The servers that took in the most people this year. Only people still in the server count (joinedAt is dropped when someone leaves),
// and only servers that are listed publicly, since their names and pictures end up in a video anyone can share. skip is the official server.
const MAX_SERVERS = 5;
const publicServer = (s) => s.visibility === 'public' && !s.listingHold;
function topServers(servers, users, year, { skip = null, listed = publicServer } = {}) {
  const gained = (s) => Object.entries(s.joinedAt || {}).filter(([uid, at]) => inYear(at, year) && (s.members || []).includes(uid) && users[uid] && !users[uid].bot && !users[uid].deleted).length;
  return Object.values(servers)
    .filter((s) => s && s.id !== skip && listed(s))
    .map((s) => ({ name: String(s.name || '').trim().slice(0, 40), icon: s.iconImage || null, gained: gained(s) }))
    .filter((s) => s.name && s.gained > 0)
    .sort((a, b) => b.gained - a.gained || a.name.localeCompare(b.name))
    .slice(0, MAX_SERVERS);
}

// Who backed Aduna during the year, highest rank first. Their username, rank and picture are already public (the badge sits next to the name).
// A subscription payment in the year counts, with the plan it was for. A gift from a creator account only keeps its end date, so it counts when
// it ran out during the year, or when it is still running and the year is the current one. Creator accounts' own free Plus is not a payment.
const MAX_SUPPORTERS = 300;
function topSupporters(users, year, now = Date.now()) {
  const rank = (id) => supporterLib.RANKS.findIndex((r) => r.id === id);
  const found = [];
  for (const u of Object.values(users)) {
    if (!u || u.bot || u.deleted || !u.username) continue;
    let best = -1;
    for (const p of Array.isArray(u.storagePayments) ? u.storagePayments : []) if (p && inYear(p.at, year)) best = Math.max(best, rank(p.plan || 'plus'));
    const gift = u.supporter && typeof u.supporter === 'object' ? u.supporter : null;
    const until = gift ? Number(gift.until) : 0;
    if (gift && (inYear(until, year) || (yearOf(now) === year && until > now))) best = Math.max(best, rank(gift.rank));
    if (best >= 0) found.push({ name: String(u.username), tier: supporterLib.RANKS[best].id, icon: u.avatarImage || null, best });
  }
  return found
    .sort((a, b) => b.best - a.best || a.name.localeCompare(b.name))
    .slice(0, MAX_SUPPORTERS)
    .map(({ name, tier, icon }) => ({ name, tier, icon }));
}

// top N% = 1 + the people strictly ahead of you, out of everyone who has a number for it
function percentiler(values) {
  const sorted = values.filter((v) => v > 0).sort((a, b) => a - b);
  return (v) => {
    if (!(v > 0) || !sorted.length) return null;
    let lo = 0, hi = sorted.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (sorted[mid] <= v) lo = mid + 1; else hi = mid; }
    return Math.max(1, Math.round((100 * (sorted.length - lo + 1)) / sorted.length));
  };
}

function titleFor(hour, messagesTop) {
  if (messagesTop !== null && messagesTop <= 5) return 'Chatterbox';
  if (hour === null) return null;
  if (hour >= 22 || hour <= 4) return 'Night Owl';
  if (hour >= 5 && hour <= 8) return 'Early Bird';
  return 'Daytimer';
}

const blank = () => ({ messages: 0, files: 0, hours: new Map(), days: new Map(), emoji: new Map(), callSeconds: 0, longestCall: 0, friends: 0, clips: 0 });
const add = (map, key, n = 1) => map.set(key, (map.get(key) || 0) + n);
const gameTotals = (rec, key) => Object.values((rec && rec.stats) || {}).reduce((s, x) => s + (x[key] || 0), 0);
const gameBest = (...recs) => Math.max(0, ...recs.flatMap((rec) => Object.values((rec && rec.stats) || {}).map((x) => x.best || 0)));

// The profile song as the recap plays it: an uploaded clip ({ id, title }) or a song picked from the search (its 30 second preview).
function songOf(u) {
  const s = u && u.song;
  if (!s) return null;
  if (s.kind === 'track') return music.trackView(s);
  return s.id ? { id: s.id, title: String(s.title || '') } : null;
}

// What people did with the posts made in the year. A post's likes and views carry no date, so they are the totals on those posts, and the author's own
// likes and comments do not count. A post under review (hidden) is left out. song is the one from the post people reacted to most (the newest on a tie).
function postStats(posts, users, year) {
  const per = new Map();
  for (const p of Object.values(posts)) {
    if (!p || !users[p.authorId] || users[p.authorId].bot || p.hidden === true || !inYear(p.createdAt, year)) continue;
    const likes = (Array.isArray(p.likes) ? p.likes : []).filter((x) => x !== p.authorId).length;
    const comments = (Array.isArray(p.comments) ? p.comments : []).filter((c) => c && c.by !== p.authorId).length;
    const s = per.get(p.authorId) || { posts: 0, likes: 0, comments: 0, views: 0, viewers: new Set(), song: null, songScore: -1, songAt: 0 };
    s.posts++; s.likes += likes; s.comments += comments;
    s.views += Number.isInteger(p.views) && p.views > 0 ? p.views : 0;
    for (const v of Array.isArray(p.viewers) ? p.viewers : []) s.viewers.add(v);
    const song = music.trackView(p.song), score = likes + comments;
    if (song && (score > s.songScore || (score === s.songScore && p.createdAt > s.songAt))) { s.song = song; s.songScore = score; s.songAt = p.createdAt; }
    per.set(p.authorId, s);
  }
  return per;
}

// What people did as the viewer of posts made in the year: how many different posts they looked at, liked, commented on and shared. Worked out from the lists
// each post already keeps (viewers, likes, comments, shares), so nothing extra is counted for it. Like the numbers above, these are about the posts made in the
// year, since a view or a like carries no date. A person's own posts never count for them, and a hidden post is left out.
function viewerStats(posts, users, year) {
  const per = new Map();
  const of = (uid) => { let s = per.get(uid); if (!s) per.set(uid, (s = { viewed: 0, liked: 0, commented: 0, shared: 0 })); return s; };
  for (const p of Object.values(posts)) {
    if (!p || !users[p.authorId] || users[p.authorId].bot || p.hidden === true || !inYear(p.createdAt, year)) continue;
    const once = (list, key) => {
      for (const uid of new Set(Array.isArray(list) ? list : [])) if (uid !== p.authorId && users[uid] && !users[uid].bot) of(uid)[key]++;
    };
    once(p.viewers, 'viewed');
    once(p.likes, 'liked');
    once((Array.isArray(p.comments) ? p.comments : []).map((c) => c && c.by), 'commented');
    once(p.shares, 'shared');
  }
  return per;
}

// Reactions, polls and wheels on this year's messages, and how many of those messages were private ones. Bots do not count.
function chatStats(messages, dms, gmsgs, users, year) {
  const person = (uid) => !!users[uid] && !users[uid].bot;
  const out = { privateMessages: 0, reactions: 0, polls: 0, pollVotes: 0, wheels: 0 };
  const read = (m, author, isPrivate) => {
    if (!inYear(m.createdAt, year)) return;
    for (const list of Object.values(m.reactions || {})) out.reactions += (Array.isArray(list) ? list : []).filter(person).length;
    if (!person(author)) return;
    if (isPrivate) out.privateMessages++;
    if (m.poll) {
      out.polls++;
      out.pollVotes += new Set((m.poll.options || []).flatMap((o) => o.votes || []).filter(person)).size;
    }
    if (m.wheel) out.wheels++;
  };
  for (const m of Object.values(messages)) read(m, m.authorId, false);
  for (const m of [...Object.values(dms), ...Object.values(gmsgs)]) read(m, m.from, true);
  return out;
}

// The songs for everyone's recap: the most used profile songs, then each author's best post song, most reacted first, no title twice.
// Only songs from Apple's search (30 second previews) are used, never a clip somebody uploaded.
const GLOBAL_SONGS = 4;
function globalSongs(counts, sample, postsBy, rng) {
  const out = pickTopN(counts, GLOBAL_SONGS, rng).map((k) => sample.get(k)).filter(Boolean);
  const title = (s) => String(s.title || '').trim().toLowerCase();
  const fromPosts = [...postsBy.values()].filter((s) => s.song).sort((a, b) => b.songScore - a.songScore || b.songAt - a.songAt);
  for (const { song } of fromPosts) {
    if (out.length === GLOBAL_SONGS) break;
    if (title(song) && !out.some((s) => title(s) === title(song))) out.push(song);
  }
  return out;
}

// ---------- the running totals (recap-ledger.js) ----------
// A person's own bucket (u.recap[year]) and the totals for everyone are put together with what is still in the database by taking the larger of the two for
// each number. A count is never taken back when something is deleted, so counted >= what is left; when there are no totals (an old database, the tests) it is
// simply what is left, as before.
const mx = (a, b) => Math.max(Number(a) || 0, Number(b) || 0);
function mergeMap(into, from, key = (k) => k) {
  if (!from || typeof from !== 'object') return;
  for (const [k, n] of Object.entries(from)) { const kk = key(k); if (n > 0) into.set(kk, mx(into.get(kk), n)); }
}
// the numbers for all time, which never reset (the ledger keeps them, one record for everybody)
const ALL_TIME_NUMBERS = ['messages', 'files', 'privateMessages', 'polls', 'wheels', 'pollVotes', 'reactions', 'callSeconds', 'friendships', 'posts', 'postLikes', 'postComments', 'postViews', 'joined', 'serversCreated'];
function allTimeView(all, rng) {
  const a = all && typeof all === 'object' ? all : {}, out = {};
  for (const k of ALL_TIME_NUMBERS) out[k] = Number(a[k]) || 0;
  const top = (m) => pickTop(new Map(Object.entries(m && typeof m === 'object' ? m : {})), rng);
  const hour = top(a.hours);
  out.longestCallMin = Math.round((Number(a.longestCall) || 0) / 60);
  out.busiestDay = top(a.days); out.busiestHour = hour === null ? null : Number(hour); out.topEmoji = top(a.emoji);
  return out;
}

// db: the collections of the main database. Returns { global, users: { [id]: recap } }; people with nothing to show are left out.
// opts.skipServer is the id of the official server, which is left out of the fastest growing ones; opts.listed says which servers may be named.
// opts.ledger is the running totals ({ year, all } from recap-ledger.js forBuild): with it, what was deleted still counts and global.allTime is added.
function buildAll(db, year, rng = Math.random, opts = {}) {
  const { users = {}, messages = {}, dms = {}, gmsgs = {}, calllog = {}, friendships = {}, clips = {}, servers = {}, posts = {}, wordle = {}, contexto = {}, puzzle = {} } = db;
  const per = new Map();
  const of = (uid) => { let p = per.get(uid); if (!p) per.set(uid, (p = blank())); return p; };

  const tally = (uid, at, files, text) => {
    const u = users[uid];
    if (!u || u.bot || !inYear(at, year)) return;
    const p = of(uid), d = new Date(at);
    p.messages++; p.files += files;
    add(p.hours, d.getUTCHours());
    add(p.days, d.toISOString().slice(0, 10));
    if (text) for (const e of text.match(EMOJI) || []) add(p.emoji, e);
  };
  for (const m of Object.values(messages)) tally(m.authorId, m.createdAt, (m.attachments || []).length, typeof m.content === 'string' ? m.content : '');
  for (const m of Object.values(dms)) tally(m.from, m.createdAt, (m.files || []).length);
  for (const m of Object.values(gmsgs)) tally(m.from, m.createdAt, (m.files || []).length);

  for (const c of Object.values(calllog)) {
    if (c.outcome !== 'completed' || c.group || !inYear(c.startedAt, year)) continue;
    for (const uid of [c.a, c.b]) if (users[uid] && !users[uid].bot) { const p = of(uid); p.callSeconds += c.seconds || 0; p.longestCall = Math.max(p.longestCall, c.seconds || 0); }
  }
  let friendshipsMade = 0;
  for (const f of Object.values(friendships)) {
    if (f.status !== 'friends' || !inYear(f.acceptedAt || f.createdAt, year)) continue; // older friendships only have the date of the request
    friendshipsMade++;
    for (const uid of [f.from, f.to]) if (users[uid]) of(uid).friends++;
  }
  for (const c of Object.values(clips)) if (CLIP_STATES.has(c.state) && inYear(c.createdAt, year) && users[c.owner]) of(c.owner).clips++;
  const postsBy = postStats(posts, users, year);
  const viewsBy = viewerStats(posts, users, year);

  // Running totals: what a person did this year stays counted after they delete it, so each number is the larger of what is left and what was counted.
  const led = opts.ledger && typeof opts.ledger === 'object' ? opts.ledger : null;
  const G = led && led.year && typeof led.year === 'object' ? led.year : null;
  if (led) {
    for (const u of Object.values(users)) {
      const c = u && !u.bot && u.recap && u.recap[year];
      if (!c || typeof c !== 'object') continue;
      const p = of(u.id);
      p.messages = mx(p.messages, c.messages); p.files = mx(p.files, c.files);
      p.callSeconds = mx(p.callSeconds, c.callSeconds); p.longestCall = mx(p.longestCall, c.longestCall); p.friends = mx(p.friends, c.friends);
      mergeMap(p.hours, c.hours, Number); mergeMap(p.days, c.days, (k) => year + '-' + k); mergeMap(p.emoji, c.emoji);
      if (c.posts || c.postLikes || c.postComments || c.postViews) {
        const s = postsBy.get(u.id) || { posts: 0, likes: 0, comments: 0, views: 0, viewers: new Set(), song: null, songScore: -1, songAt: 0 };
        s.posts = mx(s.posts, c.posts); s.likes = mx(s.likes, c.postLikes); s.comments = mx(s.comments, c.postComments); s.views = mx(s.views, c.postViews);
        postsBy.set(u.id, s);
      }
      if (c.postsViewed || c.postsLiked || c.postsCommented || c.postsShared) {
        const s = viewsBy.get(u.id) || { viewed: 0, liked: 0, commented: 0, shared: 0 };
        s.viewed = mx(s.viewed, c.postsViewed); s.liked = mx(s.liked, c.postsLiked); s.commented = mx(s.commented, c.postsCommented); s.shared = mx(s.shared, c.postsShared);
        viewsBy.set(u.id, s);
      }
    }
  }

  const people = Object.values(users).filter((u) => !u.bot && !u.deleted);
  const rows = people.map((u) => {
    const p = per.get(u.id) || blank();
    const vcSeconds = (counter(u, year, 'vcSeconds') || 0) + p.callSeconds;
    const longest = Math.max(counter(u, year, 'vcLongest') || 0, p.longestCall);
    return { u, p, vcSeconds, longest, credits: counter(u, year, 'credits'), quests: counter(u, year, 'quests'), badges: counter(u, year, 'badges'), scrolls: counter(u, year, 'scrolls') };
  });
  const topVc = percentiler(rows.map((r) => r.vcSeconds)), topMsgs = percentiler(rows.map((r) => r.p.messages));

  const out = {};
  for (const { u, p, vcSeconds, longest, credits, quests, badges, scrolls } of rows) {
    const wordleWins = gameTotals(wordle[u.id], 'won'), contextoWins = gameTotals(contexto[u.id], 'won'), puzzleWins = gameTotals(puzzle[u.id], 'solved');
    const msgTop = topMsgs(p.messages), hour = pickTop(p.hours, rng), mp = postsBy.get(u.id), vw = viewsBy.get(u.id);
    const recap = {
      userId: u.id, year, messages: p.messages, files: p.files, clips: p.clips, vcHours: Math.round(vcSeconds / 3600), credits, quests,
      posts: mp ? mp.posts : 0, postLikes: mp ? mp.likes : 0, postComments: mp ? mp.comments : 0, postViews: mp ? mp.views : 0, postViewers: mp ? mp.viewers.size : 0,
      postsViewed: vw ? vw.viewed : 0, postsLiked: vw ? vw.liked : 0, postsCommented: vw ? vw.commented : 0, postsShared: vw ? vw.shared : 0, scrolls,
      busiestDay: pickTop(p.days, rng), favoriteHour: hour, title: titleFor(hour, msgTop), topEmoji: pickTop(p.emoji, rng),
      longestCallMin: Math.round(longest / 60), friends: p.friends, badges, badgesHeld: Array.isArray(u.badges) ? u.badges.length : 0,
      wordle: wordleWins, contexto: contextoWins, puzzle: puzzleWins, bestStreak: gameBest(wordle[u.id], contexto[u.id], puzzle[u.id]),
      topPercent: { vc: topVc(vcSeconds), messages: msgTop },
      song: songOf(u), postSong: mp ? mp.song : null,
    };
    if (recap.messages || vcSeconds || recap.friends || recap.clips || recap.posts || credits || quests || wordleWins || contextoWins || puzzleWins || recap.postsViewed || recap.postsLiked || scrolls) out[u.id] = recap;
  }

  const hours = new Map(), days = new Map(), emoji = new Map(), songs = new Map(), themes = new Map(), sample = new Map();
  for (const { u, p } of rows) {
    for (const [k, n] of p.hours) add(hours, k, n);
    for (const [k, n] of p.days) add(days, k, n);
    for (const [k, n] of p.emoji) add(emoji, k, n);
    const song = songOf(u);
    if (song && song.kind === 'track' && song.title) { const key = song.title.trim().toLowerCase(); add(songs, key); if (!sample.has(key)) sample.set(key, { ...song, title: song.title.trim() }); }
    if (u.profileTheme && u.profileTheme !== 'custom') add(themes, u.profileTheme);
  }
  if (G) { mergeMap(hours, G.hours, Number); mergeMap(days, G.days); mergeMap(emoji, G.emoji); } // everybody's, including accounts that are gone
  const gx = (k, live) => (G ? mx(live, G[k]) : live);
  const chat = chatStats(messages, dms, gmsgs, users, year);
  if (G) for (const k of ['privateMessages', 'reactions', 'polls', 'pollVotes', 'wheels']) chat[k] = mx(chat[k], G[k]);
  const sum = (f) => rows.reduce((s, r) => s + f(r), 0);
  const tracked = (k) => (rows.some((r) => r[k] !== null) ? sum((r) => r[k] || 0) : null);
  const postSum = (k) => sum((r) => (postsBy.get(r.u.id) || {})[k] || 0);
  const postViewers = new Set();
  for (const { u } of rows) for (const v of (postsBy.get(u.id) || { viewers: [] }).viewers) postViewers.add(v);
  const topSongs = globalSongs(songs, sample, postsBy, rng);
  const global = {
    year, users: people.length, joinedThisYear: gx('joined', people.filter((u) => inYear(u.createdAt, year)).length),
    messages: gx('messages', sum((r) => r.p.messages)), files: gx('files', sum((r) => r.p.files)), clips: sum((r) => r.p.clips),
    posts: gx('posts', postSum('posts')), postLikes: gx('postLikes', postSum('likes')), postComments: gx('postComments', postSum('comments')), postViews: gx('postViews', postSum('views')), postViewers: postViewers.size,
    scrolls: tracked('scrolls'),
    activePeople: rows.filter((r) => r.p.messages > 0).length, ...chat,
    vcHours: Math.round(sum((r) => r.vcSeconds) / 3600), credits: tracked('credits'), quests: tracked('quests'),
    busiestDay: pickTop(days, rng), busiestHour: pickTop(hours, rng), topEmoji: pickTop(emoji, rng),
    topSong: topSongs[0] || null, topSongs, topTheme: pickTop(themes, rng),
    topServers: topServers(servers, users, year, { skip: opts.skipServer, listed: opts.listed }),
    supporters: topSupporters(users, year, opts.now),
    friendships: gx('friendships', friendshipsMade), serversCreated: gx('serversCreated', Object.values(servers).filter((s) => inYear(s.createdAt, year)).length),
    wordle: sum((r) => gameTotals(wordle[r.u.id], 'won')), contexto: sum((r) => gameTotals(contexto[r.u.id], 'won')), puzzle: sum((r) => gameTotals(puzzle[r.u.id], 'solved')),
    badges: tracked('badges'), longestCallMin: Math.round(Math.max(rows.reduce((m, r) => Math.max(m, r.longest), 0), G ? Number(G.longestCall) || 0 : 0) / 60),
    ...(led ? { allTime: allTimeView(led.all, rng) } : {}), // everybody, every year so far: never reset
  };
  return { global, users: out };
}

// ---------- files on the VM, outside the main database ----------
// <dir>/<year>/global.json and <dir>/<year>/users/<id>.json. global.json is written last, so its presence means the year is finished.
const yearDir = (dir, year) => path.join(dir, String(year));
function put(file, data) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data));
  fs.renameSync(tmp, file);
}
function write(dir, year, built) {
  const base = yearDir(dir, year);
  fs.mkdirSync(path.join(base, 'users'), { recursive: true });
  for (const [id, r] of Object.entries(built.users)) if (SAFE_ID.test(id)) put(path.join(base, 'users', id + '.json'), r);
  put(path.join(base, 'global.json'), built.global);
}
function read(dir, year, uid) {
  if (uid !== undefined && !SAFE_ID.test(String(uid))) return null;
  try { return JSON.parse(fs.readFileSync(uid === undefined ? path.join(yearDir(dir, year), 'global.json') : path.join(yearDir(dir, year), 'users', uid + '.json'), 'utf8')); } catch { return null; }
}
// A year's recap opens on 25 December at 00:00 Vancouver time. British Columbia stopped changing its clocks on 8 March 2026 and stays on UTC-7 all year
// (Pacific time, the old daylight time), so that is 07:00 UTC, in winter too. It stays open through March.
const releaseAt = (year) => Date.UTC(year, 11, 25, 7);
const openYear = (at = Date.now()) => {
  const d = new Date(at), y = d.getUTCFullYear();
  if (at >= releaseAt(y)) return y;
  return d.getUTCMonth() <= 2 ? y - 1 : null;
};
// the newest finished year that is still worth showing: this one, or the one before
function latestYear(dir, at = Date.now()) {
  const y = yearOf(at);
  return [y, y - 1].find((x) => read(dir, x) !== null) || null;
}
// the year to build now: the one that is open, if its files are not there yet
function dueYear(dir, at = Date.now()) {
  const y = openYear(at);
  return y !== null && read(dir, y) === null ? y : null;
}
// ---------- the popup ----------
// The real one shows once to someone who has a recap, while the year's recap is open (see openYear). A creator can also line one up for picked
// accounts at a chosen time (u.recapTest), to see it the way they will. ready is the newest built year, hasMine(year) says whether this person has a recap.
const TEST_MAX_PEOPLE = 25;
const TEST_MAX_AHEAD_MS = 366 * 24 * 3600_000;
function setTest(u, year, at, by) {
  u.recapTest = { year, at, by, seenAt: null };
}
function popupFor(u, ready, hasMine, now = Date.now()) {
  const t = u.recapTest;
  if (t && !t.seenAt && t.at <= now) return { year: t.year, test: true, at: t.at };
  if (ready && ready === openYear(now) && !(u.recapSeen >= ready) && hasMine(ready)) return { year: ready, test: false, at: null };
  return null;
}
// what was on screen is marked, so a test that was replaced while the old one was open still shows
function popupSeen(u, { year, test, at } = {}, now = Date.now()) {
  if (test === true) {
    if (!u.recapTest || u.recapTest.at !== at || u.recapTest.seenAt) return false;
    u.recapTest.seenAt = now;
    return true;
  }
  if (!Number.isInteger(year) || year < 2024 || now < releaseAt(year) || u.recapSeen >= year) return false;
  u.recapSeen = year;
  return true;
}

function forget(dir, uid) {
  if (!SAFE_ID.test(String(uid))) return;
  let years = [];
  try { years = fs.readdirSync(dir); } catch { return; }
  for (const y of years) { try { fs.unlinkSync(path.join(dir, y, 'users', uid + '.json')); } catch { /* not there */ } }
}

module.exports = { VOICE_TICK_MS, bump, atLeast, counter, createVoiceMeter, pickTop, pickTopN, topServers, topSupporters, viewerStats, percentiler, titleFor, buildAll, write, read, latestYear, dueYear, releaseAt, openYear, forget, TEST_MAX_PEOPLE, TEST_MAX_AHEAD_MS, setTest, popupFor, popupSeen };
