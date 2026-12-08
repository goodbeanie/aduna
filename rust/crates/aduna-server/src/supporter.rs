//! Supporter ranks: Spark, Plus and Premium (server/supporter.js).
//! `plan` is the plan a person pays for right now, which the storage code works out.

use serde_json::{json, Value};

use crate::text::truthy;

const DAY: i64 = 86_400_000;

pub struct Rank {
    pub id: &'static str,
    pub name: &'static str,
    pub rate: f64,
}

/// Lowest rank first.
pub const RANKS: [Rank; 3] = [
    Rank { id: "spark", name: "Aduna Spark", rate: 1.1 },
    Rank { id: "plus", name: "Aduna Plus", rate: 1.5 },
    Rank { id: "premium", name: "Aduna Premium", rate: 1.75 },
];
const GRANTABLE: [&str; 2] = ["spark", "premium"];

fn position(id: &str) -> Option<usize> {
    RANKS.iter().position(|r| r.id == id)
}

fn record(u: &Value) -> Option<&Value> {
    u.get("supporter").filter(|s| s.is_object())
}

fn stored_rank(u: &Value, now: i64) -> Option<&'static str> {
    let s = record(u)?;
    let rank = s.get("rank")?.as_str()?;
    let until = s.get("until").and_then(Value::as_f64)?;
    let rank = GRANTABLE.iter().find(|g| **g == rank)?;
    (until > now as f64).then_some(*rank)
}

/// The rank someone shows right now: the higher of a granted one and the plan they pay for.
pub fn rank_of(u: &Value, plan: Option<&str>, now: i64) -> Option<&'static str> {
    if u.is_null() || u.get("bot").is_some_and(truthy) {
        return None;
    }
    let paid = plan.and_then(position).map(|i| RANKS[i].id);
    [stored_rank(u, now), paid].into_iter().flatten().max_by_key(|id| position(id))
}

/// Plus and Premium share the Plus perks. Spark does not.
pub fn has_plus_perks(u: &Value, plan: Option<&str>, now: i64) -> bool {
    matches!(rank_of(u, plan, now), Some("plus" | "premium"))
}

/// The credit multiplier for the rank, or None when there is no rank.
pub fn rate_of(u: &Value, plan: Option<&str>, now: i64) -> Option<f64> {
    rank_of(u, plan, now).and_then(position).map(|i| RANKS[i].rate)
}

pub fn badge_views(u: &Value, plan: Option<&str>, now: i64) -> Vec<Value> {
    rank_of(u, plan, now)
        .and_then(position)
        .map(|i| json!({ "id": "supporter", "name": RANKS[i].name, "glyph": "supporter", "rank": RANKS[i].id, "image": null, "emoji": "", "color": "" }))
        .into_iter()
        .collect()
}

/// Gives or extends a rank. Time adds to what is left of the same rank, and switching rank starts from now.
/// Returns when it ends.
pub fn grant(u: &mut Value, rank: &str, days: &Value, now: i64) -> Result<i64, String> {
    if !GRANTABLE.contains(&rank) {
        return Err("Rank must be spark or premium".into());
    }
    let days = days.as_f64().filter(|d| d.fract() == 0.0 && (1.0..=366.0).contains(d)).ok_or("Days must be a whole number from 1 to 366")? as i64;
    let start = if stored_rank(u, now) == Some(rank) { record(u).and_then(|s| s.get("until")).and_then(Value::as_f64).unwrap_or(now as f64) as i64 } else { now };
    let until = start + days * DAY;
    if let Some(user) = u.as_object_mut() {
        user.insert("supporter".into(), json!({ "rank": rank, "until": until }));
    }
    Ok(until)
}

/// True when there was a granted rank to take away.
pub fn revoke(u: &mut Value) -> bool {
    let had = record(u).is_some();
    if let Some(user) = u.as_object_mut() {
        user.remove("supporter");
    }
    had
}

#[cfg(test)]
mod tests {
    use super::*;

    const NOW: i64 = 1_000_000;

    #[test]
    fn the_higher_of_the_granted_and_paid_rank_shows() {
        let spark = json!({ "supporter": { "rank": "spark", "until": NOW + 1 } });
        assert_eq!(rank_of(&spark, None, NOW), Some("spark"));
        assert_eq!(rank_of(&spark, Some("plus"), NOW), Some("plus"));
        assert_eq!(rank_of(&json!({ "supporter": { "rank": "premium", "until": NOW + 1 } }), Some("plus"), NOW), Some("premium"));
        assert_eq!(rank_of(&json!({}), Some("nonsense"), NOW), None);
    }

    #[test]
    fn a_granted_rank_ends_and_a_bot_has_none() {
        assert_eq!(rank_of(&json!({ "supporter": { "rank": "spark", "until": NOW } }), None, NOW), None);
        assert_eq!(rank_of(&json!({ "supporter": { "rank": "plus", "until": NOW + 5 } }), None, NOW), None, "plus cannot be granted");
        assert_eq!(rank_of(&json!({ "bot": true }), Some("plus"), NOW), None);
    }

    #[test]
    fn perks_and_rates_follow_the_rank() {
        let u = json!({});
        assert!(!has_plus_perks(&u, Some("spark"), NOW));
        assert!(has_plus_perks(&u, Some("plus"), NOW) && has_plus_perks(&u, Some("premium"), NOW));
        assert_eq!((rate_of(&u, Some("spark"), NOW), rate_of(&u, Some("premium"), NOW), rate_of(&u, None, NOW)), (Some(1.1), Some(1.75), None));
    }

    #[test]
    fn the_badge_names_the_rank() {
        let badge = badge_views(&json!({}), Some("plus"), NOW);
        assert_eq!(badge.len(), 1);
        assert_eq!((badge[0]["name"].as_str(), badge[0]["rank"].as_str()), (Some("Aduna Plus"), Some("plus")));
        assert!(badge_views(&json!({}), None, NOW).is_empty());
    }

    #[test]
    fn granting_adds_time_to_the_same_rank_only() {
        let mut u = json!({});
        assert_eq!(grant(&mut u, "spark", &json!(2), NOW), Ok(NOW + 2 * DAY));
        assert_eq!(grant(&mut u, "spark", &json!(3), NOW), Ok(NOW + 5 * DAY));
        assert_eq!(grant(&mut u, "premium", &json!(1), NOW), Ok(NOW + DAY));
        assert_eq!(u["supporter"]["rank"], "premium");
    }

    #[test]
    fn a_bad_grant_is_refused() {
        let mut u = json!({});
        assert_eq!(grant(&mut u, "plus", &json!(5), NOW), Err("Rank must be spark or premium".into()));
        for days in [json!(0), json!(367), json!(1.5), json!("5"), json!(null)] {
            assert_eq!(grant(&mut u, "spark", &days, NOW), Err("Days must be a whole number from 1 to 366".into()));
        }
        assert!(u.get("supporter").is_none());
    }

    #[test]
    fn revoking_says_whether_there_was_something() {
        let mut u = json!({ "supporter": { "rank": "spark", "until": 5 } });
        assert!(revoke(&mut u));
        assert!(!revoke(&mut u));
    }
}
