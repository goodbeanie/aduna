//! Pictures and attachments. Bytes are sealed before they are stored: in the Postgres row, or
//! (when its `data` column is empty) in the folder `loc` names. R2 and the VM disk are not ported yet:
//! a row that lives there cannot be read and comes back as missing.

use serde_json::Value;
use sqlx::Row;

use crate::backend::Loc;
use crate::error::Result;
use crate::seal::{random_hex, OVERHEAD};
use crate::store::{now_ms, Store};

/// A post picture or video only counts for its first 2.5 MB in the posts folder (each file on its own).
/// The rest is counted in its author's storage.
pub const POST_FREE_BYTES: i64 = 2_621_440;

pub fn is_id(s: &str) -> bool {
    s.len() == 32 && s.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

pub fn post_overflow(plain_bytes: i64) -> i64 {
    (plain_bytes + OVERHEAD as i64 - POST_FREE_BYTES).max(0)
}

fn valid(ids: &[String]) -> Vec<String> {
    ids.iter().filter(|i| is_id(i)).cloned().collect()
}

impl Store {
    pub fn using_posts_disk(&self) -> bool {
        self.0.posts_disk.is_some()
    }

    /// Ids of the pictures and videos in posts (of one author, or everybody's).
    fn post_media_ids(&self, uid: Option<&str>) -> Vec<String> {
        self.with("posts", |posts| {
            let mut out = Vec::new();
            for (_, p) in posts.iter() {
                if uid.is_some() && p.get("authorId").and_then(Value::as_str) != uid {
                    continue;
                }
                if let Some(list) = p.get("images").and_then(Value::as_array) {
                    out.extend(list.iter().filter_map(|i| i.get("id").and_then(Value::as_str)).map(String::from));
                }
                if let Some(i) = p.get("image").and_then(Value::as_str) {
                    out.push(i.to_string());
                }
                if let Some(v) = p.get("video").and_then(|v| v.get("id")).and_then(Value::as_str) {
                    out.push(v.to_string());
                }
            }
            out
        })
    }

    /// Bytes of the given pictures past the free part each one has in the posts folder.
    pub async fn post_extra_bytes(&self, ids: &[String], in_posts_only: bool) -> Result<i64> {
        if ids.is_empty() {
            return Ok(0);
        }
        let only = if in_posts_only { " AND loc = 'posts'" } else { "" };
        let row = sqlx::query(&format!("SELECT COALESCE(SUM(GREATEST(size - $2, 0)), 0)::bigint AS n FROM images WHERE id = ANY($1::text[]){only}"))
            .bind(ids)
            .bind(POST_FREE_BYTES)
            .fetch_one(self.pool())
            .await?;
        Ok(row.try_get("n")?)
    }

    pub async fn posts_bytes_used(&self) -> Result<i64> {
        let row = sqlx::query("SELECT COALESCE(SUM(size), 0)::bigint AS n FROM images WHERE loc = 'posts'").fetch_one(self.pool()).await?;
        let all: i64 = row.try_get("n")?;
        Ok(all - self.post_extra_bytes(&self.post_media_ids(None), true).await?)
    }

    async fn posts_room(&self, counted: i64) -> Result<bool> {
        if self.0.posts_disk.is_none() {
            return Ok(false);
        }
        let gb = self.0.cfg.posts_gb;
        if gb > 0.0 && (self.posts_bytes_used().await? + counted) as f64 > gb * 1024f64.powi(3) {
            return Ok(false);
        }
        Ok(true)
    }

    /// Where the sealed bytes go: (what fills the `data` column, where the rest lives).
    async fn place(&self, key: &str, sealed: Vec<u8>, posts: bool, counted: i64) -> Result<(Vec<u8>, Loc)> {
        if posts && self.posts_room(counted).await? {
            if let Some(disk) = &self.0.posts_disk {
                disk.put(key, &sealed).await?;
                return Ok((Vec::new(), Loc::Posts));
            }
        }
        Ok((sealed, Loc::R2))
    }

    async fn read_blob(&self, key: &str, inline: Vec<u8>, loc: Loc) -> Result<Option<Vec<u8>>> {
        if !inline.is_empty() {
            return Ok(Some(inline));
        }
        match loc {
            Loc::Posts => match &self.0.posts_disk {
                Some(d) => d.get(key).await,
                None => Ok(None),
            },
            Loc::Vm | Loc::R2 => {
                tracing::warn!("{key} lives outside Postgres and the posts folder, which this build cannot read yet");
                Ok(None)
            }
        }
    }

    async fn drop_blobs(&self, items: Vec<(String, Loc)>) {
        for (key, loc) in items {
            if loc == Loc::Posts {
                if let Some(d) = &self.0.posts_disk {
                    if let Err(e) = d.del(&key).await {
                        tracing::error!("Storage cleanup failed: {e}");
                    }
                }
            }
        }
    }

    // ---------- images ----------

    /// Stores a picture and returns its id. The id is unguessable: it is the access token for the URL.
    /// The nudity check and trimming happen before this, where the picture comes in.
    pub async fn put_image(&self, bytes: &[u8], posts: bool) -> Result<String> {
        let iid = random_hex(16);
        let sealed = self.0.sealer.seal(bytes, &format!("images:{iid}"));
        let size = sealed.len() as i64;
        let (data, loc) = self.place(&format!("images/{iid}"), sealed, posts, size.min(POST_FREE_BYTES)).await?;
        sqlx::query("INSERT INTO images (id, data, created_at, size, loc) VALUES ($1, $2, $3, $4, $5)")
            .bind(&iid)
            .bind(data)
            .bind(now_ms())
            .bind(size)
            .bind(loc.as_str())
            .execute(self.pool())
            .await?;
        Ok(iid)
    }

    pub async fn get_image(&self, iid: &str) -> Result<Option<Vec<u8>>> {
        if !is_id(iid) {
            return Ok(None);
        }
        let Some(row) = sqlx::query("SELECT data, loc FROM images WHERE id = $1").bind(iid).fetch_optional(self.pool()).await? else {
            return Ok(None);
        };
        let loc: String = row.try_get("loc")?;
        match self.read_blob(&format!("images/{iid}"), row.try_get("data")?, Loc::parse(&loc)).await? {
            Some(sealed) => Ok(Some(self.0.sealer.open_raw(&sealed, &format!("images:{iid}"))?)),
            None => Ok(None),
        }
    }

    pub async fn delete_images(&self, ids: &[String]) -> Result<()> {
        let ids = valid(ids);
        if ids.is_empty() {
            return Ok(());
        }
        let rows = sqlx::query("DELETE FROM images WHERE id = ANY($1::text[]) RETURNING id, octet_length(data) AS n, loc").bind(&ids).fetch_all(self.pool()).await?;
        let mut outside = Vec::new();
        for r in rows {
            let n: i32 = r.try_get("n")?;
            if n == 0 {
                let id: String = r.try_get("id")?;
                let loc: String = r.try_get("loc")?;
                outside.push((format!("images/{id}"), Loc::parse(&loc)));
            }
        }
        self.drop_blobs(outside).await;
        Ok(())
    }

    /// Remove images no user points at any more (a crash between write and save can leave them).
    pub async fn prune_images(&self, keep: &std::collections::HashSet<String>) -> Result<()> {
        let rows = sqlx::query("SELECT id FROM images").fetch_all(self.pool()).await?;
        let mut gone = Vec::new();
        for r in rows {
            let id: String = r.try_get("id")?;
            if !keep.contains(&id) {
                gone.push(id);
            }
        }
        self.delete_images(&gone).await
    }

    // ---------- attachments ----------

    pub async fn put_file(&self, bytes: &[u8], meta: &Value) -> Result<String> {
        let fid = random_hex(16);
        let sealed = self.0.sealer.seal(bytes, &format!("files:{fid}"));
        let size = sealed.len() as i64;
        let (data, loc) = self.place(&format!("files/{fid}"), sealed, false, size).await?;
        let owner = meta.get("owner").and_then(Value::as_str).unwrap_or("").to_string();
        sqlx::query("INSERT INTO files (id, data, meta, attached, created_at, size, owner, loc) VALUES ($1, $2, $3, 0, $4, $5, $6, $7)")
            .bind(&fid)
            .bind(data)
            .bind(self.0.sealer.seal(serde_json::to_string(meta)?.as_bytes(), &format!("filemeta:{fid}")))
            .bind(now_ms())
            .bind(size)
            .bind(owner)
            .bind(loc.as_str())
            .execute(self.pool())
            .await?;
        Ok(fid)
    }

    pub async fn file_meta(&self, fid: &str) -> Result<Option<Value>> {
        if !is_id(fid) {
            return Ok(None);
        }
        let Some(row) = sqlx::query("SELECT meta, attached FROM files WHERE id = $1").bind(fid).fetch_optional(self.pool()).await? else {
            return Ok(None);
        };
        let sealed: Vec<u8> = row.try_get("meta")?;
        let attached: i32 = row.try_get("attached")?;
        let mut meta: Value = serde_json::from_str(&self.0.sealer.open(&sealed, &format!("filemeta:{fid}"))?)?;
        if let Some(obj) = meta.as_object_mut() {
            obj.insert("attached".into(), Value::Bool(attached != 0));
        }
        Ok(Some(meta))
    }

    pub async fn get_file_bytes(&self, fid: &str) -> Result<Option<Vec<u8>>> {
        if !is_id(fid) {
            return Ok(None);
        }
        let Some(row) = sqlx::query("SELECT data, loc FROM files WHERE id = $1").bind(fid).fetch_optional(self.pool()).await? else {
            return Ok(None);
        };
        let loc: String = row.try_get("loc")?;
        match self.read_blob(&format!("files/{fid}"), row.try_get("data")?, Loc::parse(&loc)).await? {
            Some(sealed) => Ok(Some(self.0.sealer.open_raw(&sealed, &format!("files:{fid}"))?)),
            None => Ok(None),
        }
    }

    pub async fn mark_attached(&self, ids: &[String]) -> Result<()> {
        let ids = valid(ids);
        if !ids.is_empty() {
            sqlx::query("UPDATE files SET attached = 1 WHERE id = ANY($1::text[])").bind(&ids).execute(self.pool()).await?;
        }
        Ok(())
    }

    /// Returns the ids that were removed.
    pub async fn delete_files(&self, ids: &[String]) -> Result<Vec<String>> {
        let ids = valid(ids);
        if ids.is_empty() {
            return Ok(Vec::new());
        }
        let rows = sqlx::query("DELETE FROM files WHERE id = ANY($1::text[]) RETURNING id, octet_length(data) AS n, loc").bind(&ids).fetch_all(self.pool()).await?;
        let mut removed = Vec::new();
        let mut outside = Vec::new();
        for r in rows {
            let id: String = r.try_get("id")?;
            let n: i32 = r.try_get("n")?;
            if n == 0 {
                let loc: String = r.try_get("loc")?;
                outside.push((format!("files/{id}"), Loc::parse(&loc)));
            }
            removed.push(id);
        }
        self.drop_blobs(outside).await;
        Ok(removed)
    }

    /// Delete files past their age limit, attached or not. Files up to `threshold_bytes` are kept `small_ms`, bigger ones `large_ms`.
    /// `protect` lists owners whose files never expire (people with a storage plan).
    pub async fn expire_files(&self, small_ms: i64, large_ms: i64, threshold_bytes: i64, protect: &[String]) -> Result<Vec<String>> {
        let now = now_ms();
        let rows = sqlx::query("SELECT id FROM files WHERE ((size > $1 AND created_at < $2) OR (size <= $1 AND created_at < $3)) AND NOT (owner = ANY($4::text[]))")
            .bind(threshold_bytes)
            .bind(now - large_ms)
            .bind(now - small_ms)
            .bind(protect)
            .fetch_all(self.pool())
            .await?;
        let ids = rows.iter().map(|r| r.try_get::<String, _>("id")).collect::<std::result::Result<Vec<_>, _>>()?;
        self.delete_files(&ids).await
    }

    /// Remove files no message points at, once they are old enough that a send in flight cannot need them.
    pub async fn prune_files(&self, keep: &std::collections::HashSet<String>, min_age_ms: i64) -> Result<()> {
        let rows = sqlx::query("SELECT id FROM files WHERE created_at < $1").bind(now_ms() - min_age_ms).fetch_all(self.pool()).await?;
        let mut gone = Vec::new();
        for r in rows {
            let id: String = r.try_get("id")?;
            if !keep.contains(&id) {
                gone.push(id);
            }
        }
        self.delete_files(&gone).await?;
        Ok(())
    }

    // ---------- sizes ----------

    pub async fn user_file_bytes(&self, uid: &str) -> Result<i64> {
        let row = sqlx::query("SELECT COALESCE(SUM(size), 0)::bigint AS n FROM files WHERE owner = $1").bind(uid).fetch_one(self.pool()).await?;
        Ok(row.try_get("n")?)
    }

    /// Bytes stored by everybody at once: owner id -> bytes.
    pub async fn owner_bytes(&self) -> Result<std::collections::HashMap<String, i64>> {
        let rows = sqlx::query("SELECT owner, COALESCE(SUM(size), 0)::bigint AS n FROM files GROUP BY owner").fetch_all(self.pool()).await?;
        rows.iter().map(|r| Ok((r.try_get::<String, _>("owner")?, r.try_get::<i64, _>("n")?))).collect()
    }

    /// Bytes held in R2 (rows with an empty `data` column and no other place).
    pub async fn r2_bytes_used(&self) -> Result<i64> {
        let row = sqlx::query(
            "SELECT ((SELECT COALESCE(SUM(size), 0) FROM images WHERE octet_length(data) = 0 AND loc = '') \
                    + (SELECT COALESCE(SUM(size), 0) FROM files WHERE octet_length(data) = 0 AND loc = ''))::bigint AS n",
        )
        .fetch_one(self.pool())
        .await?;
        Ok(row.try_get("n")?)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ids_are_32_lowercase_hex() {
        assert!(is_id("0123456789abcdef0123456789abcdef"));
        assert!(!is_id("0123456789ABCDEF0123456789ABCDEF"));
        assert!(!is_id("short"));
        assert!(!is_id("../../etc/passwd"));
    }

    #[test]
    fn only_the_part_over_2_5_mb_counts_as_overflow() {
        assert_eq!(post_overflow(1000), 0);
        assert_eq!(post_overflow(POST_FREE_BYTES), OVERHEAD as i64);
    }
}
