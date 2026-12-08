//! The rate limits and the login lockout, as in server/security.js, and the saved copy of them (meta "ratelimits")
//! that keeps a restart or a redeploy from wiping a lockout.

use std::sync::{Arc, Mutex};

use indexmap::IndexMap;
use serde_json::{json, Value};
use tokio::sync::Notify;

use crate::session::Revoked;
use crate::text::len16;

const MAX_KEYS: usize = 20_000;
const KEEP_KEYS: usize = 15_000;
const MAX_KEY_LEN: usize = 300;
const MAX_STAMPS: usize = 1000;

/// Tells the saver that a limit changed. The limits start without one (nothing is saved for them).
#[derive(Clone, Default)]
pub struct Changed(Option<Arc<Notify>>);

impl Changed {
    pub fn new(notify: Arc<Notify>) -> Self {
        Self(Some(notify))
    }

    pub fn ping(&self) {
        if let Some(n) = &self.0 {
            n.notify_one();
        }
    }
}

type Hits = IndexMap<String, Vec<i64>>;

/// The recent, sane timestamps of an untrusted saved list, oldest first. A time in the future is clamped to now,
/// so a bad clock cannot lock anything for longer than the window.
fn clean_stamps(arr: &Value, window_ms: i64, now: i64) -> Vec<i64> {
    let mut out: Vec<i64> = arr.as_array().into_iter().flatten().filter_map(Value::as_f64).filter(|t| t.is_finite() && (now as f64) - t < window_ms as f64).map(|t| (t as i64).min(now)).collect();
    out.sort();
    out.split_off(out.len().saturating_sub(MAX_STAMPS))
}

fn dump_map(map: &Hits, window_ms: i64, now: i64) -> Value {
    Value::Array(
        map.iter()
            .filter_map(|(k, arr)| {
                let recent: Vec<i64> = arr.iter().copied().filter(|t| now - t < window_ms).collect();
                (!recent.is_empty()).then(|| json!([k, recent]))
            })
            .collect(),
    )
}

fn restore_map(map: &mut Hits, rows: &Value, window_ms: i64, now: i64) {
    for row in rows.as_array().into_iter().flatten().take(MAX_KEYS) {
        let Some(key) = row.get(0).and_then(Value::as_str) else { continue };
        if len16(key) > MAX_KEY_LEN {
            continue;
        }
        let stamps = clean_stamps(row.get(1).unwrap_or(&Value::Null), window_ms, now);
        if !stamps.is_empty() {
            map.insert(key.to_string(), stamps);
        }
    }
}

/// Drops the oldest keys until KEEP_KEYS are left, once there are more than MAX_KEYS.
fn trim(map: &mut Hits) {
    if map.len() > MAX_KEYS {
        let excess = map.len() - KEEP_KEYS;
        map.drain(..excess);
    }
}

/// At most `limit` hits per `window_ms` for each key.
pub struct RateWindow {
    limit: f64,
    window_ms: i64,
    hits: Mutex<Hits>,
    changed: Changed,
}

impl RateWindow {
    pub fn new(limit: f64, window_ms: i64) -> Self {
        Self { limit, window_ms, hits: Mutex::default(), changed: Changed::default() }
    }

    pub fn saved(mut self, changed: Changed) -> Self {
        self.changed = changed;
        self
    }

    /// True when the hit is allowed (and counted).
    pub fn allow(&self, key: &str, now: i64) -> bool {
        let mut hits = self.hits.lock().expect("rate lock");
        let mut arr: Vec<i64> = hits.get(key).map(|a| a.iter().copied().filter(|t| now - t < self.window_ms).collect()).unwrap_or_default();
        if arr.len() as f64 >= self.limit {
            hits.insert(key.to_string(), arr);
            return false;
        }
        arr.push(now);
        hits.insert(key.to_string(), arr);
        trim(&mut hits);
        drop(hits);
        self.changed.ping();
        true
    }

    pub fn dump(&self, now: i64) -> Value {
        dump_map(&self.hits.lock().expect("rate lock"), self.window_ms, now)
    }

    pub fn restore(&self, rows: &Value, now: i64) {
        restore_map(&mut self.hits.lock().expect("rate lock"), rows, self.window_ms, now);
    }
}

/// Failed-login lockout. Five wrong passwords for one username from one address lock that pair for 15 minutes
/// (so a stranger cannot lock you out of your own account from their own connection); 25 from anywhere lock the
/// username itself, which stops a spread-out guessing attack. A correct password clears the pair.
pub struct LoginGuard {
    per_pair: usize,
    per_name: usize,
    window_ms: i64,
    maps: Mutex<(Hits, Hits)>, // (pair, name)
    changed: Changed,
}

impl LoginGuard {
    pub fn new() -> Self {
        Self { per_pair: 5, per_name: 25, window_ms: 15 * 60_000, maps: Mutex::default(), changed: Changed::default() }
    }

    pub fn saved(mut self, changed: Changed) -> Self {
        self.changed = changed;
        self
    }

    fn recent(map: &mut Hits, key: &str, window_ms: i64, now: i64) -> Vec<i64> {
        let arr: Vec<i64> = map.get(key).map(|a| a.iter().copied().filter(|t| now - t < window_ms).collect()).unwrap_or_default();
        if arr.is_empty() {
            map.shift_remove(key);
        } else {
            map.insert(key.to_string(), arr.clone());
        }
        arr
    }

    /// None when the login may go ahead, else how many seconds until it may.
    pub fn check(&self, name: &str, ip: &str, now: i64) -> Option<i64> {
        let n = name.to_lowercase();
        let mut maps = self.maps.lock().expect("login guard lock");
        let pair = Self::recent(&mut maps.0, &format!("{n}|{ip}"), self.window_ms, now);
        let by_name = Self::recent(&mut maps.1, &n, self.window_ms, now);
        let mut until = 0;
        for (arr, max) in [(pair, self.per_pair), (by_name, self.per_name)] {
            if arr.len() >= max {
                until = until.max(arr[arr.len() - max] + self.window_ms);
            }
        }
        (until > now).then(|| (until - now + 999) / 1000)
    }

    pub fn fail(&self, name: &str, ip: &str, now: i64) {
        let n = name.to_lowercase();
        let mut maps = self.maps.lock().expect("login guard lock");
        let (pair, by_name) = &mut *maps;
        for (map, key) in [(&mut *pair, format!("{n}|{ip}")), (&mut *by_name, n)] {
            let mut arr = Self::recent(map, &key, self.window_ms, now);
            arr.push(now);
            map.insert(key, arr);
        }
        trim(pair);
        trim(by_name);
        drop(maps);
        self.changed.ping();
    }

    pub fn success(&self, name: &str, ip: &str) {
        let had = self.maps.lock().expect("login guard lock").0.shift_remove(&format!("{}|{ip}", name.to_lowercase())).is_some();
        if had {
            self.changed.ping();
        }
    }

    pub fn dump(&self, now: i64) -> Value {
        let maps = self.maps.lock().expect("login guard lock");
        json!({ "pair": dump_map(&maps.0, self.window_ms, now), "name": dump_map(&maps.1, self.window_ms, now) })
    }

    pub fn restore(&self, data: &Value, now: i64) {
        if !data.is_object() {
            return;
        }
        let mut maps = self.maps.lock().expect("login guard lock");
        restore_map(&mut maps.0, data.get("pair").unwrap_or(&Value::Null), self.window_ms, now);
        restore_map(&mut maps.1, data.get("name").unwrap_or(&Value::Null), self.window_ms, now);
    }
}

impl Default for LoginGuard {
    fn default() -> Self {
        Self::new()
    }
}

/// The limits that guard accounts, saved together. The upload and GIF limits stay in memory on purpose
/// (short per-user limits, not a security boundary), so they are plain RateWindows made where they are used.
pub struct Limits {
    pub auth_hits: RateWindow,
    pub signups: RateWindow,
    pub login_guard: LoginGuard,
    pub resends: RateWindow,
    pub notices: RateWindow,
    pub reset_mails: RateWindow,
    pub invite_lookups: RateWindow,
    pub revoked: Revoked,
    changed: Arc<Notify>,
    last_saved: tokio::sync::Mutex<String>,
}

/// `posNum`: a positive number from the environment, else the default.
pub fn pos_num(text: Option<&str>, fallback: f64) -> f64 {
    text.and_then(|t| t.trim().parse::<f64>().ok()).filter(|n| *n > 0.0 && n.is_finite()).unwrap_or(fallback)
}

impl Limits {
    pub fn new(auth_per_minute: f64, signups_per_hour: f64, invite_lookups_per_15min: f64) -> Self {
        let notify = Arc::new(Notify::new());
        let c = || Changed::new(notify.clone());
        Self {
            auth_hits: RateWindow::new(auth_per_minute, 60_000).saved(c()),
            signups: RateWindow::new(signups_per_hour, 3_600_000).saved(c()),
            login_guard: LoginGuard::new().saved(c()),
            resends: RateWindow::new(5.0, 3_600_000).saved(c()),
            notices: RateWindow::new(3.0, 3_600_000).saved(c()),
            reset_mails: RateWindow::new(3.0, 3_600_000).saved(c()),
            invite_lookups: RateWindow::new(invite_lookups_per_15min, 15 * 60_000).saved(c()),
            revoked: Revoked::new(c()),
            changed: notify.clone(),
            last_saved: tokio::sync::Mutex::default(),
        }
    }

    pub fn from_lookup(get: impl Fn(&str) -> Option<String>) -> Self {
        let num = |k: &str, d: f64| pos_num(get(k).as_deref(), d);
        Self::new(num("AUTH_PER_MINUTE", 20.0), num("SIGNUPS_PER_HOUR", 10.0), num("INVITE_LOOKUPS_PER_15MIN", 30.0))
    }

    /// Resolves when something changed since the saver last looked.
    pub async fn changed(&self) {
        self.changed.notified().await;
    }

    /// The saved shape: one list per limit, under the names the Node server uses.
    pub fn dump(&self, now: i64) -> Value {
        json!({
            "authHits": self.auth_hits.dump(now),
            "signups": self.signups.dump(now),
            "loginGuard": self.login_guard.dump(now),
            "resends": self.resends.dump(now),
            "notices": self.notices.dump(now),
            "resetMails": self.reset_mails.dump(now),
            "inviteLookups": self.invite_lookups.dump(now),
            "revokedTokens": self.revoked.dump(now),
        })
    }

    /// Loads a saved copy; anything past its window is dropped. Does not count as a change.
    pub fn load(&self, data: &Value, now: i64) {
        let part = |k: &str| data.get(k).unwrap_or(&Value::Null).clone();
        self.auth_hits.restore(&part("authHits"), now);
        self.signups.restore(&part("signups"), now);
        self.login_guard.restore(&part("loginGuard"), now);
        self.resends.restore(&part("resends"), now);
        self.notices.restore(&part("notices"), now);
        self.reset_mails.restore(&part("resetMails"), now);
        self.invite_lookups.restore(&part("inviteLookups"), now);
        self.revoked.load(&part("revokedTokens"), now);
    }

    /// The text to save, or None when it is what was saved last (so a quiet minute writes nothing).
    pub async fn snapshot_if_changed(&self, now: i64) -> Option<String> {
        let json = self.dump(now).to_string();
        (*self.last_saved.lock().await != json).then_some(json)
    }

    pub async fn mark_saved(&self, json: String) {
        *self.last_saved.lock().await = json;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_window_lets_the_limit_through_and_then_refuses() {
        let w = RateWindow::new(3.0, 1000);
        assert!(w.allow("a", 0) && w.allow("a", 100) && w.allow("a", 200));
        assert!(!w.allow("a", 300));
        assert!(w.allow("b", 300), "another key has its own count");
        assert!(w.allow("a", 1001), "the first hit has aged out");
        assert!(!w.allow("a", 1002));
    }

    #[test]
    fn a_refused_hit_is_not_counted() {
        let w = RateWindow::new(1.0, 1000);
        assert!(w.allow("a", 0));
        for t in [100, 200, 300] {
            assert!(!w.allow("a", t));
        }
        assert!(w.allow("a", 1000), "only the first hit counted, and it has aged out");
    }

    #[test]
    fn the_limit_can_be_a_fraction() {
        let w = RateWindow::new(1.5, 1000);
        assert!(w.allow("a", 0) && w.allow("a", 1));
        assert!(!w.allow("a", 2));
    }

    #[test]
    fn too_many_keys_drops_the_oldest() {
        let w = RateWindow::new(5.0, 10_000_000);
        for i in 0..=MAX_KEYS {
            w.allow(&format!("k{i}"), 1);
        }
        let saved = w.dump(1);
        let rows = saved.as_array().unwrap();
        assert_eq!(rows.len(), KEEP_KEYS);
        assert_eq!(rows[0][0], format!("k{}", MAX_KEYS + 1 - KEEP_KEYS));
        assert_eq!(rows[rows.len() - 1][0], format!("k{MAX_KEYS}"));
    }

    #[test]
    fn a_saved_window_comes_back_and_ignores_junk() {
        let w = RateWindow::new(2.0, 1000);
        w.restore(
            &json!([["a", [600, 900]], ["old", [1, 2]], ["future", [99_999]], [5, [1]], ["bad", "x"], ["strings", ["1500"]], ["a-long-key-".repeat(40), [1500]], "junk"]),
            1500,
        );
        assert!(!w.allow("a", 1500), "two recent hits");
        assert!(w.allow("old", 1500));
        let saved = w.dump(1500);
        let keys: Vec<&str> = saved.as_array().unwrap().iter().map(|r| r[0].as_str().unwrap()).collect();
        assert!(keys.contains(&"future") && !keys.contains(&"bad") && !keys.contains(&"strings"));
        assert!(keys.iter().all(|k| k.len() <= MAX_KEY_LEN));
        let future = saved.as_array().unwrap().iter().find(|r| r[0] == "future").unwrap();
        assert_eq!(future[1], json!([1500]), "a time in the future is clamped to now");
    }

    #[test]
    fn dump_leaves_out_what_has_aged_out() {
        let w = RateWindow::new(5.0, 1000);
        w.allow("old", 0);
        w.allow("new", 5000);
        assert_eq!(w.dump(5500), json!([["new", [5000]]]));
    }

    #[test]
    fn five_wrong_passwords_lock_the_pair_for_fifteen_minutes() {
        let g = LoginGuard::new();
        for i in 0..5 {
            assert_eq!(g.check("Ann", "1.1.1.1", i * 1000), None);
            g.fail("ann", "1.1.1.1", i * 1000);
        }
        let wait = g.check("ANN", "1.1.1.1", 5000).expect("locked");
        assert_eq!(wait, 895, "15 minutes after the first failure at 0, seen at 5 s");
        assert_eq!(g.check("ann", "2.2.2.2", 5000), None, "a stranger's address is not locked out");
        assert_eq!(g.check("ann", "1.1.1.1", 15 * 60_000 - 1), Some(1), "the first failure is still inside the window");
        assert_eq!(g.check("ann", "1.1.1.1", 15 * 60_000), None, "and then it has aged out, leaving four");
    }

    #[test]
    fn twenty_five_from_anywhere_lock_the_name() {
        let g = LoginGuard::new();
        for i in 0..25 {
            g.fail("ann", &format!("10.0.0.{i}"), 1000);
        }
        assert_eq!(g.check("ann", "9.9.9.9", 2000), Some(899));
        assert_eq!(g.check("bob", "9.9.9.9", 2000), None);
    }

    #[test]
    fn a_correct_password_clears_the_pair_only() {
        let g = LoginGuard::new();
        for _ in 0..5 {
            g.fail("ann", "1.1.1.1", 1000);
        }
        g.success("ann", "1.1.1.1");
        assert_eq!(g.check("ann", "1.1.1.1", 2000), None);
        assert!(g.dump(2000)["name"].as_array().is_some_and(|r| r.len() == 1), "the count for the name stays");
    }

    #[test]
    fn the_lockout_survives_a_save_and_load() {
        let a = LoginGuard::new();
        for _ in 0..5 {
            a.fail("ann", "1.1.1.1", 1000);
        }
        let b = LoginGuard::new();
        b.restore(&a.dump(2000), 2000);
        assert!(b.check("ann", "1.1.1.1", 2000).is_some());
        b.restore(&json!("junk"), 2000);
    }

    #[test]
    fn a_change_wakes_the_saver_and_loading_does_not() {
        let rt = tokio::runtime::Builder::new_current_thread().enable_time().build().unwrap();
        rt.block_on(async {
            let limits = Limits::new(20.0, 10.0, 30.0);
            limits.load(&json!({ "authHits": [["1.1.1.1", [now_for_test()]]] }), now_for_test());
            let quiet = tokio::time::timeout(std::time::Duration::from_millis(50), limits.changed()).await;
            assert!(quiet.is_err(), "loading is not a change");
            assert!(limits.auth_hits.allow("2.2.2.2", now_for_test()));
            tokio::time::timeout(std::time::Duration::from_millis(500), limits.changed()).await.expect("woken");
        });
    }

    fn now_for_test() -> i64 {
        1_700_000_000_000
    }

    #[test]
    fn the_saved_copy_has_the_node_names_and_round_trips() {
        let a = Limits::new(20.0, 10.0, 30.0);
        a.auth_hits.allow("1.1.1.1", 1000);
        a.login_guard.fail("ann", "1.1.1.1", 1000);
        a.revoked.add("tok", 9_000_000, 1000);
        let saved = a.dump(2000);
        for key in ["authHits", "signups", "loginGuard", "resends", "notices", "resetMails", "inviteLookups", "revokedTokens"] {
            assert!(saved.get(key).is_some(), "{key}");
        }
        let b = Limits::new(20.0, 10.0, 30.0);
        b.load(&saved, 2000);
        assert_eq!(b.dump(2000), saved);
    }

    #[test]
    fn snapshot_if_changed_skips_a_copy_that_was_already_saved() {
        let rt = tokio::runtime::Builder::new_current_thread().build().unwrap();
        rt.block_on(async {
            let limits = Limits::new(20.0, 10.0, 30.0);
            let first = limits.snapshot_if_changed(1000).await.expect("never saved");
            limits.mark_saved(first).await;
            assert!(limits.snapshot_if_changed(1000).await.is_none());
            limits.auth_hits.allow("x", 1000);
            assert!(limits.snapshot_if_changed(1000).await.is_some());
        });
    }

    #[test]
    fn numbers_from_the_environment_must_be_positive() {
        assert_eq!(pos_num(Some("5"), 20.0), 5.0);
        assert_eq!(pos_num(Some("0"), 20.0), 20.0);
        assert_eq!(pos_num(Some("-3"), 20.0), 20.0);
        assert_eq!(pos_num(Some("abc"), 20.0), 20.0);
        assert_eq!(pos_num(None, 20.0), 20.0);
    }
}
