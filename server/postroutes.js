'use strict';
// The routes for posts (rules are in posts.js). index.js creates this with what it already has and calls register(app) before the /api 404 handler.
//
// A post with pictures takes two steps, because the pictures are big and the text is not:
//   1. PUT /api/posts/image   the raw PNG, JPEG or WebP, one picture per request. It is checked (nudity check, the same one every public picture goes through),
//                             converted to AVIF and stored. The answer is its id; it waits (up to an hour, 10 per person) for step 2.
//   2. POST /api/posts        { text, images: [<those ids>, up to 10], attach }. Every picture must be one this person uploaded and has not used. The order sent is
//                             the order shown. The older { image: <id> } (one picture) still works. { song: { tid } } adds a song from Apple's iTunes Search API
//                             (GET /api/music/search in index.js finds it): the browser only sends the track id and the server looks the song up itself.
// Every route is behind the 'social-posts' feature release.
//
// A post can have one video instead of pictures: PUT /api/posts/video takes the raw video (any format ffmpeg reads, at most 30 seconds), postvideo.js shrinks it to
// a small 540p MP4, it is checked and stored, and the answer is its id, which POST /api/posts takes as { video: <id> }. The video is played from GET /api/posts/video/:id.

const express = require('express');
const security = require('./security');
const posts = require('./posts');
const recap = require('./recap');
const recapCount = require('./recap-ledger').shared; // the same running totals index.js loads and saves (nothing is counted until it is switched on)
const follows = require('./follows');
const avif = require('./avif');
const { sniffImage, trimImage } = require('./images');
const { parseRange } = require('./profile');

const PENDING_MS = 3600_000;
const MAX_PENDING = posts.LIMITS.images; // uploaded pictures waiting for their post: one post's worth
const MAX_SIDE_IN = 16000; // the longest side of a picture we will even try to decode
const VIEW_GAP_MS = 30 * 60_000; // the same person's repeat views of one post inside this time count once
const SCROLL_MAX = 100; // the most scrolls one report can add

function create(deps) {
  const { store, db, now, ah, auth, needFeature, publicUser, blockedEither, isAdmin, isCreator, isOwner, shop, appropriate, linkDomains, safetyHeader, storagePlan, storageBudget } = deps;
  const mediacheck = deps.mediacheck || require('./mediacheck');
  const music = deps.music || require('./music'); // always called as music.lookup(...), so a test can swap the lookup out
  const postVideo = deps.postvideo || require('./postvideo'); // always called as postVideo.makePostVideo(...), so a test can swap ffmpeg out
  const gate = [auth, needFeature('social-posts')];

  const postHits = new security.RateWindow(10, 3600_000);
  const commentHits = new security.RateWindow(20, 60_000);
  const likeHits = new security.RateWindow(120, 60_000);
  const shareHits = new security.RateWindow(60, 60_000);
  const viewHits = new security.RateWindow(300, 60_000);
  const scrollHits = new security.RateWindow(6, 60_000); // the app sends one total every half minute
  const followHits = new security.RateWindow(60, 3600_000);
  const reportHits = new security.RateWindow(20, 3600_000);
  const uploadHits = new security.RateWindow(20, 60_000); // ten pictures for one post, and a retry
  const videoHits = new security.RateWindow(10, 3600_000); // each video is a minute of ffmpeg on a small server
  const songHits = new security.RateWindow(30, 60_000); // looking a song up asks Apple

  const pending = new Map(); // image id -> { uid, at, width, height, video? } (video: true for a video waiting for its post)
  const viewSeen = new Map(); // "userId:postId" -> when that person's last counted view of the post was (memory only; it only spaces repeat looks out)
  async function sweepPending() {
    const old = [...pending].filter(([, p]) => now() - p.at > PENDING_MS).map(([id]) => id);
    for (const id of old) { pending.delete(id); await store.deleteImage(id).catch(() => {}); }
    for (const [k, at] of viewSeen) if (now() - at > VIEW_GAP_MS) viewSeen.delete(k);
  }
  const timer = setInterval(() => { sweepPending().catch(() => {}); }, 600_000);
  timer.unref();

  const muted = (u) => !!u.mute && u.mute.until > now();
  // null when `bytes` more fit in the person's storage (their plan, or the free limit), else { used, limit, needed }
  async function storageOver(u, bytes) {
    if (!bytes || !storagePlan || !storageBudget) return null;
    const limit = storagePlan.isSubscriber(u, now()) ? storagePlan.planBytes(u) : storageBudget.limitBytes();
    if (limit === null) return null;
    return storagePlan.overQuota((await store.userStorage(u.id)).total, bytes, limit);
  }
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
  const rawVideo = express.raw({ type: 'video/*', limit: postVideo.LIMITS.maxInput });

  async function dropPost(p) {
    delete db().posts[p.id];
    store.save();
    await store.flush(); // nothing points at the pictures before they go
    for (const id of posts.mediaIdsOf(p)) await store.deleteImage(id);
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
      // what the picture holds over 2 MB comes out of the author's own storage, so it has to fit there (an AVIF almost never gets that big)
      const over = await storageOver(me, store.postOverflow(out.buf.length));
      if (over) return res.status(409).json({ error: 'This picture does not fit in your storage. Free up some room in Settings > Storage first.', code: 'storage_full', ...over });
      const id = await store.putImage(out.buf, { checked: true, posts: true });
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

    // A video: the raw file comes in, postvideo.js makes the small MP4, the nudity check looks at that copy, and it waits for its post like a picture does.
    app.put('/api/posts/video', ...gate, safetyHeader, rawVideo, ah(async (req, res) => {
      const me = req.user;
      if (muted(me)) return res.status(403).json({ error: 'You are muted right now' });
      if (!videoHits.allow(me.id)) return res.status(429).json({ error: 'Too many videos, try again later' });
      if ([...pending].some(([, p]) => p.uid === me.id)) return res.status(429).json({ error: 'Post or discard what you already added first' });
      const buf = req.body;
      if (!Buffer.isBuffer(buf) || !buf.length) return res.status(400).json({ error: 'Choose a video' });
      let made;
      try { made = await postVideo.makePostVideo(buf); }
      catch (e) { return res.status(e.status || 500).json({ error: e.message || 'That video could not be processed' }); }
      await mediacheck.guardPublic(made.buf); // refuses nudity and suggestive videos (MEDIA_REFUSED, a 422)
      // what the video holds over 2 MB comes out of the author's own storage, so it has to fit there
      const over = await storageOver(me, store.postOverflow(made.buf.length));
      if (over) return res.status(409).json({ error: 'This video does not fit in your storage. Free up some room in Settings > Storage first.', code: 'storage_full', ...over });
      const id = await store.putImage(made.buf, { checked: true, posts: true });
      pending.set(id, { uid: me.id, at: now(), width: made.width, height: made.height, duration: made.duration, video: true });
      res.json({ video: { id, width: made.width, height: made.height, duration: made.duration } });
    }));

    app.delete('/api/posts/video/:id', ...gate, ah(async (req, res) => {
      const p = pending.get(req.params.id);
      if (!p || !p.video || p.uid !== req.user.id) return res.status(404).json({ error: 'Not found' });
      pending.delete(req.params.id);
      await store.deleteImage(req.params.id);
      res.json({ ok: true });
    }));

    // Played by <video>, which asks for it in pieces (Range). The id cannot be guessed, like a picture's, and only an MP4 is ever served from here.
    app.get('/api/posts/video/:id', ah(async (req, res) => {
      const buf = await store.getImage(req.params.id);
      if (!postVideo.isMp4(buf)) return res.status(404).json({ error: 'Not found' });
      const headers = {
        'Content-Type': 'video/mp4',
        'Accept-Ranges': 'bytes',
        'Cache-Control': 'public, max-age=31536000, immutable', // a new video gets a new id
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'",
      };
      const range = parseRange(req.headers.range, buf.length);
      if (range === 'bad') return res.status(416).set({ ...headers, 'Content-Range': `bytes */${buf.length}` }).end();
      if (range) return res.status(206).set({ ...headers, 'Content-Range': `bytes ${range.start}-${range.end}/${buf.length}`, 'Content-Length': String(range.end - range.start + 1) }).end(buf.subarray(range.start, range.end + 1));
      res.set(headers).send(buf);
    }));

    // ?q= searches the text of the posts, their tags and the name of whoever wrote them. "#tag" finds that hashtag exactly, "@name" the posts that tag or are by that person.
    const searchOf = (q) => {
      const s = typeof q === 'string' ? q.trim().toLowerCase().slice(0, 60) : '';
      if (!s) return null;
      if (/^#[^\s#]+$/u.test(s)) return (p) => posts.tagsOf(p).includes(s.slice(1));
      if (/^@[^\s@]+$/u.test(s)) {
        const name = s.slice(1);
        return (p) => posts.mentionsIn(p.text).includes(name) || String(db().users[p.authorId]?.username || '').toLowerCase() === name;
      }
      return (p) => {
        if (String(p.text || '').toLowerCase().includes(s)) return true;
        if (posts.tagsOf(p).some((t) => t.includes(s))) return true;
        const a = db().users[p.authorId];
        return !!a && [a.username, a.displayName].some((n) => typeof n === 'string' && n.toLowerCase().includes(s));
      };
    };

    app.get('/api/posts', ...gate, (req, res) => {
      const scope = ['foryou', 'all', 'friends', 'following', 'user', 'song'].includes(req.query.scope) ? req.query.scope : 'all';
      const userId = typeof req.query.user === 'string' ? req.query.user : null;
      if (scope === 'user' && !(userId && db().users[userId])) return res.status(404).json({ error: 'Not found' });
      const songTid = scope === 'song' && /^\d{1,15}$/.test(String(req.query.song || '')) ? Number(req.query.song) : null; // every post with this Apple track
      if (scope === 'song' && !songTid) return res.status(400).json({ error: 'Pick a song' });
      const page = posts.feed(db().posts, {
        viewerId: req.user.id, scope, userId, songTid, before: req.query.before, limit: Number(req.query.limit) || posts.LIMITS.page, match: searchOf(req.query.q),
        friends: scope === 'friends' || scope === 'foryou' ? friendIds(req.user.id) : scope === 'following' ? new Set(follows.followingOf(db().follows, req.user.id)) : undefined,
        following: scope === 'foryou' ? new Set(follows.followingOf(db().follows, req.user.id)) : undefined,
        visible: visibleFor(req),
      });
      const ctx = viewCtx(req.user.id);
      res.json({ posts: page.posts.map((p) => posts.view(p, ctx)), next: page.next, ...(scope === 'song' && 'total' in page ? { total: page.total } : {}) });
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
      const wanted = posts.cleanImageIds(req.body);
      if (wanted.error) return res.status(400).json({ error: wanted.error });
      const pics = [];
      for (const imageId of wanted.ids) {
        const p = pending.get(imageId);
        if (!p || p.uid !== me.id) return res.status(400).json({ error: 'That picture is not ready. Add it again' });
        pics.push({ id: imageId, width: p.width, height: p.height });
      }
      const wantSong = posts.cleanSongPick(req.body);
      if (wantSong.error) return res.status(400).json({ error: wantSong.error });
      const wantVideo = posts.cleanVideoId(req.body);
      if (wantVideo.error) return res.status(400).json({ error: wantVideo.error });
      let clip = null;
      if (wantVideo.id) {
        const v = pending.get(wantVideo.id);
        if (!v || !v.video || v.uid !== me.id) return res.status(400).json({ error: 'That video is not ready. Add it again' });
        if (pics.length) return res.status(400).json({ error: 'A post can have pictures or a video, not both' });
        clip = { id: wantVideo.id, width: v.width, height: v.height, duration: v.duration };
      }
      const shared = posts.cleanRecap(req.body);
      if (shared.error) return res.status(400).json({ error: shared.error });
      if (shared.recap && (pics.length || clip || wantSong.pick)) return res.status(400).json({ error: 'A recap post cannot also have a picture, a video or a song' });
      const input = posts.cleanInput(req.body, { hasImage: pics.length > 0 || !!clip || !!wantSong.pick || !!shared.recap });
      if (input.error) return res.status(400).json({ error: input.error });
      const bad = posts.textProblem(input.text, checks()) || posts.textProblem(input.tags.join(' '), checks()) || (shared.words && posts.textProblem(shared.words, checks())) || posts.attachProblem(input.attach, me.id, attachCtx);
      if (bad) return res.status(400).json({ error: bad });
      let song = null; // what Apple says about that track id; the browser's own words about the song are never used
      if (wantSong.pick) {
        if (!songHits.allow(me.id)) return res.status(429).json({ error: 'Slow down, try again in a moment' });
        try { song = await music.lookup(wantSong.pick.tid); }
        catch { return res.status(502).json({ error: 'Could not reach the music search. Try again in a moment.' }); }
        if (!song) return res.status(404).json({ error: 'That song was not found, or it has no preview' });
        song = { ...song, ...(wantSong.pick.section || {}) };
      }
      if (!postHits.allow(me.id) || posts.countSince(db().posts, me.id, now() - 86400_000) >= posts.LIMITS.perAuthorPerDay) return res.status(429).json({ error: 'You are posting too fast. Try again later' });
      const post = posts.makePost({ id: store.id(), authorId: me.id, text: input.text, tags: input.tags, images: pics, video: clip, song, attach: input.attach, recap: shared.recap, now: now() });
      for (const p of pics) pending.delete(p.id);
      if (clip) pending.delete(clip.id);
      db().posts[post.id] = post;
      recapCount.post(post);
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
      if (liked) recapCount.postLiked(p, req.user.id, now());
      store.save();
      res.json({ liked, likes: p.likes.length });
    });

    app.put('/api/posts/:id/interest', ...gate, (req, res) => {
      if (!likeHits.allow(req.user.id)) return res.status(429).json({ error: 'Slow down' });
      const p = find(req, res);
      if (!p) return;
      const r = posts.setInterest(p, req.user.id, req.body?.value, now());
      if (r.error) return res.status(400).json({ error: r.error });
      store.save();
      res.json(r);
    });

    // Sharing is copying the link (or sending it on): the app does that itself, and this only counts it, once per person.
    app.post('/api/posts/:id/share', ...gate, (req, res) => {
      if (!shareHits.allow(req.user.id)) return res.status(429).json({ error: 'Slow down' });
      const p = find(req, res);
      if (!p) return;
      if (posts.markShared(p, req.user.id)) { recapCount.postShared(p, req.user.id, now()); store.save(); }
      res.json({ shares: Array.isArray(p.shares) ? p.shares.length : 0 });
    });

    // A view: the app says a post was on screen for a moment. The author's own looks do not count, and the same person looking at the same post again within
    // half an hour counts once (the app already sends it once per tab; this covers reloads and a second tab).
    app.post('/api/posts/:id/view', ...gate, (req, res) => {
      if (!viewHits.allow(req.user.id)) return res.status(429).json({ error: 'Slow down' });
      const p = find(req, res);
      if (!p) return;
      const key = req.user.id + ':' + p.id, t = now();
      if (p.authorId !== req.user.id && !(viewSeen.get(key) > t - VIEW_GAP_MS)) {
        viewSeen.set(key, t);
        const knew = Array.isArray(p.viewers) && p.viewers.includes(req.user.id);
        if (posts.markViewed(p, req.user.id, t)) {
          recapCount.postViewed(p, req.user.id, t, !knew && p.viewers.includes(req.user.id));
          store.save();
        }
      }
      res.json({ ok: true });
    });

    // Scrolls, for the yearly recap only: how many posts someone moved past in the reels feed. The app adds them up and sends one total every so often
    // ({ n }, at most SCROLL_MAX each time). It is a counter on the person, not on any post, and it says nothing about which posts they were.
    app.post('/api/posts/scrolls', ...gate, (req, res) => {
      if (!scrollHits.allow(req.user.id)) return res.status(429).json({ error: 'Slow down' });
      const n = Math.floor(Number(req.body && req.body.n));
      const u = db().users[req.user.id];
      if (u && Number.isFinite(n) && n > 0) { recap.bump(u, 'scrolls', Math.min(n, SCROLL_MAX), now()); store.save(); }
      res.json({ ok: true });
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
      const firstComment = !p.comments.some((c) => c && c.by === me.id);
      const r = posts.addComment(p, { id: store.id(), by: me.id, text: req.body && req.body.text, parent, now: now() });
      if (r.error) return res.status(r.status || 400).json({ error: r.error });
      recapCount.postCommented(p, me.id, now(), firstComment);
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
