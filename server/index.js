const path = require('path');
const fs = require('fs');
const http = require('http');
const crypto = require('crypto');
const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { Server } = require('socket.io');
const store = require('./db');
const { sniffImage, sniffAny, cleanGif, stillGif, trimImage } = require('./images');
const animated = require('./animated'); // animated profile pictures, banners and server icons (a GIF cut to size with ffmpeg)
const credits = require('./credits');
const storagePlan = require('./storage');
const storageBudgetLib = require('./storage-budget'); // how much a free person may keep (see the file's header); off unless FREE_STORAGE_CAP=1
const artistsLib = require('./artists'); // artists: apply, get reviewed, sell badges in the shop (see the "artists" block below)
const affiliateLib = require('./affiliate'); // affiliates: send a video about Aduna, get reviewed, earn credits (see the "affiliates" block below)
const foundingLib = require('./founding'); // the first 1,000 people to join get the Founding Member badge (see founding.js)
const supporterLib = require('./supporter'); // Spark / Plus / Premium: a badge by the name and a few more credits (see supporter.js)
const stickersLib = require('./stickers'); // sticker packs: big pictures sent on their own, sold in the shop (see the "stickers" block below)
const profileLib = require('./profile'); // pronouns, the games shelf and the profile song (rules only; the routes sit next to the profile image routes)
const railLib = require('./railfolders'); // the server bar's folders and order, kept on the account (PUT /api/me/rail)
const musicLib = require('./music'); // song search for the profile song (iTunes Search API, see the file's header)
const gameCatalog = require('./gamecatalog'); // the game list behind the Favorite games picker
const soundboardLib = require('./soundboard'); // the voice-channel soundboard: short sounds anyone in the channel can play (see the "soundboard" block below)
const gatheringsLib = require('./gatherings'); // Events: a game night on Friday at eight, Going / Maybe, reminders, a one-tap button into the voice channel (see the "events" block below)
const security = require('./security');
const totp = require('./totp');
const devicelogin = require('./devicelogin');
const googlelogin = require('./googlelogin'); // sign in / sign up with Google (see the file's header and the "Google" block below)
const turnstile = require('./turnstile');
const passkeys = require('./passkeys');
const mailer = require('./mailer');
const webpush = require('web-push');
const { createPush, cleanPrefs, CARD_TEXT } = require('./push');
const { createFcm } = require('./fcm');
const np = require('./notifprefs');
const listing = require('./listing');
const appropriate = require('./appropriate'); // the checker for usernames, display names, bios and server names (and the 3-day warning)
const moderation = require('./moderation'); // warnings, mutes, timed suspensions and IP bans for the admin page
const terms = require('./terms'); // the current Terms of Service version and who has agreed to it
const activityLib = require('./activity');
const polls = require('./polls');
const wheels = require('./wheels'); // spin the wheel: a poster's options and a spin time; the server picks the winner at that time (see wheels.js)
const postsLib = require('./posts'); // posts: a picture (saved as AVIF) and text, likes, comments, a server or shop item attached (rules in posts.js, routes in postroutes.js)
const postRoutes = require('./postroutes');
const followsLib = require('./follows'); // follows: one-way, no approval; the people you follow feed the Following tab of /posts (rules in follows.js)
const shopLib = require('./shop');
const wordleLib = require('./wordle'); // Wordle: a daily word for Aduna (global) and one for each server (see the "wordle" block below)
const contextoLib = require('./contexto'); // Contexto: a daily word guessed by meaning, same scopes as Wordle (see the "contexto" block below)
const puzzleLib = require('./puzzle'); // Chess puzzle: a daily mate in 1, 2 or 3, same scopes as Wordle, and practice (see the "chess puzzle" block below)
const puzzleGen = require('./puzzle-gen'); // makes fresh puzzles for practice, a little at a time in the background
const salesReport = require('./sales-report'); // sales to Canada and the US in CAD against the sales tax registration limits (/admin > Sales)
const switchesLib = require('./switches'); // kill switches a creator flips in /admin > Switches (payments, ...): closed for the public, never for admins
const featuresLib = require('./features'); // feature releases: off / testing (creator accounts only) / live (see the "feature releases" block below)
const releasesLib = require('./releases'); // "What's new" releases: every release is a private draft until a creator publishes it (see the "releases" block below)
const calllog = require('./calllog');
const recap = require('./recap'); // the yearly recap: counters, the 25 December build and one small file per person (see the "yearly recap" block below)
const recapLedger = require('./recap-ledger'); // what the recap counts as it happens, so deleting things cannot take it back
const recapCount = recapLedger.shared;         // (the live hooks do nothing until startRecapLedger() has loaded or seeded it)
const groupsLib = require('./groups');
const gallery = require('./themegallery');
const devthemes = require('./devthemes');
const nameStyle = require('./namestyle'); // the font and gradient a display name is drawn in (see namestyle.js)
const serverTagLib = require('./servertag'); // server tags: a 4-character badge a server designs and members choose to wear (see servertag.js)
const boostsLib = require('./boosts'); // server boosts: members spend credits to boost a server for 14 days (see boosts.js)
const sponsoredLib = require('./sponsored'); // sponsored servers: an owner pays for a gold slot at the top of the explorer (see sponsored.js)
const regionsLib = require('./regions'); // where Aduna sells and in which currency (see regions.js)
const loungeLib = require('./lounge'); // a server's info page: template, look and widgets, validated here (see lounge.js)
const automodLib = require('./automod'); // per-server word bans, link/invite/caps/mention/repeat rules, and the strikes and timeouts they lead to (see automod.js)
const templatesLib = require('./templates'); // what a new server starts with: standard, business, community, chill (see templates.js)
const chanPerms = require('./channelperms'); // per-channel role permissions
const todoLib = require('./todo'); // the to-do channel: tasks that roles can add, assign and tick off (see todo.js)
const goalsLib = require('./goals'); // the goals channel: goals the owner writes and updates by hand (see goals.js)
const botsLib = require('./bots');
const botrun = require('./botrun');
const botstate = require('./botstate');
const botfetch = require('./botfetch');
const webhooksLib = require('./webhooks'); // incoming webhooks and the GitHub integration (rules only; the routes sit next to the bot routes, see "webhooks" below)
const linkpreview = require('./linkpreview');
const linkSafeLib = require('./linksafe'); // unsafe link protection: the blocklist and the Safe Browsing lookup (see the "unsafe links" block below)
const botSignals = require('./botsignals'); // what the admin botting check looks for in one account's messages, profile and reach
const linkPreviewLib = require('./linkpreview'); // the cards under a message with a link: title, description, picture (see the "link previews" block below)
const translateLib = require('./translate'); // "Translate messages" (Settings > Language): server channels only, see the "translate messages" block below
const { createBotHost } = require('./bothost');
const { createIce } = require('./turn');
const sandbox = require('./sandbox'); // starts its worker threads on first use, not at boot (each holds a WebAssembly runtime)

const PORT = process.env.PORT || 3000;
// Needs GOOGLE_TRANSLATE_API_KEY. TRANSLATE_MONTHLY_CHARS caps what is sent each month (default 400000, under Google's 500000 free characters).
const translator = translateLib.createTranslator({ key: process.env.GOOGLE_TRANSLATE_API_KEY, monthlyChars: Number(process.env.TRANSLATE_MONTHLY_CHARS) || undefined });
const MAX_MSG = 2000; // what bots and webhooks may post; people get msgLimits.chars() depending on their plan
const MAX_PINS = 50; // pinned messages per channel
const MAX_CIPHER = 12000;
const msgLimits = require('./msglimits');
// Supporter rank (supporter.js): Plus comes from the storage plan, Spark and Premium are on the account. Premium has all the Plus perks except the 10 GB.
const supporterOpts = (u) => ({ plan: u ? storagePlan.activePlan(u, now()) : null, now: now() });
const hasPlusPerks = (u) => !!u && supporterLib.hasPlusPerks(u, supporterOpts(u));
// the level of the free monthly boost the plan gives: Plus 2, Premium 3, nothing for anyone else
const freeBoostLevel = (u) => (u ? { plus: 2, premium: 3 }[supporterLib.rankOf(u, supporterOpts(u))] || 0 : 0);
const creditRate = (u) => supporterLib.rateOf(u, supporterOpts(u));
// the longest message / ciphertext this person may send (Aduna Plus gets more, see msglimits.js)
const maxChars = (u) => msgLimits.chars(hasPlusPerks(u));
const maxCipher = (u) => msgLimits.cipher(hasPlusPerks(u));

// ---------- secret ----------
// JWT_SECRET from the environment, otherwise a random secret kept (encrypted) in the database.
// It is filled in by start(), before the server accepts connections.
let SECRET = null;

// ---------- helpers ----------
const db = () => store.db;
// drop uploaded images that no profile points at (e.g. left over from a crash mid-upload)
const referencedImages = () => new Set([
  ...Object.values(store.db.users).flatMap((u) => [u.avatarImage, u.bannerImage, u.avatarAnim, u.bannerAnim]), // the animated copies sit next to the still pictures
  ...Object.values(store.db.users).map((u) => u.song && u.song.id), // a profile song's bytes live in the same table
  ...Object.values(store.db.servers).flatMap((sv) => [sv.iconImage, sv.bannerImage, sv.iconAnim, sv.bannerAnim]), // server icon + banner, and their animated copies
  ...Object.values(store.db.servers).flatMap((sv) => soundboardLib.audioIds(sv)), // the soundboard's clips live in the same table
  ...Object.values(store.db.bots || {}).flatMap((b) => [b.avatarImage, b.bannerImage]), // bot pictures and banners (the bot's account points at the same images)
  ...Object.values(store.db.emojis).map((e) => e.imageId), // custom emoji pictures live in the same table
  ...Object.values(store.db.badges || {}).map((b) => b.image), // badge pictures (creator badges and artists' items); without this the startup cleanup deleted them
  ...Object.values(store.db.badges || {}).flatMap((b) => stickersLib.stickersOf(b).map((s) => s.id)), // the pictures inside sticker packs (a sticker's id is its image id)
  ...Object.values(store.db.artists || {}).flatMap((a) => (Array.isArray(a.pieces) ? a.pieces : [])), // the pieces of art in an artist application
  ...Object.values(store.db.devthemes || {}).flatMap((t) => (t.images || []).map((p) => p.imageId)), // the pictures of developer themes
  ...postsLib.imageIds(store.db.posts), // the pictures of posts
].filter(Boolean));
const now = () => Date.now();
// No per-file limit any more: how much a person can upload is their storage (plan or free limit) and the custom limit they may set in Storage.
// This is only the ceiling for one request, so the server never has to hold an enormous file in memory (FILE_CEILING_MB, default 1024).
const MAX_FILE = Math.max(20, Number(process.env.FILE_CEILING_MB) || 1024) * 1024 * 1024;
const FILE_SLACK = 4096;                    // DM files are encrypted in the browser, which adds a few bytes
// Attachments are NOT removed because of their age. They only go when space runs out (makeRoom in the upload route: the oldest files of
// people without Aduna Plus make way for new ones, and a person over their free limit has to delete some). A server owner who wants an
// age limit as well can still set ATTACHMENT_TTL_DAYS (files up to LARGE_ATTACHMENT_MB, default 10) and/or LARGE_ATTACHMENT_TTL_DAYS (bigger files).
const posNum = (v, fallback) => (Number(v) > 0 ? Number(v) : fallback);
const AGE_LIMIT_ON = posNum(process.env.ATTACHMENT_TTL_DAYS, 0) > 0 || posNum(process.env.LARGE_ATTACHMENT_TTL_DAYS, 0) > 0;
const FOREVER = 100 * 365 * 24 * 3600 * 1000;
const ATTACH_RULES = {
  smallMs: posNum(process.env.ATTACHMENT_TTL_DAYS, 0) * 24 * 3600 * 1000 || (AGE_LIMIT_ON ? posNum(process.env.LARGE_ATTACHMENT_TTL_DAYS, 0) * 24 * 3600 * 1000 : FOREVER),
  largeMs: posNum(process.env.LARGE_ATTACHMENT_TTL_DAYS, 0) * 24 * 3600 * 1000 || (AGE_LIMIT_ON ? posNum(process.env.ATTACHMENT_TTL_DAYS, 0) * 24 * 3600 * 1000 : FOREVER),
  thresholdBytes: posNum(process.env.LARGE_ATTACHMENT_MB, 10) * 1024 * 1024,
};
const MAX_ATTACH = 4;
let storageApi = null; // set where the storage plan routes are registered (below)
// Types the client may render inline (as <img>, <video>, <audio> from a blob). Everything else is a download.
const INLINE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/avif', 'video/mp4', 'video/webm', 'audio/mpeg', 'audio/ogg', 'audio/wav', 'audio/mp4', 'audio/webm']);
const mediacheck = require('./mediacheck');
// File uploads and downloads have to come from an app that runs the on-device picture check, which sends X-Aduna-Safety. A tab that was
// opened before the check existed does not; it is told to reload. SAFETY_HEADER=on|off overrides (off in tests unless a test says on).
const safetyHeaderOn = () => { const v = String(process.env.SAFETY_HEADER || '').trim().toLowerCase(); return v ? !['off', '0', 'false', 'no'].includes(v) : process.env.NODE_ENV !== 'test'; };
const safetyHeader = (req, res, next) => (!safetyHeaderOn() || req.get('X-Aduna-Safety') === '1' ? next() : res.status(426).json({ error: 'Aduna was updated. Reload the page or restart the app, then try again.', code: 'update_required' }));
const GIPHY_KEY = process.env.GIPHY_API_KEY || '';
const isGifUrl = (u) => {
  try { const x = new URL(u); return x.protocol === 'https:' && /^(media\d*|i)\.giphy\.com$/.test(x.hostname) && String(u).length < 500; } catch { return false; }
};
const dim = (n) => (Number.isInteger(n) && n > 0 && n <= 20000 ? n : undefined);
const referencedFiles = () => new Set([
  ...Object.values(store.db.messages).flatMap((m) => (m.attachments || []).map((a) => a.id)),
  ...Object.values(store.db.dms).flatMap((m) => m.files || []),
  ...groups.referencedFiles(),
].filter(Boolean));

// Attachments are deleted after ATTACH_RULES (14 days, or 5 days for files over 10 MB) to keep storage small.
// The message stays; channel attachments are flagged `expired` so clients show a placeholder
// (DM clients see a 404 for the file and show the same placeholder).
async function expireOldAttachments() {
  // people with a storage plan keep their files (storage.js)
  const gone = new Set(await store.expireFiles(ATTACH_RULES, storagePlan.protectedIds(store.db, now())));
  return flagGone(gone);
}
// Marks the channel messages that held these (now removed) files as expired and tells the people looking at them.
function flagGone(gone) {
  gone = gone instanceof Set ? gone : new Set(gone);
  if (!gone.size) return 0;
  const changed = [];
  for (const m of Object.values(store.db.messages)) {
    let hit = false;
    for (const a of m.attachments || []) if (a.id && gone.has(a.id) && !a.expired) { a.expired = true; hit = true; }
    if (hit) changed.push(m);
  }
  if (changed.length) store.save();
  for (const m of changed) io.to('channel:' + m.channelId).emit('message:edited', { kind: 'channel', message: m });
  return gone.size;
}
const runCleanup = async () => { try { await store.pruneFiles(referencedFiles()); await expireOldAttachments(); } catch (e) { console.error(e); } };
const hex = /^#[0-9a-fA-F]{6}$/;
const clip = (s, n) => (typeof s === 'string' || typeof s === 'number' ? String(s) : '').slice(0, n); // an object from a request body must not reach String(): { toString: 'x' } throws
const str = (v) => (typeof v === 'string' || typeof v === 'number' ? String(v) : '');
// A name people see (display name, server, channel and role names, link labels): plain text with no angle brackets or control characters.
// Too long or the wrong type is an error, not a silent cut. The pages escape names when they draw them; this keeps markup out of the data too.
function cleanName(v, max, what) {
  if (typeof v !== 'string') return { error: `${what} must be text` };
  const s = v.trim();
  if (s.length > max) return { error: `${what} can be up to ${max} characters` };
  if (/[<>\u0000-\u001f\u007f]/.test(s)) return { error: `${what} cannot contain < or > or control characters` };
  return { value: s };
}

// ---------- roles & permissions ----------
// server.roles = [{ id, name, color, perms: [] }] ordered from highest to lowest (index 0 is the top role).
// server.everyone = perms every member has (the implicit @everyone role). server.memberRoles = { userId: [roleId] }.
// The owner always has every permission; a member with `administrator` has every permission too.
// Hierarchy: you can only change roles, and the members who hold them, that sit strictly below your own top role,
// and you can only hand out permissions you hold yourself. Servers saved before roles existed have none of these
// fields and behave exactly as before: only the owner can manage anything.
const PERMS = ['administrator', 'manageServer', 'manageRoles', 'manageChannels', 'manageMessages', 'kickMembers', 'mentionEveryone', 'postAnnouncements'];
const MAX_ROLES = 25;
const roleById = (s, id) => (s.roles || []).find((r) => r.id === id);
const heldRoleIds = (s, uid) => ((s.memberRoles || {})[uid] || []).filter((id) => roleById(s, id));
// the owner, or one of the co-owners the owner named (server.coOwners = [userId]); both have every permission and sit above every role
const isOwner = (s, uid) => !!s && (uid === s.ownerId || (Array.isArray(s.coOwners) && s.coOwners.includes(uid)));
function permsOf(s, uid) {
  if (isOwner(s, uid)) return new Set(PERMS);
  const set = new Set(s.everyone || []);
  for (const id of heldRoleIds(s, uid)) for (const p of roleById(s, id).perms) set.add(p);
  return set.has('administrator') ? new Set(PERMS) : set;
}
const can = (s, uid, perm) => !!s && s.members.includes(uid) && permsOf(s, uid).has(perm);
// position in the hierarchy: -1 owner, 0 top role ... Infinity = no role. Lower = more powerful.
function rankOf(s, uid) {
  if (isOwner(s, uid)) return -1;
  const idx = heldRoleIds(s, uid).map((id) => s.roles.findIndex((r) => r.id === id));
  return idx.length ? Math.min(...idx) : Infinity;
}
// Bots sit in a server's member list, but they are not people: they do not count towards size, popularity, credits or "alone".
const humansOf = (s) => s.members.filter((id) => !db().users[id]?.bot);
const humanCount = (s) => humansOf(s).length;
const roleIndex = (s, id) => (s.roles || []).findIndex((r) => r.id === id);

// ---------- mentions ----------
// The client turns a typed @username into the token <@userId> before sending. The server only trusts a token when that
// user is a member of the server, and honours a plain "@everyone" only when the author has the mentionEveryone permission. Channel messages
// carry the result (mentions: [userId], everyone: bool) so every client can highlight and badge them. DMs are end-to-end
// encrypted, so the server never looks inside them; their mentions are drawn by the clients alone.
const MENTION_TOKEN = /<@([0-9a-f]{16})>/g;
const EVERYONE = /(?<![\w<@])@everyone(?![\w])/;
const MAX_MENTIONS = 50;
function parseMentions(content, server, authorId, channel) {
  const found = new Set();
  if (chanPerms.allows(server, channel, authorId, 'mentionMembers')) { // without Mention members the <@id> tokens stay plain text and ping nobody
    for (const m of content.matchAll(MENTION_TOKEN)) {
      if (server.members.includes(m[1])) found.add(m[1]);
      if (found.size >= MAX_MENTIONS) break;
    }
  }
  return { mentions: [...found], everyone: chanPerms.allows(server, channel, authorId, 'mentionEveryone') && EVERYONE.test(content) };
}

// ----- the creator account and badges -----
// An account whose VERIFIED email is one of CREATOR_EMAILS (comma separated, set in the host's environment; with none set there are no creators) is a creator: it gets the Creator badge, a developer account and
// the Badges settings tab. Any number of accounts can use that address (see emailClaimed / emailTaken); each one still has to prove it can read the mailbox
// with the emailed code before it counts, so typing the address into a sign-up form gives nobody anything.
const CREATOR_KEYS = new Set(String(process.env.CREATOR_EMAILS || '').split(',').map((e) => security.cleanEmail(e)).filter(Boolean).map((e) => security.emailKey(e)));
const isCreatorEmail = (email) => !!email && CREATOR_KEYS.has(security.emailKey(email));
const isCreator = (u) => !!u && !u.bot && u.emailVerified === true && isCreatorEmail(u.email);
storagePlan.setLifetime(isCreator); // the Aduna creator accounts have Aduna Plus for good, with no payment and no end date
// Feature gating (server/features.js): a registered feature is on for creator accounts only until a PUBLISHED release (/admin > Releases) lists it, then for everybody (a feature marked staff: only moderators and up).
// Gate new work with featureOn('id', req.user) or app.get(path, auth, needFeature('id'), handler): for anyone it is not on for, the route answers a plain 404.
const testOnly = (u) => (isCreator(u) ? featuresLib.testSet(db().releases, u.testRelease) : null); // a creator's test mode (/admin > Releases > Test): only that release's features
// Early access people: approved affiliates and Founding Members. They get the features marked early in features.js before the release (and a staff feature marked early).
const isEarlyAccess = (u) => !!u && !u.bot && !u.deleted && !u.suspended && (affiliateLib.isApproved(db().affiliates && db().affiliates[u.id]) || (Number.isInteger(u.founding) && u.founding > 0));
const featureOn = (id, u) => featuresLib.enabled(db().releases, id, isCreator(u), testOnly(u), isEarlyAccess(u), canReview(u));
const needFeature = (id) => (req, res, next) => (featureOn(id, req.user) ? next() : res.status(404).json({ error: 'Not found' }));
const featuresFor = (u) => featuresLib.forUser(db().releases, isCreator(u), testOnly(u), isEarlyAccess(u), canReview(u));
// Switches (server/switches.js): a creator turns a part of Aduna off for everyone who is not an admin (/admin > Switches). Admins and creators are never closed out.
// switchClosed('payments', u) says whether it is closed for that person; switchOpen('payments') is a route guard that answers a closed person with a 503
// { code: 'feature_off' } and lets everyone else (and anyone not signed in: the route's own login check answers them) through.
const switchClosed = (id, u) => switchesLib.closed(db().switches, id, isAdmin(u));
const switchOpen = (id) => (req, res, next) => {
  const bearer = (req.headers.authorization || '').replace(/^Bearer /, '');
  const u = userFromToken(bearer || security.readSessionCookie(req.headers, secureReq(req)));
  if (u && switchClosed(id, u)) return res.status(503).json({ error: switchesLib.pausedMessage(id), code: 'feature_off', feature: id });
  next();
};
const CREATOR_BADGE = { id: 'creator', name: 'Founder', builtin: true, image: null, emoji: '', color: '' };
// The Artist badge: automatic once an artist's first item has been approved (db().artists[id].badge, see the artists block). The client draws it
// from /badges/artist.png as a mask in the surrounding text colour (`glyph`), so it is white on dark themes and dark on light ones.
const ARTIST_BADGE = { id: 'artist', name: 'Artist', glyph: 'artist', image: null, emoji: '', color: '' };
// Moderator badge: worn by anyone an admin made a moderator (u.moderator), gone when they are removed. Fixed picture in /badges, drawn through `src`
// like Founding Member. Admins and creators don't get it.
const MODERATOR_BADGE = { id: 'moderator', name: 'Moderator', src: '/badges/moderator.png', image: null, emoji: '', color: '' };
// Affiliate badge: worn by an approved affiliate (see the affiliates block), gone if their access is removed.
const AFFILIATE_BADGE = { id: 'affiliate', name: 'Affiliate', src: '/badges/affiliate.svg', image: null, emoji: '', color: '' };
// Every badge a person owns (the Creator badge, the Artist badge, ones a creator gave, event badges and shop badges).
function allBadgeViews(u) {
  const out = [];
  if (isCreator(u)) out.push(CREATOR_BADGE);
  if (!u.bot && artistsLib.isArtist(db().artists && db().artists[u.id])) out.push(ARTIST_BADGE); // an approved artist wears the Artist badge
  if (!u.bot && !u.deleted && !u.suspended && u.moderator && !isAdmin(u)) out.push(MODERATOR_BADGE);
  if (!u.bot && !u.deleted && !u.suspended && affiliateLib.isApproved(db().affiliates && db().affiliates[u.id])) out.push(AFFILIATE_BADGE);
  out.push(...foundingLib.badgeViews(u)); // Founding Member: one of the first 1,000 people to join (u.founding, set when the account is made)
  out.push(...supporterLib.badgeViews(u, supporterOpts(u))); // Spark, Plus or Premium, whichever is the highest they have
  for (const id of Array.isArray(u.badges) ? u.badges : []) {
    const b = db().badges && db().badges[id];
    if (b && b.kind !== 'frame' && b.kind !== 'stickers') out.push({ id: b.id, name: b.name, image: b.image || null, emoji: b.emoji || '', color: b.color || '#8c6b4f' }); // frames are worn around the avatar, not next to the name (see wornFrame); sticker packs are never worn
  }
  out.push(...credits.events.badgeViews(u)); // Trick or Treater, Santa's Helper (earned from the Halloween / Christmas events)
  out.push(...credits.shop.badgeViews(u));   // badges bought in the credits shop
  return out;
}
// A person can take badges off (Settings > Profile): u.hiddenBadges holds the ids they are not wearing. Everyone else only ever sees what is worn.
// At most MAX_WORN are worn at once; any beyond that stay owned but unworn, first come first served.
const MAX_WORN = 6;
const hiddenBadgeIds = (u) => new Set(Array.isArray(u.hiddenBadges) ? u.hiddenBadges : []);
function badgeViews(u) {
  const hide = hiddenBadgeIds(u), all = allBadgeViews(u);
  return (hide.size ? all.filter((b) => !hide.has(b.id)) : all).slice(0, MAX_WORN);
}
// What the owner sees in Settings: everything they own, each marked worn or not.
function ownedBadgeViews(u) {
  const worn = new Set(badgeViews(u).map((b) => b.id));
  return allBadgeViews(u).map((b) => ({ ...b, worn: worn.has(b.id) }));
}
// A profile frame (an artist's ring around the avatar) is bought like a badge (its id is in u.badges) and worn one at a time (u.frame).
// What everybody sees is the picture id of the worn frame, or null when none is worn or it is not valid any more.
const ownsBadge = (u, id) => Array.isArray(u.badges) && u.badges.includes(id);
function frameOf(id) { const b = id && db().badges && Object.prototype.hasOwnProperty.call(db().badges, id) ? db().badges[id] : null; return b && b.kind === 'frame' && b.image && artistsLib.listed(b) ? b : null; }
const wornFrame = (u) => { const b = u.frame && ownsBadge(u, u.frame) ? frameOf(u.frame) : null; return b ? b.image : null; };
// the frames a person owns, for Settings: each marked worn or not
const ownedFrameViews = (u) => (Array.isArray(u.badges) ? u.badges : []).map(frameOf).filter(Boolean).map((b) => ({ id: b.id, name: b.name, image: b.image, worn: u.frame === b.id && wornFrame(u) === b.image }));
// A username is taken when an account has it.
// `exceptId` is the person asking (their own names never clash with each other).
function usernameTaken(name, exceptId) {
  const l = String(name).toLowerCase();
  return Object.values(db().users).some((x) => x.id !== exceptId && String(x.username).toLowerCase() === l)
    // a name someone has applied with is held for them while the application waits for a decision
    || Object.values(db().applications || {}).some((a) => a.id !== exceptId && a.status === 'pending' && String(a.username).toLowerCase() === l)
    || botHoldLeft(l) > 0; // a name removed for botting stays held for a day
}
// An approved artist can switch on a link to their marketplace (their items in the shop) on their profile (Settings > Artist). null otherwise.
const artistShopOf = (u) => (u && !u.bot && u.showShop === true && artistsLib.isArtist(db().artists && db().artists[u.id]) ? u.id : null);
// The game someone is playing right now (server/activity.js). Memory only: it is not saved, and a restart simply forgets it.
const activities = new Map(); // userId -> { name, source, since, seen, changedAt }
const activityOf = (u) => activityLib.view(u, activityLib.current(activities, u.id, now()), isOnline(u.id) && u.status !== 'invisible');
// An account in its 3 days before deletion (u.pendingDelete = { at, due }) shows to everyone else as the same empty "Deleted user" the final deletion leaves.
// Written out in full, not built by publicUser, so nothing looked up by id (artist or affiliate badge, plan) can show through.
const hiddenProfile = (u) => ({
  id: u.id, creator: false, artistShop: null, activity: null, listed: false, badges: [], plus: false, frame: null, serverTag: null,
  username: 'deleted-' + u.id.slice(0, 8), displayName: 'Deleted user', bio: '', pronouns: '', games: [], song: null,
  avatarColor: '#8c6b4f', avatarEmoji: '', avatarLogo: false, links: [], usernameChangedAt: null, bannerColor: '#e3dccb',
  avatarImage: null, bannerImage: null, avatarAnim: null, bannerAnim: null, bannerBlur: false, accentColor: '#2a251e',
  nameFont: null, nameGradient: null, profileTheme: null, profileGradient: null, status: 'offline', publicKey: u.publicKey,
  dmPreview: true, createdAt: u.createdAt, bot: false,
});
function publicUser(u) {
  if (u.pendingDelete) return hiddenProfile(u);
  return {
    id: u.id,
    creator: isCreator(u),
    artistShop: artistShopOf(u), // the artist's id while they have the marketplace link switched on (Settings > Artist), else null: the profile shows "Marketplace"
    activity: activityOf(u), // { name, since, source } or null: "Playing ..." on the profile (hidden when the person turned it off, is offline or Invisible)
    listed: u.showActivity !== false, // false: the person turned the switch off, so the Who's On list (client/src/WhosOn.jsx) leaves them out entirely
    badges: badgeViews(u),
    plus: !u.bot && storagePlan.isSubscriber(u, now()), // has the paid storage plan (Aduna Plus): shows the Plus badge on the profile
    frame: wornFrame(u),
    serverTag: serverTagLib.wornView(u, db().servers), // { serverId, name, text, bg, frame, fg } or null: the server tag this person wears, shown beside their name
    username: u.username,
    displayName: u.displayName,
    bio: u.bio,
    pronouns: profileLib.pronounsView(u), // '' when not set
    games: profileLib.gamesView(u), // the favorite games shelf: up to 6 names
    song: profileLib.songView(u), // { id, title, mime } or null: plays (muted until the viewer unmutes) when the profile opens
    avatarColor: u.avatarColor,
    avatarEmoji: u.avatarEmoji,
    avatarLogo: !!u.avatarLogo,
    links: Array.isArray(u.links) ? u.links : [],
    usernameChangedAt: u.usernameChangedAt || null,
    bannerColor: u.bannerColor,
    avatarImage: u.avatarImage || null,
    bannerImage: u.bannerImage || null,
    avatarAnim: u.avatarAnim || null, // the animated copy (a GIF) of the picture above, shown only while hovered or on an open profile
    bannerAnim: u.bannerAnim || null,
    bannerBlur: !!u.bannerBlur, // "Blur my banner behind my profile": the banner is expanded, blurred and faded into the card theme (off by default)
    accentColor: u.accentColor,
    ...nameStyle.view(u), // nameFont and nameGradient: how the display name is drawn (null = the app's font / the plain colour)
    profileTheme: credits.pthemes.wornId(u), // a gradient profile theme (see profilethemes.js), or null
    profileGradient: credits.pthemes.customOf(u), // the colours and angle when that theme is the person's own custom gradient
    status: u.status === 'invisible' ? 'offline' : u.status, // other people never learn that someone chose Invisible (ownUser / selfView carry the real value)
    publicKey: u.publicKey,
    dmPreview: u.dmPreview !== false, // whether this person wants the text of a DM in their phone notifications (default on); friends' apps read it to decide whether to send a preview
    createdAt: u.createdAt,
    bot: !!u.bot, // a bot account (see the bots runtime block): shown with a BOT tag
  };
}

// What the signed-in person gets about themselves: the public profile plus their private email.
// Never use this for anything other people receive (user:update events, member lists, other people's profiles).
const selfView = (u) => ({ ...publicUser(u), status: u.status }); // the person's own copy keeps the real status (Invisible included)
const ownUser = (u) => ({ ...selfView(u), railLayout: Array.isArray(u.railLayout) ? u.railLayout : null, ownedBadges: ownedBadgeViews(u), ownedFrames: ownedFrameViews(u), tagChoices: serverTagLib.choicesFor(u, db().servers), email: u.email || null, emailVerified: !needsVerify(u), twoFactor: !!(u.totp && u.totp.enabled), developer: !!u.developer || isCreator(u), seasonTest: credits.events.testMode(u, isCreator(u)), recoveryKey: !!u.recovery, passkeyCount: (u.passkeys || []).length, emailRecovery: !!u.emailRecovery, emailRecoveryAvailable: emailRecoveryPossible(u), codeSent: !!(u.verify && u.verify.expires > now()), notifPrefs: cleanPrefs(u.notifPrefs), showActivity: u.showActivity !== false, lang: LANGS.includes(u.lang) ? u.lang : null, translateMessages: !!u.translateMessages, translateAvailable: translator.enabled, needsSetup: !!u.setupPending, reviewer: isReviewer(u), admin: isAdmin(u), features: featuresFor(u), artist: artistsLib.isArtist(db().artists && db().artists[u.id]), nameWarning: nameWarningView(u), modState: moderation.view(u, now()), canReview: canReview(u), terms: { version: terms.VERSION, needed: terms.needed(u) } });

// ---------- email verification ----------
// On when RESEND_API_KEY is set. An email is optional. An account that gives one (at sign-up or later) gets a 6-digit code by email and
// is locked out of everything except the verification endpoints until it enters it, and so is an account that changes its email.
// Accounts created before verification existed (no `emailVerified` flag) are asked at their next sign-in. An account with no email is
// never locked. Only a hash of the code is stored.
const CODE_TTL_MS = 15 * 60_000, CODE_COOLDOWN_MS = 60_000, CODE_MAX_TRIES = 5;
const needsVerify = (u) => mailer.enabled() && !!u.email && u.emailVerified !== true;
// Best-effort heads-up about a security change, only to an address that was verified. Never blocks or fails the request.
function notifyByEmail(u, subject, text) {
  if (!mailer.enabled() || u.emailVerified !== true || !u.email) return;
  mailer.sendSecurityNotice(u.email, subject, text).catch((e) => console.error('security notice failed:', e.message));
}
const codeHash = (uid, code) => crypto.createHash('sha256').update(uid + ':' + code).digest('hex');
const resends = new security.RateWindow(5, 3600_000); // emails per account per hour
async function issueCode(u) {
  const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
  u.verify = { hash: codeHash(u.id, code), expires: now() + CODE_TTL_MS, tries: 0, sentAt: now() };
  store.save();
  // If a VERIFIED account already owns this address, the mailbox gets a "you already have an account" notice instead of a code (the code
  // stored above is never sent, so nothing can be verified). Everything the caller sees is the same either way, which is what stops
  // sign-up and email change from revealing which addresses are registered. Notices are limited per address so this cannot be used to spam someone.
  if (emailClaimed(u.email, u.id)) {
    if (notices.allow(security.emailKey(u.email))) await mailer.sendAccountExists(u.email);
    return;
  }
  await mailer.sendVerificationCode(u.email, code, u.username);
}
const notices = new security.RateWindow(3, 3600_000); // "account already exists" emails per address per hour
const resetMails = new security.RateWindow(3, 3600_000); // password-reset links per account per hour
// Email addresses are unique among VERIFIED accounts (proved by receiving the code); an unverified claim blocks nobody, so nobody can squat on
// someone else's address. Without an email provider nothing can be verified, so then uniqueness is checked immediately (see emailTaken).
const emailClaimed = (email, exceptId) => {
  if (isCreatorEmail(email)) return false; // the creator address can back any number of accounts
  const key = security.emailKey(email);
  return Object.values(db().users).some((x) => x.id !== exceptId && x.emailVerified === true && x.email && security.emailKey(x.email) === key);
};
const emailTaken = (email, exceptId) => {
  if (isCreatorEmail(email)) return false;
  const key = security.emailKey(email);
  return Object.values(db().users).some((x) => x.id !== exceptId && x.email && security.emailKey(x.email) === key);
};

const convoKey = (a, b) => [a, b].sort().join(':');
// Tokens carry the account's tokenVersion, so "log out everywhere" (POST /api/me/logout-all) can revoke them all (see security.js).
const revokedTokens = new security.RevokedTokens(); // ids of tokens ended by a plain log out (POST /api/logout); saved with the rate limits, see LIMITERS
const sessions = security.createSessions({ jwt, getSecret: () => SECRET, revoked: revokedTokens });
const signToken = (u) => sessions.sign(u);
const userFromToken = (token) => sessions.user(token, (uid) => { const u = db().users[uid]; return u && !u.bot && !u.deleted && !u.suspended && !u.pendingDelete ? u : undefined; }); // a bot account has no password and no session, whatever token is presented; a suspended, deleted or waiting-to-be-deleted account is signed out everywhere

// The web app is logged in by an httpOnly cookie (see security.js). The token is still accepted in an Authorization header (older apps,
// the tests, scripts), and still returned in the JSON unless the caller sends "X-Session: cookie", which the web app always does:
// then no script ever sees it.
const TRUST_PROXY = process.env.TRUST_PROXY !== '0';
const secureReq = (req) => security.isSecure(req.headers, req.socket && req.socket.encrypted, TRUST_PROXY);
// Accounts made before the device checks have no ids. Signing in, or opening Aduna while signed in (POST /api/me/device), fills in whatever
// is missing. An id that is already stored stays: it says where the account was made.
function noteDevice(req, res, u) {
  let changed = false;
  if (!u.deviceKey) {
    let deviceToken = security.readDeviceCookie(req.headers, secureReq(req));
    if (!deviceToken) { deviceToken = security.newDeviceToken(); res.append('Set-Cookie', security.deviceCookie(deviceToken, { secure: secureReq(req) })); }
    u.deviceKey = security.deviceKey(deviceToken);
    changed = true;
  }
  const appId = u.appDeviceKey ? '' : security.readAppDeviceId(req.body?.deviceId);
  if (appId) { u.appDeviceKey = security.appDeviceKey(appId); changed = true; }
  if (changed) store.save();
}
function startSession(req, res, u) {
  noteDevice(req, res, u);
  const token = signToken(u);
  res.append('Set-Cookie', security.sessionCookie(token, { secure: secureReq(req) }));
  return req.get('x-session') === 'cookie' ? undefined : token;
}

// What one member gets: channels they cannot see are left out, along with events pointing at them.
function scopeView(s, view, uid) {
  const channels = s.channels.filter((c) => chanPerms.canView(s, c, uid));
  if (channels.length === s.channels.length) return view;
  const seen = new Set(channels.map((c) => c.id));
  const gatherings = (view.gatherings || []).map((g) => (g.channelId && !seen.has(g.channelId) ? { ...g, channelId: null } : g));
  return { ...view, channels, gatherings };
}
const serverView = (s, uid) => scopeView(s, fullServerView(s), uid);

// Sends the server to its members and brings their rooms in line with who may see what. Returns `viewer`'s copy.
function broadcastServer(s, viewer) {
  syncAccess(s);
  const full = fullServerView(s);
  if (!chanPerms.restrictsView(s)) io.to('server:' + s.id).emit('server:update', full);
  else for (const uid of s.members) if (isOnline(uid)) io.to('user:' + uid).emit('server:update', scopeView(s, full, uid));
  return scopeView(s, full, viewer);
}

function fullServerView(s) {
  return {
    id: s.id,
    name: s.name,
    ownerId: s.ownerId,
    coOwners: s.coOwners || [], // members the owner named to share the running of the server
    inviteCode: s.inviteCode,
    iconImage: s.iconImage || null,
    bannerImage: s.bannerImage || null,
    iconAnim: s.iconAnim || null, // animated copies (GIFs) of the two pictures above
    bannerAnim: s.bannerAnim || null,
    theme: s.theme || null, // { dark, bg, accent } or null: members see the app fade to it on this server
    categories: s.categories || [],
    visibility: s.visibility || null, // null = not published (the invite code still works, same as unlisted)
    description: s.description || '',
    tags: s.tags || [],
    serverTag: serverTagLib.view(s), // { text, bg, frame, fg } or null: the 4-character tag members can wear (Server settings > Server tag)
    boost: boostsLib.view(s, now()), // { level, boosters: [{ userId, level, endsAt }] }: what the server gets and who has a boost running
    roles: s.roles || [],
    everyone: s.everyone || [],
    memberRoles: s.memberRoles || {},
    ...soundboardLib.view(s), // soundboard: { enabled, who, roles } and sounds: [{ id, name, emoji }]
    ...gatheringsLib.view(s, now()), // events: gatherings: [{ id, title, desc, startsAt, endsAt, channelId, by, yes: [userId], maybe: [userId] }], soonest first
    onboarding: s.onboarding || null,
    lounge: s.lounge || null, // the info page (server/lounge.js); while lounge.enabled is off the app only shows it to people who manage the server
    bots: (s.installedBots || []).map((i) => { const bt = db().bots[i.botId]; return { botId: i.botId, userId: i.userId, channels: Array.isArray(i.channels) ? i.channels : null, prefix: (bt && bt.prefix) || botsLib.DEFAULT_PREFIX, commands: bt && Array.isArray(bt.commands) ? bt.commands : [] }; }), // prefix + commands feed the chat box popup
    channels: s.channels,
    members: s.members.map((m) => db().users[m]).filter((u) => u && !u.pendingDelete).map(publicUser),
  };
}

const online = new Map(); // userId -> socket count
const isOnline = (uid) => (online.get(uid) || 0) > 0;

// ---------- app ----------
const app = express();
// Express 4 does not catch rejected promises from async handlers; this passes them to the error handler.
const ah = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
// A few older async routes are not wrapped in ah(): without this, one throw in them ends the whole process.
process.on('unhandledRejection', (err) => console.error('unhandled rejection', err));
// Behind Render's (or any) reverse proxy, req.ip must be the visitor, not the proxy, or rate limits would be shared by everyone.
if (TRUST_PROXY) app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(security.securityHeaders()); // CSP, clickjacking, nosniff, referrer, permissions, HSTS over HTTPS (see security.js)
app.use('/api', security.csrfGuard()); // a request from another site that carries the login cookie is refused (see security.js)
app.get('/healthz', (_req, res) => { res.set({ 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' }); res.type('text').send('ok'); }); // for Render's health check; the apps' "waiting for the server" screen polls it, so it allows any origin

// ----- IP bans (server/moderation.js; the creator manages the list on the /admin page) -----
// A banned address gets a plain 403 on every page and API call, and cannot open a live connection. The list lives in meta "ipbans" and is loaded in start().
// Nothing here knows who anybody is: Aduna does not keep an address per account, so a ban is typed in by hand (from the host's logs, say).
// IP_BAN=off turns the check off: the way back in if a mistake ever blocks everybody.
const ipBans = moderation.createIpBans();
const ipBanOn = () => !['off', '0', 'false', 'no'].includes(String(process.env.IP_BAN || '').trim().toLowerCase());
// the address Express would call req.ip for this socket: behind the one trusted proxy it is the last X-Forwarded-For entry
const socketIp = (socket) => {
  const fwd = String(socket.handshake.headers['x-forwarded-for'] || '').split(',').map((s) => s.trim()).filter(Boolean);
  return TRUST_PROXY && fwd.length ? fwd[fwd.length - 1] : socket.handshake.address;
};
app.use((req, res, next) => {
  if (!ipBanOn() || !ipBans.matches(req.ip, Date.now())) return next();
  if (req.originalUrl.startsWith('/api')) return res.status(403).json({ error: 'This connection has been blocked.', code: 'ip_banned' });
  res.status(403).type('text').send('This connection has been blocked.');
});
let ipBanChain = Promise.resolve();
const saveIpBans = () => { // one write at a time, so two changes never overwrite each other
  ipBanChain = ipBanChain.then(() => store.setMeta('ipbans', JSON.stringify(ipBans.snapshot()))).catch((e) => console.error('Could not save the IP bans:', e.message));
  return ipBanChain;
};

// Android app updates: the app asks which build is newest. Source, in order: updates/latest.json on this site (like the desktop feed), else android-latest.json in the DOWNLOAD_BASE_URL bucket (written by ZipPush), else the latest GitHub Release of GITHUB_REPO (the Android workflow
// publishes one per build, tag android-<versionCode>, with the .apk attached; the repo must be public), or set
// APP_LATEST_VERSION_CODE + APP_APK_URL (+ APP_LATEST_VERSION_NAME) by hand. Cached for 10 minutes.
let appVersionCache = { at: 0, data: null };
// The Android feed, same idea as the desktop's updates/latest.yml: client/public/updates/latest.json = { "versionCode": 12, "versionName": "1.0.12", "file": "Aduna.apk" }.
// The file is looked up in DOWNLOAD_BASE_URL when that is set, else next to the feed in /updates/. Returns { versionCode, versionName, url } or null.
const apkFeedEntry = (j, req) => {
  const code = Number(j && j.versionCode);
  const file = String((j && j.file) || 'Aduna.apk');
  if (!(code > 0) || !/^[\w.-]+\.apk$/i.test(file)) return null;
  const base = String(process.env.DOWNLOAD_BASE_URL || '').trim().replace(/\/+$/, '');
  const origin = `${req.protocol}://${req.get('host')}`;
  // An APK that ships with the site (build-apk.bat copies it into client/public/updates) wins over the bucket, so ONE deploy updates the site and the app.
  // With neither, offer nothing: the phone would be sent the app's home page (the catch-all route) and fail with "problem parsing the package".
  const onSite = fs.existsSync(path.join(__dirname, '..', 'client', 'dist', 'updates', file));
  if (!onSite && !base) return null;
  return { versionCode: code, versionName: String((j && j.versionName) || ''), url: onSite ? `${origin}/updates/${file}` : `${base}/${file}` };
};
const readApkFeed = (req) => {
  try { return apkFeedEntry(JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'client', 'dist', 'updates', 'latest.json'), 'utf8')), req); } catch { return null; }
};
app.get('/updates/latest.json', (req, res) => { // what the phone app reads; no login, never cached
  const e = readApkFeed(req);
  if (!e) return res.status(404).json({ error: 'No update available' });
  res.set('Cache-Control', 'no-cache').json(e);
});
// Which build of the SITE is running: a hash of the built index.html (its script names change with every code change). The page asks now and then and
// offers a reload when the answer differs from the one it loaded with, so phones and open tabs notice a deploy without anyone sending a link.
const BUILD_ID = (() => { try { return require('crypto').createHash('sha1').update(fs.readFileSync(path.join(__dirname, '..', 'client', 'dist', 'index.html'))).digest('hex').slice(0, 12); } catch { return 'dev'; } })();
app.get('/api/build', (_req, res) => res.set('Cache-Control', 'no-store').json({ build: BUILD_ID }));
// The home page's member goal ("412 of 1,000"). No login, so it only ever returns two numbers. It counts people: bots and deleted accounts are left out.
// Counting walks every user, so the answer is reused for 30 seconds however many visitors ask. MEMBER_GOAL sets the target (default 1000).
// Registered before the /api no-store rule below, so the short public cache header on this one answer is kept.
let memberCountCache = { at: 0, count: 0 };
app.get('/api/public/members', (_req, res) => {
  const t = Date.now();
  if (t - memberCountCache.at >= 30_000) memberCountCache = { at: t, count: Object.values(db().users).filter((u) => !u.bot && !u.deleted).length };
  const goal = parseInt(process.env.MEMBER_GOAL, 10);
  res.set('Cache-Control', 'public, max-age=30').json({ count: memberCountCache.count, goal: goal > 0 ? goal : 1000 });
});
app.get('/api/app-version', ah(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const local = readApkFeed(req); // updates/latest.json on this site wins over every other source
  if (local) return res.json(local);
  const dl = String(process.env.DOWNLOAD_BASE_URL || '').trim().replace(/\/+$/, '');
  if (dl) { // ZipPush uploads Aduna.apk and android-latest.json to the downloads bucket
    if (Date.now() - appVersionCache.at < 5 * 60 * 1000 && appVersionCache.data) return res.json(appVersionCache.data);
    let data = { versionCode: 0 };
    try {
      const r = await fetch(`${dl}/android-latest.json`, { signal: AbortSignal.timeout(8000) });
      if (r.ok) {
        const j = await r.json();
        const code = Number(j.versionCode);
        const file = String(j.file || 'Aduna.apk');
        if (code > 0 && /^[\w.-]+\.apk$/i.test(file)) data = { versionCode: code, versionName: String(j.versionName || ''), url: `${dl}/${file}` };
      }
    } catch { /* bucket unreachable: no update offered */ }
    if (data.versionCode > 0) { appVersionCache = { at: Date.now(), data }; return res.json(data); }
  }
  if (process.env.APP_LATEST_VERSION_CODE && process.env.APP_APK_URL) {
    return res.json({ versionCode: Number(process.env.APP_LATEST_VERSION_CODE) || 0, versionName: process.env.APP_LATEST_VERSION_NAME || '', url: process.env.APP_APK_URL });
  }
  const repo = String(process.env.GITHUB_REPO || '').trim();
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) return res.json({ versionCode: 0 });
  if (Date.now() - appVersionCache.at < 10 * 60 * 1000 && appVersionCache.data) return res.json(appVersionCache.data);
  let data = { versionCode: 0 };
  try {
    const r = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'aduna-server' }, signal: AbortSignal.timeout(8000) });
    if (r.ok) {
      const rel = await r.json();
      const code = Number(String(rel.tag_name || '').replace(/^\D+/, ''));
      const apk = (rel.assets || []).find((a) => /\.apk$/i.test(a.name || ''));
      if (code > 0 && apk?.browser_download_url) data = { versionCode: code, versionName: `1.0.${code}`, url: apk.browser_download_url };
    }
  } catch { /* GitHub unreachable: keep the empty answer, the app just shows nothing */ }
  appVersionCache = { at: Date.now(), data };
  res.json(data);
}));
app.get('/api/auth-options', (_req, res) => res.json({ emailRecovery: mailer.enabled(), adunaServer: !!defaultServer(), applyToJoin: applicationsOn(), google: !!googlelogin.settings(), turnstile: turnstile.enabled() ? turnstile.siteKey() : '' })); // sign-up screen: can email recovery be offered (needs a mail provider)? does joining need an application? is "Continue with Google" set up?

// Sign-up, step 1 (design your profile): nobody is signed in yet, so the free profile themes are served here, and the username box can ask
// whether a name is free while the person types. Usernames are public anyway (register answers 409 for a taken one); the limit keeps it from being a scraper.
const nameChecks = new security.RateWindow(60, 60_000); // checks per address per minute
app.get('/api/signup-themes', (_req, res) => res.json({ themes: credits.pthemes.view({}) }));
app.get('/api/username-available', (req, res) => {
  if (!nameChecks.allow(req.ip)) return res.status(429).json({ error: 'Slow down' });
  const name = String(req.query.u ?? '').trim().replace(/^@/, '');
  if (!/^[a-zA-Z0-9_]{3,20}$/.test(name)) return res.json({ ok: false, reason: 'format' });
  res.json({ ok: !usernameTaken(name) });
});
// Stripe signs the exact bytes it sends, so the credits webhook keeps the raw body next to the parsed one.
// Incoming webhooks (/api/hooks/...) read their own body, with its own size limit (see "webhooks" below): GitHub's events can be bigger than 64 KB.
const jsonBody = express.json({ limit: '64kb', verify: (req, _res, buf) => { if (req.originalUrl.startsWith('/api/credits/webhook')) req.rawBody = buf; } });
app.use((req, res, next) => (req.originalUrl.startsWith('/api/hooks/') ? next() : jsonBody(req, res, next)));
// An object with its own toString or valueOf key makes String(value) throw, which turns plain bad input into a 500 (and ends an async handler without an answer).
// No page sends one, so a JSON body that has such a key anywhere, or is nested absurdly deep, is refused before any route sees it.
function hasPrimitiveKey(v, depth = 0) {
  if (!v || typeof v !== 'object') return false;
  if (depth > 20) return true;
  if (Array.isArray(v)) return v.some((x) => hasPrimitiveKey(x, depth + 1));
  return Object.keys(v).some((k) => k === 'toString' || k === 'valueOf' || hasPrimitiveKey(v[k], depth + 1));
}
app.use((req, res, next) => (hasPrimitiveKey(req.body) ? res.status(400).json({ error: 'Bad request' }) : next()));

// API answers can hold private data (balances, email): browsers and proxies must not keep them.
// Images and files set their own caching below, which overrides this.
app.use('/api', (_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

// naive per-IP rate limit for auth endpoints
const AUTH_PER_MINUTE = posNum(process.env.AUTH_PER_MINUTE, 20); // the tests create many accounts from one address and raise this
const authHits = new security.RateWindow(AUTH_PER_MINUTE, 60_000);
function authLimiter(req, res, next) {
  if (!authHits.allow(req.ip)) return res.status(429).json({ error: 'Too many attempts, try again in a minute' });
  next();
}

function authAny(req, res, next) { // signed in, verified or not: only for the email-verification routes
  const bearer = (req.headers.authorization || '').replace(/^Bearer /, '');
  const u = userFromToken(bearer || security.readSessionCookie(req.headers, secureReq(req)));
  if (!u) return res.status(401).json({ error: 'Unauthorized' });
  req.user = u;
  next();
}
function auth(req, res, next) {
  authAny(req, res, () => {
    if (needsVerify(req.user)) return res.status(403).json({ error: 'Verify your email address first', code: 'email_unverified' });
    next();
  });
}

// ---------- account recovery key ----------
// The browser makes a recovery key (client/src/crypto.js): the identity key wrapped by it (`blob`, opaque to us) and a 256-bit proof `auth` derived
// from the same key. We keep the blob and only a SHA-256 of the proof, so nothing we store can open the blob or pass as the proof. The key
// has 160 random bits, which is why a fast hash is enough here (a password would need a slow one).
const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const RECOVERY_AUTH = /^[A-Za-z0-9+/]{43}=?$/; // 32 bytes in base64
function recoveryRecord(r) {
  if (!r || typeof r !== 'object' || !validKeyBlob(r.blob) || typeof r.auth !== 'string' || !RECOVERY_AUTH.test(r.auth)) return null;
  return { blob: { salt: r.blob.salt, iv: r.blob.iv, data: r.blob.data }, verifier: sha256(r.auth), createdAt: now() };
}
// Asking to reset must not reveal whether a name has a recovery key (or exists): unknown names and accounts without a key get a decoy blob
// of the same shape, derived from the server secret so the same name always gets the same one. Opening it fails on the device, like a wrong key.
function decoyRecoveryBlob(username) {
  const mac = (i) => crypto.createHmac('sha256', String(SECRET)).update(`recovery-decoy:${i}:${String(username).toLowerCase()}`).digest();
  const bytes = Buffer.concat([mac(0), mac(1), mac(2), mac(3), mac(4), mac(5), mac(6), mac(7)]); // 256 bytes
  return { salt: bytes.subarray(0, 16).toString('base64'), iv: bytes.subarray(16, 28).toString('base64'), data: bytes.subarray(28, 220).toString('base64') };
}
const validKeyBlob = (b) => b && typeof b === 'object' && ['salt', 'iv', 'data'].every((k) => typeof b[k] === 'string' && b[k].length < 4000);

const LANGS = ['en', 'fr', 'es', 'de', 'ru', 'zh']; // languages the app can be shown in (client/src/i18n.js has the words)
const cleanLang = (v) => (LANGS.includes(v) ? v : 'en');

function defaultServer() {
  const code = String(process.env.DEFAULT_SERVER_INVITE ?? 'aduna').trim().toLowerCase();
  if (!code || code === 'off') return null;
  const all = Object.values(db().servers);
  return all.find((x) => x.inviteCode === code) || all.find((x) => String(x.name).trim().toLowerCase() === 'aduna') || null;
}

const signups = new security.RateWindow(posNum(process.env.SIGNUPS_PER_HOUR, 10), 3600_000); // new accounts per address per hour
const loginGuard = new security.LoginGuard();
// Invite codes can be guessed one lookup at a time, and a custom code (Server settings) can be short. So looking one up is limited per address, signed in
// or not: GET /api/invites/:code and POST /api/servers/join share the count. Saved across restarts with the other limits (see LIMITERS).
// The 403 for a private server and the 404 for a missing one stay different on purpose (people are told why an invite does not work); this limit is what makes guessing impractical.
const inviteLookups = new security.RateWindow(posNum(process.env.INVITE_LOOKUPS_PER_15MIN, 30), 15 * 60_000);
function inviteLimiter(req, res, next) {
  if (!inviteLookups.allow(req.ip)) { res.set('Retry-After', '900'); return res.status(429).json({ error: 'Too many invite lookups from this connection. Try again in a few minutes.' }); }
  next();
}

// ----- accounts per browser -----
// "A person" is a browser: the first sign-up sets a device cookie (security.js), and accounts and pending applications keep a hash of it.
// The Android and desktop apps also send an id read from the device (appDeviceKey in security.js); that counts too, so clearing cookies
// inside an app does not help.
// There is no limit by default. MAX_ACCOUNTS_PER_PERSON, when set, is how many may exist for one hash. Deleted accounts and denied applications do
// not count, so a person can delete their account and make another. Creator addresses are exempt. Clearing cookies gets round it; the per-address
// hourly limit and Turnstile apply either way.
// Any number of accounts can share a browser or app device, but the ones made within BOT_PAIR_MS of each other are flagged on the botting check,
// where an admin can delete them (see "botting check" below); ones made less than BOT_AUTO_MS apart are deleted on their own (see "auto delete" below).
// Deleting for botting keeps the usernames held for BOT_HOLD_MS: nobody can take
// them, and signing in with one says why it is gone. After that the names are free.
const MAX_ACCOUNTS_PER_PERSON = posNum(process.env.MAX_ACCOUNTS_PER_PERSON, Infinity);
const BOT_PAIR_MS = 60_000, BOT_HOLD_MS = 86400_000;
const accountsOnDevice = (key, appKey) => {
  const same = (x) => x.deviceKey === key || (appKey && x.appDeviceKey === appKey); // the browser cookie, or the id an app read from the device
  return Object.values(db().users).filter((u) => same(u) && !u.bot && !u.deleted).length +
    Object.values(db().applications || {}).filter((a) => same(a) && a.status === 'pending').length;
};
// milliseconds a username removed for botting is still held, 0 when it is not held (or the hold is over)
function botHoldLeft(name) {
  const l = String(name).trim().toLowerCase();
  if (!l) return 0;
  const t = now();
  let left = 0;
  for (const x of Object.values(db().users)) if (x.bottingHold && x.bottingHold.name === l && x.bottingHold.until > t) left = Math.max(left, x.bottingHold.until - t);
  return left;
}
const BOT_DELETED_MSG = (left) => `These accounts looked like botting, so they were deleted. The username can be used again in about ${left > 5400_000 ? Math.ceil(left / 3600_000) + ' hours' : left > 90_000 ? Math.ceil(left / 60_000) + ' minutes' : 'a minute'}.`;

// ----- auto delete for botting -----
// Two sign-ups from one browser or app device less than BOT_AUTO_MS apart are a script, not a person. When the second one arrives, the account made
// moments ago on that device is deleted (the same deletion as the botting check's button, with the username held for a day) and the new sign-up is
// refused, so no second account is made either. Creators, admins, moderators and the owner of the official server are never deleted, and their
// sign-ups always go through. A sign-up with the same username as the one just made is a double click, not a second account, and is left alone.
// BOT_AUTO_DELETE=off turns it off. It is off in tests unless a test sets BOT_AUTO_DELETE=on.
const BOT_AUTO_MS = 10_000;
const BOT_SIGNUP_MSG = 'Accounts made this fast from one device look like botting, so they were deleted. Wait a minute and sign up once.';
function botAutoDeleteOn() {
  const v = String(process.env.BOT_AUTO_DELETE ?? '').trim().toLowerCase();
  return v ? v !== 'off' && v !== '0' && v !== 'false' : process.env.NODE_ENV !== 'test';
}
async function catchBotSignup(devKey, appKey, username, email) {
  if (!botAutoDeleteOn() || isCreatorEmail(email) || ADMINS.has(String(username).toLowerCase())) return false;
  const t = now(), dflt = defaultServer();
  const exempt = (u) => isAdmin(u) || isCreatorEmail(u.email) || !!u.moderator || !!(dflt && dflt.ownerId === u.id);
  const victims = Object.values(db().users).filter((u) => !u.bot && !u.deleted && u.createdAt && t - u.createdAt <= BOT_AUTO_MS && u.createdAt <= t
    && (u.deviceKey === devKey || (appKey && u.appDeviceKey === appKey)) && String(u.username).toLowerCase() !== String(username).toLowerCase() && !exempt(u));
  if (!victims.length) return false;
  const names = victims.map((u) => u.username);
  const until = t + BOT_HOLD_MS;
  for (const v of victims) await deleteAccount(v, { purge: true, botHold: until });
  store.save();
  adminLogAdd({ username: 'auto' }, 'auto delete for botting', names.join(', ').slice(0, 80), `${names.length} account${names.length === 1 ? '' : 's'} made less than ${BOT_AUTO_MS / 1000} seconds before another sign-up from the same browser or device`);
  return true;
}
const ACCOUNT_LIMIT_MSG = MAX_ACCOUNTS_PER_PERSON === 1
  ? 'You already have an account on this device. Log in to it instead.'
  : `You already have ${MAX_ACCOUNTS_PER_PERSON} accounts on this device. Log in to one of them instead.`;

// ----- rate limits survive restarts -----
// The limits and the login lockout used to live only in memory, so every restart or redeploy (Render does both on its own) wiped them. The
// five that guard accounts are now saved, sealed, in the meta table: shortly after they change (at most one write every 5 s), and once more
// when the server is told to shut down. At startup the saved state is loaded and anything past its window is dropped. One instance only: two
// running at once would each keep their own counts and overwrite each other's saved copy. The upload/GIF limits stay in memory on purpose
// (short per-user limits, not a security boundary).
// (the list of logged-out token ids rides along: it is the same kind of small state that must not vanish on a redeploy)
const LIMITERS = { authHits, signups, loginGuard, resends, notices, resetMails, inviteLookups, revokedTokens };
let limitsSaved = '';
async function saveLimits() {
  const now = Date.now();
  const json = JSON.stringify(Object.fromEntries(Object.entries(LIMITERS).map(([k, l]) => [k, l.dump(now)])));
  if (json === limitsSaved) return;
  await store.setMeta('ratelimits', json);
  limitsSaved = json;
}
let limitsTimer = null;
function saveLimitsSoon() {
  if (limitsTimer) return;
  limitsTimer = setTimeout(() => { limitsTimer = null; saveLimits().catch((e) => console.error('Could not save rate limits:', e.message)); }, 5000);
  limitsTimer.unref();
}
async function loadLimits() {
  try {
    const raw = await store.getMeta('ratelimits');
    if (raw) { const data = JSON.parse(raw); for (const [k, l] of Object.entries(LIMITERS)) l.restore(data[k]); }
  } catch (e) { console.error('Could not load rate limits (starting empty):', e.message); }
  for (const l of Object.values(LIMITERS)) l.onChange = saveLimitsSoon;
}
const DUMMY_HASH = bcrypt.hashSync('aduna-not-a-real-password', 10); // so a wrong username takes as long as a wrong password

// ----- applying to join -----
// With APPLY_TO_JOIN on (off by default now; set APPLY_TO_JOIN=on to require applications), sign-up does not make an account. It files an application
// (db().applications) holding everything the account will need: username, email, a hashed password, the encryption keys the browser made, the
// recovery choices, the profile design, and what the person wrote (a reason and where they heard of Aduna). An admin or creator reviews it on the
// /admin page: approving makes the account exactly as sign-up used to, denying keeps a short note the applicant sees when they try to log in.
// Creator email addresses skip this (someone has to be able to get in first and review the rest). Tests run with it off unless they ask for it.
// An application is { id, status: 'pending' | 'denied', username, email, passHash, publicKey, encPrivKey, recovery?, emailRecovery?, lang, setup,
// design: { displayName, avatarColor, avatarLogo, profileTheme }, reason, source, createdAt, decidedAt?, decidedBy?, note? }.
const applicationsOn = () => {
  const v = String(process.env.APPLY_TO_JOIN ?? '').trim().toLowerCase();
  // Open sign-up is the default now: no application, no "why do you want to join". Set APPLY_TO_JOIN=on to bring applications back.
  return v ? !['off', '0', 'false', 'no'].includes(v) : false;
};
const REASON_MIN = 20, REASON_MAX = 1000, SOURCE_MAX = 200, MAX_PENDING_APPS = posNum(process.env.MAX_PENDING_APPLICATIONS, 500);
const DENIED_KEEP_MS = 30 * 24 * 3600_000; // a denial is remembered (so the person can be told) for 30 days
const appList = () => Object.values(db().applications || {});
const pendingApps = () => appList().filter((a) => a.status === 'pending');
// the newest application for a name, which is what that person's login attempt is about
const appByName = (name) => appList().filter((a) => String(a.username).toLowerCase() === String(name).toLowerCase()).sort((a, b) => b.createdAt - a.createdAt)[0] || null;
const AVATAR_HUES = ['#8c6b4f', '#b4553d', '#5f7a55', '#a67c1f', '#4b6a88', '#7a5a7d', '#2a251e'];

// The account record for a new person: used by sign-up (directly) and by approving an application. `f` carries what the person gave.
function newUserFromSignup(f) {
  return {
    id: store.id(),
    username: f.username,
    passHash: f.passHash,
    displayName: f.username,
    email: f.email, // private: never part of publicUser(); stored encrypted like every other record
    bio: '',
    avatarColor: AVATAR_HUES[Math.floor(Math.random() * AVATAR_HUES.length)],
    avatarEmoji: '',
    bannerColor: '#e3dccb',
    accentColor: '#2a251e',
    status: 'online',
    publicKey: f.publicKey,
    encPrivKey: f.encPrivKey,
    ...(f.recovery ? { recovery: f.recovery } : {}),
    ...(f.deviceKey ? { deviceKey: f.deviceKey } : {}), // hash of the browser's device cookie: only used to count accounts per person
    ...(f.appDeviceKey ? { appDeviceKey: f.appDeviceKey } : {}), // hash of the id the Android or desktop app sent: counted the same way
    ...(f.emailRecovery === true && mailer.enabled() ? { emailRecovery: true } : {}), // chosen at sign-up; only takes effect once the address is verified (emailRecoveryPossible)
    // Signed up with Google: Google already proved the address, so there is no emailed code, and the creator address works with no mail provider.
    ...(f.googleSub ? { googleSub: f.googleSub, emailVerified: true, ...(isCreatorEmail(f.email) ? { developer: { at: now() } } : {}) } : {}),
    lang: cleanLang(f.lang),
    ...(f.terms ? { termsAccepted: f.terms } : {}), // the Terms of Service version they ticked at sign-up (see terms.js); without it the agree screen shows on first open
    // The app's sign-up sends setup:true: the person then picks a language and whether to join the Aduna server on the setup screen
    // (POST /api/me/setup). Other callers keep the old behaviour of joining it straight away.
    ...(f.setup === true ? { setupPending: true, joinAduna: false } : {}),
    ...foundingLib.claimFor(db().users), // one of the first 1,000 people: gets a number (u.founding) and the Founding Member badge
    createdAt: now(),
  };
}

app.post('/api/register', authLimiter, async (req, res) => {
  const { username, password, publicKey, encPrivKey } = req.body || {};
  // Signing up with Google: the page sends the secret id of its finished Google sign-in. The address then comes from Google (verified), never from the form.
  const gid = typeof req.body?.google === 'string' ? req.body.google : '';
  const g = gid ? googleLogins.get(gid) : null;
  if (gid && !(g && g.status === 'ready' && g.profile)) return res.status(410).json({ error: 'That Google sign-in expired. Start again with Google.', code: 'google_expired' });
  if (!/^[a-zA-Z0-9_]{3,20}$/.test(username || '')) return res.status(400).json({ error: 'Username must be 3-20 letters, numbers or underscores' });
  const badName = appropriate.problem(username, 'username') || appropriate.problem(req.body?.design?.displayName, 'displayName');
  if (badName) return res.status(400).json({ error: badName });
  const typedEmail = typeof req.body?.email === 'string' ? req.body.email.trim() : '';
  const email = g ? g.profile.email : typedEmail ? security.cleanEmail(typedEmail) : null;
  if (typedEmail && !email) return res.status(400).json({ error: 'Enter a valid email address' });
  if (typeof password !== 'string' || password.length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters' });
  const weak = process.env.NODE_ENV === 'test' ? null : security.weakPassword(password, { username, email: email || '' });
  if (weak) return res.status(400).json({ error: weak });
  if (typeof publicKey !== 'string' || publicKey.length > 2000) return res.status(400).json({ error: 'Missing public key' });
  if (!validKeyBlob(encPrivKey)) return res.status(400).json({ error: 'Missing key backup' });
  const recovery = req.body?.recovery == null ? null : recoveryRecord(req.body.recovery);
  if (req.body?.recovery != null && !recovery) return res.status(400).json({ error: 'Bad recovery key backup' });
  const applying = applicationsOn() && !isCreatorEmail(email);
  const agreed = req.body?.acceptTerms === true && req.body?.over13 === true ? terms.stamp(now()) : null; // the sign-up page sends both ticks
  const reason = clip(req.body?.reason, REASON_MAX).trim();
  if (applying && reason.length < REASON_MIN) return res.status(400).json({ error: `Tell us why you want to join (at least ${REASON_MIN} characters)` });
  if (usernameTaken(username)) return res.status(409).json({ error: 'Username already taken' });
  // With email verification on, a taken address is NOT reported here (that would reveal who is registered): the account is created unverified
  // and uniqueness is decided when the address is verified. With it off nothing can be verified, so the check has to happen now.
  if (g) { // Google already vouched for the address: an account that has this Google identity or verified address means "log in", except for the creator address, which can back any number
    if (googleAccounts(g.profile).length && !isCreatorEmail(email)) return res.status(409).json({ error: 'This Google account already has an Aduna account. Log in with Google instead.', code: 'google_has_account' });
  } else if (email && !mailer.enabled() && emailTaken(email)) return res.status(409).json({ error: 'An account with this email already exists' });
  if (!g) {
    const human = await turnstile.verify(req.body?.turnstile, req.ip);
    if (!human.ok) { console.warn('sign-up check failed:', human.reason); return res.status(400).json({ error: 'We could not confirm you are a person. Try again.', code: 'turnstile_failed' }); }
  }
  // The optional MAX_ACCOUNTS_PER_PERSON limit per browser (see above). A browser with no device cookie yet gets one now.
  const secure = secureReq(req);
  let deviceToken = security.readDeviceCookie(req.headers, secure);
  if (!deviceToken) { deviceToken = security.newDeviceToken(); res.append('Set-Cookie', security.deviceCookie(deviceToken, { secure })); }
  const devKey = security.deviceKey(deviceToken);
  const appId = security.readAppDeviceId(req.body?.deviceId);
  const appKey = appId ? security.appDeviceKey(appId) : '';
  const overLimit = () => !isCreatorEmail(email) && accountsOnDevice(devKey, appKey) >= MAX_ACCOUNTS_PER_PERSON;
  if (overLimit()) return res.status(403).json({ error: ACCOUNT_LIMIT_MSG, code: 'account_limit' });
  if (!isCreatorEmail(email) && !signups.allow(req.ip)) return res.status(429).json({ error: 'Too many accounts were created from this connection. Try again later.' });

  if (applying) {
    const key = email && security.emailKey(email);
    if (key && pendingApps().some((a) => a.email && security.emailKey(a.email) === key)) return res.status(409).json({ error: 'An application with this email is already waiting for review' });
    if (pendingApps().length >= MAX_PENDING_APPS) return res.status(503).json({ error: 'We have a lot of applications waiting right now. Please try again later.' });
    if (g) googleLogins.consume(gid); // used once, before the slow password hash, so two quick submits cannot both make an account
    const d = req.body?.design && typeof req.body.design === 'object' ? req.body.design : {};
    const a = {
      id: store.id(), status: 'pending', username, email, deviceKey: devKey, ...(appKey ? { appDeviceKey: appKey } : {}),
      ...(g ? { googleSub: g.profile.sub } : {}), // approving it makes an account that is already verified, and linked to this Google identity
      passHash: await bcrypt.hash(password, 10), publicKey, encPrivKey,
      ...(recovery ? { recovery } : {}),
      ...(req.body?.emailRecovery === true ? { emailRecovery: true } : {}),
      lang: cleanLang(req.body?.lang), setup: req.body?.setup === true,
      ...(agreed ? { terms: agreed } : {}),
      design: {
        displayName: clip(d.displayName, 32).trim(),
        avatarColor: AVATAR_HUES.includes(d.avatarColor) ? d.avatarColor : '',
        avatarLogo: d.avatarLogo === true,
        profileTheme: typeof d.profileTheme === 'string' ? d.profileTheme.slice(0, 40) : '',
      },
      reason, source: clip(req.body?.source, SOURCE_MAX).trim(), createdAt: now(),
    };
    if (overLimit()) return res.status(403).json({ error: ACCOUNT_LIMIT_MSG, code: 'account_limit' }); // checked again: the password hash above is slow, so a second sign-up may have finished meanwhile
    db().applications[a.id] = a;
    store.save();
    return res.json({ applied: true });
  }

  if (g) googleLogins.consume(gid); // used once, before the slow password hash (see above)
  const user = newUserFromSignup({ username, email, googleSub: g ? g.profile.sub : '', passHash: await bcrypt.hash(password, 10), publicKey, encPrivKey, recovery, emailRecovery: req.body?.emailRecovery, lang: req.body?.lang, setup: req.body?.setup, deviceKey: devKey, appDeviceKey: appKey, terms: agreed });
  if (overLimit()) return res.status(403).json({ error: ACCOUNT_LIMIT_MSG, code: 'account_limit' }); // checked again after the slow password hash
  if (usernameTaken(username)) return res.status(409).json({ error: 'Username already taken' }); // checked again too: a double click can get here twice
  if (await catchBotSignup(devKey, appKey, username, email)) return res.status(403).json({ error: BOT_SIGNUP_MSG, code: 'bot_signup' });
  db().users[user.id] = user;
  recapCount.joined(user);

  if (!needsVerify(user) && user.joinAduna !== false) joinDefaultServer(user);
  store.save();
  if (needsVerify(user)) {
    try { await issueCode(user); } catch (e) { console.error('verification email failed:', e.message); } // they can press "resend"
  }
  res.json({ token: startSession(req, res, user), user: ownUser(user) });
});

// The sign-up bar: how many people have joined and the goal for the Founding Member badge. Public (it is only a head count), cached for a few seconds.
let foundingCache = { at: 0, body: null };
app.get('/api/founding', (req, res) => {
  const t = Date.now();
  if (!foundingCache.body || t - foundingCache.at > 5000) foundingCache = { at: t, body: foundingLib.progress(db().users) };
  res.set('Cache-Control', 'public, max-age=5').json(foundingCache.body);
});

// Everyone starts in the official Aduna server. It is found by invite code (DEFAULT_SERVER_INVITE, default "aduna"),
// else by the name "Aduna". Set DEFAULT_SERVER_INVITE=off to disable. Unverified accounts join once they verify.
function joinDefaultServer(user) {
  const dflt = defaultServer();
  if (dflt && !dflt.members.includes(user.id)) {
    dflt.members.push(user.id);
    (dflt.joinedAt = dflt.joinedAt || {})[user.id] = Date.now();
    broadcastServer(dflt);
  }
}

// The one-time setup screen after sign-up: language, and whether to join the official Aduna server.
// Works before the email is verified; if it is not yet verified the join happens when it is (see verify-email).
app.post('/api/me/setup', authAny, (req, res) => {
  const u = req.user;
  if (!u.setupPending) return res.json({ user: ownUser(u) });
  const b = req.body || {};
  if (b.lang !== undefined) u.lang = cleanLang(b.lang);
  u.joinAduna = b.joinAduna === true;
  delete u.setupPending;
  if (u.joinAduna && !needsVerify(u)) joinDefaultServer(u);
  store.save();
  res.json({ user: ownUser(u) });
});

app.post('/api/me/verify-email', authLimiter, authAny, (req, res) => {
  const u = req.user;
  if (!needsVerify(u)) return res.json({ user: ownUser(u) });
  const v = u.verify;
  const code = str(req.body?.code).replace(/\s/g, '');
  if (!v || v.expires < now()) return res.status(400).json({ error: 'That code has expired. Request a new one.' });
  if (v.tries >= CODE_MAX_TRIES) return res.status(429).json({ error: 'Too many wrong codes. Request a new one.' });
  const a = Buffer.from(codeHash(u.id, code)), b = Buffer.from(v.hash);
  if (!/^\d{6}$/.test(code) || !crypto.timingSafeEqual(a, b)) {
    v.tries += 1; store.save();
    return res.status(400).json({ error: 'That code is not right.' });
  }
  if (emailClaimed(u.email, u.id)) { // someone else verified this address first: only a person who can read this mailbox ever gets here
    delete u.verify; store.save();
    return res.status(409).json({ error: 'Another account already uses this email address. Choose “Wrong email?” and use a different one.' });
  }
  u.emailVerified = true;
  if (isCreatorEmail(u.email) && !u.developer) u.developer = { at: now() }; // the creator is also a developer
  delete u.verify;
  if (u.joinAduna !== false) joinDefaultServer(u);
  store.save();
  res.json({ user: ownUser(u) });
});

app.post('/api/me/resend-verification', authLimiter, authAny, async (req, res) => {
  const u = req.user;
  if (!needsVerify(u)) return res.json({ ok: true, retryAfter: 0 });
  if (!u.email) return res.status(400).json({ error: 'Add your email address first.' });
  const wait = (u.verify?.sentAt || 0) + CODE_COOLDOWN_MS - now();
  if (wait > 0) return res.status(429).json({ error: `Wait ${Math.ceil(wait / 1000)}s before requesting another code.`, retryAfter: Math.ceil(wait / 1000) });
  if (!resends.allow(u.id)) return res.status(429).json({ error: 'Too many emails sent. Try again later.', retryAfter: 3600 });
  try { await issueCode(u); } catch (e) { console.error('verification email failed:', e.message); return res.status(502).json({ error: 'The email could not be sent. Check the address and try again.' }); }
  res.json({ ok: true, retryAfter: CODE_COOLDOWN_MS / 1000 });
});

// ----- two-factor helpers -----
// u.totp = { secret, enabled, lastStep, recovery: [sha256 of each unused recovery code] }; u.totpPending = a secret not yet confirmed.
// True if `raw` is a valid authenticator code (each time step usable once) or an unused recovery code (burned on use). No 2FA: true.
function secondFactorOk(u, raw) {
  const t = u.totp;
  if (!t || !t.enabled) return true;
  const code = totp.normRecovery(raw);
  if (/^\d{6}$/.test(code)) {
    const stepHit = totp.verify(t.secret, code, { lastStep: Number.isInteger(t.lastStep) ? t.lastStep : -1 });
    if (stepHit === null) return false;
    t.lastStep = stepHit;
    store.save();
    return true;
  }
  const i = Array.isArray(t.recovery) ? t.recovery.indexOf(totp.hashRecovery(code)) : -1;
  if (i < 0) return false;
  t.recovery.splice(i, 1);
  store.save();
  return true;
}
// Re-checks the password for a sensitive action. Wrong guesses count toward the login lockout. Sends the error itself and returns false.
async function passwordOk(req, res, u, password) {
  const lock = loginGuard.check(u.username, req.ip);
  if (lock.blocked) {
    res.set('Retry-After', String(lock.retryAfterSec));
    res.status(429).json({ error: `Too many failed attempts. Try again in ${Math.ceil(lock.retryAfterSec / 60)} minute${lock.retryAfterSec > 90 ? 's' : ''}.` });
    return false;
  }
  if (!(await bcrypt.compare(String(password || ''), u.passHash))) {
    loginGuard.fail(u.username, req.ip);
    res.status(400).json({ error: 'That password is not right.' });
    return false;
  }
  return true;
}
// Same, for a one-time code; the wrong ones feed the same lockout.
function codeOk(req, res, u, code) {
  if (secondFactorOk(u, code)) return true;
  loginGuard.fail(u.username, req.ip);
  res.status(400).json({ error: 'That code is not right.', code: '2fa_invalid' });
  return false;
}
// Revokes every login token of the account, drops its push registrations, stores that, and closes every open connection
// (the other devices are told to sign out). Used by "log out everywhere" and by changing the password.
async function revokeAllSessions(u, keepSocketId = '') {
  sessions.bump(u);
  u.pushSubs = [];
  store.save();
  await store.flush(); // the revocation must be stored before the answer, or a restart could bring old tokens back
  for (const s of userSockets(u.id)) {
    if (s.id !== keepSocketId) s.emit('session:revoked');
    s.disconnect(true);
  }
}

// An account that asked to be deleted stays for 3 days (u.pendingDelete = { at, due }). Signing in is refused with this answer, and the login page offers
// "Restore my account" (POST /api/restore-account), which needs the password and the 2FA code. Sessions of such an account are already ended (userFromToken).
const DELETE_GRACE_MS = 3 * 24 * 3600_000;
const pendingDeletionReply = (res, u) => res.status(403).json({ error: 'This account is scheduled for deletion. Log in with your username and password to restore it.', code: 'pending_deletion', deleteAt: u.pendingDelete.due });

// Finds the account for what was typed in the login box: a username, or an email address. Usernames are only letters, numbers and
// underscores (see /api/register), so anything with an "@" is an email. An address can sit on several accounts (only VERIFIED ones are
// unique, and the creator address can back any number), so the verified one wins and anything still ambiguous finds nobody: the same
// answer as a wrong password, never a guess between two accounts.
function findLoginUser(typed) {
  const live = Object.values(db().users).filter((u) => !u.bot && !u.deleted);
  if (!typed.includes('@')) return live.find((u) => u.username.toLowerCase() === typed.toLowerCase()) || null;
  const email = security.cleanEmail(typed);
  if (!email) return null;
  const hits = live.filter((u) => u.email && security.cleanEmail(u.email) === email);
  const verified = hits.filter((u) => u.emailVerified === true);
  const pool = verified.length ? verified : hits;
  return pool.length === 1 ? pool[0] : null;
}

app.post('/api/login', authLimiter, ah(async (req, res) => {
  const { username, password } = req.body || {};
  const typed = String(username || '').trim(); // a username or an email address
  const user = findLoginUser(typed);
  // One lockout counter per account, however it was typed (username or email), so switching between the two cannot dodge the lockout.
  // Names that match nobody are counted under what was typed.
  const name = user ? user.username : typed.includes('@') ? typed.toLowerCase() : typed;
  const lock = loginGuard.check(name, req.ip);
  if (lock.blocked) {
    res.set('Retry-After', String(lock.retryAfterSec));
    return res.status(429).json({ error: `Too many failed attempts. Try again in ${Math.ceil(lock.retryAfterSec / 60)} minute${lock.retryAfterSec > 90 ? 's' : ''}.` });
  }
  const applicant = user ? null : appByName(typed);
  if (!user && !applicant && !typed.includes('@')) { // a name whose accounts were deleted for botting: say so for a day (the account is gone, so there is no password to check)
    const left = botHoldLeft(typed);
    if (left) return res.status(403).json({ error: BOT_DELETED_MSG(left), code: 'botting_deleted' });
  }
  const ok = await bcrypt.compare(String(password || ''), user ? user.passHash : applicant ? applicant.passHash : DUMMY_HASH); // always one comparison: no timing hint about which names exist
  if (!user && ok && applicant) {
    // someone who applied and knows their password is told where the application stands (names cannot be probed: the password has to be right)
    if (applicant.status === 'pending') return res.status(403).json({ error: 'Your application is still being reviewed. You can log in once it is approved.', code: 'application_pending' });
    return res.status(403).json({ error: applicant.note ? `Your application was not approved: ${applicant.note}` : 'Your application was not approved.', code: 'application_denied' });
  }
  if (!user || !ok) { loginGuard.fail(name, req.ip); return res.status(401).json({ error: 'Invalid username, email or password' }); }
  if (user.pendingDelete) return pendingDeletionReply(res, user); // only someone who knows the password is told, like a suspension
  // a moderator suspended this account (admin page): only someone who knows the password is told, so names cannot be probed
  if (user.suspended) return res.status(403).json({ error: user.suspended.reason ? `This account has been suspended: ${user.suspended.reason}` : 'This account has been suspended.', code: 'suspended' });
  // Two-factor: the password was right, so say a code is needed (nothing is issued yet). Wrong codes feed the same lockout, and the
  // lockout is only cleared after the code passes too, or a correct password would reset the counter on every guess.
  if (user.totp && user.totp.enabled) {
    const code = str(req.body?.code).trim();
    if (!code) return res.status(401).json({ error: 'Enter the 6-digit code from your authenticator app.', code: '2fa_required' });
    if (!secondFactorOk(user, code)) { loginGuard.fail(name, req.ip); return res.status(401).json({ error: 'That code is not right.', code: '2fa_invalid' }); }
  }
  loginGuard.success(name, req.ip);
  res.json({ token: startSession(req, res, user), user: ownUser(user), encPrivKey: user.encPrivKey });
}));

// Cancels a deletion that is waiting out its 3 days. Same proof as logging in (password, and the 2FA code when it is on), and it signs the person in,
// because a 2FA code works once and cannot be sent to /api/login again. Wrong guesses feed the same lockout.
app.post('/api/restore-account', authLimiter, ah(async (req, res) => {
  const typed = String(req.body?.username || '').trim();
  const user = findLoginUser(typed);
  const name = user ? user.username : typed.includes('@') ? typed.toLowerCase() : typed;
  const lock = loginGuard.check(name, req.ip);
  if (lock.blocked) {
    res.set('Retry-After', String(lock.retryAfterSec));
    return res.status(429).json({ error: `Too many failed attempts. Try again in ${Math.ceil(lock.retryAfterSec / 60)} minute${lock.retryAfterSec > 90 ? 's' : ''}.` });
  }
  const ok = await bcrypt.compare(String(req.body?.password || ''), user ? user.passHash : DUMMY_HASH);
  if (!user || !ok) { loginGuard.fail(name, req.ip); return res.status(401).json({ error: 'Invalid username, email or password' }); }
  if (!user.pendingDelete) return res.status(400).json({ error: 'This account is not scheduled for deletion. Log in as usual.' });
  if (user.suspended) return res.status(403).json({ error: user.suspended.reason ? `This account has been suspended: ${user.suspended.reason}` : 'This account has been suspended.', code: 'suspended' });
  if (user.totp && user.totp.enabled) {
    const code = str(req.body?.code).trim();
    if (!code) return res.status(401).json({ error: 'Enter the 6-digit code from your authenticator app.', code: '2fa_required' });
    if (!secondFactorOk(user, code)) { loginGuard.fail(name, req.ip); return res.status(401).json({ error: 'That code is not right.', code: '2fa_invalid' }); }
  }
  loginGuard.success(name, req.ip);
  delete user.pendingDelete;
  store.save();
  emitUserUpdate(user);
  notifyFriendsOf(user.id);
  adminLogAdd({ username: 'account owner' }, 'restore account', user.username, 'the person cancelled their deletion');
  notifyByEmail(user, 'Your Aduna account was restored', 'The deletion of your Aduna account was cancelled. If this was not you, change your password in Settings > Security and use "Log out of all devices".');
  res.json({ token: startSession(req, res, user), user: ownUser(user), encPrivKey: user.encPrivKey });
}));

// Ends the browser's session: the cookie is httpOnly, so only the server can remove it. Needs no login (clearing is always safe).
app.post('/api/logout', (req, res, next) => {
  // End this login for real, not just in this browser: its token (cookie or header) goes on the revoked list, so a copy of it stops working.
  // The list is written to the database before the answer, so a restart cannot bring the token back. A token from before ids existed
  // (or a bad one) is not on the list; it still dies with "log out everywhere".
  const bearer = (req.headers.authorization || '').replace(/^Bearer /, '');
  const ended = [bearer, security.readSessionCookie(req.headers, secureReq(req))].filter(Boolean).map((t) => sessions.revoke(t)).some(Boolean);
  if (!ended) return next();
  saveLimits().catch((e) => console.error('Could not save the logged-out token list:', e.message)).then(() => next());
}, (req, res) => {
  for (const c of security.clearedSessionCookies({ secure: secureReq(req) })) res.append('Set-Cookie', c);
  res.json({ ok: true });
});
// One-time move for people who were logged in before cookies existed: the old app sends the token it kept in localStorage,
// gets the cookie, and deletes its copy.
app.post('/api/session', authAny, (req, res) => {
  startSession(req, res, req.user);
  res.json({ ok: true });
});

// ----- sign in on a new device by approving it from one that is signed in (server/devicelogin.js explains the idea) -----
// The new device is signed out, so its two calls (start, poll) carry no login; the secret request id is what ties them together. The
// signed-in device finds the request by its short code, and answering needs the password again (and the two-factor code if it is on),
// like the other sensitive actions: whoever approves hands over the account AND the key that opens its messages.
const deviceLogins = new devicelogin.DeviceLogins();
const deviceStarts = new security.RateWindow(10, 10 * 60_000); // requests per address per 10 minutes
const devicePolls = new security.RateWindow(150, 60_000);       // polls per address per minute (one every 2 s is 30)
const deviceLooks = new security.RateWindow(12, 60_000);        // code lookups and answers per account per minute: typing a code is not a guessing game
app.post('/api/device-login/start', authLimiter, (req, res) => {
  if (!deviceStarts.allow(req.ip)) return res.status(429).json({ error: 'Too many sign-in requests. Try again in a few minutes.' });
  const r = deviceLogins.start({ publicKey: req.body?.publicKey, ua: req.get('user-agent'), ip: req.ip });
  if (r.error === 'bad') return res.status(400).json({ error: 'Bad request' });
  if (r.error) return res.status(503).json({ error: 'Busy right now. Try again in a minute.' });
  res.json(r);
});
app.post('/api/device-login/poll', ah(async (req, res) => {
  if (!devicePolls.allow(req.ip)) return res.status(429).json({ error: 'Too many requests. Slow down.' });
  const id = req.body?.id;
  const p = deviceLogins.poll(id);
  if (p.status !== 'approved') return res.json(p);
  const got = deviceLogins.take(id);
  const user = got && db().users[got.uid];
  if (!user || user.bot || user.deleted) return res.json({ status: 'expired' });
  if (user.suspended) return res.status(403).json({ error: user.suspended.reason ? `This account has been suspended: ${user.suspended.reason}` : 'This account has been suspended.', code: 'suspended' });
  res.json({ status: 'approved', token: startSession(req, res, user), user: ownUser(user), sealed: got.sealed });
}));
// What is asking, so the person can tell it is the device in front of them: its name, how long ago, and whether it is on the same network.
app.post('/api/me/device-login/lookup', auth, (req, res) => {
  if (!deviceLooks.allow(req.user.id)) return res.status(429).json({ error: 'Too many tries. Wait a minute.' });
  const r = deviceLogins.find(req.body?.request);
  if (!r) return res.status(404).json({ error: 'That code is not right, or it has expired. Ask the other device for a new one.' });
  res.json({ device: r.device, minutesAgo: Math.max(0, Math.floor((now() - r.createdAt) / 60_000)), sameNetwork: !!r.ip && r.ip === req.ip, publicKey: r.publicKey });
});
app.post('/api/me/device-login/approve', auth, ah(async (req, res) => {
  const u = req.user;
  if (!deviceLooks.allow(u.id)) return res.status(429).json({ error: 'Too many tries. Wait a minute.' });
  if (!devicelogin.cleanSealed(req.body?.sealed)) return res.status(400).json({ error: 'Bad request' }); // before the password, so a bad request does not burn a 2FA code
  if (!deviceLogins.find(req.body?.request)) return res.status(404).json({ error: 'That sign-in request has expired. Ask the other device for a new code.' });
  if (!(await passwordOk(req, res, u, req.body?.password))) return;
  if (u.totp && u.totp.enabled && !codeOk(req, res, u, req.body?.code)) return;
  loginGuard.success(u.username, req.ip);
  const r = deviceLogins.approve(req.body?.request, u.id, req.body.sealed);
  if (r !== 'ok') return res.status(404).json({ error: 'That sign-in request has expired. Ask the other device for a new code.' });
  notifyByEmail(u, 'A new device was signed in to your Aduna account', 'A device was just signed in to your Aduna account by approving it from one that was already signed in. If this was not you, change your password in Settings > Security and use "Log out of all devices".');
  res.json({ ok: true });
}));
app.post('/api/me/device-login/deny', auth, (req, res) => {
  if (!deviceLooks.allow(req.user.id)) return res.status(429).json({ error: 'Too many tries. Wait a minute.' });
  res.json({ ok: deviceLogins.deny(req.body?.request) });
});

// ----- sign in / sign up with Google (server/googlelogin.js explains the flow and is tested on its own) -----
// Google proves WHO the person is (an email it has verified) and nothing more. The password still locks the end-to-end encryption key that opens
// their messages, so a device that does not hold the key yet asks for the password AFTER Google says yes (the page does that; the server never sees it).
// What Google's answer means is decided here, from the accounts that match it:
//   no account    -> a new one: the normal sign-up (profile design, password, recovery), minus the email field and the emailed code
//   one account   -> sign in to it
//   several       -> the person picks which one (the creator address can back any number of accounts)
// An account matches by `googleSub` (stored the first time it is used with Google) or by a VERIFIED email that is the same address (dots and +tags ignored).
// An UNVERIFIED address never matches: anyone can type someone else's address into the sign-up form, and the owner of that Google account must not
// be signed in to the account of whoever typed it (they know its password, and so its encryption key).
const googleLogins = new googlelogin.GoogleLogins();
const googleStarts = new security.RateWindow(10, 10 * 60_000); // sign-ins started per address per 10 minutes
const googlePolls = new security.RateWindow(150, 60_000);      // polls per address per minute (one every 2 s is 30)
const googleRedirectUri = (req) => security.siteOrigin({ protocol: req.protocol, host: req.get('host') }) + '/api/auth/google/callback'; // add this exact address to the OAuth client's "Authorized redirect URIs"
function googleAccounts(p) {
  const key = security.emailKey(p.email);
  return Object.values(db().users).filter((u) => !u.bot && !u.deleted && (u.googleSub === p.sub || (u.emailVerified === true && u.email && security.emailKey(u.email) === key)));
}
// What the account picker may show: only to the person who just proved, through Google, that the address is theirs.
const googleChoice = (u) => ({ id: u.id, username: u.username, displayName: u.displayName, avatarColor: u.avatarColor, avatarLogo: !!u.avatarLogo, avatarImage: u.avatarImage || null, creator: isCreator(u) });
const htmlEsc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// The page the system browser shows in the desktop and Android apps once Google has answered (the app itself is polling). No script; only inline styles are allowed.
const googleDonePage = (ok, msg) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Aduna</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#f6f2e8;color:#2a251e;font:16px/1.5 system-ui,sans-serif;text-align:center}main{max-width:24rem;padding:2rem}h1{font-size:1.3rem;margin:0 0 .5rem}p{margin:0}</style></head><body><main><h1>${ok ? 'Google says it is you' : 'Google sign-in did not finish'}</h1><p>${htmlEsc(msg)}</p></main></body></html>`;

app.post('/api/auth/google/start', authLimiter, (req, res) => {
  const cfg = googlelogin.settings();
  if (!cfg) return res.status(503).json({ error: 'Sign in with Google is not set up on this server.' });
  if (!googleStarts.allow(req.ip)) return res.status(429).json({ error: 'Too many sign-in attempts. Try again in a few minutes.' });
  const r = googleLogins.start({ native: req.body?.native === true });
  if (r.error) return res.status(503).json({ error: 'Busy right now. Try again in a minute.' });
  res.json({ id: r.id, url: googleLogins.authUrl(cfg, googleRedirectUri(req), r) }); // `id` is the secret only this page holds; the address carries a different, throw-away state
});
// Google sends the browser back here. Nothing secret is shown or put in the address: the web app is sent back to /login and finds its result by polling
// with its secret id, and the apps show a plain page (their own window is the one polling).
const openAppLink = (html) => html
  .replace('</head>', '<meta http-equiv="refresh" content="0;url=aduna://signin"></head>')
  .replace('</body>', '<p style="text-align:center"><a href="aduna://signin">Open Aduna</a></p></body>'); // no secret in the link: the app is already polling, this only brings it forward
app.get('/api/auth/google/callback', ah(async (req, res) => {
  const cfg = googlelogin.settings();
  const r = cfg ? await googleLogins.finish({ state: req.query.state, code: req.query.code, error: req.query.error }, cfg, googleRedirectUri(req)) : null;
  res.set({ 'Referrer-Policy': 'no-referrer', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'" });
  if (!r) return res.redirect(302, '/login'); // not a sign-in this server started (or already used): nothing to say
  if (r.native) return res.type('html').send(openAppLink(googleDonePage(r.status === 'ready', r.status === 'ready' ? 'Go back to Aduna to finish.' : r.error)));
  res.redirect(302, '/login?google=1');
}));
// The page asks how its sign-in went. 'ready' carries the accounts that match (none, one or several) so the page can choose what to show.
app.post('/api/auth/google/poll', (req, res) => {
  if (!googlePolls.allow(req.ip)) return res.status(429).json({ error: 'Too many requests. Slow down.' });
  const r = googleLogins.get(req.body?.id);
  if (!r) return res.json({ status: 'expired' });
  if (r.status === 'pending') return res.json({ status: 'pending' });
  if (r.status === 'failed') { googleLogins.consume(r.id); return res.json({ status: 'failed', error: r.error }); }
  const accounts = googleAccounts(r.profile);
  res.json({ status: 'ready', email: r.profile.email, name: r.profile.name, accounts: accounts.map(googleChoice), canCreate: accounts.length === 0 || isCreatorEmail(r.profile.email) });
});
// Sign in to one of the matching accounts. Two-factor still applies: Google replaces the password check, not the second factor.
app.post('/api/auth/google/signin', authLimiter, ah(async (req, res) => {
  const r = googleLogins.get(req.body?.id);
  if (!r || r.status !== 'ready' || !r.profile) return res.status(410).json({ error: 'That Google sign-in expired. Start again.', code: 'google_expired' });
  const user = googleAccounts(r.profile).find((u) => u.id === str(req.body?.account));
  if (!user) return res.status(404).json({ error: 'That account does not match this Google account.' });
  if (user.pendingDelete) return pendingDeletionReply(res, user);
  if (user.suspended) return res.status(403).json({ error: user.suspended.reason ? `This account has been suspended: ${user.suspended.reason}` : 'This account has been suspended.', code: 'suspended' });
  const lock = loginGuard.check(user.username, req.ip);
  if (lock.blocked) {
    res.set('Retry-After', String(lock.retryAfterSec));
    return res.status(429).json({ error: `Too many failed attempts. Try again in ${Math.ceil(lock.retryAfterSec / 60)} minute${lock.retryAfterSec > 90 ? 's' : ''}.` });
  }
  if (user.totp && user.totp.enabled) {
    const code = str(req.body?.code).trim();
    if (!code) return res.status(401).json({ error: 'Enter the 6-digit code from your authenticator app.', code: '2fa_required' });
    if (!secondFactorOk(user, code)) { loginGuard.fail(user.username, req.ip); return res.status(401).json({ error: 'That code is not right.', code: '2fa_invalid' }); }
  }
  loginGuard.success(user.username, req.ip);
  if (user.googleSub !== r.profile.sub) user.googleSub = r.profile.sub; // remembered, so the account is found even if the Google address changes later
  googleLogins.consume(r.id);
  store.save();
  res.json({ token: startSession(req, res, user), user: ownUser(user), encPrivKey: user.encPrivKey });
}));

// ----- passkeys (server/passkeys.js explains the idea) -----
// A passkey signs a one-time challenge instead of typing the password, and (through the browser's "prf" extension) unlocks the same
// end-to-end encryption key the password does: `wrapped` is that key locked by the passkey, opaque to us. Adding or removing one needs the
// password (and the two-factor code if it is on), because a passkey is a way into the account AND the key that opens its messages.
// Signing in with one needs no password and no code: the device already asked for a fingerprint, face or PIN (we insist on it).
const passkeyChallenges = new passkeys.Challenges();
const passkeyHits = new security.RateWindow(30, 60_000); // challenges and answers per address per minute
const MAX_PASSKEYS = 10;
// The site the browser sees: PUBLIC_URL when it is set (same as the payment return addresses), else the address of this request.
function passkeyRp(req) {
  try { const u = new URL(String(process.env.PUBLIC_URL || '').trim() || `${req.protocol}://${req.get('host')}`); return { origin: u.origin, id: u.hostname }; }
  catch { return { origin: '', id: '' }; }
}
const passkeyHandle = (u) => crypto.createHash('sha256').update('aduna passkey user:' + u.id).digest('base64url'); // what the passkey stores as "who": nothing readable
const passkeyList = (u) => (u.passkeys || []).map((p) => ({ id: p.id, name: p.name, createdAt: p.createdAt, lastUsedAt: p.lastUsedAt || null }));
const cleanPasskeyName = (v) => String(v ?? '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 40) || 'Passkey';
const passkeyBusy = (res) => res.status(429).json({ error: 'Too many tries. Wait a minute.' });

app.get('/api/me/passkeys', auth, (req, res) => res.json({ passkeys: passkeyList(req.user) }));

app.post('/api/me/passkeys/options', auth, (req, res) => {
  const u = req.user, rp = passkeyRp(req);
  if (!passkeyHits.allow(req.ip)) return passkeyBusy(res);
  if (!rp.id) return res.status(503).json({ error: 'Passkeys are not available at this address.' });
  if ((u.passkeys || []).length >= MAX_PASSKEYS) return res.status(409).json({ error: `You can have up to ${MAX_PASSKEYS} passkeys. Remove one first.` });
  const c = passkeyChallenges.issue({ kind: 'create', uid: u.id });
  if (!c) return res.status(503).json({ error: 'Busy right now. Try again in a minute.' });
  res.json({
    challengeId: c.id,
    publicKey: {
      rp: { id: rp.id, name: 'Aduna' },
      user: { id: passkeyHandle(u), name: u.username, displayName: u.username },
      challenge: c.challenge,
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
      authenticatorSelection: { residentKey: 'required', requireResidentKey: true, userVerification: 'required' }, // "required" so the username is not needed to sign in
      attestation: 'none',
      timeout: 120000,
      excludeCredentials: (u.passkeys || []).map((p) => ({ type: 'public-key', id: p.id })),
    },
  });
});
app.post('/api/me/passkeys/finish', auth, ah(async (req, res) => {
  const u = req.user, b = req.body || {}, rp = passkeyRp(req);
  if (!passkeyHits.allow(req.ip)) return passkeyBusy(res);
  if ((u.passkeys || []).length >= MAX_PASSKEYS) return res.status(409).json({ error: `You can have up to ${MAX_PASSKEYS} passkeys. Remove one first.` });
  const wrapped = passkeys.cleanWrap(b.wrapped);
  if (!wrapped) return res.status(400).json({ error: 'Bad request' }); // before the password, so a bad request does not burn a 2FA code
  const challenge = passkeyChallenges.peek(b.challengeId, 'create', u.id);
  if (!challenge) return res.status(400).json({ error: 'That took too long. Start again.' });
  let reg;
  try { reg = passkeys.verifyRegistration({ clientDataJSON: b.clientDataJSON, attestationObject: b.attestationObject, challenge, origin: rp.origin, rpId: rp.id }); }
  catch { return res.status(400).json({ error: 'That passkey could not be verified. Try again.' }); }
  if (Object.values(db().users).some((x) => Array.isArray(x.passkeys) && x.passkeys.some((p) => p.id === reg.id))) return res.status(409).json({ error: 'That passkey is already registered.' });
  if (!(await passwordOk(req, res, u, b.password))) return;
  if (u.totp && u.totp.enabled && !codeOk(req, res, u, b.code)) return;
  if (!passkeyChallenges.take(b.challengeId, 'create', u.id)) return res.status(400).json({ error: 'That took too long. Start again.' });
  loginGuard.success(u.username, req.ip);
  if (!Array.isArray(u.passkeys)) u.passkeys = [];
  u.passkeys.push({ id: reg.id, spki: reg.spki, alg: reg.alg, signCount: reg.signCount, name: cleanPasskeyName(b.name), createdAt: now(), lastUsedAt: null, wrapped });
  store.save();
  notifyByEmail(u, 'A passkey was added to your Aduna account', 'A passkey was just added to your Aduna account. It can now be used to log in without your password. If this was not you, change your password in Settings > Security, remove the passkey and use "Log out of all devices".');
  res.json({ passkeys: passkeyList(u), user: ownUser(u) });
}));
app.post('/api/me/passkeys/remove', auth, ah(async (req, res) => {
  const u = req.user;
  if (!passkeyHits.allow(req.ip)) return passkeyBusy(res);
  const i = (u.passkeys || []).findIndex((p) => p.id === req.body?.id);
  if (i < 0) return res.status(404).json({ error: 'That passkey is already gone.' });
  if (!(await passwordOk(req, res, u, req.body?.password))) return;
  if (u.totp && u.totp.enabled && !codeOk(req, res, u, req.body?.code)) return;
  loginGuard.success(u.username, req.ip);
  u.passkeys.splice(i, 1);
  if (!u.passkeys.length) delete u.passkeys;
  store.save();
  notifyByEmail(u, 'A passkey was removed from your Aduna account', 'A passkey was just removed from your Aduna account. If this was not you, change your password in Settings > Security and use "Log out of all devices".');
  res.json({ passkeys: passkeyList(u), user: ownUser(u) });
}));

// Signing in. The first call needs no login (nobody is signed in) and hands out a one-time challenge; the second checks the device's answer.
// The account is found from the passkey itself, so the person does not even type a username.
app.post('/api/passkey/login/options', authLimiter, (req, res) => {
  const rp = passkeyRp(req);
  if (!rp.id) return res.status(503).json({ error: 'Passkeys are not available at this address.' });
  const c = passkeyChallenges.issue({ kind: 'get' });
  if (!c) return res.status(503).json({ error: 'Busy right now. Try again in a minute.' });
  res.json({ challengeId: c.id, publicKey: { challenge: c.challenge, rpId: rp.id, userVerification: 'required', timeout: 120000 } });
});
app.post('/api/passkey/login/finish', authLimiter, ah(async (req, res) => {
  const b = req.body || {}, rp = passkeyRp(req);
  const fail = () => res.status(401).json({ error: 'That passkey could not be used. Try again, or log in with your password.', code: 'passkey_invalid' }); // one answer for every reason
  const challenge = passkeyChallenges.take(b.challengeId, 'get'); // spent whatever happens next
  if (!challenge || typeof b.id !== 'string' || b.id.length > 1400) return fail();
  let owner = null, cred = null;
  for (const x of Object.values(db().users)) {
    const p = !x.bot && !x.deleted && Array.isArray(x.passkeys) ? x.passkeys.find((q) => q.id === b.id) : null;
    if (p) { owner = x; cred = p; break; }
  }
  if (!owner) return fail();
  if (typeof b.userHandle === 'string' && b.userHandle && b.userHandle !== passkeyHandle(owner)) return fail();
  let out;
  try { out = passkeys.verifyAssertion({ clientDataJSON: b.clientDataJSON, authenticatorData: b.authenticatorData, signature: b.signature, challenge, origin: rp.origin, rpId: rp.id, credential: cred }); }
  catch { return fail(); }
  if (owner.pendingDelete) return pendingDeletionReply(res, owner);
  if (owner.suspended) return res.status(403).json({ error: owner.suspended.reason ? `This account has been suspended: ${owner.suspended.reason}` : 'This account has been suspended.', code: 'suspended' });
  cred.signCount = out.signCount;
  cred.lastUsedAt = now();
  store.save();
  res.json({ token: startSession(req, res, owner), user: ownUser(owner), wrapped: cred.wrapped });
}));

// "Log out everywhere": every other token and open connection of this account stops working, and its push registrations are
// dropped (the device that asked registers itself again). The password is asked again so a stolen token alone cannot be used
// to lock the owner out, and wrong guesses count toward the same lockout as logging in (5 per address, 25 overall, 15 minutes), which
// is why the general per-address auth limiter is not needed here. Returns a fresh token for this device.
app.post('/api/me/logout-all', authAny, ah(async (req, res) => {
  const u = req.user;
  if (!(await passwordOk(req, res, u, req.body?.password))) return;
  loginGuard.success(u.username, req.ip);
  await revokeAllSessions(u, typeof req.body?.socketId === 'string' ? req.body.socketId : '');
  res.json({ token: startSession(req, res, u) });
}));

// Change the password. The password also wraps the end-to-end encryption key, so the browser unwraps the key with the old password,
// wraps it again with the new one and sends the new blob along; the server only ever sees ciphertext. Asks for the current password
// (and the 2FA code if it is on), then revokes every other session, because a leaked password is the usual reason to do this.
app.post('/api/me/password', auth, ah(async (req, res) => {
  const u = req.user;
  const { currentPassword, newPassword, encPrivKey, code } = req.body || {};
  if (typeof newPassword !== 'string' || newPassword.length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters' });
  if (newPassword.length > 200) return res.status(400).json({ error: 'That password is too long' });
  if (u.encPrivKey && !validKeyBlob(encPrivKey)) return res.status(400).json({ error: 'Missing key backup' });
  // Everything that does not need the login checks goes first, so a rejected new password does not use up the person's 2FA code.
  if (newPassword === currentPassword) return res.status(400).json({ error: 'Choose a different password from the current one.' });
  const weak = process.env.NODE_ENV === 'test' ? null : security.weakPassword(newPassword, { username: u.username, email: u.email });
  if (weak) return res.status(400).json({ error: weak });
  if (!(await passwordOk(req, res, u, currentPassword))) return;
  if (u.totp && u.totp.enabled && !codeOk(req, res, u, code)) return;
  loginGuard.success(u.username, req.ip);
  u.passHash = await bcrypt.hash(newPassword, 10);
  if (u.encPrivKey) u.encPrivKey = encPrivKey;
  await revokeAllSessions(u, typeof req.body?.socketId === 'string' ? req.body.socketId : '');
  res.json({ ok: true, token: startSession(req, res, u) });
}));

// ----- recovery key (forgotten password) -----
// Set or replace it: the password is asked again (and the 2FA code if it is on). Replacing it kills the old key, because only the new proof is kept.
app.put('/api/me/recovery', auth, ah(async (req, res) => {
  const u = req.user;
  const rec = recoveryRecord(req.body?.recovery);
  if (!rec) return res.status(400).json({ error: 'Bad recovery key backup' });
  if (!(await passwordOk(req, res, u, req.body?.password))) return;
  if (u.totp && u.totp.enabled && !codeOk(req, res, u, req.body?.code)) return;
  loginGuard.success(u.username, req.ip);
  u.recovery = rec;
  store.save();
  notifyByEmail(u, 'A new recovery key was created for your Aduna account', 'A recovery key was created or replaced on your Aduna account. Any earlier recovery key no longer works.');
  res.json({ user: ownUser(u) });
}));

// Step 1 of a reset: the wrapped identity key for this name (or a decoy, see decoyRecoveryBlob). The device opens it with the recovery key.
app.post('/api/recover/start', authLimiter, (req, res) => {
  const name = str(req.body?.username).trim();
  const u = name && Object.values(db().users).find((x) => !x.bot && x.username.toLowerCase() === name.toLowerCase());
  res.json({ blob: u && u.recovery ? u.recovery.blob : decoyRecoveryBlob(name) });
});

// Step 2: proof of the key + the new password (already wrapped around the identity key by the device). Same lockout as logging in, because a
// wrong proof is a wrong guess. With 2FA on a code is still needed: a recovery key alone does not skip the second factor. Success sets
// the new password, signs every other device out, and logs this one in (like /api/login, minus the password check that just happened).
app.post('/api/recover/finish', authLimiter, ah(async (req, res) => {
  const { username, auth: proof, newPassword, encPrivKey, code } = req.body || {};
  const name = String(username || '').trim();
  const lock = loginGuard.check(name, req.ip);
  if (lock.blocked) {
    res.set('Retry-After', String(lock.retryAfterSec));
    return res.status(429).json({ error: `Too many failed attempts. Try again in ${Math.ceil(lock.retryAfterSec / 60)} minute${lock.retryAfterSec > 90 ? 's' : ''}.` });
  }
  if (typeof newPassword !== 'string' || newPassword.length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters' });
  if (newPassword.length > 200) return res.status(400).json({ error: 'That password is too long' });
  if (!validKeyBlob(encPrivKey)) return res.status(400).json({ error: 'Missing key backup' });
  const u = name && Object.values(db().users).find((x) => !x.bot && x.username.toLowerCase() === name.toLowerCase());
  // Compare in constant time, and always do one comparison, whether or not the account (or its key) exists.
  const have = Buffer.from(u && u.recovery ? u.recovery.verifier : sha256('no such recovery key'), 'hex');
  const given = Buffer.from(typeof proof === 'string' && RECOVERY_AUTH.test(proof) ? sha256(proof) : sha256(''), 'hex');
  const match = crypto.timingSafeEqual(have, given) && !!(u && u.recovery) && typeof proof === 'string' && RECOVERY_AUTH.test(proof);
  if (!match) { loginGuard.fail(name, req.ip); return res.status(401).json({ error: 'That recovery key is not right.', code: 'recovery_invalid' }); }
  const weak = process.env.NODE_ENV === 'test' ? null : security.weakPassword(newPassword, { username: u.username, email: u.email });
  if (weak) return res.status(400).json({ error: weak });
  if (u.totp && u.totp.enabled) {
    const c = String(code ?? '').trim();
    if (!c) return res.status(401).json({ error: 'Enter the 6-digit code from your authenticator app.', code: '2fa_required' });
    if (!secondFactorOk(u, c)) { loginGuard.fail(name, req.ip); return res.status(401).json({ error: 'That code is not right.', code: '2fa_invalid' }); }
  }
  loginGuard.success(name, req.ip);
  u.passHash = await bcrypt.hash(newPassword, 10);
  u.encPrivKey = encPrivKey;
  await revokeAllSessions(u);
  notifyByEmail(u, 'Your Aduna password was reset', 'The password on your Aduna account was just reset with your recovery key, and every device was signed out. If this was not you, your recovery key may be compromised: log in, create a new recovery key and change your password.');
  res.json({ token: startSession(req, res, u), user: ownUser(u), encPrivKey: u.encPrivKey });
}));


// ----- email recovery (opt-in) -----
// A second way back in for people who lost their recovery key (or never made one), for accounts that switched it on in Settings. A link goes to the
// VERIFIED address. The catch is end-to-end encryption: the server never has the encryption key, so an email cannot bring it back. This path therefore
// gives the account a NEW encryption key (made on the device) and a NEW recovery key; messages sent before can no longer be read by anyone. The person must
// say they understand that (`newKey: true`). Everything else is as strict as the recovery key: the same lockout as login, two-factor still required,
// every session revoked, the owner emailed, and the answer to "send a code" is identical whether or not the account exists or has this on.
const emailRecoveryPossible = (u) => mailer.enabled() && u.emailVerified === true && !!u.email;
const RESET_TTL_MS = 30 * 60_000, RESET_COOLDOWN_MS = 60_000;

app.put('/api/me/email-recovery', auth, ah(async (req, res) => {
  const u = req.user;
  const on = req.body?.enabled === true;
  if (typeof req.body?.enabled !== 'boolean') return res.status(400).json({ error: 'Say whether to turn it on or off.' });
  if (on && !emailRecoveryPossible(u)) return res.status(409).json({ error: 'Verify your email address first (and email must be set up on this server).' });
  if (!(await passwordOk(req, res, u, req.body?.password))) return;
  if (u.totp && u.totp.enabled && !codeOk(req, res, u, req.body?.code)) return;
  loginGuard.success(u.username, req.ip);
  if (on) u.emailRecovery = true; else { delete u.emailRecovery; delete u.emailReset; }
  store.save();
  notifyByEmail(u, on ? 'Email recovery was turned on for your Aduna account' : 'Email recovery was turned off for your Aduna account',
    on ? 'Email recovery was turned on. If you ever forget your password and have no recovery key, a link sent to this address can reset it, but the reset also replaces your encryption key, so older messages become unreadable. If this was not you, log in and turn it off.'
       : 'Email recovery was turned off. A forgotten password can now only be reset with your recovery key.');
  res.json({ user: ownUser(u) });
}));

// Always the same answer. The link is sent after the answer, so timing does not tell either.
// The email holds a link (<site>/reset#<token>), not a code: see security.js "password-reset links". Only the token's hash is stored.
app.post('/api/recover/email/start', authLimiter, (req, res) => {
  res.json({ ok: true });
  const name = str(req.body?.username).trim();
  const u = name && Object.values(db().users).find((x) => !x.bot && x.username.toLowerCase() === name.toLowerCase());
  if (!u || !u.emailRecovery || !emailRecoveryPossible(u)) return;
  if (u.emailReset && now() - u.emailReset.sentAt < RESET_COOLDOWN_MS) return;
  if (!resetMails.allow(u.id)) return;
  const token = security.newResetToken();
  u.emailReset = { hash: security.resetTokenHash(token), expires: now() + RESET_TTL_MS, sentAt: now() }; // a newer link replaces the older one
  store.save();
  const link = security.resetLink(security.siteOrigin({ protocol: req.protocol, host: req.get('host') }), token);
  mailer.sendResetLink(u.email, link, u.username, Math.round(RESET_TTL_MS / 60_000)).catch((e) => console.error('reset email failed:', e.message));
});

// Who a reset link belongs to (null when it is unknown, used, replaced or expired). The token is 256 random bits, so there is nothing to
// guess; the per-address limiter still caps how fast anyone can try. Compared as hashes in constant time.
function userForResetToken(token) {
  if (!security.validResetToken(token)) return null;
  const given = Buffer.from(security.resetTokenHash(token), 'hex');
  for (const u of Object.values(db().users)) {
    const r = u.emailReset;
    if (!r || u.bot || typeof r.hash !== 'string' || r.hash.length !== 64) continue;
    if (!crypto.timingSafeEqual(Buffer.from(r.hash, 'hex'), given)) continue;
    return u.emailRecovery && emailRecoveryPossible(u) && r.expires >= now() ? u : null;
  }
  return null;
}
const resetLinkBad = (res) => res.status(401).json({ error: 'This reset link is not valid any more. Ask for a new one.', code: 'reset_link_invalid' });

// The reset page calls this when it opens, so it can say "expired" at once and ask for the two-factor code up front. Changes nothing.
app.post('/api/recover/email/check', authLimiter, (req, res) => {
  const u = userForResetToken(req.body?.token);
  if (!u) return resetLinkBad(res);
  res.json({ ok: true, username: u.username, twoFactor: !!(u.totp && u.totp.enabled) });
});

app.post('/api/recover/email/finish', authLimiter, ah(async (req, res) => {
  const { token, newPassword, publicKey, encPrivKey, newKey } = req.body || {};
  if (newKey !== true) return res.status(400).json({ error: 'Confirm that you understand your older messages will become unreadable.' });
  if (typeof newPassword !== 'string' || newPassword.length < 8) return res.status(400).json({ error: 'Password must be at least 8 characters' });
  if (newPassword.length > 200) return res.status(400).json({ error: 'That password is too long' });
  if (typeof publicKey !== 'string' || publicKey.length > 2000 || !validKeyBlob(encPrivKey)) return res.status(400).json({ error: 'Missing encryption key' });
  const recovery = recoveryRecord(req.body?.recovery);
  if (!recovery) return res.status(400).json({ error: 'Bad recovery key backup' });
  const u = userForResetToken(token);
  if (!u) return resetLinkBad(res);
  // Past this point the link is valid, so what can still be guessed is the two-factor code: that is what the lockout protects (same counters as login).
  const lock = loginGuard.check(u.username, req.ip);
  if (lock.blocked) {
    res.set('Retry-After', String(lock.retryAfterSec));
    return res.status(429).json({ error: `Too many failed attempts. Try again in ${Math.ceil(lock.retryAfterSec / 60)} minute${lock.retryAfterSec > 90 ? 's' : ''}.` });
  }
  const weak = process.env.NODE_ENV === 'test' ? null : security.weakPassword(newPassword, { username: u.username, email: u.email });
  if (weak) return res.status(400).json({ error: weak });
  if (u.totp && u.totp.enabled) {
    const c = str(req.body?.twoFactorCode).trim();
    if (!c) return res.status(401).json({ error: 'Enter the 6-digit code from your authenticator app.', code: '2fa_required' });
    if (!secondFactorOk(u, c)) { loginGuard.fail(u.username, req.ip); return res.status(401).json({ error: 'That code is not right.', code: '2fa_invalid' }); }
  }
  loginGuard.success(u.username, req.ip);
  delete u.emailReset; // a link works once
  u.passHash = await bcrypt.hash(newPassword, 10);
  u.publicKey = publicKey;
  u.encPrivKey = encPrivKey;
  u.recovery = recovery; // the old recovery key opened the old identity: it is replaced along with it
  delete u.passkeys;     // so did every passkey's locked copy of it: they would sign in but open nothing, so they are removed (add them again)
  await revokeAllSessions(u);
  emitUserUpdate(u); // friends and server mates pick up the new public key (their copy of the old conversation key no longer fits)
  notifyByEmail(u, 'Your Aduna password was reset by email', 'The password on your Aduna account was just reset with a link sent to this address, and a new encryption key was created, so older direct messages can no longer be read. Every device was signed out. If this was not you, someone has access to this mailbox: log in, change your password and turn email recovery off.');
  res.json({ token: startSession(req, res, u), user: ownUser(u), encPrivKey: u.encPrivKey });
}));

// ----- two-factor (authenticator app) -----
// setup: password -> a new secret (not active yet). enable: a code from the app proves it works -> turns on, returns recovery codes ONCE.
// disable: password + a code. While it is on, login also needs a code; a recovery code works once in place of one.
app.post('/api/me/2fa/setup', auth, ah(async (req, res) => {
  const u = req.user;
  if (u.totp && u.totp.enabled) return res.status(409).json({ error: 'Two-factor is already on.' });
  if (!(await passwordOk(req, res, u, req.body?.password))) return;
  loginGuard.success(u.username, req.ip);
  u.totpPending = totp.newSecret();
  store.save();
  res.json({ secret: u.totpPending, uri: totp.otpauthUri({ secret: u.totpPending, account: u.username }) });
}));
app.post('/api/me/2fa/enable', auth, (req, res) => {
  const u = req.user;
  if (u.totp && u.totp.enabled) return res.status(409).json({ error: 'Two-factor is already on.' });
  if (!u.totpPending) return res.status(400).json({ error: 'Start the setup first.' });
  const lock = loginGuard.check(u.username, req.ip);
  if (lock.blocked) { res.set('Retry-After', String(lock.retryAfterSec)); return res.status(429).json({ error: 'Too many wrong codes. Try again later.' }); }
  const stepHit = totp.verify(u.totpPending, req.body?.code);
  if (stepHit === null) { loginGuard.fail(u.username, req.ip); return res.status(400).json({ error: 'That code is not right. Check the time on your phone and try again.', code: '2fa_invalid' }); }
  const codes = totp.newRecoveryCodes();
  u.totp = { secret: u.totpPending, enabled: true, lastStep: stepHit, recovery: codes.map(totp.hashRecovery) };
  delete u.totpPending;
  store.save();
  res.json({ recoveryCodes: codes });
});
app.post('/api/me/2fa/disable', auth, ah(async (req, res) => {
  const u = req.user;
  if (!u.totp || !u.totp.enabled) return res.status(409).json({ error: 'Two-factor is not on.' });
  if (!(await passwordOk(req, res, u, req.body?.password))) return;
  if (!codeOk(req, res, u, req.body?.code)) return;
  loginGuard.success(u.username, req.ip);
  delete u.totp;
  delete u.totpPending;
  store.save();
  res.json({ ok: true });
}));

app.get('/api/me', authAny, (req, res) => res.json({ user: ownUser(req.user), encPrivKey: req.user.encPrivKey }));
// Sent when Aduna opens with someone signed in, so an account without device ids gets them (see noteDevice). The apps put their device id in the body.
app.post('/api/me/device', authAny, (req, res) => { noteDevice(req, res, req.user); res.json({ ok: true }); });
// The server bar's folders and order follow the account, so a folder made on one device shows on all of them. Only the person's own devices hear about it.
app.put('/api/me/rail', auth, (req, res) => {
  const layout = railLib.cleanRail(req.body?.layout);
  if (!layout) return res.status(400).json({ error: 'That server bar layout is not valid' });
  req.user.railLayout = layout;
  store.save();
  io.to('user:' + req.user.id).emit('rail:update', layout);
  res.json({ ok: true });
});

app.put('/api/me/keys', auth, (req, res) => {
  const { publicKey, encPrivKey } = req.body || {};
  if (req.user.publicKey || req.user.encPrivKey) return res.status(409).json({ error: 'Keys already set' });
  if (typeof publicKey !== 'string' || publicKey.length > 2000 || !validKeyBlob(encPrivKey)) return res.status(400).json({ error: 'Bad keys' });
  req.user.publicKey = publicKey;
  req.user.encPrivKey = encPrivKey;
  store.save();
  emitUserUpdate(req.user);
  res.json({ user: ownUser(req.user) });
});

const USERNAME_COOLDOWN_MS = 7 * 24 * 3600 * 1000; // a username can be changed once a week
const MAX_LINKS = 5;

// Returns a cleaned list of { label, url }, or throws an Error with a user-facing message.
function cleanLinks(input) {
  if (!Array.isArray(input)) throw new Error('Links must be a list');
  if (input.length > MAX_LINKS) throw new Error(`You can add up to ${MAX_LINKS} links`);
  const out = [];
  for (const item of input) {
    let raw = str(item?.url).trim();
    if (!raw) continue;
    if (raw.length > 200) throw new Error('A link is too long (max 200 characters)');
    if (!/^[a-z][a-z0-9+.-]*:/i.test(raw)) raw = 'https://' + raw; // "twitter.com/me" -> https://twitter.com/me
    let url;
    try { url = new URL(raw); } catch { throw new Error(`"${raw}" is not a valid link`); }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('Links must start with http:// or https://');
    if (!url.hostname.includes('.')) throw new Error(`"${raw}" is not a valid link`);
    const named = cleanName(item?.label ?? '', 24, 'A link label');
    if (named.error) throw new Error(named.error);
    const label = named.value || url.hostname.replace(/^www\./, '');
    out.push({ label, url: url.href });
  }
  return out;
}

app.patch('/api/me', authAny, async (req, res) => {
  const u = req.user;
  const b = req.body || {};

  // Validate everything that can fail first so a rejected request changes nothing.
  let newLinks;
  if (b.links !== undefined) {
    try { newLinks = cleanLinks(b.links); } catch (e) { return res.status(400).json({ error: e.message }); }
  }
  let newPronouns, newGames, newSongTitle; // pronouns, the games shelf and the song's title (undefined = unchanged)
  if (b.pronouns !== undefined) {
    const p = profileLib.cleanPronouns(b.pronouns);
    if (p.error) return res.status(400).json({ error: p.error });
    newPronouns = p.value;
  }
  if (b.games !== undefined) {
    const g = profileLib.cleanGames(b.games);
    if (g.error) return res.status(400).json({ error: g.error });
    newGames = g.list;
  }
  if (b.songTitle !== undefined) {
    if (!u.song) return res.status(400).json({ error: 'Add a song first' });
    if (typeof b.songTitle !== 'string') return res.status(400).json({ error: 'A song title must be text' });
    newSongTitle = profileLib.cleanSongTitle(b.songTitle, u.song.title);
  }
  let newHidden; // the badges the person is not wearing: only ids they really own are kept
  if (b.hiddenBadges !== undefined) {
    if (!Array.isArray(b.hiddenBadges) || b.hiddenBadges.length > 500) return res.status(400).json({ error: 'Badges must be a list' });
    const mine = allBadgeViews(u).map((x) => x.id);
    newHidden = [...new Set(b.hiddenBadges.filter((id) => typeof id === 'string' && mine.includes(id)))];
    if (mine.length - newHidden.length > MAX_WORN) return res.status(400).json({ error: `You can wear up to ${MAX_WORN} badges. Hide one to show another.` });
  }
  let newFrame; // wear one of the profile frames the person owns (null or '' = take it off)
  if (b.frame !== undefined) {
    if (b.frame === null || b.frame === '') newFrame = null;
    else if (typeof b.frame === 'string' && ownsBadge(u, b.frame) && frameOf(b.frame)) newFrame = b.frame;
    else return res.status(400).json({ error: 'You can only wear a frame you own' });
  }
  let newServerTag; // wear the tag of one of the servers the person is in (null or '' = wear none)
  if (b.serverTag !== undefined) {
    const t = serverTagLib.cleanWorn(b.serverTag, u, db().servers);
    if (t.error) return res.status(400).json({ error: t.error });
    newServerTag = t.value;
  }
  let newTheme, newGradient; // a gradient profile theme: a free one, one the person bought, or their own custom gradient (undefined = unchanged, null = take it off)
  if (b.profileTheme !== undefined) {
    const copy = { profileThemes: u.profileThemes, profileGradient: u.profileGradient };
    const t = credits.pthemes.wear(copy, b.profileTheme, b.profileGradient); // a dry run on a copy, so a rejected request changes nothing
    if (!t.ok) return res.status(t.status).json({ error: t.error });
    newTheme = b.profileTheme || null;
    if (newTheme === credits.pthemes.CUSTOM_ID) newGradient = copy.profileGradient; // the cleaned colours and angle
  }
  if (b.displayName !== undefined) {
    const n = cleanName(b.displayName, 32, 'Display name');
    if (n.error) return res.status(400).json({ error: n.error });
  }
  const badText = (b.displayName !== undefined && appropriate.problem(clip(b.displayName, 32), 'displayName')) || (b.bio !== undefined && appropriate.problem(clip(b.bio, 190), 'bio'));
  if (badText) return res.status(400).json({ error: badText });
  let newUsername;
  if (b.username !== undefined && str(b.username).trim() !== u.username) {
    newUsername = str(b.username).trim().replace(/^@/, '');
    if (!/^[a-zA-Z0-9_]{3,20}$/.test(newUsername)) return res.status(400).json({ error: 'Username must be 3-20 letters, numbers or underscores' });
    const badUser = appropriate.problem(newUsername, 'username');
    if (badUser) return res.status(400).json({ error: badUser });
    // someone told to change a flagged username must be able to do it now, not after the one-week wait
    const mustChange = appropriate.scan(u).some((i) => i.field === 'username');
    const wait = mustChange ? 0 : (u.usernameChangedAt || 0) + USERNAME_COOLDOWN_MS - now();
    if (wait > 0) {
      const when = new Date(u.usernameChangedAt + USERNAME_COOLDOWN_MS).toISOString();
      return res.status(429).json({ error: 'You can only change your username once every 7 days', availableAt: when });
    }
    if (usernameTaken(newUsername, u.id)) return res.status(409).json({ error: 'Username already taken' });
  }

  let newEmail;
  if (b.email !== undefined && str(b.email).trim().toLowerCase() !== (u.email || '')) {
    newEmail = security.cleanEmail(b.email); // an account that has an email cannot clear it
    if (!newEmail) return res.status(400).json({ error: 'Enter a valid email address' });
    if (!mailer.enabled() && emailTaken(newEmail, u.id)) return res.status(409).json({ error: 'An account with this email already exists' }); // see register: with verification on, the answer must not depend on who is registered
  }

  if (newEmail && security.emailKey(newEmail) !== security.emailKey(u.email || '')) { delete u.emailRecovery; delete u.emailReset; } // a changed address must not inherit email recovery: turn it on again with the password
  if (newEmail) { u.email = newEmail; if (mailer.enabled()) u.emailVerified = false; } // a new address must be verified again
  if (newUsername !== undefined) {
    // Someone who never picked a display name keeps showing their username.
    if (u.displayName === u.username && (b.displayName === undefined || b.displayName === u.displayName)) { u.displayName = newUsername; delete b.displayName; }
    u.username = newUsername;
    u.usernameChangedAt = now();
  }
  if (newLinks !== undefined) u.links = newLinks;
  if (newPronouns !== undefined) { if (newPronouns) u.pronouns = newPronouns; else delete u.pronouns; }
  if (newGames !== undefined) { if (newGames.length) u.games = newGames; else delete u.games; }
  if (newSongTitle !== undefined && u.song) u.song = { ...u.song, title: newSongTitle };
  if (newTheme !== undefined) { if (newTheme) u.profileTheme = newTheme; else delete u.profileTheme; }
  if (newGradient) u.profileGradient = newGradient; // kept when they switch to a preset, so their own design is still there next time
  if (newHidden !== undefined) { if (newHidden.length) u.hiddenBadges = newHidden; else delete u.hiddenBadges; }
  if (newFrame !== undefined) { if (newFrame) u.frame = newFrame; else delete u.frame; }
  if (newServerTag !== undefined) { if (newServerTag) u.serverTag = newServerTag; else delete u.serverTag; }
  if (b.avatarLogo !== undefined) u.avatarLogo = !!b.avatarLogo;
  if (b.displayName !== undefined) u.displayName = clip(b.displayName, 32).trim() || u.username;
  if (b.lang !== undefined && LANGS.includes(b.lang)) u.lang = b.lang;
  if (b.translateMessages !== undefined) { if (b.translateMessages === true) u.translateMessages = true; else delete u.translateMessages; } // "Translate messages": off until they tick it
  if (b.bio !== undefined) u.bio = clip(b.bio, 190);
  if (b.avatarEmoji !== undefined) u.avatarEmoji = clip(b.avatarEmoji, 8);
  for (const k of ['avatarColor', 'bannerColor', 'accentColor']) if (b[k] !== undefined && hex.test(b[k])) u[k] = b[k];
  nameStyle.apply(u, b); // nameFont and nameGradient
  if (b.status !== undefined && ['online', 'idle', 'dnd', 'invisible'].includes(b.status)) u.status = b.status;
  if (b.showActivity !== undefined) { // "Show what I'm playing": off removes the game straight away and nothing is shown or stored while it stays off
    if (b.showActivity === false) { u.showActivity = false; activityLib.clear(activities, u.id); } else delete u.showActivity;
  }
  if (b.bannerBlur !== undefined) { if (b.bannerBlur === true) u.bannerBlur = true; else delete u.bannerBlur; } // "Blur my banner behind my profile": off until they tick it
  settleNameWarning(u); // they fixed what was flagged: the warning is over
  store.save();
  emitUserUpdate(u);
  broadcastPresence(u.id);
  let mailFailed = false;
  if (newEmail && needsVerify(u)) { try { await issueCode(u); } catch (e) { mailFailed = true; console.error('verification email failed:', e.message); } }
  res.json({ user: ownUser(u), mailFailed });
});

// A new message changes the storage number by a few hundred bytes, so tell the person's apps once the usage cache (10 s) has had time to refresh.
const msgStorageTimers = new Map();
function noteMessageStorage(uid) {
  if (!uid || msgStorageTimers.has(uid)) return;
  msgStorageTimers.set(uid, setTimeout(() => { msgStorageTimers.delete(uid); if (storageApi) storageApi.push(uid); }, 11_000).unref());
}

// ----- profile images (avatar / banner) -----
// The browser resizes and re-encodes the picture before upload; the server still checks the real
// file signature and dimensions, never the Content-Type header. Images are stored encrypted in the
// database and served from an unguessable URL, so they work in plain <img> tags.
// animField / animSize: where the animated copy goes and how big it is (smaller than the still, so it stays light for everyone who looks at the profile)
const IMAGE_RULES = {
  avatar: { field: 'avatarImage', maxDim: 500, animField: 'avatarAnim', animSize: { w: 256, h: 256 } },
  banner: { field: 'bannerImage', maxDim: 4096, animField: 'bannerAnim', animSize: { w: 960, h: 240 } },
};
const rawGif = express.raw({ type: 'image/gif', limit: animated.LIMITS.maxInput });
// the crop window the browser used for the still picture: ?x=&y=&zoom= (see Cropper.jsx)
const cropOf = (q) => ({ x: Number(q.x), y: Number(q.y), zoom: Number(q.zoom) });
const uploadHits = new Map();
function uploadLimiter(req, res, next) {
  const t = now();
  const arr = (uploadHits.get(req.user.id) || []).filter((x) => t - x < 60_000);
  if (arr.length >= 10) return res.status(429).json({ error: 'Too many uploads, try again in a minute' });
  arr.push(t);
  uploadHits.set(req.user.id, arr);
  next();
}
const rawImage = express.raw({ type: ['image/png', 'image/jpeg', 'image/webp'], limit: '1mb' });

// A new (or removed) still picture also drops the animated copy of the old one: the browser uploads the animated copy after the still one.
async function setProfileImage(u, field, buf) {
  const old = u[field];
  const rule = Object.values(IMAGE_RULES).find((r) => r.field === field);
  const oldAnim = rule ? u[rule.animField] : null;
  u[field] = buf ? await store.putImage(buf) : null;
  if (rule) delete u[rule.animField];
  await store.flush(); // make sure the profile points at the new image before the old one is deleted
  await store.deleteImage(old);
  await store.deleteImage(oldAnim);
  emitUserUpdate(u);
  if (storageApi) storageApi.push(u.id);
  return selfView(u);
}

// Sets (buf = a finished GIF) or removes (null) the animated copy of a profile picture.
async function setProfileAnim(u, rule, buf) {
  const old = u[rule.animField];
  if (buf) u[rule.animField] = await store.putImage(buf); else delete u[rule.animField];
  await store.flush();
  await store.deleteImage(old);
  emitUserUpdate(u);
  if (storageApi) storageApi.push(u.id);
  return selfView(u);
}

for (const [kind, rule] of Object.entries(IMAGE_RULES)) {
  // The original GIF plus the crop window; the still picture has to be there already (the animated copy only adds to it).
  app.put(`/api/me/${kind}/animated`, auth, uploadLimiter, rawGif, ah(async (req, res) => {
    if (!req.user[rule.field]) return res.status(400).json({ error: 'Save the picture first, then add the animation' });
    let out;
    try { out = await animated.makeAnimated(req.body, rule.animSize, cropOf(req.query)); }
    catch (e) { return res.status(e.status || 400).json({ error: e.message }); }
    if (!out) return res.json({ user: selfView(req.user) }); // a GIF with one frame: the still picture is all there is
    res.json({ user: await setProfileAnim(req.user, rule, out.buf) });
  }));
  app.delete(`/api/me/${kind}/animated`, auth, ah(async (req, res) => {
    res.json({ user: await setProfileAnim(req.user, rule, null) });
  }));
}

for (const [kind, rule] of Object.entries(IMAGE_RULES)) {
  app.put(`/api/me/${kind}`, auth, uploadLimiter, rawImage, ah(async (req, res) => {
    const buf = req.body;
    if (!Buffer.isBuffer(buf) || !buf.length) return res.status(400).json({ error: 'Choose a PNG, JPEG or WebP image' });
    const info = sniffImage(buf);
    if (!info) return res.status(400).json({ error: 'That file is not a valid PNG, JPEG or WebP image' });
    if (info.width > rule.maxDim || info.height > rule.maxDim) return res.status(400).json({ error: `Image is too large (max ${rule.maxDim}px per side)` });
    res.json({ user: await setProfileImage(req.user, rule.field, buf) });
  }));
  app.delete(`/api/me/${kind}`, auth, ah(async (req, res) => {
    res.json({ user: await setProfileImage(req.user, rule.field, null) });
  }));
}

// ----- profile song -----
// A short clip (an MP3, M4A, OGG, WAV or WebM file, up to 1 MB and 30 seconds) that plays on the person's profile card. The bytes sit in the
// images table (encrypted like everything else there); u.song = { id, title, mime } points at them. The id is unguessable, so a plain <audio> tag
// can load it, and the route supports Range requests because Safari will not play audio it cannot seek in. Nothing plays on its own with sound:
// the card starts muted and the viewer presses the speaker (client/src/ProfileSong.jsx).
const rawSong = express.raw({ type: profileLib.SONG_TYPES, limit: profileLib.LIMITS.songBytes + 4096 });
async function setProfileSong(u, song) {
  const old = u.song && u.song.id;
  if (song) u.song = song; else delete u.song;
  await store.flush(); // the profile points at the new bytes before the old ones go
  if (old && old !== (song && song.id)) await store.deleteImage(old);
  emitUserUpdate(u);
  return selfView(u);
}
app.put('/api/me/song', auth, uploadLimiter, rawSong, ah(async (req, res) => {
  if (req.user.bot) return res.status(403).json({ error: 'Bots cannot have a profile song' });
  const pic = profileLib.checkSong(req.body);
  if (pic.error) return res.status(400).json({ error: pic.error });
  const id = await store.putImage(pic.data);
  const title = profileLib.cleanSongTitle(req.query.title, '');
  if (!db().users[req.user.id]) { await store.deleteImage(id); return res.status(409).json({ error: 'This account no longer exists' }); } // removed while uploading
  res.json({ user: await setProfileSong(req.user, { id, title, mime: pic.mime }) });
}));
app.delete('/api/me/song', auth, ah(async (req, res) => {
  res.json({ user: await setProfileSong(req.user, null) });
}));
app.get('/api/songs/:id', ah(async (req, res) => {
  if (!profileLib.isSongId(req.params.id)) return res.status(404).json({ error: 'Not found' });
  const buf = await store.getImage(req.params.id);
  const kind = buf && profileLib.sniffAudio(buf); // a picture with this id is not a song: 404
  if (!kind) return res.status(404).json({ error: 'Not found' });
  const headers = {
    'Content-Type': kind.mime,
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'public, max-age=31536000, immutable', // a new song gets a new id
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'",
  };
  const range = profileLib.parseRange(req.headers.range, buf.length);
  if (range === 'bad') return res.status(416).set({ ...headers, 'Content-Range': `bytes */${buf.length}` }).end();
  if (range) return res.status(206).set({ ...headers, 'Content-Range': `bytes ${range.start}-${range.end}/${buf.length}`, 'Content-Length': String(range.end - range.start + 1) }).end(buf.subarray(range.start, range.end + 1));
  res.set(headers).send(buf);
}));

// ----- the pickers behind "Favorite games" and "Profile song" -----
// Games: the built-in list (gamecatalog.js) comes in one go and is searched in the browser; /api/games/search adds Steam's store search so any Steam game can be
// found. Songs: /api/music/search looks songs up in the iTunes Search API (music.js) and PUT /api/me/track saves the one the person picked. The browser only ever sends
// the track id: the server looks the song up itself and keeps what Apple returned, so a profile can never point at a picture or sound from somewhere else.
const lookupHits = new Map();
function lookupLimiter(req, res, next) {
  const t = now();
  const arr = (lookupHits.get(req.user.id) || []).filter((x) => t - x < 60_000);
  if (arr.length >= 40) return res.status(429).json({ error: 'Slow down, try again in a moment' }); // typing in a search box asks a few times a second
  arr.push(t); lookupHits.set(req.user.id, arr);
  next();
}
app.get('/api/games/catalog', auth, (_req, res) => {
  res.set('Cache-Control', 'private, max-age=86400');
  res.json({ games: gameCatalog.LIST });
});
const steamFinds = new Map();
app.get('/api/games/search', auth, lookupLimiter, async (req, res) => {
  const q = clip(req.query.q, 40).trim();
  if (q.length < 2) return res.json({ games: [] });
  const key = q.toLowerCase();
  const hit = steamFinds.get(key);
  if (hit && now() - hit.at < 600_000) return res.json({ games: hit.games });
  try {
    const r = await fetch(`https://store.steampowered.com/api/storesearch/?term=${encodeURIComponent(q)}&l=english&cc=US`, { signal: AbortSignal.timeout(6000) });
    // Steam refusing the search itself is not an outage. 429 means Steam is rate limiting us (tell the browser to wait, do not cache); any other 4xx means it
    // did not accept this search term, so there is nothing to find: an empty list, remembered for a while like any other answer. Only 5xx and network errors are a 502.
    if (r.status === 429) { res.set('Retry-After', '60'); return res.status(503).json({ error: 'The game search is busy. Try again in a minute. The built-in list still works.' }); }
    if (r.status >= 400 && r.status < 500) { if (steamFinds.size > 500) steamFinds.clear(); steamFinds.set(key, { at: now(), games: [] }); return res.json({ games: [] }); }
    if (!r.ok) throw new Error('bad status');
    const body = await r.json();
    const games = (Array.isArray(body.items) ? body.items : [])
      .filter((i) => i && (i.type === undefined || i.type === 'app') && Number.isInteger(i.id) && i.id > 0 && typeof i.name === 'string' && i.name.trim())
      .slice(0, 12).map((i) => ({ name: Array.from(i.name.trim()).slice(0, profileLib.LIMITS.gameName).join(''), app: i.id }));
    if (steamFinds.size > 500) steamFinds.clear();
    steamFinds.set(key, { at: now(), games });
    res.json({ games });
  } catch { res.status(502).json({ error: 'Could not reach the game search. The built-in list still works.' }); }
});
app.get('/api/music/search', auth, lookupLimiter, async (req, res) => {
  const q = clip(req.query.q, 80).trim();
  if (q.length < 2) return res.json({ tracks: [] });
  try { res.json({ tracks: await musicLib.search(q) }); }
  catch { res.status(502).json({ error: 'Could not reach the music search. Try again in a moment.' }); }
});
app.put('/api/me/track', auth, lookupLimiter, ah(async (req, res) => {
  if (req.user.bot) return res.status(403).json({ error: 'Bots cannot have a profile song' });
  const tid = Number(req.body && req.body.tid);
  if (!Number.isInteger(tid) || tid <= 0) return res.status(400).json({ error: 'Pick a song from the search' });
  const sec = musicLib.cleanSection(req.body && req.body.start, req.body && req.body.end); // the part of the 30 second preview to play (none = all of it)
  if (sec.error) return res.status(400).json({ error: sec.error });
  let track;
  try { track = await musicLib.lookup(tid); }
  catch { return res.status(502).json({ error: 'Could not reach the music search. Try again in a moment.' }); }
  if (!track) return res.status(404).json({ error: 'That song was not found, or it has no preview' });
  res.json({ user: await setProfileSong(req.user, { kind: 'track', ...track, ...(sec.section || {}) }) }); // an uploaded clip it replaces is deleted by setProfileSong
}));

app.get('/api/images/:id', ah(async (req, res) => {
  const buf = await store.getImage(req.params.id);
  const info = buf && sniffAny(buf); // a GIF here is the animated copy of a picture
  if (!info) return res.status(404).json({ error: 'Not found' });
  res.set({
    'Content-Type': info.mime,
    'Cache-Control': 'public, max-age=31536000, immutable', // a new upload gets a new id
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'",
  });
  // ?still=1: the first frame only. A still picture is cut at its real end, so pictures stored before uploads were trimmed do not serve trailing bytes either.
  res.send(info.mime === 'image/gif' ? (req.query.still ? stillGif(buf) || buf : buf) : trimImage(buf));
}));

// ----- custom emoji -----
// An emoji is a small picture with a name. db.emojis[id] = { id, name, ownerId, imageId, mime, animated,
// width, height, hash, createdAt, reports: [userId], disabled }. Each user has a library
// (user.emojiLib = [{ id, name }]) of emoji they uploaded or saved from other people. Messages refer
// to an emoji as <:name:id>, reactions as c:id. Pictures are served from an unguessable URL, like
// profile pictures, so they work in plain <img> tags.
const EMOJI = { maxBytes: 256 * 1024, minDim: 16, maxDim: 512, maxRatio: 2, maxOwned: 50, maxLib: 100, reportsToDisable: 3, maxStrikes: 2 };
const EMOJI_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
// Names are checked against this list after removing look-alike characters. Short words only match a
// whole word (so "cucumber" is fine); longer ones match anywhere. The list lives in appropriate.js and is shared with usernames,
// display names, bios and server names. Extend it with EMOJI_BLOCKED_WORDS=a,b,c or NAME_BLOCKED_WORDS=a,b,c
const BLOCKED_WORDS = appropriate.WORDS;
function checkEmojiName(name) {
  if (!/^[a-z0-9_]{2,32}$/.test(name)) return 'Names are 2-32 characters: lowercase letters, numbers and underscores';
  const fold = (s) => s.replace(/0/g, 'o').replace(/[1!|]/g, 'i').replace(/3/g, 'e').replace(/[4@]/g, 'a').replace(/[5$]/g, 's').replace(/7/g, 't');
  const tokens = name.split('_').map(fold);
  const joined = tokens.join('');
  for (const w of BLOCKED_WORDS) if (tokens.includes(w) || (w.length >= 5 && joined.includes(w))) return 'That name is not allowed';
  return null;
}
const liveEmoji = (id) => { const e = db().emojis[id]; return e && !e.disabled ? e : null; };
const ownedBy = (uid) => Object.values(db().emojis).filter((e) => e.ownerId === uid);
const emojiView = (e, uid, alias) => ({ id: e.id, name: alias || e.name, animated: e.animated, w: e.width, h: e.height, mine: e.ownerId === uid });
const libOf = (u) => (u.emojiLib || (u.emojiLib = []));
const rawEmoji = express.raw({ type: EMOJI_TYPES, limit: EMOJI.maxBytes });

app.get('/api/emoji/mine', auth, (req, res) => {
  const lib = libOf(req.user);
  const keep = lib.filter((x) => liveEmoji(x.id)); // drop entries whose emoji was deleted or removed after reports
  if (keep.length !== lib.length) { req.user.emojiLib = keep; store.save(); }
  res.json({ emoji: keep.map((x) => emojiView(db().emojis[x.id], req.user.id, x.name)), limits: { owned: EMOJI.maxOwned, library: EMOJI.maxLib, bytes: EMOJI.maxBytes } });
});

// Every check runs here: the browser's own checks are only for quick feedback.
app.put('/api/emoji', auth, uploadLimiter, rawEmoji, ah(async (req, res) => {
  const u = req.user;
  const fail = (status, error, extra = {}) => res.status(status).json({ error, ...extra });
  const buf = req.body;
  if (!Buffer.isBuffer(buf) || !buf.length) return fail(400, 'Choose a PNG, JPEG, WebP or GIF image');
  const name = String(req.query.name || '').trim().toLowerCase();
  const nameErr = checkEmojiName(name);
  if (nameErr) return fail(400, nameErr);
  const mine = ownedBy(u.id);
  if (mine.filter((e) => e.disabled).length >= EMOJI.maxStrikes) return fail(403, 'Uploads are turned off for your account because your emoji were reported');
  if (mine.filter((e) => !e.disabled).length >= EMOJI.maxOwned) return fail(400, `You can upload up to ${EMOJI.maxOwned} emoji`);
  if (libOf(u).length >= EMOJI.maxLib) return fail(400, `Your emoji list is full (${EMOJI.maxLib})`);
  if (libOf(u).some((x) => x.name === name)) return fail(409, `You already have an emoji named :${name}:`);

  let data = buf, info;
  const gif = buf.toString('latin1', 0, 3) === 'GIF';
  if (gif) {
    info = cleanGif(buf);
    if (!info) return fail(400, 'That GIF is damaged or has too many frames (max 150)');
    data = info.buf;
    info.mime = 'image/gif';
  } else {
    info = sniffImage(buf);
    if (!info) return fail(400, 'That file is not a valid PNG, JPEG, WebP or GIF image');
  }
  if (info.width < EMOJI.minDim || info.height < EMOJI.minDim) return fail(400, `Too small: emoji must be at least ${EMOJI.minDim}x${EMOJI.minDim} pixels`);
  if (info.width > EMOJI.maxDim || info.height > EMOJI.maxDim) return fail(400, `Too large: emoji can be at most ${EMOJI.maxDim}x${EMOJI.maxDim} pixels`);
  if (Math.max(info.width, info.height) / Math.min(info.width, info.height) > EMOJI.maxRatio) return fail(400, 'Emoji should be roughly square (no more than twice as wide as tall)');
  if (data.length > EMOJI.maxBytes) return fail(400, 'Emoji is too large (max 256 KB)');

  const hash = crypto.createHash('sha256').update(data).digest('hex');
  const same = Object.values(db().emojis).find((e) => e.hash === hash);
  if (same?.disabled) return fail(400, 'This image was removed after reports and cannot be uploaded again');
  if (same) return fail(409, 'Someone already uploaded this exact image', { existing: emojiView(same, u.id), alreadySaved: libOf(u).some((x) => x.id === same.id) });

  const imageId = await store.putImage(data);
  const dup = Object.values(db().emojis).find((e) => e.hash === hash); // someone may have uploaded it while we were saving
  if (dup) { await store.deleteImage(imageId); return fail(409, 'Someone already uploaded this exact image', { existing: emojiView(dup, u.id), alreadySaved: libOf(u).some((x) => x.id === dup.id) }); }
  const e = { id: store.id(), name, ownerId: u.id, imageId, mime: info.mime, animated: gif && info.frames > 1,
    width: info.width, height: info.height, hash, createdAt: now(), reports: [], disabled: false };
  db().emojis[e.id] = e;
  libOf(u).push({ id: e.id, name });
  await store.flush();
  res.json({ emoji: emojiView(e, u.id) });
}));

app.post('/api/emoji/:id/save', auth, (req, res) => {
  const e = liveEmoji(req.params.id);
  if (!e) return res.status(404).json({ error: 'That emoji is no longer available' });
  const lib = libOf(req.user);
  const have = lib.find((x) => x.id === e.id);
  if (have) return res.json({ emoji: emojiView(e, req.user.id, have.name) });
  if (lib.length >= EMOJI.maxLib) return res.status(400).json({ error: `Your emoji list is full (${EMOJI.maxLib})` });
  let name = e.name, n = 2; // keep names unique inside your own list
  while (lib.some((x) => x.name === name)) name = e.name.slice(0, 29) + '_' + n++;
  lib.push({ id: e.id, name });
  store.save();
  res.json({ emoji: emojiView(e, req.user.id, name) });
});

// the owner deletes the emoji for everyone; anyone else just removes it from their own list
app.delete('/api/emoji/:id', auth, ah(async (req, res) => {
  const e = db().emojis[req.params.id];
  if (!e) return res.json({ ok: true });
  if (e.ownerId === req.user.id && !e.disabled) {
    delete db().emojis[e.id];
    await store.deleteImage(e.imageId);
    for (const x of Object.values(db().users)) if (x.emojiLib) x.emojiLib = x.emojiLib.filter((l) => l.id !== e.id);
  } else req.user.emojiLib = libOf(req.user).filter((l) => l.id !== e.id);
  store.save();
  res.json({ ok: true });
}));

// Enough different people reporting an emoji switches it off for everyone. The picture is deleted but
// its fingerprint is kept, so the same image cannot be uploaded again.
app.post('/api/emoji/:id/report', auth, ah(async (req, res) => {
  const e = db().emojis[req.params.id];
  if (!e) return res.status(404).json({ error: 'Not found' });
  if (e.ownerId === req.user.id) return res.status(400).json({ error: 'You cannot report your own emoji' });
  if (!e.reports.includes(req.user.id)) e.reports.push(req.user.id);
  req.user.emojiLib = libOf(req.user).filter((l) => l.id !== e.id);
  if (!e.disabled && e.reports.length >= EMOJI.reportsToDisable) {
    e.disabled = true;
    const gone = e.imageId;
    e.imageId = null;
    await store.deleteImage(gone);
    for (const x of Object.values(db().users)) if (x.emojiLib) x.emojiLib = x.emojiLib.filter((l) => l.id !== e.id);
  }
  store.save();
  res.json({ ok: true, disabled: e.disabled });
}));

// ----- theme gallery (rules in themegallery.js) -----
// A theme is three values (light/dark, background, accent), so publishing one cannot carry code or pictures. A person uses a gallery theme
// as their own look (stored on their device, like any custom theme) or an owner applies one to a server through the ordinary server theme.
const themesList = () => Object.values(db().themes);
const liveTheme = (id) => { const t = db().themes[id]; return t && !t.hidden ? t : null; };
app.get('/api/themes', auth, (req, res) => {
  const q = req.query || {};
  res.json(gallery.list(themesList(), db().users, { sort: ['new', 'az', 'za'].includes(q.sort) ? q.sort : 'popular', mode: q.mode, q: String(q.q || ''), offset: q.offset, uid: req.user.id }));
});
app.get('/api/themes/mine', auth, (req, res) => {
  const mine = themesList().filter((t) => t.ownerId === req.user.id && !t.hidden).sort((a, b) => b.createdAt - a.createdAt);
  res.json({ themes: mine.map((t) => gallery.view(t, req.user.id, db().users)), limits: { owned: gallery.THEME.maxOwned } });
});
app.put('/api/themes', auth, (req, res) => {
  const checked = gallery.checkPublish(req.body, BLOCKED_WORDS);
  if (checked.error) return res.status(400).json({ error: checked.error });
  const { name, description, seed } = checked.ok;
  const limit = gallery.publishLimit(themesList(), req.user.id, seed, now());
  if (limit) return res.status(429).json({ error: limit });
  const t = { id: store.id(), name, description, seed, ownerId: req.user.id, createdAt: now(), uses: 0, reports: [], hidden: false };
  db().themes[t.id] = t;
  store.save();
  res.json({ theme: gallery.view(t, req.user.id, db().users) });
});
// counts one use per person (the theme itself is applied by the client: on the device, or through the server settings)
app.post('/api/themes/:id/use', auth, (req, res) => {
  const t = liveTheme(req.params.id);
  if (!t) return res.status(404).json({ error: 'That theme is no longer available' });
  const used = req.user.themeUses || (req.user.themeUses = []);
  if (!used.includes(t.id) && t.ownerId !== req.user.id) {
    used.push(t.id);
    if (used.length > 300) used.splice(0, used.length - 300);
    t.uses = (t.uses || 0) + 1;
    store.save();
  }
  res.json({ theme: gallery.view(t, req.user.id, db().users) });
});
app.delete('/api/themes/:id', auth, (req, res) => {
  const t = db().themes[req.params.id];
  if (!t) return res.json({ ok: true });
  if (t.ownerId !== req.user.id) return res.status(403).json({ error: 'Only the person who published a theme can delete it' });
  delete db().themes[t.id]; // people already using its colours keep them: those are stored on their device or on their server
  store.save();
  res.json({ ok: true });
});
app.post('/api/themes/:id/report', auth, (req, res) => {
  const t = db().themes[req.params.id];
  if (!t || t.hidden) return res.status(404).json({ error: 'Not found' });
  if (t.ownerId === req.user.id) return res.status(400).json({ error: 'You cannot report your own theme' });
  gallery.addReport(t, req.user.id, now());
  if (gallery.shouldHide(t, db().users, now())) t.hidden = true;
  store.save();
  res.json({ ok: true });
});

app.get('/api/emoji/:id/image', ah(async (req, res) => {
  const e = liveEmoji(req.params.id);
  const buf = e && await store.getImage(e.imageId);
  if (!buf) return res.status(404).json({ error: 'Not found' });
  res.set({ 'Content-Type': e.mime, 'Cache-Control': 'public, max-age=604800, immutable', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'" });
  // ?still=1: an animated emoji's first frame only, so chat stays calm until someone hovers over it (other types are sent as they are)
  res.send(e.mime === 'image/gif' && req.query.still ? stillGif(buf) || buf : buf);
}));

// ----- message attachments -----
// Files are uploaded first (raw bytes), then referenced by id when the message is sent. For DMs the
// browser encrypts the bytes with the conversation key, so the server only ever holds ciphertext.
const fileHits = new Map();
function fileLimiter(req, res, next) {
  const t = now();
  const arr = (fileHits.get(req.user.id) || []).filter((x) => t - x < 60_000);
  if (arr.length >= 20) return res.status(429).json({ error: 'Too many uploads, try again in a minute' });
  arr.push(t);
  fileHits.set(req.user.id, arr);
  next();
}
// A voice message is an audio attachment named by the recorder (client/src/files.js): 'voice-message-<seconds>s.<ext>'.
const VOICE_NAME = /^voice-message-\d{1,4}s\.(webm|ogg|m4a)$/;
const isVoiceAtt = (name, type) => VOICE_NAME.test(String(name || '')) && /^audio\//.test(String(type || ''));
// scope string a user may upload to / read from, or null. `voice` = the upload is a recorded voice message (needs Send voice messages, not Attach files)
function fileScope(uid, kind, target, voice = false) {
  if (kind === 'channel') {
    const f = channelFor(target, uid);
    if (!f) return null;
    const mine = chanPerms.channelPerms(f.server, f.channel, uid);
    return mine.has('sendMessages') && (voice ? mine.has('sendVoiceMessages') : mine.has('attachFiles')) ? 'channel:' + f.channel.id : null;
  }
  if (kind === 'dm') return db().users[target] && target !== uid && canDm(uid, target) ? 'dm:' + convoKey(uid, target) : null;
  if (kind === 'group') { const g = groups.memberOf(target, uid); return g ? 'group:' + g.id : null; }
  return null;
}
function canReadScope(uid, scope) {
  const [kind, rest] = String(scope).split(/:(.*)/s);
  if (kind === 'channel') return !!channelFor(rest, uid);
  if (kind === 'dm') return rest.split(':').includes(uid);
  if (kind === 'group') return !!groups.memberOf(rest, uid);
  return false;
}
app.post('/api/files', auth, safetyHeader, fileLimiter, express.raw({ type: '*/*', limit: MAX_FILE + FILE_SLACK }), ah(async (req, res) => {
  const buf = req.body;
  if (!Buffer.isBuffer(buf) || !buf.length) return res.status(400).json({ error: 'Choose a file to send' });
  const upMime = /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/i.test(String(req.query.mime || '')) ? String(req.query.mime).toLowerCase() : '';
  const upName = String(req.query.name || '').slice(-120);
  const voiceUp = req.query.kind === 'channel' && isVoiceAtt(upName, upMime) && buf.length <= 10 * 1024 * 1024;
  const scope = fileScope(req.user.id, req.query.kind, String(req.query.target || ''), voiceUp);
  if (!scope) return res.status(403).json({ error: 'You cannot send files here' });
  if (req.query.kind !== 'dm' && buf.length > MAX_FILE) return res.status(413).json({ error: `File is too large for this server (max ${Math.round(MAX_FILE / 1024 ** 2)} MB)` });
  // A channel file is not encrypted, so it is looked at here (before anything is made room for). DM and group files are ciphertext:
  // the sender's app checks those, and the readers' apps check them again.
  let real = null;
  if (req.query.kind === 'channel') {
    real = mediacheck.sniff(buf);
    await mediacheck.guardChat(buf);
    // a recorded voice message must really be audio: a zip or a PDF with a voice message's name is refused
    if (voiceUp && real.kind !== 'audio' && real.kind !== 'video' && real.kind !== 'unknown') return res.status(403).json({ error: 'You cannot send files here' });
  }
  // How much this person may keep: the plan (Plus 10 GB, Premium 20 GB) or the free limit.
  const sub = storagePlan.isSubscriber(req.user, now());
  // The upload limit a person may set in Storage (free or Plus, optional) is per file: one upload bigger than it is refused. It does not
  // count their total storage. DM and group files are encrypted in the browser, which adds a few bytes.
  const mine = storagePlan.customLimitOf(req.user);
  if (mine !== null && buf.length > mine + (req.query.kind === 'channel' ? 0 : FILE_SLACK)) {
    return res.status(413).json({ error: `This file is over the upload limit you set (${Math.round(mine / 1024 ** 2)} MB). You can change it in Settings > Storage.`, code: 'upload_limit' });
  }
  const limit = sub ? storagePlan.planBytes(req.user) : storageBudget.limitBytes(); // null: a free person with no cap switched on
  if (limit !== null) {
    const used = (await store.userStorage(req.user.id)).total;
    const over = storagePlan.overQuota(used, buf.length, limit);
    if (over) {
      if (sub) return res.status(409).json({ error: 'Your storage is full', code: 'storage_full', ...over, selfSet: false });
      // a free person's own limit (server/storage-budget.js). Over it, new attachments are refused, nothing is deleted, and the app opens the
      // cleanup window (with a Get 10 GB button) through the same 'storage_full' answer a full plan uses.
      return res.status(409).json({ error: used > limit ? 'Attachments are read-only: you are over the free storage limit. Delete some files or get more room, because older files could be removed.' : 'Your free storage is full', code: 'storage_full', ...over,
        readOnly: used > limit, freeLimitMB: storageBudget.view().limitMB, canUpgrade: true, plusBytes: storagePlan.PLAN.bytes });
    }
  }
  if (!sub) {
    // everybody else shares the pool: when it is full, the oldest files of people without a plan make way
    const out = await storagePlan.makeRoom({ store, bytes: buf.length + 64, protect: storagePlan.protectedIds(db(), now()) });
    if (out.length) flagGone(out);
  }
  // the kind of file and its name (for the person's own file list in Storage; only they ever see it)
  const mime = /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/i.test(String(req.query.mime || '')) ? String(req.query.mime).toLowerCase().slice(0, 100) : '';
  const ext = /^[a-z0-9]{1,10}$/i.test(String(req.query.ext || '')) ? String(req.query.ext).toLowerCase() : '';
  const fname = String(req.query.name || '').replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(-120);
  const fid = await store.putFile(buf, { owner: req.user.id, scope, size: buf.length, mime, ext, fname, ...(real ? { kind: real.kind, real: real.mime } : {}) });
  if (storageApi) storageApi.push(req.user.id);
  res.json({ id: fid });
}));
app.get('/api/files/:id', auth, safetyHeader, ah(async (req, res) => {
  const meta = await store.fileMeta(req.params.id);
  if (!meta || !canReadScope(req.user.id, meta.scope) || (!meta.attached && meta.owner !== req.user.id)) return res.status(404).json({ error: 'Not found' });
  res.set({
    'Content-Type': 'application/octet-stream',
    'Cache-Control': 'private, max-age=86400, immutable',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'",
    'Content-Disposition': 'attachment',
  });
  const bytes = await store.getFileBytes(req.params.id);
  if (!bytes) return res.status(404).json({ error: 'Not found' });
  res.send(bytes);
}));
app.delete('/api/files/:id', auth, ah(async (req, res) => { // discard an upload that was never sent
  const meta = await store.fileMeta(req.params.id);
  if (meta && meta.owner === req.user.id && !meta.attached) await store.deleteFiles([req.params.id]);
  res.json({ ok: true });
}));

// GIF search is proxied so the API key stays on the server. Enabled by setting GIPHY_API_KEY.
const gifHits = new Map();
app.get('/api/gifs/config', auth, (_req, res) => res.json({ enabled: !!GIPHY_KEY }));
app.get('/api/gifs', auth, async (req, res) => {
  if (!GIPHY_KEY) return res.status(503).json({ error: 'GIF search is not configured' });
  const t = now();
  const arr = (gifHits.get(req.user.id) || []).filter((x) => t - x < 60_000);
  if (arr.length >= 90) return res.status(429).json({ error: 'Slow down' }); // scrolling loads a page at a time
  arr.push(t); gifHits.set(req.user.id, arr);
  const q = clip(req.query.q, 60).trim();
  const offset = Math.min(450, Math.max(0, parseInt(req.query.offset, 10) || 0)); // GIPHY allows paging to 499
  const limit = 24;
  const url = `https://api.giphy.com/v1/gifs/${q ? 'search' : 'trending'}?api_key=${encodeURIComponent(GIPHY_KEY)}&limit=${limit}&offset=${offset}&rating=pg-13${q ? '&q=' + encodeURIComponent(q) : ''}`;
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(6000) });
    if (!r.ok) throw new Error('bad status');
    const body = await r.json();
    const raw = body.data || [];
    const gifs = raw.map((g) => {
      const im = g.images?.fixed_height || {};
      return { id: String(g.id), title: clip(g.title, 80), url: im.url, w: Number(im.width), h: Number(im.height) };
    }).filter((g) => isGifUrl(g.url) && g.w > 0 && g.h > 0);
    const total = Number(body.pagination?.total_count) || 0;
    const reached = offset + raw.length;
    res.json({ gifs, next: raw.length === limit && reached < Math.min(total || Infinity, 500) ? reached : null });
  } catch { res.status(502).json({ error: 'Could not reach the GIF service' }); }
});

app.get('/api/users/:id', auth, (req, res) => {
  const u = db().users[req.params.id];
  if (!u || u.pendingDelete) return res.status(404).json({ error: 'Not found' });
  res.json({ user: u.id === req.user.id ? selfView(u) : publicUser(u) });
});

// ----- friends -----
// db.friendships[convoKey(a, b)] = { from, to, status: 'pending' | 'friends', createdAt }
const friendship = (a, b) => db().friendships[convoKey(a, b)];
const areFriends = (a, b) => friendship(a, b)?.status === 'friends';
// Who may send a 1:1 DM: friends, plus the site's creator accounts, who may message anyone without being friended (never a bot or a removed account).
// The person they wrote to can answer, but only once a creator has started the conversation, so nobody else can message a creator out of the blue.
// Blocking still wins (checked by the callers).
const canDm = (a, b) => {
  if (areFriends(a, b)) return true;
  const A = db().users[a], B = db().users[b];
  if (!A || !B || A.bot || B.bot || A.deleted || B.deleted) return false;
  if (isCreator(A)) return true;
  return isCreator(B) && store.dmsInConvo(convoKey(a, b)).some((m) => m.from === b);
};
const notifyFriends = (...ids) => ids.forEach((id) => io.to('user:' + id).emit('friends:changed'));
// Tells everyone who is friends with (or has a request with) this person to reload their friends list, after they vanish or come back.
const notifyFriendsOf = (uid) => { for (const f of Object.values(db().friendships)) if (f.from === uid || f.to === uid) notifyFriends(f.from, f.to); };

function friendsView(uid) {
  const out = { friends: [], incoming: [], outgoing: [] };
  for (const f of Object.values(db().friendships)) {
    if (f.from !== uid && f.to !== uid) continue;
    const other = db().users[f.from === uid ? f.to : f.from];
    if (!other || other.pendingDelete) continue;
    if (f.status === 'friends') out.friends.push(publicUser(other));
    else if (f.to === uid) out.incoming.push({ user: publicUser(other), createdAt: f.createdAt });
    else out.outgoing.push({ user: publicUser(other), createdAt: f.createdAt });
  }
  out.friends.sort((a, b) => a.displayName.localeCompare(b.displayName));
  out.incoming.sort((a, b) => b.createdAt - a.createdAt);
  out.outgoing.sort((a, b) => b.createdAt - a.createdAt);
  return out;
}

app.get('/api/friends', auth, (req, res) => res.json(friendsView(req.user.id)));

app.post('/api/friends/request', auth, (req, res) => {
  const me = req.user;
  const name = str(req.body?.username).trim().replace(/^@/, '').toLowerCase();
  if (!name) return res.status(400).json({ error: 'Enter a username' });
  const target = Object.values(db().users).find((u) => !u.bot && !u.pendingDelete && u.username.toLowerCase() === name);
  if (!target) return res.status(404).json({ error: "We couldn't find anyone with that username" });
  if (target.id === me.id) return res.status(400).json({ error: "You can't add yourself" });
  if (hasBlocked(me, target.id)) return res.status(400).json({ error: `You blocked ${target.displayName}. Unblock them first.` });
  if (hasBlocked(target, me.id)) return res.status(400).json({ error: 'We could not send that request.' }); // does not say why

  const f = friendship(me.id, target.id);
  if (f?.status === 'friends') return res.status(400).json({ error: `You're already friends with ${target.displayName}` });
  if (f && f.from === me.id) return res.status(400).json({ error: 'You already sent them a request' });
  if (f) { // they already asked you: that's a yes
    f.status = 'friends';
    f.acceptedAt = now();
    recapCount.friends(f.from, f.to, f.acceptedAt);
    store.save();
    notifyFriends(me.id, target.id);
    introduce(me.id, target.id);
    return res.json({ result: 'friends', user: publicUser(target) });
  }
  const pendingOut = Object.values(db().friendships).filter((x) => x.from === me.id && x.status === 'pending').length;
  if (pendingOut >= 50) return res.status(400).json({ error: 'Too many pending requests' });
  db().friendships[convoKey(me.id, target.id)] = { from: me.id, to: target.id, status: 'pending', createdAt: now() };
  store.save();
  notifyFriends(me.id, target.id);
  introduce(me.id, target.id);
  pushSafe(target.id, 'friend', { title: me.displayName, body: 'sent you a friend request', url: '/app?n=f', tag: 'friend:' + me.id, sender: me.displayName, icon: imgPath(me.avatarImage) });
  res.json({ result: 'sent', user: publicUser(target) });
});

app.post('/api/friends/:id/accept', auth, (req, res) => {
  const f = friendship(req.user.id, req.params.id);
  if (!f || f.status !== 'pending' || f.to !== req.user.id) return res.status(404).json({ error: 'No request from that user' });
  f.status = 'friends';
  f.acceptedAt = now();
  recapCount.friends(f.from, f.to, f.acceptedAt);
  store.save();
  notifyFriends(f.from, f.to);
  res.json({ ok: true });
});

// decline an incoming request, cancel an outgoing one, or remove a friend
app.delete('/api/friends/:id', auth, (req, res) => {
  const key = convoKey(req.user.id, req.params.id);
  const f = db().friendships[key];
  if (!f) return res.status(404).json({ error: 'Not found' });
  delete db().friendships[key];
  store.save();
  notifyFriends(f.from, f.to);
  res.json({ ok: true });
});

// ----- blocking and muting people -----
// user.blocked = ids of people this person blocked. A blocked person cannot send them messages, friend requests or calls, the friendship ends,
// and what they write in a server both of them are in is not shown to the blocker (not in the history, no unread count, no notification).
// user.mutedDms = ids of people whose direct messages stay quiet for this person: no phone push, no desktop card, no unread badge. The messages still arrive.
const SOCIAL_MAX = 1000;
const SOCIAL_ID = /^[0-9a-f]{16}$/;
const socialIds = (u, key) => (Array.isArray(u?.[key]) ? u[key] : []);
const hasBlocked = (u, id) => socialIds(u, 'blocked').includes(id); // did u block id?
const hiddenAccount = (id) => !!db().users[id]?.pendingDelete; // waiting out its 3 days before deletion: nobody else sees it or what it wrote
const blockedEither = (a, b) => hasBlocked(db().users[a], b) || hasBlocked(db().users[b], a) || hiddenAccount(a) || hiddenAccount(b);
// Who this person does not see in channels: people they blocked, and accounts waiting to be deleted.
const hiddenAuthors = (u) => { const blocked = new Set(socialIds(u, 'blocked')); return (id) => blocked.has(id) || hiddenAccount(id); };
const isDmMuted = (u, id) => socialIds(u, 'mutedDms').includes(id);
const socialView = (u) => {
  const list = (key) => socialIds(u, key).map((id) => db().users[id]).filter(Boolean).map(publicUser);
  return { blocked: list('blocked'), muted: list('mutedDms') };
};
const socialChanged = (uid) => io.to('user:' + uid).emit('social:changed'); // the person's other devices reload both lists
function socialTarget(req, res) {
  const id = req.params.id;
  if (typeof id !== 'string' || !SOCIAL_ID.test(id) || id === req.user.id || !db().users[id]) { res.status(404).json({ error: 'Not found' }); return null; }
  return db().users[id];
}
const socialAdd = (u, key, id) => {
  if (!Array.isArray(u[key])) u[key] = [];
  if (u[key].includes(id)) return true;
  if (u[key].length >= SOCIAL_MAX) return false;
  u[key].push(id);
  return true;
};
const socialRemove = (u, key, id) => { u[key] = socialIds(u, key).filter((x) => x !== id); };

app.get('/api/blocks', auth, (req, res) => res.json(socialView(req.user)));

app.post('/api/blocks/:id', auth, (req, res) => {
  const target = socialTarget(req, res);
  if (!target) return;
  const me = req.user;
  if (!socialAdd(me, 'blocked', target.id)) return res.status(400).json({ error: 'You have blocked too many people' });
  // blocking ends the friendship (or a request either way), closes the conversation and hangs up a call between the two
  const key = convoKey(me.id, target.id);
  const f = db().friendships[key];
  if (f) { delete db().friendships[key]; notifyFriends(f.from, f.to); }
  const at = now();
  (me.hiddenDms || (me.hiddenDms = {}))[target.id] = at;
  const c = [...calls.values()].find((x) => (x.a === me.id && x.b === target.id) || (x.a === target.id && x.b === me.id));
  if (c) endCall(c, c.state === 'ringing' ? (c.a === me.id ? 'cancelled' : 'declined') : 'hangup');
  store.save();
  io.to('user:' + me.id).emit('dm:hidden', { userId: target.id, at });
  socialChanged(me.id);
  res.json(socialView(me));
});
app.delete('/api/blocks/:id', auth, (req, res) => {
  const target = socialTarget(req, res);
  if (!target) return;
  socialRemove(req.user, 'blocked', target.id);
  store.save();
  socialChanged(req.user.id);
  res.json(socialView(req.user));
});

app.post('/api/dm-mutes/:id', auth, (req, res) => {
  const target = socialTarget(req, res);
  if (!target) return;
  if (!socialAdd(req.user, 'mutedDms', target.id)) return res.status(400).json({ error: 'You have muted too many people' });
  store.save();
  socialChanged(req.user.id);
  res.json(socialView(req.user));
});
app.delete('/api/dm-mutes/:id', auth, (req, res) => {
  const target = socialTarget(req, res);
  if (!target) return;
  socialRemove(req.user, 'mutedDms', target.id);
  store.save();
  socialChanged(req.user.id);
  res.json(socialView(req.user));
});

// ----- servers & channels -----
const myServers = (uid) => Object.values(db().servers).filter((s) => s.members.includes(uid));

app.get('/api/servers', auth, (req, res) => res.json({ servers: myServers(req.user.id).map((s) => serverView(s, req.user.id)) }));

app.post('/api/servers', auth, (req, res) => {
  const named = cleanName(req.body?.name, 40, 'Server name');
  if (named.error) return res.status(400).json({ error: named.error });
  const name = named.value;
  if (!name) return res.status(400).json({ error: 'Name required' });
  const badServer = appropriate.problem(name, 'server');
  if (badServer) return res.status(400).json({ error: badServer });
  const s = { id: store.id(), name, ownerId: req.user.id, inviteCode: store.inviteCode(), members: [req.user.id], createdAt: now(),
    channels: [{ id: store.id(), name: 'general', type: 'text' }] };
  // A template (standard, business, community, chill) gives the server its channels, categories and roles. Without one it starts with just #general, as before.
  if (req.body?.template !== undefined) {
    if (!templatesLib.IDS.includes(req.body.template)) return res.status(400).json({ error: 'Unknown template' });
    const built = templatesLib.build(req.body.template, store.id);
    s.channels = built.channels;
    if (built.categories.length) s.categories = built.categories;
    if (built.roles.length) s.roles = built.roles;
  }
  db().servers[s.id] = s;
  recapCount.serverMade(s.createdAt);
  store.save();
  joinRooms(req.user.id);
  res.json({ server: serverView(s, req.user.id) });
});

// Publishing: a server must have enough channels before it can pick a visibility.
//   private  = only the users the owner lists can join (with the invite code)
//   unlisted = anyone with the invite code (also how a server that was never published behaves)
//   public   = anyone with the code, and it is meant to show in the server explorer (not built yet)
const PUBLISH_REQ = { text: 3, voice: 2 };            // needed for any visibility
const PUBLIC_REQ = { rules: 1, announcements: 1 };    // public servers also need these
const VISIBILITIES = ['private', 'unlisted', 'public'];
const MAX_ALLOWED = 100, MAX_DESC = 200;
const canJoin = (s, uid) => s.visibility !== 'private' || (s.allowed || []).includes(uid);
function publishCounts(s) {
  const n = { text: 0, voice: 0, rules: 0, announcements: 0 };
  for (const c of s.channels) if (typeOf(c) in n) n[typeOf(c)]++; // to-do and goals channels do not count towards publishing
  return n;
}
const KIND_WORD = { text: 'text channel', voice: 'voice channel', rules: 'rules channel', announcements: 'announcements channel' };
function publishMissing(s, vis) {
  const n = publishCounts(s), need = vis === 'public' ? { ...PUBLISH_REQ, ...PUBLIC_REQ } : PUBLISH_REQ;
  return Object.entries(need).filter(([k, v]) => n[k] < v).map(([k, v]) => `${v - n[k]} more ${KIND_WORD[k]}${v - n[k] === 1 ? '' : 's'}`);
}

app.post('/api/servers/join', inviteLimiter, auth, (req, res) => {
  const code = (typeof req.body?.code === 'string' ? req.body.code : '').trim().toLowerCase();
  const s = Object.values(db().servers).find((x) => x.inviteCode === code);
  if (!s) return res.status(404).json({ error: 'Invalid invite code' });
  if (!s.members.includes(req.user.id) && !canJoin(s, req.user.id)) return res.status(403).json({ error: 'This server is private. Ask the owner to add you.' });
  if (!s.members.includes(req.user.id)) {
    s.members.push(req.user.id);
    (s.joinedAt = s.joinedAt || {})[req.user.id] = Date.now();
    sponsoredLib.noteJoin(s, Date.now());
    if (s.onboarded) delete s.onboarded[req.user.id]; // coming back means answering again
    store.save();
    joinRooms(req.user.id);
    broadcastServer(s);
    for (const m of s.members) introduce(req.user.id, m);
    broadcastPresence(req.user.id);
    dispatchBots(s, 'memberJoin', { user: req.user });
  }
  res.json({ server: serverView(s, req.user.id) });
});

// Channel presets. Channels saved before presets existed have no type and count as text.
const CHANNEL_TYPES = ['text', 'voice', 'rules', 'announcements', 'todo', 'goals'];
const typeOf = (c) => c.type || 'text';
const MAX_RULES = 25, MAX_RULE = 300;

app.post('/api/servers/:id/channels', auth, (req, res) => {
  const s = db().servers[req.params.id];
  if (!s || !can(s, req.user.id, 'manageChannels')) return res.status(403).json({ error: 'You need the Manage channels permission to add channels' });
  const name = clip(req.body?.name, 30).toLowerCase().replace(/[^a-z0-9-_]+/g, '-').replace(/^-+|-+$/g, '');
  if (!name) return res.status(400).json({ error: 'Invalid channel name' });
  const badChannel = appropriate.problem(name, 'channel');
  if (badChannel) return res.status(400).json({ error: badChannel });
  if (s.channels.length >= 30) return res.status(400).json({ error: 'Channel limit reached' });
  const type = req.body?.type === undefined ? 'text' : req.body.type;
  if (!CHANNEL_TYPES.includes(type)) return res.status(400).json({ error: 'Unknown channel type' });
  if (type === 'goals' && s.channels.some((c) => typeOf(c) === 'goals')) return res.status(400).json({ error: 'This server already has a goals channel' });
  const channel = { id: store.id(), name, type };
  if (type === 'rules') channel.rules = [];
  if (type === 'todo') { channel.addRoles = []; channel.todos = []; }
  if (type === 'goals') channel.goals = [];
  const categoryId = req.body?.categoryId;
  if (categoryId) {
    if (!(s.categories || []).some((c) => c.id === categoryId)) return res.status(400).json({ error: 'That category does not exist' });
    channel.categoryId = categoryId;
  }
  s.channels.push(channel);
  store.save();
  s.members.forEach(joinRooms); // members' open sockets must join the new channel's room or they miss its live messages
  broadcastServer(s);
  res.json({ server: serverView(s, req.user.id) });
});

// Rules channel: a list the owner builds up with +. Stored on the channel and sent with the server.
function rulesChannel(req, res) {
  const s = db().servers[req.params.id];
  if (!s || !can(s, req.user.id, 'manageChannels')) { res.status(403).json({ error: 'You need the Manage channels permission to edit rules' }); return null; }
  const c = s.channels.find((x) => x.id === req.params.cid);
  if (!c || typeOf(c) !== 'rules' || !chanPerms.canView(s, c, req.user.id)) { res.status(404).json({ error: 'Rules channel not found' }); return null; }
  c.rules = c.rules || [];
  return { s, c };
}
function rulesDone(s, res) {
  store.save();
  broadcastServer(s);
  res.json({ server: serverView(s, res.req.user.id) });
}
app.post('/api/servers/:id/channels/:cid/rules', auth, (req, res) => {
  const f = rulesChannel(req, res); if (!f) return;
  const text = clip(req.body?.text, MAX_RULE).trim();
  if (!text) return res.status(400).json({ error: 'Rule text required' });
  if (f.c.rules.length >= MAX_RULES) return res.status(400).json({ error: `Rule limit reached (${MAX_RULES})` });
  f.c.rules.push({ id: store.id(), text });
  rulesDone(f.s, res);
});
app.patch('/api/servers/:id/channels/:cid/rules/:rid', auth, (req, res) => {
  const f = rulesChannel(req, res); if (!f) return;
  const r = f.c.rules.find((x) => x.id === req.params.rid);
  const text = clip(req.body?.text, MAX_RULE).trim();
  if (!r) return res.status(404).json({ error: 'Rule not found' });
  if (!text) return res.status(400).json({ error: 'Rule text required' });
  r.text = text;
  rulesDone(f.s, res);
});
app.delete('/api/servers/:id/channels/:cid/rules/:rid', auth, (req, res) => {
  const f = rulesChannel(req, res); if (!f) return;
  if (!f.c.rules.some((x) => x.id === req.params.rid)) return res.status(404).json({ error: 'Rule not found' });
  f.c.rules = f.c.rules.filter((x) => x.id !== req.params.rid);
  rulesDone(f.s, res);
});

// ----- to-do channel (see todo.js) -----
// Tasks live on the channel. Roles listed in channel.addRoles (plus the owner and anyone with Manage channels) add, assign, edit and delete tasks;
// a task can be assigned to a role, and whoever holds that role can tick it off. Everyone in the server can read the list.
const MAX_TODO_ID = 40;
const whoOf = (s, uid) => ({ owner: isOwner(s, uid), manage: permsOf(s, uid).has('manageChannels'), roleIds: heldRoleIds(s, uid) });
function listChannel(req, res, type, label) { // a member's view of a channel of this type, or a 404
  const s = db().servers[req.params.id];
  if (!s || !s.members.includes(req.user.id)) { res.status(404).json({ error: 'Not found' }); return null; }
  const c = s.channels.find((x) => x.id === req.params.cid);
  if (!c || typeOf(c) !== type || !chanPerms.canView(s, c, req.user.id)) { res.status(404).json({ error: `${label} not found` }); return null; }
  return { s, c };
}
const todoChannel = (req, res) => { const f = listChannel(req, res, 'todo', 'To-do channel'); if (f) { f.c.todos = f.c.todos || []; f.c.addRoles = f.c.addRoles || []; } return f; };
const roleIdsOf = (s) => (s.roles || []).map((r) => r.id);

app.put('/api/servers/:id/channels/:cid/todo-settings', auth, (req, res) => { // which roles may add tasks (Manage channels)
  const f = todoChannel(req, res); if (!f) return;
  if (!can(f.s, req.user.id, 'manageChannels')) return res.status(403).json({ error: 'You need the Manage channels permission to choose who can add tasks' });
  const r = todoLib.cleanAddRoles(req.body?.addRoles, roleIdsOf(f.s));
  if (r.error) return res.status(400).json({ error: r.error });
  f.c.addRoles = r.value;
  pushServer(f.s, res);
});
app.post('/api/servers/:id/channels/:cid/todos', auth, (req, res) => {
  const f = todoChannel(req, res); if (!f) return;
  if (!todoLib.canAdd(whoOf(f.s, req.user.id), f.c)) return res.status(403).json({ error: 'You do not have a role that can add tasks here' });
  if (f.c.todos.length >= todoLib.LIMITS.items) return res.status(400).json({ error: `Task limit reached (${todoLib.LIMITS.items}). Delete finished tasks first` });
  const r = todoLib.cleanNew(req.body || {}, roleIdsOf(f.s));
  if (r.error) return res.status(400).json({ error: r.error });
  f.c.todos.push({ id: store.id(), text: r.value.text, roleId: r.value.roleId, done: false, by: req.user.id, at: Date.now(), doneBy: null, doneAt: null });
  pushServer(f.s, res);
});
app.patch('/api/servers/:id/channels/:cid/todos/:tid', auth, (req, res) => {
  const f = todoChannel(req, res); if (!f) return;
  const t = f.c.todos.find((x) => x.id === String(req.params.tid).slice(0, MAX_TODO_ID));
  if (!t) return res.status(404).json({ error: 'Task not found' });
  const r = todoLib.cleanChange(req.body || {}, roleIdsOf(f.s), whoOf(f.s, req.user.id), f.c, t);
  if (r.error) return res.status(r.error.startsWith('Only') ? 403 : 400).json({ error: r.error });
  if (r.value.text !== undefined) t.text = r.value.text;
  if (r.value.roleId !== undefined) t.roleId = r.value.roleId;
  if (r.value.done !== undefined && r.value.done !== t.done) {
    t.done = r.value.done;
    t.doneBy = t.done ? req.user.id : null;
    t.doneAt = t.done ? Date.now() : null;
  }
  pushServer(f.s, res);
});
app.delete('/api/servers/:id/channels/:cid/todos/:tid', auth, (req, res) => {
  const f = todoChannel(req, res); if (!f) return;
  if (!todoLib.canAdd(whoOf(f.s, req.user.id), f.c)) return res.status(403).json({ error: 'You do not have a role that can delete tasks here' });
  if (!f.c.todos.some((x) => x.id === req.params.tid)) return res.status(404).json({ error: 'Task not found' });
  f.c.todos = f.c.todos.filter((x) => x.id !== req.params.tid);
  pushServer(f.s, res);
});

// ----- goals channel (see goals.js) -----
// The owner and anyone with Manage server write the goals and move the progress by hand; everyone in the server sees them. One goals channel per server.
const goalsChannel = (req, res) => {
  const f = listChannel(req, res, 'goals', 'Goals channel'); if (!f) return null;
  if (!can(f.s, req.user.id, 'manageServer')) { res.status(403).json({ error: 'You need the Manage server permission to change goals' }); return null; }
  f.c.goals = f.c.goals || [];
  return f;
};
app.post('/api/servers/:id/channels/:cid/goals', auth, (req, res) => {
  const f = goalsChannel(req, res); if (!f) return;
  if (f.c.goals.length >= goalsLib.LIMITS.goals) return res.status(400).json({ error: `Goal limit reached (${goalsLib.LIMITS.goals})` });
  const r = goalsLib.cleanNew(req.body || {}, Date.now());
  if (r.error) return res.status(400).json({ error: r.error });
  f.c.goals.push({ id: store.id(), ...r.value });
  pushServer(f.s, res);
});
app.patch('/api/servers/:id/channels/:cid/goals/:gid', auth, (req, res) => {
  const f = goalsChannel(req, res); if (!f) return;
  const i = f.c.goals.findIndex((x) => x.id === req.params.gid);
  if (i < 0) return res.status(404).json({ error: 'Goal not found' });
  const r = goalsLib.applyChange(f.c.goals[i], req.body);
  if (r.error) return res.status(400).json({ error: r.error });
  f.c.goals[i] = r.value;
  pushServer(f.s, res);
});
app.delete('/api/servers/:id/channels/:cid/goals/:gid', auth, (req, res) => {
  const f = goalsChannel(req, res); if (!f) return;
  if (!f.c.goals.some((x) => x.id === req.params.gid)) return res.status(404).json({ error: 'Goal not found' });
  f.c.goals = f.c.goals.filter((x) => x.id !== req.params.gid);
  pushServer(f.s, res);
});

// Categories split the channel list into groups. Channels without a categoryId stay in the ungrouped list at the top.
app.post('/api/servers/:id/categories', auth, (req, res) => {
  const s = db().servers[req.params.id];
  if (!s || !can(s, req.user.id, 'manageChannels')) return res.status(403).json({ error: 'You need the Manage channels permission to add categories' });
  const named = cleanName(req.body?.name, 30, 'Category name');
  if (named.error) return res.status(400).json({ error: named.error });
  const name = named.value;
  if (!name) return res.status(400).json({ error: 'Category name required' });
  const badCat = appropriate.problem(name, 'category');
  if (badCat) return res.status(400).json({ error: badCat });
  s.categories = s.categories || [];
  if (s.categories.length >= 20) return res.status(400).json({ error: 'Category limit reached' });
  if (s.categories.some((c) => c.name.toLowerCase() === name.toLowerCase())) return res.status(400).json({ error: 'You already have a category with that name' });
  s.categories.push({ id: store.id(), name });
  store.save();
  broadcastServer(s);
  res.json({ server: serverView(s, req.user.id) });
});

// ----- edit / delete / reorder channels and categories (Manage channels) -----
function ownerOf(req, res) { // publishing and who may join stay with the owner
  const s = db().servers[req.params.id];
  if (!s || !isOwner(s, req.user.id)) { res.status(403).json({ error: 'Only the server owner can do that' }); return null; }
  return s;
}
function permOf(perm, what) {
  return (req, res) => {
    const s = db().servers[req.params.id];
    if (!s || !s.members.includes(req.user.id)) { res.status(404).json({ error: 'Not found' }); return null; }
    if (!can(s, req.user.id, perm)) { res.status(403).json({ error: `You need the ${what} permission to do that` }); return null; }
    return s;
  };
}
const channelsOf = permOf('manageChannels', 'Manage channels');
const cleanChannelName = (v) => clip(v, 30).toLowerCase().replace(/[^a-z0-9-_]+/g, '-').replace(/^-+|-+$/g, '');
// One emoji (with skin tone, joiner or flag parts), '' for none, null for anything else.
const CHANNEL_EMOJI = /^(?:\p{Extended_Pictographic}|\p{Regional_Indicator}{2}|[#*0-9]\uFE0F?\u20E3)(?:\uFE0F|\u200D\p{Extended_Pictographic}|[\u{1F3FB}-\u{1F3FF}])*$/u;
const cleanChannelEmoji = (v) => { const e = typeof v === 'string' ? v.trim() : ''; return !e ? '' : e.length <= 16 && CHANNEL_EMOJI.test(e) ? e : null; };
const pushServer = (s, res) => { store.save(); res.json({ server: broadcastServer(s, res.req.user.id) }); };

const visibleChannel = (s, req) => s.channels.find((x) => x.id === req.params.cid && chanPerms.canView(s, x, req.user.id));

// One target's overwrite (a role id or 'everyone'). Empty lists clear it.
app.put('/api/servers/:id/channels/:cid/permissions/:target', auth, (req, res) => {
  const s = rolesOf(req, res); if (!s) return;
  const c = visibleChannel(s, req);
  if (!c) return res.status(404).json({ error: 'Channel not found' });
  const uid = req.user.id;
  const r = chanPerms.change(s, c, req.params.target, req.body, { uid, owner: isOwner(s, uid), belowMe: (id) => belowMe(s, uid, id) });
  if (r.error) return res.status(r.status).json({ error: r.error });
  if (r.value) c.overwrites = r.value; else delete c.overwrites;
  pushServer(s, res);
});

app.patch('/api/servers/:id/channels/:cid', auth, (req, res) => {
  const s = channelsOf(req, res); if (!s) return;
  const c = visibleChannel(s, req);
  if (!c) return res.status(404).json({ error: 'Channel not found' });
  const body = req.body || {};
  const setsName = body.name !== undefined, setsEmoji = body.emoji !== undefined;
  if (!setsName && !setsEmoji) return res.status(400).json({ error: 'Invalid channel name' });
  let name;
  if (setsName) {
    name = cleanChannelName(body.name);
    if (!name) return res.status(400).json({ error: 'Invalid channel name' });
    const badChannel = appropriate.problem(name, 'channel');
    if (badChannel) return res.status(400).json({ error: badChannel });
  }
  const emoji = setsEmoji ? cleanChannelEmoji(body.emoji) : '';
  if (emoji === null) return res.status(400).json({ error: 'Pick a single emoji' });
  if (setsName) c.name = name;
  if (setsEmoji) { if (emoji) c.emoji = emoji; else delete c.emoji; }
  pushServer(s, res);
});

app.delete('/api/servers/:id/channels/:cid', auth, (req, res) => {
  const s = channelsOf(req, res); if (!s) return;
  const c = visibleChannel(s, req);
  if (!c) return res.status(404).json({ error: 'Channel not found' });
  if (s.channels.length <= 1) return res.status(400).json({ error: 'A server needs at least one channel' });
  if (s.visibility) { // a published server must keep meeting the publish requirements
    const rest = { ...s, channels: s.channels.filter((x) => x.id !== c.id) };
    const missing = publishMissing(rest, s.visibility);
    if (missing.length) return res.status(400).json({ error: `This server is published and needs its channels. Unpublish it first, or add ${missing.join(' and ')} before deleting this one.` });
  }
  // everything in the channel goes with it, including uploaded files
  const gone = store.messagesIn(c.id);
  const fileIds = gone.flatMap((m) => (m.attachments || []).map((a) => a.id).filter(Boolean));
  for (const m of gone) delete db().messages[m.id];
  s.channels = s.channels.filter((x) => x.id !== c.id);
  const room = voice.get(c.id);
  if (room) { for (const sid of room.values()) io.to(sid).emit('voice:kicked', { channelId: c.id }); voice.delete(c.id); }
  io.in('channel:' + c.id).socketsLeave('channel:' + c.id);
  store.deleteFiles(fileIds).catch((e) => console.error(e));
  pushServer(s, res);
});

app.patch('/api/servers/:id/categories/:catid', auth, (req, res) => {
  const s = channelsOf(req, res); if (!s) return;
  const cat = (s.categories || []).find((x) => x.id === req.params.catid);
  if (!cat) return res.status(404).json({ error: 'Category not found' });
  const named = cleanName(req.body?.name, 30, 'Category name');
  if (named.error) return res.status(400).json({ error: named.error });
  const name = named.value;
  if (!name) return res.status(400).json({ error: 'Category name required' });
  const badCat = appropriate.problem(name, 'category');
  if (badCat) return res.status(400).json({ error: badCat });
  if (s.categories.some((x) => x.id !== cat.id && x.name.toLowerCase() === name.toLowerCase())) return res.status(400).json({ error: 'You already have a category with that name' });
  cat.name = name;
  pushServer(s, res);
});

// Deleting a category keeps its channels; they move to the ungrouped list at the top.
app.delete('/api/servers/:id/categories/:catid', auth, (req, res) => {
  const s = channelsOf(req, res); if (!s) return;
  if (!(s.categories || []).some((x) => x.id === req.params.catid)) return res.status(404).json({ error: 'Category not found' });
  s.categories = s.categories.filter((x) => x.id !== req.params.catid);
  for (const c of s.channels) if (c.categoryId === req.params.catid) delete c.categoryId;
  pushServer(s, res);
});

// One call saves a whole drag-and-drop result: the order of the categories, and the order of the channels with
// the category each one now sits in (null = ungrouped). It must list exactly the channels and categories that exist.
app.put('/api/servers/:id/layout', auth, (req, res) => {
  const s = channelsOf(req, res); if (!s) return;
  const cats = req.body?.categories, chans = req.body?.channels;
  const same = (given, have) => Array.isArray(given) && given.length === have.length && new Set(given).size === given.length && have.every((x) => given.includes(x));
  if (!same(cats, (s.categories || []).map((c) => c.id))) return res.status(400).json({ error: 'Category list is out of date, reload and try again' });
  const visible = new Set(s.channels.filter((c) => chanPerms.canView(s, c, req.user.id)).map((c) => c.id));
  if (!Array.isArray(chans) || !same(chans.map((c) => c?.id), [...visible])) return res.status(400).json({ error: 'Channel list is out of date, reload and try again' });
  if (chans.some((c) => c.categoryId !== null && !cats.includes(c.categoryId))) return res.status(400).json({ error: 'That category does not exist' });
  const byId = new Map(s.channels.map((c) => [c.id, c]));
  s.channels = chanPerms.mergeLayout(s.channels, visible, chans).map((x) => { const c = byId.get(x.id); if (x.categoryId) c.categoryId = x.categoryId; else delete c.categoryId; return c; });
  const catById = new Map((s.categories || []).map((c) => [c.id, c]));
  s.categories = cats.map((id) => catById.get(id));
  pushServer(s, res);
});

// ----- soundboard -----
// Short sounds for voice channels (rules and limits: server/soundboard.js). Anyone with Manage server adds and removes sounds; only the owner decides
// whether the soundboard is on at all and who may play it. The clips sit in the images table like a profile song. A member's browser fetches a clip
// by the sound's id (members only) and plays it when the server announces it over the socket (`soundboard:play`, with the voice events below).
const rawSound = express.raw({ type: soundboardLib.TYPES, limit: soundboardLib.LIMITS.bytes + 4096 });
const soundsPerm = permOf('manageServer', 'Manage server');
app.post('/api/servers/:id/sounds', auth, uploadLimiter, rawSound, ah(async (req, res) => {
  const s = soundsPerm(req, res); if (!s) return;
  const n = soundboardLib.cleanName(req.query.name);
  if (n.error) return res.status(400).json({ error: n.error });
  const e = soundboardLib.cleanEmoji(req.query.emoji);
  if (e.error) return res.status(400).json({ error: e.error });
  const room = soundboardLib.roomFor(s, n.name);
  if (!room.ok) return res.status(room.status).json({ error: room.error });
  const clipped = soundboardLib.check(req.body);
  if (clipped.error) return res.status(400).json({ error: clipped.error });
  const audio = await store.putImage(clipped.data);
  if (!db().servers[s.id] || !soundboardLib.roomFor(s, n.name).ok) { await store.deleteImage(audio); return res.status(409).json({ error: 'The soundboard changed while uploading. Try again.' }); } // deleted, full or the name taken meanwhile
  if (!Array.isArray(s.sounds)) s.sounds = [];
  s.sounds.push({ id: store.id(), name: n.name, emoji: e.emoji, audio, mime: clipped.mime, by: req.user.id, at: now() });
  pushServer(s, res);
}));
app.delete('/api/servers/:id/sounds/:sid', auth, ah(async (req, res) => {
  const s = soundsPerm(req, res); if (!s) return;
  const i = soundboardLib.soundsOf(s).findIndex((x) => x.id === req.params.sid);
  if (i < 0) return res.status(404).json({ error: 'Sound not found' });
  const [gone] = s.sounds.splice(i, 1);
  await store.flush(); // the server stops pointing at the clip before its bytes are deleted
  await store.deleteImage(gone.audio);
  pushServer(s, res);
}));
app.patch('/api/servers/:id/soundboard', auth, (req, res) => {
  const s = ownerOf(req, res); if (!s) return;
  const r = soundboardLib.cleanSettings(req.body, s.soundboard, (s.roles || []).map((x) => x.id));
  if (r.error) return res.status(400).json({ error: r.error });
  s.soundboard = r.value;
  pushServer(s, res);
});
app.get('/api/servers/:id/sounds/:sid/audio', auth, ah(async (req, res) => {
  const s = db().servers[req.params.id];
  if (!s || !Array.isArray(s.members) || !s.members.includes(req.user.id)) return res.status(404).json({ error: 'Not found' });
  const sound = soundboardLib.find(s, req.params.sid);
  const buf = sound && await store.getImage(sound.audio);
  const kind = buf && profileLib.sniffAudio(buf);
  if (!kind) return res.status(404).json({ error: 'Not found' });
  const headers = {
    'Content-Type': kind.mime,
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'private, max-age=31536000, immutable', // a sound is never changed, only replaced by a new one with a new id
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'",
  };
  const range = profileLib.parseRange(req.headers.range, buf.length);
  if (range === 'bad') return res.status(416).set({ ...headers, 'Content-Range': `bytes */${buf.length}` }).end();
  if (range) return res.status(206).set({ ...headers, 'Content-Range': `bytes ${range.start}-${range.end}/${buf.length}`, 'Content-Length': String(range.end - range.start + 1) }).end(buf.subarray(range.start, range.end + 1));
  res.set(headers).send(buf);
}));

// ----- events (gatherings) -----
// "Game night on Friday at eight": a member makes an event, everyone marks Going or Maybe, the people who did get a reminder 15 minutes before and
// when it starts, and the reminder has a one-tap button into the voice channel. Rules and limits: server/gatherings.js. Any member may make one
// (up to 5 at a time); the person who made it, or anyone with Manage server, may change or cancel it. The events travel inside the server view
// (`gatherings`), so every change reaches every member's screen through `server:update`.
const gatherHits = new security.RateWindow(40, 60_000); // changes per person per minute
function gatheringOf(req, res, { edit = false } = {}) {
  const s = db().servers[req.params.id];
  if (!s || !Array.isArray(s.members) || !s.members.includes(req.user.id)) { res.status(404).json({ error: 'Not found' }); return null; }
  if (!gatherHits.allow(req.user.id)) { res.status(429).json({ error: 'Too many changes. Try again in a minute.' }); return null; }
  if (!req.params.gid) return { s };
  const g = gatheringsLib.find(s, req.params.gid);
  if (!g) { res.status(404).json({ error: 'That event is gone' }); return null; }
  if (edit && g.by !== req.user.id && !can(s, req.user.id, 'manageServer')) { res.status(403).json({ error: 'Only the person who made this event, or someone who manages the server, can change it' }); return null; }
  return { s, g };
}
app.post('/api/servers/:id/gatherings', auth, (req, res) => {
  const x = gatheringOf(req, res); if (!x) return;
  const t = now();
  const room = gatheringsLib.roomFor(x.s, req.user.id, t);
  if (!room.ok) return res.status(room.status).json({ error: room.error });
  const r = gatheringsLib.parse(x.s, req.body, t);
  if (r.error) return res.status(400).json({ error: r.error });
  gatheringsLib.create(x.s, req.user.id, r.value, t, store.id());
  pushServer(x.s, res);
});
app.patch('/api/servers/:id/gatherings/:gid', auth, (req, res) => {
  const x = gatheringOf(req, res, { edit: true }); if (!x) return;
  const t = now();
  if (x.g.endsAt <= t) return res.status(400).json({ error: 'That event is over' });
  const r = gatheringsLib.parse(x.s, req.body, t, x.g);
  if (r.error) return res.status(400).json({ error: r.error });
  gatheringsLib.update(x.g, r.value, t);
  pushServer(x.s, res);
});
app.delete('/api/servers/:id/gatherings/:gid', auth, (req, res) => {
  const x = gatheringOf(req, res, { edit: true }); if (!x) return;
  x.s.gatherings = x.s.gatherings.filter((g) => g.id !== x.g.id);
  pushServer(x.s, res);
});
// Going / Maybe, or { status: null } to take the answer back
app.put('/api/servers/:id/gatherings/:gid/rsvp', auth, (req, res) => {
  const x = gatheringOf(req, res); if (!x) return;
  const status = req.body?.status === undefined ? undefined : req.body.status;
  if (status === undefined) return res.status(400).json({ error: 'Choose going or maybe' });
  const r = gatheringsLib.setRsvp(x.g, req.user.id, status, now());
  if (r.error) return res.status(400).json({ error: r.error });
  pushServer(x.s, res);
});
// The reminder sweep (every 30 seconds, see start()): who is due a "starts in 15 minutes" / "starting now", and the clean-up of events that ended
// over an hour ago. People in the app get a live `gathering:reminder` (a banner with the Join voice button); people who are not online get a push
// that opens the voice channel (or the Events page when the event has no voice channel). Anyone already in the voice channel is left out.
function gatheringSweep() {
  const t = now();
  let dirty = false;
  for (const s of Object.values(db().servers)) {
    if (!Array.isArray(s.gatherings) || !s.gatherings.length) continue;
    const { reminders, changed } = gatheringsLib.due(s, t, { skip: (uid, g) => !!g.channelId && voiceUsers(g.channelId).includes(uid) });
    if (changed) dirty = true;
    for (const rm of reminders) {
      const g = gatheringsLib.find(s, rm.gatheringId);
      if (!g) continue;
      const voiceChannel = g.channelId ? (s.channels || []).find((c) => c.id === g.channelId && c.type === 'voice') : null;
      for (const uid of rm.to) {
        if (!db().users[uid]) continue;
        const ch = voiceChannel && chanPerms.canView(s, voiceChannel, uid) ? voiceChannel : null;
        const text = gatheringsLib.reminderText(g, rm.kind, ch ? ch.name : '');
        io.to('user:' + uid).emit('gathering:reminder', { serverId: s.id, gatheringId: g.id, kind: rm.kind, title: g.title, text, serverName: s.name, channelId: ch ? ch.id : null, startsAt: g.startsAt });
        if (!isOnline(uid)) pushSafe(uid, 'announcement', { title: g.title, body: `${s.name} \u00b7 ${text}`, url: `/app?n=${ch ? `v:${s.id}:${ch.id}` : `e:${s.id}`}`, tag: `ev:${g.id}:${rm.kind}`, sender: s.name, icon: imgPath(s.iconImage), theme: s.theme || undefined });
      }
    }
    if (gatheringsLib.prune(s, t)) { dirty = true; broadcastServer(s); }
  }
  if (dirty) store.save();
}

// ----- publish settings (owner only) -----
function publishView(s) {
  return {
    requirements: PUBLISH_REQ, publicRequirements: PUBLIC_REQ, counts: publishCounts(s),
    met: publishMissing(s).length === 0, metPublic: publishMissing(s, 'public').length === 0,
    visibility: s.visibility || null, description: s.description || '',
    review: s.listingHold ? s.listingHold.state : null, // 'hidden' (under review after reports) | 'removed' (taken down): only the owner sees this
    allowed: (s.allowed || []).map((id) => db().users[id]).filter(Boolean).map(publicUser),
  };
}
app.get('/api/servers/:id/publish', auth, (req, res) => {
  const s = ownerOf(req, res); if (!s) return;
  res.json({ publish: publishView(s) });
});
app.put('/api/servers/:id/publish', auth, (req, res) => {
  const s = ownerOf(req, res); if (!s) return;
  const v = req.body?.visibility;
  if (v === null) { delete s.visibility; } // unpublish; the allowed list and description are kept for next time
  else {
    if (!VISIBILITIES.includes(v)) return res.status(400).json({ error: 'Pick private, unlisted or public' });
    const missing = publishMissing(s, v);
    if (missing.length) return res.status(400).json({ error: `Add ${missing.join(' and ')} before publishing` });
    const desc = req.body?.description === undefined ? (s.description || '') : clip(req.body.description, MAX_DESC).trim();
    if (v === 'public' && !desc) return res.status(400).json({ error: 'Write a short description so people know what your public server is about' });
    if (v === 'public') {
      if (s.listingHold) return res.status(400).json({ error: s.listingHold.state === 'removed' ? 'This server was removed from the public listing after reports. You can still use it as private or unlisted.' : 'This server\'s public listing is under review after reports. It cannot be changed until the review is done.' });
      const problem = listing.listingProblem({ name: s.name, description: desc, tags: s.tags }, BLOCKED_WORDS);
      if (problem) return res.status(400).json({ error: problem });
    }
    s.description = desc;
    s.visibility = v;
    s.publishedAt = s.publishedAt || now();
  }
  store.save();
  broadcastServer(s);
  refreshTagWearers(s); // going private or public changes whether the tag shows
  res.json({ publish: publishView(s), server: serverView(s, req.user.id) });
});
app.post('/api/servers/:id/publish/allowed', auth, (req, res) => {
  const s = ownerOf(req, res); if (!s) return;
  const name = str(req.body?.username).trim().replace(/^@/, '').toLowerCase();
  const target = Object.values(db().users).find((u) => !u.bot && u.username.toLowerCase() === name);
  if (!name || !target) return res.status(404).json({ error: "We couldn't find anyone with that username" });
  if (isOwner(s, target.id)) return res.status(400).json({ error: 'That person owns this server, so they can always join it' });
  s.allowed = s.allowed || [];
  if (s.allowed.includes(target.id)) return res.status(400).json({ error: 'That person is already on the list' });
  if (s.allowed.length >= MAX_ALLOWED) return res.status(400).json({ error: `The list is limited to ${MAX_ALLOWED} people` });
  s.allowed.push(target.id);
  store.save();
  res.json({ publish: publishView(s) });
});
app.delete('/api/servers/:id/publish/allowed/:uid', auth, (req, res) => {
  const s = ownerOf(req, res); if (!s) return;
  s.allowed = (s.allowed || []).filter((id) => id !== req.params.uid);
  store.save();
  res.json({ publish: publishView(s) });
});

// ----- roles (Manage roles) -----
const rolesOf = permOf('manageRoles', 'Manage roles');
const cleanColor = (c) => {
  if (c === null || c === '') return null;
  if (typeof c !== 'string') return undefined;
  if (/^#[0-9a-fA-F]{3}$/.test(c)) return '#' + [...c.slice(1)].map((d) => d + d).join('').toLowerCase(); // #fff is #ffffff
  return hex.test(c) ? c.toLowerCase() : undefined;
};
const cleanPerms = (p) => (Array.isArray(p) && p.every((x) => PERMS.includes(x)) ? [...new Set(p)] : undefined);
// the person may only switch on or off permissions they hold themselves (the owner holds all of them)
const permsAllowed = (s, uid, before, after) => {
  const mine = permsOf(s, uid);
  return [...new Set([...before, ...after])].filter((p) => before.includes(p) !== after.includes(p)).every((p) => mine.has(p));
};
// can this person change this role? it must sit strictly below their top role
const belowMe = (s, uid, roleId) => isOwner(s, uid) || roleIndex(s, roleId) > rankOf(s, uid);

app.post('/api/servers/:id/roles', auth, (req, res) => {
  const s = rolesOf(req, res); if (!s) return;
  s.roles = s.roles || [];
  if (s.roles.length >= MAX_ROLES) return res.status(400).json({ error: `Role limit reached (${MAX_ROLES})` });
  if (!isOwner(s, req.user.id) && rankOf(s, req.user.id) === Infinity) return res.status(403).json({ error: 'You need a role of your own before you can create roles below it' });
  const named = req.body?.name === undefined ? { value: '' } : cleanName(req.body.name, 30, 'Role name');
  if (named.error) return res.status(400).json({ error: named.error });
  const name = named.value || 'new role';
  const badRole = appropriate.problem(name, 'role');
  if (badRole) return res.status(400).json({ error: badRole });
  const color = req.body?.color === undefined ? null : cleanColor(req.body.color);
  const perms = req.body?.perms === undefined ? [] : cleanPerms(req.body.perms);
  if (color === undefined) return res.status(400).json({ error: 'Invalid colour' });
  if (!perms) return res.status(400).json({ error: 'Unknown permission' });
  if (!permsAllowed(s, req.user.id, [], perms)) return res.status(403).json({ error: 'You can only give permissions you have yourself' });
  s.roles.push({ id: store.id(), name, color, perms }); // new roles start at the bottom
  pushServer(s, res);
});

app.patch('/api/servers/:id/roles/:rid', auth, (req, res) => {
  const s = rolesOf(req, res); if (!s) return;
  const r = roleById(s, req.params.rid);
  if (!r) return res.status(404).json({ error: 'Role not found' });
  if (!belowMe(s, req.user.id, r.id)) return res.status(403).json({ error: 'That role is above your own' });
  const b = req.body || {};
  if (b.name !== undefined) { const named = cleanName(b.name, 30, 'Role name'); if (named.error) return res.status(400).json({ error: named.error }); const name = named.value; if (!name) return res.status(400).json({ error: 'Name required' }); const badRole = appropriate.problem(name, 'role'); if (badRole) return res.status(400).json({ error: badRole }); r.name = name; }
  if (b.color !== undefined) { const color = cleanColor(b.color); if (color === undefined) return res.status(400).json({ error: 'Invalid colour' }); r.color = color; }
  if (b.perms !== undefined) {
    const perms = cleanPerms(b.perms);
    if (!perms) return res.status(400).json({ error: 'Unknown permission' });
    if (!permsAllowed(s, req.user.id, r.perms, perms)) return res.status(403).json({ error: 'You can only change permissions you have yourself' });
    r.perms = perms;
  }
  pushServer(s, res);
});

app.delete('/api/servers/:id/roles/:rid', auth, (req, res) => {
  const s = rolesOf(req, res); if (!s) return;
  const r = roleById(s, req.params.rid);
  if (!r) return res.status(404).json({ error: 'Role not found' });
  if (!belowMe(s, req.user.id, r.id)) return res.status(403).json({ error: 'That role is above your own' });
  s.roles = s.roles.filter((x) => x.id !== r.id);
  if (s.soundboard && Array.isArray(s.soundboard.roles)) s.soundboard.roles = s.soundboard.roles.filter((id) => id !== r.id); // a deleted role cannot stay on the soundboard's list
  for (const q of s.onboarding?.questions || []) for (const o of q.options) o.roles = o.roles.filter((id) => id !== r.id);
  for (const c of s.channels) chanPerms.dropRole(c, r.id);
  for (const c of s.channels) if (typeOf(c) === 'todo') todoLib.dropRole(c, r.id); // a deleted role cannot stay an adder, and its tasks become unassigned
  for (const uid of Object.keys(s.memberRoles || {})) {
    s.memberRoles[uid] = s.memberRoles[uid].filter((id) => id !== r.id);
    if (!s.memberRoles[uid].length) delete s.memberRoles[uid];
  }
  pushServer(s, res);
});

// new order, highest first; you can only move roles below your own top role
app.put('/api/servers/:id/roles-order', auth, (req, res) => {
  const s = rolesOf(req, res); if (!s) return;
  const ids = req.body?.ids;
  const cur = (s.roles || []).map((r) => r.id);
  if (!Array.isArray(ids) || ids.length !== cur.length || new Set(ids).size !== ids.length || !ids.every((id) => cur.includes(id))) return res.status(400).json({ error: 'Send every role once' });
  const rank = rankOf(s, req.user.id);
  if (!isOwner(s, req.user.id) && !cur.slice(0, rank + 1).every((id, i) => ids[i] === id)) return res.status(403).json({ error: 'You cannot move roles at or above your own' });
  s.roles = ids.map((id) => roleById(s, id));
  pushServer(s, res);
});

// what every member can do, whatever their roles
app.put('/api/servers/:id/everyone', auth, (req, res) => {
  const s = rolesOf(req, res); if (!s) return;
  const perms = cleanPerms(req.body?.perms);
  if (!perms) return res.status(400).json({ error: 'Unknown permission' });
  if (perms.includes('administrator') && !isOwner(s, req.user.id)) return res.status(403).json({ error: 'Only the owner can give administrator to everyone' });
  if (!permsAllowed(s, req.user.id, s.everyone || [], perms)) return res.status(403).json({ error: 'You can only change permissions you have yourself' });
  s.everyone = perms;
  pushServer(s, res);
});

// give someone roles (replaces their list); only roles below yours may be added or removed, and only to people below you
app.put('/api/servers/:id/members/:uid/roles', auth, (req, res) => {
  const s = rolesOf(req, res); if (!s) return;
  const uid = req.params.uid;
  if (!s.members.includes(uid)) return res.status(404).json({ error: 'Not a member' });
  if (isOwner(s, uid)) return res.status(400).json({ error: 'The owner already has every permission' });
  const want = req.body?.roles;
  if (!Array.isArray(want) || !want.every((id) => roleById(s, id))) return res.status(400).json({ error: 'Unknown role' });
  if (!isOwner(s, req.user.id) && uid !== req.user.id && rankOf(s, uid) <= rankOf(s, req.user.id)) return res.status(403).json({ error: 'That member is at or above your own role' });
  const have = heldRoleIds(s, uid);
  const changed = [...new Set([...have, ...want])].filter((id) => have.includes(id) !== want.includes(id));
  if (!changed.every((id) => belowMe(s, req.user.id, id))) return res.status(403).json({ error: 'You can only give or take roles below your own' });
  s.memberRoles = s.memberRoles || {};
  const next = s.roles.map((r) => r.id).filter((id) => want.includes(id));
  if (next.length) s.memberRoles[uid] = next; else delete s.memberRoles[uid];
  pushServer(s, res);
});

// Takes someone out of a server (a kick by a person, or by automod). The caller saves, broadcasts the server and tells bots.
function removeMember(s, uid) {
  s.members = s.members.filter((m) => m !== uid);
  if (s.memberRoles) delete s.memberRoles[uid];
  if (s.onboarded) delete s.onboarded[uid];
  if (s.joinedAt) delete s.joinedAt[uid];
  s.allowed = (s.allowed || []).filter((id) => id !== uid); // a kicked member of a private server must be added again to return
  automodLib.forgive(s, uid);
  forgetNotes(db().users[uid], s);
  const kicked = db().users[uid];
  if (kicked && kicked.serverTag === s.id) delete kicked.serverTag; // a kicked member stops wearing this server's tag
  store.save();
  if (kicked && !kicked.bot) { io.to('server:' + s.id).emit('user:update', publicUser(kicked)); emitUserUpdate(kicked); }
  for (const sock of userSockets(uid)) {
    voiceLeave(uid, sock.id);
    sock.emit('server:removed', { serverId: s.id });
    sock.leave('server:' + s.id); s.channels.forEach((c) => sock.leave('channel:' + c.id));
  }
}

app.post('/api/servers/:id/members/:uid/kick', auth, (req, res) => {
  const s = db().servers[req.params.id];
  if (!s || !s.members.includes(req.user.id)) return res.status(404).json({ error: 'Not found' });
  if (!can(s, req.user.id, 'kickMembers')) return res.status(403).json({ error: 'You need the Kick members permission to do that' });
  const uid = req.params.uid;
  if (!s.members.includes(uid)) return res.status(404).json({ error: 'Not a member' });
  if (db().users[uid]?.bot) return res.status(400).json({ error: 'That is a bot. Remove it from Server settings > Bots.' });
  if (isOwner(s, uid)) return res.status(400).json({ error: uid === s.ownerId ? 'The owner cannot be kicked' : 'A co-owner cannot be kicked. The owner can remove them as a co-owner first.' });
  if (uid === req.user.id) return res.status(400).json({ error: 'Use Leave server to leave' });
  if (!isOwner(s, req.user.id) && rankOf(s, uid) <= rankOf(s, req.user.id)) return res.status(403).json({ error: 'That member is at or above your own role' });
  removeMember(s, uid);
  pushServer(s, res);
  if (db().users[uid]) dispatchBots(s, 'memberLeave', { user: db().users[uid], reason: 'kicked' });
});

// ----- onboarding (questions at join that hand out roles) -----
// Config lives on the server record: s.onboarding = { enabled, required, welcome, startedAt, questions: [{ id, title, multi, required,
// options: [{ id, label, emoji, roles: [roleId] }] }] }. What each member answered lives in s.onboarded[userId] = { at, skipped, answers, granted }
// (granted = the roles the answers gave them, so a retake can take back exactly those and leave roles given by hand alone).
// Anyone can pick any answer, so an answer may only hand out roles that carry no permissions, here or in any channel (access is fine, power is not).
// "Required" only holds back people who joined after it was switched on (s.joinedAt); existing members are asked but may skip.
const ONB = { questions: 5, options: 8, roles: 5, title: 120, label: 60, welcome: 500 };
const plainRole = (s, id) => { const r = roleById(s, id); return !!r && r.perms.length === 0 && !chanPerms.grantsPower(s, id); };
const hexId = /^[0-9a-f]{16}$/;

function cleanOnboarding(s, uid, b) {
  if (!b || typeof b !== 'object') return { error: 'Invalid onboarding' };
  const old = s.onboarding || { questions: [] };
  const oldRoles = new Map(); // option id -> roles it already gave (an unchanged role above the editor is not their change)
  for (const q of old.questions) for (const o of q.options) oldRoles.set(o.id, o.roles);
  const qs = b.questions === undefined ? old.questions : b.questions;
  if (!Array.isArray(qs) || qs.length > ONB.questions) return { error: `Use at most ${ONB.questions} questions` };
  const seen = new Set();
  const fresh = () => { let id; do id = store.id(); while (seen.has(id)); seen.add(id); return id; };
  const idOf = (v) => (typeof v === 'string' && hexId.test(v) && !seen.has(v) ? (seen.add(v), v) : fresh());
  const questions = [];
  for (const q of qs) {
    const title = clip(q?.title, ONB.title).trim();
    if (!title) return { error: 'Every question needs some text' };
    if (!Array.isArray(q.options) || q.options.length < 1 || q.options.length > ONB.options) return { error: `Every question needs 1 to ${ONB.options} answers` };
    const options = [];
    for (const o of q.options) {
      const label = clip(o?.label, ONB.label).trim();
      if (!label) return { error: 'Every answer needs some text' };
      const rs = o.roles === undefined ? [] : o.roles;
      if (!Array.isArray(rs) || rs.length > ONB.roles || new Set(rs).size !== rs.length) return { error: `An answer can give at most ${ONB.roles} roles` };
      const before = oldRoles.get(o.id) || [];
      for (const rid of rs) {
        if (!roleById(s, rid)) return { error: 'Unknown role' };
        if (!plainRole(s, rid)) return { error: `"${roleById(s, rid).name}" has permissions, so an answer cannot give it. Pick a role with no permissions.` };
        if (!before.includes(rid) && !belowMe(s, uid, rid)) return { error: `"${roleById(s, rid).name}" is above your own role` };
      }
      options.push({ id: idOf(o.id), label, emoji: clip(o.emoji, 8).trim() || '', roles: [...rs] });
    }
    questions.push({ id: idOf(q.id), title, multi: !!q.multi, required: !!q.required, options });
  }
  const enabled = b.enabled === undefined ? !!old.enabled : !!b.enabled;
  if (enabled && !questions.length) return { error: 'Add at least one question before turning onboarding on' };
  return {
    value: {
      enabled,
      required: b.required === undefined ? !!old.required : !!b.required,
      welcome: b.welcome === undefined ? old.welcome || '' : clip(b.welcome, ONB.welcome).trim(),
      startedAt: enabled && !old.enabled ? Date.now() : old.startedAt || 0, // "required" applies to people who join after this
      questions,
    },
  };
}

const onbDone = (s, uid) => !!s.onboarded?.[uid];
function onbBlocking(s, uid) {
  const c = s.onboarding;
  return !!(c?.enabled && c.required && !onbDone(s, uid) && !isOwner(s, uid) && (s.joinedAt?.[uid] || 0) >= (c.startedAt || 0) && s.joinedAt?.[uid]);
}
function onbState(s, uid) {
  const rec = s.onboarded?.[uid];
  return { done: !!rec, skipped: !!rec?.skipped, answers: rec?.answers || {}, blocking: onbBlocking(s, uid) };
}

// ----- wordle (rules and storage: wordle.js) -----
// One word a day for 'global' (Aduna's own, played alone or shared into a DM or group) and one for each server (members only, with standings).
// The answer is never sent until the player has finished, and a guess is checked here, so nothing in the browser can show it early.
const wordleHits = new security.RateWindow(90, 60_000); // guesses and refreshes per person per minute
function wordleTarget(req, res) {
  const scope = req.params.scope;
  if (!wordleLib.isScope(scope)) { res.status(404).json({ error: 'Not found' }); return null; }
  if (scope === 'global') return { scope, server: null };
  const server = db().servers[scope];
  if (!server || !server.members.includes(req.user.id)) { res.status(404).json({ error: 'Not found' }); return null; }
  return { scope, server };
}
function wordleReply(uid, t) {
  const day = wordleLib.dayOf(now());
  const out = wordleLib.view(db().wordle[uid] || wordleLib.blank(), t.scope, day, wordleLib.answerFor(t.scope, day, SECRET));
  if (t.server) out.server = { id: t.server.id, name: t.server.name, standings: wordleLib.standings(db().wordle, t.scope, day, humansOf(t.server)) };
  return out;
}
app.get('/api/wordle/:scope', auth, (req, res) => {
  const t = wordleTarget(req, res); if (!t) return;
  if (!wordleHits.allow(req.user.id)) return res.status(429).json({ error: 'Slow down' });
  res.json(wordleReply(req.user.id, t));
});
app.post('/api/wordle/:scope/guess', auth, (req, res) => {
  const t = wordleTarget(req, res); if (!t) return;
  if (!wordleHits.allow(req.user.id)) return res.status(429).json({ error: 'Slow down' });
  const day = wordleLib.dayOf(now());
  const rec = db().wordle[req.user.id] || (db().wordle[req.user.id] = wordleLib.blank());
  const r = wordleLib.play(rec, t.scope, day, wordleLib.answerFor(t.scope, day, SECRET), req.body && req.body.word, now());
  if (r.error) return res.status(400).json({ error: r.error });
  store.save();
  res.json(wordleReply(req.user.id, t));
});

// ----- contexto (rules and storage: contexto.js) -----
// The same scopes as Wordle: 'global' (Aduna's own word) and each server's word (members only, with standings). Guesses, hints, give-ups and
// the answer are all handled here: the browser only ever receives ranks, and the answer once the player has found it or given up.
const contextoHits = new security.RateWindow(120, 60_000); // guesses, hints and refreshes per person per minute
function contextoGate(req, res) {
  const t = wordleTarget(req, res); if (!t) return null;
  if (!contextoLib.ready()) { res.status(503).json({ error: 'Contexto is not set up on this server yet' }); return null; }
  if (!contextoHits.allow(req.user.id)) { res.status(429).json({ error: 'Slow down' }); return null; }
  return t;
}
function contextoReply(uid, t, extra) {
  const day = contextoLib.dayOf(now());
  const out = contextoLib.view(db().contexto[uid] || contextoLib.blank(), t.scope, day, contextoLib.answerFor(t.scope, day, SECRET));
  if (t.server) out.server = { id: t.server.id, name: t.server.name, standings: contextoLib.standings(db().contexto, t.scope, day, humansOf(t.server)) };
  return extra ? Object.assign(out, extra) : out;
}
const contextoAct = (run) => (req, res) => {
  const t = contextoGate(req, res); if (!t) return;
  const day = contextoLib.dayOf(now());
  const rec = db().contexto[req.user.id] || (db().contexto[req.user.id] = contextoLib.blank());
  const r = run(rec, t.scope, day, contextoLib.answerFor(t.scope, day, SECRET), req.body || {}, now());
  if (r.error) return res.status(400).json({ error: r.error });
  store.save();
  res.json(contextoReply(req.user.id, t, r.word ? { last: { word: r.word, repeat: !!r.repeat } } : null));
};
app.get('/api/contexto/:scope', auth, (req, res) => {
  const t = contextoGate(req, res); if (!t) return;
  res.json(contextoReply(req.user.id, t));
});
app.post('/api/contexto/:scope/guess', auth, contextoAct((rec, scope, day, answer, body, at) => contextoLib.play(rec, scope, day, answer, body.word, at)));
app.post('/api/contexto/:scope/hint', auth, contextoAct((rec, scope, day, answer, body, at) => contextoLib.hint(rec, scope, day, answer, at)));
app.post('/api/contexto/:scope/giveup', auth, contextoAct((rec, scope, day, answer, body, at) => contextoLib.giveUp(rec, scope, day, answer, at)));

// ----- chess puzzle (rules and storage: puzzle.js, chess.js, mate.js; fresh practice puzzles: puzzle-gen.js) -----
// Daily: one mate-in-1/2/3 puzzle a day for 'global' (Aduna's own, played alone or shared into a chat) and one for each server (members only,
// with standings). Practice: as many puzzles as a person wants at the depth they pick, kept per person, nothing shared. In both, moves are
// checked here and the opponent's replies are chosen here: the browser only draws the board it is sent and says which move was tried.
// The solution is not sent until the player has failed the puzzle.
const puzzleHits = new security.RateWindow(120, 60_000); // moves and refreshes per person per minute
function puzzleReply(uid, t, extra) {
  const day = puzzleLib.dayOf(now());
  const out = puzzleLib.view(db().puzzle[uid] || puzzleLib.blank(), t.scope, day, puzzleLib.puzzleFor(t.scope, day, SECRET));
  if (t.server) out.server = { id: t.server.id, name: t.server.name, standings: puzzleLib.standings(db().puzzle, t.scope, day, humansOf(t.server)) };
  return extra ? Object.assign(out, extra) : out;
}
// Fresh puzzles for practice are made in the background, about 12 ms at a time with pauses between, so nobody's request waits for the
// search. Until some are ready, practice uses the bank puzzles in a random orientation (see puzzle-gen.js).
const puzzleSupply = puzzleGen.createSupply(puzzleLib.BANK);
let puzzlePumping = false;
function puzzlePump() {
  puzzlePumping = false;
  try { if (puzzleSupply.fill(12)) { puzzlePumping = true; setTimeout(puzzlePump, 100).unref(); } }
  catch (e) { console.warn('Puzzle practice pool skipped:', e.message); }
}
function practiceSupply(n, tier) {
  const fen = puzzleSupply.supply(n, tier);
  if (!puzzlePumping) { puzzlePumping = true; setTimeout(puzzlePump, 100).unref(); }
  return fen;
}
const practiceRec = (uid) => db().puzzle[uid] || (db().puzzle[uid] = puzzleLib.blank());
const practiceLevel = (v, fallback) => { const n = Number(v); return puzzleLib.isLevel(n) ? n : fallback; };
const practiceHard = (v, fallback) => (puzzleLib.isHardness(v) ? v : fallback);
// These come before the /api/puzzle/:scope routes so "practice" is not read as a scope.
app.get('/api/puzzle/practice', auth, (req, res) => {
  if (!puzzleHits.allow(req.user.id)) return res.status(429).json({ error: 'Slow down' });
  const rec = practiceRec(req.user.id);
  if (!puzzleLib.practiceView(rec)) { puzzleLib.practiceNext(rec, practiceLevel(req.query.n, 1), practiceSupply, practiceHard(req.query.h, 'easy')); store.save(); }
  res.json(puzzleLib.practiceView(rec));
});
app.post('/api/puzzle/practice/move', auth, (req, res) => {
  if (!puzzleHits.allow(req.user.id)) return res.status(429).json({ error: 'Slow down' });
  const rec = practiceRec(req.user.id);
  const r = puzzleLib.practicePlay(rec, req.body && req.body.move);
  if (r.error) return res.status(400).json({ error: r.error });
  store.save();
  res.json(Object.assign(puzzleLib.practiceView(rec), r.wrong ? { wrongMove: String(req.body.move).toLowerCase() } : {}));
});
app.post('/api/puzzle/practice/next', auth, (req, res) => {
  if (!puzzleHits.allow(req.user.id)) return res.status(429).json({ error: 'Slow down' });
  const rec = practiceRec(req.user.id);
  const cur = rec.practice && rec.practice.puzzle ? rec.practice.puzzle.n : 1;
  const curHard = rec.practice && rec.practice.puzzle && rec.practice.puzzle.h;
  puzzleLib.practiceNext(rec, practiceLevel(req.body && req.body.n, cur), practiceSupply, practiceHard(req.body && req.body.h, curHard || 'easy'));
  store.save();
  res.json(puzzleLib.practiceView(rec));
});
app.get('/api/puzzle/:scope', auth, (req, res) => {
  const t = wordleTarget(req, res); if (!t) return;
  if (!puzzleHits.allow(req.user.id)) return res.status(429).json({ error: 'Slow down' });
  res.json(puzzleReply(req.user.id, t));
});
app.post('/api/puzzle/:scope/move', auth, (req, res) => {
  const t = wordleTarget(req, res); if (!t) return;
  if (!puzzleHits.allow(req.user.id)) return res.status(429).json({ error: 'Slow down' });
  const day = puzzleLib.dayOf(now());
  const rec = db().puzzle[req.user.id] || (db().puzzle[req.user.id] = puzzleLib.blank());
  const r = puzzleLib.play(rec, t.scope, day, puzzleLib.puzzleFor(t.scope, day, SECRET), req.body && req.body.move, now());
  if (r.error) return res.status(400).json({ error: r.error });
  store.save();
  res.json(puzzleReply(req.user.id, t, r.wrong ? { wrongMove: String(req.body.move).toLowerCase() } : null));
});

app.get('/api/servers/:id/onboarding', auth, (req, res) => {
  const s = db().servers[req.params.id];
  if (!s || !s.members.includes(req.user.id)) return res.status(404).json({ error: 'Not found' });
  res.json(onbState(s, req.user.id));
});

app.put('/api/servers/:id/onboarding', auth, (req, res) => {
  const s = ownedServer(req, res); if (!s) return;
  const r = cleanOnboarding(s, req.user.id, req.body);
  if (r.error) return res.status(400).json({ error: r.error });
  s.onboarding = r.value;
  pushServer(s, res);
});

// The lounge (server/lounge.js): the server's info page. It travels with the server record (serverView), so everyone in the server reads it
// from there; whoever has Manage server saves it here. The whole page is sent each time and validated as one piece.
app.put('/api/servers/:id/lounge', auth, (req, res) => {
  const s = ownedServer(req, res); if (!s) return;
  const r = loungeLib.clean(req.body, s);
  if (r.error) return res.status(400).json({ error: r.error });
  s.lounge = r.value;
  pushServer(s, res);
});

// Server automod (server/automod.js). automodGate runs before a channel message is stored or edited and returns a sentence for the sender when the
// message is refused, or null when it may go on. Owners, anyone with Manage messages, exempt roles and exempt channels are never checked.
// names are the file names and GIF titles on the message; they are read against the banned words.
const AUTOMOD_HOOK = { id: 'automod', name: 'Automod', kind: 'automod' };
const attachmentNames = (list) => (Array.isArray(list) ? list : []).map((a) => (a?.gif ? clip(a.title, 80) : clip(a?.name, 120)).trim()).filter(Boolean);
function automodAnnounce(server, channel, uid, entry, step) {
  const target = server.automod.logChannel && server.channels.find((c) => c.id === server.automod.logChannel);
  if (target) postHookMessage(server, target, AUTOMOD_HOOK, automodLib.logText(entry, automodNames(uid), channel.name, step));
}
function automodGate(server, channel, uid, content, names = []) {
  const cfg = server.automod;
  if (!cfg || !cfg.enabled || db().users[uid]?.bot) return null;
  if (chanPerms.allows(server, channel, uid, 'manageMessages') || cfg.exemptChannels.includes(channel.id)) return null;
  if (heldRoleIds(server, uid).some((id) => cfg.exemptRoles.includes(id))) return null;
  const t = now();
  const timedOut = automodLib.timeoutLeft(server, uid, t);
  if (timedOut) return automodLib.timeoutNotice(timedOut);
  const textHit = automodLib.screen(cfg, content, { inviteCode: server.inviteCode, key: server.id + ':' + uid, now: t });
  const hit = textHit || automodLib.screenNames(cfg, names);
  if (!hit) return null;
  const entry = { at: t, userId: uid, channelId: channel.id, rule: hit.rule, what: hit.what, preview: textHit ? content : names.join(', ') };
  if (!hit.warn) {
    const logged = { ...entry, action: 'blocked', count: 0 };
    automodLib.record(server, logged);
    automodAnnounce(server, channel, uid, logged, null);
    store.save();
    return automodLib.notice(hit, null);
  }
  const r = automodLib.strike(server, uid, hit, t);
  if (r.step && r.step.action === 'timeout') automodLib.timeoutUser(server, uid, r.step.minutes, t);
  const logged = { ...entry, action: r.step ? r.step.action : 'warned', count: r.count };
  automodLib.record(server, logged);
  automodAnnounce(server, channel, uid, logged, r.step);
  if (r.step && r.step.action === 'kick') {
    removeMember(server, uid);
    broadcastServer(server);
    if (db().users[uid]) dispatchBots(server, 'memberLeave', { user: db().users[uid], reason: 'kicked' });
  } else store.save();
  return automodLib.notice(hit, r);
}
const automodNames = (id) => db().users[id]?.displayName || db().users[id]?.username || 'Unknown';
app.get('/api/servers/:id/automod', auth, (req, res) => {
  const s = ownedServer(req, res); if (!s) return;
  res.json(automodLib.view(s, now(), automodNames));
});
app.put('/api/servers/:id/automod', auth, (req, res) => {
  const s = ownedServer(req, res); if (!s) return;
  const r = automodLib.clean(req.body, s);
  if (r.error) return res.status(400).json({ error: r.error });
  s.automod = r.value;
  store.save();
  res.json(automodLib.view(s, now(), automodNames));
});
app.delete('/api/servers/:id/automod/strikes/:uid', auth, (req, res) => {
  const s = ownedServer(req, res); if (!s) return;
  automodLib.forgive(s, req.params.uid);
  store.save();
  res.json(automodLib.view(s, now(), automodNames));
});

// the member's answers: { answers: { questionId: [optionId] } } or { skip: true }
app.post('/api/servers/:id/onboarding/answers', auth, (req, res) => {
  const s = db().servers[req.params.id];
  if (!s || !s.members.includes(req.user.id)) return res.status(404).json({ error: 'Not found' });
  const cfg = s.onboarding;
  if (!cfg?.enabled) return res.status(400).json({ error: 'This server has no onboarding' });
  const uid = req.user.id;
  s.onboarded = s.onboarded || {};
  if (req.body?.skip) {
    if (onbBlocking(s, uid)) return res.status(400).json({ error: 'The owner requires you to answer these first' });
    s.onboarded[uid] = { at: Date.now(), skipped: true, answers: {}, granted: s.onboarded[uid]?.granted || [] };
    store.save();
    return res.json({ ...onbState(s, uid), server: serverView(s, req.user.id) });
  }
  const given = req.body?.answers;
  if (!given || typeof given !== 'object' || Array.isArray(given)) return res.status(400).json({ error: 'Send your answers' });
  const answers = {}, wanted = new Set();
  for (const q of cfg.questions) {
    const raw = given[q.id] === undefined ? [] : given[q.id];
    if (!Array.isArray(raw) || new Set(raw).size !== raw.length || !raw.every((id) => q.options.some((o) => o.id === id))) return res.status(400).json({ error: 'Unknown answer' });
    if (!q.multi && raw.length > 1) return res.status(400).json({ error: 'Pick one answer for each single-choice question' });
    if (q.required && !raw.length) return res.status(400).json({ error: `Answer "${q.title}"` });
    if (raw.length) answers[q.id] = raw;
    for (const oid of raw) for (const rid of q.options.find((o) => o.id === oid).roles) if (plainRole(s, rid)) wanted.add(rid);
  }
  // swap the roles the previous answers gave for the new ones; roles given by hand stay as they are
  const prev = new Set(s.onboarded[uid]?.granted || []);
  const held = new Set(heldRoleIds(s, uid));
  const heldBefore = new Set(held);
  for (const id of prev) held.delete(id);
  for (const id of wanted) held.add(id);
  const granted = [...wanted].filter((id) => prev.has(id) || !heldBefore.has(id));
  if (!isOwner(s, uid)) { // the owner and co-owners already have everything and hold no roles
    s.memberRoles = s.memberRoles || {};
    const next = s.roles.map((r) => r.id).filter((id) => held.has(id));
    if (next.length) s.memberRoles[uid] = next; else delete s.memberRoles[uid];
  }
  s.onboarded[uid] = { at: Date.now(), skipped: false, answers, granted: isOwner(s, uid) ? [] : granted };
  store.save();
  broadcastServer(s);
  res.json({ ...onbState(s, uid), server: serverView(s, req.user.id) });
});

// Removes a server and everything that belongs to it: messages, uploaded files, icon + banner, voice rooms, every member's settings and
// read positions. Members' open connections are told (`server:removed` with reason 'deleted') and leave the rooms.
function destroyServer(s) {
  const chanIds = new Set(s.channels.map((c) => c.id));
  const gone = [...chanIds].flatMap((cid) => store.messagesIn(cid));
  const fileIds = gone.flatMap((m) => (m.attachments || []).map((a) => a.id).filter(Boolean));
  for (const m of gone) delete db().messages[m.id];
  for (const cid of chanIds) {
    const room = voice.get(cid);
    if (room) { for (const sid of room.values()) io.to(sid).emit('voice:kicked', { channelId: cid }); voice.delete(cid); }
  }
  for (const uid of s.members) {
    forgetNotes(db().users[uid], s);
    for (const sock of userSockets(uid)) {
      sock.emit('server:removed', { serverId: s.id, reason: 'deleted', name: s.name });
      sock.leave('server:' + s.id); s.channels.forEach((c) => sock.leave('channel:' + c.id));
    }
  }
  for (const i of s.installedBots || []) { const bt = db().bots[i.botId]; if (bt) bt.installs = (bt.installs || []).filter((id) => id !== s.id); }
  for (const r of boostsLib.refunds(s, now())) { // every running boost gives back its unused time
    const payer = db().users[r.userId];
    if (!payer) continue;
    const balance = credits.grant(payer, r.amount, 'boost_refund', { note: `${s.name} was deleted`, kind: 'refund' });
    io.to('user:' + payer.id).emit('credits:update', { balance, delta: r.amount, reason: 'refund' });
  }
  delete db().servers[s.id];
  store.save();
  store.deleteFiles(fileIds).catch((e) => console.error(e));
  store.deleteImage(s.iconImage).catch(() => {});
  store.deleteImage(s.bannerImage).catch(() => {});
  store.deleteImage(s.iconAnim).catch(() => {});
  store.deleteImage(s.bannerAnim).catch(() => {});
  for (const id of soundboardLib.audioIds(s)) store.deleteImage(id).catch(() => {}); // the soundboard's clips
}

// The owner cannot just walk away: ownership never passes to "whoever is first in the list". They hand it to a chosen member first
// (POST .../transfer) or delete the server (DELETE /api/servers/:id). The one exception is an owner who is alone: leaving then deletes it.
app.post('/api/servers/:id/leave', auth, (req, res) => {
  const s = db().servers[req.params.id];
  if (!s || !s.members.includes(req.user.id)) return res.status(404).json({ error: 'Not found' });
  if (s.ownerId === req.user.id) {
    if (humanCount(s) > 1) return res.status(400).json({ error: 'You own this server. Transfer ownership to another member first, or delete the server.', code: 'owner_must_transfer' });
    destroyServer(s);
    return res.json({ ok: true, deleted: true });
  }
  s.members = s.members.filter((m) => m !== req.user.id);
  if (s.coOwners) s.coOwners = s.coOwners.filter((m) => m !== req.user.id); // a co-owner can simply leave
  if (s.memberRoles) delete s.memberRoles[req.user.id];
  if (s.onboarded) delete s.onboarded[req.user.id];
  if (s.joinedAt) delete s.joinedAt[req.user.id];
  forgetNotes(req.user, s);
  store.save();
  for (const sock of userSockets(req.user.id)) { voiceLeave(req.user.id, sock.id); sock.leave('server:' + s.id); s.channels.forEach((c) => sock.leave('channel:' + c.id)); } // voiceLeave: someone who leaves must not stay in the server's voice call (kick already did this)
  broadcastServer(s);
  if (req.user.serverTag === s.id) { delete req.user.serverTag; store.save(); io.to('server:' + s.id).emit('user:update', publicUser(req.user)); emitUserUpdate(req.user); } // they no longer wear this server's tag: the people still here and their own devices hear it
  res.json({ ok: true });
  dispatchBots(s, 'memberLeave', { user: req.user, reason: 'left' });
});

// Owner-only, irreversible actions: both re-check the password (and the 2FA code when it is on). Wrong guesses feed the login lockout.
async function ownerConfirmed(req, res) {
  const s = db().servers[req.params.id];
  if (!s || !s.members.includes(req.user.id)) { res.status(404).json({ error: 'Not found' }); return null; }
  if (s.ownerId !== req.user.id) { res.status(403).json({ error: 'Only the server owner can do that' }); return null; }
  const u = req.user;
  if (!(await passwordOk(req, res, u, req.body?.password))) return null;
  if (u.totp && u.totp.enabled && !codeOk(req, res, u, req.body?.code)) return null;
  loginGuard.success(u.username, req.ip);
  return s;
}

app.post('/api/servers/:id/transfer', auth, ah(async (req, res) => {
  const target = typeof req.body?.userId === 'string' ? req.body.userId : '';
  const peek = db().servers[req.params.id];
  // cheap checks first so a typo in the target does not use up the person's 2FA code
  if (peek && peek.ownerId === req.user.id) {
    if (target === req.user.id) return res.status(400).json({ error: 'You already own this server' });
    if (!peek.members.includes(target) || db().users[target]?.bot) return res.status(400).json({ error: 'Pick a current member of the server' });
  }
  const s = await ownerConfirmed(req, res); if (!s) return;
  if (!s.members.includes(target) || target === s.ownerId || db().users[target]?.bot) return res.status(400).json({ error: 'Pick a current member of the server' }); // re-checked after the awaits
  const old = s.ownerId;
  s.ownerId = target;
  if (s.coOwners) s.coOwners = s.coOwners.filter((id) => id !== target); // the new owner no longer needs to be a co-owner
  // the owner holds no roles (they have every permission), and the previous owner becomes an ordinary member
  if (s.memberRoles) delete s.memberRoles[target];
  if (s.visibility === 'private') { // on a private server the old owner must stay allowed, or they could never rejoin
    s.allowed = (s.allowed || []).filter((id) => id !== target);
    if (!s.allowed.includes(old)) s.allowed.push(old);
  }
  store.save();
  broadcastServer(s);
  res.json({ server: serverView(s, req.user.id) });
}));

// Co-owners: the owner can name other members who share the running of the server (POST/DELETE .../co-owners).
// A co-owner has every permission and cannot be kicked or ranked below anyone, exactly like the owner, but only the owner can
// transfer or delete the server, or add and remove co-owners. A co-owner who leaves simply stops being one.
const MAX_CO_OWNERS = 10;
app.post('/api/servers/:id/co-owners', auth, (req, res) => {
  const s = db().servers[req.params.id];
  if (!s || !s.members.includes(req.user.id)) return res.status(404).json({ error: 'Not found' });
  if (s.ownerId !== req.user.id) return res.status(403).json({ error: 'Only the server owner can add co-owners' });
  const target = typeof req.body?.userId === 'string' ? req.body.userId : '';
  if (target === s.ownerId) return res.status(400).json({ error: 'You already own this server' });
  if (!s.members.includes(target) || db().users[target]?.bot) return res.status(400).json({ error: 'Pick a current member of the server' });
  s.coOwners = s.coOwners || [];
  if (s.coOwners.includes(target)) return res.status(400).json({ error: 'That person is already a co-owner' });
  if (s.coOwners.length >= MAX_CO_OWNERS) return res.status(400).json({ error: `A server can have up to ${MAX_CO_OWNERS} co-owners` });
  s.coOwners.push(target);
  if (s.memberRoles) delete s.memberRoles[target]; // like the owner, a co-owner holds no roles: they have every permission
  store.save();
  res.json({ server: broadcastServer(s, req.user.id) });
});
app.delete('/api/servers/:id/co-owners/:uid', auth, (req, res) => {
  const s = db().servers[req.params.id];
  if (!s || !s.members.includes(req.user.id)) return res.status(404).json({ error: 'Not found' });
  if (s.ownerId !== req.user.id) return res.status(403).json({ error: 'Only the server owner can remove co-owners' });
  if (!(s.coOwners || []).includes(req.params.uid)) return res.status(404).json({ error: 'That person is not a co-owner' });
  s.coOwners = s.coOwners.filter((id) => id !== req.params.uid);
  store.save();
  res.json({ server: broadcastServer(s, req.user.id) });
});

app.delete('/api/servers/:id', auth, ah(async (req, res) => {
  const peek = db().servers[req.params.id];
  if (peek && peek.ownerId === req.user.id && str(req.body?.name).trim() !== peek.name) return res.status(400).json({ error: 'Type the server name exactly to confirm' });
  const s = await ownerConfirmed(req, res); if (!s) return;
  destroyServer(s);
  res.json({ ok: true });
}));

// ----- server settings (owner only): name, icon, banner, theme -----
const SERVER_IMAGE_RULES = {
  icon: { field: 'iconImage', maxDim: 512, animField: 'iconAnim', animSize: { w: 192, h: 192 } },
  banner: { field: 'bannerImage', maxDim: 4096, animField: 'bannerAnim', animSize: { w: 720, h: 240 } },
};
// A server theme is just the three seeds themes.js builds a whole palette from.
function cleanServerTheme(t) {
  if (t === null) return null;
  if (!t || typeof t !== 'object' || typeof t.dark !== 'boolean' || !hex.test(t.bg) || !hex.test(t.accent)) return undefined;
  return { dark: t.dark, bg: t.bg.toLowerCase(), accent: t.accent.toLowerCase() };
}
const ownedServer = (req, res) => {
  const s = db().servers[req.params.id];
  if (!s || !s.members.includes(req.user.id)) { res.status(404).json({ error: 'Not found' }); return null; }
  if (!can(s, req.user.id, 'manageServer')) { res.status(403).json({ error: 'You need the Manage server permission to change server settings' }); return null; }
  return s;
};

// Custom invite codes: 3-32 letters, numbers, - or _, stored lowercase and unique across all servers.
const INVITE_RE = /^[a-z0-9_-]{3,32}$/;
const cleanInvite = (c) => String(c ?? '').trim().toLowerCase();
const inviteTaken = (code, exceptId) => Object.values(db().servers).some((x) => x.inviteCode === code && x.id !== exceptId);
function inviteProblem(code, exceptId) {
  if (!INVITE_RE.test(code)) return 'Use 3 to 32 letters, numbers, - or _';
  if (inviteTaken(code, exceptId)) return 'That code is already taken';
  return null;
}

// live check used by the invite field in server settings
app.get('/api/servers/:id/invite-check', auth, (req, res) => {
  const s = ownedServer(req, res);
  if (!s) return;
  const code = cleanInvite(req.query.code);
  const problem = inviteProblem(code, s.id);
  res.json({ code, available: !problem, current: code === s.inviteCode, reason: problem });
});

// what an invite card shows: public details of the server a code points to
// Open to people who are not signed in: the page at /invite/<code> shows this box to a visitor before they have an account.
// A signed-in token is still honoured so members and listed people of a private server get the card.
app.get('/api/invites/:code', inviteLimiter, (req, res) => {
  const bearer = (req.headers.authorization || '').replace(/^Bearer /, '');
  const me = userFromToken(bearer || security.readSessionCookie(req.headers, secureReq(req))); // the web app is signed in by cookie
  if (!me) return authLimiter(req, res, () => sendInvite(req, res, null));
  sendInvite(req, res, me);
});
function sendInvite(req, res, me) {
  const s = Object.values(db().servers).find((x) => x.inviteCode === cleanInvite(req.params.code));
  if (!s) return res.status(404).json({ error: 'This invite is no longer valid' });
  if (!(me && s.members.includes(me.id)) && !canJoin(s, me?.id)) return res.status(403).json({ error: 'This server is private. Ask the owner to add you.' });
  res.json({ invite: inviteView(s) });
}
const inviteView = (s) => ({ code: s.inviteCode, serverId: s.id, name: s.name, iconImage: s.iconImage || null, bannerImage: s.bannerImage || null, iconAnim: s.iconAnim || null, bannerAnim: s.bannerAnim || null, theme: s.theme || null, memberCount: humanCount(s), boostLevel: boostsLib.levelOf(s, now()) });

// the small card that opens when someone clicks a server tag: the invite details, found by server id instead of by code
app.get('/api/servers/:id/tag-card', auth, inviteLimiter, (req, res) => {
  const s = db().servers[req.params.id];
  if (!s || !(s.members.includes(req.user.id) || canJoin(s, req.user.id))) return res.status(404).json({ error: 'Not found' });
  res.json({ invite: { ...inviteView(s), tags: (s.tags || []).slice(0, 3) } });
});

// Tags help people find a public server. Up to 5, each 2-20 characters of a-z 0-9 and -, stored lowercase.
const MAX_TAGS = 5;
function cleanTags(v) {
  if (!Array.isArray(v)) return 'Tags must be a list';
  const out = [];
  for (const raw of v) {
    const t = String(raw ?? '').trim().toLowerCase().replace(/\s+/g, '-').replace(/^#/, '');
    if (!/^[a-z0-9][a-z0-9-]{0,18}[a-z0-9]$/.test(t)) return `"${clip(raw, 24)}" is not a valid tag. Use 2 to 20 letters, numbers or dashes.`;
    if (!out.includes(t)) out.push(t);
  }
  if (out.length > MAX_TAGS) return `You can use up to ${MAX_TAGS} tags`;
  return out;
}

// ----- reports on public listings -----
// Anyone signed in can report a public server (reason + optional details). Each person has one report per server (a new one replaces
// the old). When REPORTS_TO_HIDE different established accounts (older than a day) have reported it, the listing is hidden from the
// explorer and the owner cannot republish it until a moderator has looked. Moderators are the usernames in ADMIN_USERNAMES.
// The owner never sees who reported.
const reportHits = new security.RateWindow(listing.LISTING.perHour, 3600_000);
const REPORTS_TO_HIDE = posNum(process.env.LISTING_REPORTS_TO_HIDE, listing.LISTING.reportsToHide);
const ADMINS = new Set(String(process.env.ADMIN_USERNAMES || '').toLowerCase().split(',').map((x) => x.trim()).filter(Boolean));
// An admin is a creator account, a name in ADMIN_USERNAMES, or an account a creator made an admin on the /admin page (u.admin = { at, by }).
const isEnvAdmin = (u) => !!u && ADMINS.has(String(u.username).toLowerCase());
const isAdmin = (u) => !!u && !u.bot && !u.deleted && !u.suspended && (isEnvAdmin(u) || !!u.admin || isCreator(u));
// A moderator (u.moderator = { at, by }, set by an admin on the /admin page) can open the page, read every report and dismiss or restore what was
// reported, look people up, and warn or mute them (and take back only what they gave themselves). Nothing else: no removals, suspensions, deletes, account
// actions or the other tabs, and never anything done to a creator, an admin or another moderator. An admin who is also marked moderator is just an admin.
const isModerator = (u) => !!u && !u.bot && !u.deleted && !u.suspended && !!u.moderator && !isAdmin(u);
const canReview = (u) => isAdmin(u) || isModerator(u);

app.post('/api/servers/:id/report', auth, (req, res) => {
  const s = db().servers[req.params.id];
  const isPublic = !!s && s.visibility === 'public';
  // a public listing can be reported by anyone signed in; any other server only by one of its own members (from inside the server)
  if (!s || (!isPublic && !(s.members || []).includes(req.user.id))) return res.status(404).json({ error: 'That server is not listed publicly' });
  if (s.ownerId === req.user.id) return res.status(400).json({ error: 'You cannot report your own server' });
  const reason = str(req.body?.reason);
  if (!listing.REASONS.includes(reason)) return res.status(400).json({ error: 'Pick a reason' });
  const details = clip(req.body?.details, listing.LISTING.maxDetails).trim();
  if (reason === 'other' && !details) return res.status(400).json({ error: 'Tell us what is wrong' });
  if (!reportHits.allow(req.user.id)) return res.status(429).json({ error: 'You have sent a lot of reports. Try again later.' });
  s.reports = (s.reports || []).filter((r) => r.by !== req.user.id);
  s.reports.push({ by: req.user.id, reason, details, at: now(), name: s.name, description: s.description || '', tags: s.tags || [] }); // a copy of what was reported, in case it is edited after
  if (s.reports.length > 200) s.reports = s.reports.slice(-200);
  if (isPublic && !s.listingHold && listing.countedReports(s.reports, db().users, now()) >= REPORTS_TO_HIDE) s.listingHold = { state: 'hidden', at: now() };
  store.save();
  res.json({ ok: true });
});

function adminOnly(req, res, next) { if (!isAdmin(req.user)) return res.status(404).json({ error: 'Not found' }); next(); }
function reviewOnly(req, res, next) { if (!canReview(req.user)) return res.status(404).json({ error: 'Not found' }); next(); }
// restore and dismiss are open to moderators; taking something down for good is for admins
const onlyAdminRemoves = (req, res, action) => { if (action === 'remove' && !isAdmin(req.user)) { res.status(403).json({ error: 'Only an admin can remove something for good' }); return true; } return false; };
app.get('/api/admin/listing-reports', auth, reviewOnly, (_req, res) => {
  const rows = Object.values(db().servers).filter((s) => (s.reports || []).length || s.listingHold).map((s) => ({
    serverId: s.id, name: s.name, description: s.description || '', tags: s.tags || [], visibility: s.visibility || null, members: humanCount(s),
    owner: db().users[s.ownerId]?.username || null, hold: s.listingHold || null, counted: listing.countedReports(s.reports, db().users, now()),
    reports: (s.reports || []).map((r) => ({ by: db().users[r.by]?.username || null, reason: r.reason, details: r.details, at: r.at })),
  })).sort((a, b) => b.reports.length - a.reports.length);
  res.json({ servers: rows, toHide: REPORTS_TO_HIDE });
});
// restore = put it back in the explorer and clear the reports; dismiss = clear the reports only; remove = take it off the public listing for good
app.post('/api/admin/servers/:id/listing', auth, reviewOnly, (req, res) => {
  const s = db().servers[req.params.id];
  if (!s) return res.status(404).json({ error: 'Not found' });
  const action = req.body?.action;
  if (onlyAdminRemoves(req, res, action)) return;
  if (action === 'restore' || action === 'dismiss') { delete s.listingHold; s.reports = []; }
  else if (action === 'remove') { s.listingHold = { state: 'removed', at: now() }; if (s.visibility === 'public') delete s.visibility; }
  else return res.status(400).json({ error: 'action must be restore, dismiss or remove' });
  store.save();
  adminLogAdd(req.user, action + ' server reports', s.name, '');
  broadcastServer(s);
  if (action === 'remove') refreshTagWearers(s);
  res.json({ ok: true, hold: s.listingHold || null });
});
// give a server free sponsored days ({ days: 1-60 }), or end its sponsorship now ({ end: true }); the server does not have to be public yet
app.post('/api/admin/servers/:id/sponsored', auth, adminOnly, (req, res) => {
  const s = db().servers[req.params.id];
  if (!s) return res.status(404).json({ error: 'Not found' });
  if (req.body?.end === true) { sponsoredLib.revoke(s, now()); adminLogAdd(req.user, 'ended sponsored', s.name, ''); }
  else {
    const days = Number(req.body?.days);
    if (!Number.isInteger(days) || days < 1 || days > sponsoredLib.MAX_AHEAD_DAYS) return res.status(400).json({ error: `days must be a whole number from 1 to ${sponsoredLib.MAX_AHEAD_DAYS}, or send end: true` });
    sponsoredLib.grant(s, days, now());
    adminLogAdd(req.user, 'granted sponsored', s.name, days + ' days');
  }
  store.save();
  res.json({ ok: true, sponsored: sponsoredLib.ownerView(s, now()) });
});

// ----- bots: developer accounts, bot records, the explorer's Bots tab -----
// Anyone can turn on a developer account (Settings > Developer, POST /api/developer/join). A developer writes bots (JavaScript, see bots.js)
// that are private (only they can install them) or public (listed in the explorer, anyone who manages a server can add them).
// Public bots follow the same text rules and reporting as public servers. The sandbox, bot accounts, installing and events are in the
// "bots, part 3" block below.
const botSaves = new security.RateWindow(60, 3600_000);
const myBots = (uid) => Object.values(db().bots).filter((b) => b.ownerId === uid);
const developerOnly = (req, res, next) => (req.user.developer || isCreator(req.user) ? next() : res.status(403).json({ error: 'Turn on your developer account first', code: 'not_developer' }));
const viewBot = (b, uid) => botsLib.botView(b, uid, db().users);

app.get('/api/developer', auth, (req, res) => res.json({ developer: !!req.user.developer || isCreator(req.user), bots: req.user.developer || isCreator(req.user) ? myBots(req.user.id).map((b) => ownBotView(b, req.user.id)) : [], limits: { ...botsLib.LIMITS, ...botrun.LIMITS, state: botstate.LIMITS, fetch: botfetch.LIMITS }, fetchHosts: fetcher.hosts }));
app.post('/api/developer/join', auth, (req, res) => {
  if (req.body?.accept !== true) return res.status(400).json({ error: 'Please accept the developer terms' });
  if (!req.user.developer) { req.user.developer = { at: now() }; store.save(); }
  res.json({ developer: true, user: ownUser(req.user) });
});

app.post('/api/bots', auth, developerOnly, (req, res) => {
  if (myBots(req.user.id).length >= botsLib.LIMITS.perDeveloper) return res.status(400).json({ error: `You can have up to ${botsLib.LIMITS.perDeveloper} bots` });
  if (!botSaves.allow(req.user.id)) return res.status(429).json({ error: 'You are saving bots too fast. Try again later.' });
  const r = botsLib.checkBot(req.body, { words: BLOCKED_WORDS });
  if (r.error) return res.status(400).json({ error: r.error });
  const b = { id: store.id(), ownerId: req.user.id, tags: [], installs: [], reports: [], createdAt: now(), updatedAt: now(), ...r.value };
  db().bots[b.id] = b;
  store.save();
  res.json({ bot: ownBotView(b, req.user.id) });
});
app.get('/api/bots/:id', auth, (req, res) => {
  const b = db().bots[req.params.id];
  if (!b || (b.ownerId !== req.user.id && (b.visibility !== 'public' || b.listingHold))) return res.status(404).json({ error: 'Bot not found' });
  res.json({ bot: viewBot(b, req.user.id) });
});
app.patch('/api/bots/:id', auth, developerOnly, (req, res) => {
  const b = db().bots[req.params.id];
  if (!b || b.ownerId !== req.user.id) return res.status(404).json({ error: 'Bot not found' });
  if (b.listingHold && (req.body?.visibility === 'public' || (b.visibility === 'public' && ['name', 'description', 'about', 'tags', 'commands'].some((k) => req.body?.[k] !== undefined)))) {
    return res.status(400).json({ error: b.listingHold.state === 'removed' ? 'This bot was removed from the public listing after reports.' : 'This bot\'s public listing is under review after reports. It cannot be changed until the review is done.' });
  }
  if (!botSaves.allow(req.user.id)) return res.status(429).json({ error: 'You are saving bots too fast. Try again later.' });
  const r = botsLib.checkBot(req.body, { current: b, words: BLOCKED_WORDS });
  if (r.error) return res.status(400).json({ error: r.error });
  const wasPublic = b.visibility === 'public';
  const popupBefore = JSON.stringify([b.prefix || null, b.commands || []]);
  Object.assign(b, r.value, { updatedAt: now() });
  if (r.value.code !== undefined) guard.resume(b.id); // new code lifts a pause
  syncBotUser(b);
  // a bot that goes private only stays where its developer manages the server: strangers installed it while it was public
  if (wasPublic && b.visibility === 'private') removeEverywhere(b, (sv) => can(sv, b.ownerId, 'manageServer'));
  // the prefix and commands are part of each server's view (the chat box popup reads them): tell the servers that still have the bot
  if (popupBefore !== JSON.stringify([b.prefix || null, b.commands || []])) {
    for (const sid of b.installs || []) { const sv = db().servers[sid]; if (sv && installOf(sv, b.id)) broadcastServer(sv); }
  }
  store.save();
  res.json({ bot: ownBotView(b, req.user.id) });
});
app.delete('/api/bots/:id', auth, (req, res) => {
  const b = db().bots[req.params.id];
  if (!b || b.ownerId !== req.user.id) return res.status(404).json({ error: 'Bot not found' });
  removeEverywhere(b); // a deleted bot leaves every server it was in (its account stays on record so old messages keep the name)
  guard.forget(b.id);
  delete db().bots[b.id];
  store.save();
  res.json({ ok: true });
});

// Bot picture: PNG, JPEG or WebP up to 500 px, checked like profile pictures. The bot's account shows the same image in member lists and next
// to its messages. While a listing is under review or removed the developer cannot change it (same as the other public details).
async function setBotAvatar(b, buf) {
  const old = b.avatarImage || null;
  b.avatarImage = buf ? await store.putImage(buf) : null;
  const u = b.userId && db().users[b.userId];
  if (u) { u.avatarImage = b.avatarImage; emitUserUpdate(u); }
  await store.flush(); // everything points at the new image before the old one is deleted
  if (old && old !== b.avatarImage) await store.deleteImage(old);
  tellDeveloper(b);
}
const ownBotForImage = (req, res) => {
  const b = botById(req.params.id);
  if (!b || b.ownerId !== req.user.id) { res.status(404).json({ error: 'Bot not found' }); return null; }
  if (b.listingHold) { res.status(400).json({ error: 'This bot\'s public listing is under review or was removed. Its picture cannot be changed now.' }); return null; }
  return b;
};
app.put('/api/bots/:id/avatar', auth, developerOnly, uploadLimiter, rawImage, ah(async (req, res) => {
  const b = ownBotForImage(req, res); if (!b) return;
  const buf = req.body;
  if (!Buffer.isBuffer(buf) || !buf.length) return res.status(400).json({ error: 'Choose a PNG, JPEG or WebP image' });
  const info = sniffImage(buf);
  if (!info) return res.status(400).json({ error: 'That file is not a valid PNG, JPEG or WebP image' });
  if (info.width > 500 || info.height > 500) return res.status(400).json({ error: 'Image is too large (max 500px per side)' });
  await setBotAvatar(b, buf);
  res.json({ bot: ownBotView(b, req.user.id) });
}));
app.delete('/api/bots/:id/avatar', auth, developerOnly, ah(async (req, res) => {
  const b = ownBotForImage(req, res); if (!b) return;
  await setBotAvatar(b, null);
  res.json({ bot: ownBotView(b, req.user.id) });
}));

// Bot banner: the wide picture on the bot's page in the explorer and on its account's profile. PNG, JPEG or WebP, up to 1600 x 600 px.
// Same rules as the picture: checked on upload, replaced images are deleted, locked while a listing is under review.
async function setBotBanner(b, buf) {
  const old = b.bannerImage || null;
  b.bannerImage = buf ? await store.putImage(buf) : null;
  const u = b.userId && db().users[b.userId];
  if (u) { u.bannerImage = b.bannerImage; emitUserUpdate(u); }
  await store.flush(); // everything points at the new image before the old one is deleted
  if (old && old !== b.bannerImage) await store.deleteImage(old);
  tellDeveloper(b);
}
app.put('/api/bots/:id/banner', auth, developerOnly, uploadLimiter, rawImage, ah(async (req, res) => {
  const b = ownBotForImage(req, res); if (!b) return;
  const buf = req.body;
  if (!Buffer.isBuffer(buf) || !buf.length) return res.status(400).json({ error: 'Choose a PNG, JPEG or WebP image' });
  const info = sniffImage(buf);
  if (!info) return res.status(400).json({ error: 'That file is not a valid PNG, JPEG or WebP image' });
  if (info.width > botsLib.LIMITS.bannerW || info.height > botsLib.LIMITS.bannerH) return res.status(400).json({ error: `Banner is too large (max ${botsLib.LIMITS.bannerW} x ${botsLib.LIMITS.bannerH} px)` });
  await setBotBanner(b, buf);
  res.json({ bot: ownBotView(b, req.user.id) });
}));
app.delete('/api/bots/:id/banner', auth, developerOnly, ah(async (req, res) => {
  const b = ownBotForImage(req, res); if (!b) return;
  await setBotBanner(b, null);
  res.json({ bot: ownBotView(b, req.user.id) });
}));

// ----- badges (creator accounts only) -----
// A creator makes badges (a name plus a picture, or an emoji on a colour) and gives them to people by username. The Creator badge itself is automatic.
const creatorOnly = (req, res, next) => (isCreator(req.user) ? next() : res.status(403).json({ error: 'Only the creator account can manage badges', code: 'not_creator' }));
const BADGE_LIMITS = { name: 24, total: 200, perUser: 100, desc: 80 };
const badgeOwnView = (b) => ({
  id: b.id, name: b.name, emoji: b.emoji || '', color: b.color || '#8c6b4f', image: b.image || null,
  desc: b.desc || '', price: Number.isInteger(b.price) && b.price > 0 ? b.price : null, // a price puts the badge on sale in the credits shop
  shopEnds: Number.isFinite(b.shopEnds) && b.shopEnds > 0 ? b.shopEnds : null, // when it leaves the shop; pinned = always shown; daily = takes part in the daily shop (see shop.js)
  pinned: b.pinned === true, daily: b.daily === true,
  holders: Object.values(db().users).filter((u) => Array.isArray(u.badges) && u.badges.includes(b.id)).map((u) => ({ id: u.id, username: u.username, displayName: u.displayName })),
});
const badgeById = (id) => (db().badges && db().badges[id]) || null;
function cleanBadgeFields(body, partial) {
  const out = {};
  if (!partial || body.name !== undefined) {
    const name = String(body.name ?? '').trim().replace(/\s+/g, ' ');
    if (!name || Array.from(name).length > BADGE_LIMITS.name) return { error: `A badge name is 1-${BADGE_LIMITS.name} characters` };
    out.name = name;
  }
  if (body.emoji !== undefined) {
    const emoji = String(body.emoji ?? '').trim();
    if (Array.from(emoji).length > 4) return { error: 'Use a single emoji' };
    out.emoji = emoji;
  }
  if (body.color !== undefined) {
    if (!/^#[0-9a-f]{6}$/i.test(String(body.color))) return { error: 'Colour must look like #8c6b4f' };
    out.color = String(body.color).toLowerCase();
  }
  if (body.desc !== undefined) {
    const desc = String(body.desc ?? '').trim().replace(/\s+/g, ' ');
    if (Array.from(desc).length > BADGE_LIMITS.desc) return { error: `A description is at most ${BADGE_LIMITS.desc} characters` };
    out.desc = desc;
  }
  if (body.price !== undefined) {
    if (body.price === null || body.price === '') out.price = null; // off sale
    else {
      const p = Number(body.price);
      if (!Number.isInteger(p) || p < 1 || p > credits.shop.MAX_PRICE) return { error: `The price is a whole number of credits from 1 to ${credits.shop.MAX_PRICE.toLocaleString('en-US')}` };
      out.price = p;
    }
  }
  if (body.shopEnds !== undefined) {
    if (body.shopEnds === null || body.shopEnds === '') out.shopEnds = null; // no end date
    else {
      const t = Number(body.shopEnds);
      if (!Number.isFinite(t) || t <= now()) return { error: 'Pick an end date that is still to come' };
      if (t > now() + 5 * 365 * 86_400_000) return { error: 'That end date is too far away' };
      out.shopEnds = Math.round(t);
    }
  }
  if (body.pinned !== undefined) out.pinned = body.pinned === true;
  if (body.daily !== undefined) out.daily = body.daily === true;
  return { out };
}
const badgeNameReserved = (name) => ['creator', 'founder', 'artist', 'affiliate'].includes(name.toLowerCase());
const tellHolders = (id) => { for (const u of Object.values(db().users)) if (Array.isArray(u.badges) && u.badges.includes(id)) emitUserUpdate(u); };
app.get('/api/badges', auth, creatorOnly, (_req, res) => res.json({ badges: Object.values(db().badges).map(badgeOwnView), limits: BADGE_LIMITS }));
app.post('/api/badges', auth, creatorOnly, (req, res) => {
  if (Object.keys(db().badges).length >= BADGE_LIMITS.total) return res.status(400).json({ error: `At most ${BADGE_LIMITS.total} badges` });
  const { out, error } = cleanBadgeFields(req.body || {}, false);
  if (error) return res.status(400).json({ error });
  if (badgeNameReserved(out.name)) return res.status(409).json({ error: 'That name is reserved' });
  const b = { id: store.id(), name: out.name, emoji: out.emoji || '', color: out.color || '#8c6b4f', image: null, desc: out.desc || '', price: out.price ?? null, shopEnds: out.shopEnds ?? null, pinned: out.pinned === true, daily: out.daily === true, createdBy: req.user.id, createdAt: now() };
  db().badges[b.id] = b; store.save();
  res.json({ badge: badgeOwnView(b) });
});
app.patch('/api/badges/:id', auth, creatorOnly, (req, res) => {
  const b = badgeById(req.params.id); if (!b) return res.status(404).json({ error: 'Badge not found' });
  const { out, error } = cleanBadgeFields(req.body || {}, true);
  if (error) return res.status(400).json({ error });
  if (out.name && badgeNameReserved(out.name)) return res.status(409).json({ error: 'That name is reserved' });
  Object.assign(b, out); store.save(); tellHolders(b.id);
  res.json({ badge: badgeOwnView(b) });
});
app.delete('/api/badges/:id', auth, creatorOnly, ah(async (req, res) => {
  const b = badgeById(req.params.id); if (!b) return res.status(404).json({ error: 'Badge not found' });
  const holders = Object.values(db().users).filter((u) => Array.isArray(u.badges) && u.badges.includes(b.id));
  for (const u of holders) u.badges = u.badges.filter((x) => x !== b.id);
  const img = b.image, stk = stickersLib.stickersOf(b).map((s) => s.id); delete db().badges[b.id];
  for (const u of holders) emitUserUpdate(u);
  await store.flush();
  if (img) await store.deleteImage(img);
  for (const sid of stk) await store.deleteImage(sid); // a sticker pack's pictures go with it
  res.json({ ok: true });
}));
app.put('/api/badges/:id/image', auth, creatorOnly, uploadLimiter, rawImage, ah(async (req, res) => {
  const b = badgeById(req.params.id); if (!b) return res.status(404).json({ error: 'Badge not found' });
  if (stickersLib.isPack(b)) return res.status(400).json({ error: 'A sticker pack has no single picture' });
  const buf = req.body;
  if (!Buffer.isBuffer(buf) || !buf.length) return res.status(400).json({ error: 'Choose a PNG, JPEG or WebP image' });
  const info = sniffImage(buf);
  if (!info) return res.status(400).json({ error: 'That file is not a valid PNG, JPEG or WebP image' });
  if (info.width > 512 || info.height > 512) return res.status(400).json({ error: 'Image is too large (max 512px per side)' });
  const old = b.image || null;
  b.image = await store.putImage(buf);
  await store.flush(); tellHolders(b.id);
  if (old && old !== b.image) await store.deleteImage(old);
  res.json({ badge: badgeOwnView(b) });
}));
app.delete('/api/badges/:id/image', auth, creatorOnly, ah(async (req, res) => {
  const b = badgeById(req.params.id); if (!b) return res.status(404).json({ error: 'Badge not found' });
  const old = b.image || null; b.image = null;
  await store.flush(); tellHolders(b.id);
  if (old) await store.deleteImage(old);
  res.json({ badge: badgeOwnView(b) });
}));
const userByName = (name) => { const n = String(name || '').trim().replace(/^@/, '').toLowerCase(); return n ? Object.values(db().users).find((x) => !x.bot && x.username.toLowerCase() === n) : null; };
app.post('/api/badges/:id/give', auth, creatorOnly, (req, res) => {
  const b = badgeById(req.params.id); if (!b) return res.status(404).json({ error: 'Badge not found' });
  const u = userByName(req.body?.username); if (!u) return res.status(404).json({ error: 'No account with that username' });
  u.badges = Array.isArray(u.badges) ? u.badges : [];
  if (!u.badges.includes(b.id)) {
    if (u.badges.length >= BADGE_LIMITS.perUser) return res.status(400).json({ error: `Nobody can hold more than ${BADGE_LIMITS.perUser} badges` });
    u.badges.push(b.id); recap.bump(u, 'badges', 1); store.save(); emitUserUpdate(u);
  }
  res.json({ badge: badgeOwnView(b) });
});
// Spark and Premium have no checkout yet: a creator account gives them by username for a number of days (Plus comes from the storage plan).
app.post('/api/supporter/grant', auth, creatorOnly, (req, res) => {
  const u = userByName(req.body?.username); if (!u) return res.status(404).json({ error: 'No account with that username' });
  const r = supporterLib.grant(u, req.body?.rank, Number(req.body?.days), now());
  if (!r.ok) return res.status(400).json({ error: r.error });
  store.save(); emitUserUpdate(u);
  res.json({ rank: req.body.rank, until: r.until });
});
app.delete('/api/supporter/:username', auth, creatorOnly, (req, res) => {
  const u = userByName(req.params.username); if (!u) return res.status(404).json({ error: 'No account with that username' });
  if (supporterLib.revoke(u)) { store.save(); emitUserUpdate(u); }
  res.json({ ok: true });
});
app.delete('/api/badges/:id/give/:username', auth, creatorOnly, (req, res) => {
  const b = badgeById(req.params.id); if (!b) return res.status(404).json({ error: 'Badge not found' });
  const u = userByName(req.params.username); if (!u) return res.status(404).json({ error: 'No account with that username' });
  if (Array.isArray(u.badges) && u.badges.includes(b.id)) { u.badges = u.badges.filter((x) => x !== b.id); store.save(); emitUserUpdate(u); }
  res.json({ badge: badgeOwnView(b) });
});

// ----- artists: apply, get reviewed, sell badges in the shop -----
// The rules (statuses, limits, the artist's cut) are in artists.js; read the flow at the top of that file. Routes:
//   GET    /api/artists/me                          the person's application, their items, the limits, and whether they can review
//   PUT    /api/artists/pieces/:slot  (0-3)         put a piece of art in the draft application (replaces what was in that slot)
//   DELETE /api/artists/pieces/:slot                take one out of the draft
//   POST   /api/artists/apply { note }              send the draft in (needs all four pieces)
//   POST/PATCH/DELETE /api/artists/items[/:id]      an approved artist's shop items; PUT .../image; POST .../submit sends one for review
//   GET    /api/artists/review                      moderators: the applications and items waiting
//   POST   /api/artists/review/applications/:uid and /review/items/:id   { action: 'approve' | 'reject', note }
// Moderators are creator accounts and the usernames in ADMIN_USERNAMES. Nobody can review their own application or items.
const isReviewer = (u) => isCreator(u) || isAdmin(u);
const reviewerOnly = (req, res, next) => (isReviewer(req.user) ? next() : res.status(404).json({ error: 'Not found' }));
const artistSaves = new security.RateWindow(60, 3600_000);
const artistRec = (uid) => (db().artists && db().artists[uid]) || null;
const artistOnly = (req, res, next) => (!req.user.bot && artistsLib.isArtist(artistRec(req.user.id)) ? next() : res.status(403).json({ error: 'Only approved artists can do that', code: 'not_artist' }));
const myItems = (uid) => Object.values(db().badges).filter((b) => b.artistId === uid);
// how many people own an item, not counting the artist (they get their own work for free, see artistsLib.ownIt, so they are not a sale)
const ownersOf = (id, artistId = null) => Object.values(db().users).filter((u) => u.id !== artistId && Array.isArray(u.badges) && u.badges.includes(id)).length;
// the artist's free copy of an approved item. Returns true when it was added now (the caller saves and tells their devices).
const giveArtistCopy = (b) => artistsLib.ownIt(db().users[b.artistId], b, db().badges);
const itemView = (b) => ({
  id: b.id, kind: artistsLib.kindOf(b), name: b.name, desc: b.desc || '', price: Number.isInteger(b.price) && b.price > 0 ? b.price : null, image: b.image || null,
  status: b.status || 'draft', reviewNote: b.status === 'rejected' || b.status === 'approved' ? b.reviewNote || '' : '', sold: ownersOf(b.id, b.artistId),
  ...(stickersLib.isPack(b) ? { stickers: stickersLib.stickerViews(b) } : {}), // a sticker pack shows its stickers instead of one picture
});
const personOf = (uid) => { const u = db().users[uid]; return { userId: uid, username: u ? u.username : null, displayName: u ? u.displayName : null }; };
const ownItem = (req, res) => {
  const b = badgeById(req.params.id);
  if (!b || b.artistId !== req.user.id) { res.status(404).json({ error: 'Item not found' }); return null; }
  return b;
};
// a PNG, JPEG or WebP the browser sent, checked like the other pictures: { buf } or { error }
function readPicture(req, maxSide) {
  const buf = req.body;
  if (!Buffer.isBuffer(buf) || !buf.length) return { error: 'Choose a PNG, JPEG or WebP image' };
  const info = sniffImage(buf);
  if (!info) return { error: 'That file is not a valid PNG, JPEG or WebP image' };
  if (info.width > maxSide || info.height > maxSide) return { error: `Image is too large (max ${maxSide}px per side)` };
  return { buf, info };
}

app.get('/api/artists/me', auth, (req, res) => {
  const rec = artistRec(req.user.id), reviewer = isReviewer(req.user);
  // items approved before artists got a free copy of their own work: hand it over the first time they look
  if (artistsLib.isArtist(rec) && myItems(req.user.id).map(giveArtistCopy).includes(true)) { store.save(); emitUserUpdate(req.user); }
  res.json({
    application: artistsLib.view(rec, now()),
    items: artistsLib.isArtist(rec) ? myItems(req.user.id).map(itemView) : [],
    limits: { ...artistsLib.LIMITS, cutPercent: artistsLib.CUT_PERCENT, stickers: { min: stickersLib.LIMITS.minPack, max: stickersLib.LIMITS.maxPack, bytes: stickersLib.LIMITS.maxBytes, minSide: stickersLib.LIMITS.minSide, maxSide: stickersLib.LIMITS.maxSide } },
    reviewer,
    shopLink: req.user.showShop === true, // the checkbox in Settings > Artist: show a link to my marketplace on my profile
    ...(reviewer ? { waiting: { applications: Object.values(db().artists).filter((r) => r.status === 'pending').length, items: Object.values(db().badges).filter((b) => artistsLib.isItem(b) && b.status === 'pending').length } } : {}),
  });
});

// An approved artist switches a link to their marketplace (their items in the shop) on or off on their profile. Off until they choose.
app.post('/api/artists/shop-link', auth, artistOnly, (req, res) => {
  if (typeof (req.body && req.body.enabled) !== 'boolean') return res.status(400).json({ error: 'Say whether the link is on or off' });
  if (req.body.enabled) req.user.showShop = true; else delete req.user.showShop;
  store.save(); emitUserUpdate(req.user);
  res.json({ shopLink: req.user.showShop === true });
});

app.put('/api/artists/pieces/:slot', auth, uploadLimiter, rawImage, ah(async (req, res) => {
  const slot = artistsLib.validSlot(req.params.slot);
  if (slot < 0) return res.status(400).json({ error: 'Pieces are numbered 0 to 3' });
  const pic = readPicture(req, artistsLib.LIMITS.maxSide);
  if (pic.error) return res.status(400).json({ error: pic.error });
  const o = artistsLib.open(artistRec(req.user.id), req.user.id, now()); // a person who was rejected starts a fresh draft once the wait is over
  if (!o.ok) return res.status(o.status).json({ error: o.error });
  if (!artistSaves.allow(req.user.id)) return res.status(429).json({ error: 'You are saving too fast. Try again later.' });
  const rec = o.rec; db().artists[req.user.id] = rec;
  const old = rec.pieces[slot] || null;
  const id = await store.putImage(pic.buf);
  if (rec.status !== 'draft') { await store.deleteImage(id); return res.status(409).json({ error: 'Your application was already sent' }); } // sent while the picture was uploading
  rec.pieces[slot] = id;
  await store.flush(); // the draft points at the new picture before the old ones are deleted
  for (const gone of [...o.dropped, old]) if (gone && gone !== id) await store.deleteImage(gone);
  res.json({ application: artistsLib.view(rec, now()) });
}));
app.delete('/api/artists/pieces/:slot', auth, ah(async (req, res) => {
  const slot = artistsLib.validSlot(req.params.slot);
  if (slot < 0) return res.status(400).json({ error: 'Pieces are numbered 0 to 3' });
  const rec = artistRec(req.user.id);
  if (!rec || rec.status !== 'draft') return res.status(409).json({ error: 'Only a draft can be changed' });
  const old = rec.pieces[slot] || null; rec.pieces[slot] = null;
  await store.flush();
  if (old) await store.deleteImage(old);
  res.json({ application: artistsLib.view(rec, now()) });
}));
app.post('/api/artists/apply', auth, (req, res) => {
  if (req.user.bot) return res.status(403).json({ error: 'Bots cannot apply' });
  const rec = artistRec(req.user.id);
  const r = artistsLib.submit(rec, req.body && req.body.note, now(), isAdmin(req.user)); // creator and admin accounts need no review
  if (!r.ok) return res.status(r.status).json({ error: r.error });
  store.save();
  if (rec.status === 'approved') emitUserUpdate(req.user); // the Artist badge shows right away
  res.json({ application: artistsLib.view(rec, now()) });
});

app.post('/api/artists/items', auth, artistOnly, (req, res) => {
  if (!artistsLib.itemRoom(myItems(req.user.id))) return res.status(400).json({ error: `You can have up to ${artistsLib.LIMITS.items} items` });
  if (Object.keys(db().badges).length >= BADGE_LIMITS.total) return res.status(400).json({ error: 'The shop is full right now' });
  const { out, error } = artistsLib.cleanItem(req.body, false);
  if (error) return res.status(400).json({ error });
  if (badgeNameReserved(out.name)) return res.status(409).json({ error: 'That name is reserved' });
  if (!artistSaves.allow(req.user.id)) return res.status(429).json({ error: 'You are saving too fast. Try again later.' });
  const b = { id: store.id(), kind: out.kind, name: out.name, emoji: '', color: '#8c6b4f', image: null, desc: out.desc || '', price: out.price, shopEnds: null, pinned: false, daily: false, artistId: req.user.id, status: 'draft', createdBy: req.user.id, createdAt: now() };
  db().badges[b.id] = b; store.save();
  res.json({ item: itemView(b) });
});
app.patch('/api/artists/items/:id', auth, artistOnly, (req, res) => {
  const b = ownItem(req, res); if (!b) return;
  const r = artistsLib.editItem(b, req.body);
  if (!r.ok) return res.status(r.status).json({ error: r.error });
  if (r.out.name && badgeNameReserved(r.out.name)) return res.status(409).json({ error: 'That name is reserved' });
  if (!artistSaves.allow(req.user.id)) return res.status(429).json({ error: 'You are saving too fast. Try again later.' });
  artistsLib.applyEdit(b, r.out); store.save();
  res.json({ item: itemView(b) });
});
app.put('/api/artists/items/:id/image', auth, artistOnly, uploadLimiter, rawImage, ah(async (req, res) => {
  const b = ownItem(req, res); if (!b) return;
  if (b.status === 'approved') return res.status(409).json({ error: 'An approved item’s picture cannot be changed. Make a new item instead.' });
  if (stickersLib.isPack(b)) return res.status(400).json({ error: 'A sticker pack is made of stickers. Add them one by one.' });
  const pic = readPicture(req, artistsLib.isFrame(b) ? artistsLib.FRAME.maxSide : 512);
  if (pic.error) return res.status(400).json({ error: pic.error });
  if (artistsLib.isFrame(b) && (pic.info.width !== pic.info.height || pic.info.width < artistsLib.FRAME.minSide)) return res.status(400).json({ error: `A frame picture is a square, at least ${artistsLib.FRAME.minSide}px. Use the template.` });
  const id = await store.putImage(pic.buf);
  if (b.status === 'approved' || !badgeById(b.id)) { await store.deleteImage(id); return res.status(409).json({ error: 'This item can no longer be changed' }); } // approved or deleted while uploading
  const old = b.image || null; b.image = id; artistsLib.applyEdit(b, {}); // a changed picture takes the item back to a draft
  await store.flush();
  if (old && old !== id) await store.deleteImage(old);
  res.json({ item: itemView(b) });
}));
// Stickers in a pack. A sticker is one stored picture (a PNG, JPEG, WebP or a GIF) with a name; its id is the picture's id (stickers.js).
// Changing a pack that is waiting for review or was rejected takes it back to a draft, like every other edit to an item.
const rawSticker = express.raw({ type: stickersLib.TYPES, limit: stickersLib.LIMITS.maxBytes + 4096 });
app.post('/api/artists/items/:id/stickers', auth, artistOnly, uploadLimiter, rawSticker, ah(async (req, res) => {
  const b = ownItem(req, res); if (!b) return;
  const n = stickersLib.cleanName(req.query.name);
  if (n.error) return res.status(400).json({ error: n.error });
  const room = stickersLib.roomFor(b, n.name);
  if (!room.ok) return res.status(room.status).json({ error: room.error });
  const pic = stickersLib.check(req.body);
  if (pic.error) return res.status(400).json({ error: pic.error });
  if (!artistSaves.allow(req.user.id)) return res.status(429).json({ error: 'You are saving too fast. Try again later.' });
  const id = await store.putImage(pic.data);
  if (!badgeById(b.id) || !stickersLib.roomFor(b, n.name).ok) { await store.deleteImage(id); return res.status(409).json({ error: 'This pack can no longer be changed' }); } // approved, deleted, full or the name taken while uploading
  if (!Array.isArray(b.stickers)) b.stickers = [];
  b.stickers.push({ id, name: n.name, animated: pic.animated, w: pic.w, h: pic.h });
  artistsLib.applyEdit(b, {});
  await store.flush();
  res.json({ item: itemView(b) });
}));
app.delete('/api/artists/items/:id/stickers/:sid', auth, artistOnly, ah(async (req, res) => {
  const b = ownItem(req, res); if (!b) return;
  if (!stickersLib.isPack(b)) return res.status(400).json({ error: 'That item is not a sticker pack' });
  if (b.status === 'approved') return res.status(409).json({ error: 'An approved pack cannot be changed. Make a new pack instead.' });
  const list = stickersLib.stickersOf(b), i = list.findIndex((s) => s.id === req.params.sid);
  if (i < 0) return res.status(404).json({ error: 'Sticker not found' });
  const [gone] = list.splice(i, 1);
  artistsLib.applyEdit(b, {});
  await store.flush(); // the pack stops pointing at the picture before it is deleted
  await store.deleteImage(gone.id);
  res.json({ item: itemView(b) });
}));
// The picker: the packs this person bought, and their own (also while they are drafts, so an artist can try them).
app.get('/api/stickers/mine', auth, (req, res) => {
  res.json({ packs: req.user.bot ? [] : stickersLib.ownedPacks(req.user, db().badges), limits: { min: stickersLib.LIMITS.minPack, max: stickersLib.LIMITS.maxPack, bytes: stickersLib.LIMITS.maxBytes, minSide: stickersLib.LIMITS.minSide, maxSide: stickersLib.LIMITS.maxSide } });
});

// Channel messages only: a sticker is a message whose whole text is its token (stickers.js), and the sender has to own the pack. Returns a reason to
// refuse, or null. (Direct messages and group chats are end-to-end encrypted: the server never sees the token, the browser only offers owned stickers.)
function stickerProblem(uid, content, { hasAtts = false, hasPoll = false } = {}) {
  if (stickersLib.mixed(content)) return 'A sticker is sent on its own, not inside a message';
  const id = stickersLib.idOf(content);
  if (!id) return null;
  if (hasAtts || hasPoll) return 'A sticker is sent on its own';
  return stickersLib.mayUse(db().users[uid], db().badges, id) ? null : 'You do not have that sticker';
}

app.post('/api/artists/items/:id/submit', auth, artistOnly, (req, res) => {
  const b = ownItem(req, res); if (!b) return;
  const r = artistsLib.submitItem(b, now(), isAdmin(req.user)); // creator and admin accounts need no review (they cannot review their own items anyway)
  if (!r.ok) return res.status(r.status).json({ error: r.error });
  const rec = artistRec(req.user.id);
  if (b.status === 'approved' && artistsLib.isArtist(rec) && rec.badge !== true) { rec.badge = true; emitUserUpdate(req.user); } // their first approved item earns the Artist badge
  if (b.status === 'approved' && giveArtistCopy(b)) emitUserUpdate(req.user); // a creator account's item is approved on the spot, so it is theirs at once
  store.save();
  res.json({ item: itemView(b) });
});
app.delete('/api/artists/items/:id', auth, artistOnly, ah(async (req, res) => {
  const b = ownItem(req, res); if (!b) return;
  if (ownersOf(b.id, b.artistId)) return res.status(409).json({ error: 'People own this badge, so it cannot be deleted. Set its price to nothing to take it off sale.' });
  const img = b.image, stk = stickersLib.stickersOf(b).map((s) => s.id); delete db().badges[b.id];
  const au = db().users[req.user.id]; if (au && Array.isArray(au.badges)) au.badges = au.badges.filter((x) => x !== b.id); // the artist's own copy goes with it
  emitUserUpdate(req.user);
  await store.flush();
  if (img) await store.deleteImage(img);
  for (const sid of stk) await store.deleteImage(sid); // a pack's stickers go with it
  res.json({ ok: true });
}));

app.get('/api/artists/review', auth, reviewerOnly, (req, res) => {
  const applications = Object.values(db().artists).filter((r) => r.status === 'pending').sort((a, b) => (a.appliedAt || 0) - (b.appliedAt || 0))
    .map((r) => ({ ...personOf(r.id), note: r.note || '', pieces: artistsLib.pieceIds(r), appliedAt: r.appliedAt || null, own: r.id === req.user.id }));
  const items = Object.values(db().badges).filter((b) => artistsLib.isItem(b) && b.status === 'pending').sort((a, b) => (a.submittedAt || 0) - (b.submittedAt || 0))
    .map((b) => ({ id: b.id, kind: artistsLib.kindOf(b), name: b.name, desc: b.desc || '', price: b.price, image: b.image || null, ...(stickersLib.isPack(b) ? { stickers: stickersLib.stickerViews(b) } : {}), artist: personOf(b.artistId), submittedAt: b.submittedAt || null, own: b.artistId === req.user.id }));
  res.json({ applications, items });
});
app.post('/api/artists/review/applications/:uid', auth, reviewerOnly, (req, res) => {
  if (req.params.uid === req.user.id) return res.status(403).json({ error: 'Someone else has to review your own application' });
  const rec = artistRec(req.params.uid);
  const r = artistsLib.decide(rec, req.body && req.body.action, req.body && req.body.note, req.user.id, now());
  if (!r.ok) return res.status(r.status).json({ error: r.error });
  store.save();
  if (rec.status === 'approved') { const au = db().users[req.params.uid]; if (au) emitUserUpdate(au); } // the Artist badge shows as soon as they are approved
  res.json({ ok: true, status: rec.status });
});
app.post('/api/artists/review/items/:id', auth, reviewerOnly, (req, res) => {
  const b = badgeById(req.params.id);
  if (b && b.artistId === req.user.id) return res.status(403).json({ error: 'Someone else has to review your own items' });
  const r = artistsLib.decideItem(b, req.body && req.body.action, req.body && req.body.note, req.user.id, now());
  if (!r.ok) return res.status(r.status).json({ error: r.error });
  const rec = artistRec(b.artistId);
  if (b.status === 'approved' && artistsLib.isArtist(rec) && rec.badge !== true) { // their first approved item earns the Artist badge
    rec.badge = true;
    const u = db().users[b.artistId]; if (u) emitUserUpdate(u);
  }
  if (b.status === 'approved' && giveArtistCopy(b)) { const u = db().users[b.artistId]; if (u) emitUserUpdate(u); } // the artist owns it as soon as it is approved, free
  store.save();
  res.json({ ok: true, status: b.status });
});

// ----- affiliates (the /affiliate page; rules in server/affiliate.js) -----
//   GET    /api/affiliate/me                      the person's record, the apps and limits, and whether they can review
//   POST   /api/affiliate/videos { platform, url, seconds, note, slug }   send a video (the first one also picks the link name)
//   DELETE /api/affiliate/videos/:id              take back a video nobody has looked at
//   GET    /api/affiliate/review                  moderators: the videos waiting
//   POST   /api/affiliate/review/:uid/:vid { action: 'approve' | 'reject', quality, seconds, note }   approving pays the credits (only a creator can review their own)
//   POST   /api/affiliate/link-request { slug }   an affiliate asks for a different link name
//   DELETE /api/affiliate/link-request            take that request back
//   POST   /api/affiliate/link-review/:uid { action: 'approve' | 'reject', note }   moderators answer a request (only a creator can answer their own)
const affiliateSends = new security.RateWindow(40, 3600_000);
const affRec = (uid) => (db().affiliates && db().affiliates[uid]) || null;
const affRecords = () => Object.values(db().affiliates || {});
app.get('/api/affiliate/me', auth, (req, res) => {
  if (req.user.bot) return res.status(403).json({ error: 'Bots cannot join the affiliate program' });
  const reviewer = isReviewer(req.user);
  res.json({
    affiliate: affiliateLib.view(affRec(req.user.id)),
    platforms: affiliateLib.platformList(),
    quality: Object.entries(affiliateLib.QUALITY).map(([id, q]) => ({ id, label: q.label, times: q.times, hint: q.hint })),
    bands: affiliateLib.BANDS.map(([max, credits]) => ({ upTo: Number.isFinite(max) ? max : null, credits })),
    limits: { ...affiliateLib.LIMITS },
    reviewer,
    ...(reviewer ? { waiting: affRecords().reduce((n, r) => n + r.videos.filter((v) => v.status === 'pending').length + (r.linkRequest && r.linkRequest.status === 'pending' ? 1 : 0), 0) } : {}),
  });
});
app.post('/api/affiliate/videos', auth, (req, res) => {
  if (req.user.bot) return res.status(403).json({ error: 'Bots cannot join the affiliate program' });
  if (!affiliateSends.allow(req.user.id)) return res.status(429).json({ error: 'You are sending too fast. Try again later.' });
  const r = affiliateLib.submit(affRec(req.user.id), req.user.id, req.body, affRecords(), now());
  if (!r.ok) return res.status(r.status).json({ error: r.error });
  db().affiliates[req.user.id] = r.rec;
  store.save();
  res.json({ affiliate: affiliateLib.view(r.rec) });
});
app.delete('/api/affiliate/videos/:id', auth, (req, res) => {
  const rec = affRec(req.user.id);
  const r = affiliateLib.withdraw(rec, req.params.id);
  if (!r.ok) return res.status(r.status).json({ error: r.error });
  if (!rec.videos.length && rec.status === 'pending') delete db().affiliates[req.user.id]; // nothing sent and not approved: the name is free again
  store.save();
  res.json({ affiliate: affiliateLib.view(affRec(req.user.id)) });
});
app.get('/api/affiliate/review', auth, reviewerOnly, (req, res) => {
  const videos = [];
  for (const rec of affRecords()) {
    for (const v of rec.videos) {
      if (v.status !== 'pending') continue;
      videos.push({ ...personOf(rec.userId), slug: rec.slug, tier: affiliateLib.tierOf(rec), approvedVideos: rec.videos.filter((x) => x.status === 'approved').length,
        id: v.id, platform: v.platform, url: v.url, seconds: v.seconds, note: v.note || '', at: v.at, own: rec.userId === req.user.id && !isCreator(req.user) });
    }
  }
  videos.sort((a, b) => a.at - b.at);
  const links = affRecords().filter((r) => r.linkRequest && r.linkRequest.status === 'pending' && affiliateLib.isApproved(r))
    .map((r) => ({ ...personOf(r.userId), slug: r.slug, wants: r.linkRequest.slug, at: r.linkRequest.at, own: r.userId === req.user.id && !isCreator(req.user) }))
    .sort((a, b) => a.at - b.at);
  res.json({ videos, links });
});
app.post('/api/affiliate/review/:uid/:vid', auth, reviewerOnly, (req, res) => {
  const own = req.params.uid === req.user.id;
  if (own && !isCreator(req.user)) return res.status(403).json({ error: 'Someone else has to review your own video' });
  const rec = affRec(req.params.uid);
  const r = affiliateLib.review(rec, req.params.vid, req.user.id, req.body, now(), { allowOwn: own });
  if (!r.ok) return res.status(r.status).json({ error: r.error });
  const au = db().users[req.params.uid];
  if (r.credits > 0 && au) credits.grant(au, r.credits, 'affiliate', { note: `Video review: ${affiliateLib.platformById(r.video.platform).name}`, now: now() });
  store.save();
  if (au && r.credits > 0) emitUserUpdate(au); // their balance changes as soon as it is approved
  res.json({ ok: true, status: r.video.status, credits: r.credits, affiliate: rec.status });
});
app.post('/api/affiliate/link-request', auth, (req, res) => {
  if (req.user.bot) return res.status(403).json({ error: 'Bots cannot join the affiliate program' });
  if (!affiliateSends.allow(req.user.id)) return res.status(429).json({ error: 'You are sending too fast. Try again later.' });
  const rec = affRec(req.user.id);
  const r = affiliateLib.requestLinkChange(rec, req.body, affRecords(), now());
  if (!r.ok) return res.status(r.status).json({ error: r.error });
  store.save();
  res.json({ affiliate: affiliateLib.view(rec) });
});
app.delete('/api/affiliate/link-request', auth, (req, res) => {
  const rec = affRec(req.user.id);
  const r = affiliateLib.withdrawLinkChange(rec);
  if (!r.ok) return res.status(r.status).json({ error: r.error });
  store.save();
  res.json({ affiliate: affiliateLib.view(rec) });
});
app.post('/api/affiliate/link-review/:uid', auth, reviewerOnly, (req, res) => {
  const own = req.params.uid === req.user.id;
  if (own && !isCreator(req.user)) return res.status(403).json({ error: 'Someone else has to answer your own request' });
  const rec = affRec(req.params.uid);
  const r = affiliateLib.reviewLinkChange(rec, req.user.id, req.body, affRecords(), now(), { allowOwn: own });
  if (!r.ok) return res.status(r.status).json({ error: r.error });
  store.save();
  res.json({ ok: true, status: r.status, slug: rec.slug });
});

// Test run: the developer's own code (a saved bot's, or a draft sent as `code`) against a made-up event, so they can see what it would
// do. Nothing is sent anywhere: the actions come back as a list. Same sandbox and limits as the real thing.
// Event shape (part 3 will send the same): message = { id, channelId, serverId, text, mentions: [userId], author: { id, username, displayName, bot }, createdAt }
const botTests = new security.RateWindow(30, 60_000);
app.post('/api/developer/test', auth, developerOnly, ah(async (req, res) => {
  if (!sandbox.available()) return res.status(503).json({ error: 'The bot sandbox is not installed on this server', code: 'sandbox_missing' });
  const b = req.body || {};
  let code = typeof b.code === 'string' ? b.code : null;
  if (code === null && typeof b.botId === 'string') {
    const bot = db().bots[b.botId];
    if (!bot || bot.ownerId !== req.user.id) return res.status(404).json({ error: 'Bot not found' });
    code = bot.code;
  }
  if (code === null) return res.status(400).json({ error: 'Send the bot code or a botId' });
  const bad = botsLib.checkBot({ name: 'test', code }, {});
  if (bad.error) return res.status(400).json({ error: bad.error });
  if (!botTests.allow(req.user.id)) return res.status(429).json({ error: 'Too many test runs. Wait a moment.' });
  const text = clip(b.text, 2000);
  const u = req.user;
  const TEST_EVENTS = ['message', 'messageEdit', 'memberJoin', 'memberLeave', 'install', 'timer', 'fetch', 'reactionAdd', 'webhook'];
  const event = TEST_EVENTS.includes(b.event) ? b.event : 'message';
  // The chat simulator (client/src/BotSim.jsx) acts as one of two made-up people or as the developer, and hands the saved data and timers of
  // the run before back in `state`, so a conversation builds up like it would in a real server. Without those it is a single fresh run.
  const SIM_BOT = 'b07000000000b001';
  const SIM_PEOPLE = { alex: { id: 'a1e0000000000001', username: 'alex', displayName: 'Alex' }, sam: { id: 'a5a0000000000002', username: 'sam', displayName: 'Sam' } };
  const who = Object.prototype.hasOwnProperty.call(SIM_PEOPLE, b.as) ? SIM_PEOPLE[b.as] : u;
  const msgId = typeof b.messageId === 'string' && /^[A-Za-z0-9_-]{1,24}$/.test(b.messageId) ? b.messageId : 'test-message';
  // the same shapes the real events have, against a made-up server with one text channel
  const fake = { id: 'test-server', name: 'Test server', members: [u.id, ...Object.values(SIM_PEOPLE).map((p) => p.id)], channels: [{ id: 'test-channel', name: 'general' }] };
  const fakeMsg = { id: msgId, channelId: 'test-channel', serverId: 'test-server', content: text, mentions: b.mentionBot === true ? [SIM_BOT] : [], createdAt: now(), editedAt: event === 'messageEdit' ? now() : null };
  const timerKind = ['after', 'every', 'daily'].includes(b.kind) ? b.kind : 'after';
  const timerData = typeof b.data === 'string' && b.data.length <= botstate.LIMITS.timerDataBytes ? b.data : null;
  // webhook test: what a GitHub push or a generic JSON webhook would hand over (made up; nothing is received from anywhere)
  const hookData = () => {
    if (b.source === 'github') {
      const g = webhooksLib.githubEvent('push', { ref: 'refs/heads/main', compare: 'https://github.com/acme/web/compare/a1b2c3d...e4f5a6b', repository: { full_name: 'acme/web' }, sender: { login: 'octocat' }, commits: [{ id: 'e4f5a6b7c8d9e0f1a2b3c4d5e6f7a8b9c0d1e2f3', message: text || 'Fix the login button', author: { username: 'octocat' } }] });
      return { source: 'github', ...g.summary };
    }
    let j = null;
    try { j = JSON.parse(text); } catch { /* plain text */ }
    return webhooksLib.genericData(j && typeof j === 'object' && !Array.isArray(j) ? j : { content: text });
  };
  const payload = event === 'memberJoin' ? botrun.joinPayload({ server: fake, user: who, install: {} })
    : event === 'reactionAdd' ? botrun.reactionPayload({ msg: { ...fakeMsg, authorId: b.mine === true ? SIM_BOT : SIM_PEOPLE.sam.id }, user: who, emoji: clip(b.emoji, 8) || '\u{1F44D}', install: { userId: SIM_BOT } })
    : event === 'webhook' ? botrun.webhookPayload({ server: fake, install: {}, hook: { id: '0'.repeat(16), name: clip(b.name, 32) || (b.source === 'github' ? 'GitHub' : 'Test webhook'), kind: b.source === 'github' ? 'github' : 'generic' }, data: hookData() })
    : event === 'memberLeave' ? botrun.leavePayload({ server: fake, user: who, install: {}, reason: 'left' })
    : event === 'install' ? botrun.installPayload({ server: fake, install: {}, by: who })
    : event === 'timer' ? botrun.timerPayload({ server: fake, install: {}, timer: { name: clip(b.name, 32) || 'test', kind: timerKind, data: timerData }, firedAt: now() })
    : event === 'fetch' ? botrun.fetchPayload({ server: fake, install: {}, request: { name: clip(b.name, 32) || 'fetch', url: clip(b.url, 400) || 'https://api.github.com/' }, result: { ok: true, status: 200, text: text || '{}', json: (() => { try { return JSON.parse(text); } catch { return null; } })() } }) // made up: a test never goes out to the network
    : event === 'messageEdit' ? botrun.editPayload({ msg: fakeMsg, author: who, botUserId: SIM_BOT })
    : botrun.messagePayload({ msg: fakeMsg, author: who, botUserId: SIM_BOT });
  // storage, timers, reactions and fetches go through the same checks as real ones, on throw-away copies
  const scratch = botstate.cleanSimState(b.state, now());
  const r = await sandbox.run({ code, event, payload, state: botstate.snapshotFor(scratch) });
  const plan = botrun.planActions({ actions: r.actions, server: fake, install: {}, mentionUserId: who.id, maxText: MAX_MSG, replyOk: (cid, mid) => (mid === msgId ? mid : null) });
  r.dropped = plan.dropped; // what a real server would refuse, e.g. a wrong channel id
  r.dropped.push(...botstate.applyStoreOps(scratch.kv, r.store).dropped, ...botstate.applyTimers(scratch, r.timers, now()).dropped);
  r.dropped.push(...botrun.planReactions({ actions: r.reactions, server: fake, install: {}, messageOf: (id) => (id === msgId ? fakeMsg : null), emojiOk }).dropped);
  r.dropped.push(...botrun.planFetches({ actions: r.fetches, check: fetcher.check }).dropped);
  r.stored = Object.entries(scratch.kv).map(([key, value]) => ({ key, value })); // what the storage would hold afterwards
  r.timersSet = scratch.timers.map((t) => ({ name: t.name, kind: t.kind, everySec: t.everySec, time: t.time, tz: t.tz, at: t.at }));
  r.state = { kv: scratch.kv, timers: scratch.timers }; // for the next run of the simulator (timers keep their data here)
  res.json({ result: r });
}));

app.get('/api/explore/bots', auth, (req, res) => {
  const r = botsLib.exploreBots(Object.values(db().bots), {
    q: clip(req.query.q, 60), sort: ['popular', 'az', 'za', 'new'].includes(req.query.sort) ? req.query.sort : 'popular',
    offset: Math.max(0, parseInt(req.query.offset, 10) || 0), words: BLOCKED_WORDS,
  });
  res.json({ bots: r.page.map((b) => viewBot(b, req.user.id)), total: r.total, next: r.next });
});

// Reports work like server reports: one per person, only public bots, not your own; enough reports from established accounts hide it.
app.post('/api/bots/:id/report', auth, (req, res) => {
  const b = db().bots[req.params.id];
  if (!b || b.visibility !== 'public') return res.status(404).json({ error: 'That bot is not listed publicly' });
  if (b.ownerId === req.user.id) return res.status(400).json({ error: 'You cannot report your own bot' });
  const reason = str(req.body?.reason);
  if (!listing.REASONS.includes(reason)) return res.status(400).json({ error: 'Pick a reason' });
  const details = clip(req.body?.details, listing.LISTING.maxDetails).trim();
  if (reason === 'other' && !details) return res.status(400).json({ error: 'Tell us what is wrong' });
  if (!reportHits.allow(req.user.id)) return res.status(429).json({ error: 'You have sent a lot of reports. Try again later.' });
  b.reports = (b.reports || []).filter((r) => r.by !== req.user.id);
  b.reports.push({ by: req.user.id, reason, details, at: now(), name: b.name, description: b.description || '', tags: b.tags || [] });
  if (b.reports.length > 200) b.reports = b.reports.slice(-200);
  if (!b.listingHold && listing.countedReports(b.reports, db().users, now()) >= REPORTS_TO_HIDE) { b.listingHold = { state: 'hidden', at: now() }; tellDeveloper(b); }
  store.save();
  res.json({ ok: true });
});
app.get('/api/admin/bot-reports', auth, reviewOnly, (_req, res) => {
  const rows = Object.values(db().bots).filter((b) => (b.reports || []).length || b.listingHold).map((b) => ({
    botId: b.id, name: b.name, description: b.description || '', tags: b.tags || [], visibility: b.visibility, installs: (b.installs || []).length,
    developer: db().users[b.ownerId]?.username || null, hold: b.listingHold || null, counted: listing.countedReports(b.reports, db().users, now()),
    reports: (b.reports || []).map((r) => ({ by: db().users[r.by]?.username || null, reason: r.reason, details: r.details, at: r.at, about: r.about || 'listing', message: r.message || null })),
  })).sort((a, b) => b.reports.length - a.reports.length);
  res.json({ bots: rows, toHide: REPORTS_TO_HIDE });
});
app.post('/api/admin/bots/:id/listing', auth, reviewOnly, (req, res) => {
  const b = db().bots[req.params.id];
  if (!b) return res.status(404).json({ error: 'Not found' });
  const action = req.body?.action;
  if (onlyAdminRemoves(req, res, action)) return;
  if (action === 'restore' || action === 'dismiss') { delete b.listingHold; b.reports = []; }
  else if (action === 'remove') { b.listingHold = { state: 'removed', at: now() }; b.visibility = 'private'; removeEverywhere(b); } // removed for good: it stops running and leaves every server
  else return res.status(400).json({ error: 'action must be restore, dismiss or remove' });
  store.save();
  adminLogAdd(req.user, action + ' bot reports', b.name, '');
  tellDeveloper(b);
  res.json({ ok: true, hold: b.listingHold || null });
});

// Verified bots (admins only). Public bots are listed whether or not they are verified; the explorer warns about the ones that are not. An admin reads the
// code, then verifies it. Verification is tied to the name and code that were read (botsLib.isVerified), so it lapses by itself when either changes.
app.get('/api/admin/bots', auth, adminOnly, (req, res) => {
  const filter = ['unverified', 'verified', 'all'].includes(req.query.filter) ? req.query.filter : 'unverified';
  const q = clip(req.query.q, 60).toLowerCase();
  const users = db().users;
  const list = Object.values(db().bots).filter((b) => b.visibility === 'public')
    .filter((b) => filter === 'all' || (filter === 'verified') === botsLib.isVerified(b))
    .filter((b) => !q || `${b.name} ${users[b.ownerId]?.username || ''}`.toLowerCase().includes(q))
    .sort((a, b) => (b.installs || []).length - (a.installs || []).length || a.name.localeCompare(b.name));
  res.json({
    total: list.length,
    bots: list.slice(0, 50).map((b) => ({
      id: b.id, name: b.name, description: b.description || '', tags: b.tags || [], developer: users[b.ownerId]?.username || null, installs: (b.installs || []).length,
      updatedAt: b.updatedAt || b.createdAt || null, hold: b.listingHold ? b.listingHold.state : null, verified: botsLib.isVerified(b),
      lapsed: !!b.verified && !botsLib.isVerified(b), verifiedAt: b.verified ? b.verified.at : null, verifiedBy: b.verified ? users[b.verified.by]?.username || null : null,
    })),
  });
});
app.get('/api/admin/bots/:id/code', auth, adminOnly, (req, res) => {
  const b = db().bots[req.params.id];
  if (!b) return res.status(404).json({ error: 'Not found' });
  res.json({ code: b.code || '', about: b.about || '', prefix: b.prefix || botsLib.DEFAULT_PREFIX, commands: b.commands || [], hash: botsLib.verifyHash(b) });
});
// verify needs the hash from the code endpoint: it is refused if the developer changed the bot after the admin opened it
app.post('/api/admin/bots/:id/verify', auth, adminOnly, (req, res) => {
  const b = db().bots[req.params.id];
  if (!b) return res.status(404).json({ error: 'Not found' });
  if (req.body?.verified === false) {
    delete b.verified;
  } else {
    if (b.visibility !== 'public') return res.status(400).json({ error: 'Only public bots can be verified' });
    if (b.listingHold) return res.status(400).json({ error: 'This bot\'s listing is under review or was removed. Settle the reports first.' });
    if (req.body?.hash !== botsLib.verifyHash(b)) return res.status(409).json({ error: 'The developer changed this bot after you opened it. Look at the code again.' });
    b.verified = { at: now(), by: req.user.id, hash: botsLib.verifyHash(b) };
  }
  store.save();
  adminLogAdd(req.user, b.verified ? 'verify bot' : 'unverify bot', b.name, '');
  tellDeveloper(b);
  res.json({ ok: true, verified: botsLib.isVerified(b) });
});

// ----- developer themes: a theme written as CSS with its own pictures (rules, limits and the CSS scanner are in devthemes.js) -----
// A developer writes and previews a theme in Settings > Developer. Nobody else can use it until an admin has read the CSS, looked at the pictures
// and verified it (admin page > Themes). The verification is tied to a hash of the whole theme, so it lapses when anything in it changes.
// The app loads a theme as a stylesheet from its own address (GET /api/devthemes/:id/css): the page policy only allows styles from this site.
// A verified theme's stylesheet is public; a draft is only served with the author's private preview key (?k=), which changes with every edit.
const themeSaves = new security.RateWindow(120, 3600_000);
const rawThemeImage = express.raw({ type: ['image/png', 'image/jpeg', 'image/webp'], limit: devthemes.LIMITS.imageBytes });
const devThemes = () => (db().devthemes || (db().devthemes = {}));
const newPreviewKey = () => crypto.randomBytes(16).toString('hex');
const ownDevTheme = (req, res) => {
  const t = devThemes()[req.params.id];
  if (!t || t.ownerId !== req.user.id) { res.status(404).json({ error: 'Theme not found' }); return null; }
  return t;
};
const touchDevTheme = (t) => { t.updatedAt = now(); t.previewKey = newPreviewKey(); };
const sameKey = (a, b) => { const x = Buffer.from(String(a || '')), y = Buffer.from(String(b || '')); return x.length > 0 && x.length === y.length && crypto.timingSafeEqual(x, y); };
const ownThemeView = (t) => devthemes.ownView(t);

app.get('/api/devthemes/mine', auth, developerOnly, (req, res) => {
  const mine = Object.values(devThemes()).filter((t) => t.ownerId === req.user.id).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  res.json({ themes: mine.map(ownThemeView), limits: devthemes.LIMITS });
});
app.post('/api/devthemes', auth, developerOnly, (req, res) => {
  if (Object.values(devThemes()).filter((t) => t.ownerId === req.user.id).length >= devthemes.LIMITS.perDeveloper) return res.status(400).json({ error: `You can have up to ${devthemes.LIMITS.perDeveloper} themes` });
  if (!themeSaves.allow(req.user.id)) return res.status(429).json({ error: 'You are saving themes too fast. Try again later.' });
  const r = devthemes.checkTheme(req.body, { words: BLOCKED_WORDS });
  if (r.error) return res.status(400).json({ error: r.error });
  const t = { id: store.id(), ownerId: req.user.id, images: [], uses: 0, reports: [], hidden: false, createdAt: now(), updatedAt: now(), previewKey: newPreviewKey(), ...r.value };
  devThemes()[t.id] = t;
  store.save();
  res.json({ theme: ownThemeView(t) });
});
app.patch('/api/devthemes/:id', auth, developerOnly, (req, res) => {
  const t = ownDevTheme(req, res); if (!t) return;
  if (!themeSaves.allow(req.user.id)) return res.status(429).json({ error: 'You are saving themes too fast. Try again later.' });
  const r = devthemes.checkTheme(req.body, { current: t, words: BLOCKED_WORDS });
  if (r.error) return res.status(400).json({ error: r.error });
  Object.assign(t, r.value); // a changed theme is a draft again: its hash no longer matches what was sent or verified
  touchDevTheme(t);
  store.save();
  res.json({ theme: ownThemeView(t) });
});
app.delete('/api/devthemes/:id', auth, ah(async (req, res) => {
  const t = devThemes()[req.params.id];
  if (!t) return res.json({ ok: true });
  if (t.ownerId !== req.user.id) return res.status(404).json({ error: 'Theme not found' });
  delete devThemes()[t.id];
  await store.flush();
  for (const p of t.images || []) await store.deleteImage(p.imageId);
  res.json({ ok: true });
}));

// pictures: PNG, JPEG or WebP, named like the CSS says (url("bg.png")), checked like every other public picture
app.put('/api/devthemes/:id/images/:name', auth, developerOnly, uploadLimiter, rawThemeImage, ah(async (req, res) => {
  const t = ownDevTheme(req, res); if (!t) return;
  const name = devthemes.imageName(req.params.name);
  if (!name || name !== req.params.name) return res.status(400).json({ error: 'Picture names are lower case letters, numbers, - and _, ending in .png, .jpg or .webp' });
  const buf = req.body;
  if (!Buffer.isBuffer(buf) || !buf.length) return res.status(400).json({ error: 'Choose a PNG, JPEG or WebP image' });
  const info = sniffImage(buf);
  if (!info) return res.status(400).json({ error: 'That file is not a valid PNG, JPEG or WebP image' });
  if (info.width > devthemes.LIMITS.imageSide || info.height > devthemes.LIMITS.imageSide) return res.status(400).json({ error: `Pictures can be at most ${devthemes.LIMITS.imageSide} px on a side` });
  const images = t.images || (t.images = []);
  const at = images.findIndex((p) => p.name === name);
  if (at < 0 && images.length >= devthemes.LIMITS.images) return res.status(400).json({ error: `A theme can have up to ${devthemes.LIMITS.images} pictures` });
  const imageId = await store.putImage(buf);
  const old = at >= 0 ? images[at].imageId : null;
  const entry = { name, imageId, width: info.width, height: info.height, bytes: buf.length };
  if (at >= 0) images[at] = entry; else images.push(entry);
  touchDevTheme(t);
  await store.flush(); // everything points at the new picture before the old one is deleted
  if (old && old !== imageId) await store.deleteImage(old);
  res.json({ theme: ownThemeView(t) });
}));
app.delete('/api/devthemes/:id/images/:name', auth, developerOnly, ah(async (req, res) => {
  const t = ownDevTheme(req, res); if (!t) return;
  const p = (t.images || []).find((x) => x.name === req.params.name);
  if (!p) return res.status(404).json({ error: 'Picture not found' });
  t.images = t.images.filter((x) => x !== p);
  touchDevTheme(t);
  await store.flush();
  await store.deleteImage(p.imageId);
  res.json({ theme: ownThemeView(t) });
}));

// sending for review: only exactly what is there now (the hash), and only when the CSS passes the checks with the uploaded pictures
app.post('/api/devthemes/:id/submit', auth, developerOnly, (req, res) => {
  const t = ownDevTheme(req, res); if (!t) return;
  const problem = devthemes.submitProblem(t);
  if (problem) return res.status(400).json({ error: problem });
  delete t.review;
  t.submitted = { at: now(), hash: devthemes.verifyHash(t) };
  store.save();
  res.json({ theme: ownThemeView(t) });
});
app.post('/api/devthemes/:id/withdraw', auth, developerOnly, (req, res) => {
  const t = ownDevTheme(req, res); if (!t) return;
  if (devthemes.statusOf(t) === 'pending') { delete t.submitted; store.save(); }
  res.json({ theme: ownThemeView(t) });
});

// the stylesheet. No sign-in: it is loaded by a <link> tag. Verified themes are public (the version in ?v= makes the copy cacheable for good);
// anything else needs the author's preview key.
app.get('/api/devthemes/:id/css', (req, res) => {
  const t = devThemes()[req.params.id];
  const preview = !!t && sameKey(req.query.k, t.previewKey);
  const hide = () => res.status(404).type('text/plain').send('Not found');
  if (!t || !(devthemes.isApproved(t) || preview)) return hide();
  const byName = new Map((t.images || []).map((p) => [p.name, p.imageId]));
  const css = devthemes.render(t.css, (n) => (byName.has(n) ? '/api/images/' + byName.get(n) : ''));
  if (css === null) return hide();
  const fixed = !preview && req.query.v === devthemes.version(t);
  res.set({ 'Content-Type': 'text/css; charset=utf-8', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': fixed ? 'public, max-age=31536000, immutable' : 'no-cache' });
  res.send(css);
});

// verified themes for everyone
app.get('/api/devthemes', auth, (req, res) => {
  const q = req.query || {};
  res.json(devthemes.list(Object.values(devThemes()), db().users, { sort: ['new', 'az', 'za'].includes(q.sort) ? q.sort : 'popular', mode: q.mode, q: String(q.q || ''), offset: q.offset, uid: req.user.id }));
});
app.get('/api/devthemes/:id', auth, (req, res) => {
  const t = devThemes()[req.params.id];
  if (!t || !devthemes.isApproved(t)) return res.status(404).json({ error: 'That theme is not available' });
  res.json({ theme: devthemes.publicView(t, req.user.id, db().users) });
});
app.post('/api/devthemes/:id/use', auth, (req, res) => {
  const t = devThemes()[req.params.id];
  if (!t || !devthemes.isApproved(t)) return res.status(404).json({ error: 'That theme is not available' });
  const used = req.user.themeUses || (req.user.themeUses = []);
  if (!used.includes(t.id) && t.ownerId !== req.user.id) {
    used.push(t.id);
    if (used.length > 300) used.splice(0, used.length - 300);
    t.uses = (t.uses || 0) + 1;
    store.save();
  }
  res.json({ theme: devthemes.publicView(t, req.user.id, db().users) });
});
app.post('/api/devthemes/:id/report', auth, (req, res) => {
  const t = devThemes()[req.params.id];
  if (!t || !devthemes.isApproved(t)) return res.status(404).json({ error: 'Not found' });
  if (t.ownerId === req.user.id) return res.status(400).json({ error: 'You cannot report your own theme' });
  gallery.addReport(t, req.user.id, now());
  if (gallery.shouldHide(t, db().users, now())) t.hidden = true; // hidden themes stop being served until an admin looks at them
  store.save();
  res.json({ ok: true });
});

// admin: the review queue. An admin opens a theme (CSS, pictures, a private preview link, the hash), then approves or rejects exactly that.
app.get('/api/admin/devthemes', auth, adminOnly, (req, res) => {
  const filter = ['pending', 'approved', 'rejected', 'all'].includes(req.query.filter) ? req.query.filter : 'pending';
  const rows = devthemes.adminList(Object.values(devThemes()), db().users, filter, req.query.q);
  res.json({ total: rows.length, themes: rows.slice(0, 50) });
});
app.get('/api/admin/devthemes/:id', auth, adminOnly, (req, res) => {
  const t = devThemes()[req.params.id];
  if (!t) return res.status(404).json({ error: 'Not found' });
  if (!t.previewKey) { t.previewKey = newPreviewKey(); store.save(); }
  res.json({ id: t.id, name: t.name, description: t.description, seed: t.seed, css: t.css || '', status: devthemes.statusOf(t), hash: devthemes.verifyHash(t), key: t.previewKey,
    developer: db().users[t.ownerId]?.username || null, hidden: !!t.hidden, note: t.review?.note || '',
    images: (t.images || []).map((p) => ({ name: p.name, width: p.width, height: p.height, bytes: p.bytes, url: '/api/images/' + p.imageId })) });
});
app.post('/api/admin/devthemes/:id/review', auth, adminOnly, (req, res) => {
  const t = devThemes()[req.params.id];
  if (!t) return res.status(404).json({ error: 'Not found' });
  const action = req.body?.action;
  const r = devthemes.review(t, { action, hash: req.body?.hash, note: req.body?.note, by: req.user.id, at: now() });
  if (r.error) return res.status(r.status || 400).json({ error: r.error });
  if (action === 'revoke') t.hidden = false;
  store.save();
  adminLogAdd(req.user, action + ' theme', t.name, '');
  res.json({ ok: true, state: devthemes.statusOf(t) });
});

// ----- reports from inside the app: a person, a bot account, a message -----
// (A server is reported with POST /api/servers/:id/report above; it now also accepts members of a private server.)
// Same rules as the listing reports: one per person per thing, never your own, a reason (and details for "other"), a rate limit, and the
// reported person is never told who reported. These do not hide or remove anything by themselves: moderators read them
// (GET /api/admin/user-reports, plus the bot and server lists above) and decide. A report keeps a copy of what was reported,
// in case it is edited or deleted afterwards.
function readReport(req, res) {
  const reason = str(req.body?.reason);
  if (!listing.REASONS.includes(reason)) { res.status(400).json({ error: 'Pick a reason' }); return null; }
  const details = clip(req.body?.details, listing.LISTING.maxDetails).trim();
  if (reason === 'other' && !details) { res.status(400).json({ error: 'Tell us what is wrong' }); return null; }
  if (!reportHits.allow(req.user.id)) { res.status(429).json({ error: 'You have sent a lot of reports. Try again later.' }); return null; }
  return { reason, details };
}
// a report about a bot account is kept on the bot's own record (the developer's), about anyone else on that person's record
const reportHolder = (u) => (u.bot && u.botId && db().bots[u.botId] ? db().bots[u.botId] : u);
function addAccountReport(holder, entry) {
  const key = entry.message ? entry.message.id : '';
  holder.reports = (holder.reports || []).filter((r) => !(r.by === entry.by && (r.message ? r.message.id : '') === key));
  holder.reports.push(entry);
  if (holder.reports.length > 200) holder.reports = holder.reports.slice(-200);
}
app.post('/api/users/:id/report', auth, (req, res) => {
  const u = db().users[req.params.id];
  if (!u) return res.status(404).json({ error: 'Not found' });
  if (u.id === req.user.id) return res.status(400).json({ error: 'You cannot report yourself' });
  const holder = reportHolder(u);
  if (holder.ownerId === req.user.id) return res.status(400).json({ error: 'You cannot report your own bot' });
  const r = readReport(req, res);
  if (!r) return;
  addAccountReport(holder, { by: req.user.id, reason: r.reason, details: r.details, at: now(), about: 'account', name: u.displayName || u.username });
  store.save();
  res.json({ ok: true });
});
app.post('/api/messages/:id/report', auth, (req, res) => {
  const m = db().messages[req.params.id];
  const f = m && m.channelId ? channelFor(m.channelId, req.user.id) : null;
  if (!f) return res.status(404).json({ error: 'Not found' }); // only a message you can see
  if (m.authorId === req.user.id) return res.status(400).json({ error: 'You cannot report your own message' });
  const author = db().users[m.authorId];
  if (!author) return res.status(404).json({ error: 'Not found' });
  const holder = reportHolder(author);
  if (holder.ownerId === req.user.id) return res.status(400).json({ error: 'You cannot report your own bot' });
  const r = readReport(req, res);
  if (!r) return;
  addAccountReport(holder, {
    by: req.user.id, reason: r.reason, details: r.details, at: now(), about: 'message', name: author.displayName || author.username,
    message: { id: m.id, channelId: f.channel.id, channel: f.channel.name, server: f.server.name, serverId: f.server.id, sentAt: m.createdAt, content: clip(m.content, 500), attachments: (m.attachments || []).length },
  });
  store.save();
  res.json({ ok: true });
});
app.get('/api/admin/user-reports', auth, reviewOnly, (_req, res) => {
  const rows = Object.values(db().users).filter((u) => (u.reports || []).length).map((u) => ({
    userId: u.id, username: u.username, displayName: u.displayName, createdAt: u.createdAt,
    reports: u.reports.map((r) => ({ by: db().users[r.by]?.username || null, reason: r.reason, details: r.details, at: r.at, about: r.about || 'account', message: r.message || null })),
  })).sort((a, b) => b.reports.length - a.reports.length);
  res.json({ users: rows });
});
app.post('/api/admin/users/:id/reports', auth, reviewOnly, (req, res) => {
  const u = db().users[req.params.id];
  if (!u) return res.status(404).json({ error: 'Not found' });
  if (req.body?.action !== 'dismiss') return res.status(400).json({ error: 'action must be dismiss' });
  u.reports = [];
  store.save();
  adminLogAdd(req.user, 'dismiss reports', u.username, '');
  res.json({ ok: true });
});

// ----- the admin page (/admin): admins, people, reports, moderation -----
// Who can open it: creator accounts, the usernames in ADMIN_USERNAMES, and accounts a creator made admin on the page itself (u.admin = { at, by }).
// Only a creator adds or removes admins. Admins read every report and act on it, suspend or delete accounts, and delete servers or messages, but
// cannot act on a creator or on another admin. Everything they do is written to a short log (meta "adminlog", the newest 300 entries).
// Anyone who is not an admin gets a plain 404 from every route here, so the routes cannot be used to find out who is.
// Moderators (isModerator, above) get in to read reports and dismiss or restore them, to look people up, and to warn or mute (not suspend, delete or remove).
const adminRole = (u) => (isCreator(u) ? 'creator' : isEnvAdmin(u) ? 'config' : u.admin ? 'admin' : null);
const needCreator = (req, res, next) => (isCreator(req.user) ? next() : res.status(403).json({ error: 'Only a creator account can do that' }));
let adminLogChain = Promise.resolve();
function adminLogAdd(by, action, target, note) {
  const entry = { at: now(), by: by.username, action, target: String(target || '').slice(0, 80), note: String(note || '').slice(0, 300) };
  adminLogChain = adminLogChain.then(async () => { // one at a time, so two actions never overwrite each other's entry
    const raw = await store.getMeta('adminlog');
    const list = raw ? JSON.parse(raw) : [];
    list.push(entry);
    await store.setMeta('adminlog', JSON.stringify(list.slice(-300)));
  }).catch((e) => console.error('Could not write the admin log:', e.message));
  return adminLogChain;
}
// The email address is private even from admins, so it is never part of these.
const adminUserRow = (u) => ({
  id: u.id, username: u.username, displayName: u.displayName || u.username, createdAt: u.createdAt || null, role: adminRole(u), moderator: !!u.moderator, artist: artistsLib.isArtist(artistRec(u.id)),
  suspended: u.suspended ? { at: u.suspended.at, reason: u.suspended.reason || '', until: u.suspended.until || null } : null, deleted: !!u.deleted,
  muted: moderation.muted(u, now()), warnings: moderation.activeWarnings(u, now()).length,
  reports: (u.reports || []).length, avatarImage: u.avatarImage || null, avatarColor: u.avatarColor || '#8c6b4f', avatarEmoji: u.avatarEmoji || '',
});
const adminReportRows = (list) => (list || []).map((r) => ({ by: db().users[r.by]?.username || null, reason: r.reason, details: r.details, at: r.at, about: r.about || 'account', message: r.message || null }));
// the person an action is about; sends the refusal itself. Not yourself, never a creator, and only a creator may act on an admin.
function modTarget(req, res) {
  const u = db().users[req.params.id];
  if (!u || u.bot || u.deleted) { res.status(404).json({ error: 'Not found' }); return null; }
  if (u.id === req.user.id) { res.status(400).json({ error: 'You cannot do that to your own account' }); return null; }
  if (isCreator(u)) { res.status(403).json({ error: 'Creator accounts cannot be moderated here' }); return null; }
  if (adminRole(u) && !isCreator(req.user)) { res.status(403).json({ error: 'Only a creator can do that to an admin' }); return null; }
  if (u.moderator && !isAdmin(req.user)) { res.status(403).json({ error: 'Only an admin can do that to a moderator' }); return null; }
  return u;
}
// Whether `actor` may warn or mute `u` (same rules as modTarget, without sending a refusal): not yourself, never a creator, admins only by a creator, moderators only by an admin.
const canActOn = (actor, u) => !!u && !u.bot && !u.deleted && u.id !== actor.id && !isCreator(u) && (!adminRole(u) || isCreator(actor)) && (!u.moderator || isAdmin(actor));

app.get('/api/admin/me', auth, reviewOnly, (req, res) => res.json({ username: req.user.username, role: adminRole(req.user) || 'moderator', canManageAdmins: isCreator(req.user), canManageFeatures: isCreator(req.user) }));

app.get('/api/admin/summary', auth, reviewOnly, (req, res) => {
  const people = Object.values(db().users).filter((u) => !u.bot);
  const reports = {
    users: people.filter((u) => (u.reports || []).length).length,
    servers: Object.values(db().servers).filter((s) => (s.reports || []).length || s.listingHold).length,
    bots: Object.values(db().bots).filter((b) => (b.reports || []).length || b.listingHold).length,
  };
  if (!isAdmin(req.user)) return res.json({ reports }); // a moderator sees the reports and nothing about accounts or applications
  res.json({ users: people.filter((u) => !u.deleted).length, suspended: people.filter((u) => u.suspended).length, reports });
});

// ----- admin stats: the same numbers over a window you pick (day, month, year, all time) -----
// day = the last 24 hours in hourly steps, month = the last 30 days in daily steps, year = the last 12 calendar months, all = every month since the first record
// (the chart keeps the latest 60 months; the totals always cover everything). Admins only: moderators never see numbers about accounts.
const STAT_RANGES = ['day', 'month', 'year', 'all', 'custom'];
const STAT_STEP = { day: 'hour', month: 'day', year: 'month', all: 'month' };
// custom = a stretch of days the admin picks (from and to are YYYY-MM-DD in the admin's own time zone, tz is the browser's getTimezoneOffset()).
// One day is shown hour by hour, up to 62 days day by day, anything longer month by month.
function statCustomEdges(start, end) {
  const H = 3600_000, D = 24 * H;
  const monthStart = (ts) => { const x = new Date(ts); return Date.UTC(x.getUTCFullYear(), x.getUTCMonth(), 1); };
  const addMonths = (ts, n) => { const x = new Date(ts); return Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + n, 1); };
  const days = Math.max(1, Math.round((end - start) / D));
  if (days <= 1) return { step: 'hour', edges: Array.from({ length: 25 }, (_, i) => start + i * H) };
  if (days <= 62) return { step: 'day', edges: Array.from({ length: days + 1 }, (_, i) => start + i * D) };
  let first = monthStart(start);
  const last = addMonths(monthStart(end - 1), 1);
  first = Math.max(first, addMonths(last, -60));
  const edges = [];
  for (let m = first; m <= last; m = addMonths(m, 1)) edges.push(m);
  return { step: 'month', edges };
}
function statEdges(range, t, earliest) {
  const H = 3600_000, D = 24 * H;
  const monthStart = (ts) => { const x = new Date(ts); return Date.UTC(x.getUTCFullYear(), x.getUTCMonth(), 1); };
  const addMonths = (ts, n) => { const x = new Date(ts); return Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + n, 1); };
  if (range === 'day') { const first = Math.floor(t / H) * H - 23 * H; return Array.from({ length: 25 }, (_, i) => first + i * H); }
  if (range === 'month') { const first = Math.floor(t / D) * D - 29 * D; return Array.from({ length: 31 }, (_, i) => first + i * D); }
  const cur = monthStart(t);
  const first = range === 'year' ? addMonths(cur, -11) : Math.max(monthStart(Math.min(earliest, t)), addMonths(cur, -59));
  const out = [];
  for (let m = first; m <= addMonths(cur, 1); m = addMonths(m, 1)) out.push(m);
  return out; // the last edge is the end of the final bucket
}
app.get('/api/admin/stats', auth, adminOnly, (req, res) => {
  const range = STAT_RANGES.includes(req.query.range) ? req.query.range : 'month';
  const t = now();
  const d = db();
  const isBot = (id) => !!d.users[id]?.bot;
  const people = Object.values(d.users).filter((u) => !u.bot);
  const earliest = people.reduce((m, u) => (u.createdAt && u.createdAt < m ? u.createdAt : m), t);
  let edges, step = STAT_STEP[range], since, until = t, picked = null;
  if (range === 'custom') {
    const tz = Math.max(-840, Math.min(840, Math.trunc(Number(req.query.tz)) || 0));
    const dayStart = (s) => {
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ''));
      if (!m) return null;
      const ms = Date.UTC(+m[1], +m[2] - 1, +m[3]);
      const back = new Date(ms);
      if (back.getUTCFullYear() !== +m[1] || back.getUTCMonth() !== +m[2] - 1 || back.getUTCDate() !== +m[3]) return null; // 2026-02-31 and the like
      return ms + tz * 60_000;
    };
    let a = dayStart(req.query.from), b = dayStart(req.query.to || req.query.from);
    if (a === null || b === null) return res.status(400).json({ error: 'Pick a valid date.' });
    if (b < a) [a, b] = [b, a];
    const end = b + 24 * 3600_000;
    ({ step, edges } = statCustomEdges(a, end));
    since = a; until = end - 1;
    picked = { from: a, to: b };
  } else {
    edges = statEdges(range, t, earliest);
    since = range === 'all' ? 0 : edges[0];
  }
  const buckets = edges.length - 1;
  const slot = (ts) => { // which bucket a time falls in, or -1 for before the chart
    if (ts < edges[0] || ts >= edges[buckets]) return -1;
    let lo = 0, hi = buckets - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (edges[mid] <= ts) lo = mid; else hi = mid - 1; }
    return lo;
  };
  const tally = (list, tsOf, keep) => {
    const series = new Array(buckets).fill(0); let total = 0;
    for (const r of list) {
      const ts = tsOf(r);
      if (!Number.isFinite(ts) || ts < since || ts > until || (keep && !keep(r))) continue;
      total++;
      const i = slot(ts); if (i >= 0) series[i]++;
    }
    return { series, total };
  };
  const created = (r) => r.createdAt || 0;
  const signups = tally(people, created);
  const sv = tally(Object.values(d.messages || {}), created, (m) => !m.system && !isBot(m.authorId));
  const dm = tally(Object.values(d.dms || {}), created, (m) => !isBot(m.from));
  const gr = tally(Object.values(d.gmsgs || {}), created, (m) => !isBot(m.from));
  const posts = tally(Object.values(d.posts || {}), created);
  const servers = tally(Object.values(d.servers || {}), created);
  const sales = tally(Object.values(d.payments || {}), created, (p) => !p.reversed);
  const active = new Set();
  const activeBy = Array.from({ length: buckets }, () => new Set()); // people who sent something in each step of the chart
  for (const [list, who] of [[d.messages, (m) => m.authorId], [d.dms, (m) => m.from], [d.gmsgs, (m) => m.from]]) {
    for (const m of Object.values(list || {})) {
      if (m.system || !(m.createdAt >= since && m.createdAt <= until)) continue;
      const id = who(m); if (!id || isBot(id)) continue;
      active.add(id);
      const i = slot(m.createdAt); if (i >= 0) activeBy[i].add(id);
    }
  }
  const revenue = {}; // cents before tax, per currency (one number per currency: they are never added together)
  const revenueSeries = {}; // the same, per step of the chart
  for (const p of Object.values(d.payments || {})) {
    if (p.reversed || !(p.createdAt >= since && p.createdAt <= until)) continue;
    const cur = String(p.currency || 'usd').toLowerCase();
    const net = Math.max(0, (p.cents || 0) - (p.tax || 0));
    revenue[cur] = (revenue[cur] || 0) + net;
    const i = slot(p.createdAt);
    if (i >= 0) { if (!revenueSeries[cur]) revenueSeries[cur] = new Array(buckets).fill(0); revenueSeries[cur][i] += net; }
  }
  const sum = (...a) => a[0].map((_, i) => a.reduce((n, x) => n + x[i], 0));
  res.json({
    range, step, from: picked ? picked.from : since || (earliest < t ? earliest : null), to: picked ? picked.to : t, edges: edges.slice(0, -1),
    totals: {
      newPeople: signups.total, activePeople: active.size, messages: sv.total + dm.total + gr.total,
      serverMessages: sv.total, dmMessages: dm.total, groupMessages: gr.total,
      posts: posts.total, newServers: servers.total, sales: sales.total, revenue,
    },
    series: {
      newPeople: signups.series, activePeople: activeBy.map((s) => s.size), messages: sum(sv.series, dm.series, gr.series),
      serverMessages: sv.series, dmMessages: dm.series, groupMessages: gr.series,
      posts: posts.series, newServers: servers.series, sales: sales.series,
    },
    revenueSeries,
  });
});

// ----- applications to join (see "applying to join" near sign-up) -----
// Any admin or creator reviews them. Unlike everywhere else on this page the applicant's email IS shown here: it is part of what they applied
// with, and a reviewer needs it to judge the request. The password hash and encryption keys are never sent.
const applicationRow = (a) => ({ id: a.id, status: a.status, username: a.username, displayName: (a.design && a.design.displayName) || a.username, email: a.email, reason: a.reason, source: a.source || '', createdAt: a.createdAt, decidedAt: a.decidedAt || null, decidedBy: a.decidedBy || null, note: a.note || '' });
function pruneApplications() { // denials older than DENIED_KEEP_MS are forgotten, along with the keys and hash they still held
  for (const a of appList()) if (a.status === 'denied' && now() - (a.decidedAt || a.createdAt) > DENIED_KEEP_MS) delete db().applications[a.id];
}
app.get('/api/admin/applications', auth, adminOnly, (_req, res) => {
  pruneApplications();
  const all = appList();
  res.json({
    pending: all.filter((a) => a.status === 'pending').sort((a, b) => a.createdAt - b.createdAt).map(applicationRow), // oldest first: first come, first reviewed
    denied: all.filter((a) => a.status === 'denied').sort((a, b) => (b.decidedAt || 0) - (a.decidedAt || 0)).slice(0, 30).map(applicationRow),
    on: applicationsOn(),
  });
});
function appTarget(req, res) {
  const a = db().applications[req.params.id];
  if (!a || a.status !== 'pending') { res.status(404).json({ error: 'That application is not waiting for review (someone may have decided it already)' }); return null; }
  return a;
}
app.post('/api/admin/applications/:id/approve', auth, adminOnly, ah(async (req, res) => {
  const a = appTarget(req, res); if (!a) return;
  if (usernameTaken(a.username, a.id)) return res.status(409).json({ error: 'That username has since been taken. Deny this application and ask them to apply again with another one.' });
  if (a.email && (a.googleSub ? emailClaimed(a.email) : (!mailer.enabled() && emailTaken(a.email)))) return res.status(409).json({ error: 'An account with this email already exists' });
  const user = newUserFromSignup(a);
  const d = a.design || {};
  if (d.displayName) user.displayName = d.displayName;
  if (d.avatarColor) user.avatarColor = d.avatarColor;
  if (d.avatarLogo) user.avatarLogo = true;
  if (d.profileTheme) { try { credits.pthemes.wear(user, d.profileTheme); } catch { /* a theme that is gone just leaves the profile plain */ } }
  db().users[user.id] = user;
  recapCount.joined(user);
  delete db().applications[a.id];
  if (!needsVerify(user) && user.joinAduna !== false) joinDefaultServer(user);
  store.save();
  if (needsVerify(user)) { try { await issueCode(user); } catch (e) { console.error('verification email failed:', e.message); } } // they can press "resend" when they log in
  if (mailer.enabled() && user.email) mailer.sendApplicationResult(user.email, user.username, true).catch((e) => console.error('application email failed:', e.message));
  adminLogAdd(req.user, 'approve application', user.username, '');
  res.json({ ok: true });
}));
app.post('/api/admin/applications/:id/deny', auth, adminOnly, (req, res) => {
  const a = appTarget(req, res); if (!a) return;
  const note = clip(req.body?.note, 300).trim();
  a.status = 'denied'; a.decidedAt = now(); a.decidedBy = req.user.username; a.note = note;
  store.save();
  if (mailer.enabled() && a.email) mailer.sendApplicationResult(a.email, a.username, false, note).catch((e) => console.error('application email failed:', e.message));
  adminLogAdd(req.user, 'deny application', a.username, note);
  res.json({ ok: true });
});

// find people by username, display name or id (newest accounts first when nothing is typed); at most 30 come back
// `role` narrows the list to artists, admins or founders
const ROLE_FILTERS = {
  artist: (u) => artistsLib.isArtist(artistRec(u.id)),
  admin: (u) => ['admin', 'config'].includes(adminRole(u)),
  founder: (u) => adminRole(u) === 'creator',
};
app.get('/api/admin/users', auth, reviewOnly, (req, res) => {
  const q = String(req.query.q || '').trim().toLowerCase().slice(0, 40);
  const inRole = ROLE_FILTERS[String(req.query.role || '')];
  const all = Object.values(db().users).filter((u) => !u.bot && !u.deleted && (!inRole || inRole(u)));
  const rank = (u) => (u.username.toLowerCase() === q ? 0 : u.username.toLowerCase().startsWith(q) ? 1 : 2);
  const rows = q
    ? all.filter((u) => u.username.toLowerCase().includes(q) || String(u.displayName || '').toLowerCase().includes(q) || u.id === q).sort((a, b) => rank(a) - rank(b) || a.username.localeCompare(b.username))
    : all.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  res.json({ users: rows.slice(0, 30).map(adminUserRow), total: rows.length });
});

app.get('/api/admin/users/:id', auth, reviewOnly, (req, res) => {
  const u = db().users[req.params.id];
  if (!u || u.bot || u.deleted) return res.status(404).json({ error: 'Not found' });
  if (!isAdmin(req.user)) { // a moderator sees who they are, what has been reported and the warnings and mute, and nothing about servers, bots, storage or plans
    return res.json({
      user: {
        ...adminUserRow(u), bio: u.bio || '', servers: 0, owned: [], bots: 0, ownsOfficialServer: false, limited: true,
        canModerate: canActOn(req.user, u),
        moderation: moderation.adminView(u, now(), (id) => db().users[id]?.username || null),
      },
      reports: adminReportRows(u.reports),
    });
  }
  const mine = myServers(u.id);
  const sameDevice = (field) => (u[field] ? Object.values(db().users).filter((x) => x.id !== u.id && !x.bot && !x.deleted && x[field] === u[field]).length : 0);
  res.json({
    user: {
      ...adminUserRow(u), bio: u.bio || '', servers: mine.length,
      // the stored hashes (first 16 characters, like the user id), blank when the account has none yet, and how many other accounts carry the same one
      device: { browser: (u.deviceKey || '').slice(0, 16), browserShared: sameDevice('deviceKey'), app: (u.appDeviceKey || '').slice(0, 16), appShared: sameDevice('appDeviceKey') },
      owned: mine.filter((s) => s.ownerId === u.id).map((s) => ({ id: s.id, name: s.name, members: humanCount(s) })),
      bots: myBots(u.id).length,
      ownsOfficialServer: !!defaultServer() && defaultServer().ownerId === u.id,
      canResetStorage: isPaymentTester(u), storagePlanStatus: u.storageSub && u.storageSub.status ? String(u.storageSub.status) : null, storagePaidThrough: (u.storageSub && u.storageSub.paidThrough) || null, // the "Reset storage plan" button (payment testing) shows for the test account only
      canModerate: u.id !== req.user.id && !isCreator(u) && (!adminRole(u) || isCreator(req.user)),
      moderation: moderation.adminView(u, now(), (id) => db().users[id]?.username || null), // warnings (newest first), the open mute, when a timed suspension ends
    },
    reports: adminReportRows(u.reports),
  });
});

// ----- botting check (the "Botting check" tab on /admin) -----
// Groups of accounts that may be one person, or one script, running several. Nothing here suspends anyone: an admin looks at a group, opens
// the people in it, and decides. Every group says why its accounts were put together:
//   strong: the same browser cookie (deviceKey) or the same app device id (appDeviceKey) at sign-up, see "accounts per browser" above. Only accounts made
//           within a minute of each other count. These groups have a button that deletes the accounts.
//   medium: the same mailbox behind different addresses (a+1@, dots), the same message sent by several accounts, or accounts that share a browser or
//           device and also a server (made further apart than the strong rule looks at)
//   weak:   usernames made from one name plus numbers, or many accounts created within minutes of each other
// Only what is already stored is used (no address is kept per account). The email address and the device hashes are never sent to the page.
// Next to the groups, `suspects` lists single accounts by what they do (scam or promo messages, blocked links, repeats, profile text, reach), see botsignals.js.
const BOT_GROUP_CAP = 100, BOT_PEOPLE_CAP = 40, BOT_SPAM_DAYS = 14, BOT_SUSPECT_MIN = 3, BOT_SUSPECT_CAP = 50;
function bottingCheck() {
  const t = now();
  const users = Object.values(db().users).filter((u) => !u.bot && !u.deleted);
  const sent = new Map(); // messages each account has sent (servers and DMs)
  const texts = new Map(); // recent server messages by their text: who sent them and how many times
  const since = t - BOT_SPAM_DAYS * 86400_000;
  for (const m of Object.values(db().messages)) {
    if (m.system || !m.authorId) continue;
    sent.set(m.authorId, (sent.get(m.authorId) || 0) + 1);
    if ((m.createdAt || 0) < since || typeof m.content !== 'string') continue;
    const k = m.content.trim().toLowerCase().replace(/\s+/g, ' ');
    if (k.length < 8) continue;
    let e = texts.get(k); if (!e) texts.set(k, e = { text: m.content.trim().replace(/\s+/g, ' ').slice(0, 60), by: new Set(), n: 0 });
    e.by.add(m.authorId); e.n++;
  }
  for (const m of Object.values(db().dms)) if (m.from) sent.set(m.from, (sent.get(m.from) || 0) + 1);
  const byId = new Map(users.map((u) => [u.id, u]));
  // Each account's own activity: scam or promo messages, links to blocked sites, repeats, pings, bursts, profile text, how many people it reaches.
  // Admins and creators are left out, they post links for a living.
  const ownHosts = new Set(['aduna.dpdns.org']);
  try { ownHosts.add(new URL(String(process.env.PUBLIC_URL || '').trim()).hostname); } catch { /* not set */ }
  const found = botSignals.analyze({ users, messages: db().messages, dms: db().dms, friendships: db().friendships, now: t, blocked: linkBlockDomains(), own: ownHosts, skip: isAdmin });
  const row = (u) => ({ ...adminUserRow(u), messages: sent.get(u.id) || 0, risk: found.get(u.id)?.risk || '' });
  const groups = [];
  const add = (kind, strength, title, list, deletable = false) => {
    const people = list.slice().sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
    groups.push({ kind, strength, title, size: people.length, people: people.slice(0, BOT_PEOPLE_CAP).map(row), ...(deletable ? { deletable: true } : {}) });
  };
  const sharing = (keyOf, min = 2) => {
    const m = new Map();
    for (const u of users) { const k = keyOf(u); if (k) (m.get(k) || m.set(k, []).get(k)).push(u); }
    return [...m.values()].filter((l) => l.length >= min);
  };
  // Accounts can share a browser or app device, so sharing one is only a lead when sign-ups were made within BOT_PAIR_MS of each other. Only those
  // accounts are flagged (one made earlier is left out), and the group can be deleted from the page.
  const closeTogether = (l) => {
    const s = l.filter((u) => u.createdAt).sort((a, b) => a.createdAt - b.createdAt);
    return s.filter((u, i) => (i > 0 && u.createdAt - s[i - 1].createdAt <= BOT_PAIR_MS) || (i < s.length - 1 && s[i + 1].createdAt - u.createdAt <= BOT_PAIR_MS));
  };
  // Made further apart, they are still a lead when they sit in the same server (the official one does not count, everybody joins it). Not deletable.
  const official = defaultServer();
  const serversOf = new Map();
  for (const s of Object.values(db().servers)) {
    if (official && s.id === official.id) continue;
    for (const id of s.members || []) (serversOf.get(id) || serversOf.set(id, new Set()).get(id)).add(s.id);
  }
  const inSameServer = (l) => l.filter((u) => l.some((v) => v !== u && [...(serversOf.get(u.id) || [])].some((sid) => serversOf.get(v.id)?.has(sid))));
  const addDevice = (kind, what, l) => {
    const close = closeTogether(l);
    if (close.length >= 2) return add(kind, 'strong', `${close.length} accounts from the same ${what}, made within a minute of each other`, close, true);
    const together = inSameServer(l);
    if (together.length >= 2) add('together', 'medium', `${together.length} accounts from the same ${what}, in the same server`, together);
  };
  for (const l of sharing((u) => u.deviceKey)) addDevice('browser', 'browser', l);
  for (const l of sharing((u) => u.appDeviceKey)) addDevice('app', 'phone or computer (app device id)', l);
  for (const l of sharing((u) => (u.email ? security.emailKey(u.email) : ''))) add('mailbox', 'medium', 'The same mailbox behind different addresses', l);
  for (const e of texts.values()) {
    if (e.by.size < 2 || e.n < 3) continue;
    const l = [...e.by].map((id) => byId.get(id)).filter(Boolean);
    if (l.length >= 2) add('repeat', 'medium', `Sent the same message from ${l.length} accounts: “${e.text}”`, l);
  }
  for (const l of sharing((u) => { const s = String(u.username).toLowerCase().replace(/[\d_]+$/, ''); return s.length >= 4 && s !== String(u.username).toLowerCase() ? s : ''; }, 3)) {
    add('names', 'weak', 'Usernames made from the same name plus numbers', l);
  }
  const byTime = users.filter((u) => u.createdAt).sort((a, b) => a.createdAt - b.createdAt);
  for (let i = 0; i < byTime.length;) { // a chain of sign-ups, each within 5 minutes of the one before
    let j = i + 1;
    while (j < byTime.length && byTime[j].createdAt - byTime[j - 1].createdAt <= 5 * 60_000) j++;
    if (j - i >= 5) add('burst', 'weak', `${j - i} accounts created within minutes of each other`, byTime.slice(i, j));
    i = j;
  }
  const order = { strong: 0, medium: 1, weak: 2 };
  groups.sort((a, b) => order[a.strength] - order[b.strength] || b.size - a.size);
  const flagged = [...found].filter(([, f]) => f.score >= BOT_SUSPECT_MIN).sort((a, b) => b[1].score - a[1].score);
  const suspects = flagged.slice(0, BOT_SUSPECT_CAP).map(([id, f]) => ({ ...row(byId.get(id)), score: f.score, reasons: f.reasons, sample: f.sample }));
  return {
    groups: groups.slice(0, BOT_GROUP_CAP), total: groups.length, scanned: users.length, at: t,
    suspects, suspectTotal: flagged.length,
    coverage: { browser: users.filter((u) => u.deviceKey).length, app: users.filter((u) => u.appDeviceKey).length }, // accounts that have each kind of id (older ones have none)
  };
}
app.get('/api/admin/botcheck', auth, adminOnly, (_req, res) => res.json(bottingCheck()));
// Deletes the accounts of a flagged group for botting. Same deletion as the one on a person's page (their servers, bots and messages go), and the
// usernames stay held for BOT_HOLD_MS (see botHoldLeft). Creators, other admins (unless a creator asks), moderators (unless an admin asks), the
// owner of the official server and the admin's own account are skipped and counted.
app.post('/api/admin/botcheck/delete', auth, adminOnly, ah(async (req, res) => {
  const ids = [...new Set((Array.isArray(req.body?.ids) ? req.body.ids : []).map(String))].slice(0, BOT_PEOPLE_CAP);
  if (!ids.length) return res.status(400).json({ error: 'No accounts picked' });
  const dflt = defaultServer();
  const until = now() + BOT_HOLD_MS;
  const gone = [];
  let skipped = 0;
  for (const id of ids) {
    const u = db().users[id];
    if (!canActOn(req.user, u) || (dflt && dflt.ownerId === id)) { skipped++; continue; }
    const name = u.username;
    await deleteAccount(u, { purge: true, botHold: until });
    gone.push(name);
  }
  for (const x of Object.values(db().users)) if (x.bottingHold && x.bottingHold.until <= now()) delete x.bottingHold; // holds that ran out
  store.save();
  if (gone.length) adminLogAdd(req.user, 'delete for botting', gone.join(', ').slice(0, 80), `${gone.length} account${gone.length === 1 ? '' : 's'}${skipped ? `, ${skipped} skipped` : ''}`);
  res.json({ ok: true, deleted: gone.length, skipped });
}));

// suspend = locked out everywhere right now, nothing is removed, and the username and email stay reserved (so it cannot just sign up again);
// with `hours` it ends by itself (the minute sweep in start() lifts it), without it it lasts until an admin lifts it; unsuspend = they can sign in again
app.post('/api/admin/users/:id/suspend', auth, adminOnly, ah(async (req, res) => {
  const u = modTarget(req, res); if (!u) return;
  const reason = clip(req.body?.reason, 300).trim();
  const r = moderation.setSuspension(u, { by: req.user.id, reason, hours: req.body?.hours, now: now() });
  if (r.error) return res.status(400).json({ error: r.error });
  await revokeAllSessions(u);
  adminLogAdd(req.user, 'suspend', u.username, reason + (u.suspended.until ? ` (until ${new Date(u.suspended.until).toISOString().slice(0, 16)}Z)` : ''));
  res.json({ ok: true, user: adminUserRow(u) });
}));
app.post('/api/admin/users/:id/unsuspend', auth, adminOnly, (req, res) => {
  const u = modTarget(req, res); if (!u) return;
  delete u.suspended;
  store.save();
  adminLogAdd(req.user, 'unsuspend', u.username, '');
  res.json({ ok: true, user: adminUserRow(u) });
});

// Takes the artist role away: the Artist badge goes, approved items come off sale (people who own one keep it) and pending ones are sent back.
app.post('/api/admin/users/:id/remove-artist', auth, adminOnly, (req, res) => {
  const u = modTarget(req, res); if (!u) return;
  const reason = clip(req.body?.reason, 200).trim();
  const r = artistsLib.revoke(artistRec(u.id), reason, req.user.id, now());
  if (!r.ok) return res.status(r.status).json({ error: r.error });
  for (const b of myItems(u.id)) {
    if (b.status === 'approved') b.price = null;
    else if (b.status === 'pending') { b.status = 'rejected'; b.reviewNote = 'The artist role was removed'; }
  }
  store.save();
  emitUserUpdate(u);
  adminLogAdd(req.user, 'remove artist', u.username, reason);
  res.json({ ok: true, user: adminUserRow(u) });
});

// PAYMENT TESTING ONLY: lets an admin wipe the storage plan record of ONE account, so the checkout can be tried again. It works only for the account whose
// VERIFIED email is adunachat@gmail.com; for every other account it answers a plain 404, and it never touches Stripe (the subscription there stays).
const PAYMENT_TEST_KEY = security.emailKey(security.cleanEmail('adunachat@gmail.com'));
const isPaymentTester = (u) => !!u && !u.bot && !u.deleted && u.emailVerified === true && !!u.email && security.emailKey(security.cleanEmail(u.email)) === PAYMENT_TEST_KEY;
app.post('/api/admin/users/:id/storage-reset', auth, adminOnly, (req, res) => {
  const u = db().users[req.params.id];
  if (!isPaymentTester(u)) return res.status(404).json({ error: 'Not found' });
  const was = u.storageSub && u.storageSub.status ? String(u.storageSub.status) : 'none';
  delete u.storageSub;
  store.save();
  adminLogAdd(req.user, 'storage-reset', u.username, `payment test: storage plan record cleared (was ${was})`);
  res.json({ ok: true, was });
});

// ----- warnings, mutes and IP bans (server/moderation.js) -----
// A warning must be read ("I understand", POST /api/me/warnings/ack) before the person can send anything again. The 3rd active warning in 90 days is a
// 24 hour mute and the 5th a 7 day suspension. A mute stops channel, DM and group messages but nothing else. Both end by themselves (moderationSweep).
const modView = (u) => moderation.adminView(u, now(), (id) => db().users[id]?.username || null);
const modReply = (u, extra) => ({ ok: true, user: adminUserRow(u), moderation: modView(u), ...extra });
const hoursText = (h) => (h % 24 === 0 ? `${h / 24} day${h === 24 ? '' : 's'}` : `${h} hour${h === 1 ? '' : 's'}`);
app.post('/api/admin/users/:id/warn', auth, reviewOnly, ah(async (req, res) => {
  const u = modTarget(req, res); if (!u) return;
  // the 5th warning suspends automatically, and suspending is for admins: a moderator hands that one to an admin
  if (!isAdmin(req.user) && moderation.wouldSuspend(u, now())) return res.status(403).json({ error: 'This would be their 5th warning, which suspends the account. Ask an admin to handle it.' });
  const r = moderation.warn(u, { by: req.user.id, reason: req.body?.reason, now: now() });
  if (r.error) return res.status(400).json({ error: r.error });
  let applied = null;
  const e = r.escalation;
  if (e && e.type === 'mute') {
    if (!(u.mute && u.mute.until > now() + e.hours * 3600_000)) { moderation.setMute(u, { by: null, reason: e.reason, hours: e.hours, now: now(), auto: true }); applied = 'mute'; } // never shortens a longer mute
  } else if (e && e.type === 'suspend') {
    if (!u.suspended || (u.suspended.until && u.suspended.until < now() + e.hours * 3600_000)) { moderation.setSuspension(u, { by: null, reason: e.reason, hours: e.hours, now: now() }); applied = 'suspend'; } // never shortens a longer one
  }
  if (applied === 'suspend') await revokeAllSessions(u);
  store.save();
  emitUserUpdate(u);
  adminLogAdd(req.user, 'warn', u.username, r.warning.reason + (applied ? ` (automatic ${applied === 'mute' ? hoursText(e.hours) + ' mute' : hoursText(e.hours) + ' suspension'}: warning ${r.count})` : ''));
  if (applied) adminLogAdd({ username: 'moderation' }, applied === 'mute' ? 'mute' : 'suspend', u.username, e.reason);
  res.json(modReply(u, { escalation: applied ? { type: applied, hours: e.hours } : null }));
}));
app.delete('/api/admin/users/:id/warnings/:wid', auth, reviewOnly, (req, res) => {
  const u = modTarget(req, res); if (!u) return;
  const w = moderation.warningsOf(u).find((x) => x.id === String(req.params.wid));
  if (w && !isAdmin(req.user) && w.by !== req.user.id) return res.status(403).json({ error: 'A moderator can only take back a warning they gave' });
  if (!moderation.retractWarning(u, String(req.params.wid))) return res.status(404).json({ error: 'That warning is gone' });
  store.save();
  emitUserUpdate(u); // an unread warning that is taken back leaves their screen
  adminLogAdd(req.user, 'retract warning', u.username, '');
  res.json(modReply(u));
});
app.post('/api/admin/users/:id/mute', auth, reviewOnly, (req, res) => {
  const u = modTarget(req, res); if (!u) return;
  if (!isAdmin(req.user) && u.mute && u.mute.until > now() && u.mute.by !== req.user.id) return res.status(403).json({ error: 'They are already muted by someone else. Only an admin can change that.' }); // a moderator never shortens or replaces another person's mute
  if (!isAdmin(req.user) && !(Number(req.body?.hours) <= moderation.LIMITS.modMuteHours)) return res.status(400).json({ error: `A moderator can mute for up to ${hoursText(moderation.LIMITS.modMuteHours)}. Longer is for an admin.` });
  const r = moderation.setMute(u, { by: req.user.id, reason: req.body?.reason, hours: req.body?.hours, now: now() });
  if (r.error) return res.status(400).json({ error: r.error });
  store.save();
  emitUserUpdate(u);
  adminLogAdd(req.user, 'mute', u.username, `${r.mute.reason} (until ${new Date(r.mute.until).toISOString().slice(0, 16)}Z)`);
  res.json(modReply(u));
});
app.post('/api/admin/users/:id/unmute', auth, reviewOnly, (req, res) => {
  const u = modTarget(req, res); if (!u) return;
  if (!isAdmin(req.user) && u.mute && u.mute.by !== req.user.id) return res.status(403).json({ error: 'A moderator can only lift a mute they set' });
  delete u.mute;
  store.save();
  emitUserUpdate(u);
  adminLogAdd(req.user, 'unmute', u.username, '');
  res.json(modReply(u));
});
// The person's app calls this when they press "I understand": every warning they were shown counts as read. Calling it again changes nothing.
app.post('/api/me/warnings/ack', auth, (req, res) => {
  const u = req.user;
  if (moderation.acknowledge(u, now())) { store.save(); emitUserUpdate(u); }
  res.json({ user: ownUser(u) });
});
// The person pressed "I agree" on the Terms of Service screen. They send the version they were shown, so a screen left open
// across a change of the terms cannot accept the new ones by accident.
app.post('/api/me/terms/accept', auth, (req, res) => {
  const u = req.user;
  if (req.body?.version !== terms.VERSION) return res.status(409).json({ error: 'The terms changed while this was open. Please read them again.', code: 'terms_changed', user: ownUser(u) });
  if (terms.needed(u)) { u.termsAccepted = terms.stamp(now()); store.save(); emitUserUpdate(u); }
  res.json({ user: ownUser(u) });
});
// IP bans (creator accounts only). Aduna keeps no address per account, so a ban is typed in by hand (from the host's logs, say). `yourIp` lets the page
// show what the server sees for the creator, and a ban that would cover that address is refused. hours: left out = 30 days, null = until lifted.
const ipBanRows = () => ipBans.active(now()).sort((a, b) => b.at - a.at).map((b) => ({ id: b.id, rule: b.rule, reason: b.reason, at: b.at, until: b.until, by: b.by ? db().users[b.by]?.username || null : null }));
const ipBanView = (req) => ({ bans: ipBanRows(), enabled: ipBanOn(), yourIp: moderation.normalizeIp(req.ip), max: moderation.LIMITS.maxIpBans, defaultHours: moderation.LIMITS.defaultIpBanHours });
app.get('/api/admin/ip-bans', auth, adminOnly, needCreator, (req, res) => res.json(ipBanView(req)));
app.post('/api/admin/ip-bans', auth, adminOnly, needCreator, ah(async (req, res) => {
  const b = req.body || {};
  const hours = !('hours' in b) || b.hours === '' ? undefined : b.hours;
  const r = ipBans.add({ rule: b.rule, reason: b.reason, by: req.user.id, hours, now: now(), confirmLarge: b.confirmLarge === true, selfIp: req.ip });
  if (r.error) return res.status(r.code ? 409 : 400).json({ error: r.error, code: r.code });
  await saveIpBans();
  adminLogAdd(req.user, 'ip ban', r.ban.rule, r.ban.reason + (r.ban.until ? ` (until ${new Date(r.ban.until).toISOString().slice(0, 16)}Z)` : ' (until lifted)'));
  res.json({ ok: true, ...ipBanView(req) });
}));
app.delete('/api/admin/ip-bans/:id', auth, adminOnly, needCreator, ah(async (req, res) => {
  const ban = ipBans.snapshot().find((x) => x.id === req.params.id);
  if (!ban || !ipBans.remove(ban.id)) return res.status(404).json({ error: 'That ban is gone' });
  await saveIpBans();
  adminLogAdd(req.user, 'lift ip ban', ban.rule, '');
  res.json({ ok: true, ...ipBanView(req) });
}));
// Every minute (and once at start): mutes and timed suspensions that ran out end, and expired IP bans are dropped.
async function moderationSweep() {
  const t = now(), due = moderation.expired(db().users, t), out = { unmuted: 0, unsuspended: 0, ipBansDropped: 0 };
  for (const id of due.unmute) { const u = db().users[id]; if (u && u.mute && !(u.mute.until > t)) { delete u.mute; out.unmuted++; emitUserUpdate(u); } }
  for (const id of due.unsuspend) {
    const u = db().users[id];
    if (!u || !u.suspended || !u.suspended.until || u.suspended.until > t) continue;
    delete u.suspended; out.unsuspended++;
    adminLogAdd({ username: 'moderation' }, 'unsuspend', u.username, 'the timed suspension ended');
  }
  if (out.unmuted || out.unsuspended) store.save();
  out.ipBansDropped = ipBans.prune(t);
  if (out.ipBansDropped) await saveIpBans();
  return out;
}

// Reactions and poll votes a person left on other people's channel messages (the group ones are taken off in groups.eraseUser).
function forgetReactions(id) {
  for (const m of Object.values(db().messages)) {
    let reacted = false, voted = false;
    for (const [emoji, who] of Object.entries(m.reactions || {})) {
      if (!Array.isArray(who) || !who.includes(id)) continue;
      const rest = who.filter((x) => x !== id);
      if (rest.length) m.reactions[emoji] = rest; else delete m.reactions[emoji];
      reacted = true;
    }
    for (const o of (m.poll && m.poll.options) || []) {
      if (Array.isArray(o.votes) && o.votes.includes(id)) { o.votes = o.votes.filter((x) => x !== id); voted = true; }
    }
    if (reacted) io.to('channel:' + m.channelId).emit('reaction:update', { kind: 'channel', messageId: m.id, reactions: m.reactions });
    if (voted) io.to('channel:' + m.channelId).emit('poll:update', { channelId: m.channelId, messageId: m.id, poll: m.poll });
  }
}
// What other people kept about a person: who they blocked, whose DMs they muted, which chats they hid.
function forgetSocial(id) {
  for (const o of Object.values(db().users)) {
    let hit = false;
    for (const key of ['blocked', 'mutedDms']) {
      if (Array.isArray(o[key]) && o[key].includes(id)) { o[key] = o[key].filter((x) => x !== id); hit = true; }
    }
    if (o.hiddenDms && id in o.hiddenDms) { delete o.hiddenDms[id]; hit = true; }
    if (hit) socialChanged(o.id);
  }
}
// Reports the person filed on servers, bots, accounts, themes and emoji (the ones on posts go in postsLib.removeUser), and boosts they paid for
// on servers they were only a member of.
function forgetFiled(id) {
  const mine = (r) => r && r.by === id;
  for (const col of [db().servers, db().bots, db().users, db().themes]) {
    for (const x of Object.values(col || {})) if (Array.isArray(x.reports) && x.reports.some(mine)) x.reports = x.reports.filter((r) => !mine(r));
  }
  for (const e of Object.values(db().emojis)) if (Array.isArray(e.reports) && e.reports.includes(id)) e.reports = e.reports.filter((x) => x !== id);
  for (const s of Object.values(db().servers)) {
    if (!Array.isArray(s.boosts) || !s.boosts.some((b) => b.userId === id)) continue;
    s.boosts = s.boosts.filter((b) => b.userId !== id);
    broadcastServer(s);
  }
}
// What a person made or answered in a server they only belonged to. Returns the ids of the stored sounds to delete.
function scrubServer(s, id) {
  const audio = [];
  if (Array.isArray(s.sounds)) s.sounds = s.sounds.filter((x) => { if (x.by !== id) return true; audio.push(x.audio); return false; });
  if (Array.isArray(s.webhooks)) s.webhooks = s.webhooks.filter((h) => h.userId !== id); // a webhook keeps its maker's display name
  if (Array.isArray(s.gatherings)) {
    s.gatherings = s.gatherings.filter((g) => g.by !== id);
    for (const g of s.gatherings) if (g.rsvps) delete g.rsvps[id];
  }
  if (Array.isArray(s.automodLog)) s.automodLog = s.automodLog.filter((l) => l.userId !== id); // the log keeps a preview of the blocked text
  if (Array.isArray(s.allowed)) s.allowed = s.allowed.filter((x) => x !== id);
  automodLib.forgive(s, id);
  for (const c of s.channels || []) {
    if (!Array.isArray(c.todos)) continue;
    c.todos = c.todos.filter((t) => t.by !== id);
    for (const t of c.todos) if (t.doneBy === id) t.doneBy = null;
  }
  return audio.filter(Boolean);
}
// An artist's shop items. Ones nobody else owns are deleted with their pictures; ones other people bought stay for them, off sale and with
// no link back to the artist. Returns the ids of the stored pictures to delete.
function dropArtistItems(id) {
  const images = [];
  for (const b of Object.values(db().badges)) {
    if (b.artistId !== id) continue;
    if (ownersOf(b.id, id)) { delete b.artistId; delete b.createdBy; delete b.reviewNote; b.price = null; continue; }
    if (b.image) images.push(b.image);
    images.push(...stickersLib.stickersOf(b).map((x) => x.id));
    delete db().badges[b.id];
  }
  return images;
}

// Deleting an account turns the record into an empty shell with the same id ("Deleted user", no email, no keys, no password), so old messages, DMs and
// groups still point at something. Everything else of theirs goes: they are signed out everywhere; servers they own are deleted (the others they simply
// leave); friendships, bots and uploaded pictures are removed; and with `purge` their channel messages too. Direct messages are end-to-end
// encrypted and belong to both people, so they stay. The username and email become free to register again (suspend keeps them reserved).
// With `full` (the person deleting their OWN account, POST /api/me/delete) it goes further and removes everything from or about them: all
// their direct messages (sent and received), group messages and group memberships, every file they uploaded, their emoji and themes, their
// profile song, their sign-up application and their call history, plus their game progress, their reactions and poll votes, their shop items,
// and what they added in servers they only belonged to (sounds, webhooks, events, to-do items). Only the bare "Deleted user" shell stays, and the payment records the
// law makes us keep.
async function deleteAccount(u, { purge, full = false, botHold = 0 }) {
  const id = u.id, out = { servers: 0, serversDeleted: 0, messages: 0, bots: 0, dms: 0, groups: 0, files: 0 };
  const avatar = u.avatarImage || null, banner = u.bannerImage || null, avatarAnim = u.avatarAnim || null, bannerAnim = u.bannerAnim || null;
  const song = (u.song && u.song.id) || null, mail = String(u.email || '').toLowerCase(), uname = String(u.username || '').toLowerCase();
  const passHash = await bcrypt.hash(crypto.randomBytes(24).toString('hex'), 10); // nobody knows this password
  const imageIds = song ? [song] : [];
  await revokeAllSessions(u);
  const shell = {
    id, username: 'deleted-' + crypto.randomBytes(4).toString('hex'), passHash, displayName: 'Deleted user', bio: '', avatarColor: '#8c6b4f', avatarEmoji: '',
    bannerColor: '#e3dccb', accentColor: '#2a251e', status: 'offline', publicKey: u.publicKey, tokenVersion: u.tokenVersion, createdAt: u.createdAt, deleted: { at: now() },
    ...(botHold ? { bottingHold: { name: uname, until: botHold } } : {}), // deleted for botting: the old username stays held until then (botHoldLeft)
  };
  for (const k of Object.keys(u)) delete u[k];
  Object.assign(u, shell);
  recap.forget(RECAP_DIR, id);
  if (db().artists && db().artists[id]) { imageIds.push(...(db().artists[id].pieces || []).filter(Boolean)); delete db().artists[id]; } // the pieces of their application go too
  if (db().affiliates && db().affiliates[id]) delete db().affiliates[id]; // their videos and link name go with the account
  const postImages = postsLib.removeUser(db().posts, id); // their posts go, and their likes and comments on other people's
  followsLib.removeUser(db().follows, id); // and who they follow and who follows them
  emitUserUpdate(u); // servers and friends see "Deleted user" straight away (before the memberships below are removed)
  for (const s of myServers(id)) {
    out.servers++;
    if (s.ownerId === id) { destroyServer(s); out.serversDeleted++; continue; }
    s.members = s.members.filter((m) => m !== id);
    if (s.coOwners) s.coOwners = s.coOwners.filter((m) => m !== id);
    if (s.memberRoles) delete s.memberRoles[id];
    if (s.onboarded) delete s.onboarded[id];
    if (s.joinedAt) delete s.joinedAt[id];
    if (full) imageIds.push(...scrubServer(s, id));
    broadcastServer(s);
  }
  for (const [k, f] of Object.entries(db().friendships)) {
    if (f.from === id || f.to === id) { delete db().friendships[k]; notifyFriends(f.from, f.to); }
  }
  for (const b of myBots(id)) { removeEverywhere(b); guard.forget(b.id); delete db().bots[b.id]; out.bots++; }
  if (purge) {
    const mine = Object.values(db().messages).filter((m) => m.authorId === id);
    for (const m of mine) {
      delete db().messages[m.id];
      io.to('channel:' + m.channelId).emit('message:deleted', { kind: 'channel', messageId: m.id, channelId: m.channelId });
    }
    out.messages = mine.length;
    store.deleteFiles(mine.flatMap((m) => (m.attachments || []).map((a) => a.id).filter(Boolean))).catch((e) => console.error(e));
  }
  if (full) {
    const fileIds = [];
    forgetReactions(id);
    forgetSocial(id);
    forgetFiled(id);
    for (const col of [db().wordle, db().contexto, db().puzzle]) if (col && col[id]) delete col[id]; // their game progress and streaks
    imageIds.push(...dropArtistItems(id));
    // every direct message to or from them (the other person's copy goes too: it is data about this person)
    for (const m of Object.values(db().dms).filter((x) => x.from === id || x.to === id)) {
      delete db().dms[m.id];
      fileIds.push(...(m.files || []));
      io.to('user:' + m.from).to('user:' + m.to).emit('message:deleted', { kind: 'dm', messageId: m.id, convo: m.convo, from: m.from, to: m.to });
      out.dms++;
    }
    const g = groups.actions.eraseUser(id); // their group messages, and they leave every group
    out.groups = g.groups; out.messages += g.messages; fileIds.push(...g.files);
    for (const r of Object.values(db().calllog)) if (r.a === id || r.b === id || String(r.convo || '').split(':').includes(id)) delete db().calllog[r.id];
    for (const e of Object.values(db().emojis)) if (e.ownerId === id) { delete db().emojis[e.id]; if (e.imageId) imageIds.push(e.imageId); }
    for (const t of Object.values(db().themes || {})) if (t.ownerId === id) delete db().themes[t.id];
    for (const t of Object.values(db().devthemes || {})) if (t.ownerId === id) { for (const im of t.images || []) if (im.imageId) imageIds.push(im.imageId); delete db().devthemes[t.id]; }
    for (const [k, a] of Object.entries(db().applications || {})) if ((mail && String(a.email || '').toLowerCase() === mail) || String(a.username || '').toLowerCase() === uname) delete db().applications[k];
    fileIds.push(...(await store.userFiles(id)).map((r) => r.id)); // everything they uploaded, wherever it was sent
    const gone = await store.deleteFiles([...new Set(fileIds)]);
    if (gone.length) flagGone(gone);
    out.files = gone.length;
  }
  store.save();
  await store.flush();
  if (avatar) store.deleteImage(avatar).catch(() => {});
  if (banner) store.deleteImage(banner).catch(() => {});
  if (avatarAnim) store.deleteImage(avatarAnim).catch(() => {});
  if (bannerAnim) store.deleteImage(bannerAnim).catch(() => {});
  for (const img of postImages) store.deleteImage(img).catch(() => {});
  for (const img of imageIds) store.deleteImage(img).catch(() => {});
  return out;
}
// ----- the appropriateness checker (server/appropriate.js) -----
// Anyone whose username, display name, bio or server name is flagged gets a warning (u.nameWarning = { at, seenAt? }). Their app shows it and
// tells us (POST /api/me/name-warning/seen); the 3 days start then. Changing the name ends the warning. If a flagged name is still there when the
// 3 days are over, the account is deleted (deleteAccount, messages purged). NAME_CHECK=off turns all of it off; NAME_CHECK_DELETE=off keeps the
// warnings but never deletes. Admins, bots and the owner of the official server are never touched.
const envOn = (name, dflt = true) => { const v = String(process.env[name] ?? '').trim().toLowerCase(); return v ? !['off', '0', 'false', 'no'].includes(v) : dflt; };
const nameCheckOn = () => envOn('NAME_CHECK');
const nameDeleteOn = () => envOn('NAME_CHECK_DELETE');
const ownedServersOf = (uid) => Object.values(db().servers).filter((s) => s.ownerId === uid);
const nameExempt = (u) => !!u.bot || !!u.deleted || isAdmin(u) || (!!defaultServer() && defaultServer().ownerId === u.id);
function nameWarningView(u) {
  if (!u || !u.nameWarning || !nameCheckOn()) return null;
  return appropriate.view(u, ownedServersOf(u.id), now());
}
// After a change: drop the warning when nothing is flagged any more. Returns true when it changed.
function settleNameWarning(u) {
  if (!u || !u.nameWarning) return false;
  if (appropriate.scan(u, ownedServersOf(u.id)).length && !nameExempt(u)) return false;
  delete u.nameWarning;
  store.save();
  emitUserUpdate(u);
  return true;
}
// Existing channel, category and role names that are not allowed are renamed to something neutral (they have no single owner to warn).
function cleanServerParts() {
  let changed = 0;
  for (const s of Object.values(db().servers)) {
    let hit = false;
    for (const c of s.channels || []) if (appropriate.problem(c.name, 'channel')) { c.name = 'channel-' + String(c.id).slice(-4).toLowerCase().replace(/[^a-z0-9]/g, 'x'); hit = true; }
    for (const c of s.categories || []) if (appropriate.problem(c.name, 'category')) { c.name = 'Category ' + String(c.id).slice(-4); hit = true; }
    for (const r of s.roles || []) if (appropriate.problem(r.name, 'role')) { r.name = 'role-' + String(r.id).slice(-4); hit = true; }
    if (hit) { changed++; broadcastServer(s); }
  }
  if (changed) store.save();
  return changed;
}
let nameSweeping = false;
async function nameSweep() {
  const out = { warned: 0, cleared: 0, deleted: 0, renamed: 0 };
  if (!nameCheckOn() || nameSweeping) return out;
  nameSweeping = true;
  try {
    out.renamed = cleanServerParts();
    const p = appropriate.plan(db().users, ownedServersOf, now(), nameExempt);
    for (const id of p.warn) { const u = db().users[id]; if (u) { u.nameWarning = { at: now() }; out.warned++; emitUserUpdate(u); } }
    for (const id of p.clear) { const u = db().users[id]; if (u && u.nameWarning) { delete u.nameWarning; out.cleared++; emitUserUpdate(u); } }
    if (p.warn.length || p.clear.length) store.save();
    if (nameDeleteOn()) {
      for (const id of p.remove) {
        const u = db().users[id];
        if (!u || u.deleted || !u.nameWarning || !appropriate.due(u.nameWarning, now())) continue;
        const items = appropriate.scan(u, ownedServersOf(id)).map((i) => i.field).join(', ');
        const name = u.username;
        try { await deleteAccount(u, { purge: true }); out.deleted++; adminLogAdd({ username: 'name checker' }, 'delete account', name, 'name still flagged after the warning (' + items + ')'); }
        catch (e) { console.error('Name checker could not delete an account:', e.message); }
      }
    }
  } finally { nameSweeping = false; }
  return out;
}
// The person's app calls this when it shows the warning: that is when their 3 days start. Calling it again changes nothing.
app.post('/api/me/name-warning/seen', auth, (req, res) => {
  const u = req.user;
  if (u.nameWarning && !u.nameWarning.seenAt && nameWarningView(u)) { u.nameWarning.seenAt = now(); store.save(); emitUserUpdate(u); }
  res.json({ user: ownUser(u) });
});
// An admin looked at the flagged values and they are fine (a real surname, say): they are not flagged again until the value changes.
app.post('/api/admin/users/:id/name-ok', auth, adminOnly, (req, res) => {
  const u = modTarget(req, res); if (!u) return;
  const items = appropriate.scan(u, ownedServersOf(u.id));
  u.nameOk = [...new Set([...(u.nameOk || []), ...items.map((i) => i.field + ':' + i.value)])].slice(-20);
  delete u.nameWarning;
  store.save();
  emitUserUpdate(u);
  adminLogAdd(req.user, 'name ok', u.username, items.map((i) => i.field).join(', '));
  res.json({ ok: true, user: adminUserRow(u) });
});
app.post('/api/admin/users/:id/delete', auth, adminOnly, ah(async (req, res) => {
  const u = modTarget(req, res); if (!u) return;
  if (str(req.body?.confirm).trim().toLowerCase() !== u.username.toLowerCase()) return res.status(400).json({ error: 'Type the username exactly to confirm' });
  const dflt = defaultServer();
  if (dflt && dflt.ownerId === u.id) return res.status(400).json({ error: 'This account owns the official Aduna server. Transfer it first.' });
  const name = u.username;
  const out = await deleteAccount(u, { purge: req.body?.purge !== false });
  adminLogAdd(req.user, 'delete account', name, `${out.serversDeleted} servers, ${out.messages} messages, ${out.bots} bots removed`);
  res.json({ ok: true, ...out });
}));

// Delete my own account. It is hidden at once and deleted for good 3 days later (deletionSweep, which runs deleteAccount with `full`): until then the
// person can log in and press "Restore my account" (POST /api/restore-account). While it waits, everyone else sees "Deleted user" and none of its posts,
// messages or friendship, and every session of the account is ended; nothing is erased yet, so a restore brings it all back. When the 3 days are over
// everything from or about the person is removed: the account, servers they own, friendships, bots, posts, every message (channels, DMs both ways,
// groups), every file and picture they uploaded, emoji, themes, profile song, call history and their sign-up application. Only the bare "Deleted user"
// shell stays, so other people's lists do not break, plus the payment records the law makes us keep. Asks for the password (and the 2FA code if it is
// on) and the username typed exactly; a running storage plan is cancelled now, not after the 3 days, so nobody is charged in between. The official
// server's owner has to hand it over first.
app.post('/api/me/delete', auth, needFeature('account-delete'), ah(async (req, res) => {
  const u = req.user, b = req.body || {};
  if (u.bot) return res.status(403).json({ error: 'Bots cannot delete accounts' });
  if (str(b.confirm).trim().toLowerCase() !== String(u.username).toLowerCase()) return res.status(400).json({ error: 'Type your username exactly to confirm' });
  const dflt = defaultServer();
  if (dflt && dflt.ownerId === u.id) return res.status(400).json({ error: 'This account owns the official Aduna server. Transfer it first.' });
  if (!(await passwordOk(req, res, u, b.password))) return;
  if (u.totp && u.totp.enabled && !codeOk(req, res, u, b.code)) return;
  loginGuard.success(u.username, req.ip);
  if (storagePlan.activePlan(u, now()) && !storagePlan.hasLifetime(u) && credits.purchasesEnabled()) {
    try { await storagePlan.cancelSubscription({ user: u, now: now() }); }
    catch (e) { console.error('Could not cancel the plan before deleting an account:', e.message); return res.status(502).json({ error: 'Could not cancel your storage plan, so nothing was deleted. Cancel it from Manage billing, then try again.' }); }
  }
  u.pendingDelete = { at: now(), due: now() + DELETE_GRACE_MS };
  await revokeAllSessions(u); // saves the record too
  emitUserUpdate(u); // servers and friends see "Deleted user" straight away
  notifyFriendsOf(u.id);
  adminLogAdd({ username: 'account owner' }, 'request account deletion', u.username, 'the person asked to delete their own account; it is deleted for good on ' + new Date(u.pendingDelete.due).toISOString().slice(0, 16) + 'Z unless they restore it');
  notifyByEmail(u, 'Your Aduna account will be deleted in 3 days', 'Your Aduna account was hidden and will be deleted for good in 3 days. To keep it, log in before then and press "Restore my account". If this was not you, log in now to restore it, then change your password in Settings > Security.');
  res.json({ ok: true, due: u.pendingDelete.due });
}));

// Finishes the deletions whose 3 days are over (hourly, and once at start-up for ones that came due while the server was off).
async function deletionSweep() {
  const out = { deleted: 0 }, t = now();
  for (const u of Object.values(db().users)) {
    if (!u.pendingDelete || u.deleted || u.pendingDelete.due > t) continue;
    const name = u.username;
    try {
      await deleteAccount(u, { purge: true, full: true });
      out.deleted++;
      adminLogAdd({ username: 'account owner' }, 'delete account', name, 'the 3 days after the person asked to delete their own account ran out');
    } catch (e) { console.error('Could not finish deleting an account:', e.message); }
  }
  return out;
}

// servers: search by name / invite code / id, and delete one for good (the official server is protected)
app.get('/api/admin/servers', auth, adminOnly, (req, res) => {
  const q = String(req.query.q || '').trim().toLowerCase().slice(0, 40);
  const rows = Object.values(db().servers).filter((s) => !q || String(s.name).toLowerCase().includes(q) || s.id === q || String(s.inviteCode).toLowerCase() === q)
    .sort((a, b) => humanCount(b) - humanCount(a)).slice(0, 30)
    .map((s) => ({ id: s.id, name: s.name, owner: db().users[s.ownerId]?.username || null, members: humanCount(s), visibility: s.visibility || null, reports: (s.reports || []).length, hold: s.listingHold || null }));
  res.json({ servers: rows });
});
app.post('/api/admin/servers/:id/delete', auth, adminOnly, (req, res) => {
  const s = db().servers[req.params.id];
  if (!s) return res.status(404).json({ error: 'Not found' });
  const dflt = defaultServer();
  if (dflt && dflt.id === s.id) return res.status(400).json({ error: 'The official Aduna server cannot be deleted here' });
  const owner = db().users[s.ownerId];
  if (owner && isCreator(owner) && !isCreator(req.user)) return res.status(403).json({ error: 'Only a creator can delete a server a creator owns' });
  const name = s.name;
  destroyServer(s);
  adminLogAdd(req.user, 'delete server', name, owner ? 'owner ' + owner.username : '');
  res.json({ ok: true });
});
// a reported channel message (its id is in the report): delete it
app.post('/api/admin/messages/:id/delete', auth, adminOnly, (req, res) => {
  const m = db().messages[req.params.id];
  if (!m) return res.status(404).json({ error: 'That message is already gone' });
  delete db().messages[m.id];
  store.save();
  store.deleteFiles((m.attachments || []).map((a) => a.id).filter(Boolean)).catch((e) => console.error(e));
  io.to('channel:' + m.channelId).emit('message:deleted', { kind: 'channel', messageId: m.id, channelId: m.channelId });
  adminLogAdd(req.user, 'delete message', db().users[m.authorId]?.username || m.authorId, '');
  res.json({ ok: true });
});

// admins: everyone who can open this page. Only a creator adds or removes (accounts listed in ADMIN_USERNAMES and creators cannot be removed here).
app.get('/api/admin/admins', auth, adminOnly, (req, res) => {
  const rows = Object.values(db().users).filter((u) => !u.bot && !u.deleted && adminRole(u))
    .map((u) => ({ ...adminUserRow(u), since: u.admin?.at || null, addedBy: db().users[u.admin?.by]?.username || null }))
    .sort((a, b) => a.username.localeCompare(b.username));
  res.json({ admins: rows, canManage: isCreator(req.user) });
});
app.post('/api/admin/admins', auth, adminOnly, needCreator, (req, res) => {
  const u = db().users[str(req.body?.userId)];
  if (!u || u.bot || u.deleted) return res.status(404).json({ error: 'Not found' });
  if (u.suspended) return res.status(400).json({ error: 'That account is suspended' });
  if (adminRole(u)) return res.status(400).json({ error: 'They are already an admin' });
  u.admin = { at: now(), by: req.user.id };
  store.save();
  adminLogAdd(req.user, 'add admin', u.username, '');
  res.json({ ok: true, admin: adminUserRow(u) });
});
app.delete('/api/admin/admins/:id', auth, adminOnly, needCreator, (req, res) => {
  const u = db().users[req.params.id];
  if (!u || !u.admin) return res.status(404).json({ error: 'That account was not made an admin on this page' });
  delete u.admin;
  store.save();
  adminLogAdd(req.user, 'remove admin', u.username, '');
  res.json({ ok: true });
});

// moderators: any admin adds or removes them (they cannot add anyone). A moderator who is later made an admin is simply an admin.
app.get('/api/admin/moderators', auth, adminOnly, (_req, res) => {
  const rows = Object.values(db().users).filter((u) => !u.bot && !u.deleted && u.moderator)
    .map((u) => ({ ...adminUserRow(u), since: u.moderator.at || null, addedBy: db().users[u.moderator.by]?.username || null }))
    .sort((a, b) => a.username.localeCompare(b.username));
  res.json({ moderators: rows });
});
app.post('/api/admin/moderators', auth, adminOnly, (req, res) => {
  const u = db().users[str(req.body?.userId)];
  if (!u || u.bot || u.deleted) return res.status(404).json({ error: 'Not found' });
  if (u.suspended) return res.status(400).json({ error: 'That account is suspended' });
  if (adminRole(u)) return res.status(400).json({ error: 'They are already an admin' });
  if (u.moderator) return res.status(400).json({ error: 'They are already a moderator' });
  u.moderator = { at: now(), by: req.user.id };
  store.save();
  adminLogAdd(req.user, 'add moderator', u.username, '');
  res.json({ ok: true, moderator: adminUserRow(u) });
});
app.delete('/api/admin/moderators/:id', auth, adminOnly, (req, res) => {
  const u = db().users[req.params.id];
  if (!u || !u.moderator) return res.status(404).json({ error: 'That account is not a moderator' });
  delete u.moderator;
  store.save();
  adminLogAdd(req.user, 'remove moderator', u.username, '');
  res.json({ ok: true });
});

// ----- feature gating (no tab of its own: a feature goes public with the release that lists it) -----
// Each feature in server/features.js is creator-only until a published release lists it. Publishing, unpublishing or changing the features of a
// published release tells every open app at once.
function pushFeatures() {
  const seen = new Set();
  for (const s of io.sockets.sockets.values()) {
    const uid = s.data.uid;
    if (!uid || seen.has(uid) || !db().users[uid]) continue;
    seen.add(uid);
    io.to('user:' + uid).emit('features:update', featuresFor(db().users[uid]));
  }
}

// ----- releases (the Releases tab; Settings > What's new) -----
// Every release is added automatically as a DRAFT (server/releases.js, run on every start). A draft is private: only a creator account sees it,
// here in /admin. It shows up in What's new for everybody only after a creator account publishes it. Publishing reaches every open app at once.
// A release also lists the features it contains (release.features): those are creator-only while it is a draft and public once it is published.
const UPDATES_DIR = path.join(__dirname, '..', 'client', 'dist', 'updates');
const RELEASES_PENDING = path.join(__dirname, 'releases-pending.json');
async function syncReleases() {
  const map = db().releases;
  let changed = false;
  if (!(await store.getMeta('releases-seeded'))) { releasesLib.seedLegacy(map, now()); await store.setMeta('releases-seeded', '1'); changed = true; }
  // the old Features tab is gone: what was live there stays live by joining the newest published release, and its records are removed
  const hadLegacy = Object.keys(db().features || {}).length > 0;
  const legacy = featuresLib.migrateLegacy(db().features, map);
  if (legacy.moved.length) console.log(`Features: moved ${legacy.moved.join(', ')} onto release ${legacy.to}`);
  if (hadLegacy) changed = true;
  const added = releasesLib.sync(map, { dir: UPDATES_DIR, pending: RELEASES_PENDING, now: now() });
  // Every deploy gets a draft too, so nothing depends on someone adding it by hand. If notes or a new app version already made a draft in this
  // same start, that one is the release for this deploy and no second draft is added. The very first run only remembers the current build.
  if (BUILD_ID !== 'dev' && (await store.getMeta('releases-build')) !== BUILD_ID) {
    const first = !(await store.getMeta('releases-build'));
    if (!first && !added.length) { const id = releasesLib.syncBuild(map, BUILD_ID, now()); if (id) added.push(id); }
    await store.setMeta('releases-build', BUILD_ID);
  }
  if (added.length) console.log('Releases: added as drafts: ' + added.join(', '));
  if (changed || added.length) store.save();
}
const pushReleases = () => io.emit('releases:update');
// what /admin > Releases gets: the releases, the feature list, and the release this creator is testing right now (or null)
const releasesView = (u) => ({ releases: releasesLib.adminList(db().releases), features: featuresLib.list(db().releases), testing: featuresLib.testSet(db().releases, u && u.testRelease) ? u.testRelease : null });
app.get('/api/releases', auth, (_req, res) => res.json({ releases: releasesLib.publicList(db().releases) })); // public releases only
app.get('/api/admin/releases', auth, adminOnly, needCreator, (req, res) => res.json(releasesView(req.user)));
app.patch('/api/admin/releases/:id', auth, adminOnly, needCreator, (req, res) => {
  const r = db().releases[req.params.id];
  if (!r) return res.status(404).json({ error: 'Release not found' });
  const edit = releasesLib.cleanEdit(req.body);
  if (edit.error) return res.status(400).json({ error: edit.error });
  Object.assign(r, edit);
  r.updatedAt = now();
  store.save();
  adminLogAdd(req.user, 'edit release', r.id, r.title);
  if (r.status === 'public') { pushReleases(); if (edit.features !== undefined) pushFeatures(); } // a published release's feature list decides who has what
  else if (edit.features !== undefined) pushFeatures(); // a creator testing this draft gets its new feature list
  res.json({ ok: true, ...releasesView(req.user) });
});
// Test / stop testing: a creator tries a release the way everybody will get it (see testSet in features.js). Only that creator's account changes.
app.post('/api/admin/releases/:id/:action(test|untest)', auth, adminOnly, needCreator, (req, res) => {
  const r = db().releases[req.params.id];
  if (!r) return res.status(404).json({ error: 'Release not found' });
  const u = db().users[req.user.id];
  if (!u) return res.status(404).json({ error: 'Account not found' });
  if (req.params.action === 'test') u.testRelease = r.id; else if (u.testRelease === r.id) delete u.testRelease;
  store.save();
  io.to('user:' + req.user.id).emit('features:update', featuresFor(u)); // every open app of this creator switches at once
  res.json({ ok: true, ...releasesView(u) });
});
app.post('/api/admin/releases/:id/:action(publish|unpublish)', auth, adminOnly, needCreator, (req, res) => {
  const r = db().releases[req.params.id];
  if (!r) return res.status(404).json({ error: 'Release not found' });
  const publish = req.params.action === 'publish';
  if (publish) {
    const problem = releasesLib.publishProblem(r);
    if (problem) return res.status(400).json({ error: problem });
    r.status = 'public'; r.publishedAt = now(); r.publishedBy = req.user.id;
  } else {
    r.status = 'draft'; delete r.publishedAt; delete r.publishedBy;
  }
  store.save();
  adminLogAdd(req.user, publish ? 'publish release' : 'unpublish release', r.id, r.title + ((r.features || []).length ? ' · features: ' + r.features.join(', ') : ''));
  pushReleases();
  if ((r.features || []).length) pushFeatures(); // its features go public with it, or back to creators only
  res.json({ ok: true, ...releasesView(req.user) });
});

// ----- unsafe links -----
// What the browser cannot decide alone. Direct messages and group chats are end-to-end encrypted, so the browser checks the links in them itself
// (client/src/linksafe.js: lookalike addresses, shorteners, executable downloads, and the blocklist below). The blocklist has two sources: the plain
// list in server/link-blocklist.json (changes with the code) and the domains a creator adds on /admin > Links (db().linkblocks, no deploy needed).
// A listed domain blocks itself and everything under it. The live lookup (Google Safe Browsing, needs SAFE_BROWSING_API_KEY on Render) is asked only
// about links the browser found suspicious: automatically in server channels, and by a button press in DMs and groups, since the server never sees
// those links otherwise. Nothing here stores or logs the addresses it is asked about.
const safeBrowsing = linkSafeLib.createSafeBrowsing({ key: process.env.SAFE_BROWSING_API_KEY });
let linkFileDomains = [];
try { linkFileDomains = JSON.parse(fs.readFileSync(path.join(__dirname, 'link-blocklist.json'), 'utf8')).domains || []; } catch (e) { console.error('Could not read link-blocklist.json:', e.message); }
let linkSetCache = null;
const linkBlockDomains = () => linkSetCache || (linkSetCache = linkSafeLib.domainSet(linkFileDomains, db().linkblocks));
const linksChanged = () => { linkSetCache = null; io.emit('links:update'); };
app.get('/api/links/blocklist', auth, (_req, res) => res.json({ domains: [...linkBlockDomains()], lookup: safeBrowsing.enabled }));
app.post('/api/links/check', auth, lookupLimiter, ah(async (req, res) => {
  const urls = linkSafeLib.cleanUrls(req.body && req.body.urls);
  if (!urls.length) return res.json({ results: [], lookup: false });
  res.json(await linkSafeLib.checkUrls({ urls, domains: linkBlockDomains(), safeBrowsing }));
}));
// /admin > Links (admins and creator accounts)
const linkAdminView = () => ({
  links: Object.values(db().linkblocks).map((l) => ({ domain: l.domain, note: l.note || '', at: l.at, by: l.by })).sort((a, b) => b.at - a.at),
  seed: linkFileDomains.length, max: linkSafeLib.MAX_DOMAINS, lookup: safeBrowsing.enabled,
});
app.get('/api/admin/links', auth, adminOnly, (_req, res) => res.json(linkAdminView()));
app.post('/api/admin/links', auth, adminOnly, (req, res) => {
  const domain = linkSafeLib.cleanDomain(req.body && req.body.domain);
  if (!domain) return res.status(400).json({ error: 'Enter a domain like evil.example (not a bare ending like “com”)' });
  const own = linkSafeLib.hostOf(req.protocol + '://' + (req.headers.host || ''));
  if (own && (own === domain || own.endsWith('.' + domain))) return res.status(400).json({ error: 'That would block Aduna’s own address' });
  if (db().linkblocks[domain] || linkFileDomains.includes(domain)) return res.status(409).json({ error: domain + ' is already blocked' });
  if (Object.keys(db().linkblocks).length >= linkSafeLib.MAX_DOMAINS) return res.status(400).json({ error: 'The list is full' });
  const note = clip(req.body && req.body.note, 200).trim();
  db().linkblocks[domain] = { domain, note, at: now(), by: req.user.username };
  store.save();
  adminLogAdd(req.user, 'block link domain', domain, note);
  linksChanged();
  res.json({ ok: true, ...linkAdminView() });
});
app.delete('/api/admin/links/:domain', auth, adminOnly, (req, res) => {
  const domain = linkSafeLib.cleanDomain(req.params.domain);
  if (!domain || !db().linkblocks[domain]) return res.status(404).json({ error: linkFileDomains.includes(domain) ? 'That one is in server/link-blocklist.json, so it is removed there, in the code' : 'Not on the list' });
  delete db().linkblocks[domain];
  store.save();
  adminLogAdd(req.user, 'unblock link domain', domain, '');
  linksChanged();
  res.json({ ok: true, ...linkAdminView() });
});

// ----- link previews: the card under a message with a link -----
// A message in a server channel that contains a link gets a card with the page's title, description and picture. A YouTube link gets the video's title and
// thumbnail (the card opens YouTube; nothing of YouTube is loaded into Aduna). Like translate below, the browser asks by MESSAGE ID and never sends an address of its
// own, so this cannot be used to make the server fetch an address somebody picked: only links already in a message the person can read. Direct messages and
// groups are end-to-end encrypted, so they get no cards. linkpreview.js does the fetching and holds the safety rules (public addresses only, size and time
// limits, cached, rate limited); pictures are passed on from here so readers never contact the site. A link gets a card only when it is not on the blocklist
// and Safe Browsing does not list it; the browser also drops the ones its own checks find suspicious (lookalikes, shorteners, downloads).
const previewer = linkPreviewLib.createPreviewer();
const embedHits = new security.RateWindow(60, 60_000);
app.post('/api/channels/:id/embeds', auth, ah(async (req, res) => {
  const f = channelFor(req.params.id, req.user.id);
  if (!f) return res.status(403).json({ error: 'Forbidden' });
  if (!embedHits.allow(req.user.id)) return res.status(429).json({ error: 'Slow down' });
  const ids = [...new Set(Array.isArray(req.body && req.body.ids) ? req.body.ids.filter((i) => typeof i === 'string') : [])].slice(0, 20);
  const own = linkSafeLib.hostOf(req.protocol + '://' + (req.headers.host || ''));
  const embeds = {};
  await Promise.all(ids.map(async (id) => {
    const m = db().messages[id];
    if (!m || m.channelId !== f.channel.id || m.system || typeof m.content !== 'string') return;
    const urls = linkPreviewLib.linksIn(m.content, own);
    if (!urls.length) return;
    const safe = await linkSafeLib.checkUrls({ urls, domains: linkBlockDomains(), safeBrowsing });
    const cards = [];
    for (const r of safe.results) {
      if (r.level !== 'ok') continue;
      const yt = linkPreviewLib.youtubeId(r.url);
      const got = await previewer.preview(yt ? 'https://www.youtube.com/watch?v=' + yt : r.url); // the plain watch address: no playlist or tracking parameters
      if (!got.ok) continue;
      const p = got.preview;
      cards.push({ url: r.url, site: p.site, title: p.title, description: p.description, image: p.image ? '/api/embeds/image?u=' + encodeURIComponent(p.image) : '', video: !!yt });
    }
    if (cards.length) embeds[m.id] = cards;
  }));
  res.json({ embeds });
}));
// A picture a previewed page named, passed on from here (only those: this is not a way to fetch any address). Public, like the other pictures an <img> loads.
app.get('/api/embeds/image', ah(async (req, res) => {
  const r = await previewer.image(typeof req.query.u === 'string' ? req.query.u : '');
  if (!r.ok) return res.status(404).json({ error: 'Not found' });
  res.set({ 'Content-Type': r.type, 'Cache-Control': 'public, max-age=3600', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'" });
  res.send(r.body);
}));

// ----- translate messages -----
// Settings > Language > "Translate messages". The browser asks for messages by id, never with text of its own, so this cannot be used to translate
// anything but what the person can already read in a server channel. Direct messages and groups are end-to-end encrypted: the server only has
// ciphertext for those, so they are not sent anywhere. Nothing here stores or logs the text (translate.js keeps recent answers in memory only).
const translateHits = new security.RateWindow(60, 60_000);
app.post('/api/channels/:id/translate', auth, ah(async (req, res) => {
  const f = channelFor(req.params.id, req.user.id);
  if (!f) return res.status(403).json({ error: 'Forbidden' });
  if (!translator.enabled) return res.json({ ok: false, reason: 'off', results: {} });
  if (!translateHits.allow(req.user.id)) return res.status(429).json({ error: 'Slow down' });
  const lang = LANGS.includes(req.body && req.body.lang) ? req.body.lang : cleanLang(req.user.lang);
  const ids = [...new Set(Array.isArray(req.body && req.body.ids) ? req.body.ids.filter((i) => typeof i === 'string') : [])].slice(0, translateLib.MAX_TEXTS);
  const msgs = ids.map((id) => db().messages[id]).filter((m) => m && m.channelId === f.channel.id && !m.system && typeof m.content === 'string' && m.content.trim());
  const r = await translator.translate(msgs.map((m) => m.content), lang);
  const results = {};
  msgs.forEach((m, i) => { if (r.results[i] !== undefined) results[m.id] = r.results[i]; });
  res.json({ ok: r.ok, reason: r.reason, results });
}));

// ----- /admin > Shop (admin accounts only) -----
// Every item that has a price, with its state (live, resting, ended, review) and how many people own it. "Remove" takes the item off sale for good:
// its price is cleared, so nobody can buy it any more, and it is no longer pinned or daily. People who already own it keep it. The shop itself has no
// edit or remove controls: this is the only place. The route answers non-admins with a 404 (adminOnly), and the server holds the truth, not the page.
const shopAdminView = () => {
  const owners = new Map();
  for (const u of Object.values(db().users)) if (Array.isArray(u.badges)) for (const id of u.badges) owners.set(id, (owners.get(id) || 0) + 1);
  return {
    items: credits.shop.view({}, db().badges, { now: now(), all: true, users: db().users }).map((i) => ({
      id: i.id, kind: i.kind, name: i.name, desc: i.desc, emoji: i.emoji, color: i.color, image: i.image, price: i.price,
      pinned: i.pinned, daily: i.daily, ends: i.ends, state: i.state, by: i.by || null, owners: owners.get(i.id) || 0,
    })),
  };
};
app.get('/api/admin/shop', auth, adminOnly, (_req, res) => res.json(shopAdminView()));
app.post('/api/admin/shop/:id/remove', auth, adminOnly, (req, res) => {
  const b = badgeById(req.params.id);
  if (!b || !Number.isInteger(b.price) || b.price <= 0) return res.status(404).json({ error: 'That item is not in the shop' });
  b.price = null; b.pinned = false; b.daily = false; b.shopEnds = null; // off sale; owners keep it
  store.save();
  adminLogAdd(req.user, 'remove shop item', b.name, 'taken off sale');
  res.json({ ok: true, ...shopAdminView() });
});

// ----- status notice: the red/yellow bar on the home page and connect page (/admin > Status) -----
// Public to read (the status pages on another address fetch it, so it allows any origin), admins only to change. Stored in the database's "notices"
// collection as db().notices.status = { down, kind, message, backAt (ISO or null), template, updatedAt }, so it survives restarts; none means nothing is shown.
// Posting also pushes it to every device (push.broadcast), including signed-out ones kept in db().notices.devices.list.
// kind is the bar colour: down is red, warn is yellow, good is green. Notices saved before kind existed have only `down`.
const STATUS_KINDS = ['down', 'warn', 'good'];
const STATUS_TITLES = { down: 'Aduna is down', warn: 'Aduna status', good: 'Aduna status' };
const STATUS_EMPTY = { down: false, kind: '', message: '', backAt: null, template: '', updatedAt: null };
// A copy of the notice is also saved on the status site (the adunastatus repo's status.json), so the home page and the connecting page can still show
// it while this server is off. Set STATUS_GITHUB_TOKEN (a fine-grained GitHub token with Contents: read and write on that one repo) to turn it on;
// STATUS_GITHUB_REPO overrides the repo ("goodbeanie/adunastatus"). Returns true when saved, false when it failed, null when it is not set up.
async function saveStatusCopy(notice) {
  const token = String(process.env.STATUS_GITHUB_TOKEN || '').trim();
  if (!token) return null;
  const repo = String(process.env.STATUS_GITHUB_REPO || 'goodbeanie/adunastatus').trim();
  const url = `https://api.github.com/repos/${repo}/contents/status.json`;
  const headers = { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'aduna-status', 'X-GitHub-Api-Version': '2022-11-28' };
  try {
    const cur = await fetch(url, { headers, signal: AbortSignal.timeout(8000) });
    const sha = cur.ok ? (await cur.json()).sha : undefined;
    const body = { message: notice.message ? 'Status notice: ' + notice.message.slice(0, 60) : 'Status notice cleared', content: Buffer.from(JSON.stringify(notice, null, 2) + '\n').toString('base64'), sha };
    const put = await fetch(url, { method: 'PUT', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(8000) });
    if (!put.ok) console.error('status copy: GitHub answered', put.status);
    return put.ok;
  } catch (e) { console.error('status copy failed:', e.message); return false; }
}
app.get('/api/public/status-notice', (_req, res) => {
  res.set({ 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' }).json(db().notices.status || STATUS_EMPTY);
});
app.post('/api/admin/status-notice', auth, adminOnly, ah(async (req, res) => {
  const b = req.body || {};
  const message = String(b.message || '').trim().slice(0, 300);
  if (!message) return res.status(400).json({ error: 'Write a message first.' });
  let backAt = null;
  if (b.backAt) {
    const t = Date.parse(b.backAt);
    if (isNaN(t)) return res.status(400).json({ error: 'That back-up time is not a valid date.' });
    backAt = new Date(t).toISOString();
  }
  const kind = STATUS_KINDS.includes(b.kind) ? b.kind : b.down ? 'down' : 'warn';
  db().notices.status = { down: kind === 'down', kind, message, backAt, template: String(b.template || '').slice(0, 30), updatedAt: new Date().toISOString() };
  store.save();
  adminLogAdd(req.user, 'status notice posted', db().notices.status.template || 'custom', message.slice(0, 80));
  // Tell every device: all accounts, and the ones that signed out. Sending can take a while, so the answer waits a few seconds at most.
  const sending = push.broadcast({ level: kind, title: STATUS_TITLES[kind], body: message }).catch((e) => { console.error('status push failed:', e.message); return null; });
  const pushed = await Promise.race([sending, new Promise((r) => setTimeout(() => r(null), 6000))]);
  res.json({ ...db().notices.status, saved: await saveStatusCopy(db().notices.status), pushed });
}));
app.delete('/api/admin/status-notice', auth, adminOnly, ah(async (req, res) => {
  if (db().notices.status) {
    delete db().notices.status;
    store.save();
    adminLogAdd(req.user, 'status notice cleared', '', '');
  }
  res.json({ ...STATUS_EMPTY, saved: await saveStatusCopy(STATUS_EMPTY) });
}));

// ----- switches: turn a part of Aduna off for the public (creator accounts only; admins and creators are never closed out) -----
app.get('/api/admin/sales', auth, adminOnly, needCreator, (_req, res) => res.json(salesReport.report(db())));
app.get('/api/admin/switches', auth, adminOnly, needCreator, (_req, res) => res.json({ switches: switchesLib.list(db().switches) }));
app.post('/api/admin/switches/:id', auth, adminOnly, needCreator, (req, res) => {
  if (!db().switches) db().switches = Object.create(null);
  const r = switchesLib.set(db().switches, req.params.id, req.body && req.body.on, req.user.username, now());
  if (!r.ok) return res.status(r.status).json({ error: r.error });
  if (r.changed) {
    store.save();
    adminLogAdd(req.user, r.on ? 'switch on' : 'switch off', req.params.id, ''); // open screens read the state when they load; a closed route answers on its own
  }
  res.json({ ok: true, switches: switchesLib.list(db().switches) });
});

app.get('/api/admin/log', auth, adminOnly, ah(async (_req, res) => {
  let list = [];
  try { list = JSON.parse((await store.getMeta('adminlog')) || '[]'); } catch { /* an unreadable log shows as empty */ }
  res.json({ log: list.slice(-100).reverse() });
}));

// ----- bots, part 3: bot accounts, installing a bot in a server, running it on events -----
// A bot gets ONE account (a user record with `bot: true`, username "bot-<hex>", which no person can register because of the dash). It has
// no password and no session: tokens for it are refused (userFromToken), it cannot be found by username for friend requests, DMs or the
// private-server list, and it is shown with a BOT tag. Installing puts that account in the server's member list and records
// s.installedBots = [{ botId, userId, by, at, channels: null | [channelId] }]. People who manage the server (Manage server) install and
// remove bots; a private bot can only be installed by its developer, a public one by anyone with that permission.
// Events: 'message' (a person posted in a text channel the bot may read) and 'memberJoin' (someone joined). Bots never receive events
// caused by bots, so two bots cannot loop. The sandbox collects what the bot wants to say; botrun.planActions() decides what is allowed
// and botrun.Guard keeps the limits (see botrun.js). Bot messages are marked `bot: true`, never earn credits, and never ping anyone
// except the person they answer.
// bothost.js runs events (one at a time per bot per server) and applies what a bot asked for; everything it needs is passed in here.
const fetcher = botfetch.createFetcher();
const emojiOk = (e) => typeof e === 'string' && (/^c:[0-9a-f]{16}$/.test(e) ? !!liveEmoji(e.slice(2)) : e.length > 0 && e.length <= 8 && !/^[\w$]+$/.test(e)); // the same rule as people's reactions
const botHost = createBotHost({ db, store, io: { to: (room) => io.to(room) }, sandbox, fetcher, postMessage: (s, channel, botUser, a) => postBotMessage(s, channel, botUser, a), emojiOk, maxMsg: MAX_MSG });
const guard = botHost.guard;
const installLimit = new security.RateWindow(30, 3600_000);
const botById = (id) => (/^[0-9a-f]{16}$/.test(String(id)) && Object.prototype.hasOwnProperty.call(db().bots, id) ? db().bots[id] : null);
const installOf = (s, botId) => (s.installedBots || []).find((i) => i.botId === botId);
const ownBotView = (b, uid) => ({ ...viewBot(b, uid), ...(b.ownerId === uid ? { pausedUntil: guard.pausedUntil(b.id) || null } : {}) });
const tellDeveloper = (b) => io.to('user:' + b.ownerId).emit('bot:update', ownBotView(b, b.ownerId));

function ensureBotUser(b) {
  const have = b.userId && db().users[b.userId];
  if (have) return have;
  const id = store.id();
  const hues = ['#8c6b4f', '#b4553d', '#5f7a55', '#a67c1f', '#4b6a88', '#7a5a7d', '#2a251e'];
  const u = {
    id, username: 'bot-' + id.slice(0, 12), displayName: b.name, bio: clip(b.description, 200), avatarColor: hues[parseInt(id.slice(0, 2), 16) % hues.length],
    avatarEmoji: '', avatarImage: b.avatarImage || null, bannerImage: b.bannerImage || null, bannerColor: '#e3dccb', accentColor: '#2a251e', status: 'online', publicKey: null, links: [], bot: true, botId: b.id, createdAt: now(),
  };
  db().users[id] = u; b.userId = id;
  return u;
}
// The bot's name and description show on its account; keep them in step with the bot record.
function syncBotUser(b) {
  const u = b.userId && db().users[b.userId];
  if (!u || (u.displayName === b.name && u.bio === clip(b.description, 200) && (u.avatarImage || null) === (b.avatarImage || null) && (u.bannerImage || null) === (b.bannerImage || null))) return;
  u.displayName = b.name; u.bio = clip(b.description, 200); u.avatarImage = b.avatarImage || null; u.bannerImage = b.bannerImage || null;
  emitUserUpdate(u);
}
// Takes the bot out of one server (the account stays on record so its old messages keep their name).
function removeInstall(s, inst) {
  s.members = s.members.filter((m) => m !== inst.userId);
  if (s.memberRoles) delete s.memberRoles[inst.userId];
  s.installedBots = (s.installedBots || []).filter((i) => i !== inst);
  const b = db().bots[inst.botId];
  if (b) b.installs = (b.installs || []).filter((id) => id !== s.id);
}
function removeEverywhere(b, keep = () => false) {
  for (const sid of [...(b.installs || [])]) {
    const s = db().servers[sid], inst = s && installOf(s, b.id);
    if (!inst) { b.installs = b.installs.filter((id) => id !== sid); continue; }
    if (keep(s)) continue;
    removeInstall(s, inst);
    broadcastServer(s);
  }
}
const runnable = (b) => !!b && !(b.listingHold && b.listingHold.state === 'removed');

const manageServerOf = (req, res) => {
  const s = db().servers[req.params.id];
  if (!s || !s.members.includes(req.user.id)) { res.status(404).json({ error: 'Not found' }); return null; }
  if (!can(s, req.user.id, 'manageServer')) { res.status(403).json({ error: 'You need the Manage server permission to do that' }); return null; }
  return s;
};
function cleanInstallChannels(s, v) {
  if (v === undefined || v === null) return null;
  if (!Array.isArray(v) || v.length > 30) return false;
  const ok = new Set(s.channels.filter((c) => typeOf(c) === 'text').map((c) => c.id));
  const out = [...new Set(v.map(String))];
  return out.every((id) => ok.has(id)) ? out : false;
}

app.post('/api/servers/:id/bots', auth, (req, res) => {
  const s = manageServerOf(req, res); if (!s) return;
  const b = botById(req.body?.botId);
  const mine = b && b.ownerId === req.user.id;
  if (!b || (!mine && (b.visibility !== 'public' || b.listingHold))) return res.status(404).json({ error: 'Bot not found' });
  if (!runnable(b)) return res.status(400).json({ error: 'This bot was removed by moderators and cannot be added' });
  if (installOf(s, b.id)) return res.status(400).json({ error: 'That bot is already in this server' });
  if ((s.installedBots || []).length >= botrun.LIMITS.perServer) return res.status(400).json({ error: `A server can have up to ${botrun.LIMITS.perServer} bots` });
  const channels = cleanInstallChannels(s, req.body?.channels);
  if (channels === false) return res.status(400).json({ error: 'Pick text channels of this server' });
  if (!installLimit.allow(req.user.id)) return res.status(429).json({ error: 'You are adding bots too fast. Try again later.' });
  const u = ensureBotUser(b);
  syncBotUser(b);
  s.members.push(u.id);
  (s.installedBots = s.installedBots || []).push({ botId: b.id, userId: u.id, by: req.user.id, at: now(), channels });
  b.installs = [...new Set([...(b.installs || []), s.id])];
  store.save();
  broadcastServer(s);
  res.json({ server: serverView(s, req.user.id) });
  botHost.dispatchTo(s, installOf(s, b.id), 'install', { by: req.user }); // after the answer: the bot's first run never slows the install down
});
app.patch('/api/servers/:id/bots/:botId', auth, (req, res) => {
  const s = manageServerOf(req, res); if (!s) return;
  const inst = installOf(s, String(req.params.botId));
  if (!inst) return res.status(404).json({ error: 'That bot is not in this server' });
  const channels = cleanInstallChannels(s, req.body?.channels);
  if (channels === false) return res.status(400).json({ error: 'Pick text channels of this server' });
  inst.channels = channels;
  store.save();
  broadcastServer(s);
  res.json({ server: serverView(s, req.user.id) });
});
app.delete('/api/servers/:id/bots/:botId', auth, (req, res) => {
  const s = manageServerOf(req, res); if (!s) return;
  const inst = installOf(s, String(req.params.botId));
  if (!inst) return res.status(404).json({ error: 'That bot is not in this server' });
  removeInstall(s, inst);
  store.save();
  broadcastServer(s);
  res.json({ server: serverView(s, req.user.id) });
});

// ---------- webhooks ----------
// A webhook is a secret web address a server manager pastes into another service (rules: webhooks.js). It posts a message in a text or announcements channel, or
// hands the data to one of the server's bots as a 'webhook' event (a bot wins when the webhook has both; the channel is the fallback if that bot
// has been taken out of the server). The address, and for GitHub the signing secret, are shown once: only a hash of the address is kept.
//   GET    /api/servers/:id/webhooks                 the list (never the address or secret)
//   POST   /api/servers/:id/webhooks                 { name, kind: 'generic' | 'github', channelId | botId } -> { webhook, url, secret? }
//   PATCH  /api/servers/:id/webhooks/:hookId         { name?, channelId?, botId? }
//   POST   /api/servers/:id/webhooks/:hookId/renew   a new address (and secret); the old one stops working at once
//   DELETE /api/servers/:id/webhooks/:hookId
//   POST   /api/hooks/:serverId/:hookId/:token       the address itself, called by the other service (no login; no cookie, so the CSRF guard does not apply)
const hookWrites = new security.RateWindow(30, 3600_000);                       // changes per person per hour
const hookMisses = new security.RateWindow(30, 60_000);                         // wrong addresses per visitor per minute: nobody can guess their way in
const hookRate = new security.RateWindow(webhooksLib.LIMITS.perMin, 60_000);    // deliveries per webhook per minute
const hookSeen = new webhooksLib.RecentIds();
const hookOf = (s, id) => (s.webhooks || []).find((h) => h.id === String(id));
const hookBotIds = (s) => (s.installedBots || []).map((i) => i.botId);
// aiming a webhook at a channel takes the same permission as posting there, so "manage server" alone is not a way around it
const hookBarred = (s, uid, channelId) => { const c = channelId && s.channels.find((x) => x.id === channelId); return !!c && !chanPerms.allows(s, c, uid, 'sendMessages'); };
const hookBarredReason = (s, channelId) => (typeOf(s.channels.find((c) => c.id === channelId)) === 'announcements'
  ? 'You need the permission to post announcements to point a webhook at an announcements channel'
  : 'You cannot post in that channel, so you cannot point a webhook at it');
const hookUrl = (req, s, h, token) => `${security.siteOrigin({ protocol: req.protocol, host: req.get('host') })}/api/hooks/${s.id}/${h.id}/${token}`;
function viewHook(h, s) {
  const v = webhooksLib.hookView(h, s);
  if (h.botId) {
    const b = db().bots[h.botId];
    v.botName = b ? b.name : null;
    v.botMissing = !installOf(s, h.botId); // the bot is not (or no longer) in this server: the channel, if there is one, is used instead
    if (v.botMissing && !v.channelName) v.broken = true;
  }
  return v;
}
const hookSecrets = (req, s, h, token) => ({ webhook: viewHook(h, s), url: hookUrl(req, s, h, token), ...(h.secret ? { secret: h.secret } : {}) });

app.get('/api/servers/:id/webhooks', auth, (req, res) => {
  const s = manageServerOf(req, res); if (!s) return;
  res.json({ webhooks: (s.webhooks || []).map((h) => viewHook(h, s)), limits: { perServer: webhooksLib.LIMITS.perServer, perMin: webhooksLib.LIMITS.perMin, name: webhooksLib.LIMITS.name } });
});
app.post('/api/servers/:id/webhooks', auth, (req, res) => {
  const s = manageServerOf(req, res); if (!s) return;
  if ((s.webhooks || []).length >= webhooksLib.LIMITS.perServer) return res.status(400).json({ error: `A server can have up to ${webhooksLib.LIMITS.perServer} webhooks` });
  const c = webhooksLib.checkHook(req.body, { server: s, botIds: hookBotIds(s) });
  if (c.error) return res.status(400).json({ error: c.error });
  if (hookBarred(s, req.user.id, c.value.channelId)) return res.status(403).json({ error: hookBarredReason(s, c.value.channelId) });
  if (!hookWrites.allow(req.user.id)) return res.status(429).json({ error: 'You are changing webhooks too fast. Try again later.' });
  const token = webhooksLib.newToken();
  const h = { id: store.id(), ...c.value, tokenHash: webhooksLib.tokenHash(token), userId: req.user.id, by: clip(req.user.displayName || req.user.username, 40), createdAt: now(), lastUsedAt: null, uses: 0 };
  if (h.kind === 'github') h.secret = webhooksLib.newSecret();
  (s.webhooks = s.webhooks || []).push(h);
  store.save();
  res.json(hookSecrets(req, s, h, token));
});
app.patch('/api/servers/:id/webhooks/:hookId', auth, (req, res) => {
  const s = manageServerOf(req, res); if (!s) return;
  const h = hookOf(s, req.params.hookId);
  if (!h) return res.status(404).json({ error: 'Webhook not found' });
  const c = webhooksLib.checkHook(req.body, { server: s, current: h, botIds: hookBotIds(s) });
  if (c.error) return res.status(400).json({ error: c.error });
  if (c.value.channelId !== undefined && c.value.channelId !== h.channelId && hookBarred(s, req.user.id, c.value.channelId)) return res.status(403).json({ error: hookBarredReason(s, c.value.channelId) });
  if (!hookWrites.allow(req.user.id)) return res.status(429).json({ error: 'You are changing webhooks too fast. Try again later.' });
  Object.assign(h, c.value);
  store.save();
  res.json({ webhook: viewHook(h, s) });
});
app.post('/api/servers/:id/webhooks/:hookId/renew', auth, (req, res) => {
  const s = manageServerOf(req, res); if (!s) return;
  const h = hookOf(s, req.params.hookId);
  if (!h) return res.status(404).json({ error: 'Webhook not found' });
  if (!hookWrites.allow(req.user.id)) return res.status(429).json({ error: 'You are changing webhooks too fast. Try again later.' });
  const token = webhooksLib.newToken();
  h.tokenHash = webhooksLib.tokenHash(token);
  if (h.kind === 'github') h.secret = webhooksLib.newSecret();
  store.save();
  res.json(hookSecrets(req, s, h, token));
});
app.delete('/api/servers/:id/webhooks/:hookId', auth, (req, res) => {
  const s = manageServerOf(req, res); if (!s) return;
  const h = hookOf(s, req.params.hookId);
  if (!h) return res.status(404).json({ error: 'Webhook not found' });
  s.webhooks = s.webhooks.filter((x) => x !== h);
  store.save();
  res.json({ ok: true });
});

// A message a webhook posts. It has no account behind it: authorId is 'hook:<id>' (no person, so no profile, no edit, and nobody earns quests by
// reacting to it) and `hook` carries the name the chat shows with the BOT tag. Managers can delete it like any message.
// In an announcements channel it is a plain message: no phone alert to the whole server, since anyone holding the address could fire it 30 times a minute.
function postHookMessage(s, channel, hook, text) {
  const msg = {
    id: store.id(), channelId: channel.id, serverId: s.id, authorId: 'hook:' + hook.id, bot: true, hook: { id: hook.id, name: hook.name, kind: hook.kind },
    content: text, attachments: [], mentions: [], everyone: false, replyTo: null, reactions: {}, createdAt: now(),
  };
  db().messages[msg.id] = msg;
  store.save();
  io.to('channel:' + channel.id).emit('message:new', msg);
  return msg;
}
const hookBody = express.json({ limit: '512kb', verify: (req, _res, buf) => { req.rawBody = buf; } }); // GitHub signs the raw bytes
app.post('/api/hooks/:sid/:hid/:token',
  (req, res, next) => hookBody(req, res, (err) => (err ? res.status(err.status === 413 ? 413 : 400).json({ error: err.status === 413 ? 'That is too big (512 KB at most)' : 'Send JSON' }) : next())),
  ah(async (req, res) => {
    const miss = () => (hookMisses.allow(req.ip) ? res.status(404).json({ error: 'Not found' }) : res.status(429).json({ error: 'Too many wrong addresses. Wait a minute.' }));
    const { sid, hid, token } = req.params;
    if (!/^[0-9a-f]{16}$/.test(sid) || !webhooksLib.ID_RE.test(hid) || !webhooksLib.validToken(token)) return miss();
    const s = Object.prototype.hasOwnProperty.call(db().servers, sid) ? db().servers[sid] : null;
    const h = s && hookOf(s, hid);
    if (!h || !webhooksLib.tokenMatches(h, token)) return miss(); // the same answer for an unknown server, webhook or address
    if (!hookRate.allow(h.id)) return res.status(429).json({ error: `Too many deliveries (${webhooksLib.LIMITS.perMin} a minute at most). Try again in a moment.` });
    const inst = h.botId ? installOf(s, h.botId) : null;
    const channel = h.channelId ? s.channels.find((c) => c.id === h.channelId && webhooksLib.CHANNEL_TYPES.includes(typeOf(c))) : null;
    if (!inst && !channel) return res.status(409).json({ error: 'This webhook has nowhere to send to. Open Server settings > Webhooks and pick a channel or a bot.' });
    if (inst && !sandbox.available() && !channel) return res.status(503).json({ error: 'Bots are not running on this server right now' });
    const r = webhooksLib.receive(h, { headers: req.headers, rawBody: req.rawBody, body: req.body, seen: hookSeen, toBot: !!(inst && sandbox.available()) });
    if (r.error) return res.status(r.status).json({ error: r.error });
    if (r.ignored) return res.json({ ok: true, ignored: r.ignored });
    if (inst && sandbox.available()) botHost.dispatchTo(s, inst, 'webhook', { hook: h, data: r.data }); // the bot decides what to post; it never blocks the answer
    else postHookMessage(s, channel, h, r.text);
    h.lastUsedAt = now(); h.uses = (h.uses || 0) + 1;
    store.save();
    res.json({ ok: true });
  }));

// ---- running ----
function postBotMessage(s, channel, botUser, { text, replyTo, mentions }) {
  text = String(text).replace(/<stk:/g, '<stk\u200b:'); // a bot owns no sticker packs: break the token so it shows as plain text
  const msg = {
    id: store.id(), channelId: channel.id, serverId: s.id, authorId: botUser.id, bot: true, content: text, attachments: [],
    mentions, everyone: false, replyTo, reactions: {}, createdAt: now(),
  };
  db().messages[msg.id] = msg;
  store.save();
  io.to('channel:' + channel.id).emit('message:new', msg);
  // a ping is a ping: the person's own settings for this server (mute, mentions only, ...) decide whether it alerts them
  const preview = clip(text.replace(MENTION_TOKEN, '@someone'), 120);
  for (const id of mentions) {
    if (!np.decide(uidPrefs(id, s.id), channel.id, 'mention', now()).alert) continue;
    pushSafe(id, 'mention', { title: botUser.displayName, body: `${s.name} \u00b7 #${channel.name} \u00b7 mentioned you\n${preview}`, url: `/app?n=c:${s.id}:${channel.id}`, tag: 'm:' + msg.id,
      sender: botUser.displayName, icon: imgPath(s.iconImage) || imgPath(botUser.avatarImage), theme: s.theme || undefined, serverId: s.id, channelId: channel.id, msgId: msg.id, read: true, reply: 'inline',
      card: { title: `${s.name} - #${channel.name}`, body: clip(mentionNames(text), CARD_TEXT), icon: imgPath(botUser.avatarImage) } });
  }
  return msg;
}
// Events from the rest of the server go to botHost.dispatch(server, event, details): 'message', 'messageEdit', 'memberJoin', 'memberLeave'
// ({ user, reason: 'left' | 'kicked' }); botHost.dispatchTo(server, install, 'install', { by }) tells one new bot it was added. Timers and
// fetch answers arrive on their own (botHost.startTimers() in start()).
const dispatchBots = (s, event, a) => botHost.dispatch(s, event, a);

app.get('/api/bots/:id/logs', auth, (req, res) => {
  const b = botById(req.params.id);
  if (!b || b.ownerId !== req.user.id) return res.status(404).json({ error: 'Bot not found' });
  res.json({ logs: guard.logs(b.id), pausedUntil: guard.pausedUntil(b.id) || null, limits: { eventsPerMin: botrun.LIMITS.eventsPerMin, messagesPerMin: botrun.LIMITS.messagesPerMin, cpuMsPerMin: botrun.LIMITS.cpuMsPerMin } });
});

// ----- server explorer: public servers only -----
// sort=popular (default): most members first; when searching, the best match comes first and members break ties.
// A tag that matches counts for the most, then the name, then the description, so tags boost a server in search.
const EXPLORE_PAGE = 24;
let lastViewSave = 0;
const saveSponsoredViews = () => { if (now() - lastViewSave > 60_000) { lastViewSave = now(); store.save(); } }; // view counts change on every explorer visit: save them once a minute at most
function matchScore(s, tokens) {
  const name = s.name.toLowerCase(), desc = (s.description || '').toLowerCase(), tags = s.tags || [];
  let total = 0;
  for (const t of tokens) {
    let sc = 0;
    if (tags.includes(t)) sc = 6;
    else if (tags.some((g) => g.includes(t))) sc = 4;
    if (name.startsWith(t)) sc = Math.max(sc, 5); else if (name.includes(t)) sc = Math.max(sc, 3);
    if (desc.includes(t)) sc = Math.max(sc, 1);
    if (!sc) return 0; // every word must match something
    total += sc;
  }
  return total;
}
app.get('/api/explore', auth, (req, res) => {
  const q = clip(req.query.q, 60).toLowerCase().replace(/^#/, '').trim();
  const tokens = q.split(/\s+/).filter(Boolean).slice(0, 6).map((t) => t.replace(/^#/, ''));
  const sort = ['popular', 'az', 'za'].includes(req.query.sort) ? req.query.sort : 'popular';
  const offset = Math.max(0, parseInt(req.query.offset, 10) || 0);
  let list = Object.values(db().servers).filter((s) => s.visibility === 'public' && !s.listingHold && !listing.listingProblem(s, BLOCKED_WORDS)) // (content that predates the checks is kept out too)
    .map((s) => ({ s, score: tokens.length ? matchScore(s, tokens) : 1, boost: boostsLib.levelOf(s, now()) })).filter((x) => x.score > 0);
  const byName = (a, b) => a.s.name.localeCompare(b.s.name, undefined, { sensitivity: 'base' });
  if (sort === 'az') list.sort(byName);
  else if (sort === 'za') list.sort((a, b) => byName(b, a));
  else list.sort((a, b) => b.score - a.score || b.boost - a.boost || humanCount(b.s) - humanCount(a.s) || byName(a, b)); // a boosted server comes before an equal match
  // sponsored servers (server/sponsored.js) lead in their own section; only people the feature is on for see them as such
  const sponsorIds = featureOn('sponsored-servers', req.user) ? new Set(sponsoredLib.holders(list.map((x) => x.s), now()).map((s) => s.id)) : new Set();
  const sponsoredNow = sponsoredLib.rotate(list.filter((x) => sponsorIds.has(x.s.id)), now());
  if (sponsoredNow.length && offset === 0) { sponsoredLib.noteViews(sponsoredNow.map((x) => x.s).filter((s) => s.ownerId !== req.user.id), now()); saveSponsoredViews(); }
  const boostedCount = list.filter((x) => x.boost > 0 && !sponsorIds.has(x.s.id)).length;
  const rest = list.filter((x) => !sponsorIds.has(x.s.id));
  list = [...sponsoredNow, ...rest.filter((x) => x.boost > 0), ...rest.filter((x) => !x.boost)]; // sponsored first, then boosted servers: the explorer shows each as its own section
  const page = list.slice(offset, offset + EXPLORE_PAGE).map(({ s, boost }) => ({
    code: s.inviteCode, serverId: s.id, name: s.name, iconImage: s.iconImage || null, bannerImage: s.bannerImage || null,
    theme: s.theme || null, memberCount: humanCount(s), description: s.description || '', tags: s.tags || [], mine: s.ownerId === req.user.id, boostLevel: boost,
    ...(sponsorIds.has(s.id) ? { sponsored: true } : {}),
  }));
  res.json({ servers: page, total: list.length, boosted: boostedCount, sponsored: sponsoredNow.length, next: offset + EXPLORE_PAGE < list.length ? offset + EXPLORE_PAGE : null });
});

// ----- server boosts (any member): spend credits to boost a server for 14 days (server/boosts.js) -----
const boostMember = (req, res) => {
  const s = db().servers[req.params.id];
  if (!s || !s.members.includes(req.user.id)) { res.status(404).json({ error: 'Not found' }); return null; }
  return s;
};
app.get('/api/servers/:id/boost', auth, (req, res) => {
  const s = boostMember(req, res);
  if (!s) return;
  res.json({ ...boostsLib.info(s, req.user.id, now()), balance: credits.acct(req.user).balance, free: boostsLib.freeState(req.user, freeBoostLevel(req.user), now()) });
});
app.post('/api/servers/:id/boost/free', auth, (req, res) => {
  const s = boostMember(req, res);
  if (!s) return;
  const level = freeBoostLevel(req.user);
  const r = boostsLib.buyFree(s, req.user, level, { now: now() });
  if (!r.ok) return res.status(r.status).json({ error: r.error, ...(r.code ? { code: r.code } : {}) });
  store.save();
  broadcastServer(s);
  res.json({ ...boostsLib.info(s, req.user.id, now()), balance: credits.acct(req.user).balance, free: boostsLib.freeState(req.user, level, now()) });
});
app.post('/api/servers/:id/boost', auth, (req, res) => {
  const s = boostMember(req, res);
  if (!s) return;
  const r = boostsLib.buy(s, req.user, Number(req.body?.level), credits.spend, { now: now() });
  if (!r.ok) return res.status(r.status).json({ error: r.error, ...(r.code ? { code: r.code } : {}) });
  store.save();
  const balance = credits.acct(req.user).balance;
  io.to('user:' + req.user.id).emit('credits:update', { balance, delta: -r.boost.credits, reason: 'boost' });
  broadcastServer(s); // everyone in the server sees the new level, and the booster tag, straight away
  res.json({ ...boostsLib.info(s, req.user.id, now()), balance, free: boostsLib.freeState(req.user, freeBoostLevel(req.user), now()) });
});

// ----- sponsored servers (owner): a paid, gold-labelled slot at the top of the explorer (server/sponsored.js) -----
const sponsorProblem = (s) => listing.listingProblem(s, BLOCKED_WORDS);
function sponsoredInfo(s, u) {
  const buying = credits.purchasesEnabled();
  return {
    plans: sponsoredLib.plansView(), slots: sponsoredLib.slots(Object.values(db().servers), now()), maxAheadDays: sponsoredLib.MAX_AHEAD_DAYS,
    current: sponsoredLib.ownerView(s, now()), fit: sponsoredLib.eligibility(s, sponsorProblem(s)),
    purchases: buying && paymentsOpen(u), paused: buying && !paymentsOpen(u), regions: buying ? regionsLib.publicInfo() : null,
  };
}
app.get('/api/servers/:id/sponsored', auth, needFeature('sponsored-servers'), (req, res) => {
  const s = ownerOf(req, res); if (!s) return;
  res.json({ sponsored: sponsoredInfo(s, req.user) });
});
const sponsorTries = new Map();
app.post('/api/servers/:id/sponsored/checkout', auth, needFeature('sponsored-servers'), switchOpen('payments'), ah(async (req, res) => {
  const s = ownerOf(req, res); if (!s) return;
  if (!credits.purchasesEnabled()) return res.status(503).json({ error: 'Buying is not set up on this server yet' });
  const t = Date.now(), tries = (sponsorTries.get(req.user.id) || []).filter((x) => t - x < 60_000);
  if (tries.length >= 5) return res.status(429).json({ error: 'Too many attempts, try again in a minute' });
  tries.push(t); sponsorTries.set(req.user.id, tries);
  const plan = sponsoredLib.planOf(req.body?.planId);
  if (!plan) return res.status(400).json({ error: 'Unknown plan' });
  const fit = sponsoredLib.canBuy(s, Object.values(db().servers), plan, now(), sponsorProblem(s));
  if (!fit.ok) return res.status(fit.status).json({ error: fit.error, code: fit.code });
  const origin = (process.env.PUBLIC_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
  try {
    res.json({ url: await sponsoredLib.createCheckout({ user: req.user, server: s, plan, origin, buyer: req.body, createSession: credits.createSession, tax: credits.STRIPE_TAX }) });
  } catch (e) {
    if (e.forBuyer) return res.status(400).json({ error: e.message });
    console.error(e.message);
    res.status(502).json({ error: 'Could not start checkout. Try again later.' });
  }
}));

app.patch('/api/servers/:id', auth, (req, res) => {
  const s = ownedServer(req, res);
  if (!s) return;
  const b = req.body || {};
  let newCode = null; // checked before anything is changed so a taken code cannot leave half a save behind
  if (b.inviteCode !== undefined) {
    const code = cleanInvite(b.inviteCode);
    if (code !== s.inviteCode) {
      const problem = inviteProblem(code, s.id);
      if (problem) return res.status(problem === 'That code is already taken' ? 409 : 400).json({ error: problem });
      newCode = code;
    }
  }
  if (b.name !== undefined) {
    const named = cleanName(b.name, 40, 'Server name');
    if (named.error) return res.status(400).json({ error: named.error });
    const name = named.value;
    if (!name) return res.status(400).json({ error: 'Name required' });
    const badServer = appropriate.problem(name, 'server');
    if (badServer) return res.status(400).json({ error: badServer });
    if (s.visibility === 'public') { const problem = listing.textProblem('name', name, BLOCKED_WORDS) || (listing.hasLink(name) ? 'A public server name cannot contain a link.' : null); if (problem) return res.status(400).json({ error: problem }); }
    s.name = name;
  }
  if (b.theme !== undefined) {
    const theme = cleanServerTheme(b.theme);
    if (theme === undefined) return res.status(400).json({ error: 'Invalid theme' });
    s.theme = theme;
  }
  if (b.tags !== undefined) {
    const tags = cleanTags(b.tags);
    if (typeof tags === 'string') return res.status(400).json({ error: tags });
    const bad = listing.textProblem('tags', tags, BLOCKED_WORDS);
    if (bad) return res.status(400).json({ error: bad });
    s.tags = tags;
  }
  if (newCode) s.inviteCode = newCode;
  if (db().users[s.ownerId]) settleNameWarning(db().users[s.ownerId]); // renaming a flagged server can end its owner's warning
  store.save();
  res.json({ server: broadcastServer(s, req.user.id) });
});

// ----- server tag (Manage server): the 4-character badge members can choose to wear (server/servertag.js) -----
// Everyone who wears it is told straight away, so a changed colour or text shows on their names without a reload.
function refreshTagWearers(s) {
  for (const id of s.members) {
    const m = db().users[id];
    if (!m || m.bot) continue;
    if (m.serverTag === s.id) emitUserUpdate(m); // they wear it: everyone who sees them hears about the new look
    else io.to('user:' + m.id).emit('user:update', { ...selfView(m), tagChoices: serverTagLib.choicesFor(m, db().servers) }); // everyone else: only their own devices, so their picker lists the new tag
  }
}
app.put('/api/servers/:id/tag', auth, (req, res) => {
  const s = ownedServer(req, res);
  if (!s) return;
  const t = serverTagLib.clean(req.body);
  if (t.error) return res.status(400).json({ error: t.error });
  if (t.value) {
    if (!serverTagLib.isPublic(s)) return res.status(400).json({ error: 'Only public servers can have a server tag. Make the server public first.' });
    const bad = appropriate.problem(t.value.text, 'serverTag');
    if (bad) return res.status(400).json({ error: bad });
    s.serverTag = t.value;
  } else delete s.serverTag;
  store.save();
  const view = broadcastServer(s, req.user.id);
  refreshTagWearers(s);
  res.json({ server: view });
});
app.delete('/api/servers/:id/tag', auth, (req, res) => {
  const s = ownedServer(req, res);
  if (!s) return;
  delete s.serverTag;
  store.save();
  const view = broadcastServer(s, req.user.id);
  refreshTagWearers(s); // they no longer show a tag (the check in wornView), and their own pickers drop it
  res.json({ server: view });
});

// A new (or removed) still picture also drops the animated copy of the old one, like setProfileImage does for people.
async function setServerImage(s, field, buf, viewer) {
  const old = s[field];
  const rule = Object.values(SERVER_IMAGE_RULES).find((r) => r.field === field);
  const oldAnim = rule ? s[rule.animField] : null;
  s[field] = buf ? await store.putImage(buf) : null;
  if (rule) delete s[rule.animField];
  await store.flush(); // the server must point at the new image before the old one is deleted
  await store.deleteImage(old);
  await store.deleteImage(oldAnim);
  return broadcastServer(s, viewer);
}

async function setServerAnim(s, rule, buf, viewer) {
  const old = s[rule.animField];
  if (buf) s[rule.animField] = await store.putImage(buf); else delete s[rule.animField];
  await store.flush();
  await store.deleteImage(old);
  return broadcastServer(s, viewer);
}

for (const [kind, rule] of Object.entries(SERVER_IMAGE_RULES)) {
  app.put(`/api/servers/:id/${kind}/animated`, auth, uploadLimiter, rawGif, ah(async (req, res) => {
    const s = ownedServer(req, res);
    if (!s) return;
    if (!s[rule.field]) return res.status(400).json({ error: 'Save the picture first, then add the animation' });
    let out;
    try { out = await animated.makeAnimated(req.body, rule.animSize, cropOf(req.query)); }
    catch (e) { return res.status(e.status || 400).json({ error: e.message }); }
    if (!out) return res.json({ server: serverView(s, req.user.id) }); // a GIF with one frame: the still picture is all there is
    res.json({ server: await setServerAnim(s, rule, out.buf, req.user.id) });
  }));
  app.delete(`/api/servers/:id/${kind}/animated`, auth, ah(async (req, res) => {
    const s = ownedServer(req, res);
    if (!s) return;
    res.json({ server: await setServerAnim(s, rule, null, req.user.id) });
  }));
}

for (const [kind, rule] of Object.entries(SERVER_IMAGE_RULES)) {
  app.put(`/api/servers/:id/${kind}`, auth, uploadLimiter, rawImage, ah(async (req, res) => {
    const s = ownedServer(req, res);
    if (!s) return;
    const buf = req.body;
    if (!Buffer.isBuffer(buf) || !buf.length) return res.status(400).json({ error: 'Choose a PNG, JPEG or WebP image' });
    const info = sniffImage(buf);
    if (!info) return res.status(400).json({ error: 'That file is not a valid PNG, JPEG or WebP image' });
    if (info.width > rule.maxDim || info.height > rule.maxDim) return res.status(400).json({ error: `Image is too large (max ${rule.maxDim}px per side)` });
    res.json({ server: await setServerImage(s, rule.field, buf, req.user.id) });
  }));
  app.delete(`/api/servers/:id/${kind}`, auth, ah(async (req, res) => {
    const s = ownedServer(req, res);
    if (!s) return;
    res.json({ server: await setServerImage(s, rule.field, null, req.user.id) });
  }));
}

// ----- messages -----
function findChannel(channelId) {
  for (const s of Object.values(db().servers)) {
    const c = s.channels.find((x) => x.id === channelId);
    if (c) return { server: s, channel: c };
  }
  return null;
}

// the channel, when this person is a member who may see it and holds `perm` there
function channelFor(channelId, uid, perm = 'viewChannel') {
  const f = findChannel(channelId);
  return f && f.server.members.includes(uid) && chanPerms.allows(f.server, f.channel, uid, perm) ? f : null;
}

// ---------- server notification settings, read positions, persisted unread / @ counts ----------
// Rules live in notifprefs.js (and are tested there). Per person: user.serverPrefs[serverId] (mute, level, ...),
// user.reads[channelId] (when they last read it) and user.readsFloor (accounts that existed before this feature start at "all read").
const serverPrefsOf = (u, sid) => (u && u.serverPrefs && Object.prototype.hasOwnProperty.call(u.serverPrefs, sid) ? u.serverPrefs[sid] : undefined);
const uidPrefs = (uid, sid) => serverPrefsOf(db().users[uid], sid);

// { 'c:<channelId>': { unread, mentions } } for the given servers, non-zero entries only. One pass over the messages.
function noteCounts(u, servers) {
  const t = now(), info = new Map();
  for (const s of servers) {
    const sp = serverPrefsOf(u, s.id);
    for (const c of s.channels) if (chanPerms.canView(s, c, u.id)) info.set(c.id, { sp, pos: np.readPosition(u, c.id, s.joinedAt?.[u.id]), msgs: [] });
  }
  const hidden = hiddenAuthors(u); // what people you blocked, or accounts waiting to be deleted, wrote is hidden, so it never counts as unread or as a mention
  for (const m of Object.values(db().messages)) {
    const i = info.get(m.channelId);
    if (i && m.createdAt > i.pos && !hidden(m.authorId)) i.msgs.push(m);
  }
  const out = {};
  for (const [cid, i] of info) {
    if (!i.msgs.length) continue;
    const c = np.countChannel(i.sp, cid, i.msgs, i.pos, u.id, t);
    if (c.unread || c.mentions) out['c:' + cid] = c;
  }
  return out;
}

// Leaving or being removed: drop your settings and read positions for that server.
function forgetNotes(u, s) {
  if (!u) return;
  if (u.serverPrefs) delete u.serverPrefs[s.id];
  if (u.reads) for (const c of s.channels) delete u.reads[c.id];
}

// Housekeeping on the way in: forget settings for servers you left, channels that are gone, and mutes that ended.
function tidyNotes(u) {
  const mine = new Map(myServers(u.id).map((s) => [s.id, s]));
  const chans = new Set([...mine.values()].flatMap((s) => s.channels.map((c) => c.id)));
  let changed = false;
  if (!u.readsFloor) { u.readsFloor = now(); changed = true; }
  if (u.serverPrefs) {
    for (const sid of Object.keys(u.serverPrefs)) if (!mine.has(sid)) { delete u.serverPrefs[sid]; changed = true; }
    for (const [sid, sp] of Object.entries(u.serverPrefs)) { // a deleted channel's setting
      for (const cid of Object.keys(sp.channels || {})) if (!chans.has(cid)) { delete sp.channels[cid]; changed = true; }
    }
    if (np.prune(u.serverPrefs, now())) changed = true;
  }
  if (u.reads) for (const cid of Object.keys(u.reads)) if (!chans.has(cid)) { delete u.reads[cid]; changed = true; }
  if (changed) store.save();
  return mine;
}

app.get('/api/notif-state', auth, (req, res) => {
  const u = req.user, mine = tidyNotes(u);
  res.json({ prefs: u.serverPrefs || {}, counts: noteCounts(u, [...mine.values()]), now: now() });
});

app.put('/api/servers/:id/notifprefs', auth, (req, res) => {
  const s = db().servers[req.params.id];
  if (!s || !s.members.includes(req.user.id)) return res.status(404).json({ error: 'Not found' });
  const clean = np.cleanServerPrefs(req.body, s.channels.map((c) => c.id), now());
  if (!clean) return res.status(400).json({ error: 'Bad notification settings' });
  const u = req.user;
  if (!u.serverPrefs) u.serverPrefs = {};
  if (Object.keys(clean).length) u.serverPrefs[s.id] = clean; else delete u.serverPrefs[s.id];
  store.save();
  const body = { serverId: s.id, prefs: clean, counts: noteCounts(u, [s]) };
  io.to('user:' + u.id).emit('notif:prefs', body); // your other devices follow
  res.json(body);
});

function setRead(u, channelId, at) {
  if (!u.reads) u.reads = {};
  const prev = Object.prototype.hasOwnProperty.call(u.reads, channelId) ? u.reads[channelId] : 0;
  const to = Math.max(prev, Math.min(Number.isFinite(at) ? at : now(), now()));
  if (to === prev && Object.prototype.hasOwnProperty.call(u.reads, channelId)) return prev;
  u.reads[channelId] = to;
  return to;
}

app.post('/api/channels/:id/read', auth, (req, res) => {
  const f = channelFor(req.params.id, req.user.id);
  if (!f) return res.status(404).json({ error: 'Not found' });
  const at = setRead(req.user, f.channel.id, Number(req.body?.at));
  store.save();
  io.to('user:' + req.user.id).emit('notif:read', { channelIds: [f.channel.id], at });
  res.json({ ok: true, at });
});

// Reply typed into a phone notification (client/public/sw.js): plain text only, in a text channel. Same rules as a normal send, minus things the
// service worker cannot provide (attachments, the typing proof for credits, per-socket flood control: this has its own limit instead).
const quickReplies = new security.RateWindow(10, 60_000);
app.post('/api/channels/:id/quick-reply', auth, (req, res) => {
  const f = channelFor(req.params.id, req.user.id);
  if (!f) return res.status(404).json({ error: 'Not found' });
  if (typeOf(f.channel) !== 'text') return res.status(400).json({ error: 'You can only reply in a text channel' });
  if (!chanPerms.allows(f.server, f.channel, req.user.id, 'sendMessages')) return res.status(403).json({ error: 'You do not have permission to post in this channel' });
  const content = clip(req.body?.content, maxChars(req.user)).trim();
  if (!content) return res.status(400).json({ error: 'Nothing to send' });
  if (stickersLib.idOf(content) || stickersLib.mixed(content)) return res.status(400).json({ error: 'Stickers can only be sent from the app' });
  if (!quickReplies.allow(req.user.id)) return res.status(429).json({ error: 'Slow down' });
  const replyTo = typeof req.body?.replyTo === 'string' ? db().messages[req.body.replyTo] : null;
  const ping = parseMentions(content, f.server, req.user.id, f.channel);
  const msg = {
    id: store.id(), channelId: f.channel.id, serverId: f.server.id, authorId: req.user.id, content, attachments: [],
    mentions: ping.mentions, everyone: ping.everyone,
    replyTo: replyTo && replyTo.channelId === f.channel.id ? replyTo.id : null,
    reactions: {}, createdAt: now(),
  };
  db().messages[msg.id] = msg;
  setRead(req.user, f.channel.id, now()); // answering it means you have seen it
  store.save();
  io.to('channel:' + f.channel.id).emit('message:new', msg);
  io.to('user:' + req.user.id).emit('notif:read', { channelIds: [f.channel.id], at: now() });
  pushChannelMessage(f, msg, 'text', req.user.id);
  res.json({ ok: true, id: msg.id });
  dispatchBots(f.server, 'message', { channel: f.channel, msg, author: req.user });
});

app.post('/api/servers/:id/read', auth, (req, res) => { // "Mark all as read"
  const s = db().servers[req.params.id];
  if (!s || !s.members.includes(req.user.id)) return res.status(404).json({ error: 'Not found' });
  const at = now();
  for (const c of s.channels) setRead(req.user, c.id, at);
  store.save();
  io.to('user:' + req.user.id).emit('notif:read', { channelIds: s.channels.map((c) => c.id), at });
  res.json({ ok: true, at });
});

// One page of a chat's history: see history.js.
const { historyPage } = require('./history');

app.get('/api/channels/:id/messages', auth, (req, res) => {
  const f = channelFor(req.params.id, req.user.id);
  if (!f) return res.status(403).json({ error: 'Forbidden' });
  const hidden = hiddenAuthors(req.user); // what people you blocked (or accounts waiting to be deleted) wrote in this server is not sent to you
  res.json(historyPage(store.messagesIn(f.channel.id).filter((m) => !hidden(m.authorId)), req.query));
});

// Pinned messages of a channel, newest pin first. A separate list because a pin can be older than the last 100 messages the history sends.
app.get('/api/channels/:id/pins', auth, (req, res) => {
  const f = channelFor(req.params.id, req.user.id);
  if (!f) return res.status(403).json({ error: 'Forbidden' });
  const hidden = hiddenAuthors(req.user);
  const pins = store.messagesIn(f.channel.id).filter((m) => m.pinnedAt && !hidden(m.authorId)).sort((a, b) => b.pinnedAt - a.pinnedAt);
  res.json({ messages: pins });
});

app.get('/api/dms', auth, (req, res) => {
  const me = req.user.id;
  const latest = new Map();
  for (const m of store.dmsOfUser(me)) {
    if (m.from !== me && m.to !== me) continue;
    const other = m.from === me ? m.to : m.from;
    if (!latest.has(other) || latest.get(other).createdAt < m.createdAt) latest.set(other, m);
  }
  // A conversation the person hid (user.hiddenDms[otherId] = when) stays out of the list until something newer than that arrives.
  const hidden = req.user.hiddenDms || {};
  const convos = [...latest.entries()].filter(([uid, last]) => !(hidden[uid] >= last.createdAt) && !hiddenAccount(uid)).sort((a, b) => b[1].createdAt - a[1].createdAt)
    .map(([uid, last]) => ({ user: publicUser(db().users[uid]), last })).filter((c) => c.user.id);
  res.json({ conversations: convos });
});

// "Close" a 1:1 conversation: it leaves the sidebar list on every device, nothing is deleted. It comes back by itself when a newer
// message arrives (the list above compares the time), or when the person opens it again (unhide below, called by the app).
const DM_HIDE_MAX = 1000; // oldest hides are forgotten past this, so the record cannot grow without limit
const dmHideTarget = (req, res) => {
  const other = req.params.userId;
  if (typeof other !== 'string' || !/^[0-9a-f]{16}$/.test(other) || other === req.user.id || !db().users[other]) { res.status(404).json({ error: 'Not found' }); return null; }
  return other;
};
app.post('/api/dms/:userId/hide', auth, (req, res) => {
  const other = dmHideTarget(req, res);
  if (!other) return;
  const at = now();
  const h = req.user.hiddenDms || (req.user.hiddenDms = {});
  h[other] = at;
  const ids = Object.keys(h);
  if (ids.length > DM_HIDE_MAX) for (const id of ids.sort((a, b) => h[a] - h[b]).slice(0, ids.length - DM_HIDE_MAX)) delete h[id];
  store.save();
  io.to('user:' + req.user.id).emit('dm:hidden', { userId: other, at }); // the person's other devices drop the row too
  res.json({ ok: true, at });
});
app.post('/api/dms/:userId/unhide', auth, (req, res) => {
  const other = dmHideTarget(req, res);
  if (!other) return;
  if (req.user.hiddenDms && req.user.hiddenDms[other] !== undefined) {
    delete req.user.hiddenDms[other];
    store.save();
    io.to('user:' + req.user.id).emit('dm:unhidden', { userId: other });
  }
  res.json({ ok: true });
});

app.get('/api/dms/:userId/messages', auth, (req, res) => {
  if (!db().users[req.params.userId] || hiddenAccount(req.params.userId)) return res.status(404).json({ error: 'Not found' });
  const key = convoKey(req.user.id, req.params.userId);
  res.json(historyPage(store.dmsInConvo(key), req.query));
});

// Finished calls with this person (who called, voice or video, how it ended, how long): the client weaves them into the chat by time.
app.get('/api/dms/:userId/calls', auth, (req, res) => {
  if (!db().users[req.params.userId] || hiddenAccount(req.params.userId)) return res.status(404).json({ error: 'Not found' });
  res.json({ calls: calllog.forConvo(db().calllog, convoKey(req.user.id, req.params.userId)) });
});

// Only the people the caller can see anyway: themselves, friends (and pending requests) and people who share a server.
// (This used to list every account, which also handed out every user id.)
app.get('/api/presence', auth, (req, res) => {
  const out = {};
  for (const id of [req.user.id, ...relatedUserIds(req.user.id)]) { const u = db().users[id]; if (u) out[id] = presenceOf(u); }
  res.json({ presence: out });
});

// ICE (STUN/TURN) servers for calls. This must be registered before the /api 404 handler below.
const ice = createIce({ warn: (m) => console.warn(m) });
// `relay` tells the client whether a TURN server is set up, so it can explain a failed call instead of just hanging up.
app.get('/api/call/config', auth, ah(async (req, res) => {
  const { iceServers, relay } = await ice.forUser(req.user.id);
  res.set('Cache-Control', 'no-store');
  res.json({ iceServers, relay });
}));
// Switch: payments. While a creator has Payments off (/admin > Switches), nobody but an admin can START a payment or open the Payments page. Only the starts are
// closed: confirming a checkout that is already paid for, the signed webhooks, monthly renewals and cancelling a plan keep working, so nobody is
// charged without being credited, or kept paying for a plan they cannot cancel. Registered before the routes below so it runs first.
app.post(['/api/credits/checkout', '/api/storage/subscribe'], switchOpen('payments'));
app.get('/api/payments', switchOpen('payments'));
const paymentsOpen = (u) => !switchClosed('payments', u);
// Credits (balance, quests, buying). Must be registered before the /api 404 handler below.
credits.register(app, {
  paymentsOpen, // Payments switch (above): the credits view says "paused" and turns the Buy buttons off while a creator has it off
  auth, ah, db, save: () => store.save(),
  notify: (uid, payload) => io.to('user:' + uid).emit('credits:update', payload),
  isCreator: (u) => isCreator(u),              // sees every badge in the shop, with its shop state, and may use the Halloween / Christmas test mode
  serverChanged: (s) => broadcastServer(s),    // an Advent calendar boost started on this server
  isPlus: (u) => hasPlusPerks(u),              // Plus and Premium pay more for messages and quests, and have the Plus-only quests
  rateOf: (u) => creditRate(u),                // the supporter rank's credit multiplier (Spark 1.1, Plus 1.5, Premium 1.75)
  featureOn: (id, u) => featureOn(id, u),      // feature releases: 'rewarded-ads' and 'sponsored-card' gate the sponsors on Quests and Shop
  userChanged: (u) => emitUserUpdate(u),       // an event badge was earned
  storageEvent: (ev) => storagePlan.handleEvent(ev, db(), now()),    // storage plan renewals / cancellations from Stripe's signed webhook
  storageChanged: (uid) => { if (storageApi) storageApi.push(uid); },
  sponsoredEvent: (ev) => sponsoredLib.handleEvent(ev, db(), now()), // a sponsored server's payment or refund from Stripe's signed webhook
});
// The chat types of Storage > Messages: 'channel' (any server channel but announcements), 'announcements', 'dm' and 'group'.
const MESSAGE_KINDS = ['channel', 'announcements', 'dm', 'group'];
// channel id -> { server, channel } for every channel, built once per call instead of searching the servers for each message
function channelIndex() {
  const m = new Map();
  for (const s of Object.values(db().servers)) for (const c of s.channels || []) m.set(c.id, { server: s, channel: c });
  return m;
}
const kindOfChannel = (f) => (f && typeOf(f.channel) === 'announcements' ? 'announcements' : 'channel');
const personName = (id) => { const u = db().users[id]; return u && !u.deleted ? (u.displayName || u.username || 'Someone') : 'Deleted account'; };

// Storage > Messages: every message this person wrote, newest first, as [id, createdAt, place] rows plus the places they point at
// ({ kind, name }), so the list stays small even for someone with tens of thousands of messages. DMs and groups are end-to-end encrypted, so a
// place is named by the people in it, never by its content (a group's name is encrypted too). At most MAX_LISTED rows go out; `total` and
// `counts` (per kind) always cover all of them, and deleting by kind removes all of them, listed or not.
const MAX_LISTED = 20000;
function listMyMessages(uid) {
  const places = [], placeAt = new Map(), rows = [], counts = { channel: 0, announcements: 0, dm: 0, group: 0 };
  const place = (key, make) => { if (!placeAt.has(key)) { placeAt.set(key, places.length); places.push(make()); } return placeAt.get(key); };
  const chans = channelIndex();
  for (const m of Object.values(db().messages)) {
    if (m.authorId !== uid) continue;
    const f = chans.get(m.channelId), kind = kindOfChannel(f);
    counts[kind]++;
    rows.push([m.id, m.createdAt || 0, place('c:' + m.channelId, () => ({ kind, name: f ? `${f.server.name} · #${f.channel.name}` : 'Deleted channel' }))]);
  }
  for (const m of Object.values(db().dms)) {
    if (m.from !== uid) continue;
    counts.dm++;
    rows.push([m.id, m.createdAt || 0, place('d:' + m.to, () => ({ kind: 'dm', name: m.to === uid ? 'Notes to yourself' : personName(m.to) }))]);
  }
  for (const m of groups.actions.listFrom(uid)) {
    counts.group++;
    rows.push([m.id, m.createdAt || 0, place('g:' + m.groupId, () => ({ kind: 'group', name: m.others.length ? m.others.map(personName).join(', ') : 'Group (just you)' }))]);
  }
  rows.sort((a, b) => b[1] - a[1]);
  return { total: rows.length, counts, places, rows: rows.slice(0, MAX_LISTED) };
}

// Storage > Clear messages: removes every message this person wrote (channels, DMs, groups) and the attachments those messages held.
// Other people's messages are never touched. Returns how many messages went. `before` (ms, optional): only messages older than that (Storage > Auto-remove).
// `kinds` (optional, some of MESSAGE_KINDS): only those chat types, for the type filter on Storage > Messages; left out, it is all of them.
function clearMyMessages(uid, before = Infinity, kinds = MESSAGE_KINDS) {
  const want = new Set(kinds);
  let count = 0;
  const fileIds = [];
  const chans = want.has('channel') || want.has('announcements') ? channelIndex() : null;
  if (chans) for (const m of Object.values(db().messages).filter((x) => x.authorId === uid && (x.createdAt || 0) < before && want.has(kindOfChannel(chans.get(x.channelId))))) {
    delete db().messages[m.id];
    fileIds.push(...(m.attachments || []).map((a) => a.id).filter(Boolean));
    io.to('channel:' + m.channelId).emit('message:deleted', { kind: 'channel', messageId: m.id, channelId: m.channelId });
    count++;
  }
  if (want.has('dm')) for (const m of Object.values(db().dms).filter((x) => x.from === uid && (x.createdAt || 0) < before)) {
    delete db().dms[m.id];
    fileIds.push(...(m.files || []));
    io.to('user:' + m.from).to('user:' + m.to).emit('message:deleted', { kind: 'dm', messageId: m.id, convo: m.convo, from: m.from, to: m.to });
    count++;
  }
  if (want.has('group')) {
    const g = groups.actions.clearFrom(uid, before);
    count += g.count; fileIds.push(...g.files);
  }
  store.save();
  if (fileIds.length) store.deleteFiles(fileIds).then((gone) => { if (gone.length) flagGone(gone); }).catch((e) => console.error(e));
  return count;
}
// Free storage budget: the free people's own limit, worked out every 6 hours from how many people pay (server/storage-budget.js).
// Dry run (only logged) unless FREE_STORAGE_CAP=1 is set: by default free people have no limit. Nothing is deleted when someone is over it: they just cannot add attachments.
const storageBudget = storageBudgetLib.create({
  store, db,
  isSubscriber: (u, t) => storagePlan.isSubscriber(u, t),
  isLifetime: (u) => storagePlan.hasLifetime(u),
  fixedMB: process.env.FREE_LIMIT_MB === undefined || process.env.FREE_LIMIT_MB === '' ? 500 : Number(process.env.FREE_LIMIT_MB) || 0, // every free person gets this flat limit (500 MB); FREE_LIMIT_MB=0 goes back to the dynamic one (350 MB down)
  getMeta: (k) => store.getMeta(k), setMeta: (k, v) => store.setMeta(k, v),
  log: console,
});
// Storage plan (10 GB, monthly): usage, cleanup list, Stripe subscription. Registered here so /api/files can push usage updates.
storageApi = storagePlan.register(app, {
  auth, ah, db, save: () => store.save(), store, freeBudget: storageBudget,
  paymentsOpen, // Payments switch: the storage view says "paused" and turns Get storage off while a creator has it off (renewals and cancelling still work)
  notify: (uid, v) => io.to('user:' + uid).emit('storage:update', v),
  userChanged: (uid) => { const u = db().users[uid]; if (u) emitUserUpdate(u); }, // the Plus badge on their profile turned on or off
  filesGone: (ids) => flagGone(ids),
  clearMessages: (uid, before, kinds) => clearMyMessages(uid, before, kinds), // Storage > Clear messages (all, or some chat types) and Auto-remove (only the older ones)
  listMessages: (uid) => listMyMessages(uid), // Storage > Messages: the list of your own messages
  messageKinds: MESSAGE_KINDS,
  fileLabels: () => {
    const m = new Map();
    for (const msg of Object.values(store.db.messages)) for (const a of msg.attachments || []) if (a.id) m.set(a.id, { name: a.name, type: a.type, where: 'channel' });
    for (const dm of Object.values(store.db.dms)) for (const id of dm.files || []) if (!m.has(id)) m.set(id, { where: 'dm' });
    for (const id of groups.referencedFiles()) if (!m.has(id)) m.set(id, { where: 'group' });
    return m;
  },
});
// The /payments page: what this person paid. Credit packs come from db().payments (written when a payment clears), storage payments from
// user.storagePayments (server/storage.js), and the credits ledger adds shop purchases and refunds. Only ever the signed-in person's own.
app.get('/api/payments', auth, (req, res) => {
  const u = req.user;
  const packs = Object.values(db().payments || {}).filter((p) => p && p.userId === u.id)
    .map((p) => p.kind === 'sponsored'
      ? { kind: 'sponsored', at: p.createdAt, cents: p.cents, currency: p.currency || 'usd', days: p.days, serverName: db().servers[p.serverId]?.name || '', reversed: !!p.reversed } // a sponsored server (server/sponsored.js)
      : { kind: 'credits', at: p.createdAt, cents: p.cents, currency: p.currency || 'usd', credits: p.credits, reversed: !!p.reversed });
  const storage = (Array.isArray(u.storagePayments) ? u.storagePayments : [])
    .map((p) => ({ kind: 'storage', at: p.at, cents: p.cents, currency: p.currency || 'usd', renewal: !!p.renewal, plan: p.plan || 'plus' }));
  const ledger = ((u.credits && u.credits.ledger) || []).map((l) => ({ t: l.t, amount: l.amount, reason: l.reason, note: l.note || null, n: l.n || null }));
  res.json({ currency: storagePlan.PLAN.currency, payments: [...packs, ...storage].sort((a, b) => b.at - a.at), ledger });
});
// ----- push notifications (installed mobile app / browsers while Aduna is closed) -----
// Keys are generated once and kept in the database (see db.js). The service worker (client/public/sw.js) shows the notification.
let vapidReady = false;
const fcm = createFcm({ raw: process.env.FCM_SERVICE_ACCOUNT, origin: security.siteOrigin({ protocol: 'https', host: 'aduna.dpdns.org' }) }); // Android app (Firebase). Off unless FCM_SERVICE_ACCOUNT is set.
const push = createPush({
  users: () => db().users,
  onError: (e) => console.error('push send failed:', e && e.statusCode, String((e && (e.body || e.message)) || e).slice(0, 200)),
  save: () => store.save(),
  // devices that signed out but still get status notices, kept in the notices collection next to the posted notice
  loose: () => { const n = db().notices; if (!n.devices || !Array.isArray(n.devices.list)) n.devices = { list: [] }; return n.devices.list; },
  get enabled() { return !!store.vapid && process.env.PUSH !== 'off'; },
  get publicKey() { return store.vapid?.publicKey; },
  sender: (sub, body, opts) => {
    if (sub.fcm) return fcm.send(sub.fcm, body, { ...opts, callUi: !!sub.callUi, cardUi: !!sub.cardUi }); // an Android app device
    if (!vapidReady) {
      webpush.setVapidDetails(process.env.VAPID_SUBJECT || (/^https:/.test(process.env.PUBLIC_URL || '') ? process.env.PUBLIC_URL : 'https://aduna.dpdns.org'), store.vapid.publicKey, store.vapid.privateKey);
      vapidReady = true;
    }
    return webpush.sendNotification(sub, body, opts);
  },
});
const pushSafe = (uid, kind, payload) => { push.send(uid, kind, payload).catch((e) => console.error('push failed:', e.message)); };
const cancelRing = (uid, callId) => { push.cancelCall(uid, callId).catch((e) => console.error('call cancel push failed:', e.message)); };
// The Decline button on a phone's ringing screen works with the app closed, so it cannot be signed in: it carries this signature instead,
// made for one call and one person, which only the server can produce.
const declineTokenFor = (callId, uid) => crypto.createHmac('sha256', String(SECRET)).update(`call-decline:${callId}:${uid}`).digest('hex').slice(0, 32);

app.get('/api/push/key', auth, (_req, res) => res.json({ enabled: push.enabled, publicKey: push.publicKey, fcm: fcm.enabled }));
app.post('/api/push/subscribe', auth, (req, res) => {
  if (!push.enabled) return res.status(503).json({ error: 'Push notifications are off on this server' });
  if (!push.add(req.user, req.body?.subscription, req.headers['user-agent'])) return res.status(400).json({ error: 'Bad subscription' });
  res.json({ ok: true });
});
// The Android app registers its Firebase token here (Web Push is not available inside an Android WebView).
app.post('/api/push/fcm', auth, (req, res) => {
  if (!push.enabled || !fcm.enabled) return res.status(503).json({ error: 'Android push is not set up on this server' });
  if (!push.addFcm(req.user, req.body?.token, req.headers['user-agent'], { callUi: req.body?.callUi === true, cardUi: req.body?.cardUi === true })) return res.status(400).json({ error: 'Bad token' });
  res.json({ ok: true });
});
// The Decline button on the Android ringing screen. Not signed in (the app may be closed), so it is proved by the signature the server put
// in the push for this call and this person. Declining is all it can do.
app.post('/api/call/decline-push', (req, res) => {
  const callId = str(req.body?.callId), tok = str(req.body?.token);
  const c = calls.get(callId);
  if (!c || c.state !== 'ringing') return res.json({ ok: true }); // already over: nothing to do
  const want = Buffer.from(declineTokenFor(c.id, c.b)), got = Buffer.from(tok);
  if (want.length !== got.length || !crypto.timingSafeEqual(want, got)) return res.status(403).json({ error: 'Not allowed' });
  io.to('user:' + c.b).emit('call:handled', { callId: c.id }); // stop ringing on the person's other devices
  endCall(c, 'declined');
  res.json({ ok: true });
});
const pushTestAt = new Map(); // user id -> last test time (a test is one request per 5 s)
app.post('/api/push/test', auth, async (req, res) => {
  const t = Date.now();
  if (t - (pushTestAt.get(req.user.id) || 0) < 5000) return res.status(429).json({ error: 'Wait a few seconds between tests' });
  pushTestAt.set(req.user.id, t);
  try { res.json(await push.test(req.user.id)); } catch (e) { res.status(500).json({ error: 'Test failed' }); }
});
app.post('/api/push/unsubscribe', auth, (req, res) => {
  if (typeof req.body?.endpoint === 'string') push.remove(req.user, req.body.endpoint, req.body.keepStatus === true); // keepStatus: logging out, the device still gets status notices
  res.json({ ok: true });
});
// Which kinds of notification this account gets (on every device).
app.put('/api/me/notifications', auth, (req, res) => {
  req.user.notifPrefs = cleanPrefs(req.body, req.user.notifPrefs);
  // "Show message text in notifications": a separate switch, default on. Friends' apps read it (publicUser.dmPreview) before they send a DM preview.
  const prevPreview = req.user.dmPreview !== false;
  if (typeof req.body?.dmPreview === 'boolean') req.user.dmPreview = req.body.dmPreview;
  store.save();
  if ((req.user.dmPreview !== false) !== prevPreview) emitUserUpdate(req.user);
  res.json({ notifPrefs: req.user.notifPrefs, dmPreview: req.user.dmPreview !== false });
});
// "Playing ..." on the profile (server/activity.js). PUT { name, source: 'auto' | 'manual' } sets or refreshes the game; { name: null, source } clears it.
// The desktop app reports a detected game ('auto') about once a minute; Settings > Activity types one ('manual'). While the person has
// "Show what I'm playing" off, nothing is stored or shown and this answers { activity: null, off: true }.
const activityHits = new security.RateWindow(60, 60_000); // changes and refreshes per person per minute
app.put('/api/me/activity', auth, (req, res) => {
  const u = req.user;
  if (u.showActivity === false) return res.json({ activity: null, off: true });
  if (!activityHits.allow(u.id)) return res.status(429).json({ error: 'Too many changes. Try again in a minute.' });
  const source = req.body?.source;
  if (req.body?.name === null || req.body?.name === '') { // clear: the desktop app may only clear what it reported itself
    if (source !== undefined && source !== 'auto' && source !== 'manual') return res.status(400).json({ error: 'Unknown source' });
    if (activityLib.clear(activities, u.id, source)) emitUserUpdate(u);
    return res.json({ activity: activityOf(u) });
  }
  const r = activityLib.set(activities, u.id, req.body?.name, source, now(), BLOCKED_WORDS);
  if (r.error) return res.status(r.wait ? 429 : 400).json({ error: r.error });
  if (r.changed) emitUserUpdate(u);
  res.json({ activity: activityOf(u) });
});
// Encrypted group chats and group calls (server/groups.js). Must be registered before the /api 404 handler below.
const groups = groupsLib.create({
  get io() { return io; }, store, db, now, ah, auth, publicUser, areFriends, pushSafe, isOnline,
  maxCipher: (uid) => maxCipher(db().users[uid]), // Aduna Plus may send longer messages (server/msglimits.js)
  imgPath: (id) => imgPath(id),
});
groups.register(app);

// Posts (server/posts.js, server/postroutes.js): behind the 'social-posts' feature release. Must be registered before the /api 404 handler below.
const postApi = postRoutes.create({
  store, db, now, ah, auth, needFeature, publicUser, blockedEither, isAdmin, isCreator, isOwner, appropriate, safetyHeader,
  shop: shopLib, mediacheck, linkDomains: () => linkBlockDomains(), storagePlan, storageBudget,
});
postApi.register(app);
// ----- yearly recap (what is counted, the counters and the files: recap.js) -----
// On 25 December at 00:00 Vancouver time the year is built from the database and saved as small files on the VM, outside the database (it stays open through March).
// Everyone sees the global recap and their own; nobody sees anyone else's. A creator can build one from live data to try it in /admin > Recap, as themselves
// or as any account (nothing is saved).
const RECAP_DIR = process.env.RECAP_DIR || path.join(__dirname, '..', 'data', 'recaps');
const recapData = () => {
  const d = db();
  return { users: d.users, messages: d.messages, dms: d.dms, gmsgs: d.gmsgs, calllog: d.calllog, friendships: d.friendships, servers: d.servers, posts: d.posts, wordle: d.wordle, contexto: d.contexto, puzzle: d.puzzle };
};
// the servers the recap may name are the ones the public explorer shows, and never the official Aduna server
// `year` is the year being built: with it the running totals for that year (and for all time) go in, so what was deleted still counts (recap-ledger.js)
const recapOptions = (year) => ({
  skipServer: defaultServer()?.id, listed: (s) => s.visibility === 'public' && !s.listingHold && !listing.listingProblem(s, BLOCKED_WORDS),
  ...(recapCount.enabled && Number.isInteger(year) ? { ledger: recapCount.forBuild(year) } : {}),
});

// ----- the running totals (recap-ledger.js) -----
// One small record in the meta table holds everybody's numbers per year and for all time (never reset); each person's own numbers for a year sit in
// u.recap[year]. The first start with this in place adds what is in the database right now, then everything is counted as it happens (db.js tells it
// about every new message; the other hooks are next to the code that makes the like, the call, the friendship ...). Off in the tests, which count by hand.
async function saveRecapTotals() {
  if (!recapCount.dirty) return;
  const json = recapCount.dump();
  recapCount.clean();
  try { await store.setMeta(recapLedger.META_KEY, json); }
  catch (e) { recapCount.markDirty(); console.error('Recap totals not saved (will retry):', e.message); }
}
async function startRecapLedger() {
  recapCount.attach({ users: () => db().users });
  let loaded = false;
  try { loaded = recapCount.load(await store.getMeta(recapLedger.META_KEY)); } catch (e) { console.error('Recap totals could not be read:', e.message); }
  if (!loaded) {
    recapCount.seed(db(), now()); // first time (or the record was lost): what people have right now, each thing under the year it was made
    store.save();
    console.log('Recap totals started from what is in the database now');
  }
  await saveRecapTotals();
  recapCount.enable();
  store.setCreateHook((table, rec) => recapCount.recordCreated(table, rec));
  store.closeHooks.add(saveRecapTotals);
  setInterval(() => { saveRecapTotals().catch(() => {}); }, 5000).unref();
}
app.get('/api/admin/recap/totals', auth, adminOnly, (_req, res) => res.json(recapCount.totals())); // everyone, per year and for all time
function recapSweep() {
  const year = recap.dueYear(RECAP_DIR, now());
  if (!year) return null;
  const built = recap.buildAll(recapData(), year, Math.random, recapOptions(year));
  recap.write(RECAP_DIR, year, built);
  return { year, people: Object.keys(built.users).length };
}
app.get('/api/recap', auth, (req, res) => {
  const year = recap.latestYear(RECAP_DIR, now());
  if (!year) return res.json({ year: null });
  res.json({ year, global: recap.read(RECAP_DIR, year), mine: recap.read(RECAP_DIR, year, req.user.id) });
});
app.post('/api/admin/recap/test', auth, adminOnly, (req, res) => { // the Recap tab on /admin
  const thisYear = new Date(now()).getUTCFullYear(), year = req.body?.year === undefined ? thisYear : req.body.year;
  if (!Number.isInteger(year) || year < 2024 || year > thisYear) return res.status(400).json({ error: 'Pick a year from 2024 to this one' });
  const asId = req.body?.userId === undefined || req.body.userId === null || req.body.userId === '' ? req.user.id : req.body.userId; // an admin can try it as another person
  const as = typeof asId === 'string' ? db().users[asId] : null;
  if (!as || as.deleted) return res.status(404).json({ error: 'No such account' });
  const built = recap.buildAll(recapData(), year, Math.random, recapOptions(year));
  res.json({ year, global: built.global, mine: built.users[as.id] || null, user: as.id === req.user.id ? undefined : publicUser(as) });
});

// The recap popup. A test one is built from live data when its time comes, for that person only, and the recap itself is not saved.
app.get('/api/recap/popup', auth, (req, res) => {
  const u = db().users[req.user.id];
  const ready = recap.latestYear(RECAP_DIR, now());
  const due = recap.popupFor(u, ready, (y) => recap.read(RECAP_DIR, y, u.id) !== null, now());
  if (!due) return res.json({ popup: null });
  if (!due.test) return res.json({ popup: { ...due, global: recap.read(RECAP_DIR, due.year), mine: recap.read(RECAP_DIR, due.year, u.id) } });
  const built = recap.buildAll(recapData(), due.year, Math.random, recapOptions(due.year));
  res.json({ popup: { ...due, global: built.global, mine: built.users[u.id] || null } });
});
app.post('/api/recap/popup/seen', auth, (req, res) => {
  if (recap.popupSeen(db().users[req.user.id], req.body || {}, now())) store.save();
  res.json({ ok: true });
});
const recapTests = () => Object.values(db().users)
  .filter((u) => u.recapTest && !u.deleted)
  .sort((a, b) => b.recapTest.at - a.recapTest.at)
  .map((u) => ({ user: publicUser(u), year: u.recapTest.year, at: u.recapTest.at, seenAt: u.recapTest.seenAt }));
app.get('/api/admin/recap/popup-tests', auth, adminOnly, (_req, res) => res.json({ tests: recapTests() }));
app.post('/api/admin/recap/popup-tests', auth, adminOnly, (req, res) => {
  const t = now(), thisYear = new Date(t).getUTCFullYear(), { userIds, year, at } = req.body || {};
  if (!Number.isInteger(year) || year < 2024 || year > thisYear) return res.status(400).json({ error: 'Pick a year from 2024 to this one' });
  const ids = Array.isArray(userIds) ? [...new Set(userIds)] : [];
  if (!ids.length || ids.length > recap.TEST_MAX_PEOPLE) return res.status(400).json({ error: `Pick 1 to ${recap.TEST_MAX_PEOPLE} people` });
  const people = ids.map((id) => (typeof id === 'string' && Object.prototype.hasOwnProperty.call(db().users, id) ? db().users[id] : null));
  if (people.some((u) => !u || u.deleted || u.bot)) return res.status(404).json({ error: 'No such account' });
  if (at !== undefined && at !== null && !(Number.isFinite(at) && at <= t + recap.TEST_MAX_AHEAD_MS)) return res.status(400).json({ error: 'Pick a time within a year from now' });
  const when = Number.isFinite(at) && at > t ? Math.floor(at) : t;
  for (const u of people) recap.setTest(u, year, when, req.user.id);
  store.save();
  adminLogAdd(req.user, 'recap popup test', ids.join(','), `${year} for ${people.map((u) => u.username).join(', ')}`);
  res.json({ tests: recapTests() });
});
app.delete('/api/admin/recap/popup-tests/:id', auth, adminOnly, (req, res) => {
  const u = Object.prototype.hasOwnProperty.call(db().users, req.params.id) ? db().users[req.params.id] : null;
  if (!u || !u.recapTest) return res.status(404).json({ error: 'Nothing lined up for that account' });
  delete u.recapTest;
  store.save();
  res.json({ tests: recapTests() });
});

app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found' }));

// JSON errors instead of Express's default HTML page (oversized uploads, malformed JSON, ...)
app.use((err, req, res, _next) => {
  if (err.code === 'MEDIA_REFUSED') return res.status(422).json({ error: err.message, code: 'media_refused' });
  if (err.type === 'entity.too.large') {
    if (req.path.startsWith('/api/emoji')) return res.status(413).json({ error: 'Emoji is too large (max 256 KB)' });
    if (req.is('json')) return res.status(413).json({ error: 'That is too much text to send in one request' }); // a field far over its limit is not a file
    if (req.path.startsWith('/api/files')) return res.status(413).json({ error: `File is too large for this server (max ${Math.round(MAX_FILE / 1024 ** 2)} MB)` });
    return res.status(413).json({ error: 'File is too large (max 1 MB for profile pictures)' }); // the other upload routes name their own limits first
  }
  if (err.code === 'STORAGE_FULL') return res.status(507).json({ error: 'Uploads are paused: the storage limit has been reached. Try again later.' });
  if (err.status && err.status < 500) return res.status(err.status).json({ error: 'Bad request' });
  console.error(err);
  res.status(500).json({ error: 'Server error' });
});

// ----- the device cookie on the first page load -----
// A browser that has none is given one when it first opens a page (it asks for HTML), so the cookie is there before anyone signs up or signs in.
// Sign-up and sign-in then read it (see noteDevice) and keep only its hash on the account. It is the same cookie sign-up has always handed out:
// httpOnly, 2 years, nothing in it but a random value. Assets, the update feeds, the API and live connections never get one.
app.use((req, res, next) => {
  if ((req.method === 'GET' || req.method === 'HEAD') && /\btext\/html\b/i.test(req.headers.accept || '') && !/^\/(?:api|socket\.io|assets|updates)(?:\/|$)/.test(req.path)
    && !security.readDeviceCookie(req.headers, secureReq(req))) {
    res.append('Set-Cookie', security.deviceCookie(security.newDeviceToken(), { secure: secureReq(req) }));
  }
  next();
});

// ----- static client -----
const dist = path.join(__dirname, '..', 'client', 'dist');
if (fs.existsSync(dist)) {
  // The site's own address, aduna.dpdns.org, is the app. A browser that is not signed in is sent to /home (the public page) instead.
  // /app was the app's old address and still works: it goes to "/" with its query kept (older bookmarks, push notification links and Stripe's return all use it).
  // /login and /register are the app too: the page starts on that screen (the generic route at the end serves it).
  const landing = path.join(dist, 'landing.html');
  const hasLanding = fs.existsSync(landing);
  // The desktop app (Electron) and the Android app open the site's own address. Signed out, they go to the sign-in screen, never to the public page.
  // Older installed copies still ask for /app, which lands here through the redirect above.
  const inAppWindow = (req) => /\bElectron\/|AdunaAndroid/.test(String(req.headers['user-agent'] || ''));
  const queryOf = (req) => { const i = req.originalUrl.indexOf('?'); return i < 0 ? '' : req.originalUrl.slice(i); };
  if (hasLanding) app.get('/home', (_req, res) => res.sendFile(landing));
  app.get(/^\/app\/?$/, (req, res) => res.redirect(302, '/' + queryOf(req)));
  app.get('/', (req, res) => {
    res.vary('Cookie'); res.vary('User-Agent'); // the same address answers differently for a signed-in person and a signed-out one
    const signedIn = !!userFromToken(security.readSessionCookie(req.headers, secureReq(req)));
    // Only a plain visit is sent away. Anything with a query (Google's return, a notification link, Stripe's return) goes into the app, which sorts it out.
    if (hasLanding && !signedIn && !queryOf(req)) return res.set('Cache-Control', 'no-store').redirect(302, inAppWindow(req) ? '/login' : '/home');
    res.sendFile(path.join(dist, 'index.html'));
  });
  // /admin is for admins only: anyone else (signed out, or signed in without the role) goes to the home page before any of the page loads.
  // The page checks again through /api/admin/me, and every admin route refuses non-admins on its own.
  app.get(/^\/admin\/?$/, (req, res, next) => {
    const me = userFromToken(security.readSessionCookie(req.headers, secureReq(req)));
    if (!canReview(me) || needsVerify(me)) return res.redirect(302, '/');
    res.set('Cache-Control', 'no-store');
    next();
  });
  // /payments, /affiliate, /dev, /art and /posts (a feed, one post: /posts/<id>, or one person's profile: /posts?user=<id>) need a signed-in person; anyone else goes to the app's sign-in first.
  app.get(/^\/(?:payments|affiliate|dev|art|posts(?:\/[A-Za-z0-9_-]{1,64})?)\/?$/, (req, res, next) => {
    const me = userFromToken(security.readSessionCookie(req.headers, secureReq(req)));
    if (!me || needsVerify(me)) return res.redirect(302, '/login');
    res.set('Cache-Control', 'no-store');
    next();
  });
  // Windows installer. By default it is served from this site (client/public/updates/). If DOWNLOAD_BASE_URL is set (the public
  // address of a separate, public Cloudflare R2 bucket), /download and the auto-update feed point there instead, so the
  // 80 MB file never touches this server. The file name always comes from updates/latest.yml, so the link never goes stale.
  const DL_BASE = String(process.env.DOWNLOAD_BASE_URL || '').trim().replace(/\/+$/, '');
  const readFeed = () => { try { return fs.readFileSync(path.join(dist, 'updates', 'latest.yml'), 'utf8'); } catch { return null; } };
  app.get('/terms', (_req, res) => res.sendFile(path.join(dist, 'terms.html')));
  app.get('/download', (_req, res) => res.sendFile(path.join(dist, 'download.html'))); // instructions page; it starts the download
  app.get('/download/file', (_req, res) => {
    const file = ((readFeed() || '').match(/^path:\s*(\S+)\s*$/m) || [])[1];
    if (file && /^[\w.\-]+\.exe$/.test(file) && (DL_BASE || fs.existsSync(path.join(dist, 'updates', file)))) return res.redirect(302, (DL_BASE ? DL_BASE + '/' : '/updates/') + file);
    res.redirect(302, '/');
  });
  // Android app (Aduna.apk). Put the built APK in client/public/updates/ (or in the DOWNLOAD_BASE_URL bucket) under this exact name.
  app.get('/download/android', (_req, res) => {
    if (DL_BASE || fs.existsSync(path.join(dist, 'updates', 'Aduna.apk'))) return res.redirect(302, (DL_BASE ? DL_BASE + '/' : '/updates/') + 'Aduna.apk');
    res.redirect(302, '/');
  });
  // The desktop app's update feed. With DOWNLOAD_BASE_URL set, the file addresses inside it are rewritten to point at R2.
  app.get('/updates/latest.yml', (_req, res) => {
    let yml = readFeed();
    if (yml === null) return res.status(404).type('text/plain').send('No update available');
    if (DL_BASE) yml = yml.replace(/^(\s*-\s*url:\s*)(?!https?:\/\/)(\S+)\s*$/gm, (_m, pre, f) => pre + DL_BASE + '/' + f);
    res.set('Cache-Control', 'no-cache').type('text/yaml').send(yml);
  });
  app.get(/^\/updates\/[\w.-]+\.apk$/i, (req, res) => { // the APK, with its real type; a missing one is a 404, never the app's home page
    const f = path.join(dist, 'updates', path.basename(req.path));
    if (!fs.existsSync(f)) return res.status(404).type('text/plain').send('Not found');
    res.set('Cache-Control', 'no-cache').type('application/vnd.android.package-archive').sendFile(f);
  });
  app.use(express.static(dist, {
    index: false,
    setHeaders: (res, file) => { // Vite puts a hash of the content in the name of everything under assets/, so a browser never needs to ask again; the rest is checked with its ETag as before
      const top = path.relative(dist, file).split(path.sep)[0];
      if (top === 'assets') res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      else if (['fonts', 'sounds', 'icons', 'deco', 'badges', 'tossface'].includes(top)) res.setHeader('Cache-Control', 'public, max-age=86400');
    },
  }));
  app.use('/updates', (_req, res) => res.status(404).type('text/plain').send('Not found')); // anything else under /updates that is not a file
  app.get(/^\/(?!api|socket\.io).*/, (_req, res) => res.sendFile(path.join(dist, 'index.html')));
}

// ---------- sockets ----------
const httpServer = http.createServer(app);
// A browser always sends Origin on a WebSocket handshake: another site cannot open a connection with the visitor's cookie.
const io = new Server(httpServer, { cors: { origin: false }, allowRequest: (req, cb) => cb(null, security.originAllowed(req.headers.origin, String(req.headers.host || '').toLowerCase())) });

const userSockets = (uid) => [...io.sockets.sockets.values()].filter((s) => s.data.uid === uid);

function joinRooms(uid) {
  for (const sock of userSockets(uid)) {
    sock.join('user:' + uid);
    for (const s of myServers(uid)) {
      sock.join('server:' + s.id);
      joinChannelRooms(sock, s);
    }
  }
}

// A socket sits in a channel's room only while its user may see the channel.
function joinChannelRooms(sock, s) {
  for (const c of s.channels) {
    const room = 'channel:' + c.id;
    if (!chanPerms.canView(s, c, sock.data.uid)) { sock.leave(room); continue; }
    if (!sock.rooms.has(room) && voice.has(c.id)) sock.emit('voice:state', { channelId: c.id, users: voiceUsers(c.id) });
    sock.join(room);
  }
}

function syncAccess(s) {
  for (const sock of io.sockets.sockets.values()) if (s.members.includes(sock.data.uid)) joinChannelRooms(sock, s);
  for (const c of s.channels) {
    const room = voice.get(c.id);
    if (!room) continue;
    const out = [...room].filter(([uid]) => !chanPerms.allows(s, c, uid, 'connect'));
    if (!out.length) continue;
    for (const [uid, sid] of out) { room.delete(uid); io.to(sid).emit('voice:kicked', { channelId: c.id }); }
    for (const [uid] of out) for (const peer of room.values()) io.to(peer).emit('voice:left', { channelId: c.id, userId: uid });
    if (!room.size) voice.delete(c.id);
    voiceBroadcast(c.id);
  }
}

// ----- who hears about whom -----
// Presence and profile changes go to the person's audience only: themselves, their friends (pending requests count), and everyone who
// shares a server with them. They used to go to every connected user.
const presenceOf = (u) => (u.bot ? 'online' : isOnline(u.id) && u.status !== 'invisible' ? u.status : 'offline'); // a bot is always there (while it is installed)
function relatedUserIds(uid) {
  const out = new Set();
  for (const f of Object.values(db().friendships)) { if (f.from === uid) out.add(f.to); else if (f.to === uid) out.add(f.from); }
  for (const sv of myServers(uid)) for (const m of sv.members) out.add(m);
  for (const m of groups.memberIdsOf(uid)) out.add(m); // people in a group chat with you see your presence and profile changes
  out.delete(uid);
  return out;
}
function toAudience(uid) { // a socket.io broadcast operator for that audience (a socket in several of the rooms still gets one copy)
  let b = io.to('user:' + uid);
  for (const sv of myServers(uid)) b = b.to('server:' + sv.id);
  for (const id of relatedUserIds(uid)) b = b.to('user:' + id);
  return b;
}
function broadcastPresence(uid) {
  const u = db().users[uid];
  if (!u) return;
  toAudience(uid).emit('presence', { userId: uid, status: presenceOf(u) });
}
// The audience sees the public profile (Invisible shows as offline); the person's own devices get the real status.
function emitUserUpdate(u) {
  toAudience(u.id).except('user:' + u.id).emit('user:update', publicUser(u));
  io.to('user:' + u.id).emit('user:update', { ...selfView(u), ownedBadges: ownedBadgeViews(u), ownedFrames: ownedFrameViews(u), tagChoices: serverTagLib.choicesFor(u, db().servers), showActivity: u.showActivity !== false, nameWarning: nameWarningView(u), modState: moderation.view(u, now()), canReview: canReview(u), terms: { version: terms.VERSION, needed: terms.needed(u) } }); // their own devices also learn which badges they own and wear, whether their game is shown, and whether a name warning, a moderator warning or a mute is open
}
// Two people just became able to see each other (friend request, joining a server): each learns the other's current presence.
function introduce(a, b) {
  const ua = db().users[a], ub = db().users[b];
  if (!ua || !ub || a === b) return;
  io.to('user:' + a).emit('presence', { userId: b, status: presenceOf(ub) });
  io.to('user:' + b).emit('presence', { userId: a, status: presenceOf(ua) });
}

io.use((socket, next) => {
  const u = userFromToken(socket.handshake.auth?.token || security.readSessionCookie(socket.handshake.headers, security.isSecure(socket.handshake.headers, socket.handshake.secure, TRUST_PROXY)));
  if (!u) return next(new Error('unauthorized'));
  if (needsVerify(u)) return next(new Error('unverified'));
  if (ipBanOn() && ipBans.matches(socketIp(socket), Date.now())) return next(new Error('blocked'));
  socket.data.uid = u.id;
  next();
});

// ----- calls (1:1 voice / video in DMs) -----
// The server only rings, tracks who is on a call and relays signalling. Media flows directly between
// the two browsers (WebRTC, encrypted with DTLS-SRTP). The signalling itself (SDP and ICE) is
// encrypted in the browser with the conversation key, so the server cannot read or alter it.
const RING_MS = Number(process.env.CALL_RING_MS) || 45_000;
const calls = new Map(); // callId -> { id, a (caller), b (callee), video, state: 'ringing' | 'active', startedAt, answeredAt, timer }
const callOf = (uid) => [...calls.values()].find((c) => c.a === uid || c.b === uid);
function endCall(c, reason) {
  if (!calls.delete(c.id)) return;
  clearTimeout(c.timer);
  if (c.state === 'ringing') cancelRing(c.b, c.id); // a phone still showing the ringing screen takes it down
  io.to('user:' + c.a).to('user:' + c.b).emit('call:ended', { callId: c.id, reason });
  logCall(c, reason);
}

// Call history (see calllog.js). Kept as a record next to the DMs, because DM text is end-to-end encrypted and the server cannot add a line to it.
// Holds only who, voice or video, when, how it ended and how long. A failure here must never break ending the call itself.
function logCall(c, reason) {
  try {
    const convo = convoKey(c.a, c.b);
    const rec = calllog.makeRecord(c, reason, convo, now());
    db().calllog[rec.id] = rec;
    recapCount.call(rec); // counted now, so the 200-per-chat limit and deleting a chat cannot take it back
    for (const id of calllog.overflow(db().calllog, convo)) delete db().calllog[id];
    store.save();
    io.to('user:' + c.a).to('user:' + c.b).emit('call:log', rec);
  } catch (e) { console.error('call log failed:', e); }
}

// ----- voice channels -----
// Everyone in the channel connects to everyone else (a mesh, fine for small groups). The server only keeps
// the list of who is in each channel and relays signalling between two members; audio goes browser to browser.
const MAX_VOICE = 8;
const voice = new Map(); // channelId -> Map(userId -> socketId)
const soundPlays = new Map(); // userId -> the times of their recent soundboard plays (only a flood is refused, see soundboard.js)
const voiceUsers = (cid) => [...(voice.get(cid)?.keys() || [])];
const voiceBroadcast = (cid) => { if (findChannel(cid)) io.to('channel:' + cid).emit('voice:state', { channelId: cid, users: voiceUsers(cid) }); };
function voiceLeave(uid, sid) {
  for (const [cid, room] of voice) {
    if (room.get(uid) !== sid) continue;
    room.delete(uid);
    if (!room.size) voice.delete(cid);
    for (const peer of room.values()) io.to(peer).emit('voice:left', { channelId: cid, userId: uid });
    voiceBroadcast(cid);
  }
}
// time in server voice channels for the yearly recap: who is in a room is sampled every 30 seconds
const voiceMeter = recap.createVoiceMeter();
function voiceTick() {
  const t = now();
  let changed = false;
  for (const { uid, add, session } of voiceMeter.tick([...voice.values()].flatMap((room) => [...room.keys()]))) {
    const u = db().users[uid];
    if (!u) continue;
    recap.bump(u, 'vcSeconds', add, t);
    recap.atLeast(u, 'vcLongest', session, t);
    changed = true;
  }
  if (changed) store.save();
}

// Phone / closed-app notifications: only for things aimed at someone (a mention, @everyone, an announcement), never every chat line.
// The notification shows who wrote (title), the server picture, where it was and what was said (body), and Reply / Mark as read buttons
// (client/public/sw.js). `reply: 'inline'` lets the phone answer without opening the app (POST /api/channels/:id/quick-reply).
const imgPath = (id) => (id ? `/api/images/${id}` : undefined);
// The Android card shows mentions the way the chat does: @Name, and @everyone as typed.
const mentionNames = (text) => String(text || '').replace(MENTION_TOKEN, (_, id) => '@' + (db().users[id]?.displayName || 'someone'));
function pushChannelMessage(f, msg, kind, uid) {
  noteMessageStorage(uid);
  const author = db().users[uid];
  const sticker = stickersLib.idOf(msg.content);
  const fallback = wheels.wheelPreview(msg.wheel) || 'Sent an attachment';
  const preview = sticker ? stickersLib.LABEL : clip(msg.content.replace(MENTION_TOKEN, '@someone'), 120) || fallback;
  const url = `/app?n=c:${f.server.id}:${f.channel.id}`;
  const who = author?.displayName || 'Someone';
  const where = `${f.server.name} \u00b7 #${f.channel.name}`;
  const sent = new Set([uid]);
  const look = {
    sender: who, icon: imgPath(f.server.iconImage) || imgPath(author?.avatarImage), theme: f.server.theme || undefined,
    serverId: f.server.id, channelId: f.channel.id, msgId: msg.id, read: true,
    reply: typeOf(f.channel) === 'announcements' ? undefined : 'inline',
    card: { title: `${f.server.name} - #${f.channel.name}`, body: sticker ? stickersLib.LABEL : clip(mentionNames(msg.content), CARD_TEXT) || fallback, icon: imgPath(author?.avatarImage) },
  };
  // Each person's own settings for this server decide whether it may alert them (mute, mentions only, @everyone off, ...).
  const to = (id, k, how, what) => {
    if (sent.has(id) || !f.server.members.includes(id) || !chanPerms.canView(f.server, f.channel, id)) return;
    if (hasBlocked(db().users[id], uid)) return; // they blocked the author: no alert for anything this person writes
    if (!np.decide(uidPrefs(id, f.server.id), f.channel.id, how, now()).alert) return;
    sent.add(id); pushSafe(id, k, { title: who, body: `${where}${what}\n${preview}`, url, tag: 'm:' + msg.id, ...look });
  };
  for (const id of msg.mentions || []) to(id, 'mention', 'mention', ' \u00b7 mentioned you');
  if (msg.everyone) for (const id of f.server.members) to(id, 'mention', 'everyone', ' \u00b7 @everyone');
  if (kind === 'announcements') for (const id of f.server.members) to(id, 'announcement', 'announcement', ' \u00b7 announcement');
}

// Spin the wheel (wheels.js): the winner is picked here when the poster's time comes and not before, then everyone in the channel gets the finished wheel.
const pendingWheels = new Set(); // ids of messages whose wheel has not spun yet
function wheelSweep(at = now()) {
  const spun = [];
  for (const id of [...pendingWheels]) {
    const msg = db().messages[id];
    if (!msg || !wheels.isWheel(msg.wheel) || wheels.isSpun(msg.wheel)) { pendingWheels.delete(id); continue; }
    if (!wheels.spinDue(msg.wheel, crypto.randomInt, at)) continue;
    pendingWheels.delete(id);
    spun.push(msg);
  }
  if (!spun.length) return 0;
  store.save();
  for (const msg of spun) io.to('channel:' + msg.channelId).emit('wheel:update', { channelId: msg.channelId, messageId: msg.id, wheel: msg.wheel });
  return spun.length;
}

io.on('connection', (socket) => {
  // A bug (or a hostile payload) in one event handler must never take the whole server down: Socket.IO does not catch exceptions
  // thrown inside handlers, and an uncaught one ends the Node process for everybody. Wrap every handler registered below.
  const rawOn = socket.on.bind(socket);
  socket.on = (event, fn) => rawOn(event, (...args) => {
    const fail = (e) => {
      console.error('socket handler failed:', event, e && e.message);
      const ack = args[args.length - 1];
      if (typeof ack === 'function') { try { ack({ error: 'Server error' }); } catch {} }
    };
    try { const r = fn(...args); if (r && typeof r.catch === 'function') r.catch(fail); } catch (e) { fail(e); }
  });
  const uid = socket.data.uid;
  online.set(uid, (online.get(uid) || 0) + 1);
  joinRooms(uid);
  broadcastPresence(uid);
  // a call that is still ringing is shown again if this device connects (or reconnects) after it started
  const ringing = [...calls.values()].find((c) => c.b === uid && c.state === 'ringing');
  if (ringing) socket.emit('call:incoming', { callId: ringing.id, from: ringing.a, video: ringing.video });

  // flood control: 8 events / 5s
  let bucket = [];
  const allowed = () => {
    const t = now();
    bucket = bucket.filter((x) => t - x < 5000);
    if (bucket.length >= 8) return false;
    bucket.push(t);
    return true;
  };
  // a muted person, or someone with a moderator warning they have not read yet, cannot send (server/moderation.js): an error text for the app, or null
  const sendBlocked = () => moderation.sendBlock(db().users[uid], now());

  // Checks attachments on a channel message. File ids must be uploads by this user for this channel
  // that no message uses yet; GIFs must come from the GIF host. Returns null if anything is wrong.
  const buildAttachments = async (list, who, scope) => {
    if (list === undefined || list === null) return [];
    if (!Array.isArray(list) || list.length > MAX_ATTACH) return null;
    const out = [], used = new Set();
    for (const a of list) {
      if (a?.gif) {
        if (!isGifUrl(a.url) || !dim(a.w) || !dim(a.h)) return null;
        out.push({ gif: true, url: a.url, w: a.w, h: a.h, title: clip(a.title, 80) });
        continue;
      }
      const meta = typeof a?.id === 'string' && !used.has(a.id) && await store.fileMeta(a.id);
      if (!meta || meta.owner !== who || meta.scope !== scope || meta.attached) return null;
      used.add(a.id);
      const claimed = INLINE_TYPES.has(a.type) ? a.type : 'application/octet-stream';
      const type = meta.kind ? mediacheck.settleType(claimed, { kind: meta.kind, mime: meta.real }) : claimed; // uploads from before the check have no real type saved
      out.push({ id: a.id, name: clip(a.name, 120) || 'file', size: meta.size, type: INLINE_TYPES.has(type) ? type : 'application/octet-stream', w: dim(a.w), h: dim(a.h) });
    }
    return out;
  };

  const validReply = (collection, replyTo, check) => {
    if (!replyTo) return null;
    const m = collection[replyTo];
    return m && check(m) ? replyTo : null;
  };

  groups.attachSocket(socket, { uid, allowed, sendBlocked, validReply, busy: () => !!callOf(uid) }); // group:send, gcall:*, group:typing

  socket.on('message:send', async (p, ack) => {
    const reply = typeof ack === 'function' ? ack : () => {};
    if (!allowed()) return reply({ error: 'Slow down' });
    const blocked = sendBlocked(); if (blocked) return reply({ error: blocked });
    const content = clip(p?.content, maxChars(db().users[uid])).trim();
    const f = channelFor(p?.channelId, uid);
    if (!f) return reply({ error: 'Cannot send' });
    const kind = typeOf(f.channel);
    if (kind === 'voice' || kind === 'rules' || kind === 'todo' || kind === 'goals') return reply({ error: 'You cannot send messages in this channel' });
    const mine = chanPerms.channelPerms(f.server, f.channel, uid);
    if (!mine.has('sendMessages')) return reply({ error: kind === 'announcements' ? 'You do not have permission to post announcements' : 'You do not have permission to post in this channel' });
    const outAtts = [].concat(p.attachments || []);
    if (!mine.has('sendGifs') && outAtts.some((a) => a?.gif)) return reply({ error: 'You do not have permission to send GIFs here' });
    if (!mine.has('attachFiles') && !mine.has('sendVoiceMessages') && outAtts.some((a) => !a?.gif)) return reply({ error: 'You do not have permission to attach files here' });
    if (!mine.has('sendStickers') && stickersLib.idOf(content)) return reply({ error: 'You do not have permission to send stickers here' });
    if (!mine.has('createPolls') && ((p.poll !== undefined && p.poll !== null) || (p.wheel !== undefined && p.wheel !== null))) return reply({ error: 'You do not have permission to create polls here' });
    const held = automodGate(f.server, f.channel, uid, content, attachmentNames(p?.attachments));
    if (held) return reply({ error: held });
    let atts;
    try { atts = await buildAttachments(p.attachments, uid, 'channel:' + f.channel.id); } catch (e) { console.error(e); return reply({ error: 'Cannot send' }); }
    if (atts === null) return reply({ error: 'Bad attachment' });
    // files need Attach files; a recorded voice message needs Send voice messages instead (checked on the settled type, not only the name)
    if (atts.some((a) => !a.gif && !(isVoiceAtt(a.name, a.type) ? mine.has('sendVoiceMessages') : mine.has('attachFiles')))) {
      return reply({ error: atts.some((a) => isVoiceAtt(a.name, a.type)) && !mine.has('sendVoiceMessages') ? 'You do not have permission to send voice messages here' : 'You do not have permission to attach files here' });
    }
    let poll; // optional poll on this message (text and announcement channels), see polls.js
    if (p.poll !== undefined && p.poll !== null) {
      if (kind !== 'text' && kind !== 'announcements') return reply({ error: 'Polls can only be posted in text and announcement channels' });
      const made = polls.cleanPoll(p.poll, now());
      if (made.error) return reply({ error: made.error });
      poll = made.poll;
    }
    let wheel; // optional spin-the-wheel on this message, same channels as polls (see wheels.js)
    if (p.wheel !== undefined && p.wheel !== null) {
      if (kind !== 'text' && kind !== 'announcements') return reply({ error: 'Wheels can only be posted in text and announcement channels' });
      if (poll) return reply({ error: 'A message holds a poll or a wheel, not both' });
      const made = wheels.cleanWheel(p.wheel, now());
      if (made.error) return reply({ error: made.error });
      wheel = made.wheel;
    }
    if (!content && !atts.length && !poll && !wheel) return reply({ error: 'Cannot send' });
    const stkErr = stickerProblem(uid, content, { hasAtts: atts.length > 0, hasPoll: !!poll || !!wheel });
    if (stkErr) return reply({ error: stkErr });
    try { await store.markAttached(atts.map((a) => a.id).filter(Boolean)); } catch (e) { console.error(e); return reply({ error: 'Cannot send' }); }
    const ping = parseMentions(content, f.server, uid, f.channel);
    const msg = {
      id: store.id(), channelId: f.channel.id, serverId: f.server.id, authorId: uid, content, attachments: atts,
      mentions: ping.mentions, everyone: ping.everyone, ...(poll ? { poll } : {}), ...(wheel ? { wheel } : {}),
      replyTo: validReply(db().messages, p.replyTo, (m) => m.channelId === f.channel.id),
      reactions: {}, createdAt: now(),
    };
    db().messages[msg.id] = msg;
    if (wheel) pendingWheels.add(msg.id);
    // Credits for real, typed, different messages (see credits.js). Checked before this message counts as "someone spoke".
    const earned = credits.rewardMessage({ user: db().users[uid], content, proof: p.typing, server: f.server, channel: f.channel, humans: humanCount(f.server), plus: hasPlusPerks(db().users[uid]), rate: creditRate(db().users[uid]) });
    credits.noteChannelMessage(f.channel.id, uid);
    store.save();
    if (earned.ok) io.to('user:' + uid).emit('credits:update', { balance: earned.balance, delta: earned.amount, reason: 'message' });
    io.to('channel:' + f.channel.id).emit('message:new', msg);
    // Announcements notify everyone in the server, whichever channel they are looking at.
    if (kind === 'announcements') io.to('channel:' + f.channel.id).emit('announcement:new', { serverId: f.server.id, channelId: f.channel.id, messageId: msg.id, authorId: uid });
    pushChannelMessage(f, msg, kind, uid);
    reply({ ok: true });
    if (kind === 'text') dispatchBots(f.server, 'message', { channel: f.channel, msg, author: db().users[uid] }); // after the ack: bots never slow a send down
  });

  // DMs: server only ever sees ciphertext + iv
  socket.on('dm:send', async (p, ack) => {
    const reply = typeof ack === 'function' ? ack : () => {};
    if (!allowed()) return reply({ error: 'Slow down' });
    const blocked = sendBlocked(); if (blocked) return reply({ error: blocked });
    const to = db().users[p?.to];
    if (!to || to.id === uid) return reply({ error: 'Cannot send' });
    if (blockedEither(uid, to.id)) return reply({ error: 'You cannot message this person' });
    if (!canDm(uid, to.id)) return reply({ error: 'You can only message friends' });
    if (!to.publicKey) return reply({ error: 'They have not set up encryption yet' });
    if (typeof p.ciphertext !== 'string' || typeof p.iv !== 'string' || !p.ciphertext || p.ciphertext.length > maxCipher(db().users[uid]) || p.iv.length > 64)
      return reply({ error: 'Bad payload' });
    const key = convoKey(uid, to.id);
    let files = [];
    if (p.files !== undefined) {
      if (!Array.isArray(p.files) || p.files.length > MAX_ATTACH || new Set(p.files).size !== p.files.length) return reply({ error: 'Bad attachment' });
      try {
        for (const fid of p.files) {
          const meta = typeof fid === 'string' && await store.fileMeta(fid);
          if (!meta || meta.owner !== uid || meta.scope !== 'dm:' + key || meta.attached) return reply({ error: 'Bad attachment' });
        }
        files = p.files;
        await store.markAttached(files);
      } catch (e) { console.error(e); return reply({ error: 'Cannot send' }); }
    }
    const msg = {
      id: store.id(), convo: key, from: uid, to: to.id, ciphertext: p.ciphertext, iv: p.iv, files,
      replyTo: validReply(db().dms, p.replyTo, (m) => m.convo === key),
      reactions: {}, createdAt: now(),
    };
    db().dms[msg.id] = msg;
    noteMessageStorage(uid);
    // The server cannot read an end-to-end encrypted DM, so the browser says whether it said "Trick or Treat" or carried a GIF.
    // That only counts towards an event quest after the checks in events.js (friends, 5 different people, account age, event open).
    if (p.quest === 'trick' || p.quest === 'gif') credits.events.noteDm(db().users[uid], to, p.quest, { dev: isCreator(db().users[uid]), minAgeMs: credits.EARN.minAccountAgeMs });
    store.save();
    io.to('user:' + uid).to('user:' + to.id).emit('dm:new', msg);
    // end-to-end encrypted: the server cannot read it. The notification says who wrote, and, only if the recipient left "Show message text in
    // notifications" on (the default), a preview the sender's app attached for this one push. The preview is never stored or sent anywhere else.
    // Browsers get the first 240 characters of it; the Android app's card expands to all of it.
    let pushBody = 'Sent you a message';
    if (to.dmPreview !== false) {
      const pv = typeof p.preview === 'string' ? p.preview.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, CARD_TEXT) : '';
      if (pv) pushBody = pv;
      else if (files.length) pushBody = 'Sent an attachment';
    }
    if (!isDmMuted(to, uid)) // the recipient muted this person: the message arrives quietly, with no phone notification
      pushSafe(to.id, 'dm', { title: db().users[uid]?.displayName || 'Someone', body: pushBody, url: `/app?n=d:${uid}`, tag: 'm:' + msg.id,
        sender: db().users[uid]?.displayName, icon: imgPath(db().users[uid]?.avatarImage), peerId: uid, msgId: msg.id, reply: 'open', read: true, card: { body: pushBody } });
    reply({ ok: true });
  });

  socket.on('reaction:toggle', (p, ack) => {
    const reply = typeof ack === 'function' ? ack : () => {};
    if (!allowed()) return reply({ error: 'Slow down' });
    const custom = /^c:[0-9a-f]{16}$/.test(String(p?.emoji));
    const emoji = custom ? p.emoji : clip(p?.emoji, 8);
    if (!emoji || (!custom && /^[\w$]+$/.test(emoji)) || (custom && !liveEmoji(emoji.slice(2)))) return reply({ error: 'Bad emoji' }); // plain ASCII words are never emoji (and would hit Object.prototype names)
    let msg, rooms;
    if (p.kind === 'channel') {
      msg = db().messages[p.messageId];
      const f = msg && channelFor(msg.channelId, uid);
      if (!f) return reply({ error: 'Forbidden' });
      if (!msg.reactions[emoji]?.includes?.(uid) && !chanPerms.allows(f.server, f.channel, uid, 'addReactions')) return reply({ error: 'You do not have permission to react here' });
      rooms = ['channel:' + msg.channelId];
    } else if (p.kind === 'group') {
      const t = groups.actions.reactionTarget(uid, p.messageId);
      if (t.error) return reply({ error: t.error });
      msg = t.msg; rooms = t.rooms;
    } else if (p.kind === 'dm') {
      msg = db().dms[p.messageId];
      if (!msg || (msg.from !== uid && msg.to !== uid)) return reply({ error: 'Forbidden' });
      rooms = ['user:' + msg.from, 'user:' + msg.to];
    } else return reply({ error: 'Bad kind' });

    const list = Object.prototype.hasOwnProperty.call(msg.reactions, emoji) ? msg.reactions[emoji] : (msg.reactions[emoji] = []);
    const i = list.indexOf(uid);
    if (i >= 0) list.splice(i, 1); else list.push(uid);
    const added = i < 0;
    if (!list.length) delete msg.reactions[emoji];
    if (Object.keys(msg.reactions).length > 20) { list.splice(list.indexOf(uid), 1); if (!list.length) delete msg.reactions[emoji]; return reply({ error: 'Too many reactions' }); }
    if (added) recapCount.reacted(uid, now()); // for the yearly recap: a reaction that was made stays counted even if it is taken back or the message is deleted
    if (added && !db().users[msg.authorId]?.bot && !msg.hook) credits.noteReaction(db().users[uid], msg.id, msg.authorId || msg.from); // counts towards the daily react quest (not for bots or webhook messages)
    if (added && !db().users[msg.authorId]?.bot && !msg.hook) { const me = db().users[uid]; credits.events.noteReaction(me, emoji, msg.id, msg.authorId || msg.from, { dev: isCreator(me), minAgeMs: credits.EARN.minAccountAgeMs }); } // Pumpkin patch / Holiday cheer
    store.save();
    let target = io;
    rooms.forEach((r) => { target = target.to(r); });
    target.emit('reaction:update', { kind: p.kind, messageId: msg.id, reactions: msg.reactions });
    reply({ ok: true });
    if (added && p.kind === 'channel') { // a person reacted in a channel: bots that may read it hear about it (never for bots' own reactions, see botHost)
      const f = findChannel(msg.channelId);
      if (f && typeOf(f.channel) === 'text') dispatchBots(f.server, 'reactionAdd', { channel: f.channel, msg, user: db().users[uid], emoji });
    }
  });

  // ----- edit / delete (author only; server owners may also delete channel messages) -----
  socket.on('message:edit', (p, ack) => {
    const reply = typeof ack === 'function' ? ack : () => {};
    if (!allowed()) return reply({ error: 'Slow down' });
    if (p?.kind === 'channel') {
      const msg = db().messages[p.messageId];
      const f = msg && channelFor(msg.channelId, uid, 'sendMessages');
      if (!f || msg.authorId !== uid) return reply({ error: 'Forbidden' });
      const content = clip(p.content, maxChars(db().users[uid])).trim();
      if (!content && !msg.attachments?.length && !msg.poll && !msg.wheel) return reply({ error: 'Message cannot be empty' });
      if (content !== msg.content) { const held = automodGate(f.server, f.channel, uid, content); if (held) return reply({ error: held }); }
      if (content !== msg.content) { const stkErr = stickerProblem(uid, content, { hasAtts: !!msg.attachments?.length, hasPoll: !!msg.poll || !!msg.wheel }); if (stkErr) return reply({ error: stkErr }); }
      msg.content = content;
      Object.assign(msg, parseMentions(content, f.server, uid, f.channel)); // an edit refreshes the highlight but never pings again
      msg.editedAt = now();
      store.save();
      io.to('channel:' + msg.channelId).emit('message:edited', { kind: 'channel', message: msg });
      reply({ ok: true });
      if (typeOf(f.channel) === 'text') dispatchBots(f.server, 'messageEdit', { channel: f.channel, msg, author: db().users[uid] });
      return;
    }
    if (p?.kind === 'group') return reply(groups.actions.edit(uid, p));
    if (p?.kind === 'dm') {
      const msg = db().dms[p.messageId];
      if (!msg || msg.from !== uid) return reply({ error: 'Forbidden' });
      if (typeof p.ciphertext !== 'string' || typeof p.iv !== 'string' || !p.ciphertext || p.ciphertext.length > maxCipher(db().users[uid]) || p.iv.length > 64)
        return reply({ error: 'Bad payload' });
      msg.ciphertext = p.ciphertext;
      msg.iv = p.iv;
      msg.editedAt = now();
      store.save();
      io.to('user:' + msg.from).to('user:' + msg.to).emit('message:edited', { kind: 'dm', message: msg });
      return reply({ ok: true });
    }
    reply({ error: 'Bad kind' });
  });

  // ----- polls (see polls.js) -----
  // Vote: `options` is the full list of option ids you choose now (empty = take your vote back). Everyone in the channel gets the new tallies.
  const pollOf = (id) => {
    const msg = typeof id === 'string' ? db().messages[id] : null;
    const f = msg && msg.poll && channelFor(msg.channelId, uid);
    return f ? { msg, f } : null;
  };
  socket.on('poll:vote', (p, ack) => {
    const reply = typeof ack === 'function' ? ack : () => {};
    if (!allowed()) return reply({ error: 'Slow down' });
    const hit = pollOf(p?.messageId);
    if (!hit) return reply({ error: 'Forbidden' });
    const voted = (poll) => Array.isArray(poll.options) && poll.options.some((o) => ((o && o.votes) || []).includes(uid));
    const hadVote = voted(hit.msg.poll);
    const r = polls.castVote(hit.msg.poll, uid, p.options, now());
    if (r.error) return reply({ error: r.error });
    if (!hadVote && voted(hit.msg.poll)) recapCount.voted(uid, now()); // the recap counts a person's first vote on a poll
    store.save();
    io.to('channel:' + hit.msg.channelId).emit('poll:update', { channelId: hit.msg.channelId, messageId: hit.msg.id, poll: hit.msg.poll });
    reply({ ok: true });
  });
  // End a poll early: whoever posted it, or anyone who may manage messages in the server.
  socket.on('poll:close', (p, ack) => {
    const reply = typeof ack === 'function' ? ack : () => {};
    if (!allowed()) return reply({ error: 'Slow down' });
    const hit = pollOf(p?.messageId);
    if (!hit || (hit.msg.authorId !== uid && !chanPerms.allows(hit.f.server, hit.f.channel, uid, 'manageMessages'))) return reply({ error: 'Forbidden' });
    const r = polls.closePoll(hit.msg.poll, uid, now());
    if (r.error) return reply({ error: r.error });
    store.save();
    io.to('channel:' + hit.msg.channelId).emit('poll:update', { channelId: hit.msg.channelId, messageId: hit.msg.id, poll: hit.msg.poll });
    reply({ ok: true });
  });

  // Pin / unpin a channel message (whoever may manage messages in the server). Everyone in the channel gets the change as an edit.
  // DMs are end-to-end encrypted, so there are no pins there.
  socket.on('message:pin', (p, ack) => {
    const reply = typeof ack === 'function' ? ack : () => {};
    if (!allowed()) return reply({ error: 'Slow down' });
    const msg = typeof p?.messageId === 'string' ? db().messages[p.messageId] : null;
    const f = msg && channelFor(msg.channelId, uid, 'manageMessages');
    if (!f) return reply({ error: 'Forbidden' });
    if (p.pinned === true) {
      if (msg.pinnedAt) return reply({ ok: true });
      const count = store.messagesIn(msg.channelId).filter((m) => m.pinnedAt).length;
      if (count >= MAX_PINS) return reply({ error: `A channel can have up to ${MAX_PINS} pinned messages. Unpin one first.` });
      msg.pinnedAt = now(); msg.pinnedBy = uid;
    } else {
      if (!msg.pinnedAt) return reply({ ok: true });
      msg.pinnedAt = null; msg.pinnedBy = null; // null (not deleted) so the clients' merge of the edit clears it
    }
    store.save();
    io.to('channel:' + msg.channelId).emit('message:edited', { kind: 'channel', message: msg });
    reply({ ok: true });
  });

  socket.on('message:delete', async (p, ack) => {
    const reply = typeof ack === 'function' ? ack : () => {};
    if (!allowed()) return reply({ error: 'Slow down' });
    if (p?.kind === 'channel') {
      const msg = db().messages[p.messageId];
      const f = msg && channelFor(msg.channelId, uid);
      if (!f) return reply({ error: 'Forbidden' });
      if (msg.authorId !== uid && !chanPerms.allows(f.server, f.channel, uid, 'manageMessages')) return reply({ error: 'Forbidden' });
      delete db().messages[msg.id];
      store.save();
      store.deleteFiles((msg.attachments || []).map((a) => a.id).filter(Boolean)).catch((e) => console.error(e));
      io.to('channel:' + msg.channelId).emit('message:deleted', { kind: 'channel', messageId: msg.id, channelId: msg.channelId });
      return reply({ ok: true });
    }
    if (p?.kind === 'group') return reply(groups.actions.delete(uid, p));
    if (p?.kind === 'dm') {
      const msg = db().dms[p.messageId];
      if (!msg || msg.from !== uid) return reply({ error: 'Forbidden' });
      delete db().dms[msg.id];
      store.save();
      store.deleteFiles(msg.files).catch((e) => console.error(e));
      io.to('user:' + msg.from).to('user:' + msg.to).emit('message:deleted', { kind: 'dm', messageId: msg.id, convo: msg.convo, from: msg.from, to: msg.to });
      return reply({ ok: true });
    }
    reply({ error: 'Bad kind' });
  });

  // ----- calls -----
  let sigBucket = [];
  const sigAllowed = () => { // ICE candidates arrive in bursts, so signalling has its own, larger budget
    const t = now();
    sigBucket = sigBucket.filter((x) => t - x < 5000);
    if (sigBucket.length >= 80) return false;
    sigBucket.push(t);
    return true;
  };
  const myCall = (callId) => { const c = calls.get(String(callId)); return c && (c.a === uid || c.b === uid) ? c : null; };

  socket.on('call:invite', (p, ack) => {
    const reply = typeof ack === 'function' ? ack : () => {};
    if (!allowed()) return reply({ error: 'Slow down' });
    const to = db().users[p?.to];
    if (!to || to.id === uid || !areFriends(uid, to.id)) return reply({ error: 'You can only call friends' });
    if (blockedEither(uid, to.id)) return reply({ error: 'You cannot call this person' });
    if (callOf(uid) || groups.callOfUser(uid)) return reply({ error: 'You are already on a call' });
    // someone with the app closed can still be rung through a push notification (the ring is shown when they open it)
    if (!isOnline(to.id) && !(push.enabled && to.pushSubs?.length && push.prefsOf(to).calls && to.status !== 'dnd')) return reply({ error: `${to.displayName} is offline` });
    if (callOf(to.id) || groups.callOfUser(to.id)) return reply({ error: `${to.displayName} is on another call` });
    const c = { id: store.id(), a: uid, b: to.id, video: !!p.video, state: 'ringing', startedAt: now(), answeredAt: null };
    c.timer = setTimeout(() => { if (c.state === 'ringing') endCall(c, 'missed'); }, RING_MS);
    calls.set(c.id, c);
    io.to('user:' + to.id).emit('call:incoming', { callId: c.id, from: uid, video: c.video });
    pushSafe(to.id, 'call', { title: `${db().users[uid]?.displayName || 'Someone'} is calling`, body: `Incoming ${c.video ? 'video' : 'voice'} call`, url: `/app?n=d:${uid}`, tag: 'call', sender: db().users[uid]?.displayName, icon: imgPath(db().users[uid]?.avatarImage), callId: c.id, video: c.video, declineToken: declineTokenFor(c.id, to.id) });
    reply({ ok: true, callId: c.id });
  });

  socket.on('call:accept', (p, ack) => {
    const reply = typeof ack === 'function' ? ack : () => {};
    const c = myCall(p?.callId);
    if (!c || c.b !== uid || c.state !== 'ringing') return reply({ error: 'This call has ended' });
    c.state = 'active';
    c.answeredAt = now();
    clearTimeout(c.timer);
    socket.to('user:' + uid).emit('call:handled', { callId: c.id }); // stop ringing on the callee's other devices
    cancelRing(uid, c.id); // ...including a phone that is showing the ringing screen
    io.to('user:' + c.a).emit('call:accepted', { callId: c.id });
    reply({ ok: true });
  });

  // decline while ringing, cancel (caller), or hang up
  const finish = (p, ack) => {
    const reply = typeof ack === 'function' ? ack : () => {};
    const c = myCall(p?.callId);
    if (!c) return reply({ ok: true });
    if (c.state === 'ringing') {
      if (c.b === uid) socket.to('user:' + uid).emit('call:handled', { callId: c.id });
      endCall(c, uid === c.a ? 'cancelled' : 'declined');
    } else endCall(c, 'hangup');
    reply({ ok: true });
  };
  socket.on('call:decline', finish);
  socket.on('call:hangup', finish);

  socket.on('call:signal', (p) => {
    const c = myCall(p?.callId);
    const d = p?.data;
    if (!c || c.state !== 'active' || !sigAllowed()) return;
    if (!d || typeof d.ciphertext !== 'string' || typeof d.iv !== 'string' || d.ciphertext.length > 20000 || d.iv.length > 64) return;
    io.to('user:' + (uid === c.a ? c.b : c.a)).emit('call:signal', { callId: c.id, data: { ciphertext: d.ciphertext, iv: d.iv } });
  });

  socket.on('typing', (p) => {
    if (p?.channelId) {
      const f = channelFor(p.channelId, uid, 'sendMessages');
      if (f) socket.to('channel:' + f.channel.id).emit('typing', { channelId: f.channel.id, userId: uid });
    } else if (p?.to && areFriends(uid, p.to)) {
      io.to('user:' + p.to).emit('typing', { dmWith: uid, userId: uid });
    }
  });

  socket.on('voice:join', (p, ack) => {
    const reply = typeof ack === 'function' ? ack : () => {};
    const f = channelFor(p?.channelId, uid, 'connect');
    if (!f || typeOf(f.channel) !== 'voice') return reply({ error: 'Cannot join' });
    const cid = f.channel.id;
    voiceLeave(uid, socket.id);
    for (const [other, room] of voice) if (other !== cid && room.has(uid)) { // one voice channel at a time, even across tabs
      const old = room.get(uid); room.delete(uid); if (!room.size) voice.delete(other);
      io.to(old).emit('voice:kicked', { channelId: other });
      for (const peer of room.values()) io.to(peer).emit('voice:left', { channelId: other, userId: uid });
      voiceBroadcast(other);
    }
    const room = voice.get(cid) || new Map();
    if (!room.has(uid) && room.size >= MAX_VOICE) return reply({ error: `This channel is full (${MAX_VOICE} people)` });
    const peers = [...room.keys()].filter((x) => x !== uid);
    const prev = room.get(uid);
    if (prev && prev !== socket.id) io.to(prev).emit('voice:kicked', { channelId: cid }); // joined from another tab: move here
    room.set(uid, socket.id);
    voice.set(cid, room);
    voiceBroadcast(cid);
    reply({ ok: true, peers }); // the joiner starts a connection to each of these
  });
  socket.on('voice:leave', () => voiceLeave(uid, socket.id));
  // Play a soundboard sound for everyone in the voice channel you are in. The server checks the lot again: you are in that channel, the soundboard is on,
  // you are allowed, the sound exists, and you are not playing too fast. Every browser in the room (yours too) then plays it.
  socket.on('soundboard:play', (p, ack) => {
    const reply = typeof ack === 'function' ? ack : () => {};
    const cid = typeof p?.channelId === 'string' ? p.channelId : '';
    const room = voice.get(cid);
    const f = room && room.get(uid) === socket.id ? findChannel(cid) : null;
    if (!f || !f.server.members.includes(uid)) return reply({ error: 'Join the voice channel first' });
    const sound = soundboardLib.find(f.server, p.soundId);
    if (!sound) return reply({ error: 'That sound is gone' });
    const why = soundboardLib.whyNot(f.server, { owner: isOwner(f.server, uid), admin: permsOf(f.server, uid).has('administrator'), roleIds: heldRoleIds(f.server, uid) });
    if (why) return reply({ error: why });
    if (!soundboardLib.allow(soundPlays, uid, now())) return reply({ error: 'That is a lot of sounds at once. Ease off for a moment.', code: 'cooldown' });
    for (const sid of room.values()) io.to(sid).emit('soundboard:play', { channelId: cid, soundId: sound.id, userId: uid });
    reply({ ok: true });
  });
  socket.on('voice:signal', (p) => {
    const room = voice.get(p?.channelId);
    const target = room && room.get(uid) === socket.id && room.get(p.to);
    if (!target || p.to === uid) return;
    const d = p.data;
    if (!d || typeof d !== 'object' || JSON.stringify(d).length > 20000) return;
    io.to(target).emit('voice:signal', { channelId: p.channelId, from: uid, data: d });
  });

  socket.on('disconnect', () => {
    voiceLeave(uid, socket.id);
    const n = (online.get(uid) || 1) - 1;
    if (n <= 0) {
      online.delete(uid);
      const c = callOf(uid);
      // A call that is still ringing for this user survives a reload or a short network drop: it is shown
      // again when they reconnect (see the connection handler) and otherwise ends by the ring timeout.
      if (c && !(c.state === 'ringing' && c.b === uid)) endCall(c, 'dropped');
    } else online.set(uid, n);
    broadcastPresence(uid);
  });
});

// Connect to Postgres, load the data, then start serving. `ready` resolves once that is done.
async function start() {
  await store.init();
  try { ipBans.load(JSON.parse((await store.getMeta('ipbans')) || '[]')); } catch (e) { console.error('Could not load the IP bans:', e.message); } // the saved ban list (a broken one starts empty rather than stopping the server)
  store.setProtectedOwners(() => storagePlan.protectedIds(store.db, Date.now())); // storage-plan files are outside the shared pool
  await store.backfillFileOwners();                                               // files from before owners were kept in the open
  try { await syncReleases(); } catch (e) { console.error('Releases sync failed:', e.message); } // new releases arrive as private drafts
  SECRET = store.jwtSecret;
  if (process.env.NODE_ENV !== 'test') await startRecapLedger(); // the recap's running totals: first start adds what is there now, then it counts up (tests count by hand)
  if (foundingLib.backfill(db().users)) store.save(); // people who joined before the Founding Member badge existed: the earliest 1,000 get it (safe to repeat)
  await loadLimits();
  store.closeHooks.add(saveLimits);
  await store.pruneImages(referencedImages());   // drop images no profile or emoji points at (left over from a crash mid-upload)
  await store.pruneFiles(referencedFiles());
  await runCleanup(); // also clear out anything that expired while the server was off
  setInterval(runCleanup, 3600_000).unref();
  const nameRun = async () => { try { const r = await nameSweep(); if (r.warned || r.deleted || r.renamed) console.log('Name checker:', JSON.stringify(r)); } catch (e) { console.error('Name sweep failed:', e.message); } };
  await nameRun(); // flagged names that appeared while the server was off, and warnings that ran out
  if (process.env.NODE_ENV !== 'test') setInterval(nameRun, 3600_000).unref(); // tests call nameSweep() themselves
  const modRun = async () => { try { const r = await moderationSweep(); if (r.unmuted || r.unsuspended || r.ipBansDropped) console.log('Moderation sweep:', JSON.stringify(r)); } catch (e) { console.error('Moderation sweep failed:', e.message); } };
  await modRun(); // mutes and suspensions that ran out while the server was off
  if (process.env.NODE_ENV !== 'test') setInterval(modRun, 60_000).unref(); // tests call moderationSweep() themselves
  const deleteRun = async () => { try { const r = await deletionSweep(); if (r.deleted) console.log('Account deletion:', JSON.stringify(r)); } catch (e) { console.error('Deletion sweep failed:', e.message); } };
  await deleteRun(); // deletions that came due while the server was off
  if (process.env.NODE_ENV !== 'test') setInterval(deleteRun, 3600_000).unref(); // tests call deletionSweep() themselves
  // free storage limit: load the last one, work out the new one now and then every 6 hours; people who just went over it get the warning pushed to them,
  // and every free person gets the new limit (and the warning that older files could be removed) pushed when the cap is first on and whenever the limit changes
  await storageBudget.load();
  store.setPoolLimit(() => storageBudget.poolBytes()); // the R2 pool is what the money allows (db.js uses it only with the VM disk on and STORAGE_LIMIT_GB unset)
  const budgetRun = async () => {
    try {
      await storageBudget.run(
        (ids) => { for (const id of ids) if (storageApi) storageApi.push(id); },
        (ids) => { for (const id of ids) if (storageApi) storageApi.push(id); },
      );
    }
    catch (e) { console.error('Storage budget run failed:', e.message); }
  };
  await budgetRun();
  if (process.env.NODE_ENV !== 'test') setInterval(budgetRun, 6 * 3600_000).unref();
  // Storage > Auto-remove (optional, off for everybody until they turn it on): hourly, each person's own old messages/files go
  const autoRun = async () => { try { const r = storageApi ? await storageApi.sweepAuto() : null; if (r && (r.messages || r.files)) console.log('Auto-remove:', JSON.stringify(r)); } catch (e) { console.error('Auto-remove sweep failed:', e.message); } };
  await autoRun();
  if (process.env.NODE_ENV !== 'test') setInterval(autoRun, 3600_000).unref();
  const eventSweep = () => { try { gatheringSweep(); } catch (e) { console.error('Event reminder sweep failed:', e.message); } };
  eventSweep(); // an event that came due while the server was off: a late "starting now" is dropped, one that is still useful goes out
  if (process.env.NODE_ENV !== 'test') setInterval(eventSweep, 30_000).unref(); // tests call gatheringSweep() themselves
  for (const m of Object.values(db().messages)) if (wheels.isWheel(m.wheel) && !wheels.isSpun(m.wheel)) pendingWheels.add(m.id);
  wheelSweep(); // a wheel whose time came while the server was off spins now
  if (process.env.NODE_ENV !== 'test') setInterval(() => wheelSweep(), 1000).unref(); // tests call wheelSweep() themselves
  if (process.env.NODE_ENV !== 'test') botHost.startTimers(); // due bot timers are looked for every few seconds (tests call botHost.tick() themselves)
  const recapRun = () => { try { const r = recapSweep(); if (r) console.log('Yearly recap built:', JSON.stringify(r)); } catch (e) { console.error('Recap build failed:', e.message); } };
  if (process.env.NODE_ENV !== 'test') { // tests call recapSweep() and voiceTick() themselves
    recapRun(); // 25 December may have come while the server was off
    setInterval(recapRun, 3600_000).unref(); // a safety net; the exact moment is the timer below
    // The recap opens on 25 December at 00:00 Vancouver time (recap.releaseAt), so it is built right then: a timer set for that moment, which sets the next one.
    // A timer can only wait about 24 days, so a longer wait runs the (cheap) check early and sets the timer again.
    const recapArm = () => {
      const t = now(), y = new Date(t).getUTCFullYear(), next = recap.releaseAt(t >= recap.releaseAt(y) ? y + 1 : y);
      setTimeout(() => { recapRun(); recapArm(); }, Math.min(Math.max(next - t, 0) + 500, 2 ** 31 - 1)).unref();
    };
    recapArm();
    setInterval(voiceTick, recap.VOICE_TICK_MS).unref();
  }
}
const ready = start();

if (require.main === module) {
  ready
    .then(() => httpServer.listen(PORT, () => {
      console.log(`Aduna running on port ${PORT}`);
      require('./fx').start(); // the USD to CAD rate the sales report uses: fetched now and every 6 hours (only when run for real, never in the tests)
      // Wordle and Contexto read their word lists the first time someone guesses, which made that first guess slow. Do it now, just after the server is up.
      setTimeout(() => { try { wordleLib.warm(); contextoLib.warm(contextoLib.answerFor('global', contextoLib.dayOf(Date.now()), SECRET)); } catch (e) { console.warn('Game warm-up skipped:', e.message); } }, 1500);
    }))
    .catch((e) => { console.error('Startup failed:', e.message); process.exit(1); });
}

module.exports = { httpServer, app, io, expireOldAttachments, gatheringSweep, wheelSweep, nameSweep, moderationSweep, deletionSweep, recapSweep, voiceTick, ready, loginGuard, inviteLookups, store, botHost, fetcher, referencedImages }; // loginGuard, store, referencedImages, sweepClips, gatheringSweep, wheelSweep: for the tests



