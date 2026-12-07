//! The record store behind Aduna: every record in memory, written to Postgres as sealed (AES-256-GCM) rows.
//! Same tables and byte layout as server/db.js, so a database made by the Node server opens as it is.

pub mod backend;
pub mod blobs;
pub mod db;
pub mod error;
pub mod index;
pub mod meta;
pub mod seal;
pub mod store;

pub use error::{Result, StoreError};
pub use store::{now_ms, Store, StoreConfig};
