//! The built web client: the pages Express serves from client/dist, their sign-in gates, the installer and update feed,
//! and the fallback that opens the app for any other address. This is also where unknown API paths end up.

use std::path::{Path, PathBuf};

use axum::extract::{Request, State};
use axum::http::{header, HeaderMap, HeaderValue, Method, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde_json::{json, Value};
use tower::ServiceExt;
use tower_http::services::ServeFile;

use crate::auth::{needs_verify, ApiError};
use crate::headers::{header_text, is_api};
use crate::roles::can_review;
use crate::session::{is_secure, read_session_cookie};
use crate::state::AppState;
use crate::text::{js_number, js_string, num, truthy};

const NO_STORE: &str = "no-store";
const CHECKED: &str = "public, max-age=0";
const IMMUTABLE: &str = "public, max-age=31536000, immutable";
const A_DAY: &str = "public, max-age=86400";

/// The three letters of "%41" and the like. None for a broken escape or text that is not UTF-8.
fn percent_decode(s: &str) -> Option<String> {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            let hex = std::str::from_utf8(bytes.get(i + 1..i + 3)?).ok()?;
            out.push(u8::from_str_radix(hex, 16).ok()?);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

/// The file under the client folder this address names, if there is one. Dot files and anything that climbs out are not served.
fn static_file(dist: &Path, path: &str) -> Option<PathBuf> {
    let rel = path.strip_prefix('/').unwrap_or(path);
    let mut file = dist.to_path_buf();
    for part in rel.split('/') {
        if part.is_empty() || part.starts_with('.') || part.contains(['\\', ':', '\0']) {
            return None;
        }
        file.push(part);
    }
    file.is_file().then_some(file)
}

/// Vite names everything under assets/ after its content, so a browser never needs to ask again.
fn static_cache(path: &str) -> Option<&'static str> {
    match path.trim_start_matches('/').split('/').next()? {
        "assets" => Some(IMMUTABLE),
        "fonts" | "sounds" | "icons" | "deco" | "badges" | "tossface" => Some(A_DAY),
        _ => None,
    }
}

/// `/payments`, `/affiliate`, `/dev`, `/art`, `/posts` and `/posts/<id>`, with or without a closing slash.
fn is_signed_in_page(path: &str) -> bool {
    let path = path.strip_suffix('/').unwrap_or(path);
    let Some(rest) = path.strip_prefix('/') else { return false };
    match rest.split_once('/') {
        None => matches!(rest, "payments" | "affiliate" | "dev" | "art" | "posts"),
        Some(("posts", id)) => (1..=64).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-'),
        Some(_) => false,
    }
}

/// The installer's file name from the update feed's `path:` line.
fn feed_path(yml: &str) -> Option<&str> {
    let value = yml.split('\n').find_map(|line| line.strip_prefix("path:"))?.trim();
    (!value.is_empty() && !value.contains(char::is_whitespace)).then_some(value)
}

fn is_exe_name(name: &str) -> bool {
    name.strip_suffix(".exe").is_some_and(|stem| !stem.is_empty() && stem.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'.' | b'-')))
}

fn is_apk_path(path: &str) -> bool {
    path.strip_prefix("/updates/").is_some_and(is_apk_name)
}

/// Points the feed's relative file addresses at the downloads bucket.
fn point_at_base(yml: &str, base: &str) -> String {
    fn one(line: &str, base: &str) -> Option<String> {
        let rest = line.trim_start().strip_prefix('-')?.trim_start().strip_prefix("url:")?;
        let value = rest.trim();
        if value.is_empty() || value.contains(char::is_whitespace) || value.starts_with("http://") || value.starts_with("https://") {
            return None;
        }
        let value_at = (line.len() - rest.len()) + (rest.len() - rest.trim_start().len());
        Some(format!("{}{base}/{value}", &line[..value_at]))
    }
    yml.split('\n').map(|line| one(line, base).unwrap_or_else(|| line.to_string())).collect::<Vec<_>>().join("\n")
}

fn with_cache(mut res: Response, value: &'static str) -> Response {
    if !res.status().is_client_error() && !res.status().is_server_error() {
        res.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static(value));
    }
    res
}

fn redirect(to: &str) -> Response {
    (StatusCode::FOUND, [(header::LOCATION, to)]).into_response()
}

fn not_found() -> Response {
    (StatusCode::NOT_FOUND, "Not found").into_response()
}

async fn send_file(file: &Path, req: Request) -> Response {
    match ServeFile::new(file).oneshot(req).await {
        Ok(res) => res.into_response(),
        Err(never) => match never {},
    }
}

/// The person behind the login cookie. The gated pages read the cookie only, like the Node server does.
fn cookie_user(state: &AppState, headers: &HeaderMap) -> Option<Value> {
    let secure = is_secure(header_text(headers, "x-forwarded-proto"), state.config.trust_proxy);
    state.user_from_token(&read_session_cookie(header_text(headers, "cookie"), secure))
}

fn feed(dist: &Path) -> Option<String> {
    std::fs::read_to_string(dist.join("updates").join("latest.yml")).ok()
}

/// Where a download is served from: the downloads bucket when DOWNLOAD_BASE_URL is set, else this site's /updates/.
fn download_url(base: &str, file: &str) -> String {
    if base.is_empty() {
        format!("/updates/{file}")
    } else {
        format!("{base}/{file}")
    }
}

fn is_apk_name(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    lower.strip_suffix(".apk").is_some_and(|stem| !stem.is_empty() && stem.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'.' | b'-')))
}

/// The phone app's update feed, updates/latest.json = { versionCode, versionName, file }, with the full APK address filled in.
/// An APK that ships with the site wins over the bucket. With neither there is nothing to offer: the phone would be
/// handed the app's home page and fail with "problem parsing the package".
pub fn apk_feed_entry(feed: &Value, origin: &str, base: &str, on_site: impl Fn(&str) -> bool) -> Option<Value> {
    let code = js_number(feed.get("versionCode"));
    let file = feed.get("file").filter(|v| truthy(v)).map_or_else(|| "Aduna.apk".to_string(), js_string);
    if !(code > 0.0) || !is_apk_name(&file) {
        return None;
    }
    let url = if on_site(&file) {
        format!("{origin}/updates/{file}")
    } else if !base.is_empty() {
        format!("{base}/{file}")
    } else {
        return None;
    };
    let name = feed.get("versionName").filter(|v| truthy(v)).map(js_string).unwrap_or_default();
    Some(json!({ "versionCode": num(code), "versionName": name, "url": url }))
}

/// What the phone app reads; no login, never cached.
pub async fn apk_feed(State(state): State<AppState>, headers: HeaderMap) -> Response {
    let updates = state.config.client_dist.join("updates");
    let scheme = if is_secure(header_text(&headers, "x-forwarded-proto"), state.config.trust_proxy) { "https" } else { "http" };
    let origin = format!("{scheme}://{}", header_text(&headers, "host"));
    let entry = std::fs::read_to_string(updates.join("latest.json"))
        .ok()
        .and_then(|raw| serde_json::from_str::<Value>(&raw).ok())
        .and_then(|feed| apk_feed_entry(&feed, &origin, &state.config.download_base, |f| updates.join(f).is_file()));
    match entry {
        Some(e) => ([(header::CACHE_CONTROL, "no-cache")], Json(e)).into_response(),
        None => ApiError::new(StatusCode::NOT_FOUND, "No update available").into_response(),
    }
}

/// Everything that no route claimed: unknown API paths get a JSON 404, the rest is the client.
pub async fn fallback(State(state): State<AppState>, req: Request) -> Response {
    let path = req.uri().path().to_string();
    if is_api(&path) {
        return ApiError::new(StatusCode::NOT_FOUND, "Not found").into_response();
    }
    let dist = state.config.client_dist.clone();
    if !matches!(*req.method(), Method::GET | Method::HEAD) || !dist.is_dir() {
        return not_found();
    }
    let base = state.config.download_base.as_str();
    let route = if path.len() > 1 { path.trim_end_matches('/').to_ascii_lowercase() } else { path.clone() };
    let index = dist.join("index.html");

    if route == "/" {
        let landing = dist.join("landing.html");
        if landing.is_file() {
            return with_cache(send_file(&landing, req).await, CHECKED);
        }
    } else if route == "/admin" {
        let allowed = cookie_user(&state, req.headers()).is_some_and(|u| can_review(&state.config, &u) && !needs_verify(&state.config, &u));
        return if allowed { with_cache(send_file(&index, req).await, NO_STORE) } else { redirect("/") };
    } else if is_signed_in_page(&path) {
        let allowed = cookie_user(&state, req.headers()).is_some_and(|u| !needs_verify(&state.config, &u));
        return if allowed { with_cache(send_file(&index, req).await, NO_STORE) } else { redirect("/app") };
    } else if route == "/terms" {
        return with_cache(send_file(&dist.join("terms.html"), req).await, CHECKED);
    } else if route == "/download" {
        return with_cache(send_file(&dist.join("download.html"), req).await, CHECKED);
    } else if route == "/download/file" {
        let file = feed(&dist).and_then(|yml| feed_path(&yml).map(String::from)).filter(|f| is_exe_name(f));
        return match file {
            Some(f) if !base.is_empty() || dist.join("updates").join(&f).is_file() => redirect(&download_url(base, &f)),
            _ => redirect("/app"),
        };
    } else if route == "/download/android" {
        return if !base.is_empty() || dist.join("updates").join("Aduna.apk").is_file() { redirect(&download_url(base, "Aduna.apk")) } else { redirect("/app") };
    } else if route == "/updates/latest.yml" {
        let Some(mut yml) = feed(&dist) else { return (StatusCode::NOT_FOUND, "No update available").into_response() };
        if !base.is_empty() {
            yml = point_at_base(&yml, base);
        }
        return with_cache(([(header::CONTENT_TYPE, "text/yaml; charset=utf-8")], yml).into_response(), "no-cache");
    } else if is_apk_path(&path) {
        let file = dist.join("updates").join(path.rsplit('/').next().unwrap_or_default());
        if !file.is_file() {
            return not_found();
        }
        let mut res = with_cache(send_file(&file, req).await, "no-cache");
        res.headers_mut().insert(header::CONTENT_TYPE, HeaderValue::from_static("application/vnd.android.package-archive"));
        return res;
    }

    let Some(decoded) = percent_decode(&path) else { return (StatusCode::BAD_REQUEST, "Bad request").into_response() };
    if let Some(file) = static_file(&dist, &decoded) {
        let res = send_file(&file, req).await;
        return match static_cache(&decoded) {
            Some(value) => with_cache(res, value),
            None => res,
        };
    }
    if route == "/updates" || route.starts_with("/updates/") {
        return not_found();
    }
    let top = path.strip_prefix('/').unwrap_or(&path);
    if top.starts_with("api") || top.starts_with("socket.io") {
        return not_found();
    }
    with_cache(send_file(&index, req).await, CHECKED)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("aduna-client-{name}-{}", std::process::id()));
        std::fs::create_dir_all(dir.join("assets")).unwrap();
        dir
    }

    #[test]
    fn escapes_are_decoded_or_refused() {
        assert_eq!(percent_decode("/a%20b/%C3%A9").as_deref(), Some("/a b/é"));
        assert_eq!(percent_decode("/plain").as_deref(), Some("/plain"));
        assert_eq!(percent_decode("/bad%2"), None);
        assert_eq!(percent_decode("/bad%zz"), None);
        assert_eq!(percent_decode("/%FF"), None);
    }

    #[test]
    fn only_real_files_inside_the_client_folder_are_served() {
        let dist = temp_dir("static");
        std::fs::write(dist.join("assets").join("app.js"), "x").unwrap();
        std::fs::write(dist.join(".secret"), "x").unwrap();
        std::fs::write(dist.join("robots.txt"), "x").unwrap();
        assert!(static_file(&dist, "/assets/app.js").is_some());
        assert!(static_file(&dist, "/robots.txt").is_some());
        assert!(static_file(&dist, "/assets/missing.js").is_none());
        assert!(static_file(&dist, "/assets").is_none(), "a folder is not a file");
        assert!(static_file(&dist, "/").is_none());
        assert!(static_file(&dist, "/.secret").is_none());
        assert!(static_file(&dist, "/assets/../robots.txt").is_none());
        assert!(static_file(&dist, "//robots.txt").is_none());
        assert!(static_file(&dist, "/assets\\app.js").is_none());
        assert!(static_file(&dist, "/C:/Windows/win.ini").is_none());
        std::fs::remove_dir_all(&dist).ok();
    }

    #[test]
    fn hashed_and_asset_folders_are_cached() {
        assert_eq!(static_cache("/assets/index-abc.js"), Some(IMMUTABLE));
        assert_eq!(static_cache("/fonts/a.woff2"), Some(A_DAY));
        assert_eq!(static_cache("/tossface/1f600.png"), Some(A_DAY));
        assert_eq!(static_cache("/favicon.ico"), None);
        assert_eq!(static_cache("/assetsx/a.js"), None);
    }

    #[test]
    fn the_pages_that_need_a_sign_in() {
        for yes in ["/payments", "/payments/", "/affiliate", "/dev", "/art", "/posts", "/posts/", "/posts/abc_DEF-123", "/posts/x"] {
            assert!(is_signed_in_page(yes), "{yes}");
        }
        for no in ["/", "/app", "/payments/x", "/posts/a/b", "/posts/has space", "/posts//", "/Posts", "/payment", "/art/x/y"] {
            assert!(!is_signed_in_page(no), "{no}");
        }
        assert!(is_signed_in_page(&format!("/posts/{}", "a".repeat(64))));
        assert!(!is_signed_in_page(&format!("/posts/{}", "a".repeat(65))));
    }

    #[test]
    fn the_installer_name_comes_from_the_feed() {
        let yml = "version: 1.4.120\nfiles:\n  - url: Aduna-Setup-1.4.120.exe\npath: Aduna-Setup-1.4.120.exe\nsha512: abc\n";
        assert_eq!(feed_path(yml), Some("Aduna-Setup-1.4.120.exe"));
        assert_eq!(feed_path("path:   spaced.exe  \r\n"), Some("spaced.exe"));
        assert_eq!(feed_path("path: two words.exe"), None);
        assert_eq!(feed_path("path:"), None);
        assert_eq!(feed_path("version: 1"), None);
        assert!(is_exe_name("Aduna-Setup-1.4.120.exe") && is_exe_name("a_b.c.exe"));
        for bad in [".exe", "a.exe.txt", "../a.exe", "a b.exe", "a/b.exe", "a.EXE"] {
            assert!(!is_exe_name(bad), "{bad}");
        }
    }

    #[test]
    fn apk_addresses() {
        assert!(is_apk_path("/updates/Aduna.apk") && is_apk_path("/updates/aduna-1.0.12.APK"));
        for bad in ["/updates/.apk", "/updates/a/b.apk", "/updates/a.apk.exe", "/other/a.apk", "/updates/"] {
            assert!(!is_apk_path(bad), "{bad}");
        }
    }

    #[test]
    fn relative_feed_addresses_move_to_the_bucket() {
        let yml = "version: 1\nfiles:\n  - url: Aduna-Setup.exe\n    sha512: abc\n  - url:   Other.exe  \n  - url: https://elsewhere.example/x.exe\npath: Aduna-Setup.exe\n";
        let out = point_at_base(yml, "https://dl.example.com");
        assert_eq!(
            out,
            "version: 1\nfiles:\n  - url: https://dl.example.com/Aduna-Setup.exe\n    sha512: abc\n  - url:   https://dl.example.com/Other.exe\n  - url: https://elsewhere.example/x.exe\npath: Aduna-Setup.exe\n"
        );
    }

    #[test]
    fn downloads_come_from_the_bucket_or_this_site() {
        assert_eq!(download_url("", "Aduna.apk"), "/updates/Aduna.apk");
        assert_eq!(download_url("https://dl.example.com", "Aduna.apk"), "https://dl.example.com/Aduna.apk");
    }

    #[test]
    fn the_apk_feed_prefers_the_site_then_the_bucket_then_nothing() {
        let feed = serde_json::json!({ "versionCode": "12", "versionName": "1.0.12" });
        let on_site = apk_feed_entry(&feed, "https://aduna.example", "https://dl.example.com", |_| true).unwrap();
        assert_eq!(on_site, serde_json::json!({ "versionCode": 12, "versionName": "1.0.12", "url": "https://aduna.example/updates/Aduna.apk" }));
        let bucket = apk_feed_entry(&feed, "https://aduna.example", "https://dl.example.com", |_| false).unwrap();
        assert_eq!(bucket["url"], "https://dl.example.com/Aduna.apk");
        assert_eq!(apk_feed_entry(&feed, "https://aduna.example", "", |_| false), None, "nowhere to download it from");
        for bad in [serde_json::json!({ "versionCode": 0 }), serde_json::json!({ "versionCode": "x" }), serde_json::json!({ "versionCode": 3, "file": "../a.apk" }), serde_json::json!({ "versionCode": 3, "file": "a.exe" })] {
            assert_eq!(apk_feed_entry(&bad, "o", "b", |_| true), None, "{bad}");
        }
        let named = apk_feed_entry(&serde_json::json!({ "versionCode": 4, "file": "Aduna-4.APK" }), "o", "", |_| true).unwrap();
        assert_eq!((named["url"].as_str(), named["versionName"].as_str()), (Some("o/updates/Aduna-4.APK"), Some("")));
    }
}
