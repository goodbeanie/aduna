//! Login tokens and the session cookie. Same format as createSessions and the cookie helpers in server/security.js,
//! so a token the Node server signed is accepted here and the other way round.

use std::collections::HashMap;
use std::sync::Mutex;

use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use hmac::{Hmac, Mac};
use indexmap::IndexMap;
use rand::RngCore;
use serde_json::{json, Value};
use sha2::Sha256;

use crate::limits::Changed;

const COOKIE: &str = "aduna_session";
const COOKIE_HOST: &str = "__Host-aduna_session";
const MAX_REVOKED: usize = 100_000;

/// A login token lives 30 days.
pub const TOKEN_TTL_S: i64 = 30 * 86_400;

pub struct Claims {
    pub uid: String,
    pub tv: i64,
    pub jti: Option<String>,
    pub exp: Option<i64>,
}

/// A token as jsonwebtoken makes it: HS256, with the account's token version and a random id so one login can be ended.
pub fn sign_token(secret: &str, uid: &str, tv: i64, jti: &str, now_s: i64) -> String {
    let head = URL_SAFE_NO_PAD.encode(r#"{"alg":"HS256","typ":"JWT"}"#);
    let body = URL_SAFE_NO_PAD.encode(json!({ "uid": uid, "tv": tv, "jti": jti, "iat": now_s, "exp": now_s + TOKEN_TTL_S }).to_string());
    let mut mac = Hmac::<Sha256>::new_from_slice(secret.as_bytes()).expect("HMAC takes a key of any length");
    mac.update(head.as_bytes());
    mac.update(b".");
    mac.update(body.as_bytes());
    format!("{head}.{body}.{}", URL_SAFE_NO_PAD.encode(mac.finalize().into_bytes()))
}

pub fn new_jti() -> String {
    let mut bytes = [0u8; 16];
    rand::thread_rng().fill_bytes(&mut bytes);
    hex::encode(bytes)
}

/// The claims of a correctly signed HS256 token that has not expired.
pub fn verify_token(secret: &str, token: &str, now_s: i64) -> Option<Claims> {
    let mut parts = token.split('.');
    let (head, body, sig) = (parts.next()?, parts.next()?, parts.next()?);
    if parts.next().is_some() {
        return None;
    }
    let header: Value = serde_json::from_slice(&URL_SAFE_NO_PAD.decode(head).ok()?).ok()?;
    if header.get("alg").and_then(Value::as_str) != Some("HS256") {
        return None;
    }
    let mut mac = Hmac::<Sha256>::new_from_slice(secret.as_bytes()).ok()?;
    mac.update(head.as_bytes());
    mac.update(b".");
    mac.update(body.as_bytes());
    mac.verify_slice(&URL_SAFE_NO_PAD.decode(sig).ok()?).ok()?;
    let claims: Value = serde_json::from_slice(&URL_SAFE_NO_PAD.decode(body).ok()?).ok()?;
    if claims.get("exp").and_then(Value::as_i64).is_some_and(|exp| exp <= now_s) {
        return None;
    }
    Some(Claims {
        uid: claims.get("uid")?.as_str()?.to_string(),
        tv: claims.get("tv").and_then(Value::as_f64).map_or(0, |n| n as i64),
        jti: claims.get("jti").and_then(Value::as_str).map(String::from),
        exp: claims.get("exp").and_then(Value::as_i64),
    })
}

/// Ids of tokens ended by a plain log out, each kept until the token would have expired anyway.
#[derive(Default)]
pub struct Revoked {
    until: Mutex<IndexMap<String, i64>>,
    changed: Changed,
}

impl Revoked {
    pub fn new(changed: Changed) -> Self {
        Self { until: Mutex::default(), changed }
    }

    pub fn has(&self, jti: &str, now_ms: i64) -> bool {
        self.until.lock().expect("revoked lock").get(jti).is_some_and(|until| *until > now_ms)
    }

    /// Ends one login. False for a junk id or a token that is already over (nothing to revoke).
    pub fn add(&self, jti: &str, until_ms: i64, now_ms: i64) -> bool {
        if jti.is_empty() || jti.len() > 64 || until_ms <= now_ms {
            return false;
        }
        let mut map = self.until.lock().expect("revoked lock");
        map.retain(|_, t| *t > now_ms);
        map.insert(jti.to_string(), until_ms);
        if map.len() > MAX_REVOKED {
            // drop the ones closest to expiring: they have the least left to protect
            let mut by_expiry: Vec<(String, i64)> = map.iter().map(|(k, t)| (k.clone(), *t)).collect();
            by_expiry.sort_by_key(|(_, t)| *t);
            for (k, _) in by_expiry.into_iter().take(map.len() - MAX_REVOKED) {
                map.shift_remove(&k);
            }
        }
        drop(map);
        self.changed.ping();
        true
    }

    /// Plain log out. False for a bad or expired token, or an old one without an id.
    pub fn end(&self, secret: &str, token: &str, now_ms: i64) -> bool {
        let Some(Claims { jti: Some(jti), exp: Some(exp), .. }) = verify_token(secret, token, now_ms / 1000) else { return false };
        self.add(&jti, exp.saturating_mul(1000), now_ms)
    }

    /// The list as it is saved: [[jti, untilMs], ...].
    pub fn dump(&self, now_ms: i64) -> Value {
        Value::Array(self.until.lock().expect("revoked lock").iter().filter(|(_, t)| **t > now_ms).map(|(k, t)| json!([k, t])).collect())
    }

    /// Loads the saved list. Saved data is untrusted, so junk rows are skipped
    /// and nothing is kept longer than a token can live.
    pub fn load(&self, rows: &Value, now_ms: i64) {
        let mut map = self.until.lock().expect("revoked lock");
        for row in rows.as_array().into_iter().flatten().take(MAX_REVOKED) {
            let (Some(jti), Some(until)) = (row.get(0).and_then(Value::as_str), row.get(1).and_then(Value::as_f64)) else { continue };
            if jti.is_empty() || jti.len() > 64 || until <= now_ms as f64 {
                continue;
            }
            map.insert(jti.to_string(), (until as i64).min(now_ms + 366 * 86_400_000));
        }
    }
}

pub fn parse_cookies(header: &str) -> HashMap<&str, &str> {
    let mut out = HashMap::new();
    for part in header.split(';') {
        let Some(i) = part.find('=') else { continue };
        if i < 1 {
            continue;
        }
        out.entry(part[..i].trim()).or_insert_with(|| part[i + 1..].trim()); // the first one wins
    }
    out
}

/// The login token in the cookie for this kind of connection. Over https only the __Host- cookie counts,
/// so a plain one planted by another site on the domain is ignored.
pub fn read_session_cookie(cookie_header: &str, secure: bool) -> String {
    let name = if secure { COOKIE_HOST } else { COOKIE };
    parse_cookies(cookie_header).get(name).map(|v| v.to_string()).unwrap_or_default()
}

/// A login cookie of either name is present (what the cross-site check looks for).
pub fn has_session_cookie(cookie_header: &str) -> bool {
    let cookies = parse_cookies(cookie_header);
    [COOKIE, COOKIE_HOST].iter().any(|name| cookies.get(name).is_some_and(|v| !v.is_empty()))
}

pub fn session_cookie(token: &str, secure: bool) -> String {
    let name = if secure { COOKIE_HOST } else { COOKIE };
    format!("{name}={token}; Path=/; Max-Age={TOKEN_TTL_S}; HttpOnly; SameSite=Strict{}", if secure { "; Secure" } else { "" })
}

/// Both names are cleared so logging out works whichever way the cookie was set.
pub fn cleared_session_cookies(secure: bool) -> [String; 2] {
    [
        format!("{COOKIE_HOST}=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict; Secure"),
        format!("{COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict{}", if secure { "; Secure" } else { "" }),
    ]
}

pub fn bearer_token(authorization: &str) -> &str {
    authorization.strip_prefix("Bearer ").unwrap_or(authorization)
}

/// True when the request came in over https through a proxy that says so (this server never terminates TLS itself).
pub fn is_secure(forwarded_proto: &str, trust_proxy: bool) -> bool {
    trust_proxy && forwarded_proto.split(',').next().is_some_and(|p| p.trim().eq_ignore_ascii_case("https"))
}

#[cfg(test)]
mod end_tests {
    use super::*;

    #[test]
    fn only_a_good_token_can_be_ended() {
        let revoked = Revoked::default();
        let token = sign_token("secret", "u1", 0, "abc", 1_000);
        assert!(!revoked.end("other", &token, 2_000_000));
        assert!(!revoked.end("secret", "junk", 2_000_000));
        assert!(!revoked.end("secret", &token, (1_000 + TOKEN_TTL_S) * 1000));
        assert!(revoked.end("secret", &token, 2_000_000));
        assert!(revoked.has("abc", 2_000_000));
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    const SECRET: &str = "0123456789abcdef0123456789abcdef";
    // signed by a separate HMAC implementation (python), payload {"uid":"u1","tv":2,"jti":"abc","exp":4102444800}
    const GOOD: &str = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJ1aWQiOiJ1MSIsInR2IjoyLCJqdGkiOiJhYmMiLCJleHAiOjQxMDI0NDQ4MDB9.dAhgdVSQNG6Hg15oGX2d_vGFQfXPCoBk5evVqyawgT0";
    const EXPIRED: &str = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJ1aWQiOiJ1MSIsInR2IjoyLCJqdGkiOiJhYmMiLCJleHAiOjE2MDAwMDAwMDB9.6qZKERMftZjN3wJadVOM4t1RreCSQQyQ8Bk8cx5c2F4";

    #[test]
    fn accepts_a_token_signed_elsewhere() {
        let c = verify_token(SECRET, GOOD, 1_700_000_000).expect("valid");
        assert_eq!((c.uid.as_str(), c.tv, c.jti.as_deref()), ("u1", 2, Some("abc")));
    }

    #[test]
    fn refuses_a_wrong_secret_an_expired_token_and_junk() {
        assert!(verify_token("another-secret-another-secret-12", GOOD, 1_700_000_000).is_none());
        assert!(verify_token(SECRET, EXPIRED, 1_700_000_000).is_none());
        assert!(verify_token(SECRET, GOOD, 4_102_444_800).is_none());
        for junk in ["", "a.b", "a.b.c", "a.b.c.d"] {
            assert!(verify_token(SECRET, junk, 0).is_none());
        }
    }

    #[test]
    fn refuses_a_token_whose_header_says_none() {
        let head = URL_SAFE_NO_PAD.encode(r#"{"alg":"none","typ":"JWT"}"#);
        let body = URL_SAFE_NO_PAD.encode(r#"{"uid":"u1","tv":0}"#);
        assert!(verify_token(SECRET, &format!("{head}.{body}."), 0).is_none());
    }

    #[test]
    fn a_token_made_here_has_the_header_node_writes_and_verifies() {
        let t = sign_token(SECRET, "u9", 3, "jti9", 1_700_000_000);
        assert_eq!(t.split('.').next(), GOOD.split('.').next());
        let c = verify_token(SECRET, &t, 1_700_000_001).expect("valid");
        assert_eq!((c.uid.as_str(), c.tv, c.jti.as_deref()), ("u9", 3, Some("jti9")));
        assert!(verify_token(SECRET, &t, 1_700_000_000 + TOKEN_TTL_S).is_none(), "gone after 30 days");
        assert!(verify_token("another-secret-another-secret-12", &t, 1_700_000_001).is_none());
        assert_eq!((new_jti().len(), new_jti() == new_jti()), (32, false));
    }

    #[test]
    fn revoked_ids_load_and_expire() {
        let r = Revoked::default();
        r.load(&json!([["live", 2000], ["old", 500], ["", 3000], [7, 3000], ["far", 9_999_999_999_999_i64]]), 1000);
        assert!(r.has("live", 1000));
        assert!(!r.has("live", 2000));
        assert!(!r.has("old", 100));
        assert!(!r.has("", 100));
        assert!(r.has("far", 1000) && !r.has("far", 1000 + 367 * 86_400_000));
    }

    #[test]
    fn logging_out_adds_the_id_until_the_token_would_have_expired() {
        let r = Revoked::default();
        assert!(r.add("abc", 5000, 1000));
        assert!(r.has("abc", 4999) && !r.has("abc", 5000));
        assert!(!r.add("", 5000, 1000) && !r.add("x", 1000, 1000) && !r.add(&"x".repeat(65), 5000, 1000));
        assert!(r.add("def", 9000, 6000), "adding prunes what ran out");
        assert_eq!(r.dump(6000), json!([["def", 9000]]));
    }

    #[test]
    fn the_saved_list_loads_back() {
        let a = Revoked::default();
        a.add("one", 5000, 1000);
        a.add("two", 6000, 1000);
        let b = Revoked::default();
        b.load(&a.dump(1000), 1000);
        assert!(b.has("one", 1000) && b.has("two", 1000));
        assert_eq!(b.dump(1000), a.dump(1000));
    }

    #[test]
    fn cookie_name_depends_on_https_and_the_first_one_wins() {
        let h = "a=1; aduna_session=plain; __Host-aduna_session=host; aduna_session=second";
        assert_eq!(read_session_cookie(h, false), "plain");
        assert_eq!(read_session_cookie(h, true), "host");
        assert_eq!(read_session_cookie("aduna_session=x", true), "");
    }

    #[test]
    fn a_login_cookie_of_either_name_counts_when_it_has_a_value() {
        assert!(has_session_cookie("x=1; aduna_session=t"));
        assert!(has_session_cookie("__Host-aduna_session=t"));
        assert!(!has_session_cookie("aduna_session=; other=1"));
        assert!(!has_session_cookie(""));
    }

    #[test]
    fn the_cookie_is_written_like_node_writes_it() {
        assert_eq!(session_cookie("T", false), "aduna_session=T; Path=/; Max-Age=2592000; HttpOnly; SameSite=Strict");
        assert_eq!(session_cookie("T", true), "__Host-aduna_session=T; Path=/; Max-Age=2592000; HttpOnly; SameSite=Strict; Secure");
        let [host, plain] = cleared_session_cookies(false);
        assert_eq!(host, "__Host-aduna_session=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict; Secure");
        assert_eq!(plain, "aduna_session=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict");
    }

    #[test]
    fn https_comes_from_the_proxy_header_only_when_trusted() {
        assert!(is_secure("https", true));
        assert!(is_secure("HTTPS, http", true));
        assert!(!is_secure("https", false));
        assert!(!is_secure("http", true));
        assert!(!is_secure("", true));
    }

    #[test]
    fn bearer_prefix_is_dropped() {
        assert_eq!(bearer_token("Bearer abc"), "abc");
        assert_eq!(bearer_token("abc"), "abc");
    }
}
