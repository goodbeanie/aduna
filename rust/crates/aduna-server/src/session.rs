//! Login tokens and the session cookie. Same format as createSessions and the cookie helpers in server/security.js,
//! so a token the Node server signed is accepted here and the other way round.

use std::collections::HashMap;
use std::sync::Mutex;

use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use hmac::{Hmac, Mac};
use serde_json::Value;
use sha2::Sha256;

const COOKIE: &str = "aduna_session";
const COOKIE_HOST: &str = "__Host-aduna_session";
const MAX_REVOKED: usize = 100_000;

pub struct Claims {
    pub uid: String,
    pub tv: i64,
    pub jti: Option<String>,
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
    })
}

/// Ids of tokens ended by a plain log out, each kept until the token would have expired anyway.
#[derive(Default)]
pub struct Revoked(Mutex<HashMap<String, i64>>);

impl Revoked {
    pub fn has(&self, jti: &str, now_ms: i64) -> bool {
        self.0.lock().expect("revoked lock").get(jti).is_some_and(|until| *until > now_ms)
    }

    /// Loads the saved list ([[jti, untilMs], ...]). Saved data is untrusted, so junk rows are skipped
    /// and nothing is kept longer than a token can live.
    pub fn load(&self, rows: &Value, now_ms: i64) {
        let mut map = self.0.lock().expect("revoked lock");
        for row in rows.as_array().into_iter().flatten().take(MAX_REVOKED) {
            let (Some(jti), Some(until)) = (row.get(0).and_then(Value::as_str), row.get(1).and_then(Value::as_f64)) else { continue };
            if jti.is_empty() || jti.len() > 64 || until <= now_ms as f64 {
                continue;
            }
            map.insert(jti.to_string(), (until as i64).min(now_ms + 366 * 86_400_000));
        }
    }
}

fn parse_cookies(header: &str) -> HashMap<&str, &str> {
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

pub fn bearer_token(authorization: &str) -> &str {
    authorization.strip_prefix("Bearer ").unwrap_or(authorization)
}

/// True when the request came in over https through a proxy that says so (this server never terminates TLS itself).
pub fn is_secure(forwarded_proto: &str, trust_proxy: bool) -> bool {
    trust_proxy && forwarded_proto.split(',').next().is_some_and(|p| p.trim().eq_ignore_ascii_case("https"))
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
    fn cookie_name_depends_on_https_and_the_first_one_wins() {
        let h = "a=1; aduna_session=plain; __Host-aduna_session=host; aduna_session=second";
        assert_eq!(read_session_cookie(h, false), "plain");
        assert_eq!(read_session_cookie(h, true), "host");
        assert_eq!(read_session_cookie("aduna_session=x", true), "");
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
