//! What every request gets from the shell: security headers, the cross-site check, no-store on API answers,
//! the visitor's address and the sign-in rate limit. Same rules as server/security.js and the top of server/index.js.

use std::net::{IpAddr, SocketAddr};
use std::sync::Arc;

use axum::extract::{ConnectInfo, FromRequestParts, Request, State};
use axum::http::request::Parts;
use axum::http::{header, HeaderMap, HeaderName, HeaderValue, Method, StatusCode};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};

use crate::auth::ApiError;
use crate::config::Config;
use crate::session::{has_session_cookie, is_secure};
use crate::state::AppState;

const DEFAULT_STATUS_NOTICE_URL: &str = "https://adunafront.nathankennethvc2.workers.dev/status-notice";

const CSP: &[(&str, &str)] = &[
    ("default-src", "'self'"),
    ("script-src", "'self'"),
    ("style-src", "'self'"),
    ("img-src", "'self' data: blob: https://*.giphy.com https://*.steamstatic.com https://*.mzstatic.com"),
    ("media-src", "'self' blob: https://*.giphy.com https://*.mzstatic.com https://audio-ssl.itunes.apple.com"),
    ("font-src", "'self'"),
    ("connect-src", "'self'"),
    ("worker-src", "'self' blob:"),
    ("frame-src", "'none'"),
    ("object-src", "'none'"),
    ("base-uri", "'self'"),
    ("form-action", "'self'"),
    ("frame-ancestors", "'none'"),
];

pub fn header_text<'a>(headers: &'a HeaderMap, name: &str) -> &'a str {
    headers.get(name).and_then(|v| v.to_str().ok()).unwrap_or("")
}

pub fn is_api(path: &str) -> bool {
    path == "/api" || path.starts_with("/api/")
}

/// The host (with a port, unless it is the scheme's default) of an address like `https://Example.com:443/x`.
fn host_of(url: &str) -> Option<String> {
    let (scheme, rest) = url.trim().split_once("://")?;
    let authority = rest.split(['/', '?', '#']).next()?;
    let host = authority.rsplit('@').next()?.to_ascii_lowercase();
    let default_port = match scheme.to_ascii_lowercase().as_str() {
        "http" => ":80",
        "https" => ":443",
        _ => "",
    };
    let host = match host.strip_suffix(default_port) {
        Some(bare) if !default_port.is_empty() => bare.to_string(),
        _ => host,
    };
    (!host.is_empty()).then_some(host)
}

/// `scheme://host` of an http(s) address, or an empty string when it is not one.
fn origin_of(url: &str) -> String {
    let scheme = url.trim().split_once("://").map(|(s, _)| s.to_ascii_lowercase());
    match (scheme.as_deref(), host_of(url)) {
        (Some(s @ ("http" | "https")), Some(host)) if host.bytes().all(|b| b.is_ascii_graphic()) => format!("{s}://{host}"),
        _ => String::new(),
    }
}

fn is_adsense_id(s: &str) -> bool {
    s.strip_prefix("ca-pub-").is_some_and(|digits| (10..=20).contains(&digits.len()) && digits.bytes().all(|b| b.is_ascii_digit()))
}

/// The content security policy, with the extra addresses the host's settings call for.
/// Where a directive has extras they are appended, except frame-src, whose `'none'` they replace.
pub fn csp_for(cfg: &Config) -> String {
    let mut extra: Vec<(&'static str, String)> = Vec::new();
    let mut put = |directive: &'static str, value: &str| {
        if let Some(entry) = extra.iter_mut().find(|e| e.0 == directive) {
            entry.1.push(' ');
            entry.1.push_str(value);
        } else {
            extra.push((directive, value.to_string()));
        }
    };
    if cfg.tax_collect_in {
        put("connect-src", "https://api.bigdatacloud.net");
    }
    if cfg.turnstile {
        put("script-src", "https://challenges.cloudflare.com");
        put("frame-src", "https://challenges.cloudflare.com");
        put("connect-src", "https://challenges.cloudflare.com");
    }
    if is_adsense_id(cfg.adsense_client.trim()) {
        put("script-src", "https://pagead2.googlesyndication.com https://partner.googleadservices.com https://tpc.googlesyndication.com https://www.googletagservices.com https://*.google.com https://*.adtrafficquality.google");
        put("frame-src", "https://googleads.g.doubleclick.net https://tpc.googlesyndication.com https://*.googlesyndication.com https://*.google.com https://*.doubleclick.net https://*.adtrafficquality.google");
        put("connect-src", "https://pagead2.googlesyndication.com https://*.google.com https://*.doubleclick.net https://*.adtrafficquality.google");
        put("img-src", "https://pagead2.googlesyndication.com https://*.google.com https://*.doubleclick.net https://*.adtrafficquality.google");
    }
    let notice = if cfg.status_notice_url.is_empty() { DEFAULT_STATUS_NOTICE_URL } else { &cfg.status_notice_url };
    let origin = origin_of(notice);
    if !origin.is_empty() {
        put("connect-src", &origin);
    }
    let mut parts = Vec::new();
    for (directive, value) in CSP {
        let added = extra.iter().find(|e| e.0 == *directive).map(|e| e.1.as_str());
        parts.push(match added {
            Some(added) if *directive == "frame-src" => format!("{directive} {added}"),
            Some(added) => format!("{directive} {value} {added}"),
            None => format!("{directive} {value}"),
        });
    }
    parts.join("; ")
}

/// The headers every answer carries. A header a route already set is left alone, so a route can send its own policy.
pub struct SecurityHeaders {
    csp: Option<(HeaderName, HeaderValue)>,
    permissions: HeaderValue,
    trust_proxy: bool,
}

impl SecurityHeaders {
    pub fn new(cfg: &Config) -> Self {
        let name = if cfg.csp_mode == "report-only" { "content-security-policy-report-only" } else { "content-security-policy" };
        let csp = (cfg.csp_mode != "off").then(|| (HeaderName::from_static(name), HeaderValue::from_str(&csp_for(cfg)).expect("the policy is plain ASCII")));
        let geolocation = if cfg.tax_collect_in { "self" } else { "" };
        let permissions = format!("camera=(self), microphone=(self), display-capture=(self), geolocation=({geolocation}), payment=(), usb=()");
        Self { csp, permissions: HeaderValue::from_str(&permissions).expect("plain ASCII"), trust_proxy: cfg.trust_proxy }
    }

    pub fn apply(&self, headers: &mut HeaderMap, secure: bool) {
        fn fill(headers: &mut HeaderMap, name: &'static str, value: HeaderValue) {
            headers.entry(HeaderName::from_static(name)).or_insert(value);
        }
        if let Some((name, value)) = &self.csp {
            headers.entry(name.clone()).or_insert(value.clone());
        }
        fill(headers, "x-content-type-options", HeaderValue::from_static("nosniff"));
        fill(headers, "x-frame-options", HeaderValue::from_static("DENY"));
        fill(headers, "referrer-policy", HeaderValue::from_static("strict-origin-when-cross-origin"));
        fill(headers, "permissions-policy", self.permissions.clone());
        fill(headers, "cross-origin-opener-policy", HeaderValue::from_static("same-origin"));
        if secure {
            fill(headers, "strict-transport-security", HeaderValue::from_static("max-age=15552000; includeSubDomains"));
        }
    }
}

pub async fn security_headers(State(rules): State<Arc<SecurityHeaders>>, req: Request, next: Next) -> Response {
    let secure = is_secure(header_text(req.headers(), "x-forwarded-proto"), rules.trust_proxy);
    let mut res = next.run(req).await;
    rules.apply(res.headers_mut(), secure);
    res
}

/// API answers can hold private data (balances, email), so browsers and proxies must not keep them.
/// A route that sets its own Cache-Control keeps it.
pub async fn api_no_store(req: Request, next: Next) -> Response {
    let api = is_api(req.uri().path());
    let mut res = next.run(req).await;
    if api {
        res.headers_mut().entry(header::CACHE_CONTROL).or_insert(HeaderValue::from_static("no-store"));
    }
    res
}

/// A browser sends Origin on cross-site requests and on every WebSocket handshake. No Origin: not a browser,
/// or a plain same-origin GET. `host` is the Host header, lowercased.
pub fn origin_allowed(origin: &str, host: &str) -> bool {
    origin.is_empty() || (!host.is_empty() && host_of(origin).is_some_and(|h| h == host))
}

/// Refuses a request that changes something, carries the login cookie, and comes from another site.
pub async fn csrf_guard(req: Request, next: Next) -> Response {
    let safe_method = matches!(*req.method(), Method::GET | Method::HEAD | Method::OPTIONS);
    if safe_method || !is_api(req.uri().path()) {
        return next.run(req).await;
    }
    let headers = req.headers();
    if !has_session_cookie(header_text(headers, "cookie")) {
        return next.run(req).await;
    }
    let host = header_text(headers, "host").to_ascii_lowercase();
    if header_text(headers, "sec-fetch-site") != "cross-site" && origin_allowed(header_text(headers, "origin"), &host) {
        return next.run(req).await;
    }
    ApiError::new(StatusCode::FORBIDDEN, "Request blocked: it came from another site.").into_response()
}

/// The visitor's address. Behind the one trusted proxy it is the last X-Forwarded-For entry, as req.ip is in Express.
pub fn client_ip(headers: &HeaderMap, peer: Option<IpAddr>, trust_proxy: bool) -> String {
    if trust_proxy {
        if let Some(last) = header_text(headers, "x-forwarded-for").split(',').map(str::trim).filter(|s| !s.is_empty()).last() {
            return last.to_string();
        }
    }
    peer.map(|p| p.to_string()).unwrap_or_default()
}

fn visitor(parts: &Parts, state: &AppState) -> String {
    let peer = parts.extensions.get::<ConnectInfo<SocketAddr>>().map(|c| c.0.ip());
    client_ip(&parts.headers, peer, state.config.trust_proxy)
}

pub struct ClientIp(pub String);

impl FromRequestParts<AppState> for ClientIp {
    type Rejection = ApiError;

    async fn from_request_parts(parts: &mut Parts, state: &AppState) -> Result<Self, ApiError> {
        Ok(ClientIp(visitor(parts, state)))
    }
}

/// For the sign-in routes: counts the visit against the per-address limit and answers 429 when it is used up.
pub struct AuthLimited;

impl FromRequestParts<AppState> for AuthLimited {
    type Rejection = ApiError;

    async fn from_request_parts(parts: &mut Parts, state: &AppState) -> Result<Self, ApiError> {
        if state.limits.auth_hits.allow(&visitor(parts, state), aduna_store::now_ms()) {
            Ok(AuthLimited)
        } else {
            Err(ApiError::new(StatusCode::TOO_MANY_REQUESTS, "Too many attempts, try again in a minute"))
        }
    }
}

#[cfg(test)]
mod tests {
    use axum::body::Body;
    use axum::middleware::from_fn;
    use axum::routing::{get, post};
    use axum::Router;
    use tower::ServiceExt;

    use super::*;

    fn cfg(pairs: &'static [(&str, &str)]) -> Config {
        Config::from_lookup(|k| pairs.iter().find(|(name, _)| *name == k).map(|(_, v)| v.to_string()))
    }

    fn directive(policy: &str, name: &str) -> String {
        policy.split("; ").find(|d| d.split(' ').next() == Some(name)).unwrap_or_default().to_string()
    }

    #[test]
    fn the_default_policy_allows_the_status_notice_site_and_nothing_else_extra() {
        let policy = csp_for(&cfg(&[]));
        assert!(policy.starts_with("default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:"));
        assert_eq!(directive(&policy, "connect-src"), "connect-src 'self' https://adunafront.nathankennethvc2.workers.dev");
        assert_eq!(directive(&policy, "frame-src"), "frame-src 'none'");
        assert!(policy.ends_with("frame-ancestors 'none'"));
    }

    #[test]
    fn a_status_notice_address_is_cut_to_its_origin() {
        let policy = csp_for(&cfg(&[("STATUS_NOTICE_URL", "https://Status.Example.com:443/notice?x=1")]));
        assert_eq!(directive(&policy, "connect-src"), "connect-src 'self' https://status.example.com");
        let policy = csp_for(&cfg(&[("STATUS_NOTICE_URL", "http://localhost:8787/n")]));
        assert_eq!(directive(&policy, "connect-src"), "connect-src 'self' http://localhost:8787");
        let policy = csp_for(&cfg(&[("STATUS_NOTICE_URL", "not a url")]));
        assert_eq!(directive(&policy, "connect-src"), "connect-src 'self'");
    }

    #[test]
    fn tax_location_and_turnstile_add_their_addresses() {
        let policy = csp_for(&cfg(&[("TAX_COLLECT_IN", "US"), ("TURNSTILE_SECRET", "s"), ("TURNSTILE_SITE_KEY", "k")]));
        assert!(directive(&policy, "connect-src").starts_with("connect-src 'self' https://api.bigdatacloud.net https://challenges.cloudflare.com"));
        assert_eq!(directive(&policy, "script-src"), "script-src 'self' https://challenges.cloudflare.com");
        assert_eq!(directive(&policy, "frame-src"), "frame-src https://challenges.cloudflare.com");
    }

    #[test]
    fn adsense_needs_a_real_publisher_id() {
        let on = csp_for(&cfg(&[("ADSENSE_CLIENT", " ca-pub-1234567890123456 ")]));
        assert!(directive(&on, "script-src").contains("https://pagead2.googlesyndication.com"));
        assert!(directive(&on, "img-src").ends_with("https://*.adtrafficquality.google"));
        for bad in ["ca-pub-123", "ca-pub-12345678901234567890123", "pub-1234567890", "ca-pub-12345abcde"] {
            let policy = csp_for(&Config::from_lookup(|k| (k == "ADSENSE_CLIENT").then(|| bad.to_string())));
            assert!(!policy.contains("googlesyndication"), "{bad}");
        }
    }

    #[test]
    fn the_policy_can_be_report_only_or_off() {
        let apply = |mode: &'static str| {
            let rules = SecurityHeaders::new(&Config::from_lookup(|k| (k == "CSP_MODE").then(|| mode.to_string())));
            let mut headers = HeaderMap::new();
            rules.apply(&mut headers, false);
            headers
        };
        assert!(apply("enforce").contains_key("content-security-policy"));
        assert!(apply("Report-Only").contains_key("content-security-policy-report-only") && !apply("report-only").contains_key("content-security-policy"));
        assert!(!apply("off").contains_key("content-security-policy") && !apply("off").contains_key("content-security-policy-report-only"));
        assert!(apply("whatever").contains_key("content-security-policy"));
    }

    #[test]
    fn the_other_headers_and_hsts_only_over_https() {
        let rules = SecurityHeaders::new(&cfg(&[]));
        let mut plain = HeaderMap::new();
        rules.apply(&mut plain, false);
        assert_eq!(plain["x-frame-options"], "DENY");
        assert_eq!(plain["x-content-type-options"], "nosniff");
        assert_eq!(plain["referrer-policy"], "strict-origin-when-cross-origin");
        assert_eq!(plain["cross-origin-opener-policy"], "same-origin");
        assert_eq!(plain["permissions-policy"], "camera=(self), microphone=(self), display-capture=(self), geolocation=(), payment=(), usb=()");
        assert!(!plain.contains_key("strict-transport-security"));
        let mut secure = HeaderMap::new();
        rules.apply(&mut secure, true);
        assert_eq!(secure["strict-transport-security"], "max-age=15552000; includeSubDomains");
        let mut tax = HeaderMap::new();
        SecurityHeaders::new(&cfg(&[("TAX_COLLECT_IN", "US")])).apply(&mut tax, false);
        assert!(tax["permissions-policy"].to_str().unwrap().contains("geolocation=(self)"));
    }

    #[tokio::test]
    async fn a_route_can_send_its_own_policy() {
        let rules = Arc::new(SecurityHeaders::new(&cfg(&[])));
        let app = Router::new()
            .route("/file", get(|| async { ([("content-security-policy", "default-src 'none'")], "x") }))
            .route("/page", get(|| async { "x" }))
            .layer(axum::middleware::from_fn_with_state(rules, security_headers));
        let own = app.clone().oneshot(Request::get("/file").body(Body::empty()).unwrap()).await.unwrap();
        assert_eq!(own.headers()["content-security-policy"], "default-src 'none'");
        assert_eq!(own.headers()["x-frame-options"], "DENY");
        let page = app.oneshot(Request::get("/page").header("x-forwarded-proto", "https").body(Body::empty()).unwrap()).await.unwrap();
        assert!(page.headers()["content-security-policy"].to_str().unwrap().starts_with("default-src 'self'"));
        assert!(page.headers().contains_key("strict-transport-security"));
    }

    #[test]
    fn origins_are_compared_by_host() {
        assert!(origin_allowed("", "aduna.test"));
        assert!(origin_allowed("https://aduna.test", "aduna.test"));
        assert!(origin_allowed("https://ADUNA.test:443", "aduna.test"));
        assert!(origin_allowed("http://localhost:3000", "localhost:3000"));
        assert!(!origin_allowed("https://evil.example", "aduna.test"));
        assert!(!origin_allowed("https://aduna.test.evil.example", "aduna.test"));
        assert!(!origin_allowed("null", "aduna.test"));
        assert!(!origin_allowed("https://aduna.test", ""));
    }

    fn guarded() -> Router {
        Router::new().route("/api/x", post(|| async { "ok" }).get(|| async { "ok" })).route("/other", post(|| async { "ok" })).layer(from_fn(csrf_guard))
    }

    async fn status(app: Router, method: &str, uri: &str, headers: &[(&str, &str)]) -> StatusCode {
        let mut req = Request::builder().method(method).uri(uri);
        for (k, v) in headers {
            req = req.header(*k, *v);
        }
        app.oneshot(req.body(Body::empty()).unwrap()).await.unwrap().status()
    }

    #[tokio::test]
    async fn another_site_cannot_post_with_the_login_cookie() {
        let cookie = ("cookie", "aduna_session=abc");
        let host = ("host", "aduna.test");
        assert_eq!(status(guarded(), "POST", "/api/x", &[cookie, host, ("origin", "https://evil.example")]).await, StatusCode::FORBIDDEN);
        assert_eq!(status(guarded(), "POST", "/api/x", &[cookie, host, ("sec-fetch-site", "cross-site")]).await, StatusCode::FORBIDDEN);
        assert_eq!(status(guarded(), "POST", "/api/x", &[cookie, host, ("origin", "https://aduna.test")]).await, StatusCode::OK);
        assert_eq!(status(guarded(), "POST", "/api/x", &[cookie, host]).await, StatusCode::OK);
    }

    #[tokio::test]
    async fn the_check_only_covers_unsafe_api_requests_with_a_cookie() {
        let evil = ("origin", "https://evil.example");
        let host = ("host", "aduna.test");
        assert_eq!(status(guarded(), "POST", "/api/x", &[host, evil]).await, StatusCode::OK, "no cookie, nothing to forge");
        assert_eq!(status(guarded(), "GET", "/api/x", &[("cookie", "__Host-aduna_session=abc"), host, evil]).await, StatusCode::OK);
        assert_eq!(status(guarded(), "POST", "/other", &[("cookie", "aduna_session=abc"), host, evil]).await, StatusCode::OK);
        assert_eq!(status(guarded(), "POST", "/api/x", &[("cookie", "__Host-aduna_session=abc"), host, evil]).await, StatusCode::FORBIDDEN);
    }

    #[tokio::test]
    async fn api_answers_are_not_stored_unless_the_route_says_otherwise() {
        let app = Router::new()
            .route("/api/a", get(|| async { "x" }))
            .route("/api/b", get(|| async { ([("cache-control", "public, max-age=30")], "x") }))
            .route("/page", get(|| async { "x" }))
            .layer(from_fn(api_no_store));
        let cache = |res: Response| res.headers().get("cache-control").map(|v| v.to_str().unwrap().to_string());
        assert_eq!(cache(app.clone().oneshot(Request::get("/api/a").body(Body::empty()).unwrap()).await.unwrap()).as_deref(), Some("no-store"));
        assert_eq!(cache(app.clone().oneshot(Request::get("/api/b").body(Body::empty()).unwrap()).await.unwrap()).as_deref(), Some("public, max-age=30"));
        assert_eq!(cache(app.oneshot(Request::get("/page").body(Body::empty()).unwrap()).await.unwrap()), None);
    }

    #[test]
    fn the_visitor_is_the_last_forwarded_address_behind_the_proxy() {
        let peer = Some("10.0.0.1".parse().unwrap());
        let mut headers = HeaderMap::new();
        assert_eq!(client_ip(&headers, peer, true), "10.0.0.1");
        headers.insert("x-forwarded-for", HeaderValue::from_static("6.6.6.6, 203.0.113.9 , 198.51.100.4"));
        assert_eq!(client_ip(&headers, peer, true), "198.51.100.4");
        assert_eq!(client_ip(&headers, peer, false), "10.0.0.1", "without a trusted proxy the header is ignored");
        assert_eq!(client_ip(&headers, None, false), "");
    }
}
