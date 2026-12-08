//! JSON request bodies the way express.json reads them in server/index.js: 64 KB at most, objects and arrays only,
//! and nothing with a key that would make String(value) throw later in the Node handlers' logic.

use axum::body::to_bytes;
use axum::extract::{FromRequest, Request};
use axum::http::{header, HeaderMap, StatusCode};
use serde_json::{json, Value};

use crate::auth::ApiError;

pub const JSON_LIMIT: usize = 64 * 1024;

/// The parsed body of a JSON request. A request that is not JSON, or has no body, gives `{}` like it does in Express.
pub struct ApiJson(pub Value);

fn is_json(headers: &HeaderMap) -> bool {
    let kind = headers.get(header::CONTENT_TYPE).and_then(|v| v.to_str().ok()).unwrap_or("");
    kind.split(';').next().is_some_and(|t| t.trim().eq_ignore_ascii_case("application/json"))
}

fn has_primitive_key(v: &Value, depth: usize) -> bool {
    match v {
        Value::Array(items) => depth > 20 || items.iter().any(|x| has_primitive_key(x, depth + 1)),
        Value::Object(map) => depth > 20 || map.iter().any(|(k, x)| k == "toString" || k == "valueOf" || has_primitive_key(x, depth + 1)),
        _ => false,
    }
}

pub fn parse(bytes: &[u8]) -> Result<Value, ApiError> {
    let bad = || ApiError::new(StatusCode::BAD_REQUEST, "Bad request");
    if bytes.is_empty() {
        return Ok(json!({}));
    }
    if !matches!(bytes.iter().find(|b| !b.is_ascii_whitespace()), Some(b'{' | b'[')) {
        return Err(bad());
    }
    let value: Value = serde_json::from_slice(bytes).map_err(|_| bad())?;
    if has_primitive_key(&value, 0) {
        return Err(bad());
    }
    Ok(value)
}

impl<S: Send + Sync> FromRequest<S> for ApiJson {
    type Rejection = ApiError;

    async fn from_request(req: Request, _state: &S) -> Result<Self, ApiError> {
        if !is_json(req.headers()) {
            return Ok(ApiJson(json!({})));
        }
        let bytes = to_bytes(req.into_body(), JSON_LIMIT).await.map_err(|_| ApiError::new(StatusCode::PAYLOAD_TOO_LARGE, "That is too much text to send in one request"))?;
        parse(&bytes).map(ApiJson)
    }
}

#[cfg(test)]
mod tests {
    use axum::body::Body;

    use super::*;

    fn status(r: Result<Value, ApiError>) -> Option<StatusCode> {
        r.err().map(|e| e.0)
    }

    #[test]
    fn objects_and_arrays_parse() {
        assert_eq!(parse(br#" {"a":1,"b":[true,null]} "#).unwrap(), json!({ "a": 1, "b": [true, null] }));
        assert_eq!(parse(b"[1,2]").unwrap(), json!([1, 2]));
        assert_eq!(parse(b"").unwrap(), json!({}));
    }

    #[test]
    fn anything_else_is_a_bad_request() {
        for body in [&b"7"[..], b"\"text\"", b"null", b"   ", b"{oops", b"{\"a\":}"] {
            assert_eq!(status(parse(body)), Some(StatusCode::BAD_REQUEST), "{}", String::from_utf8_lossy(body));
        }
    }

    #[test]
    fn a_key_that_shadows_a_primitive_method_is_refused_at_any_depth() {
        assert_eq!(status(parse(br#"{"toString":"x"}"#)), Some(StatusCode::BAD_REQUEST));
        assert_eq!(status(parse(br#"{"a":[{"b":{"valueOf":1}}]}"#)), Some(StatusCode::BAD_REQUEST));
        assert!(parse(br#"{"tostring":1,"value":2}"#).is_ok());
    }

    #[test]
    fn nesting_past_twenty_levels_is_refused() {
        let deep = |n: usize| format!("{}1{}", "[".repeat(n), "]".repeat(n));
        assert!(parse(deep(20).as_bytes()).is_ok());
        assert_eq!(status(parse(deep(22).as_bytes())), Some(StatusCode::BAD_REQUEST));
    }

    async fn read(content_type: Option<&str>, body: Vec<u8>) -> Result<Value, ApiError> {
        let mut req = Request::builder().method("POST").uri("/api/x");
        if let Some(t) = content_type {
            req = req.header("content-type", t);
        }
        ApiJson::from_request(req.body(Body::from(body)).unwrap(), &()).await.map(|j| j.0)
    }

    #[tokio::test]
    async fn only_a_json_request_is_read() {
        assert_eq!(read(Some("application/json; charset=utf-8"), br#"{"a":1}"#.to_vec()).await.unwrap(), json!({ "a": 1 }));
        assert_eq!(read(Some("Application/JSON"), br#"{"a":1}"#.to_vec()).await.unwrap(), json!({ "a": 1 }));
        assert_eq!(read(Some("text/plain"), br#"{"a":1}"#.to_vec()).await.unwrap(), json!({}));
        assert_eq!(read(None, vec![]).await.unwrap(), json!({}));
    }

    #[tokio::test]
    async fn sixty_four_kilobytes_is_the_most() {
        let body = |n: usize| format!("{{\"t\":\"{}\"}}", "x".repeat(n - 8)).into_bytes();
        assert!(read(Some("application/json"), body(JSON_LIMIT)).await.is_ok());
        let err = read(Some("application/json"), body(JSON_LIMIT + 1)).await.unwrap_err();
        assert_eq!(err.0, StatusCode::PAYLOAD_TOO_LARGE);
        assert_eq!(err.1, json!({ "error": "That is too much text to send in one request" }));
    }
}
