//! Spin the wheel on channel messages (server/wheels.js). A wheel lives on its message as `wheel`:
//! { title, options: [text], spinAt: ms, spunAt: ms or null, winner: index or null }
//! The winner is not chosen until the spin time comes, so nobody can see it early.

use serde_json::{json, Value};

use crate::text::{collapse_spaces, len16};

pub const TITLE_MAX: usize = 200;
pub const OPTION_MAX: usize = 100;
pub const MIN_OPTIONS: usize = 2;
pub const MAX_OPTIONS: usize = 500;
pub const MIN_SECS: i64 = 5;
pub const MAX_DAYS: i64 = 30;

/// What a client sent, as a clean wheel. Nothing from `input` is kept as it came.
pub fn clean_wheel(input: &Value, now: i64) -> Result<Value, String> {
    let Some(input) = input.as_object() else { return Err("Bad wheel".into()) };
    let title = input.get("title").and_then(Value::as_str).map(collapse_spaces).unwrap_or_default();
    if title.is_empty() {
        return Err("A wheel needs a title".into());
    }
    if len16(&title) > TITLE_MAX {
        return Err(format!("The title can be at most {TITLE_MAX} characters"));
    }
    let Some(raw) = input.get("options").and_then(Value::as_array).filter(|o| o.len() <= MAX_OPTIONS * 2) else { return Err("Bad wheel options".into()) };
    let mut options = Vec::new();
    for option in raw {
        let Some(text) = option.as_str() else { return Err("Bad wheel options".into()) };
        let text = collapse_spaces(text);
        if text.is_empty() {
            continue;
        }
        if len16(&text) > OPTION_MAX {
            return Err(format!("Each option can be at most {OPTION_MAX} characters"));
        }
        options.push(text);
    }
    if options.len() < MIN_OPTIONS {
        return Err(format!("A wheel needs at least {MIN_OPTIONS} options"));
    }
    if options.len() > MAX_OPTIONS {
        return Err(format!("A wheel can have at most {MAX_OPTIONS} options"));
    }
    let Some(at) = input.get("spinAt").and_then(Value::as_f64).filter(|a| a.is_finite()) else { return Err("Pick a time for the spin".into()) };
    if at < (now + MIN_SECS * 1000) as f64 {
        return Err("The spin time has to be in the future".into());
    }
    if at > (now + MAX_DAYS * 86_400_000) as f64 {
        return Err(format!("The spin can be at most {MAX_DAYS} days away"));
    }
    Ok(json!({ "title": title, "options": options, "spinAt": at.round() as i64, "spunAt": null, "winner": null }))
}

pub fn is_wheel(w: &Value) -> bool {
    w.is_object() && w.get("options").is_some_and(Value::is_array) && w.get("spinAt").is_some_and(Value::is_number)
}

/// A wheel with no `spunAt` at all counts as spun, as in Node (`spunAt !== null`).
pub fn is_spun(w: &Value) -> bool {
    is_wheel(w) && w.get("spunAt") != Some(&Value::Null)
}

pub fn is_due(w: &Value, now: i64) -> bool {
    is_wheel(w) && !is_spun(w) && w.get("spinAt").and_then(Value::as_f64).is_some_and(|at| at <= now as f64)
}

/// Picks the winner when the time has come. `pick(n)` returns a whole number from 0 to n - 1.
/// True when this call did the spin.
pub fn spin_due(w: &mut Value, pick: impl FnOnce(usize) -> usize, now: i64) -> bool {
    if !is_due(w, now) {
        return false;
    }
    let count = w["options"].as_array().map_or(0, Vec::len);
    if count < 1 {
        return false;
    }
    let i = pick(count);
    if i >= count {
        return false;
    }
    w["winner"] = json!(i);
    w["spunAt"] = json!(now);
    true
}

/// One line for notifications and reply previews.
pub fn wheel_preview(w: &Value) -> String {
    if is_wheel(w) {
        format!("Wheel: {}", crate::text::js_string(&w["title"]))
    } else {
        String::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const NOW: i64 = 1_000_000;

    fn input() -> Value {
        json!({ "title": "  Who  goes first? ", "options": ["Ann", " Bo ", "", "Cy"], "spinAt": NOW + 60_000 })
    }

    #[test]
    fn a_wheel_is_cleaned() {
        let w = clean_wheel(&input(), NOW).unwrap();
        assert_eq!(w, json!({ "title": "Who goes first?", "options": ["Ann", "Bo", "Cy"], "spinAt": NOW + 60_000, "spunAt": null, "winner": null }));
    }

    #[test]
    fn bad_wheels_get_a_sentence() {
        let with = |key: &str, v: Value| {
            let mut i = input();
            i[key] = v;
            clean_wheel(&i, NOW).unwrap_err()
        };
        assert_eq!(clean_wheel(&json!(null), NOW).unwrap_err(), "Bad wheel");
        assert_eq!(with("title", json!(" ")), "A wheel needs a title");
        assert_eq!(with("options", json!(["a"])), "A wheel needs at least 2 options");
        assert_eq!(with("options", json!(["a", 1])), "Bad wheel options");
        assert_eq!(with("spinAt", json!("soon")), "Pick a time for the spin");
        assert_eq!(with("spinAt", json!(NOW + 4_999)), "The spin time has to be in the future");
        assert_eq!(with("spinAt", json!(NOW + 31 * 86_400_000)), "The spin can be at most 30 days away");
        assert_eq!(with("title", json!("x".repeat(201))), "The title can be at most 200 characters");
        assert_eq!(with("options", json!(["a", "b".repeat(101)])), "Each option can be at most 100 characters");
        let many: Vec<String> = (0..501).map(|i| format!("o{i}")).collect();
        assert_eq!(with("options", json!(many)), "A wheel can have at most 500 options");
    }

    #[test]
    fn the_winner_waits_for_the_time() {
        let mut w = clean_wheel(&input(), NOW).unwrap();
        assert!(!is_due(&w, NOW));
        assert!(!spin_due(&mut w, |_| 0, NOW));
        assert_eq!(w["winner"], Value::Null);
        assert!(is_due(&w, NOW + 60_000));
        assert!(spin_due(&mut w, |n| n - 1, NOW + 60_001));
        assert_eq!((w["winner"].clone(), w["spunAt"].clone()), (json!(2), json!(NOW + 60_001)));
        assert!(is_spun(&w));
        assert!(!spin_due(&mut w, |_| 0, NOW + 70_000), "a wheel spins once");
    }

    #[test]
    fn a_pick_out_of_range_spins_nothing() {
        let mut w = clean_wheel(&input(), NOW).unwrap();
        assert!(!spin_due(&mut w, |n| n, NOW + 60_000));
        assert_eq!(w["spunAt"], Value::Null);
    }

    #[test]
    fn only_wheels_have_previews() {
        assert_eq!(wheel_preview(&clean_wheel(&input(), NOW).unwrap()), "Wheel: Who goes first?");
        assert_eq!(wheel_preview(&json!({})), "");
        assert!(!is_wheel(&json!({ "options": [], "spinAt": "x" })));
    }
}
