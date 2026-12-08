//! "Playing ..." on a profile: the game someone is playing right now (server/activity.js).
//!
//! A game is happening now, so it lives in memory only and is never saved. It has two sources: 'auto' (the desktop app saw a
//! known game running and reports about once a minute; it ends on its own when the reports stop) and 'manual' (typed in
//! Settings; it stays until cleared, the person goes offline or twelve hours pass). Names are shown to other people, so both
//! sources pass the same word and link checks.

use std::collections::HashMap;
use std::sync::Mutex;

use serde_json::{json, Value};

use crate::listing::{blocked_word, has_link};
use crate::text::truthy;

pub const NAME_MAX: usize = 64;
pub const MIN_GAP_MS: i64 = 4000;
pub const STALE_MS: i64 = 4 * 60_000;
pub const MANUAL_MAX_MS: i64 = 12 * 3600_000;

#[derive(Clone, Debug, PartialEq)]
pub struct Entry {
    pub name: String,
    pub manual: bool,
    pub since: i64,
    pub seen: i64,
    pub changed_at: i64,
}

impl Entry {
    fn source(&self) -> &'static str {
        if self.manual {
            "manual"
        } else {
            "auto"
        }
    }
}

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Source {
    Auto,
    Manual,
}

/// A game name as it will be shown. Control and invisible characters go and spaces collapse.
pub fn clean(value: &Value, words: &[String]) -> Result<String, String> {
    let empty = || "Enter the name of a game".to_string();
    let raw = value.as_str().ok_or_else(empty)?;
    let kept: String = raw.chars().filter(|c| !matches!(c, '\u{0}'..='\u{1f}' | '\u{7f}' | '\u{200b}'..='\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2060}'..='\u{2064}' | '\u{feff}')).collect();
    let name = kept.split(crate::email::js_space).filter(|p| !p.is_empty()).collect::<Vec<_>>().join(" ");
    if name.is_empty() {
        return Err(empty());
    }
    if name.chars().count() > NAME_MAX {
        return Err(format!("A game name can be at most {NAME_MAX} characters"));
    }
    if has_link(&name) {
        return Err("A game name cannot contain a link".into());
    }
    if blocked_word(&name, words, true).is_some() {
        return Err("That name is not allowed".into());
    }
    Ok(name)
}

pub struct Set {
    pub changed: bool,
    pub entry: Entry,
}

#[derive(Debug)]
pub enum SetError {
    Refused(String),
    /// Too fast: how long to wait, in milliseconds.
    Wait(i64),
}

/// Everyone's current game, by account id.
#[derive(Default)]
pub struct Activities(Mutex<HashMap<String, Entry>>);

impl Activities {
    fn alive(map: &mut HashMap<String, Entry>, uid: &str, now: i64) -> Option<Entry> {
        let e = map.get(uid)?;
        let over = if e.manual { now - e.since > MANUAL_MAX_MS } else { now - e.seen > STALE_MS };
        if over {
            map.remove(uid);
            return None;
        }
        Some(e.clone())
    }

    /// The entry if it is still going; an expired one is dropped.
    pub fn current(&self, uid: &str, now: i64) -> Option<Entry> {
        Self::alive(&mut self.0.lock().expect("activity lock"), uid, now)
    }

    /// Sets or refreshes someone's game. The same name from the same source only refreshes `seen`, so "for 2 hours" keeps counting.
    pub fn set(&self, uid: &str, input: &Value, source: Source, now: i64, words: &[String]) -> Result<Set, SetError> {
        let name = clean(input, words).map_err(SetError::Refused)?;
        let mut map = self.0.lock().expect("activity lock");
        let manual = source == Source::Manual;
        if let Some(old) = Self::alive(&mut map, uid, now) {
            if old.manual && !manual {
                return Ok(Set { changed: false, entry: old }); // what the person typed wins over what the app detected
            }
            if old.name == name && old.manual == manual {
                let e = map.get_mut(uid).expect("entry is there");
                e.seen = now;
                return Ok(Set { changed: false, entry: e.clone() });
            }
            if now - old.changed_at < MIN_GAP_MS {
                return Err(SetError::Wait(MIN_GAP_MS - (now - old.changed_at)));
            }
        }
        let entry = Entry { name, manual, since: now, seen: now, changed_at: now };
        map.insert(uid.to_string(), entry.clone());
        Ok(Set { changed: true, entry })
    }

    /// Removes someone's game; true when there was one. `only` limits it: the desktop app may only clear a game it reported itself.
    pub fn clear(&self, uid: &str, only: Option<Source>) -> bool {
        let mut map = self.0.lock().expect("activity lock");
        let Some(e) = map.get(uid) else { return false };
        if only.is_some_and(|s| (s == Source::Manual) != e.manual) {
            return false;
        }
        map.remove(uid);
        true
    }

    /// Drops every expired entry and returns the ids that lost theirs, so their audience can be told.
    pub fn sweep(&self, now: i64) -> Vec<String> {
        let mut map = self.0.lock().expect("activity lock");
        let ids: Vec<String> = map.keys().cloned().collect();
        ids.into_iter().filter(|uid| Self::alive(&mut map, uid, now).is_none()).collect()
    }
}

/// What other people (and the person's own devices) see on the profile, or None.
/// `visible` means the person is online and not Invisible.
pub fn view(user: &Value, entry: Option<&Entry>, visible: bool) -> Value {
    let hidden = user.get("bot").is_some_and(truthy) || user.get("showActivity") == Some(&Value::Bool(false));
    match entry {
        Some(e) if !hidden && visible => json!({ "name": e.name, "since": e.since, "source": e.source() }),
        _ => Value::Null,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn words() -> Vec<String> {
        vec!["nazi".into(), "badword".into()]
    }

    fn set(a: &Activities, name: &str, source: Source, now: i64) -> Result<Set, SetError> {
        a.set("u1", &json!(name), source, now, &words())
    }

    #[test]
    fn a_name_is_tidied_and_checked() {
        let w = words();
        assert_eq!(clean(&json!(" Half \u{200b}Life\n 2 "), &w), Ok("Half Life 2".into()));
        assert_eq!(clean(&json!(5), &w), Err("Enter the name of a game".into()));
        assert_eq!(clean(&json!("\u{200b}"), &w), Err("Enter the name of a game".into()));
        assert_eq!(clean(&json!("x".repeat(65)), &w), Err("A game name can be at most 64 characters".into()));
        assert_eq!(clean(&json!("play at cool.gg"), &w), Err("A game name cannot contain a link".into()));
        assert_eq!(clean(&json!("xxbadwordxx"), &w), Err("That name is not allowed".into()));
    }

    #[test]
    fn the_same_game_only_refreshes_and_keeps_its_start() {
        let a = Activities::default();
        assert!(set(&a, "Rust", Source::Auto, 1000).unwrap().changed);
        let again = set(&a, "Rust", Source::Auto, 60_000).unwrap();
        assert!(!again.changed);
        assert_eq!((again.entry.since, again.entry.seen), (1000, 60_000));
    }

    #[test]
    fn changing_it_too_fast_is_refused() {
        let a = Activities::default();
        set(&a, "One", Source::Auto, 1000).unwrap();
        match set(&a, "Two", Source::Auto, 2000) {
            Err(SetError::Wait(ms)) => assert_eq!(ms, 3000),
            _ => panic!("should wait"),
        }
        assert!(set(&a, "Two", Source::Auto, 5000).unwrap().changed);
    }

    #[test]
    fn what_was_typed_wins_over_what_the_app_saw() {
        let a = Activities::default();
        set(&a, "Typed", Source::Manual, 1000).unwrap();
        let ignored = set(&a, "Detected", Source::Auto, 100_000).unwrap();
        assert_eq!((ignored.changed, ignored.entry.name.as_str()), (false, "Typed"));
        assert!(!a.clear("u1", Some(Source::Auto)));
        assert!(a.clear("u1", Some(Source::Manual)));
        assert!(!a.clear("u1", None));
    }

    #[test]
    fn games_end_when_the_reports_stop_or_a_typed_one_is_forgotten() {
        let a = Activities::default();
        set(&a, "Auto", Source::Auto, 0).unwrap();
        a.set("u2", &json!("Typed"), Source::Manual, 0, &words()).unwrap();
        assert!(a.current("u1", STALE_MS).is_some());
        assert!(a.current("u2", STALE_MS + 1).is_some());
        let mut gone = a.sweep(STALE_MS + 1);
        gone.sort();
        assert_eq!(gone, ["u1"]);
        assert_eq!(a.sweep(MANUAL_MAX_MS + 1), ["u2"]);
        assert!(a.current("u2", 0).is_none());
    }

    #[test]
    fn the_view_hides_the_game_when_it_should() {
        let e = Entry { name: "Rust".into(), manual: true, since: 5, seen: 5, changed_at: 5 };
        let shown = json!({ "name": "Rust", "since": 5, "source": "manual" });
        assert_eq!(view(&json!({}), Some(&e), true), shown);
        assert_eq!(view(&json!({}), Some(&e), false), Value::Null);
        assert_eq!(view(&json!({ "showActivity": false }), Some(&e), true), Value::Null);
        assert_eq!(view(&json!({ "bot": true }), Some(&e), true), Value::Null);
        assert_eq!(view(&json!({}), None, true), Value::Null);
    }
}
