'use strict';
// The follow rules and the share / profile-stats helpers, without a database: node server/follows-test.js
const assert = require('assert');
const F = require('./follows');
const P = require('./posts');

// follow / unfollow
{
  const f = {};
  assert.deepStrictEqual(F.follow(f, 'a', 'b'), { ok: true, following: true });
  assert.deepStrictEqual(F.follow(f, 'a', 'b'), { ok: true, following: true }, 'following twice is the same as once');
  assert.deepStrictEqual(f.a.to, ['b']);
  assert.strictEqual(F.follow(f, 'a', 'a').status, 400, 'not yourself');
  assert.strictEqual(F.follow(f, 'a', 'x y').status, 404, 'a bad id');
  assert.strictEqual(F.follow(f, 'a', 'c', { canFollow: () => false }).status, 404, 'an account that cannot be followed');
  assert.ok(!f.a.to.includes('c'));
  assert.ok(F.isFollowing(f, 'a', 'b') && !F.isFollowing(f, 'b', 'a'), 'one way');
  F.follow(f, 'c', 'b');
  assert.deepStrictEqual(F.followersOf(f, 'b').sort(), ['a', 'c']);
  assert.strictEqual(F.followerCount(f, 'b'), 2);
  assert.strictEqual(F.followingCount(f, 'a'), 1);
  assert.deepStrictEqual(F.unfollow(f, 'a', 'b'), { ok: true, following: false });
  assert.ok(!f.a, 'an empty record is dropped');
  assert.deepStrictEqual(F.unfollow(f, 'zed', 'b'), { ok: true, following: false }, 'unfollowing someone you never followed is fine');
}

// the limit
{
  const f = {};
  for (let i = 0; i < F.LIMITS.following; i++) F.follow(f, 'a', 'u' + i);
  assert.strictEqual(F.follow(f, 'a', 'one-more').status, 400);
  assert.strictEqual(F.followingCount(f, 'a'), F.LIMITS.following);
}

// an account goes away: both directions
{
  const f = {};
  F.follow(f, 'a', 'b'); F.follow(f, 'a', 'c'); F.follow(f, 'b', 'a'); F.follow(f, 'c', 'b');
  F.removeUser(f, 'b');
  assert.deepStrictEqual(f.a.to, ['c'], 'nobody follows them any more');
  assert.ok(!f.b, 'and they follow nobody');
  assert.deepStrictEqual(f.c, undefined, 'a record left empty goes');
  assert.deepStrictEqual(F.followersOf(f, 'c'), ['a']);
}

// shares count once per person; older posts without the list still work
{
  const p = P.makePost({ id: 'p1', authorId: 'a', text: 'hi', now: 1 });
  assert.deepStrictEqual(p.shares, []);
  assert.strictEqual(P.markShared(p, 'b'), true);
  assert.strictEqual(P.markShared(p, 'b'), false, 'the same person twice');
  assert.strictEqual(P.markShared(p, 'c'), true);
  assert.strictEqual(p.shares.length, 2);
  const old = { id: 'o', authorId: 'a', text: 'old', image: null, likes: [], comments: [], reports: [], createdAt: 1 };
  assert.strictEqual(P.markShared(old, 'b'), true);
  assert.deepStrictEqual(old.shares, ['b']);
  const ctx = { user: (id) => ({ id }), viewerId: 'b', attach: () => null, following: (id) => id === 'a' };
  assert.strictEqual(P.view(p, ctx).shares, 2);
  assert.strictEqual(P.view({ ...old, shares: undefined }, ctx).shares, 0, 'a post made before shares existed shows 0');
  assert.strictEqual(P.view(p, ctx).following, true);
  assert.strictEqual(P.view(p, { ...ctx, following: undefined }).following, false);
}

// profile stats: only the posts this viewer may see
{
  const posts = {};
  for (const [id, by, likes, hidden] of [['1', 'a', ['x', 'y'], false], ['2', 'a', ['x'], false], ['3', 'a', ['x', 'y', 'z'], true], ['4', 'b', ['x'], false]]) {
    const p = P.makePost({ id, authorId: by, text: id, now: Number(id) });
    p.likes = likes; p.hidden = hidden; posts[id] = p;
  }
  assert.deepStrictEqual(P.statsOf(posts, 'a', (p) => P.visibleTo(p, 'x')), { posts: 2, likes: 3 }, 'a hidden post is not counted for other people');
  assert.deepStrictEqual(P.statsOf(posts, 'a', (p) => P.visibleTo(p, 'a')), { posts: 3, likes: 6 }, 'their own profile counts everything');
  assert.deepStrictEqual(P.statsOf(posts, 'nobody'), { posts: 0, likes: 0 });
}

// the Following feed shows the people followed, and your own posts
{
  const posts = {};
  for (const [id, by] of [['1', 'a'], ['2', 'b'], ['3', 'c']]) posts[id] = P.makePost({ id, authorId: by, text: id, now: Number(id) });
  const page = P.feed(posts, { viewerId: 'a', scope: 'following', friends: new Set(['b']) });
  assert.deepStrictEqual(page.posts.map((p) => p.id), ['2', '1']);
}

// deleting a person takes their shares off other posts too
{
  const p = P.makePost({ id: 'p', authorId: 'a', text: 'x', now: 1 });
  P.markShared(p, 'b'); P.markShared(p, 'c');
  P.removeUser({ p }, 'b');
  assert.deepStrictEqual(p.shares, ['c']);
}

console.log('follows: all good');
