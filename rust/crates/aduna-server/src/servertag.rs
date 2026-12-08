//! Server tags: a short badge a server's managers design and members can wear beside their name (server/servertag.js).
//! `server.serverTag` is { text, bg, frame }; `user.serverTag` is the id of the server whose tag that person wears.
//! A worn tag is checked every time it is shown, so leaving the server, going private or a flagged text just stops it showing.

use std::sync::OnceLock;

use regex::Regex;
use serde_json::{json, Value};

use crate::appropriate::{flagged_tag, Words};
use crate::text::truthy;

pub const MAX_LEN: usize = 4;

fn is_hex(c: &str) -> bool {
    c.len() == 7 && c.starts_with('#') && c[1..].bytes().all(|b| b.is_ascii_hexdigit())
}

/// Black or white, whichever reads better on the background (WCAG relative luminance).
pub fn text_color_on(bg: &str) -> &'static str {
    let channel = |i: usize| {
        let v = f64::from(u8::from_str_radix(bg.get(i..i + 2).unwrap_or("00"), 16).unwrap_or(0)) / 255.0;
        if v <= 0.03928 {
            v / 12.92
        } else {
            ((v + 0.055) / 1.055).powf(2.4)
        }
    };
    let lum = 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
    if lum > 0.35 {
        "#111111"
    } else {
        "#ffffff"
    }
}

/// Checks what a manager sent. Ok(None) takes the tag away.
pub fn clean(b: &Value) -> Result<Option<Value>, String> {
    if b.is_null() {
        return Ok(None);
    }
    let Some(o) = b.as_object() else { return Err("Send the tag as { text, bg, frame }".into()) };
    let text = match o.get("text") {
        None | Some(Value::Null) => String::new(),
        Some(v) => crate::text::js_string(v),
    };
    let text = text.trim_matches(crate::email::js_space);
    if text.is_empty() {
        return Ok(None);
    }
    if text.chars().count() > MAX_LEN {
        return Err(format!("A server tag can be at most {MAX_LEN} characters"));
    }
    static LETTERS: OnceLock<Regex> = OnceLock::new();
    if !LETTERS.get_or_init(|| Regex::new(r"^[\p{L}\p{N}]+$").expect("letters pattern")).is_match(text) {
        return Err("A server tag can only use letters and numbers".into());
    }
    let Some(bg) = o.get("bg").and_then(Value::as_str).filter(|c| is_hex(c)) else { return Err("Pick a background colour for the tag".into()) };
    let frame = match o.get("frame") {
        None | Some(Value::Null) => None,
        Some(Value::String(s)) if s.is_empty() => None,
        Some(Value::String(s)) if is_hex(s) => Some(s.to_lowercase()),
        Some(_) => return Err("Pick a colour for the frame, or turn the frame off".into()),
    };
    Ok(Some(json!({ "text": text, "bg": bg.to_lowercase(), "frame": frame })))
}

/// How a server's tag is drawn. The text colour is worked out here so every screen agrees.
pub fn view(s: &Value) -> Option<Value> {
    let t = s.get("serverTag").filter(|t| t.is_object())?;
    let text = t.get("text").filter(|x| truthy(x))?;
    let bg = t.get("bg").and_then(Value::as_str).unwrap_or("");
    Some(json!({ "text": text, "bg": t["bg"], "frame": t.get("frame").filter(|f| truthy(f)).cloned().unwrap_or(Value::Null), "fg": text_color_on(bg) }))
}

fn member_of(s: &Value, uid: &str) -> bool {
    s.get("members").and_then(Value::as_array).is_some_and(|m| m.iter().any(|x| x.as_str() == Some(uid)))
}

pub fn is_public(s: &Value) -> bool {
    s.get("visibility").and_then(Value::as_str) == Some("public")
}

fn blocked(s: &Value, words: &Words) -> bool {
    s.get("serverTag").and_then(|t| t.get("text")).filter(|t| truthy(t)).is_some_and(|t| flagged_tag(&crate::text::js_string(t), words).is_some())
}

fn wearable(s: &Value, words: &Words) -> bool {
    is_public(s) && !blocked(s, words)
}

fn with_server(s: &Value, v: Value) -> Value {
    let mut out = json!({ "serverId": s["id"], "name": s["name"] });
    if let (Some(into), Some(from)) = (out.as_object_mut(), v.as_object()) {
        into.extend(from.clone());
    }
    out
}

/// The tag a person is wearing right now: it must still exist, the server must still be public, and they must still be in it.
pub fn worn_view(u: &Value, server: impl Fn(&str) -> Option<Value>, words: &Words) -> Option<Value> {
    if u.get("bot").is_some_and(truthy) {
        return None;
    }
    let sid = u.get("serverTag").and_then(Value::as_str).filter(|s| !s.is_empty())?;
    let s = server(sid)?;
    let uid = u.get("id").and_then(Value::as_str).unwrap_or("");
    if !member_of(&s, uid) || !wearable(&s, words) {
        return None;
    }
    view(&s).map(|v| with_server(&s, v))
}

/// Every tag the person could wear, for the picker in their profile.
pub fn choices_for<'a>(u: &Value, servers: impl Iterator<Item = &'a Value>, words: &Words) -> Vec<Value> {
    let uid = u.get("id").and_then(Value::as_str).unwrap_or("");
    let wearing = u.get("serverTag").and_then(Value::as_str);
    let mut out: Vec<Value> = servers
        .filter(|s| member_of(s, uid) && wearable(s, words))
        .filter_map(|s| {
            let mut v = with_server(s, view(s)?);
            v["worn"] = json!(wearing.is_some() && wearing == s.get("id").and_then(Value::as_str));
            Some(v)
        })
        .collect();
    out.sort_by_key(|v| v["name"].as_str().unwrap_or("").to_lowercase());
    out
}

/// Checks which tag a person asks to wear. Ok(None) means none.
pub fn clean_worn(id: &Value, u: &Value, server: impl Fn(&str) -> Option<Value>, words: &Words) -> Result<Option<String>, String> {
    if id.is_null() || id.as_str() == Some("") {
        return Ok(None);
    }
    let Some(id) = id.as_str() else { return Err("Pick one of your servers".into()) };
    let s = server(id).filter(|s| member_of(s, u.get("id").and_then(Value::as_str).unwrap_or("")));
    let Some(s) = s else { return Err("You can only wear the tag of a server you are in".into()) };
    if !is_public(&s) {
        return Err("Only public servers have tags you can wear".into());
    }
    if view(&s).is_none() {
        return Err("That server has no tag yet".into());
    }
    if blocked(&s, words) {
        return Err("That server tag is not allowed on Aduna".into());
    }
    Ok(Some(id.to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn words() -> Words {
        Words::from_lists("", "")
    }

    fn servers() -> Vec<Value> {
        vec![
            json!({ "id": "pub", "name": "Beta", "visibility": "public", "members": ["u1"], "serverTag": { "text": "BETA", "bg": "#000000", "frame": "#ffffff" } }),
            json!({ "id": "alpha", "name": "alpha", "visibility": "public", "members": ["u1"], "serverTag": { "text": "ALP", "bg": "#ffffff" } }),
            json!({ "id": "priv", "name": "Priv", "visibility": "private", "members": ["u1"], "serverTag": { "text": "PRIV", "bg": "#000000" } }),
            json!({ "id": "other", "name": "Other", "visibility": "public", "members": ["u2"], "serverTag": { "text": "OTH", "bg": "#000000" } }),
            json!({ "id": "rude", "name": "Rude", "visibility": "public", "members": ["u1"], "serverTag": { "text": "kms", "bg": "#000000" } }),
            json!({ "id": "bare", "name": "Bare", "visibility": "public", "members": ["u1"] }),
        ]
    }

    fn find(id: &str) -> Option<Value> {
        servers().into_iter().find(|s| s["id"] == id)
    }

    #[test]
    fn the_text_colour_follows_the_background() {
        assert_eq!(text_color_on("#000000"), "#ffffff");
        assert_eq!(text_color_on("#ffffff"), "#111111");
        assert_eq!(text_color_on("#ffcc00"), "#111111");
        assert_eq!(text_color_on("#1a1033"), "#ffffff");
    }

    #[test]
    fn a_tag_design_is_checked() {
        assert_eq!(clean(&json!(null)), Ok(None));
        assert_eq!(clean(&json!({ "text": "  " })), Ok(None));
        assert_eq!(clean(&json!({ "text": " Ab1 ", "bg": "#ABCDEF", "frame": "#FFFFFF" })), Ok(Some(json!({ "text": "Ab1", "bg": "#abcdef", "frame": "#ffffff" }))));
        assert_eq!(clean(&json!({ "text": "Ab", "bg": "#000000", "frame": "" })), Ok(Some(json!({ "text": "Ab", "bg": "#000000", "frame": null }))));
        assert_eq!(clean(&json!([1])), Err("Send the tag as { text, bg, frame }".into()));
        assert_eq!(clean(&json!({ "text": "ABCDE", "bg": "#000000" })), Err("A server tag can be at most 4 characters".into()));
        assert_eq!(clean(&json!({ "text": "A B", "bg": "#000000" })), Err("A server tag can only use letters and numbers".into()));
        assert_eq!(clean(&json!({ "text": "\u{1f600}", "bg": "#000000" })), Err("A server tag can only use letters and numbers".into()));
        assert_eq!(clean(&json!({ "text": "\u{65e5}\u{672c}", "bg": "#000000" })).map(|t| t.is_some()), Ok(true));
        assert_eq!(clean(&json!({ "text": "AB", "bg": "red" })), Err("Pick a background colour for the tag".into()));
        assert_eq!(clean(&json!({ "text": "AB", "bg": "#000000", "frame": "nope" })), Err("Pick a colour for the frame, or turn the frame off".into()));
    }

    #[test]
    fn a_server_without_a_tag_has_no_view() {
        assert_eq!(view(&find("pub").unwrap()).unwrap()["fg"], "#ffffff");
        assert!(view(&find("bare").unwrap()).is_none());
    }

    #[test]
    fn a_tag_shows_only_while_everything_still_holds() {
        let w = words();
        let wear = |id: &str| json!({ "id": "u1", "serverTag": id });
        assert_eq!(worn_view(&wear("pub"), find, &w).unwrap()["name"], "Beta");
        for id in ["priv", "other", "rude", "bare", "gone", ""] {
            assert!(worn_view(&wear(id), find, &w).is_none(), "{id}");
        }
        assert!(worn_view(&json!({ "id": "u1", "serverTag": "pub", "bot": true }), find, &w).is_none());
        assert!(worn_view(&json!({ "id": "u1" }), find, &w).is_none());
    }

    #[test]
    fn the_picker_lists_wearable_tags_by_name() {
        let w = words();
        let all = servers();
        let list = choices_for(&json!({ "id": "u1", "serverTag": "pub" }), all.iter(), &w);
        let names: Vec<&str> = list.iter().map(|v| v["name"].as_str().unwrap()).collect();
        assert_eq!(names, ["alpha", "Beta"]);
        assert_eq!((list[0]["worn"].clone(), list[1]["worn"].clone()), (json!(false), json!(true)));
    }

    #[test]
    fn asking_to_wear_a_tag_gives_a_reason_when_it_cannot() {
        let w = words();
        let me = json!({ "id": "u1" });
        assert_eq!(clean_worn(&json!(null), &me, find, &w), Ok(None));
        assert_eq!(clean_worn(&json!("pub"), &me, find, &w), Ok(Some("pub".into())));
        assert_eq!(clean_worn(&json!(5), &me, find, &w), Err("Pick one of your servers".into()));
        assert_eq!(clean_worn(&json!("other"), &me, find, &w), Err("You can only wear the tag of a server you are in".into()));
        assert_eq!(clean_worn(&json!("priv"), &me, find, &w), Err("Only public servers have tags you can wear".into()));
        assert_eq!(clean_worn(&json!("bare"), &me, find, &w), Err("That server has no tag yet".into()));
        assert_eq!(clean_worn(&json!("rude"), &me, find, &w), Err("That server tag is not allowed on Aduna".into()));
    }
}
