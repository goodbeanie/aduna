//! POST /api/logout and POST /api/session.

use aduna_store::now_ms;
use axum::extract::State;
use axum::http::{header, HeaderMap, StatusCode};
use axum::response::{AppendHeaders, IntoResponse};
use axum::Json;
use serde_json::{json, Value};

use crate::auth::{ApiError, AuthAny};
use crate::session::{bearer_token, cleared_session_cookies, is_secure, new_jti, read_session_cookie, session_cookie, sign_token};
use crate::state::AppState;

fn text<'a>(headers: &'a HeaderMap, name: &str) -> &'a str {
    headers.get(name).and_then(|v| v.to_str().ok()).unwrap_or("")
}

/// Needs no login: clearing the cookie is always safe.
pub async fn logout(State(state): State<AppState>, headers: HeaderMap) -> impl IntoResponse {
    let secure = is_secure(text(&headers, "x-forwarded-proto"), state.config.trust_proxy);
    let cookie = read_session_cookie(text(&headers, header::COOKIE.as_str()), secure);
    let mut ended = false;
    for token in [bearer_token(text(&headers, header::AUTHORIZATION.as_str())), cookie.as_str()] {
        ended |= state.limits.revoked.end(state.store.jwt_secret(), token, now_ms());
    }
    // saved before answering, so a restart cannot bring the token back
    if ended {
        state.save_limits().await;
    }
    let cookies = cleared_session_cookies(secure).map(|c| (header::SET_COOKIE, c));
    (AppendHeaders(cookies), Json(json!({ "ok": true })))
}

/// Gives the cookie to someone still holding a token from before cookies.
pub async fn session(State(state): State<AppState>, AuthAny(user): AuthAny, headers: HeaderMap) -> Result<impl IntoResponse, ApiError> {
    let Some(uid) = user.get("id").and_then(Value::as_str) else {
        return Err(ApiError::new(StatusCode::UNAUTHORIZED, "Unauthorized"));
    };
    let version = user.get("tokenVersion").and_then(Value::as_f64).map_or(0, |n| n as i64);
    let token = sign_token(state.store.jwt_secret(), uid, version, &new_jti(), now_ms() / 1000);
    let secure = is_secure(text(&headers, "x-forwarded-proto"), state.config.trust_proxy);
    Ok((AppendHeaders([(header::SET_COOKIE, session_cookie(&token, secure))]), Json(json!({ "ok": true }))))
}
