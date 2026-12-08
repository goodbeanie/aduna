use std::path::Path;

use aduna_store::now_ms;
use axum::extract::State;
use axum::http::{header, HeaderName};
use axum::response::IntoResponse;
use axum::Json;
use serde_json::{json, Value};
use sha1::{Digest, Sha1};

use crate::state::AppState;
use crate::text::truthy;

/// Which build of the site is running: a hash of the built index.html, whose script names change with every code change.
/// The page asks now and then and offers a reload when the answer differs from the one it loaded with.
pub fn build_id(index_html: &Path) -> String {
    match std::fs::read(index_html) {
        Ok(bytes) => hex::encode(Sha1::digest(bytes))[..12].to_string(),
        Err(_) => "dev".into(),
    }
}

const NO_STORE: (HeaderName, &str) = (header::CACHE_CONTROL, "no-store");

/// For Render's health check. The apps' "waiting for the server" screen polls it too, so it allows any origin.
pub async fn healthz() -> impl IntoResponse {
    ([(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*"), NO_STORE, (header::CONTENT_TYPE, "text/plain; charset=utf-8")], "ok")
}

pub async fn build(State(state): State<AppState>) -> impl IntoResponse {
    ([NO_STORE], Json(json!({ "build": &*state.build_id })))
}

/// People who count toward the home page's member goal: not bots, not deleted.
pub fn count_members<'a>(users: impl Iterator<Item = &'a Value>) -> usize {
    users.filter(|u| !u.get("bot").is_some_and(truthy) && !u.get("deleted").is_some_and(truthy)).count()
}

/// The home page's "412 of 1,000". No login, so it only ever gives two numbers. Counting walks every user,
/// so the answer is reused for 30 seconds however many visitors ask.
pub async fn members(State(state): State<AppState>) -> impl IntoResponse {
    let now = now_ms();
    let count = {
        let mut cache = state.member_count.lock().expect("member count lock");
        if now - cache.0 >= 30_000 {
            *cache = (now, state.store.with("users", |c| count_members(c.iter().map(|(_, u)| u))));
        }
        cache.1
    };
    ([(header::CACHE_CONTROL, "public, max-age=30")], Json(json!({ "count": count, "goal": state.config.member_goal })))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bots_and_deleted_accounts_are_not_members() {
        let users = [json!({ "id": "a" }), json!({ "id": "b", "bot": true }), json!({ "id": "c", "deleted": 1 }), json!({ "id": "d", "bot": false, "deleted": null })];
        assert_eq!(count_members(users.iter()), 2);
    }

    #[test]
    fn a_missing_index_is_the_dev_build() {
        assert_eq!(build_id(Path::new("definitely/not/here.html")), "dev");
    }

    #[test]
    fn the_build_id_is_the_first_12_of_the_sha1() {
        let dir = std::env::temp_dir().join(format!("aduna-build-id-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("index.html");
        std::fs::write(&file, "abc").unwrap();
        // sha1("abc") = a9993e364706816aba3e25717850c26c9cd0d89d
        assert_eq!(build_id(&file), "a9993e364706");
        std::fs::remove_dir_all(&dir).ok();
    }
}
