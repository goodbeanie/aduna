use std::path::PathBuf;

pub struct Config {
    pub port: u16,
    pub client_dist: PathBuf,
    pub trust_proxy: bool,
    /// An email provider is set up, so sign-ups have to verify their address.
    pub mailer_enabled: bool,
}

impl Config {
    pub fn from_env() -> Self {
        let var = |k: &str| std::env::var(k).ok().filter(|v| !v.is_empty());
        Self {
            port: var("PORT").and_then(|p| p.parse().ok()).unwrap_or(3000),
            client_dist: PathBuf::from(var("CLIENT_DIST").unwrap_or_else(|| "client/dist".into())),
            trust_proxy: var("TRUST_PROXY").as_deref() != Some("0"),
            mailer_enabled: var("BREVO_API_KEY").is_some() || (var("GMAIL_USER").is_some() && var("GMAIL_APP_PASSWORD").is_some()) || var("RESEND_API_KEY").is_some(),
        }
    }
}
