//! What the sign-up screen asks before anyone is signed in: which options are on, the free profile themes,
//! whether a name is free, and how many people have joined.

use aduna_store::now_ms;
use axum::extract::{RawQuery, State};
use axum::http::{header, StatusCode};
use axum::response::IntoResponse;
use axum::Json;
use serde_json::{json, Value};

use crate::auth::ApiError;
use crate::email::js_space;
use crate::founding;
use crate::headers::ClientIp;
use crate::profilethemes;
use crate::state::AppState;

const BAR_CACHE_MS: i64 = 5000;

/// The server everyone starts in: the one with the invite code, else the one named "Aduna".
fn find_default<'a>(servers: &[&'a Value], code: &str) -> Option<&'a Value> {
    let by_code = servers.iter().copied().find(|s| s.get("inviteCode").and_then(Value::as_str) == Some(code));
    by_code.or_else(|| servers.iter().copied().find(|s| s.get("name").and_then(Value::as_str).is_some_and(|n| n.trim_matches(js_space).to_lowercase() == "aduna")))
}

/// Runs `f` on the default server, if the host has one switched on and it exists.
pub fn with_default_server<R>(state: &AppState, f: impl FnOnce(&Value) -> R) -> Option<R> {
    let code = state.config.default_server_invite.as_deref()?;
    state.store.with("servers", |c| {
        let all: Vec<&Value> = c.iter().map(|(_, s)| s).collect();
        find_default(&all, code).map(f)
    })
}

/// The record carries this name (already lowercased), and is not the person asking.
fn holds(rec: &Value, lower: &str, except_id: Option<&str>) -> bool {
    rec.get("username").and_then(Value::as_str).is_some_and(|u| u.to_lowercase() == lower) && except_id.is_none_or(|e| rec.get("id").and_then(Value::as_str) != Some(e))
}

fn waiting(application: &Value) -> bool {
    application.get("status").and_then(Value::as_str) == Some("pending")
}

/// A name is taken when an account has it, or when someone's application for it is still waiting.
/// `except_id` is the person asking: their own records never clash with themselves.
pub fn username_taken(state: &AppState, name: &str, except_id: Option<&str>) -> bool {
    let lower = name.to_lowercase();
    state.store.with("users", |c| c.iter().any(|(_, u)| holds(u, &lower, except_id))) || state.store.with("applications", |c| c.iter().any(|(_, a)| waiting(a) && holds(a, &lower, except_id)))
}

/// Which sign-in and sign-up options this host has turned on.
pub async fn auth_options(State(state): State<AppState>) -> Json<Value> {
    let cfg = &state.config;
    Json(json!({
        "emailRecovery": cfg.mailer_enabled,
        "adunaServer": with_default_server(&state, |_| ()).is_some(),
        "applyToJoin": cfg.apply_to_join,
        "google": cfg.google_login,
        "turnstile": if cfg.turnstile { cfg.turnstile_site_key.as_str() } else { "" },
    }))
}

/// Nobody is signed in yet, so the free profile themes are served here.
pub async fn signup_themes() -> Json<Value> {
    Json(json!({ "themes": profilethemes::view(&json!({})) }))
}

/// What the username box holds: `u`, and `u[]` the way Express reads it. Several of them join with commas, which no username has.
fn typed_name(query: Option<&str>) -> String {
    let wanted = url::form_urlencoded::parse(query.unwrap_or("").as_bytes()).filter(|(k, _)| k == "u" || k == "u[]");
    wanted.map(|(_, v)| v.into_owned()).collect::<Vec<_>>().join(",")
}

/// The name once it is tidied (no spaces around it, no leading @), or None when it cannot be a username.
fn checked_name(typed: &str) -> Option<&str> {
    let trimmed = typed.trim_matches(js_space);
    let name = trimmed.strip_prefix('@').unwrap_or(trimmed);
    ((3..=20).contains(&name.len()) && name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')).then_some(name)
}

/// Usernames are public anyway (register answers 409 for a taken one); the limit keeps this from being a scraper.
pub async fn username_available(State(state): State<AppState>, ClientIp(ip): ClientIp, RawQuery(query): RawQuery) -> Result<Json<Value>, ApiError> {
    if !state.name_checks.allow(&ip, now_ms()) {
        return Err(ApiError::new(StatusCode::TOO_MANY_REQUESTS, "Slow down"));
    }
    let typed = typed_name(query.as_deref());
    let Some(name) = checked_name(&typed) else { return Ok(Json(json!({ "ok": false, "reason": "format" }))) };
    Ok(Json(json!({ "ok": !username_taken(&state, name, None) })))
}

/// The sign-up bar: how many people have joined and the goal for the Founding Member badge. It is only a head count,
/// so it needs no login, and it is counted at most every few seconds.
pub async fn founding(State(state): State<AppState>) -> impl IntoResponse {
    let now = now_ms();
    let body = {
        let mut bar = state.founding_bar.lock().expect("founding bar lock");
        match &bar.1 {
            Some(body) if now - bar.0 <= BAR_CACHE_MS => body.clone(),
            _ => {
                let (count, goal, left, full) = state.store.with("users", |c| founding::progress(c.iter().map(|(_, u)| u), founding::GOAL));
                let body = json!({ "count": count, "goal": goal, "left": left, "full": full });
                *bar = (now, Some(body.clone()));
                body
            }
        }
    };
    ([(header::CACHE_CONTROL, "public, max-age=5")], Json(body))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_default_server_is_found_by_code_then_by_name() {
        let (a, b, c) = (json!({ "id": "a", "name": " ADUNA ", "inviteCode": "x" }), json!({ "id": "b", "name": "Lobby", "inviteCode": "aduna" }), json!({ "id": "c", "name": "Other" }));
        let id = |servers: &[&Value], code: &str| find_default(servers, code).map(|s| s["id"].as_str().unwrap().to_string());
        assert_eq!(id(&[&a, &b, &c], "aduna"), Some("b".into()));
        assert_eq!(id(&[&a, &c], "aduna"), Some("a".into()));
        assert_eq!(id(&[&c], "aduna"), None);
        assert_eq!(id(&[], "aduna"), None);
    }

    #[test]
    fn a_name_is_taken_by_an_account_or_a_waiting_application() {
        let users = [json!({ "id": "u1", "username": "Ada" }), json!({ "id": "u2", "username": "bob" })];
        let apps = [json!({ "id": "a1", "username": "Cy", "status": "pending" }), json!({ "id": "a2", "username": "dee", "status": "denied" })];
        let check = |name: &str, except: Option<&str>| taken(users.iter(), apps.iter(), name, except);
        assert!(check("ada", None) && check("BOB", None) && check("cy", None));
        assert!(!check("dee", None), "a denied application holds nothing");
        assert!(!check("eve", None));
        assert!(!check("ada", Some("u1")), "your own name does not clash with you");
        assert!(check("ada", Some("u2")));
        assert!(!check("cy", Some("a1")));
    }

    #[test]
    fn the_box_is_read_the_way_express_reads_it() {
        assert_eq!(typed_name(Some("u=ada")), "ada");
        assert_eq!(typed_name(Some("x=1&u=a%20b")), "a b");
        assert_eq!(typed_name(Some("u=a&u=b")), "a,b");
        assert_eq!(typed_name(Some("u[]=abc")), "abc");
        assert_eq!(typed_name(Some("u[a]=abc")), "");
        assert_eq!((typed_name(Some("")), typed_name(None)), (String::new(), String::new()));
    }

    #[test]
    fn a_username_is_three_to_twenty_letters_numbers_or_underscores() {
        assert_eq!(checked_name("  @Ada_1 "), Some("Ada_1"));
        assert_eq!(checked_name("abc"), Some("abc"));
        assert_eq!(checked_name(&"a".repeat(20)), Some("a".repeat(20).as_str()));
        for bad in ["ab", "", "a b c", "ada!", "@@ada", "é_é_é", "a,b"] {
            assert_eq!(checked_name(bad), None, "{bad:?}");
        }
        assert_eq!(checked_name(&"a".repeat(21)), None);
    }
}
