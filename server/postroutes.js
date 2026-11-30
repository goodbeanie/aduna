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
const avif = require('./avif');
const { sniffImage, trimImage } = require('./images');

const PENDING_MS = 3600_000;
const MAX_PENDING = 5;
const MAX_SIDE_IN = 16000; // the longest side of a picture we will even try to decode

function create(deps) {
  const { store, db, now, ah, auth, needFeature, publicUser, blockedEither, isAdmin, isOwner, shop, appropriate, linkDomains, safetyHeader } = deps;
  const mediacheck = deps.mediacheck || require('./mediacheck');
  const gate = [auth, needFeature('social-posts')];

  const postHits = new security.RateWindow(10, 3600_000);
  const commentHits = new security.RateWindow(20, 60_000);
  const likeHits = new security.RateWindow(120, 60_000);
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
  const viewCtx = (uid) => ({ user, viewerId: uid, attach: (a) => posts.attachView(a, attachCtx) });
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

    app.get('/api/posts', ...gate, (req, res) => {
      const scope = ['all', 'friends', 'user'].includes(req.query.scope) ? req.query.scope : 'all';
      const userId = typeof req.query.user === 'string' ? req.query.user : null;
      if (scope === 'user' && !(userId && db().users[userId])) return res.status(404).json({ error: 'Not found' });
      const page = posts.feed(db().posts, {
        viewerId: req.user.id, scope, userId, before: req.query.before, limit: Number(req.query.limit) || posts.LIMITS.page,
        friends: scope === 'friends' ? friendIds(req.user.id) : undefined, visible: visibleFor(req),
      });
      const ctx = viewCtx(req.user.id);
      res.json({ posts: page.posts.map((p) => posts.view(p, ctx)), next: page.next });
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

    app.get('/api/posts/:id/comments', ...gate, (req, res) => {
      const p = find(req, res);
      if (!p) return;
      const ctx = viewCtx(req.user.id);
      res.json({ comments: p.comments.filter((c) => !blockedEither(c.by, req.user.id)).map((c) => posts.commentView(c, ctx)) });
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
      const r = posts.addComment(p, { id: store.id(), by: me.id, text: req.body && req.body.text, now: now() });
      if (r.error) return res.status(400).json({ error: r.error });
      store.save();
      res.json({ comment: posts.commentView(r.comment, viewCtx(me.id)), comments: p.comments.length });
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
