//! The appropriateness checker for names, bios and server tags (server/appropriate.js).
//! Nothing here saves anything: `plan` says what the sweep should do and touches nothing.

use serde_json::{json, Value};

use crate::listing::{blocked_word, squash};
use crate::text::{js_string, truthy};

pub const WARN_DAYS: i64 = 3;
pub const WARN_MS: i64 = WARN_DAYS * 24 * 3600 * 1000;

const BASE: [&str; 27] = [
    "nazi", "hitler", "heil", "swastika", "kkk", "porn", "nsfw", "hentai", "rape", "rapist", "nude", "nudes", "cum", "dick", "cock", "pussy", "whore", "slut", "fag", "faggot", "nigger", "nigga",
    "retard", "kys", "cp", "killyourself", "suicide",
];
const EXTRA: [&str; 38] = [
    "fuck", "fucker", "fucking", "motherfucker", "shit", "bitch", "cunt", "twat", "asshole", "dildo", "penis", "vagina", "blowjob", "handjob", "cumshot", "orgasm", "bukkake", "milf", "boobs", "titties",
    "incest", "pedo", "paedo", "pedophile", "paedophile", "molest", "raping", "kike", "chink", "spic", "gook", "tranny", "dyke", "wetback", "beaner", "whitepower", "gaschambers", "killallniggers",
];

/// Four-letter words that are rude on their own and never part of an ordinary word.
const STRICT4: [&str; 4] = ["fuck", "shit", "cunt", "twat"];
const INNOCENT4: [&str; 2] = ["shiitake", "scunthorpe"];
const TAG_BLOCKED: [&str; 8] = ["nig", "nigg", "fck", "fuk", "fuc", "xxx", "cp", "kms"];

/// The blocked words: the built-in lists plus EMOJI_BLOCKED_WORDS and NAME_BLOCKED_WORDS.
pub struct Words(pub Vec<String>);

impl Words {
    pub fn from_lists(emoji_env: &str, name_env: &str) -> Self {
        let mut out: Vec<String> = Vec::new();
        let env = |s: &str| s.to_lowercase().split(',').map(|w| w.trim().to_string()).filter(|w| !w.is_empty()).collect::<Vec<_>>();
        let all = BASE.iter().chain(EXTRA.iter()).map(|w| w.to_string()).chain(env(emoji_env)).chain(env(name_env));
        for w in all.filter(|w| !w.is_empty()) {
            if !out.contains(&w) {
                out.push(w);
            }
        }
        Self(out)
    }

    pub fn from_env() -> Self {
        let get = |k: &str| std::env::var(k).unwrap_or_default();
        Self::from_lists(&get("EMOJI_BLOCKED_WORDS"), &get("NAME_BLOCKED_WORDS"))
    }
}

#[derive(Clone, Copy, PartialEq)]
pub enum Kind {
    /// Short text with no sentences: separators are ignored and longer words match anywhere.
    Name,
    /// Free text such as a bio: whole words and short runs only.
    Text,
}

fn text_of(v: Option<&Value>) -> String {
    v.filter(|v| truthy(v)).map(js_string).unwrap_or_default()
}

pub fn flagged(value: &str, kind: Kind, words: &Words) -> Option<String> {
    if value.trim().is_empty() {
        return None;
    }
    if let Some(hit) = blocked_word(value, &words.0, kind == Kind::Name) {
        return Some(hit);
    }
    if kind == Kind::Name {
        let joined = INNOCENT4.iter().fold(squash(value), |j, w| j.replace(w, ""));
        if let Some(w) = STRICT4.iter().find(|w| joined.contains(**w)) {
            return Some(w.to_string());
        }
    }
    None
}

/// A tag is at most four characters, so cut-down slurs slip past the word list: it is also compared whole.
pub fn flagged_tag(value: &str, words: &Words) -> Option<String> {
    flagged(value, Kind::Name, words).or_else(|| TAG_BLOCKED.contains(&squash(value).as_str()).then(|| "tag".to_string()))
}

fn label(field: &str) -> Option<&'static str> {
    Some(match field {
        "username" => "username",
        "displayName" => "display name",
        "bio" => "bio",
        "server" => "server name",
        "serverTag" => "server tag",
        "channel" => "channel name",
        "category" => "category name",
        "role" => "role name",
        _ => return None,
    })
}

/// None when fine, otherwise a sentence for the person. `what` is one of the labels' keys.
pub fn problem(value: &str, what: &str, words: &Words) -> Option<String> {
    let hit = if what == "serverTag" { flagged_tag(value, words) } else { flagged(value, if what == "bio" { Kind::Text } else { Kind::Name }, words) };
    hit.map(|_| format!("That {} is not allowed on Aduna. Please choose something else.", label(what).unwrap_or("name")))
}

/// What is wrong with one account right now: field, value and for a server its id. `servers` are the ones the person owns.
pub fn scan(user: &Value, servers: &[Value], words: &Words) -> Vec<Value> {
    let flag = |k: &str| user.get(k).is_some_and(truthy);
    if user.is_null() || flag("bot") || flag("deleted") {
        return Vec::new();
    }
    let mut out = Vec::new();
    if flagged(&text_of(user.get("username")), Kind::Name, words).is_some() {
        out.push(json!({ "field": "username", "value": user.get("username") }));
    }
    if user.get("displayName").is_some_and(truthy) && user.get("displayName") != user.get("username") && flagged(&text_of(user.get("displayName")), Kind::Name, words).is_some() {
        out.push(json!({ "field": "displayName", "value": user.get("displayName") }));
    }
    if flagged(&text_of(user.get("bio")), Kind::Text, words).is_some() {
        out.push(json!({ "field": "bio", "value": user.get("bio") }));
    }
    for s in servers {
        if flagged(&text_of(s.get("name")), Kind::Name, words).is_some() {
            out.push(json!({ "field": "server", "value": s.get("name"), "serverId": s.get("id") }));
        }
    }
    // an admin looked at these exact values and said they are fine: they are not flagged again until the value changes
    let ok: Vec<&str> = user.get("nameOk").and_then(Value::as_array).into_iter().flatten().filter_map(Value::as_str).collect();
    out.retain(|i| {
        let key = format!("{}:{}", i["field"].as_str().unwrap_or(""), js_string(&i["value"]));
        !ok.contains(&key.as_str())
    });
    out
}

fn deadline_of(w: &Value) -> Option<i64> {
    w.get("seenAt").and_then(Value::as_i64).filter(|t| *t != 0).map(|t| t + WARN_MS)
}

pub fn due(w: &Value, now: i64) -> bool {
    deadline_of(w).is_some_and(|d| now >= d)
}

#[derive(Debug, Default, PartialEq)]
pub struct Plan {
    /// Flagged and not warned yet.
    pub warn: Vec<String>,
    /// Has a warning but nothing is flagged any more.
    pub clear: Vec<String>,
    /// Flagged, has seen the warning, and the days are over.
    pub remove: Vec<String>,
}

pub fn plan<'a>(users: impl Iterator<Item = &'a Value>, servers_of: impl Fn(&str) -> Vec<Value>, now: i64, exempt: impl Fn(&Value) -> bool, words: &Words) -> Plan {
    let mut out = Plan::default();
    for u in users {
        let flag = |k: &str| u.get(k).is_some_and(truthy);
        if flag("bot") || flag("deleted") {
            continue;
        }
        let id = u.get("id").and_then(Value::as_str).unwrap_or("").to_string();
        let warned = u.get("nameWarning").filter(|w| truthy(w));
        if exempt(u) || scan(u, &servers_of(&id), words).is_empty() {
            if warned.is_some() {
                out.clear.push(id);
            }
            continue;
        }
        match warned {
            None => out.warn.push(id),
            Some(w) if due(w, now) => out.remove.push(id),
            Some(_) => {}
        }
    }
    out
}

/// What the person's own app is told: None when there is no warning.
pub fn view(user: &Value, servers: &[Value], now: i64, words: &Words) -> Option<Value> {
    let w = user.get("nameWarning").filter(|w| truthy(w))?;
    let items = scan(user, servers, words);
    if items.is_empty() {
        return None;
    }
    let deadline = deadline_of(w);
    let days_left = deadline.map_or(WARN_DAYS, |d| (((d - now) as f64) / 86_400_000.0).ceil().max(0.0) as i64);
    let items: Vec<Value> = items
        .into_iter()
        .map(|mut i| {
            i["label"] = json!(label(i["field"].as_str().unwrap_or("")));
            i
        })
        .collect();
    Some(json!({ "items": items, "seenAt": w.get("seenAt").filter(|s| truthy(s)).cloned().unwrap_or(Value::Null), "deadline": deadline, "daysLeft": days_left, "days": WARN_DAYS }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn words() -> Words {
        Words::from_lists("", "")
    }

    #[test]
    fn the_word_list_has_no_repeats_and_takes_extras() {
        let w = Words::from_lists("Foo, nazi", " bar ,,");
        assert_eq!(w.0.iter().filter(|x| *x == "nazi").count(), 1);
        assert!(w.0.contains(&"foo".to_string()) && w.0.contains(&"bar".to_string()));
        assert!(w.0.iter().all(|x| !x.is_empty()));
    }

    #[test]
    fn names_catch_hidden_words_and_bios_do_not_overreach() {
        let w = words();
        assert!(flagged("xXfuckerXx", Kind::Name, &w).is_some());
        assert!(flagged("sh1tty", Kind::Name, &w).is_some());
        assert!(flagged("shiitake", Kind::Name, &w).is_none());
        assert!(flagged("Peacock", Kind::Name, &w).is_none());
        assert!(flagged("   ", Kind::Name, &w).is_none());
        assert!(flagged("I wrote a classic novel", Kind::Text, &w).is_none());
        assert!(flagged("heil you", Kind::Text, &w).is_some());
    }

    #[test]
    fn a_tag_is_also_checked_whole() {
        let w = words();
        assert_eq!(flagged_tag("XXX", &w), Some("tag".into()));
        assert_eq!(flagged_tag("kms", &w), Some("tag".into()));
        assert_eq!(flagged_tag("CATS", &w), None);
    }

    #[test]
    fn a_refusal_names_what_was_typed() {
        let w = words();
        assert_eq!(problem("nazi", "username", &w), Some("That username is not allowed on Aduna. Please choose something else.".into()));
        assert_eq!(problem("nazi", "bio", &w), Some("That bio is not allowed on Aduna. Please choose something else.".into()));
        assert!(problem("kms", "serverTag", &w).is_some());
        assert!(problem("kms", "displayName", &w).is_none());
        assert_eq!(problem("fine", "username", &w), None);
    }

    #[test]
    fn a_scan_skips_bots_and_values_an_admin_cleared() {
        let w = words();
        assert!(scan(&json!({ "bot": true, "username": "nazi" }), &[], &w).is_empty());
        let user = json!({ "username": "nazi", "displayName": "nazi", "bio": "fine" });
        let found = scan(&user, &[json!({ "id": "s1", "name": "porn hub" })], &w);
        assert_eq!(found.len(), 2, "the display name is not listed twice");
        assert_eq!(found[1]["serverId"], "s1");
        let cleared = json!({ "username": "nazi", "nameOk": ["username:nazi"] });
        assert!(scan(&cleared, &[], &w).is_empty());
    }

    #[test]
    fn the_sweep_warns_then_removes_after_the_days_are_over() {
        let w = words();
        let users = [
            json!({ "id": "a", "username": "nazi" }),
            json!({ "id": "b", "username": "nazi", "nameWarning": { "seenAt": 1000 } }),
            json!({ "id": "c", "username": "nazi", "nameWarning": { "seenAt": 1000 } }),
            json!({ "id": "d", "username": "fine", "nameWarning": { "seenAt": 5 } }),
            json!({ "id": "e", "username": "nazi", "nameWarning": { "seenAt": 5 } }),
            json!({ "id": "f", "username": "nazi", "bot": true }),
        ];
        let now = 1000 + WARN_MS;
        let got = plan(users.iter(), |_| Vec::new(), now, |u| u["id"] == "e", &w);
        assert_eq!(got, Plan { warn: vec!["a".into()], clear: vec!["d".into(), "e".into()], remove: vec!["b".into(), "c".into()] });
        let early = plan(users.iter().take(3), |_| Vec::new(), now - 1, |_| false, &w);
        assert!(early.remove.is_empty());
    }

    #[test]
    fn the_warning_the_person_sees_counts_days_down() {
        let w = words();
        let user = json!({ "username": "nazi", "nameWarning": { "seenAt": 1000 } });
        let v = view(&user, &[], 1000 + WARN_MS - 1, &w).unwrap();
        assert_eq!((v["daysLeft"].clone(), v["days"].clone(), v["items"][0]["label"].clone()), (json!(1), json!(3), json!("username")));
        let unseen = view(&json!({ "username": "nazi", "nameWarning": {} }), &[], 5, &w).unwrap();
        assert_eq!((unseen["daysLeft"].clone(), unseen["deadline"].clone(), unseen["seenAt"].clone()), (json!(3), Value::Null, Value::Null));
        assert!(view(&json!({ "username": "fine", "nameWarning": {} }), &[], 5, &w).is_none());
        assert!(view(&json!({ "username": "nazi" }), &[], 5, &w).is_none());
    }
}
