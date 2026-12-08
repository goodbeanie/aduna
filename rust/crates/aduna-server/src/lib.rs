pub mod activity;
pub mod appropriate;
pub mod auth;
pub mod badges;
pub mod body;
pub mod client;
pub mod config;
pub mod email;
pub mod founding;
pub mod gamecatalog;
pub mod headers;
pub mod health;
pub mod ipbans;
pub mod limits;
pub mod listing;
pub mod music;
pub mod namestyle;
pub mod perms;
pub mod profile;
pub mod profilethemes;
pub mod roles;
pub mod servertag;
pub mod session;
pub mod signin;
pub mod signout;
pub mod state;
pub mod supporter;
pub mod terms;
pub mod text;

use std::any::Any;
use std::sync::Arc;

use axum::http::StatusCode;
use axum::middleware::{from_fn, from_fn_with_state};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::Router;
use tower_http::catch_panic::CatchPanicLayer;

use auth::ApiError;
use headers::SecurityHeaders;

pub use state::AppState;

/// A handler that panics answers with a JSON 500 instead of dropping the connection.
fn panic_response(err: Box<dyn Any + Send + 'static>) -> Response {
    let what = err.downcast_ref::<String>().map(String::as_str).or_else(|| err.downcast_ref::<&str>().copied()).unwrap_or("unknown");
    tracing::error!("a handler panicked: {what}");
    ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, "Server error").into_response()
}

pub fn router(state: AppState) -> Router {
    let security = Arc::new(SecurityHeaders::new(&state.config));
    Router::new()
        .route("/healthz", get(health::healthz))
        .route("/api/build", get(health::build))
        .route("/api/public/members", get(health::members))
        .route("/api/logout", post(signout::logout))
        .route("/api/session", post(signout::session))
        .route("/updates/latest.json", get(client::apk_feed))
        .fallback(client::fallback)
        .layer(from_fn(headers::api_no_store))
        .layer(from_fn_with_state(state.clone(), ipbans::block_banned))
        .layer(from_fn(headers::csrf_guard))
        .layer(CatchPanicLayer::custom(panic_response))
        .layer(from_fn_with_state(security, headers::security_headers))
        .with_state(state)
}
