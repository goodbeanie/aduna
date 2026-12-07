use std::sync::Arc;

use aduna_store::Store;

use crate::config::Config;

#[derive(Clone)]
pub struct AppState {
    pub store: Store,
    pub config: Arc<Config>,
    pub build_id: Arc<str>,
}

impl AppState {
    pub fn new(store: Store, config: Config) -> Self {
        let build_id = crate::health::build_id(&config.client_dist.join("index.html"));
        Self { store, config: Arc::new(config), build_id: build_id.into() }
    }
}
