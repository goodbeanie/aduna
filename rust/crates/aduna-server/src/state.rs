use std::sync::Arc;

use aduna_store::{now_ms, Store};
use serde_json::Value;

use crate::config::Config;
use crate::session::{verify_token, Revoked};
use crate::text::truthy;

#[derive(Clone)]
pub struct AppState {
    pub store: Store,
    pub config: Arc<Config>,
    pub build_id: Arc<str>,
    pub revoked: Arc<Revoked>,
}

impl AppState {
    pub fn new(store: Store, config: Config) -> Self {
        let build_id = crate::health::build_id(&config.client_dist.join("index.html"));
        Self { store, config: Arc::new(config), build_id: build_id.into(), revoked: Arc::default() }
    }

    /// The saved list of logged-out token ids lives with the rate limits in meta "ratelimits".
    pub async fn load_limits(&self) {
        let saved = match self.store.get_meta("ratelimits").await {
            Ok(Some(raw)) => raw,
            Ok(None) => return,
            Err(e) => return tracing::error!("Could not load rate limits (starting empty): {e}"),
        };
        match serde_json::from_str::<Value>(&saved) {
            Ok(data) => self.revoked.load(data.get("revokedTokens").unwrap_or(&Value::Null), now_ms()),
            Err(e) => tracing::error!("Could not read rate limits (starting empty): {e}"),
        }
    }

    /// The account a login token belongs to: right signature, not expired, not logged out, same token version,
    /// and not a bot, deleted or suspended account.
    pub fn user_from_token(&self, token: &str) -> Option<Value> {
        let now = now_ms();
        let claims = verify_token(self.store.jwt_secret(), token, now / 1000)?;
        if claims.jti.as_deref().is_some_and(|jti| self.revoked.has(jti, now)) {
            return None;
        }
        let user = self.store.get("users", &claims.uid)?;
        if ["bot", "deleted", "suspended"].iter().any(|k| user.get(*k).is_some_and(truthy)) {
            return None;
        }
        let version = user.get("tokenVersion").and_then(Value::as_f64).map_or(0, |n| n as i64);
        (claims.tv == version).then_some(user)
    }
}
