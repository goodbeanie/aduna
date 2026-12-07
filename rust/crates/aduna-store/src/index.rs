use std::collections::HashMap;

use indexmap::{IndexMap, IndexSet};
use serde_json::Value;

/// Every table of records, in the order the Node server creates them.
pub const COLLECTIONS: [&str; 27] = [
    "users", "servers", "messages", "dms", "friendships", "emojis", "payments", "bots", "calllog", "themes", "groups", "gmsgs", "badges",
    "artists", "affiliates", "wordle", "contexto", "puzzle", "notices", "applications", "features", "releases", "linkblocks", "switches",
    "devthemes", "posts", "follows",
];

/// The big collections of records that rarely change after they are posted.
pub const QUICK_SKIP: [&str; 3] = ["messages", "dms", "gmsgs"];

/// Keys a record is filed under. Messages by channel, DMs by conversation and by each person in it.
/// These fields are set when a record is made and never change.
fn keys_of(table: &str, rec: &Value) -> Vec<String> {
    let text = |k: &str| rec.get(k).and_then(Value::as_str);
    match table {
        "messages" => text("channelId").map(|c| vec![c.to_string()]).unwrap_or_default(),
        "dms" => {
            let mut keys = Vec::new();
            if let Some(c) = text("convo") {
                keys.push(format!("c:{c}"));
            }
            if let Some(f) = text("from") {
                keys.push(format!("u:{f}"));
            }
            if let Some(t) = text("to") {
                if Some(t) != text("from") {
                    keys.push(format!("u:{t}"));
                }
            }
            keys
        }
        _ => Vec::new(),
    }
}

/// One id -> record table. Messages and DMs also keep an index, so one channel's messages or one
/// person's DMs can be read without walking the whole table.
pub struct Collection {
    table: &'static str,
    indexed: bool,
    records: IndexMap<String, Value>,
    keys: HashMap<String, IndexSet<String>>,
}

impl Collection {
    pub fn new(table: &'static str) -> Self {
        Self { table, indexed: matches!(table, "messages" | "dms"), records: IndexMap::new(), keys: HashMap::new() }
    }

    pub fn len(&self) -> usize {
        self.records.len()
    }

    pub fn is_empty(&self) -> bool {
        self.records.is_empty()
    }

    pub fn contains(&self, id: &str) -> bool {
        self.records.contains_key(id)
    }

    pub fn get(&self, id: &str) -> Option<&Value> {
        self.records.get(id)
    }

    pub fn get_mut(&mut self, id: &str) -> Option<&mut Value> {
        self.records.get_mut(id)
    }

    pub fn iter(&self) -> impl Iterator<Item = (&String, &Value)> {
        self.records.iter()
    }

    pub fn insert(&mut self, id: &str, rec: Value) -> Option<Value> {
        if self.indexed {
            if let Some(old) = self.records.get(id) {
                self.unfile(id, &keys_of(self.table, old));
            }
            self.file(id, keys_of(self.table, &rec));
        }
        self.records.insert(id.to_string(), rec)
    }

    pub fn remove(&mut self, id: &str) -> Option<Value> {
        let old = self.records.shift_remove(id)?;
        if self.indexed {
            self.unfile(id, &keys_of(self.table, &old));
        }
        Some(old)
    }

    /// The records filed under `key`, as copies (safe to delete from while looping over them).
    pub fn filed(&self, key: &str) -> Vec<Value> {
        match self.keys.get(key) {
            Some(ids) => ids.iter().filter_map(|id| self.records.get(id).cloned()).collect(),
            None => Vec::new(),
        }
    }

    /// Call after changing a record in place through `get_mut`, when its keys may have changed.
    pub fn refile(&mut self, id: &str) {
        if !self.indexed {
            return;
        }
        for set in self.keys.values_mut() {
            set.shift_remove(id);
        }
        self.keys.retain(|_, s| !s.is_empty());
        if let Some(rec) = self.records.get(id) {
            let keys = keys_of(self.table, rec);
            self.file(id, keys);
        }
    }

    fn file(&mut self, id: &str, keys: Vec<String>) {
        for k in keys {
            self.keys.entry(k).or_default().insert(id.to_string());
        }
    }

    fn unfile(&mut self, id: &str, keys: &[String]) {
        for k in keys {
            if let Some(set) = self.keys.get_mut(k) {
                set.shift_remove(id);
                if set.is_empty() {
                    self.keys.remove(k);
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn messages_are_filed_by_channel() {
        let mut c = Collection::new("messages");
        c.insert("a", json!({ "channelId": "c1", "text": "one" }));
        c.insert("b", json!({ "channelId": "c2" }));
        c.insert("c", json!({ "channelId": "c1", "text": "three" }));
        let in_c1: Vec<_> = c.filed("c1").iter().map(|m| m["text"].clone()).collect();
        assert_eq!(in_c1, vec![json!("one"), json!("three")]);
        c.remove("a");
        assert_eq!(c.filed("c1").len(), 1);
        assert!(c.filed("nope").is_empty());
    }

    #[test]
    fn dms_are_filed_by_conversation_and_both_people() {
        let mut c = Collection::new("dms");
        c.insert("m1", json!({ "convo": "x:y", "from": "x", "to": "y" }));
        c.insert("m2", json!({ "convo": "z:z", "from": "z", "to": "z" }));
        assert_eq!(c.filed("c:x:y").len(), 1);
        assert_eq!(c.filed("u:x").len(), 1);
        assert_eq!(c.filed("u:y").len(), 1);
        assert_eq!(c.filed("u:z").len(), 1);
    }

    #[test]
    fn replacing_a_record_moves_it() {
        let mut c = Collection::new("messages");
        c.insert("a", json!({ "channelId": "c1" }));
        c.insert("a", json!({ "channelId": "c2" }));
        assert!(c.filed("c1").is_empty());
        assert_eq!(c.filed("c2").len(), 1);
    }

    #[test]
    fn plain_collections_keep_insertion_order() {
        let mut c = Collection::new("users");
        for id in ["b", "a", "c"] {
            c.insert(id, json!({}));
        }
        let ids: Vec<_> = c.iter().map(|(k, _)| k.clone()).collect();
        assert_eq!(ids, vec!["b", "a", "c"]);
    }
}
