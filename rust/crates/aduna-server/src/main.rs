use aduna_server::config::Config;
use aduna_server::{router, AppState};
use aduna_store::{Store, StoreConfig};

#[tokio::main]
async fn main() {
    tracing_subscriber::fmt().with_env_filter(tracing_subscriber::EnvFilter::try_from_default_env().unwrap_or_else(|_| "info".into())).init();

    let store = match Store::init(StoreConfig::from_env().unwrap_or_else(|e| fatal(e))).await {
        Ok(s) => s,
        Err(e) => fatal(e),
    };
    let config = Config::from_env();
    let port = config.port;
    let app_state = AppState::new(store.clone(), config);
    app_state.load_limits().await;
    let app = router(app_state);

    let listener = tokio::net::TcpListener::bind(("0.0.0.0", port)).await.unwrap_or_else(|e| fatal(e));
    tracing::info!("Aduna (Rust) is listening on port {port}");
    axum::serve(listener, app).with_graceful_shutdown(shutdown()).await.unwrap_or_else(|e| fatal(e));

    store.close().await;
}

fn fatal(e: impl std::fmt::Display) -> ! {
    eprintln!("{e}");
    std::process::exit(1);
}

async fn shutdown() {
    #[cfg(unix)]
    {
        use tokio::signal::unix::{signal, SignalKind};
        let mut term = signal(SignalKind::terminate()).expect("SIGTERM handler");
        tokio::select! {
            _ = tokio::signal::ctrl_c() => {}
            _ = term.recv() => {}
        }
    }
    #[cfg(not(unix))]
    {
        let _ = tokio::signal::ctrl_c().await;
    }
}
