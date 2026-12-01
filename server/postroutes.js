'use strict';
// The routes for posts (rules are in posts.js). index.js creates this with what it already has and calls register(app) before the /api 404 handler.
//
// A post with a picture takes two steps, because the picture is big and the text is not:
//   1. PUT /api/posts/image   the raw PNG, JPEG or WebP. It is checked (nudity check, the same one every public picture goes through), converted to AVIF and
//                             stored. The answer is its id; it waits (up to an hour, 5 per person) for step 2.
//   2. POST /api/posts        { text, image: <that id>, attach }. The picture must be one this person uploaded and has not used.
// Every route is behind the 'social-posts' feature release.

const express = require('express');
const security = require('./security');
const posts = require('./posts');
const follows = require('./follows');
const avif = require('./avif');
const { sniffImage, trimImage } = require('./images');

const PENDING_MS = 3600_000;
const MAX_PENDING = 5;
const MAX_SIDE_IN = 16000; // the longest side of a picture we will even try to decode

function create(deps) {
  const { store, db, now, ah, auth, needFeature, publicUser, blockedEither, isAdmin, isCreator, isOwner, shop, appropriate, linkDomains, safetyHeader } = deps;
  const mediacheck = deps.mediacheck || require('./mediacheck');
  const gate = [auth, needFeature('social-posts')];

  const postHits = new security.RateWindow(10, 3600_000);
  const commentHits = new security.RateWindow(20, 60_000);
  const likeHits = new security.RateWindow(120, 60_000);
  const shareHits = new security.RateWindow(60, 60_000);
  const followHits = new security.RateWindow(60, 3600_000);
  const reportHits = new security.RateWindow(20, 3600_000);
  const uploadHits = new security.RateWindow(10, 60_000);

  const pending = new Map(); // image id -> { uid, at, width, height }
  async function sweepPending() {
    const old = [...pending].filter(([, p]) => now() - p.at > PENDING_MS).map(([id]) => id);
    for (const id of old) { pending.delete(id); await store.deleteImage(id).catch(() => {}); }
  }
  const timer = setInterval(() => { sweepPending().catch(() => {}); }, 600_000);
  timer.unref();

  const muted = (u) => !!u.mute && u.mute.until > now();
  const user = (id) => { const u = db().users[id]; return u ? publicUser(u) : null; };
  const attachCtx = {
    server: (id) => db().servers[id],
    isMember: (s, uid) => s.members.includes(uid),
    isOwner: (s, uid) => isOwner(s, uid),
    item: (id) => db().badges[id],
    forSale: (b) => shop.forSale(b, now()),
    memberCount: (s) => s.members.length,
  };
  const viewCtx = (uid) => {
    let byName = null; // built the first time a post names somebody
    const mentions = (names) => {
      const out = {};
      if (!names.length) return out;
      if (!byName) { byName = new Map(); for (const u of Object.values(db().users)) if (u && typeof u.username === 'string') byName.set(u.username.toLowerCase(), u.id); }
      for (const n of names) if (byName.has(n)) out[n] = byName.get(n);
      return out;
    };
    return { user, viewerId: uid, attach: (a) => posts.attachView(a, attachCtx), following: (id) => follows.isFollowing(db().follows, uid, id), mentions };
  };
  const visibleFor = (req) => (p) => posts.visibleTo(p, req.user.id, { blockedEither, moderator: isAdmin(req.user) });
  const checks = () => ({ flagged: (t) => appropriate.flagged(t, 'text'), domains: linkDomains() });
  const friendIds = (uid) => {
    const out = new Set();
    for (const f of Object.values(db().friendships)) if (f.status === 'friends') { if (f.from === uid) out.add(f.to); else if (f.to === uid) out.add(f.from); }
    return out;
  };
  const find = (req, res) => {
    const p = typeof req.params.id === 'string' ? db().posts[req.params.id] : null;
    if (!p || !visibleFor(req)(p)) { res.status(404).json({ error: 'That post is gone' }); return null; }
    return p;
  };
  const rawPicture = express.raw({ type: ['image/png', 'image/jpeg', 'image/webp'], limit: posts.LIMITS.imageBytes });

  async function dropPost(p) {
    delete db().posts[p.id];
    store.save();
    await store.flush(); // nothing points at the picture before it goes
    if (p.image) await store.deleteImage(p.image);
  }

  function register(app) {
    app.put('/api/posts/image', ...gate, safetyHeader, rawPicture, ah(async (req, res) => {
      const me = req.user;
      if (muted(me)) return res.status(403).json({ error: 'You are muted right now' });
      if (!uploadHits.allow(me.id)) return res.status(429).json({ error: 'Too many uploads, try again in a minute' });
      const mine = [...pending].filter(([, p]) => p.uid === me.id).length;
      if (mine >= MAX_PENDING) return res.status(429).json({ error: 'Post or discard the pictures you already added first' });
      const buf = req.body;
      if (!Buffer.isBuffer(buf) || !buf.length) return res.status(400).json({ error: 'Choose a PNG, JPEG or WebP picture' });
      const info = sniffImage(buf);
      if (!info) return res.status(400).json({ error: 'That file is not a valid PNG, JPEG or WebP picture' });
      if (info.width > MAX_SIDE_IN || info.height > MAX_SIDE_IN) return res.status(400).json({ error: 'That picture is too large' });
      const original = trimImage(buf);
      await mediacheck.guardPublic(original); // refuses nudity and suggestive pictures (MEDIA_REFUSED, a 422)
      let out;
      try { out = await avif.convert(original); }
      catch (e) { return res.status(e.status || 500).json({ error: e.message }); }
      const id = await store.putImage(out.buf, { checked: true });
      pending.set(id, { uid: me.id, at: now(), width: out.width, height: out.height });
      res.json({ image: { id, width: out.width, height: out.height } });
    }));

    app.delete('/api/posts/image/:id', ...gate, ah(async (req, res) => {
      const p = pending.get(req.params.id);
      if (!p || p.uid !== req.user.id) return res.status(404).json({ error: 'Not found' });
      pending.delete(req.params.id);
      await store.deleteImage(req.params.id);
      res.json({ ok: true });
    }));

    // ?q= searches the text of the posts and the name of whoever wrote them. "#tag" finds that hashtag exactly, "@name" the posts that tag or are by that person.
    const searchOf = (q) => {
      const s = typeof q === 'string' ? q.trim().toLowerCase().slice(0, 60) : '';
      if (!s) return null;
      if (/^#[^\s#]+$/u.test(s)) return (p) => posts.hashtagsIn(p.text).includes(s.slice(1));
      if (/^@[^\s@]+$/u.test(s)) {
        const name = s.slice(1);
        return (p) => posts.mentionsIn(p.text).includes(name) || String(db().users[p.authorId]?.username || '').toLowerCase() === name;
      }
      return (p) => {
        if (String(p.text || '').toLowerCase().includes(s)) return true;
        const a = db().users[p.authorId];
        return !!a && [a.username, a.displayName].some((n) => typeof n === 'string' && n.toLowerCase().includes(s));
      };
    };

    app.get('/api/posts', ...gate, (req, res) => {
      const scope = ['all', 'friends', 'following', 'user'].includes(req.query.scope) ? req.query.scope : 'all';
      const userId = typeof req.query.user === 'string' ? req.query.user : null;
      if (scope === 'user' && !(userId && db().users[userId])) return res.status(404).json({ error: 'Not found' });
      const page = posts.feed(db().posts, {
        viewerId: req.user.id, scope, userId, before: req.query.before, limit: Number(req.query.limit) || posts.LIMITS.page, match: searchOf(req.query.q),
        friends: scope === 'friends' ? friendIds(req.user.id) : scope === 'following' ? new Set(follows.followingOf(db().follows, req.user.id)) : undefined, visible: visibleFor(req),
      });
      const ctx = viewCtx(req.user.id);
      res.json({ posts: page.posts.map((p) => posts.view(p, ctx)), next: page.next });
    });

    // Everyone gets the numbers for their own posts (scope=mine). Creators also get the whole site, which is what they see unless they ask for scope=mine.
    // Registered before /api/posts/:id so "analytics" is not read as a post id.
    app.get('/api/posts/analytics', ...gate, (req, res) => {
      const canSeeAll = isCreator(req.user);
      const mine = !canSeeAll || req.query.scope === 'mine';
      const o = posts.overview(db().posts, db().follows, { now: now(), authorId: mine ? req.user.id : null });
      const name = (id) => { const u = user(id); return u ? { id: u.id, username: u.username, displayName: u.displayName || null } : null; };
      res.json({
        scope: mine ? 'mine' : 'all',
        canSeeAll,
        totals: o.totals,
        daily: o.daily,
        topPosts: o.topPosts.map((p) => ({ ...p, author: name(p.authorId) })),
        topAuthors: mine ? [] : o.topAuthors.map((a) => ({ ...a, user: name(a.authorId) })),
      });
    });

    app.get('/api/posts/:id', ...gate, (req, res) => {
      const p = find(req, res);
      if (p) res.json({ post: posts.view(p, viewCtx(req.user.id)) });
    });

    app.post('/api/posts', ...gate, ah(async (req, res) => {
      const me = req.user;
      if (muted(me)) return res.status(403).json({ error: 'You are muted right now' });
      const imageId = req.body && req.body.image !== undefined && req.body.image !== null ? req.body.image : null;
      let pic = null;
      if (imageId !== null) {
        pic = typeof imageId === 'string' ? pending.get(imageId) : null;
        if (!pic || pic.uid !== me.id) return res.status(400).json({ error: 'That picture is not ready. Add it again' });
      }
      const input = posts.cleanInput(req.body, { hasImage: !!pic });
      if (input.error) return res.status(400).json({ error: input.error });
      const bad = posts.textProblem(input.text, checks()) || posts.attachProblem(input.attach, me.id, attachCtx);
      if (bad) return res.status(400).json({ error: bad });
      if (!postHits.allow(me.id) || posts.countSince(db().posts, me.id, now() - 86400_000) >= posts.LIMITS.perAuthorPerDay) return res.status(429).json({ error: 'You are posting too fast. Try again later' });
      const post = posts.makePost({ id: store.id(), authorId: me.id, text: input.text, image: pic ? imageId : null, width: pic ? pic.width : 0, height: pic ? pic.height : 0, attach: input.attach, now: now() });
      if (pic) pending.delete(imageId);
      db().posts[post.id] = post;
      store.save();
      res.json({ post: posts.view(post, viewCtx(me.id)) });
    }));

    app.delete('/api/posts/:id', ...gate, ah(async (req, res) => {
      const p = find(req, res);
      if (!p) return;
      if (p.authorId !== req.user.id && !isAdmin(req.user)) return res.status(403).json({ error: 'That is not your post' });
      await dropPost(p);
      res.json({ ok: true });
    }));

    app.post('/api/posts/:id/like', ...gate, (req, res) => {
      if (!likeHits.allow(req.user.id)) return res.status(429).json({ error: 'Slow down' });
      const p = find(req, res);
      if (!p) return;
      const liked = posts.toggleLike(p, req.user.id);
      store.save();
      res.json({ liked, likes: p.likes.length });
    });

    // Sharing is copying the link (or sending it on): the app does that itself, and this only counts it, once per person.
    app.post('/api/posts/:id/share', ...gate, (req, res) => {
      if (!shareHits.allow(req.user.id)) return res.status(429).json({ error: 'Slow down' });
      const p = find(req, res);
      if (!p) return;
      if (posts.markShared(p, req.user.id)) store.save();
      res.json({ shares: Array.isArray(p.shares) ? p.shares.length : 0 });
    });

    // ----- follows and profiles -----
    // PUT /api/follow/:id and DELETE /api/follow/:id   follow / unfollow (the answer: { following, followers })
    // GET /api/profiles/:id                              { user, stats: { posts, likes, followers, following }, followedByMe, followsMe }
    // GET /api/profiles/:id/followers | /following       up to 200 people, each with `following` (do I follow them)
    const canFollowFor = (me) => (id) => {
      const u = db().users[id];
      return !!u && !u.bot && !u.deleted && !blockedEither(me, id);
    };
    const profileTarget = (req, res) => {
      const id = typeof req.params.id === 'string' ? req.params.id : '';
      const u = db().users[id];
      if (!u || u.deleted || (id !== req.user.id && blockedEither(id, req.user.id))) { res.status(404).json({ error: 'Not found' }); return null; }
      return u;
    };

    app.put('/api/follow/:id', ...gate, (req, res) => {
      if (!followHits.allow(req.user.id)) return res.status(429).json({ error: 'You are following people too fast. Try again later' });
      const r = follows.follow(db().follows, req.user.id, req.params.id, { canFollow: canFollowFor(req.user.id) });
      if (r.error) return res.status(r.status || 400).json({ error: r.error });
      store.save();
      res.json({ following: true, followers: follows.followerCount(db().follows, req.params.id) });
    });

    app.delete('/api/follow/:id', ...gate, (req, res) => {
      if (!followHits.allow(req.user.id)) return res.status(429).json({ error: 'You are following people too fast. Try again later' });
      follows.unfollow(db().follows, req.user.id, req.params.id);
      store.save();
      res.json({ following: false, followers: follows.followerCount(db().follows, req.params.id) });
    });

    app.get('/api/profiles/:id', ...gate, (req, res) => {
      const u = profileTarget(req, res);
      if (!u) return;
      const f = db().follows;
      const s = posts.statsOf(db().posts, u.id, visibleFor(req));
      res.json({
        user: publicUser(u),
        stats: { posts: s.posts, likes: s.likes, followers: follows.followerCount(f, u.id), following: follows.followingCount(f, u.id) },
        followedByMe: follows.isFollowing(f, req.user.id, u.id),
        followsMe: follows.isFollowing(f, u.id, req.user.id),
      });
    });

    const peopleList = (kind) => (req, res) => {
      const u = profileTarget(req, res);
      if (!u) return;
      const f = db().follows;
      const ids = kind === 'followers' ? follows.followersOf(f, u.id) : follows.followingOf(f, u.id);
      const people = [];
      for (const id of ids) {
        const x = db().users[id];
        if (!x || x.deleted || x.bot || (id !== req.user.id && blockedEither(id, req.user.id))) continue;
        people.push({ ...publicUser(x), following: follows.isFollowing(f, req.user.id, id) });
        if (people.length >= follows.LIMITS.list) break;
      }
      res.json({ people });
    };
    app.get('/api/profiles/:id/followers', ...gate, peopleList('followers'));
    app.get('/api/profiles/:id/following', ...gate, peopleList('following'));

    app.get('/api/posts/:id/comments', ...gate, (req, res) => {
      const p = find(req, res);
      if (!p) return;
      const ctx = viewCtx(req.user.id);
      const seen = p.comments.filter((c) => !blockedEither(c.by, req.user.id));
      const shown = new Set(seen.map((c) => c.id));
      // a reply under a comment this person cannot see is not shown either
      res.json({ comments: seen.filter((c) => !c.parent || shown.has(c.parent)).map((c) => posts.commentView(c, ctx)) });
    });

    app.post('/api/posts/:id/comments', ...gate, (req, res) => {
      const me = req.user;
      if (muted(me)) return res.status(403).json({ error: 'You are muted right now' });
      if (!commentHits.allow(me.id)) return res.status(429).json({ error: 'You are commenting too fast' });
      const p = find(req, res);
      if (!p) return;
      const text = posts.cleanText(req.body && req.body.text, posts.LIMITS.comment);
      const bad = typeof text === 'string' && posts.textProblem(text, checks());
      if (bad) return res.status(400).json({ error: bad });
      const parent = req.body && req.body.parent !== undefined ? req.body.parent : null;
      const target = typeof parent === 'string' ? p.comments.find((c) => c.id === parent) : null;
      if (target && blockedEither(target.by, me.id)) return res.status(404).json({ error: 'That comment is gone' });
      const r = posts.addComment(p, { id: store.id(), by: me.id, text: req.body && req.body.text, parent, now: now() });
      if (r.error) return res.status(r.status || 400).json({ error: r.error });
      store.save();
      res.json({ comment: posts.commentView(r.comment, viewCtx(me.id)), comments: p.comments.length });
    });

    // Only the writer edits a comment (the post author and moderators can remove one, not rewrite it).
    app.patch('/api/posts/:id/comments/:cid', ...gate, (req, res) => {
      const me = req.user;
      if (muted(me)) return res.status(403).json({ error: 'You are muted right now' });
      if (!commentHits.allow(me.id)) return res.status(429).json({ error: 'You are commenting too fast' });
      const p = find(req, res);
      if (!p) return;
      const text = posts.cleanText(req.body && req.body.text, posts.LIMITS.comment);
      const bad = typeof text === 'string' && posts.textProblem(text, checks());
      if (bad) return res.status(400).json({ error: bad });
      const r = posts.editComment(p, req.params.cid, me.id, req.body && req.body.text, now());
      if (r.error) return res.status(r.status || 400).json({ error: r.error });
      store.save();
      res.json({ comment: posts.commentView(r.comment, viewCtx(me.id)) });
    });

    app.post('/api/posts/:id/comments/:cid/like', ...gate, (req, res) => {
      if (!likeHits.allow(req.user.id)) return res.status(429).json({ error: 'Slow down' });
      const p = find(req, res);
      if (!p) return;
      const c = p.comments.find((x) => x.id === req.params.cid);
      if (c && blockedEither(c.by, req.user.id)) return res.status(404).json({ error: 'Not found' });
      const r = posts.toggleCommentLike(p, req.params.cid, req.user.id);
      if (r.error) return res.status(r.status).json({ error: r.error });
      store.save();
      res.json({ liked: r.liked, likes: r.likes });
    });

    app.delete('/api/posts/:id/comments/:cid', ...gate, (req, res) => {
      const p = find(req, res);
      if (!p) return;
      const r = posts.removeComment(p, req.params.cid, req.user.id, isAdmin(req.user));
      if (r.error) return res.status(r.status).json({ error: r.error });
      store.save();
      res.json({ ok: true, comments: p.comments.length });
    });

    app.post('/api/posts/:id/report', ...gate, (req, res) => {
      if (!reportHits.allow(req.user.id)) return res.status(429).json({ error: 'Too many reports. Try again later' });
      const p = find(req, res);
      if (!p) return;
      const r = posts.report(p, req.user.id, req.body && req.body.reason, req.body && req.body.details, db().users, now());
      if (r.error) return res.status(400).json({ error: r.error });
      store.save();
      res.json({ ok: true });
    });
  }

  return { register, sweepPending, pendingCount: () => pending.size };
}

module.exports = { create };
