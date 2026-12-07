#[derive(Debug, thiserror::Error)]
pub enum StoreError {
    #[error("{0}")]
    Config(String),
    #[error("Cannot decrypt the database: DB_ENCRYPTION_KEY is wrong, or it is not the key this database was created with.")]
    WrongKey,
    #[error("a sealed value could not be opened")]
    Open,
    #[error("Storage is full")]
    StorageFull,
    #[error("Bad storage key")]
    BadKey,
    #[error("database: {0}")]
    Db(#[from] sqlx::Error),
    #[error("json: {0}")]
    Json(#[from] serde_json::Error),
    #[error("io: {0}")]
    Io(#[from] std::io::Error),
}

pub type Result<T> = std::result::Result<T, StoreError>;
