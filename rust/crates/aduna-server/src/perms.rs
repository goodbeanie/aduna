//! Server and channel permissions. Same rules as `can` in server/index.js and server/channelperms.js,
//! working on the stored server record so a database made by the Node server reads the same way.

use std::collections::HashSet;

use serde_json::Value;

pub const SERVER_PERMS: [&str; 8] =
    ["administrator", "manageServer", "manageRoles", "manageChannels", "manageMessages", "kickMembers", "mentionEveryone", "postAnnouncements"];

const TEXT: [&str; 11] = [
    "viewChannel",
    "sendMessages",
    "attachFiles",
    "sendVoiceMessages",
    "sendGifs",
    "sendStickers",
    "addReactions",
    "createPolls",
    "mentionMembers",
    "mentionEveryone",
    "manageMessages",
];
const VOICE: [&str; 2] = ["viewChannel", "connect"];
const ALL_CHANNEL: [&str; 12] = [
    "viewChannel",
    "sendMessages",
    "attachFiles",
    "sendVoiceMessages",
    "sendGifs",
    "sendStickers",
    "addReactions",
    "createPolls",
    "mentionMembers",
    "mentionEveryone",
    "manageMessages",
    "connect",
];
// what everyone has in a channel until an overwrite says otherwise
const OPEN: [&str; 9] =
    ["viewChannel", "attachFiles", "sendVoiceMessages", "sendGifs", "sendStickers", "addReactions", "createPolls", "mentionMembers", "connect"];

fn strs(v: Option<&Value>) -> impl Iterator<Item = &str> {
    v.and_then(Value::as_array).into_iter().flatten().filter_map(Value::as_str)
}

fn owned(list: &[&str]) -> HashSet<String> {
    list.iter().map(|p| p.to_string()).collect()
}

fn role_by_id<'a>(server: &'a Value, id: &str) -> Option<&'a Value> {
    server.get("roles").and_then(Value::as_array)?.iter().find(|r| r.get("id").and_then(Value::as_str) == Some(id))
}

fn held_role_ids<'a>(server: &'a Value, uid: &str) -> Vec<&'a str> {
    strs(server.get("memberRoles").and_then(|m| m.get(uid))).filter(|id| role_by_id(server, id).is_some()).collect()
}

/// The owner or one of the co-owners: every permission, above every role.
pub fn is_owner(server: &Value, uid: &str) -> bool {
    server.get("ownerId").and_then(Value::as_str) == Some(uid) || strs(server.get("coOwners")).any(|c| c == uid)
}

pub fn is_member(server: &Value, uid: &str) -> bool {
    strs(server.get("members")).any(|m| m == uid)
}

pub fn perms_of(server: &Value, uid: &str) -> HashSet<String> {
    if is_owner(server, uid) {
        return owned(&SERVER_PERMS);
    }
    let mut set: HashSet<String> = strs(server.get("everyone")).map(String::from).collect();
    for id in held_role_ids(server, uid) {
        if let Some(role) = role_by_id(server, id) {
            set.extend(strs(role.get("perms")).map(String::from));
        }
    }
    if set.contains("administrator") {
        owned(&SERVER_PERMS)
    } else {
        set
    }
}

pub fn can(server: &Value, uid: &str, perm: &str) -> bool {
    is_member(server, uid) && perms_of(server, uid).contains(perm)
}

/// Place in the role hierarchy: -1 for an owner, 0 for the top role, `i64::MAX` for no role. Lower is more powerful.
pub fn rank_of(server: &Value, uid: &str) -> i64 {
    if is_owner(server, uid) {
        return -1;
    }
    let roles = server.get("roles").and_then(Value::as_array);
    held_role_ids(server, uid)
        .iter()
        .filter_map(|id| roles?.iter().position(|r| r.get("id").and_then(Value::as_str) == Some(id)))
        .min()
        .map_or(i64::MAX, |i| i as i64)
}

pub fn channel_type(channel: &Value) -> &str {
    channel.get("type").and_then(Value::as_str).filter(|t| !t.is_empty()).unwrap_or("text")
}

/// The permissions a channel of this type can have overwrites for.
pub fn perms_for(channel: &Value) -> &'static [&'static str] {
    match channel_type(channel) {
        "text" | "announcements" => &TEXT,
        "voice" => &VOICE,
        _ => &VOICE[..1],
    }
}

fn is_admin(server: &Value, uid: &str) -> bool {
    if is_owner(server, uid) || strs(server.get("everyone")).any(|p| p == "administrator") {
        return true;
    }
    let held: Vec<&str> = strs(server.get("memberRoles").and_then(|m| m.get(uid))).collect();
    server
        .get("roles")
        .and_then(Value::as_array)
        .is_some_and(|roles| roles.iter().any(|r| r.get("id").and_then(Value::as_str).is_some_and(|id| held.contains(&id)) && strs(r.get("perms")).any(|p| p == "administrator")))
}

fn server_perms(server: &Value, uid: &str) -> HashSet<String> {
    let held: Vec<&str> = strs(server.get("memberRoles").and_then(|m| m.get(uid))).collect();
    let mut set: HashSet<String> = strs(server.get("everyone")).map(String::from).collect();
    for role in server.get("roles").and_then(Value::as_array).into_iter().flatten() {
        if role.get("id").and_then(Value::as_str).is_some_and(|id| held.contains(&id)) {
            set.extend(strs(role.get("perms")).map(String::from));
        }
    }
    set
}

/// What this person can do in this channel: server permissions, then the @everyone overwrite, then all of
/// their role overwrites together (allow beats deny). Owners and administrators skip overwrites.
pub fn channel_perms(server: &Value, channel: &Value, uid: &str) -> HashSet<String> {
    if is_admin(server, uid) {
        return owned(&ALL_CHANNEL);
    }
    let base = server_perms(server, uid);
    let mut set = owned(&OPEN);
    if channel.get("type").and_then(Value::as_str) != Some("announcements") || base.contains("postAnnouncements") {
        set.insert("sendMessages".into());
    }
    for p in ["mentionEveryone", "manageMessages"] {
        if base.contains(p) {
            set.insert(p.into());
        }
    }
    let mut said: HashSet<String> = HashSet::new();
    if let Some(ow) = channel.get("overwrites").filter(|o| o.is_object()) {
        let mut apply = |list: Vec<&Value>| {
            for o in &list {
                for p in strs(o.get("deny")) {
                    set.remove(p);
                    said.insert(p.to_string());
                }
            }
            for o in &list {
                for p in strs(o.get("allow")) {
                    set.insert(p.into());
                    said.insert(p.to_string());
                }
            }
        };
        if let Some(everyone) = ow.get("everyone").filter(|o| o.is_object()) {
            apply(vec![everyone]);
        }
        let mine: Vec<&Value> = held_role_ids(server, uid).into_iter().filter_map(|id| ow.get(id)).collect();
        apply(mine);
    }
    // voice messages used to be part of Attach files, so a channel that took that away keeps blocking them until someone sets this on purpose
    if !said.contains("sendVoiceMessages") && !set.contains("attachFiles") {
        set.remove("sendVoiceMessages");
    }
    if set.contains("viewChannel") {
        set
    } else {
        HashSet::new()
    }
}

pub fn allows(server: &Value, channel: &Value, uid: &str, perm: &str) -> bool {
    channel_perms(server, channel, uid).contains(perm)
}

pub fn can_view(server: &Value, channel: &Value, uid: &str) -> bool {
    channel.get("overwrites").is_none_or(Value::is_null) || allows(server, channel, uid, "viewChannel")
}

/// True when some channel hides itself from someone.
pub fn restricts_view(server: &Value) -> bool {
    server.get("channels").and_then(Value::as_array).is_some_and(|chans| {
        chans.iter().any(|c| {
            c.get("overwrites").and_then(Value::as_object).is_some_and(|ow| ow.values().any(|o| strs(o.get("deny")).any(|p| p == "viewChannel")))
        })
    })
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn server() -> Value {
        json!({
            "id": "s1", "ownerId": "owner", "coOwners": ["co"],
            "members": ["owner", "co", "mod", "admin", "plain", "outsider-role"],
            "everyone": [],
            "roles": [
                { "id": "r-admin", "name": "Admin", "perms": ["administrator"] },
                { "id": "r-mod", "name": "Mod", "perms": ["manageChannels", "kickMembers"] },
                { "id": "r-gone-soon", "name": "Other", "perms": [] }
            ],
            "memberRoles": { "mod": ["r-mod"], "admin": ["r-admin", "r-mod"], "plain": ["deleted-role"] },
            "channels": [{ "id": "c1", "name": "general", "type": "text" }]
        })
    }

    #[test]
    fn owners_and_co_owners_have_everything() {
        let s = server();
        for uid in ["owner", "co"] {
            assert!(can(&s, uid, "manageServer"));
            assert!(can(&s, uid, "administrator"));
            assert_eq!(rank_of(&s, uid), -1);
        }
    }

    #[test]
    fn only_members_can() {
        let s = server();
        assert!(!can(&s, "stranger", "manageChannels"));
        assert!(!can(&s, "plain", "manageChannels"));
    }

    #[test]
    fn a_role_gives_its_permissions_and_administrator_gives_all() {
        let s = server();
        assert!(can(&s, "mod", "manageChannels"));
        assert!(!can(&s, "mod", "manageRoles"));
        assert!(can(&s, "admin", "manageRoles"));
        assert_eq!(perms_of(&s, "admin").len(), SERVER_PERMS.len());
    }

    #[test]
    fn rank_follows_the_top_role_and_ignores_deleted_roles() {
        let s = server();
        assert_eq!(rank_of(&s, "admin"), 0);
        assert_eq!(rank_of(&s, "mod"), 1);
        assert_eq!(rank_of(&s, "plain"), i64::MAX);
    }

    #[test]
    fn everyone_perms_reach_every_member() {
        let mut s = server();
        s["everyone"] = json!(["kickMembers"]);
        assert!(can(&s, "plain", "kickMembers"));
        s["everyone"] = json!(["administrator"]);
        assert!(can(&s, "plain", "manageServer"));
    }

    #[test]
    fn an_open_text_channel_lets_a_plain_member_post() {
        let s = server();
        let c = &s["channels"][0];
        let p = channel_perms(&s, c, "plain");
        assert!(p.contains("viewChannel") && p.contains("sendMessages") && p.contains("addReactions"));
        assert!(!p.contains("manageMessages") && !p.contains("mentionEveryone"));
    }

    #[test]
    fn announcements_need_post_announcements() {
        let mut s = server();
        let ch = json!({ "id": "a1", "type": "announcements" });
        assert!(!allows(&s, &ch, "plain", "sendMessages"));
        s["everyone"] = json!(["postAnnouncements"]);
        assert!(allows(&s, &ch, "plain", "sendMessages"));
    }

    #[test]
    fn a_deny_on_view_hides_the_channel_but_not_from_admins() {
        let s = server();
        let ch = json!({ "id": "c2", "type": "text", "overwrites": { "everyone": { "allow": [], "deny": ["viewChannel"] } } });
        assert!(!can_view(&s, &ch, "plain"));
        assert!(channel_perms(&s, &ch, "plain").is_empty());
        assert!(can_view(&s, &ch, "admin"));
        assert!(can_view(&s, &ch, "owner"));
    }

    #[test]
    fn a_role_allow_beats_the_everyone_deny() {
        let s = server();
        let ch = json!({ "id": "c2", "type": "text", "overwrites": {
            "everyone": { "allow": [], "deny": ["viewChannel"] },
            "r-mod": { "allow": ["viewChannel"], "deny": [] }
        } });
        assert!(can_view(&s, &ch, "mod"));
        assert!(!can_view(&s, &ch, "plain"));
    }

    #[test]
    fn taking_attach_files_away_blocks_voice_messages_too() {
        let s = server();
        let ch = json!({ "id": "c2", "type": "text", "overwrites": { "everyone": { "allow": [], "deny": ["attachFiles"] } } });
        let p = channel_perms(&s, &ch, "plain");
        assert!(!p.contains("attachFiles") && !p.contains("sendVoiceMessages"));
        let ch = json!({ "id": "c2", "type": "text", "overwrites": { "everyone": { "allow": ["sendVoiceMessages"], "deny": ["attachFiles"] } } });
        assert!(channel_perms(&s, &ch, "plain").contains("sendVoiceMessages"));
    }

    #[test]
    fn channels_without_a_type_count_as_text() {
        let s = server();
        let ch = json!({ "id": "old", "name": "legacy" });
        assert_eq!(channel_type(&ch), "text");
        assert_eq!(perms_for(&ch).len(), 11);
        assert!(allows(&s, &ch, "plain", "sendMessages"));
        assert_eq!(perms_for(&json!({ "type": "voice" })), &["viewChannel", "connect"]);
        assert_eq!(perms_for(&json!({ "type": "todo" })), &["viewChannel"]);
    }

    #[test]
    fn restricts_view_finds_a_hidden_channel() {
        let mut s = server();
        assert!(!restricts_view(&s));
        s["channels"][0]["overwrites"] = json!({ "everyone": { "allow": [], "deny": ["viewChannel"] } });
        assert!(restricts_view(&s));
    }
}
