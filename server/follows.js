'use strict';
// Follows: one person follows another to see their posts. One-way (unlike friends), no approval. Pure: no Express, no database (tested by follows-test.js;
// the routes are in postroutes.js).
//
// db().follows[uid] = { id: uid, to: [userId, ...] }   the people `uid` follows. Followers are found by reading every record, so there is one source of truth.

const LIMITS = { following: 5000, list: 200 };

const ID = /^[A-Za-z0-9_-]{1,64}$/;

const toOf = (follows, uid) => (follows && follows[uid] && Array.isArray(follows[uid].to) ? follows[uid].to : []);
const isFollowing = (follows, from, to) => toOf(follows, from).includes(to);

// { ok: true, following } or { error }. `following` is true afterwards. `ctx.canFollow(userId)` says whether that account can be followed at all.
function follow(follows, from, to, ctx = {}) {
  if (typeof to !== 'string' || !ID.test(to)) return { error: 'Not found', status: 404 };
  if (from === to) return { error: 'You cannot follow yourself', status: 400 };
  if (ctx.canFollow && !ctx.canFollow(to)) return { error: 'Not found', status: 404 };
  const rec = follows[from] || (follows[from] = { id: from, to: [] });
  if (rec.to.includes(to)) return { ok: true, following: true };
  if (rec.to.length >= LIMITS.following) return { error: `You can follow at most ${LIMITS.following} people`, status: 400 };
  rec.to.push(to);
  return { ok: true, following: true };
}

function unfollow(follows, from, to) {
  const rec = follows[from];
  if (rec) {
    rec.to = rec.to.filter((x) => x !== to);
    if (!rec.to.length) delete follows[from];
  }
  return { ok: true, following: false };
}

const followingOf = (follows, uid) => toOf(follows, uid).slice();
const followingCount = (follows, uid) => toOf(follows, uid).length;

function followersOf(follows, uid) {
  const out = [];
  for (const id in follows) if (toOf(follows, id).includes(uid)) out.push(id);
  return out;
}
const followerCount = (follows, uid) => followersOf(follows, uid).length;

// Takes a person out of every follow, both ways (the account was deleted).
function removeUser(follows, uid) {
  delete follows[uid];
  for (const id of Object.keys(follows)) {
    const rec = follows[id];
    if (!rec || !Array.isArray(rec.to)) { delete follows[id]; continue; }
    if (rec.to.includes(uid)) {
      rec.to = rec.to.filter((x) => x !== uid);
      if (!rec.to.length) delete follows[id];
    }
  }
}

module.exports = { LIMITS, isFollowing, follow, unfollow, followingOf, followingCount, followersOf, followerCount, removeUser };
