use std::sync::{Arc, Mutex, RwLock};
use std::time::Duration;

use aduna_store::{now_ms, Store};
use serde_json::Value;

use crate::config::Config;
use crate::ipbans::IpBans;
use crate::limits::{Limits, RateWindow};
use crate::session::verify_token;
use crate::text::truthy;

#[derive(Clone)]
pub struct AppState {
    pub store: Store,
    pub config: Arc<Config>,
    pub build_id: Arc<str>,
    pub limits: Arc<Limits>,
    pub ip_bans: Arc<RwLock<IpBans>>,
    ip_ban_saves: Arc<tokio::sync::Mutex<()>>,
    /// (when it was counted, how many people) for the home page's member goal.
    pub member_count: Arc<Mutex<(i64, usize)>>,
    /// Username checks per address on the sign-up screen. Memory only.
    pub name_checks: Arc<RateWindow>,
    /// (when it was counted, the sign-up bar's numbers) for the Founding Member bar.
    pub founding_bar: Arc<Mutex<(i64, Option<Value>)>>,
}

impl AppState {
    pub fn new(store: Store, config: Config) -> Self {
        let build_id = crate::health::build_id(&config.client_dist.join("index.html"));
        let limits = Limits::from_lookup(|k| std::env::var(k).ok());
        Self {
            store,
            config: Arc::new(config),
            build_id: build_id.into(),
            limits: Arc::new(limits),
            ip_bans: Arc::new(RwLock::new(IpBans::default())),
            ip_ban_saves: Arc::new(tokio::sync::Mutex::new(())),
            member_count: Arc::new(Mutex::new((0, 0))),
            name_checks: Arc::new(RateWindow::new(60.0, 60_000)),
            founding_bar: Arc::new(Mutex::new((0, None))),
        }
    }

    /// A broken saved list starts empty rather than stopping the server.
    pub async fn load_ip_bans(&self) {
        let saved = match self.store.get_meta("ipbans").await {
            Ok(raw) => raw.unwrap_or_else(|| "[]".into()),
            Err(e) => return tracing::error!("Could not load the IP bans: {e}"),
        };
        match serde_json::from_str::<Value>(&saved) {
            Ok(list) => self.ip_bans.write().expect("ip bans lock").load(&list),
            Err(e) => tracing::error!("Could not load the IP bans: {e}"),
        }
    }

    /// One write at a time, so two changes never overwrite each other.
    pub async fn save_ip_bans(&self) {
        let _one_at_a_time = self.ip_ban_saves.lock().await;
        let json = self.ip_bans.read().expect("ip bans lock").snapshot().to_string();
        if let Err(e) = self.store.set_meta("ipbans", &json).await {
            tracing::error!("Could not save the IP bans: {e}");
        }
    }

    /// The rate limits, the login lockout and the list of logged-out token ids are saved together in meta "ratelimits".
    pub async fn load_limits(&self) {
        let saved = match self.store.get_meta("ratelimits").await {
            Ok(Some(raw)) => raw,
            Ok(None) => return,
            Err(e) => return tracing::error!("Could not load rate limits (starting empty): {e}"),
        };
        match serde_json::from_str::<Value>(&saved) {
            Ok(data) => self.limits.load(&data, now_ms()),
            Err(e) => tracing::error!("Could not read rate limits (starting empty): {e}"),
        }
    }

    pub async fn save_limits(&self) {
        let Some(json) = self.limits.snapshot_if_changed(now_ms()).await else { return };
        match self.store.set_meta("ratelimits", &json).await {
            Ok(()) => self.limits.mark_saved(json).await,
            Err(e) => tracing::error!("Could not save rate limits: {e}"),
        }
    }

    /// Saves shortly after a limit changes, at most once every 5 seconds.
    pub fn keep_limits_saved(&self) -> tokio::task::JoinHandle<()> {
        let state = self.clone();
        tokio::spawn(async move {
            loop {
                state.limits.changed().await;
                tokio::time::sleep(Duration::from_secs(5)).await;
                state.save_limits().await;
            }
        })
    }

    /// The account a login token belongs to: right signature, not expired, not logged out, same token version,
    /// and not a bot, deleted or suspended account.
    pub fn user_from_token(&self, token: &str) -> Option<Value> {
        let now = now_ms();
        let claims = verify_token(self.store.jwt_secret(), token, now / 1000)?;
        if claims.jti.as_deref().is_some_and(|jti| self.limits.revoked.has(jti, now)) {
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
