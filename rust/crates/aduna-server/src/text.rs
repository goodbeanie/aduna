//! Small helpers that behave like their counterparts in server/index.js and server/db.js.

use rand::RngCore;
use serde_json::Value;

/// JS truthiness for a stored value (`if (u.bot)`).
pub fn truthy(v: &Value) -> bool {
    match v {
        Value::Null => false,
        Value::Bool(b) => *b,
        Value::Number(n) => n.as_f64().is_some_and(|f| f != 0.0 && !f.is_nan()),
        Value::String(s) => !s.is_empty(),
        _ => true,
    }
}

/// Length the way JS counts it: UTF-16 units, so an emoji is 2.
pub fn len16(s: &str) -> usize {
    s.encode_utf16().count()
}

/// A string or number from a request body as text; anything else (an object, a list, null) is ''.
pub fn str_of(v: Option<&Value>) -> String {
    match v {
        Some(Value::String(s)) => s.clone(),
        Some(Value::Number(n)) => n.to_string(),
        _ => String::new(),
    }
}

/// `clip` in index.js: the first `max` UTF-16 units (a character that would be cut in half is dropped).
pub fn clip(v: Option<&Value>, max: usize) -> String {
    let mut used = 0;
    let mut out = String::new();
    for c in str_of(v).chars() {
        used += c.len_utf16();
        if used > max {
            break;
        }
        out.push(c);
    }
    out
}

/// A name people see: plain text, no angle brackets or control characters. Too long or the wrong type is an error, not a silent cut.
pub fn clean_name(v: Option<&Value>, max: usize, what: &str) -> Result<String, String> {
    let Some(Value::String(raw)) = v else { return Err(format!("{what} must be text")) };
    let s = raw.trim();
    if len16(s) > max {
        return Err(format!("{what} can be up to {max} characters"));
    }
    if s.chars().any(|c| c == '<' || c == '>' || c <= '\u{1f}' || c == '\u{7f}') {
        return Err(format!("{what} cannot contain < or > or control characters"));
    }
    Ok(s.to_string())
}

fn random_hex<const N: usize>() -> String {
    let mut bytes = [0u8; N];
    rand::thread_rng().fill_bytes(&mut bytes);
    hex::encode(bytes)
}

/// A record id: 8 random bytes in hex.
pub fn new_id() -> String {
    random_hex::<8>()
}

pub fn invite_code() -> String {
    random_hex::<4>()
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn truthy_follows_js() {
        for v in [json!(null), json!(false), json!(0), json!("")] {
            assert!(!truthy(&v));
        }
        for v in [json!(true), json!(1), json!("x"), json!({}), json!([])] {
            assert!(truthy(&v));
        }
    }

    #[test]
    fn clip_takes_strings_and_numbers_only() {
        assert_eq!(clip(Some(&json!("abcdef")), 3), "abc");
        assert_eq!(clip(Some(&json!(12345)), 3), "123");
        assert_eq!(clip(Some(&json!({ "toString": "x" })), 3), "");
        assert_eq!(clip(Some(&json!(null)), 3), "");
        assert_eq!(clip(None, 3), "");
    }

    #[test]
    fn clip_counts_utf16_and_never_splits_a_pair() {
        assert_eq!(clip(Some(&json!("a😀b")), 2), "a");
        assert_eq!(clip(Some(&json!("a😀b")), 3), "a😀");
    }

    #[test]
    fn names_are_trimmed_and_checked() {
        assert_eq!(clean_name(Some(&json!("  Cats  ")), 40, "Server name"), Ok("Cats".into()));
        assert_eq!(clean_name(Some(&json!(5)), 40, "Server name"), Err("Server name must be text".into()));
        assert_eq!(clean_name(None, 40, "Server name"), Err("Server name must be text".into()));
        assert_eq!(clean_name(Some(&json!("abcd")), 3, "Server name"), Err("Server name can be up to 3 characters".into()));
        assert_eq!(clean_name(Some(&json!("😀😀")), 3, "Server name"), Err("Server name can be up to 3 characters".into()));
        for bad in ["a<b", "a>b", "a\u{0}b", "a\nb", "a\u{7f}b"] {
            assert_eq!(clean_name(Some(&json!(bad)), 40, "Name"), Err("Name cannot contain < or > or control characters".into()));
        }
        assert_eq!(clean_name(Some(&json!("   ")), 40, "Name"), Ok(String::new()));
    }

    #[test]
    fn ids_and_codes_have_the_node_shape() {
        let (id, code) = (new_id(), invite_code());
        assert_eq!((id.len(), code.len()), (16, 8));
        assert!(id.chars().chain(code.chars()).all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase()));
        assert_ne!(new_id(), new_id());
    }
}
