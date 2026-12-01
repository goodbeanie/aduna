'use strict';
// Posts: a picture and/or some text, with likes and comments, and optionally a server or a shop item attached. Pure: no Express, no database,
// no sharp (tested by posts-test.js; the routes are in postroutes.js).
//
// db().posts[id] = {
//   id, authorId, text, images: [{ id (an image id, AVIF), width, height }] (up to LIMITS.images, in the order shown; posts made when a post had one picture
//   have image / width / height instead, which imagesOf() reads the same way),
//   attach: { kind: 'server' | 'item', id } or null,
//   likes: [userId], shares: [userId] (each person counted once), reports: [{ by, reason, at }],
//   comments: [{ id, by, text, at, parent?, likes?, edited? }]  (parent: the id of the comment a reply hangs under, one level only; likes: [userId] once someone
//   likes it; edited: when the writer last changed the text),
//   hidden: bool (enough reports from established accounts: only the author sees it until a moderator looks), createdAt
// }
// Nothing here trusts the request: every function builds a clean value from what it is given.

const listing = require('./listing');
const linksafe = require('./linksafe');

const LIMITS = {
  text: 2000, comment: 500, comments: 300, likes: 20000,
  images: 10, // pictures in one post
  imageBytes: 8 * 1024 * 1024,
  page: 20, maxPage: 40,
  reportsToHide: 3, maxReports: 100, details: 300,
  perAuthorPerDay: 30,
  tags: 10, mentions: 10,
};
const REASONS = listing.REASONS;
const ID = /^[A-Za-z0-9_-]{1,64}$/;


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

// null when fine, else a sentence for the person. `checks.flagged(text)` is the word checker (appropriate.flagged), `checks.domains` the set of blocked domains.
function textProblem(text, checks = {}) {
  if (!text) return null;
  if (checks.flagged && checks.flagged(text)) return 'That text is not allowed on Aduna. Please change it.';
  if (checks.domains) for (const u of urlsIn(text)) if (linksafe.blockedBy(linksafe.hostOf(u), checks.domains)) return 'That text has a link to a site that is blocked on Aduna.';
  return null;
}

// What the composer sent: { text, attach } or { error }. `hasImage` says a picture goes with it.
function cleanInput(body, { hasImage = false } = {}) {
  const b = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
  const text = b.text === undefined || b.text === null ? '' : cleanText(b.text, LIMITS.text);
  if (text === null) return { error: 'Bad text' };
  if (text === undefined) return { error: `A post can be at most ${LIMITS.text} characters` };
  if (!text && !hasImage) return { error: 'Write something or add a picture' };
  if (allOf(TAG, text).length > LIMITS.tags) return { error: `Use at most ${LIMITS.tags} hashtags` };
  if (allOf(MENTION, text).length > LIMITS.mentions) return { error: `Tag at most ${LIMITS.mentions} people` };
  const a = b.attach;
  let attach = null;
  if (a !== undefined && a !== null) {
    if (typeof a !== 'object' || Array.isArray(a) || (a.kind !== 'server' && a.kind !== 'item') || typeof a.id !== 'string' || !ID.test(a.id)) return { error: 'Bad attachment' };
    attach = { kind: a.kind, id: a.id };
  }
  return { text, attach };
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

function makePost({ id, authorId, text, images = [], attach = null, now = Date.now() }) {
  const pics = images.map((i) => ({ id: i.id, width: i.width || 0, height: i.height || 0 }));
  return { id, authorId, text, images: pics, attach, likes: [], shares: [], comments: [], reports: [], hidden: false, createdAt: now };
}

// The pictures of a post, in order: [{ id, width, height }]. Posts made before a post could have several carry one `image` with `width` and `height`.
function imagesOf(post) {
  if (Array.isArray(post.images)) return post.images;
  return post.image ? [{ id: post.image, width: post.width || 0, height: post.height || 0 }] : [];
}

// The picture ids a request names: `images` (a list of at most LIMITS.images, each once) or, from before there could be several, a single `image`.
// { ids } or { error }. Whether the pictures were really uploaded by this person is for the caller to check.
function imageIdsIn(body) {
  const b = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
  let list = [];
  if (b.images !== undefined && b.images !== null) {
    if (!Array.isArray(b.images)) return { error: 'Bad pictures' };
    list = b.images;
  } else if (b.image !== undefined && b.image !== null) list = [b.image];
  if (list.length > LIMITS.images) return { error: `A post can have at most ${LIMITS.images} pictures` };
  const ids = [];
  for (const x of list) {
    if (typeof x !== 'string' || !ID.test(x)) return { error: 'That picture is not ready. Add it again' };
    if (ids.includes(x)) return { error: 'The same picture is in the post twice' };
    ids.push(x);
  }
  return { ids };
}

// Shares: a share is someone copying the post's link or sending it on. Each person counts once. true when it was newly counted.
function markShared(post, uid) {
  if (!Array.isArray(post.shares)) post.shares = []; // posts made before shares existed
  if (post.shares.includes(uid) || post.shares.length >= LIMITS.likes) return false;
  post.shares.push(uid);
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

// The pages of a feed. `posts` is db().posts. opts: { viewerId, scope: 'all' | 'friends' | 'user', userId, friends: Set, before: cursor, limit, visible: (post) => bool }.
// Newest first. `match` (optional) is a search: (post) => bool. Returns { posts, next: cursor | null }.
const cursorOf = (p) => p.createdAt + '.' + p.id;
function parseCursor(c) {
  const m = /^(\d{1,16})\.([A-Za-z0-9_-]{1,64})$/.exec(typeof c === 'string' ? c : '');
  return m ? { at: Number(m[1]), id: m[2] } : null;
}
function feed(posts, { viewerId, scope = 'all', userId = null, friends = new Set(), before = null, limit = LIMITS.page, visible = () => true, match = null } = {}) {
  const lim = Math.max(1, Math.min(LIMITS.maxPage, Number.isInteger(limit) ? limit : LIMITS.page));
  const cur = parseCursor(before);
  const keep = (p) => {
    if (!p || !visible(p)) return false;
    if (match && !match(p)) return false;
    if (scope === 'friends' || scope === 'following') return p.authorId === viewerId || friends.has(p.authorId); // `friends` holds the friends, or the people followed
    if (scope === 'user') return p.authorId === userId;
    return true;
  };
  const older = (p) => !cur || p.createdAt < cur.at || (p.createdAt === cur.at && p.id < cur.id);
  const all = [];
  for (const id in posts) { const p = posts[id]; if (keep(p) && older(p)) all.push(p); }
  all.sort((a, b) => b.createdAt - a.createdAt || (a.id < b.id ? 1 : -1));
  const page = all.slice(0, lim);
  return { posts: page, next: all.length > lim ? cursorOf(page[page.length - 1]) : null };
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
    ...(Object.keys(named).length ? { mentions: named } : {}),
    image: post.image || null,
    width: post.width || 0,
    height: post.height || 0,
    attach: ctx.attach(post.attach),
    likes: post.likes.length,
    liked: post.likes.includes(ctx.viewerId),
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
    if (p.authorId === uid) { if (p.image) images.push(p.image); delete posts[id]; continue; }
    p.likes = p.likes.filter((x) => x !== uid);
    if (Array.isArray(p.shares)) p.shares = p.shares.filter((x) => x !== uid);
    const gone = new Set(p.comments.filter((c) => c.by === uid).map((c) => c.id));
    p.comments = p.comments.filter((c) => c.by !== uid && !gone.has(c.parent));
    for (const c of p.comments) if (Array.isArray(c.likes)) c.likes = c.likes.filter((x) => x !== uid);
    p.reports = p.reports.filter((r) => r.by !== uid);
  }
  return images;
}

// Every image id the posts point at (so the startup cleanup keeps them).
const imageIds = (posts) => Object.values(posts || {}).map((p) => p.image).filter(Boolean);

// The numbers for the analytics page. Likes and shares carry no time, so only posts and comments are counted per day (UTC, last `days` days).
// With `authorId` only that person's posts count, and `follows` is how many people follow them (otherwise: every follow on the site).
function overview(posts, follows, { now = Date.now(), days = 30, top = 10, authorId = null } = {}) {
  const DAY = 86_400_000;
  const dayOf = (t) => new Date(t).toISOString().slice(0, 10);
  const daily = [], slot = {};
  for (let i = days - 1; i >= 0; i--) { const d = dayOf(now - i * DAY); slot[d] = { day: d, posts: 0, comments: 0 }; daily.push(slot[d]); }
  const totals = { posts: 0, authors: 0, likes: 0, comments: 0, shares: 0, pictures: 0, attached: 0, hidden: 0, reports: 0, follows: 0 };
  const byAuthor = {}, list = [];
  for (const id in posts) {
    const p = posts[id];
    if (!p || (authorId && p.authorId !== authorId)) continue;
    const likes = p.likes.length, comments = p.comments.length, shares = Array.isArray(p.shares) ? p.shares.length : 0;
    totals.posts++; totals.likes += likes; totals.comments += comments; totals.shares += shares; totals.reports += p.reports.length;
    if (p.image) totals.pictures++;
    if (p.attach) totals.attached++;
    if (p.hidden) totals.hidden++;
    const a = byAuthor[p.authorId] || (byAuthor[p.authorId] = { authorId: p.authorId, posts: 0, likes: 0, comments: 0, shares: 0 });
    a.posts++; a.likes += likes; a.comments += comments; a.shares += shares;
    if (slot[dayOf(p.createdAt)]) slot[dayOf(p.createdAt)].posts++;
    for (const c of p.comments) if (slot[dayOf(c.at)]) slot[dayOf(c.at)].comments++;
    list.push({ id: p.id, authorId: p.authorId, text: Array.from(p.text || '').slice(0, 80).join(''), likes, comments, shares, hidden: p.hidden === true, createdAt: p.createdAt });
  }
  totals.authors = Object.keys(byAuthor).length;
  for (const id in follows) {
    const to = follows[id] && Array.isArray(follows[id].to) ? follows[id].to : [];
    totals.follows += authorId ? (to.includes(authorId) ? 1 : 0) : to.length;
  }
  const score = (x) => x.likes + x.comments + x.shares;
  const topPosts = list.sort((x, y) => score(y) - score(x) || y.createdAt - x.createdAt).slice(0, top);
  const topAuthors = Object.values(byAuthor).sort((x, y) => score(y) - score(x) || y.posts - x.posts).slice(0, top);
  return { totals, daily, topPosts, topAuthors };
}

module.exports = {
  LIMITS, REASONS, cleanText, urlsIn, hashtagsIn, mentionsIn, textProblem, cleanInput, attachProblem, makePost, toggleLike, markShared, statsOf, addComment, editComment, toggleCommentLike, removeComment, report, visibleTo,
  feed, countSince, attachView, view, commentView, removeUser, imageIds, parseCursor, overview,
};
