'use strict';
// What the botting check looks for in one account's own activity: messages in server channels, profile text, and how many people it reaches out to.
// Plain functions with no database or Express, so server/botsignals-test.js can feed them fakes. Direct messages and group chats are end-to-end
// encrypted, so for those only who wrote to whom and when is used, never what was written.

const linkSafe = require('./linksafe');

const DAY = 86_400_000;
const WINDOW_DAYS = 14;

const LIMITS = {
  linkShare: 0.6, linkMin: 3,     // this share of 3 or more messages carries a link to another site
  repeatSame: 3, repeatChannels: 3, // the same text this many times, or in this many channels
  burstCount: 8, burstMs: 60_000, // this many messages inside a minute
  pingMin: 3, pingMentions: 5,    // this many messages with @everyone or this many mentions
  hopServers: 4, hopMessages: 8,  // messages in this many servers while the account is under a week old
  reachSome: 10, reachMany: 25,   // different people messaged or asked to be friends in 24 hours
  newAccountMs: 3 * DAY,
};

const PROMO_RE = /\b(?:free\s+(?:nitro|robux|v-?bucks|gift\s*cards?|money|followers)|giveaway|airdrop|crypto|bitcoin|forex|invest(?:ment|\s+now)|earn\s+\$?\d+|make\s+\$?\d+|cash\s?app|whats\s?app|telegram|onlyfans|dm\s+me|click\s+(?:the\s+)?link|link\s+in\s+bio|check\s+my\s+profile|promo\s+code|verify\s+(?:here|now)|claim\s+(?:your|now))\b/i;
const LINK_RE = /\bhttps?:\/\/[^\s<>"')]+|(?<![@\w.-])(?:[a-z0-9-]+\.)+(?:com|net|org|io|gg|me|co|xyz|ru|ly|tv|app|shop|click|top|site|online|link|store|vip|fun|live|ws|cc)\b(?:\/[^\s<>"')]*)?/gi;

const isOwn = (host, own) => !!own && [...own].some((o) => host === o || host.endsWith('.' + o));

// the hosts of the links to other sites in a piece of text
function linkHosts(text, own) {
  const out = [];
  for (const m of String(text || '').match(LINK_RE) || []) {
    const host = linkSafe.hostOf(/^https?:/i.test(m) ? m : 'https://' + m);
    if (host && !isOwn(host, own)) out.push(host);
  }
  return out;
}

const textKey = (s) => String(s).trim().toLowerCase().replace(/\s+/g, ' ');
const snippet = (s) => String(s).trim().replace(/\s+/g, ' ').slice(0, 80);

// the most messages that fall inside one window of `ms`
function busiest(times, ms) {
  times.sort((a, b) => a - b);
  let best = 0;
  for (let i = 0, j = 0; i < times.length; i++) {
    while (times[i] - times[j] > ms) j++;
    best = Math.max(best, i - j + 1);
  }
  return best;
}

function profileStrings(u) {
  const out = [u.displayName, u.bio, u.pronouns];
  for (const g of Array.isArray(u.games) ? u.games : []) out.push(typeof g === 'string' ? g : g && g.name);
  return out.filter((x) => typeof x === 'string' && x);
}

// -> Map(userId -> { score, risk, reasons: [text], sample }) for accounts with at least one finding
function analyze({ users, messages, dms, friendships, now, blocked, own, skip }) {
  const since = now - WINDOW_DAYS * DAY;
  const day = now - DAY;
  const stats = new Map();
  const of = (id) => stats.get(id) || stats.set(id, { n: 0, links: 0, promo: 0, promoLink: 0, pings: 0, servers: new Set(), times: [], texts: new Map(), blockedHost: '', sample: '' }).get(id);

  for (const m of Object.values(messages || {})) {
    if (!m.authorId || m.system || (m.createdAt || 0) < since || typeof m.content !== 'string') continue;
    const s = of(m.authorId);
    s.n++; s.times.push(m.createdAt);
    if (m.serverId) s.servers.add(m.serverId);
    const hosts = linkHosts(m.content, own);
    const hit = hosts.map((h) => linkSafe.blockedBy(h, blocked)).find(Boolean);
    const promo = PROMO_RE.test(m.content);
    if (hosts.length) s.links++;
    if (promo) s.promo++;
    if (promo && hosts.length) s.promoLink++;
    if (hit && !s.blockedHost) s.blockedHost = hit;
    if (m.everyone || (m.mentions || []).length >= LIMITS.pingMentions) s.pings++;
    if ((hit || (promo && hosts.length) || m.everyone) && !s.sample) s.sample = snippet(m.content);
    const k = textKey(m.content);
    if (k.length >= 8) {
      const e = s.texts.get(k) || s.texts.set(k, { n: 0, channels: new Set(), text: m.content }).get(k);
      e.n++; e.channels.add(m.channelId);
    }
  }

  const reach = new Map(); // who an account wrote to or asked to be friends with in the last 24 hours
  const reachOf = (id) => reach.get(id) || reach.set(id, new Set()).get(id);
  for (const m of Object.values(dms || {})) if (m.from && m.to && (m.createdAt || 0) >= day) reachOf(m.from).add(m.to);
  for (const f of Object.values(friendships || {})) if (f.from && f.to && (f.createdAt || 0) >= day) reachOf(f.from).add(f.to);

  const out = new Map();
  for (const u of users) {
    if (u.bot || u.deleted || (skip && skip(u))) continue;
    const reasons = [];
    const add = (w, text) => reasons.push({ w, text });
    const s = stats.get(u.id);
    let sample = '';
    if (s) {
      if (s.blockedHost) add(8, `Posted a link to a blocked site (${s.blockedHost})`);
      if (s.promoLink) add(4, `${s.promoLink} message${s.promoLink === 1 ? '' : 's'} with a link and scam or promo wording`);
      else if (s.promo >= 2) add(2, `${s.promo} messages with scam or promo wording`);
      if (s.n >= LIMITS.linkMin && s.links / s.n >= LIMITS.linkShare) add(3, `${s.links} of ${s.n} recent messages link to other sites`);
      const rep = [...s.texts.values()].sort((a, b) => b.n - a.n)[0];
      if (rep && rep.channels.size >= LIMITS.repeatChannels) { add(4, `The same message in ${rep.channels.size} channels`); sample = sample || snippet(rep.text); }
      else if (rep && rep.n >= LIMITS.repeatSame) { add(3, `The same message sent ${rep.n} times`); sample = sample || snippet(rep.text); }
      if (s.pings >= LIMITS.pingMin) add(3, `${s.pings} messages that ping everyone or many people`);
      const burst = busiest(s.times, LIMITS.burstMs);
      if (burst >= LIMITS.burstCount) add(3, `${burst} messages inside a minute`);
      if (u.createdAt && now - u.createdAt < 7 * DAY && s.servers.size >= LIMITS.hopServers && s.n >= LIMITS.hopMessages) add(2, `Wrote in ${s.servers.size} servers in its first week`);
    }
    const people = (reach.get(u.id) || new Set()).size;
    if (people >= LIMITS.reachMany) add(5, `Reached ${people} different people in 24 hours (messages or friend requests)`);
    else if (people >= LIMITS.reachSome) add(3, `Reached ${people} different people in 24 hours (messages or friend requests)`);

    const text = profileStrings(u);
    const linkUrls = (Array.isArray(u.links) ? u.links : []).map((l) => l && l.url).filter(Boolean);
    const profHit = [...linkUrls.map((x) => linkSafe.hostOf(x)), ...text.flatMap((t) => linkHosts(t, own))].map((h) => linkSafe.blockedBy(h, blocked)).find(Boolean);
    if (profHit) add(8, `Profile links to a blocked site (${profHit})`);
    const profPromo = [...text, ...(Array.isArray(u.links) ? u.links : []).map((l) => l && l.label)].some((t) => typeof t === 'string' && PROMO_RE.test(t));
    if (profPromo) add(3, 'Profile text sounds like an ad or a scam');
    else if ([u.displayName, u.bio].some((t) => linkHosts(t, own).length)) add(2, 'Link in the display name or bio');

    if (!reasons.length) continue;
    if (u.createdAt && now - u.createdAt < LIMITS.newAccountMs) add(1, 'Account is less than 3 days old');
    const score = reasons.reduce((n, r) => n + r.w, 0);
    out.set(u.id, { score, risk: score >= 8 ? 'high' : score >= 4 ? 'medium' : 'low', reasons: reasons.sort((a, b) => b.w - a.w).map((r) => r.text), sample: sample || (s && s.sample) || '' });
  }
  return out;
}

module.exports = { LIMITS, PROMO_RE, linkHosts, busiest, analyze };
