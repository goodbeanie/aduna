//! Profile badges and frames, as in allBadgeViews and wornFrame in server/index.js.
//! Supporter, event and shop badges are not ported yet, so the caller passes them in.

use serde_json::{json, Map, Value};

use crate::config::Config;
use crate::roles::{is_admin, is_creator};
use crate::text::truthy;

const MAX_WORN: usize = 6;
const GOAL: i64 = 1000;

fn flag(v: &Value, key: &str) -> bool {
    v.get(key).is_some_and(truthy)
}

fn approved(record: Option<&Value>) -> bool {
    record.and_then(|r| r.get("status")).and_then(Value::as_str) == Some("approved")
}

fn ids<'a>(u: &'a Value, key: &str) -> impl Iterator<Item = &'a str> {
    u.get(key).and_then(Value::as_array).into_iter().flatten().filter_map(Value::as_str)
}

fn fixed(id: &str, name: &str, src: &str) -> Value {
    json!({ "id": id, "name": name, "src": src, "image": null, "emoji": "", "color": "" })
}

fn or(record: &Value, key: &str, fallback: Value) -> Value {
    record.get(key).filter(|v| truthy(v)).cloned().unwrap_or(fallback)
}

fn custom(b: &Value) -> Value {
    let mut out = Map::new();
    for key in ["id", "name"] {
        if let Some(v) = b.get(key) {
            out.insert(key.into(), v.clone());
        }
    }
    out.insert("image".into(), or(b, "image", Value::Null));
    out.insert("emoji".into(), or(b, "emoji", json!("")));
    out.insert("color".into(), or(b, "color", json!("#8c6b4f")));
    Value::Object(out)
}

fn founding(u: &Value) -> Option<Value> {
    let number = u.get("founding").and_then(Value::as_i64).filter(|n| !flag(u, "bot") && (1..=GOAL).contains(n))?;
    let mut badge = fixed("founding", &format!("Founding Member #{number}"), "/badges/founding-member.png");
    badge["number"] = json!(number);
    Some(badge)
}

pub struct Records<'a> {
    pub artist: Option<&'a Value>,
    pub affiliate: Option<&'a Value>,
    pub badge: &'a dyn Fn(&str) -> Option<Value>,
}

/// Every badge a person owns, in the order they are shown.
pub fn all_badges(cfg: &Config, u: &Value, records: &Records, supporter: Vec<Value>, earned: Vec<Value>) -> Vec<Value> {
    let live = !flag(u, "bot") && !flag(u, "deleted") && !flag(u, "suspended");
    let mut out = Vec::new();
    if is_creator(cfg, u) {
        out.push(json!({ "id": "creator", "name": "Founder", "builtin": true, "image": null, "emoji": "", "color": "" }));
    }
    if !flag(u, "bot") && approved(records.artist) {
        out.push(json!({ "id": "artist", "name": "Artist", "glyph": "artist", "image": null, "emoji": "", "color": "" }));
    }
    if live && flag(u, "moderator") && !is_admin(cfg, u) {
        out.push(fixed("moderator", "Moderator", "/badges/moderator.png"));
    }
    if live && approved(records.affiliate) {
        out.push(fixed("affiliate", "Affiliate", "/badges/affiliate.svg"));
    }
    out.extend(founding(u));
    out.extend(supporter);
    let given = ids(u, "badges").filter_map(|id| (records.badge)(id));
    out.extend(given.filter(|b| !matches!(b.get("kind").and_then(Value::as_str), Some("frame" | "stickers"))).map(|b| custom(&b)));
    out.extend(earned);
    out
}

/// What other people see: the owned badges that are not hidden, six at most.
pub fn worn(u: &Value, all: &[Value]) -> Vec<Value> {
    let hidden: Vec<&str> = ids(u, "hiddenBadges").collect();
    all.iter().filter(|b| !b.get("id").and_then(Value::as_str).is_some_and(|id| hidden.contains(&id))).take(MAX_WORN).cloned().collect()
}

/// The owner's list for Settings, each marked worn or not.
pub fn owned(u: &Value, all: Vec<Value>) -> Vec<Value> {
    let on: Vec<Value> = worn(u, &all).iter().map(|b| b["id"].clone()).collect();
    all.into_iter()
        .map(|mut b| {
            b["worn"] = json!(on.contains(&b["id"]));
            b
        })
        .collect()
}

/// A frame that can still be worn: it has a picture, and an artist's item has been approved.
fn frame(records: &Records, id: &str) -> Option<Value> {
    (records.badge)(id).filter(|b| {
        let by_artist = b.get("artistId").and_then(Value::as_str).is_some_and(|a| !a.is_empty());
        b.get("kind").and_then(Value::as_str) == Some("frame") && flag(b, "image") && (!by_artist || approved(Some(b)))
    })
}

/// The picture id of the frame around the avatar, or null.
pub fn worn_frame(u: &Value, records: &Records) -> Value {
    let id = u.get("frame").and_then(Value::as_str).filter(|id| ids(u, "badges").any(|owned| owned == *id));
    id.and_then(|id| frame(records, id)).map_or(Value::Null, |b| b["image"].clone())
}

pub fn owned_frames(u: &Value, records: &Records) -> Vec<Value> {
    let on = worn_frame(u, records);
    let wearing = u.get("frame").and_then(Value::as_str);
    ids(u, "badges")
        .filter_map(|id| frame(records, id))
        .map(|b| {
            let is_on = b["id"].as_str() == wearing && on == b["image"];
            json!({ "id": b["id"], "name": b["name"], "image": b["image"], "worn": is_on })
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn shelf(id: &str) -> Option<Value> {
        match id {
            "star" => Some(json!({ "id": "star", "name": "Star" })),
            "ring" => Some(json!({ "id": "ring", "name": "Ring", "kind": "frame", "image": "img1" })),
            "draft" => Some(json!({ "id": "draft", "name": "Draft", "kind": "frame", "image": "img2", "artistId": "a", "status": "pending" })),
            _ => None,
        }
    }

    const NONE: Records = Records { artist: None, affiliate: None, badge: &shelf };

    fn names(list: &[Value]) -> Vec<&str> {
        list.iter().filter_map(|b| b["id"].as_str()).collect()
    }

    #[test]
    fn badges_come_in_order_and_frames_stay_out() {
        let cfg = Config::from_lookup(|_| None);
        let u = json!({ "founding": 7, "moderator": true, "badges": ["star", "ring", "gone"] });
        let yes = json!({ "status": "approved" });
        let records = Records { artist: Some(&yes), affiliate: Some(&yes), badge: &shelf };
        let all = all_badges(&cfg, &u, &records, vec![json!({ "id": "plus" })], vec![json!({ "id": "shop" })]);
        assert_eq!(names(&all), ["artist", "moderator", "affiliate", "founding", "plus", "star", "shop"]);
        assert_eq!(all[5]["color"], "#8c6b4f");
    }

    #[test]
    fn hidden_badges_are_owned_but_not_worn() {
        let all: Vec<Value> = (0..9).map(|n| json!({ "id": n.to_string() })).collect();
        let u = json!({ "hiddenBadges": ["0"] });
        assert_eq!(names(&worn(&u, &all)), ["1", "2", "3", "4", "5", "6"]);
        let mine = owned(&u, all);
        assert_eq!((&mine[0]["worn"], &mine[1]["worn"], &mine[8]["worn"]), (&json!(false), &json!(true), &json!(false)));
    }

    #[test]
    fn only_an_owned_and_listed_frame_is_worn() {
        assert_eq!(worn_frame(&json!({ "frame": "ring", "badges": ["ring"] }), &NONE), "img1");
        assert_eq!(worn_frame(&json!({ "frame": "ring", "badges": [] }), &NONE), Value::Null);
        assert_eq!(worn_frame(&json!({ "frame": "draft", "badges": ["draft"] }), &NONE), Value::Null);
        let mine = owned_frames(&json!({ "frame": "ring", "badges": ["ring", "draft", "star"] }), &NONE);
        assert_eq!(mine, [json!({ "id": "ring", "name": "Ring", "image": "img1", "worn": true })]);
    }
}
