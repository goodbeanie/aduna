pub mod auth;
pub mod config;
pub mod health;
pub mod perms;
pub mod session;
pub mod state;
pub mod text;

use axum::routing::get;
use axum::Router;

pub use state::AppState;

pub fn router(state: AppState) -> Router {
    Router::new().route("/healthz", get(health::healthz)).route("/api/build", get(health::build)).with_state(state)
}
