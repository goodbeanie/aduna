//! Profile themes: a gradient look for a profile card (server/profilethemes.js). Every theme is free.
//! The animated ones are written but switched off until they are released.

use serde_json::{json, Value};

use crate::namestyle::gradient_with;

pub struct Theme {
    pub id: &'static str,
    pub name: &'static str,
    pub angle: i64,
    pub colors: &'static [&'static str],
    pub animated: bool,
    pub released: bool,
}

const fn still(id: &'static str, name: &'static str, angle: i64, colors: &'static [&'static str]) -> Theme {
    Theme { id, name, angle, colors, animated: false, released: true }
}

const fn moving(id: &'static str, name: &'static str, angle: i64, colors: &'static [&'static str]) -> Theme {
    Theme { id, name, angle, colors, animated: true, released: false }
}

pub const THEMES: [Theme; 10] = [
    still("sunrise", "Sunrise", 135, &["#ff9a8b", "#ff6a88", "#ffb199"]),
    still("ocean", "Ocean Breeze", 120, &["#43c6ac", "#3a8fd9", "#191654"]),
    still("mint", "Mint Fresh", 150, &["#a8e6cf", "#7fd1ae", "#dcedc1"]),
    still("lavender", "Lavender Dream", 135, &["#c3b1f5", "#8e7cf0", "#f3b6e3"]),
    still("glacier", "Glacier", 160, &["#e0f7ff", "#8fd3f4", "#5b8def"]),
    still("golden", "Golden Hour", 135, &["#f6d365", "#fda085", "#f5576c"]),
    moving("aurora", "Aurora", 135, &["#0f2027", "#2c5364", "#5eead4"]),
    moving("ember", "Ember", 160, &["#1c0f0f", "#8a3b12", "#ffb066"]),
    moving("nebula", "Nebula", 135, &["#1a1033", "#5b2a86", "#e0a8ff", "#ff7ac6"]),
    moving("neon", "Neon Nights", 120, &["#12c2e9", "#c471ed", "#f64f59"]),
];

pub const CUSTOM_ID: &str = "custom";

fn by_id(id: &str) -> Option<&'static Theme> {
    THEMES.iter().find(|t| t.id == id)
}

/// The person's own gradient: two to four colours and an angle.
pub fn clean_custom(g: Option<&Value>) -> Option<Value> {
    gradient_with(g, 4)
}

/// Everything released is owned by everybody; an unreleased theme only by people who already had it.
fn owns(u: &Value, id: &str) -> bool {
    let Some(theme) = by_id(id) else { return false };
    theme.released || u.get("profileThemes").and_then(Value::as_array).is_some_and(|ids| ids.iter().any(|x| x.as_str() == Some(id)))
}

/// The theme other people see: the one worn, if it is still owned. 'custom' when the person's own gradient is valid.
pub fn worn_id(u: &Value) -> Option<String> {
    let worn = u.get("profileTheme").and_then(Value::as_str).filter(|s| !s.is_empty())?;
    if worn == CUSTOM_ID {
        return clean_custom(u.get("profileGradient")).map(|_| CUSTOM_ID.to_string());
    }
    owns(u, worn).then(|| worn.to_string())
}

/// The custom gradient other people see, or None when the person does not wear it.
pub fn custom_of(u: &Value) -> Option<Value> {
    (worn_id(u).as_deref() == Some(CUSTOM_ID)).then(|| clean_custom(u.get("profileGradient"))).flatten()
}

/// What the picker needs: every theme this person can use, and whether they wear it.
pub fn view(u: &Value) -> Vec<Value> {
    let worn = worn_id(u);
    THEMES
        .iter()
        .filter(|t| owns(u, t.id))
        .map(|t| json!({ "id": t.id, "name": t.name, "angle": t.angle, "colors": t.colors, "animated": t.animated, "owned": true, "worn": worn.as_deref() == Some(t.id) }))
        .collect()
}

pub struct Refused {
    pub status: u16,
    pub error: &'static str,
}

/// null or '' takes the theme off. 'custom' wears the person's own gradient (`custom` replaces the saved one when given).
/// Nothing changes on failure.
pub fn wear(u: &mut Value, id: &Value, custom: Option<&Value>) -> Result<(), Refused> {
    let user = u.as_object_mut().expect("a user record is an object");
    if id.is_null() || id.as_str() == Some("") {
        user.remove("profileTheme");
        return Ok(());
    }
    if id.as_str() == Some(CUSTOM_ID) {
        let source = custom.or_else(|| user.get("profileGradient"));
        let Some(g) = clean_custom(source) else {
            return Err(Refused { status: 400, error: "Pick 2 to 4 colours and an angle for your custom gradient" });
        };
        user.insert("profileTheme".into(), json!(CUSTOM_ID));
        user.insert("profileGradient".into(), g);
        return Ok(());
    }
    let Some(id) = id.as_str().filter(|id| by_id(id).is_some()) else {
        return Err(Refused { status: 400, error: "Unknown profile theme" });
    };
    if !owns(&Value::Object(user.clone()), id) {
        return Err(Refused { status: 403, error: "This profile theme is not available yet" });
    }
    user.insert("profileTheme".into(), json!(id));
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_released_themes_are_in_the_picker_unless_already_owned() {
        let ids = |u: &Value| view(u).iter().map(|t| t["id"].as_str().unwrap().to_string()).collect::<Vec<_>>();
        assert_eq!(ids(&json!({})).len(), 6);
        let early = ids(&json!({ "profileThemes": ["aurora", "nope"] }));
        assert_eq!(early.len(), 7);
        assert!(early.contains(&"aurora".to_string()));
    }

    #[test]
    fn a_worn_theme_must_still_be_owned() {
        assert_eq!(worn_id(&json!({ "profileTheme": "ocean" })), Some("ocean".into()));
        assert_eq!(worn_id(&json!({ "profileTheme": "aurora" })), None);
        assert_eq!(worn_id(&json!({ "profileTheme": "aurora", "profileThemes": ["aurora"] })), Some("aurora".into()));
        assert_eq!(worn_id(&json!({ "profileTheme": "unknown" })), None);
        assert_eq!(worn_id(&json!({})), None);
    }

    #[test]
    fn a_custom_gradient_takes_two_to_four_colours() {
        let g = json!({ "colors": ["#111111", "#222222", "#333333", "#444444"], "angle": 400 });
        let u = json!({ "profileTheme": "custom", "profileGradient": g });
        assert_eq!(worn_id(&u), Some("custom".into()));
        assert_eq!(custom_of(&u).unwrap()["angle"], 40);
        let five = json!({ "profileTheme": "custom", "profileGradient": { "colors": ["#111111", "#222222", "#333333", "#444444", "#555555"], "angle": 0 } });
        assert_eq!((worn_id(&five), custom_of(&five)), (None, None));
        assert_eq!(custom_of(&json!({ "profileTheme": "ocean" })), None);
    }

    #[test]
    fn wearing_a_theme_checks_it_first() {
        let mut u = json!({});
        assert!(wear(&mut u, &json!("sunrise"), None).is_ok());
        assert_eq!(u["profileTheme"], "sunrise");
        assert_eq!(wear(&mut u, &json!("nope"), None).err().map(|r| r.status), Some(400));
        assert_eq!(wear(&mut u, &json!("aurora"), None).err().map(|r| r.status), Some(403));
        assert_eq!(wear(&mut u, &json!(5), None).err().map(|r| r.status), Some(400));
        assert_eq!(u["profileTheme"], "sunrise", "a refusal changes nothing");
        assert!(wear(&mut u, &json!(""), None).is_ok());
        assert!(u.get("profileTheme").is_none());
    }

    #[test]
    fn wearing_custom_needs_a_gradient() {
        let mut u = json!({});
        assert_eq!(wear(&mut u, &json!("custom"), None).err().map(|r| r.status), Some(400));
        let g = json!({ "colors": ["#ABCDEF", "#000000"], "angle": 5 });
        assert!(wear(&mut u, &json!("custom"), Some(&g)).is_ok());
        assert_eq!(u["profileGradient"]["colors"][0], "#abcdef");
        assert!(wear(&mut u, &json!("custom"), None).is_ok(), "the saved gradient is kept");
    }
}
