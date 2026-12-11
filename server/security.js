// Security helpers. Like credits.js this has no Express / Postgres imports, so server/security-test.js can test it alone.

// ---------- browser security headers ----------
// The app serves its own scripts, styles, fonts and images, plus GIFs from GIPHY, game pictures from Steam's image servers (profile game icons) and
// song covers and 30 second previews from Apple's (profile song search). Anything else is blocked, which is what
// stops an injected <script> from running or sending data elsewhere. Styles must come from our own files: an injected <style> or style="..." attribute is blocked
// (React sets inline styles through the CSSOM, which the policy does not restrict, so it needs no 'unsafe-inline').
// CSP_MODE=report-only makes the browser log violations instead of blocking (handy if a page ever looks broken);
// CSP_MODE=off sends no policy at all.
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data: blob: https://*.giphy.com https://*.steamstatic.com https://*.mzstatic.com",
  "media-src 'self' blob: https://*.giphy.com https://*.mzstatic.com https://audio-ssl.itunes.apple.com",
  "font-src 'self'",
  "connect-src 'self'",
  "worker-src 'self' blob:",
  "frame-src 'none'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

// Stripe Checkout is a redirect to Stripe's own page, so nothing of Stripe's is loaded into Aduna and the policy needs no Stripe addresses.
const originOf = (u) => { try { return new URL(String(u || '')).origin; } catch { return ''; } };
const DEFAULT_STATUS_NOTICE_URL = 'https://adunafront.nathankennethvc2.workers.dev/status-notice';
function cspFor(env) {
  const add = {};
  const put = (k, v) => { add[k] = add[k] ? `${add[k]} ${v}` : v; };
  if (env.TAX_COLLECT_IN) put('connect-src', 'https://api.bigdatacloud.net'); // checkout's "use my location" turns coordinates into a country/state
  // Turnstile on the sign-up page: its script, its frame and its reporting calls.
  if (env.TURNSTILE_SECRET && env.TURNSTILE_SITE_KEY) {
    put('script-src', 'https://challenges.cloudflare.com'); put('frame-src', 'https://challenges.cloudflare.com'); put('connect-src', 'https://challenges.cloudflare.com');
  }
  // Google AdSense (only when ADSENSE_CLIENT is a real publisher id): Google's script, its ad frames and its reporting calls.
  // If an ad ever fails to show, set CSP_MODE=report-only and read the browser console for the address that was blocked.
  if (/^ca-pub-\d{10,20}$/.test(String(env.ADSENSE_CLIENT || '').trim())) {
    put('script-src', 'https://pagead2.googlesyndication.com https://partner.googleadservices.com https://tpc.googlesyndication.com https://www.googletagservices.com https://*.google.com https://*.adtrafficquality.google');
    put('frame-src', 'https://googleads.g.doubleclick.net https://tpc.googlesyndication.com https://*.googlesyndication.com https://*.google.com https://*.doubleclick.net https://*.adtrafficquality.google');
    put('connect-src', 'https://pagead2.googlesyndication.com https://*.google.com https://*.doubleclick.net https://*.adtrafficquality.google');
    put('img-src', 'https://pagead2.googlesyndication.com https://*.google.com https://*.doubleclick.net https://*.adtrafficquality.google');
  }
  // The top banner reads the posted notice from the status site on Cloudflare (client/src/statusNotice.js has the same address).
  put('connect-src', originOf(env.STATUS_NOTICE_URL || DEFAULT_STATUS_NOTICE_URL));
  if (!Object.keys(add).length) return CSP;
  return CSP.split('; ').map((d) => { const k = d.split(' ')[0]; return add[k] ? (k === 'frame-src' ? `frame-src ${add[k]}` : `${d} ${add[k]}`) : d; }).join('; ');
}

function securityHeaders(env = process.env) {
  const mode = String(env.CSP_MODE || 'enforce').toLowerCase();
  return (req, res, next) => {
    res.removeHeader?.('X-Powered-By');
    if (mode !== 'off') res.setHeader(mode === 'report-only' ? 'Content-Security-Policy-Report-Only' : 'Content-Security-Policy', cspFor(env));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    // calls need the camera, microphone and screen share on this site only
    res.setHeader('Permissions-Policy', 'camera=(self), microphone=(self), display-capture=(self), geolocation=(' + (env.TAX_COLLECT_IN ? 'self' : '') + '), payment=(), usb=()');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    if (req.secure) res.setHeader('Strict-Transport-Security', 'max-age=15552000; includeSubDomains'); // only over HTTPS
    next();
  };
}

// ---------- email ----------
const BAD = '\\s@<>()\\[\\]\\\\,;:"';
const EMAIL = new RegExp(`^[^${BAD}]+@[^${BAD}]+\\.[^${BAD}]{2,}$`);
// A tidy lowercase address, or null if it is not a plausible one
function cleanEmail(v) {
  if (typeof v !== 'string') return null;
  const e = v.trim().toLowerCase();
  if (!e || e.length > 254 || !EMAIL.test(e)) return null;
  const [local, domain] = e.split('@');
  if (local.length > 64 || local.startsWith('.') || local.endsWith('.') || local.includes('..')) return null;
  if (domain.includes('..') || domain.startsWith('.') || domain.startsWith('-') || domain.endsWith('-') || domain.endsWith('.')) return null;
  return e;
}
// Two addresses with the same key are the same mailbox: name+tag@x.com is name@x.com, and Gmail ignores dots.
function emailKey(e) {
  let [local, domain] = String(e).toLowerCase().split('@');
  local = local.split('+')[0];
  if (domain === 'googlemail.com') domain = 'gmail.com';
  if (domain === 'gmail.com') local = local.replace(/\./g, '');
  return `${local}@${domain}`;
}

// ---------- passwords ----------
const COMMON = new Set(['password', 'password1', 'password12', 'password123', 'passw0rd', 'p@ssword', 'p@ssw0rd', '12345678', '123456789', '1234567890', '11111111', '00000000', '87654321', 'qwertyui', 'qwerty123', 'qwertyuiop', '1q2w3e4r', '1qaz2wsx', 'abc12345', 'abcd1234', 'abcdefgh', 'iloveyou', 'letmein1', 'welcome1', 'welcome123', 'admin123', 'administrator', 'monkey123', 'dragon123', 'football', 'baseball', 'superman', 'trustno1', 'sunshine', 'princess', 'whatever', 'changeme', 'aduna123', 'aduna1234', 'aduna2026']);
// null if fine, otherwise a message for the person
function weakPassword(pw, { username = '', email = '' } = {}) {
  const p = String(pw ?? ''), l = p.toLowerCase();
  if (COMMON.has(l)) return 'That password is too common. Pick something harder to guess.';
  if (new Set(p).size < 4) return 'That password is too repetitive. Mix in more different characters.';
  if (username && l.includes(String(username).toLowerCase()) && String(username).length >= 3) return 'Your password should not contain your username.';
  const local = String(email).split('@')[0].toLowerCase();
  if (local.length >= 4 && l.includes(local)) return 'Your password should not contain your email name.';
  return null;
}

// ---------- rate limits ----------
// Both limiters can be saved and restored (dump / restore), so the server can keep them in the database and a restart or redeploy does
// not wipe a lockout. `onChange` (set by the caller) is called after every change so it can schedule a save.
const MAX_KEYS = 20000, KEEP_KEYS = 15000, MAX_KEY_LEN = 300, MAX_STAMPS = 1000;
// the recent, sane timestamps of an untrusted saved list, oldest first (a time in the future is clamped to now, so a bad clock cannot lock anything for longer than the window)
const cleanStamps = (arr, windowMs, now) => (Array.isArray(arr) ? arr : [])
  .filter((t) => Number.isFinite(t) && now - t < windowMs).map((t) => Math.min(t, now)).sort((a, b) => a - b).slice(-MAX_STAMPS);
const dumpMap = (map, windowMs, now) => { const out = []; for (const [k, arr] of map) { const r = arr.filter((t) => now - t < windowMs); if (r.length) out.push([k, r]); } return out; };
function restoreMap(map, rows, windowMs, now) {
  if (!Array.isArray(rows)) return;
  for (const row of rows.slice(0, MAX_KEYS)) {
    if (!Array.isArray(row) || typeof row[0] !== 'string' || row[0].length > MAX_KEY_LEN) continue;
    const ts = cleanStamps(row[1], windowMs, now);
    if (ts.length) map.set(row[0], ts);
  }
}

// at most `limit` hits per `windowMs` for each key; true = allowed
class RateWindow {
  constructor(limit, windowMs) { this.limit = limit; this.windowMs = windowMs; this.hits = new Map(); this.onChange = null; }
  allow(key, now = Date.now()) {
    const arr = (this.hits.get(key) || []).filter((t) => now - t < this.windowMs);
    if (arr.length >= this.limit) { this.hits.set(key, arr); return false; }
    arr.push(now);
    this.hits.set(key, arr);
    if (this.hits.size > MAX_KEYS) for (const k of this.hits.keys()) { this.hits.delete(k); if (this.hits.size <= KEEP_KEYS) break; }
    if (this.onChange) this.onChange();
    return true;
  }
  dump(now = Date.now()) { return dumpMap(this.hits, this.windowMs, now); }
  restore(rows, now = Date.now()) { restoreMap(this.hits, rows, this.windowMs, now); }
}

// Failed-login lockout. Five wrong passwords for one username from one address lock that pair for 15 minutes
// (so a stranger cannot lock you out of your own account from their own connection); 25 from anywhere lock the
// username itself, which stops a spread-out guessing attack. A correct password clears the pair.
class LoginGuard {
  constructor({ perPair = 5, perName = 25, windowMs = 15 * 60_000 } = {}) {
    Object.assign(this, { perPair, perName, windowMs });
    this.pair = new Map(); this.name = new Map(); this.onChange = null;
  }
  _recent(map, key, now) { const arr = (map.get(key) || []).filter((t) => now - t < this.windowMs); arr.length ? map.set(key, arr) : map.delete(key); return arr; }
  // { blocked: false } or { blocked: true, retryAfterSec }
  check(name, ip, now = Date.now()) {
    const n = String(name || '').toLowerCase();
    let until = 0;
    for (const [arr, max] of [[this._recent(this.pair, n + '|' + ip, now), this.perPair], [this._recent(this.name, n, now), this.perName]])
      if (arr.length >= max) until = Math.max(until, arr[arr.length - max] + this.windowMs);
    return until > now ? { blocked: true, retryAfterSec: Math.ceil((until - now) / 1000) } : { blocked: false };
  }
  fail(name, ip, now = Date.now()) {
    const n = String(name || '').toLowerCase();
    for (const [map, key] of [[this.pair, n + '|' + ip], [this.name, n]]) { const arr = this._recent(map, key, now); arr.push(now); map.set(key, arr); }
    for (const map of [this.pair, this.name]) if (map.size > MAX_KEYS) for (const k of map.keys()) { map.delete(k); if (map.size <= KEEP_KEYS) break; }
    if (this.onChange) this.onChange();
  }
  success(name, ip) {
    const had = this.pair.delete(String(name || '').toLowerCase() + '|' + ip);
    if (had && this.onChange) this.onChange();
  }
  dump(now = Date.now()) { return { pair: dumpMap(this.pair, this.windowMs, now), name: dumpMap(this.name, this.windowMs, now) }; }
  restore(data, now = Date.now()) { if (data && typeof data === 'object') { restoreMap(this.pair, data.pair, this.windowMs, now); restoreMap(this.name, data.name, this.windowMs, now); } }
}

// ---------- revoked tokens (plain "log out") ----------
// Logging out used to only clear the cookie, so a copy of the token (a stolen cookie, a script's saved header) stayed valid for its full 30 days.
// Every token now carries a random id (jti). Logging out puts that id on this list, each kept only until the token would have expired anyway.
// Saved and restored with the rate limits (dump / restore / onChange) so a restart does not bring a logged-out token back to life.
const MAX_REVOKED = 100_000;
class RevokedTokens {
  constructor() { this.until = new Map(); this.onChange = null; } // jti -> time (ms) the token would have expired
  _prune(now) { for (const [k, t] of this.until) if (t <= now) this.until.delete(k); }
  // true if it was added; false for a junk id or a token that is already expired (nothing to revoke)
  add(jti, untilMs, now = Date.now()) {
    if (typeof jti !== 'string' || !jti || jti.length > 64 || !Number.isFinite(untilMs) || untilMs <= now) return false;
    this._prune(now);
    this.until.set(jti, untilMs);
    if (this.until.size > MAX_REVOKED) { // drop the ones closest to expiring: they have the least left to protect
      const drop = [...this.until].sort((a, b) => a[1] - b[1]).slice(0, this.until.size - MAX_REVOKED);
      for (const [k] of drop) this.until.delete(k);
    }
    if (this.onChange) this.onChange();
    return true;
  }
  has(jti, now = Date.now()) { const t = this.until.get(jti); return t !== undefined && t > now; }
  dump(now = Date.now()) { return [...this.until].filter(([, t]) => t > now); }
  restore(rows, now = Date.now()) {
    if (!Array.isArray(rows)) return;
    for (const row of rows.slice(0, MAX_REVOKED)) {
      if (!Array.isArray(row) || typeof row[0] !== 'string' || !row[0] || row[0].length > 64 || !Number.isFinite(row[1]) || row[1] <= now) continue;
      this.until.set(row[0], Math.min(row[1], now + 366 * 86400_000)); // saved data is untrusted: never kept longer than a token can live
    }
  }
}

// ---------- sessions ----------
// A login token carries the account's `tokenVersion` (tv). Bumping that number on the account makes every token issued
// before it stop working on the next request and the next socket connection: "log out everywhere". Tokens issued before
// this existed have no tv and count as version 0, so the upgrade logs nobody out. `jwt` is passed in (the jsonwebtoken
// module) and `getSecret` is a function because the secret is only known once the server has started.
function createSessions({ jwt, getSecret, ttl = '30d', revoked = new RevokedTokens() }) {
  const version = (u) => Number(u && u.tokenVersion) || 0;
  return {
    sign: (u) => jwt.sign({ uid: u.id, tv: version(u), jti: nodeCrypto.randomBytes(16).toString('hex') }, getSecret(), { expiresIn: ttl, algorithm: 'HS256' }),
    // the account a token belongs to, or null: bad signature, expired, revoked, or the account no longer exists
    user(token, lookup) {
      try {
        const p = jwt.verify(String(token || ''), getSecret(), { algorithms: ['HS256'] });
        if (p.jti && revoked.has(p.jti)) return null;
        const u = lookup(p.uid);
        return u && (Number(p.tv) || 0) === version(u) ? u : null;
      } catch { return null; }
    },
    // revoke every token this account has handed out so far
    bump(u) { u.tokenVersion = version(u) + 1; return u.tokenVersion; },
    // end ONE login (plain "log out"): the token's id goes on the revoked list until the token would have expired anyway.
    // true if it was added; false for a bad or expired token, or an older one without an id (those still die with "log out everywhere")
    revoke(token, now = Date.now()) {
      try {
        const p = jwt.verify(String(token || ''), getSecret(), { algorithms: ['HS256'] });
        return typeof p.jti === 'string' && Number.isFinite(p.exp) ? revoked.add(p.jti, p.exp * 1000, now) : false;
      } catch { return false; }
    },
  };
}

// ---------- session cookie ----------
// The browser app keeps its login in an httpOnly cookie, so no script on the page (an injected one included) can read or steal it.
//   * Over https the cookie is named __Host-aduna_session: the browser then insists on Secure + Path=/ + no Domain, and a sibling
//     subdomain cannot plant a cookie of that name. Over plain http (local development) it is aduna_session.
//   * SameSite=Strict: other sites cannot make the browser send it. As a second wall csrfGuard() refuses unsafe requests whose
//     Origin is another site.
const COOKIE = 'aduna_session', COOKIE_HOST = '__Host-aduna_session';
const cookieName = (secure) => (secure ? COOKIE_HOST : COOKIE);

function parseCookies(header) {
  const out = Object.create(null);
  for (const part of String(header || '').split(';')) {
    const i = part.indexOf('=');
    if (i < 1) continue;
    const k = part.slice(0, i).trim();
    if (!(k in out)) out[k] = part.slice(i + 1).trim(); // the first one wins
  }
  return out;
}
// true if the request came in over https (directly, or through a proxy that says so)
const isSecure = (headers, encrypted = false, trustProxy = true) =>
  !!encrypted || (trustProxy && String((headers || {})['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase() === 'https');
// the login token in the cookie for this kind of connection, or ''. Only the matching name counts: over https a plain
// aduna_session cookie (which another site on the domain could have planted) is ignored.
const readSessionCookie = (headers, secure) => parseCookies((headers || {}).cookie)[cookieName(secure)] || '';
const hasSessionCookie = (headers) => { const c = parseCookies((headers || {}).cookie); return !!(c[COOKIE] || c[COOKIE_HOST]); };
const sessionCookie = (token, { secure = false, maxAgeSec = 30 * 86400 } = {}) =>
  `${cookieName(secure)}=${token}; Path=/; Max-Age=${maxAgeSec}; HttpOnly; SameSite=Strict${secure ? '; Secure' : ''}`;
// both names are cleared so logging out works whichever way the cookie was set
const clearedSessionCookies = ({ secure = false } = {}) => [
  `${COOKIE_HOST}=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict; Secure`,
  `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict${secure ? '; Secure' : ''}`,
];

// ---------- device cookie (limits how many accounts one person can make) ----------
// A random token the browser keeps for two years, set the first time it signs up. Accounts and applications store only a hash of it, so the
// database never holds a value that could be replayed. It is not a login and carries no identity: it only lets the server count how many
// accounts were made from this browser. Clearing cookies or switching browser starts a new count, so this slows alts down; it does not make
// them impossible (nothing short of ID checks does). Plain Lax rather than Strict so it is still sent on a link from another site.
const DEVICE = 'aduna_device', DEVICE_HOST = '__Host-aduna_device';
const DEVICE_RE = /^[A-Za-z0-9_-]{43}$/;
const deviceCookieName = (secure) => (secure ? DEVICE_HOST : DEVICE);
const newDeviceToken = () => nodeCrypto.randomBytes(32).toString('base64url');
const readDeviceCookie = (headers, secure) => { const v = parseCookies((headers || {}).cookie)[deviceCookieName(secure)] || ''; return DEVICE_RE.test(v) ? v : ''; };
const deviceCookie = (token, { secure = false } = {}) => `${deviceCookieName(secure)}=${token}; Path=/; Max-Age=${2 * 365 * 86400}; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`;
const deviceKey = (token) => nodeCrypto.createHash('sha256').update('aduna-device:' + token).digest('hex');
// The Android and desktop apps send a hash of an id they read from the device (a 64-character hex string). The server hashes it again, so what is
// stored cannot be replayed as an app id either. The website has no such id. Anyone who calls the API directly can send any value, so this only
// stops people who sign up through the real apps.
const APP_DEVICE_RE = /^[0-9a-f]{64}$/;
const readAppDeviceId = (v) => (typeof v === 'string' && APP_DEVICE_RE.test(v) ? v : '');
const appDeviceKey = (id) => nodeCrypto.createHash('sha256').update('aduna-app-device:' + id).digest('hex');

// ---------- affiliate link cookie ----------
// Opening an affiliate's link (/<name>) sets this for a week and sends the visitor to sign-up, which reads it. It holds only the link name,
// which is public anyway, so there is nothing to steal; the sign-up checks the name against the affiliates before it counts.
const REF = 'aduna_ref', REF_HOST = '__Host-aduna_ref';
const REF_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const refCookieName = (secure) => (secure ? REF_HOST : REF);
const readRefCookie = (headers, secure) => { const v = parseCookies((headers || {}).cookie)[refCookieName(secure)] || ''; return v.length <= 24 && REF_RE.test(v) ? v : ''; };
const refCookie = (slug, { secure = false, days = 7 } = {}) => `${refCookieName(secure)}=${slug}; Path=/; Max-Age=${days * 86400}; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`;
const clearedRefCookie = ({ secure = false } = {}) => `${refCookieName(secure)}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`;

// A browser sends Origin on cross-site requests and on every WebSocket handshake. No Origin: not a browser, or a plain same-origin GET.
function originAllowed(origin, host) {
  if (!origin) return true;
  try { return !!host && new URL(origin).host === String(host).toLowerCase(); } catch { return false; } // "null" and junk are refused
}
// Refuses a request that changes something, carries the login cookie, and comes from another site.
function csrfGuard() {
  return (req, res, next) => {
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next();
    if (!hasSessionCookie(req.headers)) return next(); // not logged in by cookie: there is nothing to forge
    const site = String(req.headers['sec-fetch-site'] || '');
    if (site !== 'cross-site' && originAllowed(req.headers.origin, String(req.headers.host || '').toLowerCase())) return next();
    res.status(403).json({ error: 'Request blocked: it came from another site.' });
  };
}

// ---------- password-reset links ----------
// The email carries a link, not a code: <site>/reset#<token>. The token is 32 random bytes (256 bits), so it cannot be guessed;
// only its hash is stored. It sits after the # so it is never sent to a server by the browser, never lands in access logs and
// never leaks through a Referer header; the reset page reads it and POSTs it. Opening the link changes nothing by itself
// (mail scanners that "click" links are harmless): the reset happens only when the page POSTs a new password.
const nodeCrypto = require('crypto');
const RESET_TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
const newResetToken = () => nodeCrypto.randomBytes(32).toString('base64url');
const validResetToken = (t) => typeof t === 'string' && RESET_TOKEN_RE.test(t);
const resetTokenHash = (t) => nodeCrypto.createHash('sha256').update('aduna-reset-link:' + t).digest('hex');
// Where the link points. NEVER built from the Host header on a real deployment (a forged Host header would send the victim a link
// to someone else's site, with the secret in it): PUBLIC_URL, else Render's own RENDER_EXTERNAL_URL, else the default site in
// production. Only outside production (local dev, tests) does it fall back to the address of the request.
function siteOrigin({ env = process.env, protocol = 'http', host = 'localhost' } = {}) {
  const fixed = String(env.PUBLIC_URL || env.RENDER_EXTERNAL_URL || '').trim().replace(/\/+$/, '');
  if (/^https?:\/\/[^\s/]+$/i.test(fixed)) return fixed;
  if (env.NODE_ENV === 'production') return 'https://aduna.dpdns.org';
  return `${protocol}://${host}`;
}
const resetLink = (origin, token) => `${origin}/reset#${token}`;

module.exports = { CSP, securityHeaders, cleanEmail, emailKey, weakPassword, RateWindow, LoginGuard, RevokedTokens, createSessions,
  parseCookies, isSecure, readSessionCookie, hasSessionCookie, sessionCookie, clearedSessionCookies, originAllowed, csrfGuard,
  newResetToken, validResetToken, resetTokenHash, siteOrigin, resetLink,
  newDeviceToken, readDeviceCookie, deviceCookie, deviceKey, readAppDeviceId, appDeviceKey, readRefCookie, refCookie, clearedRefCookie };
