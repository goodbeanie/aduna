//! Founding members: the first 1,000 people to join get a number and a badge (server/founding.js).
//! These work on the list of accounts and hand back what to change, so the caller decides how to save it.

use serde_json::Value;

use crate::text::truthy;

pub const GOAL: i64 = 1000;

fn humans<'a>(users: impl Iterator<Item = &'a Value>) -> impl Iterator<Item = &'a Value> {
    users.filter(|u| !u.get("bot").is_some_and(truthy))
}

fn number(u: &Value, goal: i64) -> Option<i64> {
    u.get("founding").and_then(Value::as_i64).filter(|n| (1..=goal).contains(n))
}

/// The number a person joining right now would get, or None when all of them are taken.
/// Ask before the new account is added.
pub fn next_free<'a>(users: impl Iterator<Item = &'a Value>, goal: i64) -> Option<i64> {
    let used: Vec<i64> = humans(users).filter_map(|u| number(u, goal)).collect();
    (1..=goal).find(|n| !used.contains(n))
}

/// Numbers for people who joined before this existed or lost theirs: earliest accounts first.
/// Returns (account id, number) pairs.
pub fn backfill<'a>(users: impl Iterator<Item = &'a Value>, goal: i64) -> Vec<(String, i64)> {
    let people: Vec<&Value> = humans(users).collect();
    let mut used: Vec<i64> = people.iter().filter_map(|u| number(u, goal)).collect();
    let mut waiting: Vec<&Value> = people.into_iter().filter(|u| number(u, goal).is_none()).collect();
    let key = |u: &Value| (u.get("createdAt").and_then(Value::as_i64).unwrap_or(0), u.get("id").and_then(Value::as_str).unwrap_or("").to_string());
    waiting.sort_by_key(|u| key(u));
    let mut out = Vec::new();
    let mut n = 1;
    for u in waiting {
        while used.contains(&n) {
            n += 1;
        }
        if n > goal {
            break;
        }
        used.push(n);
        out.push((key(u).1, n));
    }
    out
}

/// (people so far, goal, left, full): what the sign-up bar shows.
pub fn progress<'a>(users: impl Iterator<Item = &'a Value>, goal: i64) -> (i64, i64, i64, bool) {
    let count = humans(users).count() as i64;
    (count, goal, (goal - count).max(0), count >= goal)
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn the_next_free_number_fills_gaps() {
        let users = [json!({ "founding": 1 }), json!({ "founding": 3 }), json!({ "bot": true, "founding": 2 })];
        assert_eq!(next_free(users.iter(), 1000), Some(2));
        assert_eq!(next_free(users.iter(), 3), Some(2));
        let full = [json!({ "founding": 1 }), json!({ "founding": 2 })];
        assert_eq!(next_free(full.iter(), 2), None);
    }

    #[test]
    fn numbers_outside_the_goal_do_not_count() {
        let users = [json!({ "founding": 0 }), json!({ "founding": 5000 }), json!({ "founding": 1.5 })];
        assert_eq!(next_free(users.iter(), 1000), Some(1));
    }

    #[test]
    fn backfill_goes_by_join_order_and_stops_at_the_goal() {
        let users = [
            json!({ "id": "c", "createdAt": 30 }),
            json!({ "id": "a", "createdAt": 10, "founding": 1 }),
            json!({ "id": "b", "createdAt": 20 }),
            json!({ "id": "d", "createdAt": 40 }),
            json!({ "id": "bot", "bot": true, "createdAt": 1 }),
        ];
        assert_eq!(backfill(users.iter(), 3), [("b".to_string(), 2), ("c".to_string(), 3)]);
        assert!(backfill(std::iter::once(&json!({ "id": "a", "founding": 1 })), 1000).is_empty());
    }

    #[test]
    fn the_bar_counts_people_only() {
        let users = [json!({}), json!({}), json!({ "bot": true })];
        assert_eq!(progress(users.iter(), 3), (2, 3, 1, false));
        assert_eq!(progress(users.iter(), 2), (2, 2, 0, true));
    }
}
