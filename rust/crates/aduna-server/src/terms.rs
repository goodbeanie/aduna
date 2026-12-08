//! Which version of the Terms of Service people have agreed to (server/terms.js).
//! Change VERSION together with the "Last updated" date on client/public/terms.html.

use serde_json::{json, Value};

use crate::text::truthy;

pub const VERSION: &str = "2026-11-20";

pub fn stamp(at: i64) -> Value {
    json!({ "version": VERSION, "at": at })
}

/// Everyone but a bot who has not accepted the current version.
pub fn needed(u: &Value) -> bool {
    !u.get("bot").is_some_and(truthy) && u.get("termsAccepted").and_then(|t| t.get("version")).and_then(Value::as_str) != Some(VERSION)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_current_version_is_needed_by_everyone_who_has_not_accepted_it() {
        assert!(needed(&json!({})));
        assert!(needed(&json!({ "termsAccepted": { "version": "2020-01-01" } })));
        assert!(!needed(&json!({ "termsAccepted": stamp(5) })));
        assert!(!needed(&json!({ "bot": true })));
    }
}
