//! Who is a creator, an admin or a moderator: the checks in server/index.js that the page gates and admin routes share.

use serde_json::Value;

use crate::config::Config;
use crate::email::email_key;
use crate::text::truthy;

fn flag(u: &Value, key: &str) -> bool {
    u.get(key).is_some_and(truthy)
}

fn live_person(u: &Value) -> bool {
    !flag(u, "bot") && !flag(u, "deleted") && !flag(u, "suspended")
}

/// An account whose verified email is one of CREATOR_EMAILS.
pub fn is_creator(cfg: &Config, u: &Value) -> bool {
    !flag(u, "bot")
        && u.get("emailVerified") == Some(&Value::Bool(true))
        && u.get("email").and_then(Value::as_str).is_some_and(|e| !e.is_empty() && cfg.creator_keys.contains(&email_key(e)))
}

/// A creator account, a name in ADMIN_USERNAMES, or an account a creator made an admin (u.admin).
pub fn is_admin(cfg: &Config, u: &Value) -> bool {
    let env_admin = u.get("username").and_then(Value::as_str).is_some_and(|n| cfg.admin_usernames.contains(&n.to_lowercase()));
    live_person(u) && (env_admin || flag(u, "admin") || is_creator(cfg, u))
}

/// Someone an admin made a moderator. An admin who is also marked moderator is just an admin.
pub fn is_moderator(cfg: &Config, u: &Value) -> bool {
    live_person(u) && flag(u, "moderator") && !is_admin(cfg, u)
}

pub fn can_review(cfg: &Config, u: &Value) -> bool {
    is_admin(cfg, u) || is_moderator(cfg, u)
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn cfg() -> Config {
        Config::from_lookup(|k| match k {
            "ADMIN_USERNAMES" => Some("Boss".into()),
            "CREATOR_EMAILS" => Some("owner@example.com".into()),
            _ => None,
        })
    }

    #[test]
    fn a_creator_needs_the_address_verified() {
        let c = cfg();
        assert!(is_creator(&c, &json!({ "email": "Owner@Example.com", "emailVerified": true })));
        assert!(!is_creator(&c, &json!({ "email": "owner@example.com" })));
        assert!(!is_creator(&c, &json!({ "email": "owner@example.com", "emailVerified": true, "bot": true })));
        assert!(!is_creator(&c, &json!({ "email": "someone@example.com", "emailVerified": true })));
        assert!(!is_creator(&c, &json!({ "emailVerified": true })));
    }

    #[test]
    fn admins_come_from_three_places_and_never_when_suspended() {
        let c = cfg();
        assert!(is_admin(&c, &json!({ "username": "BOSS" })));
        assert!(is_admin(&c, &json!({ "username": "x", "admin": { "at": 1 } })));
        assert!(is_admin(&c, &json!({ "username": "x", "email": "owner@example.com", "emailVerified": true })));
        assert!(!is_admin(&c, &json!({ "username": "x" })));
        assert!(!is_admin(&c, &json!({ "username": "boss", "suspended": { "at": 1 } })));
        assert!(!is_admin(&c, &json!({ "username": "boss", "deleted": true })));
    }

    #[test]
    fn a_moderator_is_not_an_admin_and_can_review() {
        let c = cfg();
        let moderator = json!({ "username": "m", "moderator": { "at": 1 } });
        assert!(is_moderator(&c, &moderator) && can_review(&c, &moderator) && !is_admin(&c, &moderator));
        let both = json!({ "username": "boss", "moderator": { "at": 1 } });
        assert!(!is_moderator(&c, &both) && can_review(&c, &both));
        assert!(!can_review(&c, &json!({ "username": "plain" })));
    }
}
