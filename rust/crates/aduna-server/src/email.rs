//! Email addresses the way server/security.js treats them: tidy up, check the shape, and find the mailbox two spellings share.

/// What JS regex `\s` matches, which is not quite what `char::is_whitespace` says.
pub fn js_space(c: char) -> bool {
    matches!(c, '\t' | '\n' | '\u{b}' | '\u{c}' | '\r' | ' ' | '\u{a0}' | '\u{1680}' | '\u{2000}'..='\u{200a}' | '\u{2028}' | '\u{2029}' | '\u{202f}' | '\u{205f}' | '\u{3000}' | '\u{feff}')
}

fn bad(c: char) -> bool {
    js_space(c) || matches!(c, '@' | '<' | '>' | '(' | ')' | '[' | ']' | '\\' | ',' | ';' | ':' | '"')
}

/// `^[^BAD]+@[^BAD]+\.[^BAD]{2,}$`, counting UTF-16 units like a JS regex does.
fn shaped(e: &str) -> bool {
    let Some((local, domain)) = e.split_once('@') else { return false };
    if local.is_empty() || local.chars().any(bad) || domain.chars().any(bad) {
        return false;
    }
    domain.char_indices().any(|(i, c)| c == '.' && i > 0 && domain[i + 1..].encode_utf16().count() >= 2)
}

/// A tidy lowercase address, or None if it is not a plausible one.
pub fn clean_email(v: &str) -> Option<String> {
    let e = v.trim_matches(js_space).to_lowercase();
    if e.is_empty() || e.encode_utf16().count() > 254 || !shaped(&e) {
        return None;
    }
    let (local, domain) = e.split_once('@')?;
    if local.encode_utf16().count() > 64 || local.starts_with('.') || local.ends_with('.') || local.contains("..") {
        return None;
    }
    if domain.contains("..") || domain.starts_with('.') || domain.starts_with('-') || domain.ends_with('-') || domain.ends_with('.') {
        return None;
    }
    Some(e)
}

/// Two addresses with the same key are the same mailbox: name+tag@x.com is name@x.com, and Gmail ignores dots.
pub fn email_key(e: &str) -> String {
    let lower = e.to_lowercase();
    let mut parts = lower.split('@');
    let local = parts.next().unwrap_or("");
    let mut domain = parts.next().unwrap_or("undefined"); // what `${domain}` prints in JS when there is none
    let mut local = local.split('+').next().unwrap_or("").to_string();
    if domain == "googlemail.com" {
        domain = "gmail.com";
    }
    if domain == "gmail.com" {
        local = local.replace('.', "");
    }
    format!("{local}@{domain}")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn plausible_addresses_are_tidied() {
        assert_eq!(clean_email("  Nathan@Example.COM "), Some("nathan@example.com".into()));
        assert_eq!(clean_email("a.b+c@sub.example.org"), Some("a.b+c@sub.example.org".into()));
    }

    #[test]
    fn junk_is_refused() {
        for bad in ["", "plain", "a@b", "a@b.c", "a b@c.com", "a@b@c.com", "<a>@c.com", ".a@c.com", "a.@c.com", "a..b@c.com", "a@c..com", "a@.com", "a@-c.com", "a@c.com-", "a@c.com.", "a,b@c.com", "a@c.com;"] {
            assert_eq!(clean_email(bad), None, "{bad}");
        }
        assert_eq!(clean_email(&format!("{}@c.com", "a".repeat(65))), None);
        assert_eq!(clean_email(&format!("a@{}.com", "b".repeat(250))), None);
        assert!(clean_email(&format!("{}@c.com", "a".repeat(64))).is_some());
    }

    #[test]
    fn the_last_part_needs_two_characters() {
        assert_eq!(clean_email("a@b.co"), Some("a@b.co".into()));
        assert_eq!(clean_email("a@b.c"), None);
        assert_eq!(clean_email("a@.co"), None);
    }

    #[test]
    fn a_mailbox_has_one_key() {
        assert_eq!(email_key("Name+tag@Example.com"), "name@example.com");
        assert_eq!(email_key("n.a.m.e@gmail.com"), "name@gmail.com");
        assert_eq!(email_key("n.a.m.e+x@googlemail.com"), "name@gmail.com");
        assert_eq!(email_key("n.a.m.e@example.com"), "n.a.m.e@example.com");
    }
}
