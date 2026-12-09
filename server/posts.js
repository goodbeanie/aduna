'use strict';
// Posts: a picture and/or some text, with likes and comments, and optionally a server or a shop item attached. Pure: no Express, no database,
// no sharp (tested by posts-test.js; the routes are in postroutes.js).
//
// db().posts[id] = {
//   id, authorId, text, images: [{ id, width, height }] (up to LIMITS.images pictures, AVIF; [] for none),
//   image, width, height (the first picture again, kept so posts made before there could be several still read the same: see picturesOf),
//   video: { id, width, height, duration } or absent (one video of at most 30 seconds, already compressed to MP4 by postvideo.js; a post has pictures or a video, not both),
//   song: { kind: 'track', tid, title, artist, art, preview, link?, start?, end? } or null (a song from Apple's iTunes Search API with its 30 second preview;
//   the server looks it up itself from the track id, see music.js, so only Apple's own addresses are ever kept),
//   attach: { kind: 'server' | 'item', id } or null,
//   likes: [userId], shares: [userId] (each person counted once), reports: [{ by, reason, at }],
//   comments: [{ id, by, text, at, parent?, likes?, edited? }]  (parent: the id of the comment a reply hangs under, one level only; likes: [userId] once someone
//   likes it; edited: when the writer last changed the text),
//   hidden: bool (enough reports from established accounts: only the author sees it until a moderator looks), createdAt,
//   views, viewers: [userId], viewDays: { 'YYYY-MM-DD': n }  (made by the first view, so older posts simply have none: see markViewed)
// }
// Nothing here trusts the request: every function builds a clean value from what it is given.

const listing = require('./listing');
const linksafe = require('./linksafe');
const music = require('./music');
const { rank } = require('./feedrank');

const LIMITS = {
  text: 2000, comment: 500, comments: 300, likes: 20000,
  viewers: 20000, viewDays: 90, // people remembered per post, and how many days of daily view counts a post keeps
  imageBytes: 8 * 1024 * 1024,
  images: 10, // pictures in one post
  page: 20, maxPage: 40,
  reportsToHide: 3, maxReports: 100, details: 300,
  perAuthorPerDay: 30,
  tags: 10, mentions: 10,
};
const REASONS = listing.REASONS;
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const DAY = 86_400_000;
const dayOf = (t) => new Date(t).toISOString().slice(0, 10); // UTC


// What a person typed, as one clean string. Control characters go (a newline stays), three or more blank lines become one, and the ends are trimmed.
// null when it is not a string at all.
function cleanText(v, max) {
  if (typeof v !== 'string') return null;
  const s = v.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').replace(/\n{3,}/g, '\n\n').trim();
  return Array.from(s).length > max ? undefined : s; // undefined: too long
}

// The addresses written in a text (with or without http://).
function urlsIn(text) {
  const out = [];
  for (const m of String(text || '').matchAll(/\b(?:https?:\/\/|www\.)[^\s<>"'`]+/gi)) {
    let u = m[0].replace(/[.,;:!?)\]}]+$/, '');
    if (/^www\./i.test(u)) u = 'https://' + u;
    out.push(u);
    if (out.length >= 30) break;
  }
  return out;
}

// #hashtags and @names in a text. A tag starts a word, so "a#b" and an email address are not tags. Lowercase, each once.
const TAG = /(^|[^\p{L}\p{N}_&#@])#([\p{L}\p{N}_]{1,40})/gu;
const MENTION = /(^|[^\p{L}\p{N}_&#@])@([A-Za-z0-9_]{3,20})/gu;
const allOf = (re, text) => Array.from(String(text || '').matchAll(re), (m) => m[2].toLowerCase());
const hashtagsIn = (text) => [...new Set(allOf(TAG, text))];
const mentionsIn = (text) => [...new Set(allOf(MENTION, text))];

// The tags a person typed into the tags box (not into the text): a list, each a word of letters, numbers and _ (a leading # is allowed), lowercase, each once.
// { tags } or { error }.
function cleanTags(v) {
  if (v === undefined || v === null) return { tags: [] };
  if (!Array.isArray(v)) return { error: 'Bad tags' };
  const out = [];
  for (const raw of v) {
    if (typeof raw !== 'string') return { error: 'Bad tags' };
    const t = raw.trim().replace(/^#+/, '').toLowerCase();
    if (!t) continue;
    if (!/^[\p{L}\p{N}_]{1,40}$/u.test(t)) return { error: 'A tag can only have letters, numbers and _, up to 40 characters' };
    if (!out.includes(t)) out.push(t);
  }
  if (out.length > LIMITS.tags) return { error: `Use at most ${LIMITS.tags} tags` };
  return { tags: out };
}

// Every tag of a post: the ones in its tags box and the #hashtags in its text, each once.
const tagsOf = (post) => [...new Set([...(Array.isArray(post.tags) ? post.tags : []), ...hashtagsIn(post.text)])];

// null when fine, else a sentence for the person. `checks.flagged(text)` is the word checker (appropriate.flagged), `checks.domains` the set of blocked domains.
function textProblem(text, checks = {}) {
  if (!text) return null;
  if (checks.flagged && checks.flagged(text)) return 'That text is not allowed on Aduna. Please change it.';
  if (checks.domains) for (const u of urlsIn(text)) if (linksafe.blockedBy(linksafe.hostOf(u), checks.domains)) return 'That text has a link to a site that is blocked on Aduna.';
  return null;
}

// The pictures of a post, as [{ id, width, height }]. Posts made with `images` have the list; posts from before there could be several only have
// image / width / height, which count as one picture. Nothing means [].
function picturesOf(post) {
  if (!post) return [];
  if (Array.isArray(post.images) && post.images.length) return post.images.filter((i) => i && typeof i.id === 'string');
  return post.image ? [{ id: post.image, width: post.width || 0, height: post.height || 0 }] : [];
}

// The picture ids a request asks for: `images` (a list) or the older single `image`. { ids } (each once, in the order sent) or { error }.
function cleanImageIds(body) {
  const b = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
  let list;
  if (b.images !== undefined && b.images !== null) {
    if (!Array.isArray(b.images)) return { error: 'Bad pictures' };
    list = b.images;
  } else if (b.image !== undefined && b.image !== null) list = [b.image];
  else return { ids: [] };
  if (list.length > LIMITS.images) return { error: `A post can have at most ${LIMITS.images} pictures` };
  for (const x of list) if (typeof x !== 'string' || !ID.test(x)) return { error: 'That picture is not ready. Add it again' };
  return { ids: [...new Set(list)] };
}

// The video of a post as { id, width, height, duration }, or null.
function videoOf(post) {
  const v = post && post.video;
  return v && typeof v.id === 'string' ? { id: v.id, width: v.width || 0, height: v.height || 0, duration: v.duration || 0 } : null;
}

// Every stored file a post points at: its pictures and its video.
const mediaIdsOf = (post) => [...picturesOf(post).map((i) => i.id), ...(videoOf(post) ? [videoOf(post).id] : [])];

// The video a request asks for: { video: <the id PUT /api/posts/video gave> }. { id } (null for none) or { error }.
function cleanVideoId(body) {
  const v = body && typeof body === 'object' && !Array.isArray(body) ? body.video : undefined;
  if (v === undefined || v === null) return { id: null };
  if (typeof v !== 'string' || !ID.test(v)) return { error: 'That video is not ready. Add it again' };
  return { id: v };
}

// The song a request asks for: { song: { tid, start?, end? } }. The browser only sends the track id (and, if it wants, the part of the 30 second preview to play);
// the route looks the song up itself. { pick: null } for none, { pick: { tid, section } } (section: { start, end } or null for the whole preview), or { error }.
function cleanSongPick(body) {
  const s = body && typeof body === 'object' && !Array.isArray(body) ? body.song : undefined;
  if (s === undefined || s === null) return { pick: null };
  if (typeof s !== 'object' || Array.isArray(s) || typeof s.tid !== 'number' || !Number.isInteger(s.tid) || s.tid <= 0) return { error: 'Pick a song from the search' };
  const sec = music.cleanSection(s.start, s.end);
  if (sec.error) return { error: sec.error };
  return { pick: { tid: s.tid, section: sec.section } };
}

// A shared year in review: { recap: <the recap:1: token from client/src/recap.js> }. The app checks the token again before it draws it; here it has to
// decode, its songs may only point at Apple's previews, and `words` is every piece of text in it so the caller can run textProblem on them.
// { recap: null } for none, { recap, words } or { error }.
const RECAP = /^recap:1:[A-Za-z0-9_-]{20,1792}$/; // 1800 characters in all: SHARE_MAX in the app
function cleanRecap(body) {
  const v = body && typeof body === 'object' ? body.recap : undefined;
  if (v === undefined || v === null) return { recap: null };
  const bad = { error: 'That recap could not be read. Share it again' };
  if (typeof v !== 'string' || !RECAP.test(v)) return bad;
  let d;
  try { d = JSON.parse(Buffer.from(v.slice(8), 'base64url').toString('utf8')); } catch { return bad; }
  if (!d || (d.k !== 'm' && d.k !== 'g') || !Number.isInteger(d.y) || !Array.isArray(d.s) || d.s.length < 2 || d.s.length > 32) return bad;
  if (!d.s.every((s) => Array.isArray(s) && s.length === 5)) return bad;
  const songs = [].concat(d.o || []);
  if (songs.some((s) => !s || (s.u !== undefined && !music.isPreview(s.u)))) return bad;
  const words = [];
  const collect = (x) => { if (typeof x === 'string') words.push(x); else if (Array.isArray(x)) x.forEach(collect); };
  for (const [, main, unit, sub] of d.s) collect([main, unit, sub]);
  collect(songs.map((s) => s.t));
  return { recap: v, words: words.join('\n') };
}

// What the composer sent: { text, attach } or { error }. `hasImage` says a picture (or a song or a recap) goes with it.
function cleanInput(body, { hasImage = false } = {}) {
  const b = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
  const text = b.text === undefined || b.text === null ? '' : cleanText(b.text, LIMITS.text);
  if (text === null) return { error: 'Bad text' };
  if (text === undefined) return { error: `A post can be at most ${LIMITS.text} characters` };
  if (!text && !hasImage) return { error: 'Write something or add a picture or a song' };
  if (allOf(TAG, text).length > LIMITS.tags) return { error: `Use at most ${LIMITS.tags} hashtags` };
  if (allOf(MENTION, text).length > LIMITS.mentions) return { error: `Tag at most ${LIMITS.mentions} people` };
  const wanted = cleanTags(b.tags);
  if (wanted.error) return { error: wanted.error };
  const a = b.attach;
  let attach = null;
  if (a !== undefined && a !== null) {
    if (typeof a !== 'object' || Array.isArray(a) || (a.kind !== 'server' && a.kind !== 'item') || typeof a.id !== 'string' || !ID.test(a.id)) return { error: 'Bad attachment' };
    attach = { kind: a.kind, id: a.id };
  }
  return { text, attach, tags: wanted.tags };
}

// May this person attach this? ctx: { server(id), isMember(server, uid), isOwner(server, uid), item(id), forSale(item) }. null when fine, else a sentence.
function attachProblem(attach, uid, ctx) {
  if (!attach) return null;
  if (attach.kind === 'server') {
    const s = ctx.server(attach.id);
    if (!s || !ctx.isMember(s, uid)) return 'You can only attach a server you are in';
    if (s.visibility === 'private') return 'Private servers cannot be attached to a post';
    if (s.listingHold) return 'That server cannot be attached right now';
    if (s.visibility !== 'public' && !ctx.isOwner(s, uid)) return 'Only the owner can attach a server that is not published';
    return null;
  }
  const it = ctx.item(attach.id);
  if (!it || !ctx.forSale(it)) return 'That item is not in the shop';
  return null;
}

// `images` is [{ id, width, height }] (at most LIMITS.images). The older single image / width / height still work and count as one picture.
// `song` is what music.lookup gave (plus start / end if a part of the preview was picked); anything that is not a usable song is dropped.
function makePost({ id, authorId, text, tags = [], image = null, width = 0, height = 0, images = null, video = null, song = null, attach = null, recap = null, now = Date.now() }) {
  const pics = (Array.isArray(images) ? images : image ? [{ id: image, width, height }] : [])
    .slice(0, LIMITS.images).map((i) => ({ id: i.id, width: i.width || 0, height: i.height || 0 }));
  const first = pics[0];
  const clip = videoOf({ video });
  let kept = null;
  if (music.trackOk({ kind: 'track', ...song })) {
    kept = { kind: 'track', tid: song.tid, title: song.title, artist: song.artist, art: music.isArt(song.art) ? song.art : '', preview: song.preview };
    if (music.isLink(song.link)) kept.link = song.link;
    if (Number.isFinite(song.start) && Number.isFinite(song.end)) { kept.start = song.start; kept.end = song.end; }
  }
  return {
    id, authorId, text, tags: Array.isArray(tags) ? tags.slice(0, LIMITS.tags) : [], images: pics, image: first ? first.id : null, width: first ? first.width : 0, height: first ? first.height : 0, song: kept,
    attach, likes: [], shares: [], comments: [], reports: [], hidden: false, createdAt: now, ...(clip && !pics.length ? { video: clip } : {}), ...(recap ? { recap } : {}),
  };
}

// Shares: a share is someone copying the post's link or sending it on. Each person counts once. true when it was newly counted.
function markShared(post, uid) {
  if (!Array.isArray(post.shares)) post.shares = []; // posts made before shares existed
  if (post.shares.includes(uid) || post.shares.length >= LIMITS.likes) return false;
  post.shares.push(uid);
  return true;
}

// Views: somebody had the post on screen. The author looking at their own post does not count. Every view adds to `views` (the route spaces repeat looks out),
// `viewers` holds each person once, and `viewDays` counts views per UTC day for the last LIMITS.viewDays days so the analytics can draw them.
// The fields are made by the first view, so posts from before views existed work unchanged. true when the view was counted.
function markViewed(post, uid, now = Date.now()) {
  if (typeof uid !== 'string' || !uid || post.authorId === uid) return false;
  if (!Array.isArray(post.viewers)) post.viewers = [];
  if (!post.viewDays || typeof post.viewDays !== 'object' || Array.isArray(post.viewDays)) post.viewDays = {};
  post.views = (Number.isInteger(post.views) && post.views > 0 ? post.views : 0) + 1;
  if (post.viewers.length < LIMITS.viewers && !post.viewers.includes(uid)) post.viewers.push(uid);
  const today = dayOf(now), oldest = dayOf(now - (LIMITS.viewDays - 1) * DAY);
  post.viewDays[today] = (post.viewDays[today] || 0) + 1;
  for (const d of Object.keys(post.viewDays)) if (d < oldest) delete post.viewDays[d];
  return true;
}

// What a profile shows: how many posts the person has that `visible` lets this viewer see, and the likes on them.
function statsOf(posts, authorId, visible = () => true) {
  let n = 0, likes = 0;
  for (const id in posts) {
    const p = posts[id];
    if (!p || p.authorId !== authorId || !visible(p)) continue;
    n++; likes += p.likes.length;
  }
  return { posts: n, likes };
}

// Likes: true when the post is liked afterwards.
function toggleLike(post, uid) {
  const i = post.likes.indexOf(uid);
  if (i >= 0) { post.likes.splice(i, 1); return false; }
  if (post.likes.length >= LIMITS.likes) return false;
  post.likes.push(uid);
  return true;
}

// { comment } or { error }. `text` is already cleaned and checked. `parent` (optional) is the id of the comment this one answers. Replies are one level
// deep: answering a reply answers the comment it hangs under, so a reply's `parent` is always a comment that has none of its own.
function addComment(post, { id, by, text, parent = null, now = Date.now() }) {
  const t = cleanText(text, LIMITS.comment);
  if (t === undefined) return { error: `A comment can be at most ${LIMITS.comment} characters` };
  if (!t) return { error: 'Write a comment' };
  let root = null;
  if (parent !== null && parent !== undefined) {
    const target = typeof parent === 'string' ? post.comments.find((c) => c.id === parent) : null;
    if (!target) return { error: 'That comment is gone', status: 404 };
    root = target.parent || target.id;
  }
  if (post.comments.length >= LIMITS.comments) return { error: 'This post has too many comments' };
  const comment = { id, by, text: t, at: now };
  if (root) comment.parent = root;
  post.comments.push(comment);
  return { comment };
}

// Only the person who wrote a comment can change it (the post author and moderators can remove it, not rewrite it). `text` is cleaned here and must still
// be checked by the caller (textProblem). The comment keeps its place and its likes and gets an `edited` time. { comment } or { error, status? }.
function editComment(post, commentId, uid, text, now = Date.now()) {
  const c = post.comments.find((x) => x.id === commentId);
  if (!c) return { error: 'Not found', status: 404 };
  if (c.by !== uid) return { error: 'You can only edit your own comments', status: 403 };
  const t = cleanText(text, LIMITS.comment);
  if (t === undefined) return { error: `A comment can be at most ${LIMITS.comment} characters` };
  if (!t) return { error: 'Write a comment' };
  if (t !== c.text) { c.text = t; c.edited = now; }
  return { comment: c };
}

// Likes on a comment (a second tap takes it back). { liked, likes } or { error, status }. The list is only made once somebody likes the comment.
function toggleCommentLike(post, commentId, uid) {
  const c = post.comments.find((x) => x.id === commentId);
  if (!c) return { error: 'Not found', status: 404 };
  if (!Array.isArray(c.likes)) c.likes = [];
  const i = c.likes.indexOf(uid);
  if (i >= 0) c.likes.splice(i, 1);
  else if (c.likes.length < LIMITS.likes) c.likes.push(uid);
  return { liked: c.likes.includes(uid), likes: c.likes.length };
}

// "Interested" (1) or "Not interested" (-1) from the "…" menu; 0 takes it back. Only "For you" reads it (feedrank.js), and only the person who
// said it is ever told. { interest } or { error }.
function setInterest(post, uid, value, now = Date.now()) {
  if (post.authorId === uid) return { error: 'That is your own post' };
  if (value !== 1 && value !== -1 && value !== 0) return { error: 'Pick interested or not interested' };
  if (!post.interest) post.interest = {};
  if (!value) delete post.interest[uid];
  else if (post.interest[uid] || Object.keys(post.interest).length < LIMITS.likes) post.interest[uid] = { v: value, at: now };
  return { interest: post.interest[uid] ? post.interest[uid].v : 0 };
}

// The author of the comment, the author of the post, or a moderator may remove it. `moderator` is a boolean. The replies under a comment go with it.
function removeComment(post, commentId, uid, moderator = false) {
  const i = post.comments.findIndex((c) => c.id === commentId);
  if (i < 0) return { error: 'Not found', status: 404 };
  const c = post.comments[i];
  if (c.by !== uid && post.authorId !== uid && !moderator) return { error: 'You cannot remove that comment', status: 403 };
  post.comments.splice(i, 1);
  for (let k = post.comments.length - 1; k >= 0; k--) if (post.comments[k].parent === c.id) post.comments.splice(k, 1);
  return { ok: true };
}

// One report per person. { ok } or { error }. Enough reports from accounts that are old enough hide the post until a moderator looks at it.
function report(post, by, reason, details, users, now = Date.now()) {
  if (post.authorId === by) return { error: 'You cannot report your own post' };
  if (!REASONS.includes(reason)) return { error: 'Pick a reason' };
  if (post.reports.some((r) => r.by === by)) return { error: 'You already reported this post' };
  if (post.reports.length >= LIMITS.maxReports) return { ok: true };
  const entry = { by, reason, at: now };
  const d = cleanText(details === undefined || details === null ? '' : details, LIMITS.details);
  if (d) entry.details = d;
  post.reports.push(entry);
  if (listing.countedReports(post.reports, users, now) >= LIMITS.reportsToHide) post.hidden = true;
  return { ok: true };
}

// Who may see the post: everybody, except that a hidden post is only for its author (and moderators), and a blocked pair sees nothing of each other.
function visibleTo(post, viewerId, { blockedEither = () => false, moderator = false } = {}) {
  if (!post) return false;
  if (post.authorId === viewerId) return true;
  if (moderator) return true;
  if (post.hidden) return false;
  return !blockedEither(post.authorId, viewerId);
}

// The pages of a feed. `posts` is db().posts. opts: { viewerId, scope: 'foryou' | 'all' | 'friends' | 'following' | 'user' | 'song', userId, songTid (the Apple track id for 'song'), friends: Set (the friends, or the people
// followed for scope 'following'), following: Set (for 'foryou'), before: cursor, limit, visible: (post) => bool, now }.
// Newest first, except scope 'foryou', which is ranked for the viewer (feedrank.js) and pages with a cursor that keeps the moment it was ranked at.
// `match` (optional) is a search: (post) => bool. Returns { posts, next: cursor | null }, plus `total` (how many posts have the song) on the first page of scope 'song'.
const cursorOf = (p) => p.createdAt + '.' + p.id;
function parseCursor(c) {
  const m = /^(\d{1,16})\.([A-Za-z0-9_-]{1,64})$/.exec(typeof c === 'string' ? c : '');
  return m ? { at: Number(m[1]), id: m[2] } : null;
}
function parseRankCursor(c) {
  const m = /^f\.(\d{1,16})\.(\d{1,4})$/.exec(typeof c === 'string' ? c : '');
  return m ? { at: Number(m[1]), offset: Number(m[2]) } : null;
}
function feed(posts, { viewerId, scope = 'all', userId = null, songTid = null, friends = new Set(), following = new Set(), before = null, limit = LIMITS.page, visible = () => true, match = null, now = Date.now() } = {}) {
  const lim = Math.max(1, Math.min(LIMITS.maxPage, Number.isInteger(limit) ? limit : LIMITS.page));
  if (scope === 'foryou') {
    const rc = parseRankCursor(before);
    const at = rc ? rc.at : now, offset = rc ? rc.offset : 0;
    const ranked = rank(posts, { viewerId, now: at, following, friends, visible, match });
    return { posts: ranked.slice(offset, offset + lim), next: offset + lim < ranked.length ? `f.${at}.${offset + lim}` : null };
  }
  const cur = parseCursor(before);
  const keep = (p) => {
    if (!p || !visible(p)) return false;
    if (match && !match(p)) return false;
    if (scope === 'friends' || scope === 'following') return p.authorId === viewerId || friends.has(p.authorId); // `friends` holds the friends, or the people followed
    if (scope === 'user') return p.authorId === userId;
    if (scope === 'song') return !!p.song && p.song.tid === songTid;
    return true;
  };
  const older = (p) => !cur || p.createdAt < cur.at || (p.createdAt === cur.at && p.id < cur.id);
  const all = [];
  for (const id in posts) { const p = posts[id]; if (keep(p) && older(p)) all.push(p); }
  all.sort((a, b) => b.createdAt - a.createdAt || (a.id < b.id ? 1 : -1));
  const page = all.slice(0, lim);
  return { posts: page, next: all.length > lim ? cursorOf(page[page.length - 1]) : null, ...(scope === 'song' && !cur ? { total: all.length } : {}) };
}

// How many posts this person made since `since` (for the daily limit).
const countSince = (posts, authorId, since) => { let n = 0; for (const id in posts) if (posts[id].authorId === authorId && posts[id].createdAt >= since) n++; return n; };

// The card of an attachment, built from what is true now. ctx: { server(id), memberCount(server), item(id), forSale(item) }.
// `unavailable` cards keep the name so the post still reads well, but offer nothing to join or buy.
function attachView(attach, ctx) {
  if (!attach) return null;
  if (attach.kind === 'server') {
    const s = ctx.server(attach.id);
    if (!s) return { kind: 'server', id: attach.id, unavailable: true };
    const open = s.visibility !== 'private' && !s.listingHold;
    return {
      kind: 'server', id: s.id, name: s.name, description: s.description || '', iconImage: s.iconImage || null, bannerImage: s.bannerImage || null,
      theme: s.theme || null, members: ctx.memberCount(s), ...(open ? { code: s.inviteCode } : { unavailable: true }),
    };
  }
  const it = ctx.item(attach.id);
  if (!it) return { kind: 'item', id: attach.id, unavailable: true };
  return {
    kind: 'item', id: it.id, itemKind: it.kind === 'frame' || it.kind === 'stickers' ? it.kind : 'badge', name: it.name, image: it.image || null,
    emoji: it.emoji || '', color: it.color || '#8c6b4f', price: it.price, ...(ctx.forSale(it) ? {} : { unavailable: true }),
  };
}

// What the app is told about a post. ctx adds: { user(id) -> public user, viewerId, attach(attach) -> card, mentions(names) -> { name: userId } (optional) }.
function view(post, ctx) {
  const named = ctx.mentions ? ctx.mentions(mentionsIn(post.text)) : {};
  return {
    id: post.id,
    author: ctx.user(post.authorId),
    text: post.text,
    tags: Array.isArray(post.tags) ? post.tags : [],
    ...(Object.keys(named).length ? { mentions: named } : {}),
    image: post.image || null, // the first picture again, for apps that only know one
    width: post.width || 0,
    height: post.height || 0,
    images: picturesOf(post),
    ...(videoOf(post) ? { video: videoOf(post) } : {}),
    song: music.trackView(post.song), // checked again on the way out, as for a profile song: { kind, tid, title, artist, art, url, link, start?, end? } or null
    attach: ctx.attach(post.attach),
    ...(post.recap ? { recap: post.recap } : {}),
    likes: post.likes.length,
    liked: post.likes.includes(ctx.viewerId),
    interest: post.interest?.[ctx.viewerId]?.v || 0,
    comments: post.comments.length,
    shares: Array.isArray(post.shares) ? post.shares.length : 0,
    following: ctx.following ? ctx.following(post.authorId) : false,
    mine: post.authorId === ctx.viewerId,
    hidden: post.hidden === true,
    createdAt: post.createdAt,
  };
}

// What the app is told about a comment. `parent` is only there for a reply, `edited` only once the writer changed the text.
function commentView(c, ctx) {
  const likes = Array.isArray(c.likes) ? c.likes : [];
  return {
    id: c.id, user: ctx.user(c.by), text: c.text, at: c.at, mine: c.by === ctx.viewerId,
    likes: likes.length, liked: likes.includes(ctx.viewerId),
    ...(c.parent ? { parent: c.parent } : {}),
    ...(c.edited ? { edited: c.edited } : {}),
  };
}

// Takes a person out of every post: their posts go, and their likes and comments on other posts (with the replies under those comments, and their
// likes on other comments). Returns the image ids of the posts that went, so the caller can delete the pictures.
function removeUser(posts, uid) {
  const images = [];
  for (const id of Object.keys(posts)) {
    const p = posts[id];
    if (p.authorId === uid) { images.push(...mediaIdsOf(p)); delete posts[id]; continue; }
    p.likes = p.likes.filter((x) => x !== uid);
    if (p.interest) delete p.interest[uid];
    if (Array.isArray(p.shares)) p.shares = p.shares.filter((x) => x !== uid);
    if (Array.isArray(p.viewers)) p.viewers = p.viewers.filter((x) => x !== uid);
    const gone = new Set(p.comments.filter((c) => c.by === uid).map((c) => c.id));
    p.comments = p.comments.filter((c) => c.by !== uid && !gone.has(c.parent));
    for (const c of p.comments) if (Array.isArray(c.likes)) c.likes = c.likes.filter((x) => x !== uid);
    p.reports = p.reports.filter((r) => r.by !== uid);
  }
  return images;
}

// Every stored file id the posts point at (so the startup cleanup keeps them): pictures and videos.
const imageIds = (posts) => Object.values(posts || {}).flatMap((p) => mediaIdsOf(p));

// The numbers for the analytics page. Likes and shares carry no time, so only posts, comments and views are counted per day (UTC, last `days` days).
// With `authorId` only that person's posts count, and `follows` is how many people follow them (otherwise: every follow on the site).
// `views` is every view; `viewers` is how many different people viewed at least one of the posts.
function overview(posts, follows, { now = Date.now(), days = 30, top = 10, authorId = null } = {}) {
  const daily = [], slot = {};
  for (let i = days - 1; i >= 0; i--) { const d = dayOf(now - i * DAY); slot[d] = { day: d, posts: 0, comments: 0, views: 0 }; daily.push(slot[d]); }
  const totals = { posts: 0, authors: 0, likes: 0, comments: 0, shares: 0, views: 0, viewers: 0, pictures: 0, attached: 0, hidden: 0, reports: 0, follows: 0 };
  const byAuthor = {}, list = [], people = new Set();
  for (const id in posts) {
    const p = posts[id];
    if (!p || (authorId && p.authorId !== authorId)) continue;
    const likes = p.likes.length, comments = p.comments.length, shares = Array.isArray(p.shares) ? p.shares.length : 0, views = Number.isInteger(p.views) ? p.views : 0;
    totals.posts++; totals.likes += likes; totals.comments += comments; totals.shares += shares; totals.views += views; totals.reports += p.reports.length;
    if (Array.isArray(p.viewers)) for (const v of p.viewers) people.add(v);
    if (picturesOf(p).length) totals.pictures++; // posts with a picture, however many
    if (p.attach) totals.attached++;
    if (p.hidden) totals.hidden++;
    const a = byAuthor[p.authorId] || (byAuthor[p.authorId] = { authorId: p.authorId, posts: 0, likes: 0, comments: 0, shares: 0, views: 0 });
    a.posts++; a.likes += likes; a.comments += comments; a.shares += shares; a.views += views;
    if (slot[dayOf(p.createdAt)]) slot[dayOf(p.createdAt)].posts++;
    for (const c of p.comments) if (slot[dayOf(c.at)]) slot[dayOf(c.at)].comments++;
    if (p.viewDays && typeof p.viewDays === 'object') for (const d in p.viewDays) if (slot[d] && Number.isInteger(p.viewDays[d])) slot[d].views += p.viewDays[d];
    list.push({ id: p.id, authorId: p.authorId, text: Array.from(p.text || '').slice(0, 80).join(''), likes, comments, shares, views, hidden: p.hidden === true, createdAt: p.createdAt });
  }
  totals.authors = Object.keys(byAuthor).length;
  totals.viewers = people.size;
  for (const id in follows) {
    const to = follows[id] && Array.isArray(follows[id].to) ? follows[id].to : [];
    totals.follows += authorId ? (to.includes(authorId) ? 1 : 0) : to.length;
  }
  const score = (x) => x.likes + x.comments + x.shares; // views break a tie: they say who is looked at, not who people reacted to
  const topPosts = list.sort((x, y) => score(y) - score(x) || y.views - x.views || y.createdAt - x.createdAt).slice(0, top);
  const topAuthors = Object.values(byAuthor).sort((x, y) => score(y) - score(x) || y.views - x.views || y.posts - x.posts).slice(0, top);
  return { totals, daily, topPosts, topAuthors };
}

module.exports = {
  LIMITS, REASONS, cleanText, urlsIn, hashtagsIn, mentionsIn, cleanTags, tagsOf, textProblem, cleanInput, cleanRecap, picturesOf, videoOf, mediaIdsOf, cleanImageIds, cleanVideoId, cleanSongPick, attachProblem, makePost, toggleLike, setInterest, markShared, markViewed, statsOf, addComment, editComment, toggleCommentLike, removeComment, report, visibleTo,
  feed, countSince, attachView, view, commentView, removeUser, imageIds, parseCursor, overview,
};
