use std::collections::HashSet;
use std::path::PathBuf;

use crate::email::{clean_email, email_key, js_space};

pub struct Config {
    pub port: u16,
    pub client_dist: PathBuf,
    pub trust_proxy: bool,
    /// An email provider is set up, so sign-ups have to verify their address.
    pub mailer_enabled: bool,
    /// CSP_MODE, lowercased: "enforce" (default), "report-only" or "off".
    pub csp_mode: String,
    pub tax_collect_in: bool,
    pub turnstile: bool,
    pub turnstile_site_key: String,
    /// "Continue with Google" is set up (both GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET).
    pub google_login: bool,
    /// Sign-up files an application for an admin to approve (APPLY_TO_JOIN; on unless NODE_ENV is "test").
    pub apply_to_join: bool,
    /// The invite code of the server everyone starts in (DEFAULT_SERVER_INVITE, "aduna" when unset); None when it is off.
    pub default_server_invite: Option<String>,
    pub adsense_client: String,
    pub status_notice_url: String,
    /// IP_BAN=off is the way back in if a mistake ever blocks everybody.
    pub ip_ban_on: bool,
    /// DOWNLOAD_BASE_URL without the trailing slashes: where the installers live when they are not on this site.
    pub download_base: String,
    pub member_goal: i64,
    /// ADMIN_USERNAMES, lowercased.
    pub admin_usernames: HashSet<String>,
    /// The mailbox keys of CREATOR_EMAILS.
    pub creator_keys: HashSet<String>,
}

impl Config {
    pub fn from_env() -> Self {
        Self::from_lookup(|k| std::env::var(k).ok())
    }

    pub fn from_lookup(get: impl Fn(&str) -> Option<String>) -> Self {
        let var = |k: &str| get(k).filter(|v| !v.is_empty());
        let text = |k: &str| var(k).unwrap_or_default();
        let trimmed = |k: &str| text(k).trim_matches(js_space).to_string();
        let apply = trimmed("APPLY_TO_JOIN").to_lowercase();
        let default_invite = get("DEFAULT_SERVER_INVITE").map_or_else(|| "aduna".to_string(), |v| v.trim_matches(js_space).to_lowercase());
        Self {
            port: var("PORT").and_then(|p| p.parse().ok()).unwrap_or(3000),
            client_dist: PathBuf::from(var("CLIENT_DIST").unwrap_or_else(|| "client/dist".into())),
            trust_proxy: var("TRUST_PROXY").as_deref() != Some("0"),
            mailer_enabled: var("BREVO_API_KEY").is_some() || (var("GMAIL_USER").is_some() && var("GMAIL_APP_PASSWORD").is_some()) || var("RESEND_API_KEY").is_some(),
            csp_mode: var("CSP_MODE").unwrap_or_else(|| "enforce".into()).to_lowercase(),
            tax_collect_in: var("TAX_COLLECT_IN").is_some(),
            turnstile: !trimmed("TURNSTILE_SECRET").is_empty() && !trimmed("TURNSTILE_SITE_KEY").is_empty(),
            turnstile_site_key: trimmed("TURNSTILE_SITE_KEY"),
            google_login: !trimmed("GOOGLE_CLIENT_ID").is_empty() && !trimmed("GOOGLE_CLIENT_SECRET").is_empty(),
            apply_to_join: if apply.is_empty() { var("NODE_ENV").as_deref() != Some("test") } else { !matches!(apply.as_str(), "off" | "0" | "false" | "no") },
            default_server_invite: Some(default_invite).filter(|code| !code.is_empty() && code != "off"),
            adsense_client: text("ADSENSE_CLIENT"),
            status_notice_url: text("STATUS_NOTICE_URL"),
            ip_ban_on: !matches!(text("IP_BAN").trim().to_lowercase().as_str(), "off" | "0" | "false" | "no"),
            download_base: text("DOWNLOAD_BASE_URL").trim().trim_end_matches('/').to_string(),
            member_goal: int_prefix(&text("MEMBER_GOAL")).filter(|n| *n > 0).unwrap_or(1000),
            admin_usernames: text("ADMIN_USERNAMES").to_lowercase().split(',').map(|x| x.trim().to_string()).filter(|x| !x.is_empty()).collect(),
            creator_keys: text("CREATOR_EMAILS").split(',').filter_map(clean_email).map(|e| email_key(&e)).collect(),
        }
    }
}

/// `parseInt(s, 10)`: the whole number at the start of the text, if there is one.
pub fn int_prefix(s: &str) -> Option<i64> {
    let s = s.trim_start();
    let (sign, digits) = match s.strip_prefix('-') {
        Some(rest) => (-1, rest),
        None => (1, s.strip_prefix('+').unwrap_or(s)),
    };
    let end = digits.find(|c: char| !c.is_ascii_digit()).unwrap_or(digits.len());
    digits[..end].parse::<i64>().ok().map(|n| sign * n)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn with(pairs: &'static [(&str, &str)]) -> Config {
        Config::from_lookup(|k| pairs.iter().find(|(name, _)| *name == k).map(|(_, v)| v.to_string()))
    }

    #[test]
    fn defaults() {
        let c = with(&[]);
        assert_eq!((c.port, c.trust_proxy, c.mailer_enabled, c.ip_ban_on, c.member_goal), (3000, true, false, true, 1000));
        assert_eq!(c.csp_mode, "enforce");
        assert!(c.download_base.is_empty() && c.admin_usernames.is_empty() && c.creator_keys.is_empty());
    }

    #[test]
    fn settings_are_read_the_way_node_reads_them() {
        let c = with(&[
            ("PORT", "8080"),
            ("TRUST_PROXY", "0"),
            ("CSP_MODE", "Report-Only"),
            ("IP_BAN", " Off "),
            ("DOWNLOAD_BASE_URL", " https://dl.example.com// "),
            ("MEMBER_GOAL", "2500 people"),
            ("ADMIN_USERNAMES", "Alice, bob ,,"),
            ("CREATOR_EMAILS", "My.Name+x@gmail.com, junk, other@example.com"),
            ("TURNSTILE_SECRET", "s"),
        ]);
        assert_eq!((c.port, c.trust_proxy, c.ip_ban_on, c.member_goal), (8080, false, false, 2500));
        assert_eq!(c.csp_mode, "report-only");
        assert_eq!(c.download_base, "https://dl.example.com");
        assert!(c.admin_usernames.contains("alice") && c.admin_usernames.contains("bob") && c.admin_usernames.len() == 2);
        assert!(c.creator_keys.contains("myname@gmail.com") && c.creator_keys.contains("other@example.com") && c.creator_keys.len() == 2);
        assert!(!c.turnstile, "needs the site key as well");
    }

    #[test]
    fn a_goal_that_is_not_positive_falls_back() {
        for v in ["0", "-5", "abc", ""] {
            let c = Config::from_lookup(|k| (k == "MEMBER_GOAL").then(|| v.to_string()));
            assert_eq!(c.member_goal, 1000, "{v}");
        }
    }

    #[test]
    fn sign_up_options_follow_the_environment() {
        let c = with(&[]);
        assert!(c.apply_to_join && !c.google_login && c.turnstile_site_key.is_empty());
        assert_eq!(c.default_server_invite.as_deref(), Some("aduna"));
        assert!(!with(&[("NODE_ENV", "test")]).apply_to_join);
        assert!(with(&[("NODE_ENV", "test"), ("APPLY_TO_JOIN", "Yes")]).apply_to_join);
        assert!(!with(&[("APPLY_TO_JOIN", " OFF ")]).apply_to_join);
        assert_eq!(with(&[("DEFAULT_SERVER_INVITE", " Lobby ")]).default_server_invite.as_deref(), Some("lobby"));
        for off in ["off", "OFF", "  "] {
            let c = Config::from_lookup(|k| (k == "DEFAULT_SERVER_INVITE").then(|| off.to_string()));
            assert_eq!(c.default_server_invite, None, "{off:?}");
        }
        let c = with(&[("GOOGLE_CLIENT_ID", "id"), ("GOOGLE_CLIENT_SECRET", " "), ("TURNSTILE_SECRET", "s"), ("TURNSTILE_SITE_KEY", " key ")]);
        assert!(!c.google_login);
        assert_eq!((c.turnstile, c.turnstile_site_key.as_str()), (true, "key"));
        assert!(with(&[("GOOGLE_CLIENT_ID", "id"), ("GOOGLE_CLIENT_SECRET", "secret")]).google_login);
    }

    #[test]
    fn int_prefix_follows_parse_int() {
        assert_eq!(int_prefix("42abc"), Some(42));
        assert_eq!(int_prefix("  -7"), Some(-7));
        assert_eq!(int_prefix("+3"), Some(3));
        assert_eq!(int_prefix("x1"), None);
        assert_eq!(int_prefix(""), None);
    }
}
