'use strict';
// The running totals behind the yearly recap, so a number is never lost when someone deletes what it was made from.
//
// Before this, the recap was worked out on 25 December from whatever was still in the database, so deleting a message, a post, a friend or an account
// took it out of the numbers. Now each thing is counted once, at the moment it happens, and a count is never taken back:
//   * on the person: u.recap[year], the same bucket that already holds credits, quests, badges, scrolls and voice time. A new year is a new bucket,
//     so everybody starts again from nothing on 1 January. Earlier years stay where they are.
//   * for everyone, one bucket per year (state.years[year]) and one for all time that is never reset (state.all). They are one small record in the
//     meta table (META_KEY), saved by index.js, so they outlive the messages, posts, friendships and accounts they were counted from.
// The first start with this in place calls seed(): it adds what is in the database right now (each thing under the year it was made), and from then on
// everything is counted as it happens. recap.js reads all of this with max(still there, counted), so a recap can never show less than what exists.
//
// What is counted, and when:
//   messages, files, hours, days, emoji (and privateMessages, polls, wheels for everyone)  when a message, DM or group message is made (db.js tells us)
//   reactions, pollVotes                                                                    a reaction is added, a first vote on a poll is cast
//   callSeconds, longestCall                                                                a 1:1 call ends after being answered
//   friends (a person), friendships (everyone)                                              a friend request is accepted
//   posts, postLikes, postComments, postViews and postsViewed, postsLiked, postsCommented, postsShared   a post is made, liked, commented on, seen, shared
//   joined, serversCreated (everyone only)                                                  an account or a server is made
// Not counted here because a total cannot say it: how many different people saw a person's posts (it stays worked out from the posts that are left).
// Pure: no Express, no database (recap-ledger-test.js). index.js loads and saves the record and tells it who the people are.

const EMOJI = /\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic})*/gu;
const META_KEY = 'recapLedger';
const MAX_LIKERS = 20000; // the most likes a post can hold (posts.js LIMITS.likes), so the list of people counted for it cannot outgrow it

const yearOf = (ms) => new Date(ms).getUTCFullYear();
const own = (o, k) => !!o && Object.prototype.hasOwnProperty.call(o, k);
const when = (at) => (Number.isFinite(at) ? at : Date.now());

const MAPS = new Set(['hours', 'days', 'emoji']);   // { key: count }
const MAX_FIELDS = new Set(['longestCall']);        // keeps the biggest, not the sum
// How many different keys a map keeps. A day or emoji that is not in a full map yet is left out (the busiest ones got in long before that).
const CAPS = {
  user: { hours: 24, days: 400, emoji: 100 },
  year: { hours: 24, days: 400, emoji: 400 },
  all: { hours: 24, days: 6000, emoji: 400 },
};
// What this module writes into a person's bucket. A seed clears these first, so counting from the start twice can never count anything twice.
const USER_FIELDS = ['messages', 'files', 'hours', 'days', 'emoji', 'callSeconds', 'longestCall', 'friends', 'posts', 'postLikes', 'postComments', 'postViews',
  'postsViewed', 'postsLiked', 'postsCommented', 'postsShared'];

// Adds `patch` into `bucket`: numbers are summed, maps are summed key by key (up to the cap), and MAX_FIELDS keep the biggest.
function put(bucket, patch, caps) {
  for (const k of Object.keys(patch)) {
    const v = patch[k];
    if (MAPS.has(k)) {
      if (!v || typeof v !== 'object') continue;
      const m = bucket[k] && typeof bucket[k] === 'object' ? bucket[k] : (bucket[k] = {});
      let size = Object.keys(m).length;
      for (const key of Object.keys(v)) {
        const n = v[key];
        if (!(n > 0)) continue;
        if (own(m, key)) m[key] += n;
        else if (size < caps[k]) { m[key] = n; size++; }
      }
    } else if (MAX_FIELDS.has(k)) {
      if (Number.isFinite(v) && v > (bucket[k] || 0)) bucket[k] = v;
    } else if (Number.isFinite(v) && v > 0) bucket[k] = (bucket[k] || 0) + v;
  }
}
// a person's bucket keeps a day as 'MM-DD' (the year is the bucket), everyone's keep 'YYYY-MM-DD'
function forUser(patch) {
  if (!patch.days) return patch;
  const days = {};
  for (const [d, n] of Object.entries(patch.days)) days[d.slice(5)] = n;
  return { ...patch, days };
}

const blank = () => ({ v: 1, seededAt: null, years: {}, all: {} });

function createLedger() {
  let users = () => ({});   // id -> user, set by attach()
  let state = blank();
  let on = false;           // nothing is counted until the record is loaded (or seeded) and enable() is called
  let dirty = false;

  const person = (uid) => {
    if (typeof uid !== 'string') return null;
    const all = users();
    return own(all, uid) && all[uid] && !all[uid].bot && !all[uid].deleted ? all[uid] : null;
  };
  const bucketOf = (u, at) => {
    const all = u.recap && typeof u.recap === 'object' ? u.recap : (u.recap = {}), y = yearOf(at);
    return all[y] && typeof all[y] === 'object' ? all[y] : (all[y] = {});
  };
  function toUser(uid, at, patch) {
    const u = person(uid);
    if (!u) return false;
    put(bucketOf(u, at), forUser(patch), CAPS.user);
    return true;
  }
  function toAll(at, patch) {
    const y = yearOf(at);
    put(state.years[y] || (state.years[y] = {}), patch, CAPS.year);
    put(state.all, patch, CAPS.all);
    dirty = true;
  }

  // ----- what each kind of thing adds (used by the live hooks and by seed) -----
  function countMessage(kind, m) {
    if (!m || typeof m !== 'object') return;
    const priv = kind !== 'channel';                          // DMs and group chats are end-to-end encrypted: the text is never read
    const uid = priv ? m.from : m.authorId;
    if (!person(uid)) return;                                 // bots, webhooks and people who are gone count for nothing
    const at = when(m.createdAt), d = new Date(at);
    const files = priv ? m.files : m.attachments;
    const patch = { messages: 1, files: Array.isArray(files) ? files.length : 0, hours: { [d.getUTCHours()]: 1 }, days: { [d.toISOString().slice(0, 10)]: 1 } };
    if (!priv && typeof m.content === 'string' && m.content) {
      const e = {};
      for (const x of m.content.match(EMOJI) || []) e[x] = (e[x] || 0) + 1;
      if (Object.keys(e).length) patch.emoji = e;
    }
    toUser(uid, at, patch);
    toAll(at, { ...patch, ...(priv ? { privateMessages: 1 } : {}), ...(m.poll ? { polls: 1 } : {}), ...(m.wheel ? { wheels: 1 } : {}) });
  }
  function countCall(r) {                                     // 1:1 calls only: time in a group call or a server voice channel is counted on the person already
    if (!r || r.outcome !== 'completed' || r.group) return;
    const at = when(r.startedAt), secs = Math.max(0, Number(r.seconds) || 0);
    for (const uid of new Set([r.a, r.b])) toUser(uid, at, { callSeconds: secs, longestCall: secs });
    toAll(at, { callSeconds: secs, longestCall: secs });
  }
  function countFriends(a, b, at) {
    const t = when(at);
    toUser(a, t, { friends: 1 });
    if (b !== a) toUser(b, t, { friends: 1 });
    toAll(t, { friendships: 1 });
  }
  // one like, comment, look or share on a post. What the author gets and what the other person did are separate numbers (null: nobody gets that one).
  // The author's own likes, comments and looks never count. `first` is false when this person already did the same thing on this post: the author still
  // gets the number (a second comment is a second comment), but the person's "different posts" count does not move.
  function countPostEvent(p, uid, at, authorKey, viewerKey, first = true) {
    if (!p || typeof p !== 'object' || uid === p.authorId) return;
    const t = when(at);
    if (viewerKey && first && person(uid)) toUser(uid, t, { [viewerKey]: 1 });
    if (authorKey && person(p.authorId)) { toUser(p.authorId, t, { [authorKey]: 1 }); toAll(t, { [authorKey]: 1 }); }
  }
  // a like can be taken back and given again, so the people already counted are kept on the post (p.recapLikes) and each one counts once
  function countLike(p, uid, at) {
    if (!p || typeof p !== 'object' || typeof uid !== 'string') return;
    if (!Array.isArray(p.recapLikes)) p.recapLikes = [];
    if (p.recapLikes.includes(uid) || p.recapLikes.length >= MAX_LIKERS) return;
    p.recapLikes.push(uid);
    countPostEvent(p, uid, at, 'postLikes', 'postsLiked');
  }

  // ----- the live hooks: each one does nothing until enable(), and none of them can throw into the code that called it -----
  const safe = (fn) => (...a) => {
    if (!on) return;
    try { fn(...a); } catch (e) { console.error('Recap ledger:', e && e.message); }
  };
  const live = {
    // db.js says a record was just made: which collection, and the record
    recordCreated: (table, rec) => {
      if (table === 'messages') countMessage('channel', rec);
      else if (table === 'dms') countMessage('dm', rec);
      else if (table === 'gmsgs') countMessage('group', rec);
    },
    reacted: (uid, at) => { if (person(uid)) toAll(when(at), { reactions: 1 }); },           // a reaction was added (not taken back)
    voted: (uid, at) => { if (person(uid)) toAll(when(at), { pollVotes: 1 }); },             // someone's first vote on a poll
    call: (rec) => countCall(rec),
    friends: (a, b, at) => countFriends(a, b, at),
    post: (p) => { if (p && person(p.authorId)) { const at = when(p.createdAt); toUser(p.authorId, at, { posts: 1 }); toAll(at, { posts: 1 }); } },
    postLiked: (p, uid, at) => countLike(p, uid, at),
    postCommented: (p, uid, at, first = true) => countPostEvent(p, uid, at, 'postComments', 'postsCommented', first),
    postViewed: (p, uid, at, first = true) => countPostEvent(p, uid, at, 'postViews', 'postsViewed', first),
    postShared: (p, uid, at) => countPostEvent(p, uid, at, null, 'postsShared'),
    joined: (u) => { if (u && !u.bot) toAll(when(u.createdAt), { joined: 1 }); },
    serverMade: (at) => toAll(when(at), { serversCreated: 1 }),
  };

  // ----- the first start: what is in the database right now -----
  function seedPost(p) {
    if (!p || typeof p !== 'object' || p.hidden === true || !person(p.authorId)) return;
    const at = when(p.createdAt), aid = p.authorId;
    const likes = (Array.isArray(p.likes) ? p.likes : []).filter((x) => x !== aid).length;
    const comments = (Array.isArray(p.comments) ? p.comments : []).filter((c) => c && c.by !== aid).length;
    const views = Number.isInteger(p.views) && p.views > 0 ? p.views : 0;
    const mine = { posts: 1, postLikes: likes, postComments: comments, postViews: views };
    toUser(aid, at, mine);
    toAll(at, mine);
    // what other people did with it
    const once = (list) => [...new Set(Array.isArray(list) ? list : [])].filter((x) => x !== aid);
    for (const uid of once(p.viewers)) toUser(uid, at, { postsViewed: 1 });
    for (const uid of once(p.likes)) toUser(uid, at, { postsLiked: 1 });
    p.recapLikes = [...new Set((Array.isArray(p.likes) ? p.likes : []).filter((x) => typeof x === 'string'))].slice(0, MAX_LIKERS); // so liking it again later does not count twice
    for (const uid of once((Array.isArray(p.comments) ? p.comments : []).map((c) => c && c.by))) toUser(uid, at, { postsCommented: 1 });
    for (const uid of once(p.shares)) toUser(uid, at, { postsShared: 1 });
  }
  function seedReactions(m) {
    if (!m || typeof m !== 'object') return;
    const at = when(m.createdAt);
    let reactions = 0;
    for (const list of Object.values(m.reactions || {})) reactions += (Array.isArray(list) ? list : []).filter(person).length;
    let votes = 0;
    if (m.poll) votes = new Set((m.poll.options || []).flatMap((o) => (o && o.votes) || []).filter(person)).size;
    if (reactions || votes) toAll(at, { reactions, pollVotes: votes });
  }
  // db: the collections of the main database. Starts the totals over from what is in them, so it is safe even if an old record was lost.
  function seed(db, at = Date.now()) {
    const was = users;
    users = () => db.users || {};
    try {
      for (const u of Object.values(db.users || {})) {
        if (!u || !u.recap || typeof u.recap !== 'object') continue;
        for (const b of Object.values(u.recap)) if (b && typeof b === 'object') for (const k of USER_FIELDS) delete b[k];
      }
      state = blank();
      for (const m of Object.values(db.messages || {})) countMessage('channel', m);
      for (const m of Object.values(db.dms || {})) countMessage('dm', m);
      for (const m of Object.values(db.gmsgs || {})) countMessage('group', m);
      for (const list of [db.messages, db.dms, db.gmsgs]) for (const m of Object.values(list || {})) seedReactions(m);
      for (const c of Object.values(db.calllog || {})) countCall(c);
      for (const f of Object.values(db.friendships || {})) if (f && f.status === 'friends') countFriends(f.from, f.to, f.acceptedAt || f.createdAt);
      for (const p of Object.values(db.posts || {})) seedPost(p);
      for (const u of Object.values(db.users || {})) if (u && !u.bot && !u.deleted) live.joined(u);
      for (const s of Object.values(db.servers || {})) if (s && Number.isFinite(s.createdAt)) live.serverMade(s.createdAt); // servers made before they kept a date cannot be placed in a year
      state.seededAt = at;
      dirty = true;
    } finally { users = was; }
  }

  const api = {
    attach(opts) { if (opts && typeof opts.users === 'function') users = opts.users; },
    enable() { on = true; },
    disable() { on = false; },
    get enabled() { return on; },
    get seeded() { return !!state.seededAt; },
    seed,
    // the saved record: load() takes what dump() made. A record that cannot be read is ignored (false), and then the caller seeds.
    dump: () => JSON.stringify(state),
    load(raw) {
      try {
        const s = JSON.parse(raw);
        if (!s || s.v !== 1 || !s.seededAt || !s.years || typeof s.years !== 'object' || !s.all || typeof s.all !== 'object') return false;
        state = s;
        dirty = false;
        return true;
      } catch { return false; }
    },
    get dirty() { return dirty; },
    clean() { dirty = false; },
    markDirty() { dirty = true; },
    // what buildAll gets for a year: the year's totals (or null) and the all-time ones. Read-only.
    forBuild: (year) => ({ year: own(state.years, year) ? state.years[year] : null, all: state.all }),
    totals: () => ({ seededAt: state.seededAt, years: state.years, all: state.all }),
  };
  for (const [name, fn] of Object.entries(live)) api[name] = safe(fn);
  return api;
}

module.exports = { META_KEY, USER_FIELDS, createLedger, shared: createLedger(), put, EMOJI };
