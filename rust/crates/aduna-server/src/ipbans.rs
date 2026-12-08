//! IP bans, as in server/moderation.js and the top of server/index.js. A rule is one address, an IPv4 range like
//! 1.2.3.0/24, or one exact IPv6 address. The list lives in meta "ipbans"; a banned address gets a plain 403.

use std::net::SocketAddr;

use axum::extract::{ConnectInfo, Request, State};
use axum::http::{header, StatusCode};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use serde_json::{json, Value};

use crate::auth::ApiError;
use crate::headers::client_ip;
use crate::state::AppState;
use crate::text::{js_number, js_string, num, random_hex, truthy};

const HOUR: f64 = 3_600_000.0;
pub const MAX_BANS: usize = 500;
pub const DEFAULT_HOURS: f64 = 24.0 * 30.0;
pub const MAX_HOURS: f64 = 24.0 * 365.0 * 5.0;
/// A range wider than /16 needs a second confirmation; wider than /8 is never allowed.
const LARGE_RANGE: u32 = 16;
const SMALLEST_RANGE: u32 = 8;
const REASON_MAX: usize = 300;

/// An IPv4 address that arrived inside an IPv6 socket is read as IPv4.
pub fn normalize_ip(ip: &str) -> String {
    let s = ip.trim().to_lowercase();
    match s.strip_prefix("::ffff:") {
        Some(v4) if s.contains('.') => v4.to_string(),
        _ => s,
    }
}

fn ipv4_to_int(ip: &str) -> Option<u32> {
    let parts: Vec<&str> = ip.split('.').collect();
    if parts.len() != 4 {
        return None;
    }
    let mut n: u32 = 0;
    for part in parts {
        if part.is_empty() || part.len() > 3 || !part.bytes().all(|b| b.is_ascii_digit()) {
            return None;
        }
        let v: u32 = part.parse().ok()?;
        if v > 255 {
            return None;
        }
        n = n * 256 + v;
    }
    Some(n)
}

fn int_to_ipv4(n: u64) -> String {
    format!("{}.{}.{}.{}", (n >> 24) & 255, (n >> 16) & 255, (n >> 8) & 255, n & 255)
}

#[derive(Clone, Debug, PartialEq)]
pub enum Rule {
    V4 { prefix: u32, start: u64, end: u64 },
    Exact(String),
}

/// The rule and the way it is written back (a range from its first address). None when it is not a rule.
pub fn parse_rule(text: &str) -> Option<(Rule, String)> {
    let mut pieces = text.trim().split('/');
    let addr = pieces.next().unwrap_or("");
    let bits = pieces.next();
    if pieces.next().is_some() || addr.is_empty() {
        return None;
    }
    let ip = normalize_ip(addr);
    let Some(base) = ipv4_to_int(&ip) else {
        let v6_chars = ip.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b) || b == b':');
        if bits.is_some() || !(2..=45).contains(&ip.len()) || !v6_chars || !ip.contains(':') {
            return None;
        }
        return Some((Rule::Exact(ip.clone()), ip));
    };
    let prefix = match bits {
        None => 32,
        Some(b) if (1..=2).contains(&b.len()) && b.bytes().all(|c| c.is_ascii_digit()) => b.parse().ok()?,
        Some(_) => return None,
    };
    if prefix > 32 {
        return None;
    }
    let size = 1u64 << (32 - prefix);
    let start = u64::from(base) / size * size;
    let text = if prefix == 32 { int_to_ipv4(start) } else { format!("{}/{prefix}", int_to_ipv4(start)) };
    Some((Rule::V4 { prefix, start, end: start + size - 1 }, text))
}

/// `ip` is already normalized.
pub fn rule_matches(rule: &Rule, ip: &str) -> bool {
    match rule {
        Rule::Exact(exact) => exact == ip,
        Rule::V4 { start, end, .. } => ipv4_to_int(ip).is_some_and(|n| (*start..=*end).contains(&u64::from(n))),
    }
}

/// `clean` in moderation.js: control characters become spaces, runs of space become one, at most 300 UTF-16 units.
pub fn clean(s: &str) -> String {
    let spaced: String = s.chars().map(|c| if c <= '\u{1f}' || c == '\u{7f}' { ' ' } else { c }).collect();
    let joined = spaced.split_whitespace().collect::<Vec<_>>().join(" ");
    let mut used = 0;
    joined
        .chars()
        .take_while(|c| {
            used += c.len_utf16();
            used <= REASON_MAX
        })
        .collect()
}

#[derive(Clone, Debug, PartialEq)]
pub struct Ban {
    pub id: String,
    pub rule: String,
    pub reason: String,
    pub by: Value,
    pub at: f64,
    pub until: Option<f64>,
    parsed: Rule,
}

impl Ban {
    pub fn to_json(&self) -> Value {
        json!({ "id": self.id, "rule": self.rule, "reason": self.reason, "by": self.by, "at": num(self.at), "until": self.until.map(num) })
    }

    fn live(&self, now: i64) -> bool {
        self.until.map_or(true, |u| u == 0.0 || u > now as f64)
    }
}

#[derive(Debug, PartialEq)]
pub struct Refused {
    pub error: String,
    pub code: Option<&'static str>,
}

fn refuse(error: impl Into<String>) -> Refused {
    Refused { error: error.into(), code: None }
}

pub struct NewBan<'a> {
    pub rule: &'a str,
    pub reason: &'a str,
    pub by: Option<&'a str>,
    /// None = the default 30 days, Some(null) = until lifted, anything else = that many hours.
    pub hours: Option<&'a Value>,
    pub now: i64,
    pub confirm_large: bool,
    /// The admin's own address: they can never ban it.
    pub self_ip: Option<&'a str>,
}

/// With commas, like toLocaleString('en-US').
fn grouped(n: u64) -> String {
    let digits = n.to_string();
    let mut out = String::new();
    for (i, c) in digits.chars().enumerate() {
        if i > 0 && (digits.len() - i) % 3 == 0 {
            out.push(',');
        }
        out.push(c);
    }
    out
}

#[derive(Default)]
pub struct IpBans {
    bans: Vec<Ban>,
}

impl IpBans {
    /// Saved data is untrusted: entries without a string id or a valid rule are dropped.
    pub fn load(&mut self, saved: &Value) {
        let list = saved.as_array().map(Vec::as_slice).unwrap_or(&[]);
        self.bans = list
            .iter()
            .filter_map(|b| {
                let id = b.get("id")?.as_str()?.to_string();
                let (parsed, rule) = parse_rule(&js_string(b.get("rule").unwrap_or(&Value::Null)))?;
                let at = js_number(b.get("at"));
                let until = b.get("until").filter(|v| truthy(v)).map(|v| js_number(Some(v))).filter(|u| !u.is_nan());
                Some(Ban {
                    id,
                    rule,
                    reason: clean(&js_string(b.get("reason").unwrap_or(&Value::Null))),
                    by: b.get("by").filter(|v| truthy(v)).cloned().unwrap_or(Value::Null),
                    at: if at.is_nan() { 0.0 } else { at },
                    until,
                    parsed,
                })
            })
            .take(MAX_BANS)
            .collect();
    }

    pub fn snapshot(&self) -> Value {
        Value::Array(self.bans.iter().map(Ban::to_json).collect())
    }

    pub fn active(&self, now: i64) -> Vec<Ban> {
        self.bans.iter().filter(|b| b.live(now)).cloned().collect()
    }

    /// Drops the bans that ran out and says how many went.
    pub fn prune(&mut self, now: i64) -> usize {
        let n = self.bans.len();
        self.bans.retain(|b| b.live(now));
        n - self.bans.len()
    }

    /// The ban that covers this address, if any.
    pub fn matches(&self, ip: &str, now: i64) -> Option<&Ban> {
        let a = normalize_ip(ip);
        if a.is_empty() {
            return None;
        }
        self.bans.iter().find(|b| b.live(now) && rule_matches(&b.parsed, &a))
    }

    pub fn add(&mut self, new: NewBan) -> Result<Ban, Refused> {
        let Some((parsed, rule)) = parse_rule(new.rule) else { return Err(refuse("That is not an IP address or an IPv4 range like 1.2.3.0/24")) };
        let reason = clean(new.reason);
        if reason.is_empty() {
            return Err(refuse("Write the reason"));
        }
        if let Rule::V4 { prefix, .. } = parsed {
            if prefix < SMALLEST_RANGE {
                return Err(refuse(format!("/{prefix} is far too wide (the widest allowed is /{SMALLEST_RANGE})")));
            }
            if prefix < LARGE_RANGE && !new.confirm_large {
                let error = format!("/{prefix} covers {} addresses. Confirm to ban a range this wide.", grouped(1u64 << (32 - prefix)));
                return Err(Refused { error, code: Some("large_range") });
            }
        }
        if new.self_ip.is_some_and(|ip| !ip.is_empty() && rule_matches(&parsed, &normalize_ip(ip))) {
            return Err(Refused { error: "That would ban your own connection".into(), code: Some("own_ip") });
        }
        let until = match new.hours {
            None => Some(new.now as f64 + DEFAULT_HOURS * HOUR),
            Some(Value::Null) => None,
            Some(v) => {
                let h = js_number(Some(v));
                if !(h.is_finite() && h > 0.0 && h <= MAX_HOURS) {
                    return Err(refuse(format!("Hours must be more than 0 and at most {MAX_HOURS}")));
                }
                Some(new.now as f64 + (h * HOUR).round())
            }
        };
        // banning the same rule again replaces the old entry (new reason, new end)
        self.bans.retain(|b| b.rule != rule && b.live(new.now));
        if self.bans.len() >= MAX_BANS {
            return Err(refuse("The IP ban list is full. Lift some bans first."));
        }
        let ban = Ban { id: random_hex::<6>(), rule, reason, by: new.by.map_or(Value::Null, |b| Value::String(b.into())), at: new.now as f64, until, parsed };
        self.bans.push(ban.clone());
        Ok(ban)
    }

    pub fn remove(&mut self, id: &str) -> bool {
        let n = self.bans.len();
        self.bans.retain(|b| b.id != id);
        self.bans.len() != n
    }
}

fn refusal(path: &str) -> Response {
    const TEXT: &str = "This connection has been blocked.";
    if path.starts_with("/api") {
        return ApiError(StatusCode::FORBIDDEN, json!({ "error": TEXT, "code": "ip_banned" })).into_response();
    }
    (StatusCode::FORBIDDEN, [(header::CONTENT_TYPE, "text/plain; charset=utf-8")], TEXT).into_response()
}

/// Every page and API call except /healthz, which Node registers before the ban check.
pub async fn block_banned(State(state): State<AppState>, req: Request, next: Next) -> Response {
    if !state.config.ip_ban_on || req.uri().path() == "/healthz" {
        return next.run(req).await;
    }
    let peer = req.extensions().get::<ConnectInfo<SocketAddr>>().map(|c| c.0.ip());
    let ip = client_ip(req.headers(), peer, state.config.trust_proxy);
    let banned = state.ip_bans.read().expect("ip bans lock").matches(&ip, aduna_store::now_ms()).is_some();
    if banned {
        refusal(req.uri().path())
    } else {
        next.run(req).await
    }
}

#[cfg(test)]
mod tests {
    use axum::body::to_bytes;

    use super::*;

    const T: i64 = 1_700_000_000_000;
    const DAY: i64 = 24 * 3_600_000;

    fn text_of(rule: &str) -> Option<String> {
        parse_rule(rule).map(|(_, t)| t)
    }

    fn add(bans: &mut IpBans, rule: &str, reason: &str, hours: Option<&Value>) -> Result<Ban, Refused> {
        bans.add(NewBan { rule, reason, by: Some("a"), hours, now: T, confirm_large: false, self_ip: None })
    }

    #[test]
    fn rules() {
        assert_eq!(text_of("1.2.3.4").as_deref(), Some("1.2.3.4"));
        assert_eq!(text_of("1.2.3.77/24").as_deref(), Some("1.2.3.0/24"), "a range is shown from its first address");
        assert_eq!(text_of("::ffff:9.9.9.9").as_deref(), Some("9.9.9.9"), "IPv4 inside IPv6 is IPv4");
        assert!(matches!(parse_rule("2001:db8::1"), Some((Rule::Exact(_), _))));
        assert_eq!(text_of("0.0.0.0/0").as_deref(), Some("0.0.0.0/0"));
        for bad in ["", "abc", "1.2.3", "1.2.3.256", "1.2.3.4/33", "1.2.3.4/x", "1.2.3.4/8/8", "2001:db8::/32", "1.2.3.4 ; drop", "1.2.3.4/", "1.2.3.4/123"] {
            assert_eq!(parse_rule(bad), None, "refused: {bad}");
        }
    }

    #[test]
    fn the_ban_list() {
        let mut bans = IpBans::default();
        let b = add(&mut bans, "10.0.0.0/24", "attack", None).unwrap();
        assert_eq!(b.until, Some((T + 30 * DAY) as f64), "the default ban lasts 30 days");
        assert!(bans.matches("10.0.0.77", T).is_some() && bans.matches("::ffff:10.0.0.1", T).is_some());
        for miss in ["10.0.1.77", "9.255.255.255", "", "junk"] {
            assert!(bans.matches(miss, T).is_none(), "{miss}");
        }
        assert!(bans.matches("10.0.0.77", T + 31 * DAY).is_none(), "a ban that ran out no longer blocks");
        assert_eq!(add(&mut bans, "5.5.5.5", "forever", Some(&Value::Null)).unwrap().until, None);
        assert!(bans.matches("5.5.5.5", T + 9999 * DAY).is_some());
        assert_eq!(add(&mut bans, "6.6.6.6", "x", Some(&json!(2))).unwrap().until, Some((T + 2 * 3_600_000) as f64));
        assert_eq!(add(&mut bans, "6.6.6.8", "x", Some(&json!("1.5"))).unwrap().until, Some((T + 5_400_000) as f64), "hours can be text");
        assert!(add(&mut bans, "6.6.6.7", "x", Some(&json!(0))).is_err());
        assert!(add(&mut bans, "6.6.6.7", "x", Some(&json!("soon"))).is_err());
        assert_eq!(add(&mut bans, "6.6.6.7", "  ", None).unwrap_err().error, "Write the reason");
        assert!(add(&mut bans, "nonsense", "x", None).is_err());
        assert_eq!(add(&mut bans, "20.0.0.0/12", "x", None).unwrap_err(), Refused { error: "/12 covers 1,048,576 addresses. Confirm to ban a range this wide.".into(), code: Some("large_range") });
        let wide = |bans: &mut IpBans, rule: &str| bans.add(NewBan { rule, reason: "x", by: None, hours: None, now: T, confirm_large: true, self_ip: None });
        assert!(wide(&mut bans, "20.0.0.0/12").is_ok());
        assert!(wide(&mut bans, "30.0.0.0/7").unwrap_err().error.contains("far too wide"), "never wider than /8");
        let own = bans.add(NewBan { rule: "7.7.7.0/24", reason: "x", by: None, hours: None, now: T, confirm_large: false, self_ip: Some("::ffff:7.7.7.9") });
        assert_eq!(own.unwrap_err().code, Some("own_ip"), "an admin cannot ban their own connection");
        assert!(add(&mut bans, "2001:db8::5", "x", None).is_ok() && bans.matches("2001:DB8::5", T).is_some(), "exact IPv6");
    }

    #[test]
    fn replace_lift_save_load_and_prune() {
        let mut bans = IpBans::default();
        add(&mut bans, "10.0.0.0/24", "attack", None).unwrap();
        add(&mut bans, "5.5.5.5", "forever", Some(&Value::Null)).unwrap();
        add(&mut bans, "6.6.6.6", "short", Some(&json!(1))).unwrap();
        let n = bans.active(T).len();
        add(&mut bans, "10.0.0.5/24", "second\tthoughts ", Some(&json!(1))).unwrap();
        assert_eq!(bans.active(T).len(), n, "not a duplicate");
        assert_eq!(bans.active(T).iter().find(|b| b.rule == "10.0.0.0/24").unwrap().reason, "second thoughts");
        let id = bans.active(T).iter().find(|b| b.rule == "5.5.5.5").unwrap().id.clone();
        assert!(bans.remove(&id) && !bans.remove(&id));
        assert!(bans.matches("5.5.5.5", T).is_none(), "lifted");

        let saved: Value = serde_json::from_str(&bans.snapshot().to_string()).unwrap();
        assert!(saved.to_string().contains(&format!("\"at\":{T}")), "times are written as whole numbers");
        let mut again = IpBans::default();
        again.load(&saved);
        assert_eq!(again.active(T), bans.active(T), "what is saved comes back the same");
        assert!(again.matches("10.0.0.200", T).is_some());

        let mut damaged = IpBans::default();
        damaged.load(&json!([{ "id": 1, "rule": "1.1.1.1" }, { "id": "x", "rule": "bad" }, null, "str", { "id": "ok", "rule": "2.2.2.2", "reason": "r" }]));
        assert_eq!(damaged.snapshot().as_array().unwrap().len(), 1, "damaged saved entries are dropped");
        damaged.load(&json!("not a list"));
        assert_eq!(damaged.snapshot(), json!([]));

        assert!(bans.prune(T + 40 * DAY) > 0);
        assert!(bans.active(T).is_empty(), "both remaining bans had an end and are gone");
    }

    #[test]
    fn reasons_are_tidied_and_cut() {
        assert_eq!(clean(" a\u{0}b \n\n c "), "a b c");
        assert_eq!(clean(&"x".repeat(400)).len(), 300);
        assert_eq!(clean(&"😀".repeat(200)).chars().count(), 150, "an emoji is two units");
    }

    #[tokio::test]
    async fn the_refusal_is_json_for_the_api_and_text_elsewhere() {
        let api = refusal("/api/me");
        assert_eq!(api.status(), StatusCode::FORBIDDEN);
        let body: Value = serde_json::from_slice(&to_bytes(api.into_body(), 1024).await.unwrap()).unwrap();
        assert_eq!(body, json!({ "error": "This connection has been blocked.", "code": "ip_banned" }));
        let page = refusal("/app");
        assert_eq!(page.headers()[header::CONTENT_TYPE], "text/plain; charset=utf-8");
        assert_eq!(&to_bytes(page.into_body(), 1024).await.unwrap()[..], b"This connection has been blocked.");
    }
}
