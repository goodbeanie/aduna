use std::collections::HashSet;
use std::path::PathBuf;

use crate::email::{clean_email, email_key};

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
        Self {
            port: var("PORT").and_then(|p| p.parse().ok()).unwrap_or(3000),
            client_dist: PathBuf::from(var("CLIENT_DIST").unwrap_or_else(|| "client/dist".into())),
            trust_proxy: var("TRUST_PROXY").as_deref() != Some("0"),
            mailer_enabled: var("BREVO_API_KEY").is_some() || (var("GMAIL_USER").is_some() && var("GMAIL_APP_PASSWORD").is_some()) || var("RESEND_API_KEY").is_some(),
            csp_mode: var("CSP_MODE").unwrap_or_else(|| "enforce".into()).to_lowercase(),
            tax_collect_in: var("TAX_COLLECT_IN").is_some(),
            turnstile: var("TURNSTILE_SECRET").is_some() && var("TURNSTILE_SITE_KEY").is_some(),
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
    fn int_prefix_follows_parse_int() {
        assert_eq!(int_prefix("42abc"), Some(42));
        assert_eq!(int_prefix("  -7"), Some(-7));
        assert_eq!(int_prefix("+3"), Some(3));
        assert_eq!(int_prefix("x1"), None);
        assert_eq!(int_prefix(""), None);
    }
}
