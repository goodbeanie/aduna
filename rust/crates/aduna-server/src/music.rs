//! The profile song picked from the music search (server/music.js): what a saved track looks like and how it is checked.
//! The search itself (a call to Apple's iTunes API) is not here yet.

use std::sync::OnceLock;

use regex::Regex;
use serde_json::{json, Value};
use url::Url;

use crate::text::{js_number, len16};

pub const PREVIEW_SECS: f64 = 30.0;
pub const MIN_SECS: f64 = 3.0;

fn clean(v: Option<&Value>, max: usize) -> String {
    let raw = match v {
        None | Some(Value::Null) => String::new(),
        Some(v) => crate::text::js_string(v),
    };
    let spaced: String = raw
        .chars()
        .map(|c| if matches!(c, '<' | '>' | '\u{0}'..='\u{1f}' | '\u{7f}' | '\u{200b}'..='\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}') { ' ' } else { c })
        .collect();
    let tidy: Vec<&str> = spaced.split(crate::email::js_space).filter(|p| !p.is_empty()).collect();
    tidy.join(" ").chars().take(max).collect()
}

/// The host of an https address, lower case, or '' for anything else.
fn host(v: Option<&Value>) -> String {
    let Some(text) = v.and_then(Value::as_str) else { return String::new() };
    match Url::parse(text) {
        Ok(u) if u.scheme() == "https" => u.host_str().unwrap_or("").to_lowercase(),
        _ => String::new(),
    }
}

fn mzstatic(h: &str) -> bool {
    h.strip_suffix(".mzstatic.com").is_some_and(|p| !p.is_empty() && p.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-'))
}

fn long(v: Option<&Value>) -> usize {
    v.and_then(Value::as_str).map_or(usize::MAX, len16)
}

pub fn is_art(v: Option<&Value>) -> bool {
    mzstatic(&host(v)) && long(v) < 400
}

pub fn is_preview(v: Option<&Value>) -> bool {
    let h = host(v);
    (h == "audio-ssl.itunes.apple.com" || mzstatic(&h)) && long(v) < 500
}

pub fn is_link(v: Option<&Value>) -> bool {
    matches!(host(v).as_str(), "music.apple.com" | "itunes.apple.com") && long(v) < 500
}

fn whole(v: Option<&Value>) -> Option<i64> {
    let n = js_number(v);
    (n.is_finite() && n.fract() == 0.0).then_some(n as i64)
}

/// One iTunes result as what we keep, or None when it has no usable preview or title.
pub fn map_item(it: &Value) -> Option<Value> {
    if !it.is_object() {
        return None;
    }
    let tid = whole(it.get("trackId")).filter(|t| *t > 0)?;
    let (title, artist) = (clean(it.get("trackName"), 60), clean(it.get("artistName"), 60));
    if title.is_empty() || artist.is_empty() || !is_preview(it.get("previewUrl")) {
        return None;
    }
    static SIZE: OnceLock<Regex> = OnceLock::new();
    let size = SIZE.get_or_init(|| Regex::new(r"(?i)/\d+x\d+(bb)?\.(jpg|png)$").expect("size pattern"));
    let art = it.get("artworkUrl100").and_then(Value::as_str).map(|a| size.replace(a, "/200x200bb.jpg").into_owned()).unwrap_or_default();
    let art = if is_art(Some(&json!(art))) { art } else { String::new() };
    let mut out = json!({ "tid": tid, "title": title, "artist": artist, "art": art, "preview": it["previewUrl"] });
    if is_link(it.get("trackViewUrl")) {
        out["link"] = it["trackViewUrl"].clone();
    }
    Some(out)
}

/// A saved track is still checked on the way out, in case the stored data is old or was edited by hand.
pub fn track_ok(s: &Value) -> bool {
    s.get("kind").and_then(Value::as_str) == Some("track")
        && s.get("tid").and_then(Value::as_f64).is_some_and(|t| t.fract() == 0.0)
        && s.get("title").is_some_and(crate::text::truthy)
        && is_preview(s.get("preview"))
}

/// The part of the 30 second preview that plays on the card, in seconds to a tenth.
/// Ok(None) is the whole preview (nothing asked, or all of it).
pub fn clean_section(start: Option<&Value>, end: Option<&Value>) -> Result<Option<(f64, f64)>, String> {
    if start.is_none() && end.is_none() {
        return Ok(None);
    }
    let number = |v: Option<&Value>| v.and_then(Value::as_f64);
    let (Some(start), Some(end)) = (number(start), number(end)) else { return Err("Pick the part of the song to play".into()) };
    // Math.round: halves go up
    let tenth = |x: f64| (x * 10.0 + 0.5).floor() / 10.0;
    let (s, e) = (tenth(start.max(0.0)), tenth(end.min(PREVIEW_SECS)));
    if e - s < MIN_SECS - 0.001 {
        return Err(format!("Pick at least {} seconds of the song", MIN_SECS as i64));
    }
    if s <= 0.05 && e >= PREVIEW_SECS - 0.05 {
        return Ok(None);
    }
    Ok(Some((s, e)))
}

fn section_of(s: &Value) -> Option<(f64, f64)> {
    let (a, b) = (s.get("start")?.as_f64()?, s.get("end")?.as_f64()?);
    (a >= 0.0 && b <= PREVIEW_SECS + 0.05 && b - a >= MIN_SECS - 0.05).then_some((a, b))
}

/// What other people get of a saved track, or None when it does not pass the checks.
pub fn track_view(s: &Value) -> Option<Value> {
    if !track_ok(s) {
        return None;
    }
    let art = if is_art(s.get("art")) { s["art"].clone() } else { json!("") };
    let link = if is_link(s.get("link")) { s["link"].clone() } else { json!("") };
    let mut out = json!({ "kind": "track", "tid": s["tid"], "title": clean(s.get("title"), 60), "artist": clean(s.get("artist"), 60), "art": art, "url": s["preview"], "link": link });
    if let Some((a, b)) = section_of(s) {
        out["start"] = json!(a);
        out["end"] = json!(b);
    }
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn item() -> Value {
        json!({
            "trackId": 42, "trackName": "  Song <b> ", "artistName": "Band",
            "previewUrl": "https://audio-ssl.itunes.apple.com/a.m4a",
            "artworkUrl100": "https://is1-ssl.mzstatic.com/image/x/100x100bb.jpg",
            "trackViewUrl": "https://music.apple.com/us/song/42",
        })
    }

    #[test]
    fn a_result_is_cut_down_to_what_we_keep() {
        let got = map_item(&item()).unwrap();
        assert_eq!(got["title"], "Song b");
        assert_eq!(got["art"], "https://is1-ssl.mzstatic.com/image/x/200x200bb.jpg");
        assert_eq!(got["link"], "https://music.apple.com/us/song/42");
        assert_eq!(got["tid"], 42);
    }

    #[test]
    fn a_result_from_anywhere_else_is_refused_or_trimmed() {
        let mut it = item();
        it["previewUrl"] = json!("http://audio-ssl.itunes.apple.com/a.m4a");
        assert!(map_item(&it).is_none());
        let mut it = item();
        it["artworkUrl100"] = json!("https://evil.example/100x100bb.jpg");
        it["trackViewUrl"] = json!("https://evil.example/x");
        let got = map_item(&it).unwrap();
        assert_eq!(got["art"], "");
        assert!(got.get("link").is_none());
        for (key, bad) in [("trackId", json!(0)), ("trackId", json!(1.5)), ("trackName", json!(" ")), ("artistName", json!(null))] {
            let mut it = item();
            it[key] = bad;
            assert!(map_item(&it).is_none(), "{key}");
        }
        assert!(map_item(&json!("x")).is_none());
    }

    #[test]
    fn only_apple_hosts_pass() {
        assert!(is_art(Some(&json!("https://a-b1.mzstatic.com/x.jpg"))));
        assert!(!is_art(Some(&json!("https://mzstatic.com/x.jpg"))));
        assert!(!is_art(Some(&json!("https://x.mzstatic.com.evil.io/x.jpg"))));
        assert!(is_link(Some(&json!("https://itunes.apple.com/x"))));
        assert!(!is_link(Some(&json!("https://music.apple.com.evil.io/x"))));
        assert!(!is_preview(None));
        assert!(!is_preview(Some(&json!(5))));
    }

    #[test]
    fn a_saved_track_is_rechecked_when_shown() {
        let saved = json!({ "kind": "track", "tid": 42, "title": "Song", "artist": "Band", "art": "https://evil.example/x.jpg", "preview": "https://audio-ssl.itunes.apple.com/a.m4a", "link": "", "start": 5.0, "end": 12.5 });
        let view = track_view(&saved).unwrap();
        assert_eq!((view["art"].clone(), view["url"].clone(), view["start"].clone(), view["end"].clone()), (json!(""), saved["preview"].clone(), json!(5.0), json!(12.5)));
        let mut bad = saved.clone();
        bad["preview"] = json!("https://evil.example/a.m4a");
        assert!(track_view(&bad).is_none());
        let mut short = saved.clone();
        short["end"] = json!(6.0);
        assert!(track_view(&short).unwrap().get("start").is_none(), "a part under three seconds plays whole");
        assert!(track_view(&json!({ "kind": "upload" })).is_none());
    }

    #[test]
    fn a_part_of_the_preview_is_checked() {
        let sec = |a: Value, b: Value| clean_section(Some(&a), Some(&b));
        assert_eq!(clean_section(None, None), Ok(None));
        assert_eq!(sec(json!(5.04), json!(12.06)), Ok(Some((5.0, 12.1))));
        assert_eq!(sec(json!(-4), json!(99)), Ok(None));
        assert_eq!(sec(json!(0), json!(2)), Err("Pick at least 3 seconds of the song".into()));
        assert_eq!(sec(json!("1"), json!(9)), Err("Pick the part of the song to play".into()));
        assert_eq!(clean_section(Some(&json!(1)), None), Err("Pick the part of the song to play".into()));
    }
}
