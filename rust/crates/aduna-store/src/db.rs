use std::str::FromStr;
use std::time::Duration;

use sqlx::postgres::{PgConnectOptions, PgPoolOptions};
use sqlx::PgPool;

use crate::error::{Result, StoreError};
use crate::index::COLLECTIONS;

pub async fn connect(url: &str, schema: Option<&str>, max: u32) -> Result<PgPool> {
    let mut opts = PgConnectOptions::from_str(url).map_err(|e| StoreError::Config(format!("DATABASE_URL: {e}")))?;
    if let Some(s) = schema {
        if s.is_empty() || !s.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') || s.starts_with(|c: char| c.is_ascii_digit()) {
            return Err(StoreError::Config("DB_SCHEMA may only contain letters, digits and underscores".into()));
        }
        let first = PgPoolOptions::new().max_connections(1).connect_with(opts.clone()).await?;
        sqlx::query(&format!("CREATE SCHEMA IF NOT EXISTS {s}")).execute(&first).await?;
        first.close().await;
        opts = opts.options([("search_path", s)]);
    }
    // a sleeping Neon compute needs a moment to wake up
    Ok(PgPoolOptions::new().max_connections(max).idle_timeout(Duration::from_secs(30)).acquire_timeout(Duration::from_secs(20)).connect_with(opts).await?)
}

pub async fn create_tables(pool: &PgPool) -> Result<()> {
    let mut sql = vec!["CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value BYTEA NOT NULL)".to_string()];
    for t in COLLECTIONS {
        sql.push(format!("CREATE TABLE IF NOT EXISTS {t} (id TEXT PRIMARY KEY, data BYTEA NOT NULL, updated_at BIGINT NOT NULL, seq BIGSERIAL)"));
    }
    sql.extend(
        [
            "CREATE TABLE IF NOT EXISTS images (id TEXT PRIMARY KEY, data BYTEA NOT NULL, created_at BIGINT NOT NULL)",
            "CREATE TABLE IF NOT EXISTS files (id TEXT PRIMARY KEY, data BYTEA NOT NULL, meta BYTEA NOT NULL, attached INTEGER NOT NULL DEFAULT 0, created_at BIGINT NOT NULL)",
            "ALTER TABLE images ADD COLUMN IF NOT EXISTS size BIGINT NOT NULL DEFAULT 0",
            "ALTER TABLE files ADD COLUMN IF NOT EXISTS size BIGINT NOT NULL DEFAULT 0",
            "ALTER TABLE files ADD COLUMN IF NOT EXISTS owner TEXT NOT NULL DEFAULT ''",
            "CREATE INDEX IF NOT EXISTS files_owner_idx ON files (owner, created_at)",
            "ALTER TABLE images ADD COLUMN IF NOT EXISTS loc TEXT NOT NULL DEFAULT ''",
            "ALTER TABLE files ADD COLUMN IF NOT EXISTS loc TEXT NOT NULL DEFAULT ''",
        ]
        .map(String::from),
    );
    for s in sql {
        sqlx::query(&s).execute(pool).await?;
    }
    Ok(())
}
