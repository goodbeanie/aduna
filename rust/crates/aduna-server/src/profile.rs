//! Profile extras: pronouns, the favorite games shelf and the profile song (server/profile.js).

use serde_json::{json, Value};

use crate::email::js_space;
use crate::gamecatalog::app_for;
use crate::music;
use crate::text::js_string;

pub const PRONOUNS_MAX: usize = 24;
pub const GAMES_MAX: usize = 6;
pub const GAME_NAME_MAX: usize = 40;
pub const SONG_BYTES: usize = 1024 * 1024;
pub const SONG_SECS: f64 = 30.0;
pub const SONG_TITLE_MAX: usize = 60;

/// audio/* as the browser's file picker sends it. The real type is read from the bytes, never taken from the header.
pub const SONG_TYPES: [&str; 10] =
    ["audio/mpeg", "audio/mp3", "audio/ogg", "audio/wav", "audio/x-wav", "audio/wave", "audio/mp4", "audio/x-m4a", "audio/m4a", "audio/webm"];

/// Text from a person: control characters and angle brackets out, spaces collapsed, cut to `n` characters.
pub fn tidy(raw: &str, n: usize) -> String {
    let spaced: String = raw
        .chars()
        .map(|c| if matches!(c, '<' | '>' | '\u{0}'..='\u{1f}' | '\u{7f}' | '\u{200b}'..='\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}') { ' ' } else { c })
        .collect();
    spaced.split(js_space).filter(|p| !p.is_empty()).collect::<Vec<_>>().join(" ").chars().take(n).collect()
}

fn loose(v: Option<&Value>) -> String {
    match v {
        None | Some(Value::Null) => String::new(),
        Some(v) => js_string(v),
    }
}

/// Pronouns: anything up to 24 characters. Nothing or null clears them.
pub fn clean_pronouns(raw: Option<&Value>) -> Result<String, String> {
    match raw {
        None | Some(Value::Null) => Ok(String::new()),
        Some(Value::String(s)) => {
            let cut = tidy(s, PRONOUNS_MAX + 1);
            if cut.chars().count() > PRONOUNS_MAX {
                return Err(format!("Pronouns can be up to {PRONOUNS_MAX} characters"));
            }
            Ok(cut)
        }
        Some(_) => Err("Pronouns must be text".into()),
    }
}

fn clean_app(v: Option<&Value>) -> i64 {
    v.and_then(Value::as_f64).filter(|n| n.fract() == 0.0 && *n > 0.0 && *n < 100_000_000.0).map_or(0, |n| n as i64)
}

/// The games shelf: names, or { name, app } objects. Blank entries are dropped and a name listed twice is kept once.
/// A game from the list gets its Steam id even when only the name was sent.
pub fn clean_games(input: &Value) -> Result<Vec<Value>, String> {
    if input.is_null() {
        return Ok(Vec::new());
    }
    let Some(items) = input.as_array() else { return Err("Games must be a list".into()) };
    let mut out: Vec<Value> = Vec::new();
    let mut seen: Vec<String> = Vec::new();
    for item in items {
        let raw = match item {
            Value::String(s) => Some(Value::String(s.clone())),
            Value::Object(o) => o.get("name").cloned(),
            _ => Some(Value::String(String::new())),
        };
        let name = match &raw {
            None | Some(Value::Null) => String::new(),
            Some(Value::String(s)) => tidy(s, GAME_NAME_MAX + 1),
            Some(_) => return Err("A game name must be text".into()),
        };
        if name.is_empty() {
            continue;
        }
        if name.chars().count() > GAME_NAME_MAX {
            return Err(format!("A game name can be up to {GAME_NAME_MAX} characters"));
        }
        let key = name.to_lowercase();
        if seen.contains(&key) {
            continue;
        }
        seen.push(key);
        let listed = app_for(&name);
        let app = if listed != 0 { listed } else { clean_app(item.get("app")) };
        out.push(json!({ "name": name, "app": app }));
        if out.len() > GAMES_MAX {
            return Err(format!("Your shelf holds up to {GAMES_MAX} games"));
        }
    }
    Ok(out)
}

/// The name shown for a song: the file's name without its ending when the person gave none.
pub fn clean_song_title(raw: Option<&Value>, fallback: &str) -> String {
    let t = tidy(&loose(raw), SONG_TITLE_MAX);
    if !t.is_empty() {
        return t;
    }
    let mut name = fallback.to_string();
    if let Some(dot) = name.rfind('.') {
        let ext = &name[dot + 1..];
        if (2..=5).contains(&ext.len()) && ext.bytes().all(|b| b.is_ascii_alphanumeric()) {
            name.truncate(dot);
        }
    }
    let t = tidy(&name, SONG_TITLE_MAX);
    if t.is_empty() {
        "My song".into()
    } else {
        t
    }
}

pub struct Audio {
    pub mime: &'static str,
    pub ext: &'static str,
}

/// What kind of audio are these bytes? Only the first bytes are looked at.
pub fn sniff_audio(buf: &[u8]) -> Option<Audio> {
    if buf.len() < 12 {
        return None;
    }
    let is = |a: usize, b: usize, text: &[u8]| &buf[a..b] == text;
    let mpeg = buf[0] == 0xff && (buf[1] & 0xe0) == 0xe0 && (buf[1] & 0x06) != 0 && (buf[2] & 0xf0) != 0xf0;
    if is(0, 3, b"ID3") || mpeg {
        return Some(Audio { mime: "audio/mpeg", ext: "mp3" });
    }
    if is(0, 4, b"OggS") {
        return Some(Audio { mime: "audio/ogg", ext: "ogg" });
    }
    if is(0, 4, b"RIFF") && is(8, 12, b"WAVE") {
        return Some(Audio { mime: "audio/wav", ext: "wav" });
    }
    if is(4, 8, b"ftyp") {
        return Some(Audio { mime: "audio/mp4", ext: "m4a" });
    }
    if buf[..4] == [0x1a, 0x45, 0xdf, 0xa3] {
        return Some(Audio { mime: "audio/webm", ext: "webm" });
    }
    None
}

/// The length of a WAV in seconds, or None when it cannot be worked out. Other formats need a decoder,
/// so the browser measures those before upload.
pub fn wav_seconds(buf: &[u8]) -> Option<f64> {
    if buf.len() < 44 || &buf[..4] != b"RIFF" {
        return None;
    }
    let le32 = |at: usize| u32::from_le_bytes([buf[at], buf[at + 1], buf[at + 2], buf[at + 3]]) as usize;
    let (mut pos, mut byte_rate) = (12usize, 0usize);
    while pos + 8 <= buf.len() {
        let size = le32(pos + 4);
        match &buf[pos..pos + 4] {
            b"fmt " if pos + 20 <= buf.len() => byte_rate = le32(pos + 16),
            b"data" => return (byte_rate > 0).then(|| size.min(buf.len() - pos - 8) as f64 / byte_rate as f64),
            _ => {}
        }
        pos += 8 + size + (size & 1);
    }
    None
}

/// Checks an uploaded song.
pub fn check_song(buf: &[u8]) -> Result<Audio, String> {
    if buf.is_empty() {
        return Err("Choose an MP3, M4A, OGG, WAV or WebM audio file".into());
    }
    if buf.len() > SONG_BYTES {
        return Err(format!("That song is too big (max {} KB). Use a clip of up to {} seconds.", SONG_BYTES / 1024, SONG_SECS as i64));
    }
    let kind = sniff_audio(buf).ok_or("That file is not a valid MP3, M4A, OGG, WAV or WebM audio file")?;
    if kind.ext == "wav" && wav_seconds(buf).is_some_and(|s| s > SONG_SECS + 1.0) {
        return Err(format!("That song is too long (max {} seconds)", SONG_SECS as i64));
    }
    Ok(kind)
}

pub fn is_song_id(id: &Value) -> bool {
    id.as_str().is_some_and(|s| s.len() == 32 && s.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)))
}

#[derive(Debug, PartialEq)]
pub enum Range {
    /// No usable Range header: send everything.
    Whole,
    /// Cannot be satisfied (416).
    Bad,
    /// First and last byte, both included.
    Bytes(u64, u64),
}

/// A Range header ("bytes=0-", "bytes=100-199", "bytes=-500") against a body of `size` bytes.
pub fn parse_range(header: &str, size: u64) -> Range {
    let Some((first, last)) = header.trim().strip_prefix("bytes=").and_then(|r| r.split_once('-')) else { return Range::Whole };
    let digits = |s: &str| s.bytes().all(|b| b.is_ascii_digit());
    if !digits(first) || !digits(last) || (first.is_empty() && last.is_empty()) {
        return Range::Whole;
    }
    let size = size as f64;
    let (start, end) = if first.is_empty() {
        let n: f64 = last.parse().unwrap_or(0.0);
        if n == 0.0 {
            return Range::Bad;
        }
        ((size - n).max(0.0), size - 1.0)
    } else {
        let start: f64 = first.parse().unwrap_or(f64::INFINITY);
        let end = if last.is_empty() { size - 1.0 } else { last.parse::<f64>().unwrap_or(f64::INFINITY).min(size - 1.0) };
        (start, end)
    };
    if !start.is_finite() || start >= size || end < start {
        return Range::Bad;
    }
    Range::Bytes(start as u64, end as u64)
}

/// What other people get of a person's song, or None.
pub fn song_view(u: &Value) -> Option<Value> {
    let s = u.get("song").filter(|s| crate::text::truthy(s))?;
    if s.get("kind").and_then(Value::as_str) == Some("track") {
        return music::track_view(s);
    }
    let id = s.get("id")?;
    is_song_id(id).then(|| {
        let text = |k: &str, fallback: &str| s.get(k).filter(|v| crate::text::truthy(v)).cloned().unwrap_or_else(|| json!(fallback));
        json!({ "id": id, "title": text("title", "My song"), "mime": text("mime", "audio/mpeg") })
    })
}

/// Games leave as { name, app }. A plain name saved before pictures existed gets its picture from the list here.
pub fn games_view(u: &Value) -> Vec<Value> {
    let Some(list) = u.get("games").and_then(Value::as_array) else { return Vec::new() };
    list.iter()
        .filter_map(|g| match g {
            Value::String(name) if !name.is_empty() => Some(json!({ "name": name, "app": app_for(name) })),
            Value::Object(o) => o.get("name").and_then(Value::as_str).filter(|n| !n.is_empty()).map(|n| json!({ "name": n, "app": clean_app(o.get("app")) })),
            _ => None,
        })
        .take(GAMES_MAX)
        .collect()
}

pub fn pronouns_view(u: &Value) -> String {
    u.get("pronouns").and_then(Value::as_str).unwrap_or("").to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pronouns_are_cut_checked_and_optional() {
        assert_eq!(clean_pronouns(None), Ok(String::new()));
        assert_eq!(clean_pronouns(Some(&json!(null))), Ok(String::new()));
        assert_eq!(clean_pronouns(Some(&json!("  she /\n her <3 "))), Ok("she / her 3".into()));
        assert_eq!(clean_pronouns(Some(&json!(5))), Err("Pronouns must be text".into()));
        assert_eq!(clean_pronouns(Some(&json!("x".repeat(25)))), Err("Pronouns can be up to 24 characters".into()));
        assert!(clean_pronouns(Some(&json!("x".repeat(24)))).is_ok());
    }

    #[test]
    fn the_games_shelf_drops_blanks_and_repeats_and_finds_pictures() {
        let got = clean_games(&json!(["minecraft", " ", "Minecraft", "Celeste", { "name": "My Indie", "app": 12345 }, { "name": "Nope", "app": -3 }, 7])).unwrap();
        assert_eq!(got, [json!({ "name": "minecraft", "app": 0 }), json!({ "name": "Celeste", "app": 504230 }), json!({ "name": "My Indie", "app": 12345 }), json!({ "name": "Nope", "app": 0 })]);
        assert_eq!(clean_games(&json!(null)), Ok(vec![]));
        assert_eq!(clean_games(&json!("x")), Err("Games must be a list".into()));
        assert_eq!(clean_games(&json!([{ "name": 5 }])), Err("A game name must be text".into()));
        assert_eq!(clean_games(&json!(["x".repeat(41)])), Err("A game name can be up to 40 characters".into()));
        let seven: Vec<Value> = (0..7).map(|n| json!(format!("game {n}"))).collect();
        assert_eq!(clean_games(&json!(seven)), Err("Your shelf holds up to 6 games".into()));
        assert_eq!(clean_games(&json!(seven[..6].to_vec())).unwrap().len(), 6);
    }

    #[test]
    fn a_song_title_falls_back_to_the_file_name() {
        assert_eq!(clean_song_title(Some(&json!(" Mine ")), "a.mp3"), "Mine");
        assert_eq!(clean_song_title(None, "my track.mp3"), "my track");
        assert_eq!(clean_song_title(None, "notes.longending"), "notes.longending");
        assert_eq!(clean_song_title(Some(&json!("")), ""), "My song");
    }

    fn wav(seconds: u32) -> Vec<u8> {
        let rate = 8000u32;
        let data = rate * seconds;
        let mut b = b"RIFF".to_vec();
        b.extend((36 + data).to_le_bytes());
        b.extend(b"WAVEfmt ");
        b.extend(16u32.to_le_bytes());
        b.extend([1, 0, 1, 0]);
        b.extend(rate.to_le_bytes());
        b.extend(rate.to_le_bytes());
        b.extend([1, 0, 8, 0]);
        b.extend(b"data");
        b.extend(data.to_le_bytes());
        b.extend(vec![0u8; data as usize]);
        b
    }

    #[test]
    fn audio_is_known_by_its_first_bytes() {
        let pad = |head: &[u8]| {
            let mut v = head.to_vec();
            v.resize(16, 0);
            v
        };
        assert_eq!(sniff_audio(&pad(b"ID3")).unwrap().ext, "mp3");
        assert_eq!(sniff_audio(&pad(&[0xff, 0xfb, 0x90])).unwrap().ext, "mp3");
        assert_eq!(sniff_audio(&pad(b"OggS")).unwrap().ext, "ogg");
        assert_eq!(sniff_audio(&wav(1)).unwrap().ext, "wav");
        assert_eq!(sniff_audio(&pad(&[0, 0, 0, 0, b'f', b't', b'y', b'p'])).unwrap().ext, "m4a");
        assert_eq!(sniff_audio(&pad(&[0x1a, 0x45, 0xdf, 0xa3])).unwrap().ext, "webm");
        assert!(sniff_audio(b"not audio at all").is_none());
        assert!(sniff_audio(b"ID3").is_none(), "too short");
    }

    #[test]
    fn a_wav_is_measured_and_a_long_one_refused() {
        assert_eq!(wav_seconds(&wav(2)), Some(2.0));
        assert!(check_song(&wav(30)).is_ok());
        assert_eq!(check_song(&wav(40)).err(), Some("That song is too long (max 30 seconds)".into()));
        assert!(check_song(b"").is_err());
        assert_eq!(check_song(&vec![b'I'; SONG_BYTES + 1]).err(), Some("That song is too big (max 1024 KB). Use a clip of up to 30 seconds.".into()));
        assert!(check_song(b"garbage garbage garbage").is_err());
    }

    #[test]
    fn a_range_is_read_like_the_browser_sends_it() {
        assert_eq!(parse_range("bytes=0-", 100), Range::Bytes(0, 99));
        assert_eq!(parse_range("bytes=10-19", 100), Range::Bytes(10, 19));
        assert_eq!(parse_range("bytes=90-500", 100), Range::Bytes(90, 99));
        assert_eq!(parse_range("bytes=-20", 100), Range::Bytes(80, 99));
        assert_eq!(parse_range("bytes=-500", 100), Range::Bytes(0, 99));
        assert_eq!(parse_range("bytes=-0", 100), Range::Bad);
        assert_eq!(parse_range("bytes=100-", 100), Range::Bad);
        assert_eq!(parse_range("bytes=50-40", 100), Range::Bad);
        for junk in ["", "bytes=-", "bytes=a-b", "items=1-2", "bytes=1-2-3"] {
            assert_eq!(parse_range(junk, 100), Range::Whole, "{junk}");
        }
    }

    #[test]
    fn a_song_leaves_in_the_shape_people_expect() {
        let id = "a".repeat(32);
        let u = json!({ "song": { "id": id, "title": "", "mime": "audio/ogg" } });
        assert_eq!(song_view(&u), Some(json!({ "id": id, "title": "My song", "mime": "audio/ogg" })));
        assert_eq!(song_view(&json!({ "song": { "id": "short" } })), None);
        assert_eq!(song_view(&json!({})), None);
        assert!(is_song_id(&json!(id)) && !is_song_id(&json!("A".repeat(32))));
    }

    #[test]
    fn old_and_new_shelves_both_show() {
        let u = json!({ "games": ["Celeste", { "name": "Mine", "app": "x" }, { "name": "" }, 5, null] });
        assert_eq!(games_view(&u), [json!({ "name": "Celeste", "app": 504230 }), json!({ "name": "Mine", "app": 0 })]);
        assert!(games_view(&json!({})).is_empty());
        assert_eq!(pronouns_view(&json!({ "pronouns": "they/them" })), "they/them");
        assert_eq!(pronouns_view(&json!({ "pronouns": 5 })), "");
    }
}
