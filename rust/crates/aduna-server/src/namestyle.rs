//! Name styles: the font and the gradient a display name is drawn in (server/namestyle.js).

use serde_json::{json, Value};

use crate::text::js_number;

/// Keep in sync with client/src/namestyle.js.
pub const FONTS: [&str; 16] =
    ["aduna", "serif", "rounded", "hand", "mono", "display", "script", "pixel", "terminal", "marker", "fantasy", "spooky", "cute", "comic", "scifi", "romantic"];

fn is_hex(c: &str) -> bool {
    c.len() == 7 && c.starts_with('#') && c[1..].bytes().all(|b| b.is_ascii_hexdigit())
}

pub fn clean_font(v: Option<&Value>) -> Option<&'static str> {
    let id = v?.as_str()?;
    FONTS.iter().find(|f| **f == id).copied()
}

/// Two or three colours and an angle in degrees. Colours are lower-cased and the angle wraps into 0 to 359.
pub fn clean_gradient(v: Option<&Value>) -> Option<Value> {
    gradient_with(v, 3)
}

/// The same check with room for more colours (profile themes take up to four).
pub fn gradient_with(v: Option<&Value>, most: usize) -> Option<Value> {
    let colors = v?.as_object()?.get("colors")?.as_array()?;
    if !(2..=most).contains(&colors.len()) {
        return None;
    }
    let mut out = Vec::new();
    for c in colors {
        let c = c.as_str().filter(|c| is_hex(c))?;
        out.push(c.to_lowercase());
    }
    let angle = js_number(v?.get("angle"));
    if !angle.is_finite() {
        return None;
    }
    // Math.round rounds halves up, which f64::round does not
    let rounded = (angle + 0.5).floor();
    let wrapped = ((rounded % 360.0) + 360.0) % 360.0;
    Some(json!({ "colors": out, "angle": wrapped as i64 }))
}

/// What other people are sent about a person's name.
pub fn view(u: &Value) -> Value {
    json!({
        "nameFont": clean_font(u.get("nameFont")),
        "nameGradient": clean_gradient(u.get("nameGradient")),
    })
}

/// Applies the name fields of a profile update. A field that is not in the request is left alone,
/// null (or '' for the font) takes it off, and junk is ignored.
pub fn apply(u: &mut Value, body: &Value) {
    let Some(user) = u.as_object_mut() else { return };
    if let Some(raw) = body.get("nameFont") {
        match clean_font(Some(raw)) {
            Some(font) => {
                user.insert("nameFont".into(), json!(font));
            }
            None if raw.is_null() || raw.as_str() == Some("") => {
                user.remove("nameFont");
            }
            None => {}
        }
    }
    if let Some(raw) = body.get("nameGradient") {
        match clean_gradient(Some(raw)) {
            Some(gradient) => {
                user.insert("nameGradient".into(), gradient);
            }
            None if raw.is_null() => {
                user.remove("nameGradient");
            }
            None => {}
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_listed_font_counts() {
        assert_eq!(clean_font(Some(&json!("pixel"))), Some("pixel"));
        assert_eq!(clean_font(Some(&json!("Pixel"))), None);
        assert_eq!(clean_font(Some(&json!(3))), None);
        assert_eq!(clean_font(None), None);
    }

    #[test]
    fn a_gradient_has_two_or_three_hex_colours_and_a_wrapped_angle() {
        let g = |v: Value| clean_gradient(Some(&v));
        assert_eq!(g(json!({ "colors": ["#FF0000", "#00ff00"], "angle": 450.4 })), Some(json!({ "colors": ["#ff0000", "#00ff00"], "angle": 90 })));
        assert_eq!(g(json!({ "colors": ["#fff", "#000000"], "angle": 0 })), None);
        assert_eq!(g(json!({ "colors": ["#ffffff"], "angle": 0 })), None);
        assert_eq!(g(json!({ "colors": ["#111111", "#222222", "#333333", "#444444"], "angle": 0 })), None);
        assert_eq!(g(json!({ "colors": ["#111111", "#222222"] })), None);
        assert_eq!(g(json!({ "colors": ["#111111", "#222222"], "angle": "x" })), None);
        assert_eq!(g(json!({ "colors": "#111111", "angle": 1 })), None);
        assert_eq!(g(json!([1, 2])), None);
    }

    #[test]
    fn angles_round_like_javascript() {
        let angle = |a: f64| clean_gradient(Some(&json!({ "colors": ["#111111", "#222222"], "angle": a }))).unwrap()["angle"].clone();
        assert_eq!(angle(-0.5), 0);
        assert_eq!(angle(2.5), 3);
        assert_eq!(angle(-90.0), 270);
        assert_eq!(angle(360.0), 0);
        assert_eq!(angle(-725.0), 355);
    }

    #[test]
    fn the_view_leaves_out_junk() {
        let u = json!({ "nameFont": "nope", "nameGradient": { "colors": ["#111111", "#222222"], "angle": 10 } });
        assert_eq!(view(&u), json!({ "nameFont": null, "nameGradient": { "colors": ["#111111", "#222222"], "angle": 10 } }));
    }

    #[test]
    fn an_update_changes_only_what_it_names() {
        let mut u = json!({ "nameFont": "mono", "nameGradient": { "colors": ["#111111", "#222222"], "angle": 10 } });
        apply(&mut u, &json!({}));
        assert_eq!(u["nameFont"], "mono");
        apply(&mut u, &json!({ "nameFont": "nope", "nameGradient": "junk" }));
        assert_eq!(u["nameFont"], "mono");
        assert_eq!(u["nameGradient"]["angle"], 10);
        apply(&mut u, &json!({ "nameFont": "serif" }));
        assert_eq!(u["nameFont"], "serif");
        apply(&mut u, &json!({ "nameFont": "", "nameGradient": null }));
        assert!(u.get("nameFont").is_none() && u.get("nameGradient").is_none());
        apply(&mut u, &json!({ "nameFont": null }));
        assert!(u.get("nameFont").is_none());
    }
}
