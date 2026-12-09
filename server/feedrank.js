'use strict';
// "For you": the feed ranked for one person instead of newest first. Pure (no Express, no database); posts.feed calls rank() for scope 'foryou'
// (tested by posts-test.js).
//
// Every post the person may see gets a score from:
//   * freshness (halves every two days), so new things come first
//   * how much people reacted to it (likes, comments, shares), counted on a log scale so one huge post cannot bury everything
//   * who wrote it: people they follow, their friends, and people whose posts they liked, commented on or shared before
//   * what they marked "Interested" or "Not interested": more or less from that author and those hashtags, and a post marked "Not interested" is left out
//   * a small push for a brand new post that has hardly been looked at, so new people get seen
//   * a small steady shake that depends on the person and the day, so two people (and two days) see a different mix
// and the score drops a lot for posts they already looked at, a little for their own posts and for posts that were reported.
// Then the list is built one post at a time so it stays varied: the same author is not stacked up, and pictures, songs and text posts take turns.
// With nothing to go on (a new account that follows nobody) only freshness, reactions and the shake are left, which is a varied mix of new and popular posts.
// The result is for one moment (`now`): the cursor keeps that moment, so the next page continues the same list.

const HOUR = 3_600_000, DAY = 24 * HOUR;
const MAX = 400;               // how far down the ranked list goes
const HALF_LIFE = 2 * DAY;
const W = { fresh: 1, engage: 0.55, follow: 0.6, friend: 0.4, liked: 0.15, likedMax: 0.6, wanted: 0.35, wantedTag: 0.15, media: 0.05, newcomer: 0.25, shake: 0.3 };
const UNWANTED_AUTHOR = 0.5, UNWANTED_TAG = 0.75; // for each "Not interested" on the author or a shared hashtag
const SEEN = 0.3, OWN = 0.5;   // multipliers
const AUTHOR_REPEAT = 0.55;    // for each post by the same author among the last LOOKBACK picked
const FORMAT_RUN = 0.8;        // when the last two picked were the same kind as this one
const LOOKBACK = 6;

const dayKey = (t) => new Date(t).toISOString().slice(0, 10);
const formatOf = (p) => (p.song ? 'song' : (Array.isArray(p.images) && p.images.length) || p.image ? 'picture' : 'text');

// A number from 0 up to (not including) 1 that is the same every time for the same text (FNV-1a).
function unit(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0) / 4294967296;
}

// The posts for `viewerId`, best first (at most MAX). opts: { viewerId, now, following: Set, friends: Set, visible: (post) => bool, match: (post) => bool }.
function rank(posts, { viewerId, now = Date.now(), following = new Set(), friends = new Set(), visible = () => true, match = null } = {}) {
  const liked = new Map(); // author -> how often this person reacted to their posts
  const said = new Map(), saidTags = new Map(); // author and hashtag -> "Interested" minus "Not interested"
  const cands = [];
  for (const id in posts) {
    const p = posts[id];
    if (!p) continue;
    // anything said after `now` waits for the next fresh feed, so the pages of this one do not shift
    const fb = p.interest?.[viewerId];
    const v = fb && fb.at <= now ? fb.v : 0;
    if (v) {
      said.set(p.authorId, (said.get(p.authorId) || 0) + v);
      for (const t of p.tags || []) saidTags.set(t, (saidTags.get(t) || 0) + v);
    }
    if (p.authorId !== viewerId) {
      const n = (p.likes.includes(viewerId) ? 1 : 0) + (p.comments.some((c) => c.by === viewerId) ? 1 : 0) + (Array.isArray(p.shares) && p.shares.includes(viewerId) ? 1 : 0);
      if (n) liked.set(p.authorId, (liked.get(p.authorId) || 0) + n);
    }
    if (v < 0 || p.createdAt > now || !visible(p) || (match && !match(p))) continue;
    cands.push(p);
  }

  const day = dayKey(now);
  const scored = cands.map((p) => {
    const age = now - p.createdAt;
    const shares = Array.isArray(p.shares) ? p.shares.length : 0;
    const engage = Math.min(1.5, Math.log1p(p.likes.length + 2 * p.comments.length + 3 * shares) / Math.log1p(30));
    let s = W.fresh * Math.pow(0.5, age / HALF_LIFE) + W.engage * engage;
    if (following.has(p.authorId)) s += W.follow;
    if (friends.has(p.authorId)) s += W.friend;
    s += Math.min(W.likedMax, W.liked * (liked.get(p.authorId) || 0));
    if (formatOf(p) !== 'text') s += W.media;
    if (age < 6 * HOUR && !(p.views > 20)) s += W.newcomer;
    s = Math.max(0, s + (unit(viewerId + ':' + p.id + ':' + day) - 0.5) * W.shake);
    const author = said.get(p.authorId) || 0;
    const topic = (p.tags || []).reduce((n, t) => n + (saidTags.get(t) || 0), 0);
    s += Math.min(W.likedMax, W.wanted * Math.max(0, author)) + Math.min(W.likedMax, W.wantedTag * Math.max(0, topic));
    s *= UNWANTED_AUTHOR ** Math.min(3, Math.max(0, -author)) * UNWANTED_TAG ** Math.min(3, Math.max(0, -topic));
    if (Array.isArray(p.viewers) && p.viewers.includes(viewerId)) s *= SEEN;
    if (p.authorId === viewerId) s *= OWN;
    s *= 1 - 0.15 * Math.min(3, Array.isArray(p.reports) ? p.reports.length : 0);
    return { p, s };
  });
  scored.sort((a, b) => b.s - a.s || (a.p.id < b.p.id ? 1 : -1));

  // pick one at a time, each pick cooling down what looks like the ones just before it
  const pool = scored.slice(0, MAX);
  const out = [];
  while (pool.length) {
    const recent = out.slice(-LOOKBACK);
    const lastTwo = out.slice(-2);
    let best = 0, bestS = -1;
    for (let i = 0; i < pool.length; i++) {
      const { p, s } = pool[i];
      let adj = s;
      for (const r of recent) if (r.authorId === p.authorId) adj *= AUTHOR_REPEAT;
      if (lastTwo.length === 2 && lastTwo.every((r) => formatOf(r) === formatOf(p))) adj *= FORMAT_RUN;
      if (adj > bestS) { bestS = adj; best = i; }
    }
    out.push(pool.splice(best, 1)[0].p);
  }
  return out;
}

module.exports = { rank, formatOf, MAX };
