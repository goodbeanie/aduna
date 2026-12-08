//! Checks for public server listings, game names and the like (server/listing.js).

use std::collections::HashSet;
use std::sync::OnceLock;

use regex::Regex;
use serde_json::Value;
use unicode_normalization::UnicodeNormalization;

use crate::text::{js_string, truthy};

/// Ordinary words that contain a blocked word, taken out before the check that matches inside words.
const INNOCENT: [&str; 4] = ["therapist", "niggardly", "scunthorpe", "cheil"];

pub const REASONS: [&str; 5] = ["inappropriate", "spam", "illegal", "impersonation", "other"];
pub const REPORTS_TO_HIDE: usize = 5;
pub const MIN_REPORTER_AGE_MS: i64 = 24 * 3600 * 1000;
pub const REPORTS_PER_HOUR: usize = 10;
pub const MAX_DETAILS: usize = 500;

/// Lower case, accents off, and the usual look-alike digits and symbols turned back into letters.
pub fn fold(s: &str) -> String {
    s.to_lowercase()
        .nfkd()
        .filter(|c| !('\u{300}'..='\u{36f}').contains(c))
        .map(|c| match c {
            '0' => 'o',
            '1' | '!' | '|' => 'i',
            '3' => 'e',
            '4' | '@' => 'a',
            '5' | '$' => 's',
            '7' => 't',
            c => c,
        })
        .collect()
}

fn tokens(text: &str) -> Vec<String> {
    fold(text).split(|c: char| !c.is_ascii_lowercase() && !c.is_ascii_digit()).filter(|t| !t.is_empty()).map(String::from).collect()
}

/// The folded text with everything but letters and digits dropped.
pub fn squash(text: &str) -> String {
    fold(text).chars().filter(|c| c.is_ascii_lowercase() || c.is_ascii_digit()).collect()
}

/// Free text: a word is blocked when it is a whole word (a plural s is fine) or when two or three neighbouring words run
/// together into one. Names and tags (`compact`) also match longer words anywhere inside.
pub fn blocked_word(text: &str, words: &[String], compact: bool) -> Option<String> {
    let toks = tokens(text);
    let set: HashSet<&str> = words.iter().map(String::as_str).collect();
    let hit = |t: &str| set.contains(t) || t.strip_suffix('s').is_some_and(|w| set.contains(w));
    for i in 0..toks.len() {
        if hit(&toks[i]) {
            return Some(toks[i].clone());
        }
        for n in 2..=3 {
            if i + n > toks.len() {
                break;
            }
            let joined = toks[i..i + n].concat();
            if set.contains(joined.as_str()) {
                return Some(joined);
            }
        }
    }
    if compact {
        let joined: String = toks.iter().map(|t| INNOCENT.iter().fold(t.clone(), |x, w| x.replace(w, ""))).collect();
        for w in words {
            if w.encode_utf16().count() >= 5 && joined.contains(w.as_str()) {
                return Some(w.clone());
            }
        }
    }
    None
}

fn link_pattern() -> &'static Regex {
    static LINK: OnceLock<Regex> = OnceLock::new();
    LINK.get_or_init(|| {
        Regex::new(
            r"(?i)(https?://|www\.|(?-u:\b)[a-z0-9-]+\.(com|net|org|io|gg|me|ly|co|xyz|ru|cn|tk|ml|app|link|club|top|info|to)(?-u:\b)|(?-u:\b)discord\s*\.?\s*gg(?-u:\b)|(?-u:\b)invite/[a-z0-9_-]{3,})",
        )
        .expect("link pattern")
    })
}

/// Links are how listings get used for scams and for advertising other communities.
pub fn has_link(text: &str) -> bool {
    static SPACED_DOT: OnceLock<Regex> = OnceLock::new();
    static DOT_WORD: OnceLock<Regex> = OnceLock::new();
    let spaced = SPACED_DOT.get_or_init(|| Regex::new(r"\s*\.\s*").expect("dot pattern"));
    let word = DOT_WORD.get_or_init(|| Regex::new(r"(?i)\[dot\]|\(dot\)").expect("dot word pattern"));
    let plain = spaced.replace_all(text, ".");
    link_pattern().is_match(&word.replace_all(&plain, "."))
}

fn text_of(v: Option<&Value>) -> String {
    v.filter(|v| truthy(v)).map(js_string).unwrap_or_default()
}

/// None when fine, otherwise a sentence for the owner.
pub fn listing_problem(s: &Value, words: &[String]) -> Option<String> {
    let name = text_of(s.get("name"));
    let description = text_of(s.get("description"));
    if blocked_word(&name, words, true).is_some() {
        return Some("The server name is not allowed on a public listing. Rename the server or keep it unlisted.".into());
    }
    if has_link(&name) {
        return Some("A public server name cannot contain a link.".into());
    }
    if blocked_word(&description, words, false).is_some() {
        return Some("The description contains words that are not allowed on a public listing.".into());
    }
    if has_link(&description) {
        return Some("Descriptions cannot contain links. Share your invite link inside Aduna instead.".into());
    }
    for tag in s.get("tags").and_then(Value::as_array).into_iter().flatten() {
        if blocked_word(&text_of(Some(tag)), words, true).is_some() {
            return Some(format!("The tag \"{}\" is not allowed.", js_string(tag)));
        }
    }
    None
}

/// One field on its own: "name", "description" or "tags".
pub fn text_problem(kind: &str, value: &Value, words: &[String]) -> Option<String> {
    let key = match kind {
        "description" => "description",
        "tags" => "tags",
        _ => "name",
    };
    listing_problem(&serde_json::json!({ key: value }), words)
}

/// How many different reporters count toward hiding: only accounts old enough, so a batch of new ones cannot remove a server.
/// `created_at` gives the age of an account by id, or None for one that is gone.
pub fn counted_reports(reporters: impl Iterator<Item = String>, created_at: impl Fn(&str) -> Option<f64>, now: i64, min_age_ms: i64) -> usize {
    let mut seen = HashSet::new();
    for by in reporters {
        if created_at(&by).is_some_and(|at| now as f64 - at >= min_age_ms as f64) {
            seen.insert(by);
        }
    }
    seen.len()
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn words() -> Vec<String> {
        ["nazi", "porn", "killyourself", "badword"].iter().map(|w| w.to_string()).collect()
    }

    #[test]
    fn folding_undoes_the_usual_disguises() {
        assert_eq!(fold("N4z1 Caf\u{e9}"), "nazi cafe");
        assert_eq!(fold("$h!7"), "shit");
    }

    #[test]
    fn a_whole_word_or_a_run_of_words_is_blocked() {
        let w = words();
        assert_eq!(blocked_word("so much porn here", &w, false), Some("porn".into()));
        assert_eq!(blocked_word("PORNS", &w, false), Some("porns".into()));
        assert_eq!(blocked_word("kill your self", &w, false), Some("killyourself".into()));
        assert_eq!(blocked_word("a therapist", &w, false), None);
        assert_eq!(blocked_word("pornography", &w, false), None);
    }

    #[test]
    fn names_also_match_inside_longer_words_except_the_innocent_ones() {
        let w = words();
        assert_eq!(blocked_word("xXbadwordXx", &w, true), Some("badword".into()));
        assert_eq!(blocked_word("xXbadwordXx", &w, false), None);
        assert_eq!(blocked_word("Scunthorpe United", &["thorp".to_string()], true), None);
        assert_eq!(blocked_word("short", &["hort".to_string()], true), None, "words under five letters only match whole");
    }

    #[test]
    fn links_are_found_even_when_dressed_up() {
        for text in ["see https://x.io", "www.thing", "join us at cool.gg", "discord . gg", "discord gg", "click invite/abc", "cool[dot]com", "cool . com"] {
            assert!(has_link(text), "{text}");
        }
        // Node collapses spaces around dots before it turns "(dot)" into one, so spaces left around a spelled-out dot get through.
        for text in ["a normal sentence.", "hello world", "invite/ab", "version 1.2", "cool (dot) xyz"] {
            assert!(!has_link(text), "{text}");
        }
    }

    #[test]
    fn a_listing_gets_one_sentence_for_the_first_problem() {
        let w = words();
        assert_eq!(listing_problem(&json!({ "name": "Fine", "description": "ok", "tags": ["a"] }), &w), None);
        assert!(listing_problem(&json!({ "name": "badword club" }), &w).unwrap().starts_with("The server name is not allowed"));
        assert_eq!(listing_problem(&json!({ "name": "cool.com" }), &w), Some("A public server name cannot contain a link.".into()));
        assert!(listing_problem(&json!({ "description": "nazi" }), &w).unwrap().starts_with("The description contains words"));
        assert!(listing_problem(&json!({ "description": "see cool.com" }), &w).unwrap().starts_with("Descriptions cannot contain links"));
        assert_eq!(listing_problem(&json!({ "tags": ["fine", "porn"] }), &w), Some("The tag \"porn\" is not allowed.".into()));
        assert_eq!(text_problem("tags", &json!(["porn"]), &w), Some("The tag \"porn\" is not allowed.".into()));
        assert!(text_problem("description", &json!("porn"), &w).is_some());
    }

    #[test]
    fn only_old_enough_reporters_count_once() {
        let created = |id: &str| match id {
            "old" | "older" => Some(0.0),
            "new" => Some(900.0),
            _ => None,
        };
        let by = ["old", "old", "new", "gone", "older"].iter().map(|s| s.to_string());
        assert_eq!(counted_reports(by, created, 1000, 500), 2);
    }
}
