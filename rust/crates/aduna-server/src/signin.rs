//! The checks behind logging in: which account was meant, the password, and the second factor.

use std::sync::OnceLock;

use hmac::{Hmac, Mac};
use serde_json::{json, Value};
use sha1::Sha1;
use sha2::{Digest, Sha256};

use crate::email::{clean_email, js_space};
use crate::text::truthy;

const ALPHA: &str = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const PERIOD_MS: i64 = 30_000;

fn field<'a>(u: &'a Value, key: &str) -> &'a str {
    u.get(key).and_then(Value::as_str).unwrap_or("")
}

/// A username or an email address. A verified address wins, and anything still shared finds nobody.
pub fn find_login_user<'a>(users: impl Iterator<Item = &'a Value>, typed: &str) -> Option<&'a Value> {
    let mut live = users.filter(|u| !["bot", "deleted"].iter().any(|k| u.get(*k).is_some_and(truthy)));
    if !typed.contains('@') {
        let name = typed.to_lowercase();
        return live.find(|u| field(u, "username").to_lowercase() == name);
    }
    let email = clean_email(typed)?;
    let hits: Vec<&Value> = live.filter(|u| clean_email(field(u, "email")).as_ref() == Some(&email)).collect();
    let verified: Vec<&Value> = hits.iter().copied().filter(|u| u.get("emailVerified") == Some(&Value::Bool(true))).collect();
    let pool = if verified.is_empty() { hits } else { verified };
    (pool.len() == 1).then(|| pool[0])
}

/// Slow on purpose, so call it off the async threads. With no hash it still does one comparison,
/// which keeps a wrong username from answering faster than a wrong password.
pub fn password_matches(password: &str, hash: Option<&str>) -> bool {
    static DUMMY: OnceLock<String> = OnceLock::new();
    match hash {
        Some(hash) => bcrypt::verify(password, hash).unwrap_or(false),
        None => {
            let dummy = DUMMY.get_or_init(|| bcrypt::hash("aduna-not-a-real-password", 10).expect("bcrypt"));
            let _ = bcrypt::verify(password, dummy);
            false
        }
    }
}

fn base32(text: &str) -> Option<Vec<u8>> {
    let (mut bits, mut val, mut out) = (0u32, 0u32, Vec::new());
    for c in text.to_uppercase().chars().filter(|c| !js_space(*c) && !matches!(c, '=' | '-')) {
        val = ((val << 5) | ALPHA.find(c)? as u32) & 0xfffff;
        bits += 5;
        if bits >= 8 {
            out.push((val >> (bits - 8)) as u8);
            bits -= 8;
        }
    }
    Some(out)
}

fn hotp(key: &[u8], counter: i64) -> String {
    let mut mac = Hmac::<Sha1>::new_from_slice(key).expect("HMAC takes a key of any length");
    mac.update(&(counter as u64).to_be_bytes());
    let h = mac.finalize().into_bytes();
    let o = (h[h.len() - 1] & 15) as usize;
    let bin = u32::from_be_bytes([h[o] & 0x7f, h[o + 1], h[o + 2], h[o + 3]]);
    format!("{:06}", bin % 1_000_000)
}

/// The time step a code belongs to, allowing one either side. Steps already used are refused.
fn totp_step(secret: &str, code: &str, last_step: i64, now_ms: i64) -> Option<i64> {
    let key = base32(secret)?;
    let current = now_ms / PERIOD_MS;
    let mut hit = None;
    for step in current - 1..=current + 1 {
        let diff = hotp(&key, step).bytes().zip(code.bytes()).fold(0, |d, (a, b)| d | (a ^ b));
        if diff == 0 && step > last_step {
            hit = Some(step);
        }
    }
    hit
}

fn recovery_hash(code: &str) -> String {
    hex::encode(Sha256::digest(format!("aduna-recovery:{code}")))
}

/// True when the account passes its second factor, or has none. A code that works is used up
/// in `user`, so the caller has to save the record.
pub fn second_factor_ok(user: &mut Value, raw: &str, now_ms: i64) -> bool {
    let Some(totp) = user.get_mut("totp").filter(|t| t.get("enabled").is_some_and(truthy)) else { return true };
    let code: String = raw.chars().filter(|c| !js_space(*c) && *c != '-').collect::<String>().to_lowercase();
    if code.len() == 6 && code.bytes().all(|b| b.is_ascii_digit()) {
        let last = totp.get("lastStep").and_then(Value::as_i64).unwrap_or(-1);
        let Some(step) = totp.get("secret").and_then(Value::as_str).and_then(|s| totp_step(s, &code, last, now_ms)) else { return false };
        totp["lastStep"] = json!(step);
        return true;
    }
    let hash = recovery_hash(&code);
    let Some(list) = totp.get_mut("recovery").and_then(Value::as_array_mut) else { return false };
    let Some(i) = list.iter().position(|h| h.as_str() == Some(hash.as_str())) else { return false };
    list.remove(i);
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    // the RFC 6238 test key, "12345678901234567890"
    const SECRET: &str = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";

    #[test]
    fn a_login_name_finds_one_account() {
        let users = [
            json!({ "id": "a", "username": "Ada", "email": "x@y.com" }),
            json!({ "id": "b", "username": "bob", "email": "X@y.com", "emailVerified": true }),
            json!({ "id": "c", "username": "cat", "email": "two@y.com" }),
            json!({ "id": "d", "username": "dan", "email": "two@y.com" }),
            json!({ "id": "e", "username": "eve", "deleted": true }),
        ];
        let id = |typed| find_login_user(users.iter(), typed).map(|u| field(u, "id"));
        assert_eq!(id("ADA"), Some("a"));
        assert_eq!(id("x@y.com"), Some("b"));
        assert_eq!(id("two@y.com"), None);
        assert_eq!(id("eve"), None);
    }

    #[test]
    fn passwords_are_checked_against_the_hash() {
        let hash = bcrypt::hash("password123", 4).unwrap();
        assert!(password_matches("password123", Some(&hash)));
        assert!(!password_matches("password124", Some(&hash)));
        assert!(!password_matches("password123", Some("junk")));
        assert!(!password_matches("password123", None));
    }

    #[test]
    fn an_authenticator_code_works_once() {
        let mut user = json!({ "totp": { "enabled": true, "secret": SECRET } });
        assert!(!second_factor_ok(&mut user, "000000", 59_000));
        assert!(second_factor_ok(&mut user, "287 082", 59_000));
        assert_eq!(user["totp"]["lastStep"], 1);
        assert!(!second_factor_ok(&mut user, "287082", 59_000));
    }

    #[test]
    fn a_recovery_code_is_used_up() {
        let mut user = json!({ "totp": { "enabled": true, "secret": SECRET, "recovery": [recovery_hash("abcdefgh23")] } });
        assert!(second_factor_ok(&mut user, "ABCDE-fgh23", 0));
        assert!(!second_factor_ok(&mut user, "abcde-fgh23", 0));
    }

    #[test]
    fn no_second_factor_passes() {
        assert!(second_factor_ok(&mut json!({}), "", 0));
        assert!(second_factor_ok(&mut json!({ "totp": { "enabled": false } }), "", 0));
    }
}
