use sqlx::{PgPool, Row};

use crate::error::{Result, StoreError};
use crate::seal::{random_hex, Sealer};

pub struct Vapid {
    pub public_key: String,
    pub private_key: String,
}

/// Small sealed values in the meta table. The key is part of what is authenticated, so a row cannot be swapped for another.
pub async fn get(pool: &PgPool, sealer: &Sealer, key: &str) -> Result<Option<String>> {
    let row = sqlx::query("SELECT value FROM meta WHERE key = $1").bind(key).fetch_optional(pool).await?;
    let Some(row) = row else { return Ok(None) };
    let value: Vec<u8> = row.try_get("value")?;
    Ok(sealer.open(&value, &format!("meta:{key}")).ok()) // unreadable (another key): treated as absent
}

pub async fn set(pool: &PgPool, sealer: &Sealer, key: &str, value: &str) -> Result<()> {
    sqlx::query("INSERT INTO meta (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value")
        .bind(key)
        .bind(sealer.seal(value.as_bytes(), &format!("meta:{key}")))
        .execute(pool)
        .await?;
    Ok(())
}

async fn set_if_missing(pool: &PgPool, sealer: &Sealer, key: &str, value: &str) -> Result<()> {
    sqlx::query("INSERT INTO meta (key, value) VALUES ($1, $2) ON CONFLICT (key) DO NOTHING")
        .bind(key)
        .bind(sealer.seal(value.as_bytes(), &format!("meta:{key}")))
        .execute(pool)
        .await?;
    Ok(())
}

/// Refuse to start with the wrong key instead of silently producing a broken database.
pub async fn check_key(pool: &PgPool, sealer: &Sealer) -> Result<()> {
    let row = sqlx::query("SELECT value FROM meta WHERE key = $1").bind("keycheck").fetch_optional(pool).await?;
    match row {
        Some(row) => {
            let value: Vec<u8> = row.try_get("value")?;
            match sealer.open(&value, "meta:keycheck") {
                Ok(s) if s == "aduna" => Ok(()),
                _ => Err(StoreError::WrongKey),
            }
        }
        None => set_if_missing(pool, sealer, "keycheck", "aduna").await,
    }
}

/// JWT_SECRET from the environment, else one that is made once and kept (sealed) in the database.
pub async fn jwt_secret(pool: &PgPool, sealer: &Sealer, env: Option<&str>) -> Result<String> {
    if let Some(s) = env.filter(|s| !s.is_empty()) {
        return Ok(s.to_string());
    }
    if let Some(s) = get(pool, sealer, "jwtsecret").await? {
        return Ok(s);
    }
    set_if_missing(pool, sealer, "jwtsecret", &random_hex(32)).await?;
    get(pool, sealer, "jwtsecret").await?.ok_or(StoreError::Open)
}

/// Web Push keys from the environment, else the pair already kept in the database. Making a new pair comes with the push section.
pub async fn vapid(pool: &PgPool, sealer: &Sealer, env: Option<(String, String)>) -> Result<Option<Vapid>> {
    if let Some((public_key, private_key)) = env {
        return Ok(Some(Vapid { public_key, private_key }));
    }
    let Some(text) = get(pool, sealer, "vapid").await? else { return Ok(None) };
    let v: serde_json::Value = serde_json::from_str(&text)?;
    let field = |k: &str| v.get(k).and_then(|x| x.as_str()).map(String::from);
    Ok(match (field("publicKey"), field("privateKey")) {
        (Some(public_key), Some(private_key)) => Some(Vapid { public_key, private_key }),
        _ => None,
    })
}
