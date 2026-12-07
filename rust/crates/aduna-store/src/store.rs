use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicI64, Ordering};
use std::sync::{Arc, Mutex, RwLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde_json::Value;
use sqlx::{PgPool, Row};

use crate::backend::DiskBackend;
use crate::error::{Result, StoreError};
use crate::index::{Collection, COLLECTIONS, QUICK_SKIP};
use crate::seal::{self, Sealer};
use crate::{db, meta};

/// A message younger than this is always checked, even by a quick save.
const RECENT_MS: i64 = 10 * 60_000;

#[derive(Clone, Debug)]
pub struct StoreConfig {
    pub database_url: String,
    pub schema: Option<String>,
    pub encryption_key: Option<String>,
    pub production: bool,
    pub data_dir: PathBuf,
    pub pool_max: u32,
    pub save_delay_ms: u64,
    pub full_scan_ms: u64,
    pub jwt_secret: Option<String>,
    pub vapid: Option<(String, String)>,
    pub posts_dir: Option<PathBuf>,
    pub posts_gb: f64,
}

impl StoreConfig {
    pub fn from_env() -> Result<Self> {
        let var = |k: &str| std::env::var(k).ok().filter(|v| !v.is_empty());
        let production = var("NODE_ENV").as_deref() == Some("production");
        let num = |k: &str| var(k).and_then(|v| v.parse::<f64>().ok());
        let vapid = match (var("VAPID_PUBLIC_KEY"), var("VAPID_PRIVATE_KEY")) {
            (Some(p), Some(s)) => Some((p, s)),
            _ => None,
        };
        Ok(Self {
            database_url: var("DATABASE_URL").ok_or_else(|| {
                StoreError::Config("DATABASE_URL is not set. Set it to the connection string of a Postgres database (one on your own server, or a Neon project).".into())
            })?,
            schema: var("DB_SCHEMA"),
            encryption_key: var("DB_ENCRYPTION_KEY"),
            production,
            data_dir: PathBuf::from(var("DATA_DIR").unwrap_or_else(|| "data".into())),
            pool_max: num("PG_POOL_MAX").filter(|n| *n >= 1.0).map(|n| n as u32).unwrap_or(5),
            save_delay_ms: num("DB_SAVE_DELAY_MS").filter(|n| *n > 0.0).map(|n| n as u64).unwrap_or(if production { 1000 } else { 150 }),
            full_scan_ms: match var("DB_FULL_SCAN_MS") {
                Some(v) => v.parse::<f64>().ok().filter(|n| *n > 0.0).map(|n| n as u64).unwrap_or(0),
                None if production => 60_000,
                None => 0,
            },
            jwt_secret: var("JWT_SECRET"),
            vapid,
            posts_dir: var("POSTS_STORAGE_DIR").map(PathBuf::from),
            posts_gb: num("POSTS_STORAGE_GB").unwrap_or(0.0),
        })
    }
}

pub(crate) struct Inner {
    pub(crate) pool: PgPool,
    pub(crate) sealer: Sealer,
    pub(crate) cfg: StoreConfig,
    pub(crate) posts_disk: Option<DiskBackend>,
    data: RwLock<HashMap<&'static str, Collection>>,
    written: Mutex<HashMap<&'static str, HashMap<String, String>>>,
    save_pending: AtomicBool,
    flush_lock: tokio::sync::Mutex<()>,
    last_full_scan: AtomicI64,
    jwt_secret: String,
    vapid: Option<meta::Vapid>,
}

/// Every record of the app in memory, written to Postgres as sealed rows. Cheap to clone.
#[derive(Clone)]
pub struct Store(pub(crate) Arc<Inner>);

pub fn now_ms() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

fn table(name: &str) -> &'static str {
    COLLECTIONS.iter().find(|t| **t == name).unwrap_or_else(|| panic!("unknown collection {name}"))
}

fn empty_data() -> HashMap<&'static str, Collection> {
    COLLECTIONS.iter().map(|t| (*t, Collection::new(t))).collect()
}

impl Store {
    pub async fn init(cfg: StoreConfig) -> Result<Store> {
        let key = seal::master_key(cfg.encryption_key.as_deref(), cfg.production, &cfg.data_dir)?;
        let sealer = Sealer::new(&key);
        let posts_disk = cfg.posts_dir.as_deref().map(|d| DiskBackend::open(d, true)).transpose()?;
        let pool = db::connect(&cfg.database_url, cfg.schema.as_deref(), cfg.pool_max).await?;
        db::create_tables(&pool).await?;
        meta::check_key(&pool, &sealer).await?;
        backfill_owners(&pool, &sealer).await?;
        let jwt_secret = meta::jwt_secret(&pool, &sealer, cfg.jwt_secret.as_deref()).await?;
        let vapid = meta::vapid(&pool, &sealer, cfg.vapid.clone()).await?;

        let store = Store(Arc::new(Inner {
            pool,
            sealer,
            posts_disk,
            data: RwLock::new(empty_data()),
            written: Mutex::new(COLLECTIONS.iter().map(|t| (*t, HashMap::new())).collect()),
            save_pending: AtomicBool::new(false),
            flush_lock: tokio::sync::Mutex::new(()),
            last_full_scan: AtomicI64::new(0),
            jwt_secret,
            vapid,
            cfg,
        }));
        store.reload().await?;
        Ok(store)
    }

    pub fn pool(&self) -> &PgPool {
        &self.0.pool
    }

    pub fn sealer(&self) -> &Sealer {
        &self.0.sealer
    }

    pub fn jwt_secret(&self) -> &str {
        &self.0.jwt_secret
    }

    pub fn vapid(&self) -> Option<&meta::Vapid> {
        self.0.vapid.as_ref()
    }

    /// Read everything from Postgres again, in insertion order.
    pub async fn reload(&self) -> Result<()> {
        let mut data = empty_data();
        let mut written: HashMap<&'static str, HashMap<String, String>> = COLLECTIONS.iter().map(|t| (*t, HashMap::new())).collect();
        for t in COLLECTIONS {
            let rows = sqlx::query(&format!("SELECT id, data FROM {t} ORDER BY seq")).fetch_all(&self.0.pool).await?;
            for row in rows {
                let id: String = row.try_get("id")?;
                let sealed: Vec<u8> = row.try_get("data")?;
                let json = self.0.sealer.open(&sealed, &format!("{t}:{id}"))?;
                let rec: Value = serde_json::from_str(&json)?;
                data.get_mut(t).expect("collection exists").insert(&id, rec);
                written.get_mut(t).expect("collection exists").insert(id, json);
            }
        }
        *self.0.data.write().expect("data lock") = data;
        *self.0.written.lock().expect("written lock") = written;
        Ok(())
    }

    pub fn get(&self, collection: &str, id: &str) -> Option<Value> {
        self.with(collection, |c| c.get(id).cloned())
    }

    pub fn put(&self, collection: &str, id: &str, rec: Value) -> Option<Value> {
        self.with_mut(collection, |c| c.insert(id, rec))
    }

    pub fn remove(&self, collection: &str, id: &str) -> Option<Value> {
        self.with_mut(collection, |c| c.remove(id))
    }

    pub fn with<R>(&self, collection: &str, f: impl FnOnce(&Collection) -> R) -> R {
        let data = self.0.data.read().expect("data lock");
        f(&data[table(collection)])
    }

    pub fn with_mut<R>(&self, collection: &str, f: impl FnOnce(&mut Collection) -> R) -> R {
        let mut data = self.0.data.write().expect("data lock");
        f(data.get_mut(table(collection)).expect("collection exists"))
    }

    pub fn messages_in(&self, channel_id: &str) -> Vec<Value> {
        self.with("messages", |c| c.filed(channel_id))
    }

    pub fn dms_of_user(&self, uid: &str) -> Vec<Value> {
        self.with("dms", |c| c.filed(&format!("u:{uid}")))
    }

    pub fn dms_in_convo(&self, convo: &str) -> Vec<Value> {
        self.with("dms", |c| c.filed(&format!("c:{convo}")))
    }

    pub async fn get_meta(&self, key: &str) -> Result<Option<String>> {
        meta::get(&self.0.pool, &self.0.sealer, key).await
    }

    pub async fn set_meta(&self, key: &str, value: &str) -> Result<()> {
        meta::set(&self.0.pool, &self.0.sealer, key, value).await
    }

    /// Ask for a save soon. Many calls close together make one write.
    pub fn save(&self) {
        if self.0.save_pending.swap(true, Ordering::SeqCst) {
            return;
        }
        let store = self.clone();
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(store.0.cfg.save_delay_ms)).await;
            store.0.save_pending.store(false, Ordering::SeqCst);
            if let Err(e) = store.flush_pass(true).await {
                tracing::error!("Failed to save database (will retry): {e}");
                tokio::time::sleep(Duration::from_secs(3)).await; // nothing is lost: unsaved records are sent again
                store.save();
            }
        });
    }

    /// Write every changed record now. A direct flush always looks at everything.
    pub async fn flush(&self) -> Result<()> {
        self.flush_pass(false).await
    }

    async fn flush_pass(&self, quick: bool) -> Result<()> {
        let _one_at_a_time = self.0.flush_lock.lock().await;
        let at = now_ms();
        let full_scan_ms = self.0.cfg.full_scan_ms as i64;
        let partial = quick && full_scan_ms > 0 && at - self.0.last_full_scan.load(Ordering::SeqCst) < full_scan_ms;
        let recent_after = at - RECENT_MS;

        let mut ups: Vec<(&'static str, Vec<String>, Vec<Vec<u8>>)> = Vec::new();
        let mut dels: Vec<(&'static str, Vec<String>)> = Vec::new();
        let mut pending: Vec<(&'static str, String, Option<String>)> = Vec::new();
        {
            let data = self.0.data.read().expect("data lock");
            let written = self.0.written.lock().expect("written lock");
            for t in COLLECTIONS {
                let coll = &data[t];
                let was = &written[t];
                let skip_old = partial && QUICK_SKIP.contains(&t);
                let mut ids = Vec::new();
                let mut blobs = Vec::new();
                for (id, rec) in coll.iter() {
                    if skip_old && was.contains_key(id) && rec.get("createdAt").and_then(Value::as_f64).is_some_and(|c| c < recent_after as f64) {
                        continue;
                    }
                    let json = serde_json::to_string(rec)?;
                    if was.get(id) == Some(&json) {
                        continue;
                    }
                    blobs.push(self.0.sealer.seal(json.as_bytes(), &format!("{t}:{id}")));
                    ids.push(id.clone());
                    pending.push((t, id.clone(), Some(json)));
                }
                let gone: Vec<String> = was.keys().filter(|id| !coll.contains(id)).cloned().collect();
                for id in &gone {
                    pending.push((t, id.clone(), None));
                }
                if !ids.is_empty() {
                    ups.push((t, ids, blobs));
                }
                if !gone.is_empty() {
                    dels.push((t, gone));
                }
            }
        }
        if pending.is_empty() {
            if !partial {
                self.0.last_full_scan.store(at, Ordering::SeqCst);
            }
            return Ok(());
        }

        let mut tx = self.0.pool.begin().await?;
        for (t, ids, blobs) in &ups {
            sqlx::query(&format!(
                "INSERT INTO {t} (id, data, updated_at) SELECT x.id, x.data, $3 FROM unnest($1::text[], $2::bytea[]) AS x(id, data) \
                 ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = EXCLUDED.updated_at"
            ))
            .bind(ids)
            .bind(blobs)
            .bind(at)
            .execute(&mut *tx)
            .await?;
        }
        for (t, ids) in &dels {
            sqlx::query(&format!("DELETE FROM {t} WHERE id = ANY($1::text[])")).bind(ids).execute(&mut *tx).await?;
        }
        tx.commit().await?;

        // only mark records as persisted once the transaction has committed
        let mut written = self.0.written.lock().expect("written lock");
        for (t, id, json) in pending {
            let w = written.get_mut(t).expect("collection exists");
            match json {
                Some(j) => {
                    w.insert(id, j);
                }
                None => {
                    w.remove(&id);
                }
            }
        }
        if !partial {
            self.0.last_full_scan.store(at, Ordering::SeqCst);
        }
        Ok(())
    }

    /// Final save on shutdown, then let go of the connections.
    pub async fn close(&self) {
        if let Err(e) = self.flush().await {
            tracing::error!("Final save failed: {e}");
        }
        self.0.pool.close().await;
    }
}

/// Files saved before `owner` had its own column: copy it out of the sealed meta once. A file whose meta cannot be read gets '-' (nobody).
async fn backfill_owners(pool: &PgPool, sealer: &Sealer) -> Result<()> {
    loop {
        let rows = sqlx::query("SELECT id, meta FROM files WHERE owner = '' LIMIT 200").fetch_all(pool).await?;
        if rows.is_empty() {
            return Ok(());
        }
        for r in rows {
            let id: String = r.try_get("id")?;
            let sealed: Vec<u8> = r.try_get("meta")?;
            let owner = sealer
                .open(&sealed, &format!("filemeta:{id}"))
                .ok()
                .and_then(|j| serde_json::from_str::<Value>(&j).ok())
                .and_then(|m| m.get("owner").and_then(Value::as_str).filter(|o| !o.is_empty()).map(String::from))
                .unwrap_or_else(|| "-".into());
            sqlx::query("UPDATE files SET owner = $2 WHERE id = $1").bind(&id).bind(owner).execute(pool).await?;
        }
    }
}
