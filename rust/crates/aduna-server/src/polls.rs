//! Polls on channel messages (server/polls.js). A poll lives on its message as `poll`:
//! { question, multi, options: [{ id: "o0", text, votes: [userId] }], closesAt: ms or null, closed, closedAt?, closedBy? }

use std::collections::HashSet;

use serde_json::{json, Value};

use crate::text::{collapse_spaces, len16};

pub const QUESTION_MAX: usize = 300;
pub const OPTION_MAX: usize = 100;
pub const MIN_OPTIONS: usize = 2;
pub const MAX_OPTIONS: usize = 10;
pub const MAX_HOURS: f64 = 24.0 * 30.0;

/// What a client sent, as a clean poll. Nothing from `input` is kept as it came.
pub fn clean_poll(input: &Value, now: i64) -> Result<Value, String> {
    let Some(input) = input.as_object() else { return Err("Bad poll".into()) };
    let question = input.get("question").and_then(Value::as_str).map(collapse_spaces).unwrap_or_default();
    if question.is_empty() {
        return Err("A poll needs a question".into());
    }
    if len16(&question) > QUESTION_MAX {
        return Err(format!("The question can be at most {QUESTION_MAX} characters"));
    }
    let Some(options) = input.get("options").and_then(Value::as_array).filter(|o| o.len() <= 50) else { return Err("Bad poll options".into()) };
    let mut texts = Vec::new();
    for option in options {
        let Some(raw) = option.as_str() else { return Err("Bad poll options".into()) };
        let text = collapse_spaces(raw);
        if text.is_empty() {
            continue;
        }
        if len16(&text) > OPTION_MAX {
            return Err(format!("Each option can be at most {OPTION_MAX} characters"));
        }
        texts.push(text);
    }
    if texts.len() < MIN_OPTIONS {
        return Err(format!("A poll needs at least {MIN_OPTIONS} options"));
    }
    if texts.len() > MAX_OPTIONS {
        return Err(format!("A poll can have at most {MAX_OPTIONS} options"));
    }
    if texts.iter().map(|t| t.to_lowercase()).collect::<HashSet<_>>().len() != texts.len() {
        return Err("Every option must be different".into());
    }
    let mut closes_at = Value::Null;
    if let Some(hours) = input.get("hours").filter(|h| !h.is_null()) {
        let ok = hours.as_f64().filter(|h| h.is_finite() && *h >= 1.0 && *h <= MAX_HOURS);
        let Some(h) = ok else { return Err(format!("A poll can run for 1 hour up to {} days", MAX_HOURS / 24.0)) };
        closes_at = json!(now + (h * 3_600_000.0).round() as i64);
    }
    let options: Vec<Value> = texts.iter().enumerate().map(|(i, text)| json!({ "id": format!("o{i}"), "text": text, "votes": [] })).collect();
    Ok(json!({
        "question": question,
        "multi": input.get("multi") == Some(&Value::Bool(true)),
        "options": options,
        "closesAt": closes_at,
        "closed": false,
    }))
}

pub fn is_ended(poll: &Value, now: i64) -> bool {
    poll.get("closed") == Some(&Value::Bool(true)) || poll.get("closesAt").and_then(Value::as_f64).is_some_and(|at| at <= now as f64)
}

fn has_options(poll: &Value) -> bool {
    poll.get("options").is_some_and(Value::is_array)
}

/// Sets `uid`'s choice to exactly `option_ids`; an empty list takes the vote back. A single-choice poll takes at most one.
pub fn cast_vote(poll: &mut Value, uid: &str, option_ids: &Value, now: i64) -> Result<(), String> {
    if !has_options(poll) {
        return Err("This message has no poll".into());
    }
    if is_ended(poll, now) {
        return Err("This poll has ended".into());
    }
    let listed = option_ids.as_array().filter(|l| l.len() <= MAX_OPTIONS && l.iter().all(Value::is_string));
    let Some(listed) = listed else { return Err("Bad vote".into()) };
    let mut ids: Vec<&str> = Vec::new();
    for id in listed.iter().filter_map(Value::as_str) {
        if !ids.contains(&id) {
            ids.push(id);
        }
    }
    let options = poll["options"].as_array().expect("checked above");
    if ids.iter().any(|id| !options.iter().any(|o| o.get("id").and_then(Value::as_str) == Some(id))) {
        return Err("Unknown option".into());
    }
    let multi = poll.get("multi").is_some_and(crate::text::truthy);
    if !multi && ids.len() > 1 {
        return Err("Pick one option".into());
    }
    for option in poll["options"].as_array_mut().expect("checked above") {
        let picked = option.get("id").and_then(Value::as_str).is_some_and(|id| ids.contains(&id));
        let mut votes: Vec<Value> = option.get("votes").and_then(Value::as_array).cloned().unwrap_or_default();
        votes.retain(|v| v.as_str() != Some(uid));
        if picked {
            votes.push(json!(uid));
        }
        option["votes"] = Value::Array(votes);
    }
    Ok(())
}

pub fn close_poll(poll: &mut Value, by: &str, now: i64) -> Result<(), String> {
    if !has_options(poll) {
        return Err("This message has no poll".into());
    }
    if is_ended(poll, now) {
        return Err("This poll has already ended".into());
    }
    poll["closed"] = json!(true);
    poll["closedAt"] = json!(now);
    poll["closedBy"] = json!(by);
    Ok(())
}

/// One line for notifications and reply previews.
pub fn poll_preview(poll: &Value) -> String {
    match poll.get("question").filter(|q| !q.is_null()) {
        Some(q) => format!("Poll: {}", crate::text::js_string(q)),
        None => String::new(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn two() -> Value {
        json!({ "question": "  Pizza   or\ttacos? ", "options": ["Pizza", " Tacos ", "", "  "], "hours": 2, "multi": true })
    }

    #[test]
    fn a_poll_is_cleaned_and_given_ids() {
        let poll = clean_poll(&two(), 1000).unwrap();
        assert_eq!(poll["question"], "Pizza or tacos?");
        assert_eq!(poll["multi"], true);
        assert_eq!(poll["options"], json!([{ "id": "o0", "text": "Pizza", "votes": [] }, { "id": "o1", "text": "Tacos", "votes": [] }]));
        assert_eq!(poll["closesAt"], 1000 + 2 * 3_600_000);
        assert_eq!(poll["closed"], false);
    }

    #[test]
    fn a_poll_without_a_time_never_closes_by_itself() {
        let poll = clean_poll(&json!({ "question": "q", "options": ["a", "b"] }), 0).unwrap();
        assert_eq!(poll["closesAt"], Value::Null);
        assert_eq!(poll["multi"], false);
        assert!(!is_ended(&poll, i64::MAX));
    }

    #[test]
    fn bad_polls_get_a_sentence() {
        let err = |v: Value| clean_poll(&v, 0).unwrap_err();
        assert_eq!(err(json!([])), "Bad poll");
        assert_eq!(err(json!({ "question": " ", "options": ["a", "b"] })), "A poll needs a question");
        assert_eq!(err(json!({ "question": "q", "options": "a" })), "Bad poll options");
        assert_eq!(err(json!({ "question": "q", "options": ["a", 5] })), "Bad poll options");
        assert_eq!(err(json!({ "question": "q", "options": ["a", ""] })), "A poll needs at least 2 options");
        assert_eq!(err(json!({ "question": "q", "options": ["a", "A"] })), "Every option must be different");
        assert_eq!(err(json!({ "question": "q", "options": ["a", "b"], "hours": 0 })), "A poll can run for 1 hour up to 30 days");
        assert_eq!(err(json!({ "question": "q", "options": ["a", "b"], "hours": "2" })), "A poll can run for 1 hour up to 30 days");
        let long = "x".repeat(301);
        assert_eq!(err(json!({ "question": long, "options": ["a", "b"] })), "The question can be at most 300 characters");
        let many: Vec<String> = (0..11).map(|i| format!("o{i}")).collect();
        assert_eq!(err(json!({ "question": "q", "options": many })), "A poll can have at most 10 options");
        let wide: Vec<String> = (0..51).map(|i| format!("o{i}")).collect();
        assert_eq!(err(json!({ "question": "q", "options": wide })), "Bad poll options");
    }

    #[test]
    fn a_vote_replaces_the_last_one() {
        let mut poll = clean_poll(&two(), 0).unwrap();
        cast_vote(&mut poll, "u1", &json!(["o0", "o1", "o0"]), 1).unwrap();
        assert_eq!(poll["options"][0]["votes"], json!(["u1"]));
        assert_eq!(poll["options"][1]["votes"], json!(["u1"]));
        cast_vote(&mut poll, "u1", &json!(["o1"]), 1).unwrap();
        assert_eq!(poll["options"][0]["votes"], json!([]));
        cast_vote(&mut poll, "u2", &json!(["o1"]), 1).unwrap();
        assert_eq!(poll["options"][1]["votes"], json!(["u1", "u2"]));
        cast_vote(&mut poll, "u1", &json!([]), 1).unwrap();
        assert_eq!(poll["options"][1]["votes"], json!(["u2"]));
    }

    #[test]
    fn a_vote_is_checked() {
        let mut poll = clean_poll(&json!({ "question": "q", "options": ["a", "b"] }), 0).unwrap();
        assert_eq!(cast_vote(&mut poll, "u", &json!(["o0", "o1"]), 1), Err("Pick one option".into()));
        assert_eq!(cast_vote(&mut poll, "u", &json!(["nope"]), 1), Err("Unknown option".into()));
        assert_eq!(cast_vote(&mut poll, "u", &json!("o0"), 1), Err("Bad vote".into()));
        assert_eq!(cast_vote(&mut poll, "u", &json!([1]), 1), Err("Bad vote".into()));
        assert_eq!(cast_vote(&mut json!({}), "u", &json!([]), 1), Err("This message has no poll".into()));
    }

    #[test]
    fn an_ended_poll_takes_no_votes() {
        let mut timed = clean_poll(&two(), 0).unwrap();
        assert_eq!(cast_vote(&mut timed, "u", &json!(["o0"]), 2 * 3_600_000), Err("This poll has ended".into()));
        let mut poll = clean_poll(&two(), 0).unwrap();
        close_poll(&mut poll, "owner", 5).unwrap();
        assert_eq!((poll["closed"].clone(), poll["closedAt"].clone(), poll["closedBy"].clone()), (json!(true), json!(5), json!("owner")));
        assert_eq!(close_poll(&mut poll, "owner", 6), Err("This poll has already ended".into()));
        assert_eq!(cast_vote(&mut poll, "u", &json!(["o0"]), 6), Err("This poll has ended".into()));
    }

    #[test]
    fn the_preview_is_one_line() {
        assert_eq!(poll_preview(&json!({ "question": "Lunch?" })), "Poll: Lunch?");
        assert_eq!(poll_preview(&Value::Null), "");
    }
}
