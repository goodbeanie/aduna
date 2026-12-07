use axum::extract::FromRequestParts;
use axum::http::header::{self, HeaderName};
use axum::http::request::Parts;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde_json::{json, Value};

use crate::session::{bearer_token, is_secure, read_session_cookie};
use crate::state::AppState;

const FORWARDED_PROTO: HeaderName = HeaderName::from_static("x-forwarded-proto");

/// A JSON error the way the Node server sends it: `{ "error": "..." }`, with an optional `code`.
pub struct ApiError(pub StatusCode, pub Value);

impl ApiError {
    pub fn new(status: StatusCode, message: &str) -> Self {
        Self(status, json!({ "error": message }))
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        (self.0, Json(self.1)).into_response()
    }
}

fn header_text(parts: &Parts, name: HeaderName) -> &str {
    parts.headers.get(name).and_then(|v| v.to_str().ok()).unwrap_or("")
}

/// Signed in, verified or not (authAny). Only the email-verification routes want this one.
pub struct AuthAny(pub Value);

/// Signed in, and past email verification when the host sends mail (auth). The user is the stored record.
pub struct Auth(pub Value);

impl FromRequestParts<AppState> for AuthAny {
    type Rejection = ApiError;

    async fn from_request_parts(parts: &mut Parts, state: &AppState) -> Result<Self, ApiError> {
        let bearer = bearer_token(header_text(parts, header::AUTHORIZATION));
        let token = if bearer.is_empty() {
            let secure = is_secure(header_text(parts, FORWARDED_PROTO), state.config.trust_proxy);
            read_session_cookie(header_text(parts, header::COOKIE), secure)
        } else {
            bearer.to_string()
        };
        state.user_from_token(&token).map(AuthAny).ok_or_else(|| ApiError::new(StatusCode::UNAUTHORIZED, "Unauthorized"))
    }
}

impl FromRequestParts<AppState> for Auth {
    type Rejection = ApiError;

    async fn from_request_parts(parts: &mut Parts, state: &AppState) -> Result<Self, ApiError> {
        let AuthAny(user) = AuthAny::from_request_parts(parts, state).await?;
        let has_email = user.get("email").and_then(Value::as_str).is_some_and(|e| !e.is_empty());
        if state.config.mailer_enabled && has_email && user.get("emailVerified") != Some(&Value::Bool(true)) {
            return Err(ApiError(StatusCode::FORBIDDEN, json!({ "error": "Verify your email address first", "code": "email_unverified" })));
        }
        Ok(Auth(user))
    }
}
