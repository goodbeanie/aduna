use std::path::Path;

use aes_gcm::aead::rand_core::RngCore;
use aes_gcm::aead::{Aead, KeyInit, OsRng, Payload};
use aes_gcm::{Aes256Gcm, Nonce};

use crate::error::{Result, StoreError};

const IV: usize = 12;
const TAG: usize = 16;

/// Bytes added to every sealed value (iv + auth tag).
pub const OVERHEAD: usize = IV + TAG;

/// AES-256-GCM in the layout the Node server writes: iv (12) | auth tag (16) | ciphertext.
/// The table and id go in as AAD, so a ciphertext copied onto another row fails to open.
#[derive(Clone)]
pub struct Sealer {
    cipher: Aes256Gcm,
}

impl Sealer {
    pub fn new(key: &[u8; 32]) -> Self {
        Self { cipher: Aes256Gcm::new(key.into()) }
    }

    pub fn seal(&self, plain: &[u8], aad: &str) -> Vec<u8> {
        let mut iv = [0u8; IV];
        OsRng.fill_bytes(&mut iv);
        self.seal_with_iv(plain, aad, &iv)
    }

    fn seal_with_iv(&self, plain: &[u8], aad: &str, iv: &[u8; IV]) -> Vec<u8> {
        let out = self
            .cipher
            .encrypt(Nonce::from_slice(iv), Payload { msg: plain, aad: aad.as_bytes() })
            .expect("AES-GCM encryption does not fail for in-memory input");
        let (ct, tag) = out.split_at(out.len() - TAG);
        let mut blob = Vec::with_capacity(IV + TAG + ct.len());
        blob.extend_from_slice(iv);
        blob.extend_from_slice(tag);
        blob.extend_from_slice(ct);
        blob
    }

    pub fn open_raw(&self, blob: &[u8], aad: &str) -> Result<Vec<u8>> {
        if blob.len() < IV + TAG {
            return Err(StoreError::Open);
        }
        let (iv, rest) = blob.split_at(IV);
        let (tag, ct) = rest.split_at(TAG);
        let mut joined = Vec::with_capacity(ct.len() + TAG);
        joined.extend_from_slice(ct);
        joined.extend_from_slice(tag);
        self.cipher
            .decrypt(Nonce::from_slice(iv), Payload { msg: &joined, aad: aad.as_bytes() })
            .map_err(|_| StoreError::Open)
    }

    pub fn open(&self, blob: &[u8], aad: &str) -> Result<String> {
        String::from_utf8(self.open_raw(blob, aad)?).map_err(|_| StoreError::Open)
    }
}

/// The master key: DB_ENCRYPTION_KEY (64 hex characters) wins. Outside production a development
/// key is kept in `<data_dir>/db.key`, the same file the Node server uses.
pub fn master_key(env_key: Option<&str>, production: bool, data_dir: &Path) -> Result<[u8; 32]> {
    if let Some(k) = env_key.filter(|k| !k.is_empty()) {
        return parse_hex_key(k).ok_or_else(|| StoreError::Config("DB_ENCRYPTION_KEY must be 64 hex characters (32 bytes).".into()));
    }
    if production {
        return Err(StoreError::Config("DB_ENCRYPTION_KEY is not set. In production it is required.".into()));
    }
    let file = data_dir.join("db.key");
    if let Ok(text) = std::fs::read_to_string(&file) {
        if let Some(k) = parse_hex_key(text.trim()) {
            return Ok(k);
        }
    }
    std::fs::create_dir_all(data_dir)?;
    let mut key = [0u8; 32];
    OsRng.fill_bytes(&mut key);
    std::fs::write(&file, hex::encode(key))?;
    tracing::info!("DB_ENCRYPTION_KEY not set: created a development key at {}", file.display());
    Ok(key)
}

fn parse_hex_key(s: &str) -> Option<[u8; 32]> {
    if s.len() != 64 {
        return None;
    }
    hex::decode(s).ok()?.try_into().ok()
}

pub fn random_hex(bytes: usize) -> String {
    let mut b = vec![0u8; bytes];
    OsRng.fill_bytes(&mut b);
    hex::encode(b)
}

#[cfg(test)]
mod tests {
    use super::*;

    // Sealed by Node's crypto (aes-256-gcm, key = 32 x 0x07, iv = 00..0b, aad "users:abc").
    const FROM_NODE: &str = "000102030405060708090a0b34a01fbf677375a158cf940ab242e4ef63a381157165b66b4d9092f3903408d89c";

    #[test]
    fn opens_what_node_sealed() {
        let s = Sealer::new(&[7u8; 32]);
        let blob = hex::decode(FROM_NODE).unwrap();
        assert_eq!(s.open(&blob, "users:abc").unwrap(), r#"{"hello":"world"}"#);
    }

    #[test]
    fn seals_the_same_bytes_node_does() {
        let s = Sealer::new(&[7u8; 32]);
        let iv: [u8; 12] = hex::decode("000102030405060708090a0b").unwrap().try_into().unwrap();
        let blob = s.seal_with_iv(br#"{"hello":"world"}"#, "users:abc", &iv);
        assert_eq!(hex::encode(blob), FROM_NODE);
    }

    #[test]
    fn another_row_does_not_open() {
        let s = Sealer::new(&[7u8; 32]);
        let blob = s.seal(b"x", "users:abc");
        assert!(s.open(&blob, "users:other").is_err());
    }

    #[test]
    fn short_blob_is_refused() {
        let s = Sealer::new(&[7u8; 32]);
        assert!(s.open_raw(&[0u8; 10], "x").is_err());
    }
}
