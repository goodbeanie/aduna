use std::path::Path;

use axum::extract::State;
use axum::http::{header, HeaderName};
use axum::response::IntoResponse;
use axum::Json;
use serde_json::json;
use sha1::{Digest, Sha1};

use crate::state::AppState;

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

#[cfg(test)]
mod tests {
    use super::*;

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
