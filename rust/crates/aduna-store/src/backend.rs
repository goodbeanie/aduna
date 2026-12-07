use std::path::{Path, PathBuf};

use crate::error::{Result, StoreError};

/// Where the sealed bytes of a row with an empty `data` column live.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Loc {
    /// The R2 bucket.
    R2,
    /// The VM's disk, for free people once the R2 pool is full.
    Vm,
    /// The posts folder (POSTS_STORAGE_DIR).
    Posts,
}

impl Loc {
    pub fn as_str(self) -> &'static str {
        match self {
            Loc::R2 => "",
            Loc::Vm => "vm",
            Loc::Posts => "posts",
        }
    }

    pub fn parse(s: &str) -> Loc {
        match s {
            "vm" => Loc::Vm,
            "posts" => Loc::Posts,
            _ => Loc::R2,
        }
    }
}

/// Keys look like `images/<32 hex>` or `files/<32 hex>`; anything else never touches the disk.
fn valid_key(key: &str, images_only: bool) -> bool {
    let Some((kind, id)) = key.split_once('/') else { return false };
    let kind_ok = kind == "images" || (!images_only && kind == "files");
    kind_ok && id.len() == 32 && id.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

/// A folder of sealed objects.
pub struct DiskBackend {
    root: PathBuf,
    images_only: bool,
}

impl DiskBackend {
    pub fn open(root: &Path, images_only: bool) -> Result<Self> {
        let root = std::path::absolute(root)?;
        std::fs::create_dir_all(root.join("images"))?;
        if !images_only {
            std::fs::create_dir_all(root.join("files"))?;
        }
        Ok(Self { root, images_only })
    }

    fn at(&self, key: &str) -> Result<PathBuf> {
        if valid_key(key, self.images_only) {
            Ok(self.root.join(key))
        } else {
            Err(StoreError::BadKey)
        }
    }

    pub async fn put(&self, key: &str, bytes: &[u8]) -> Result<()> {
        let file = self.at(key)?;
        let tmp = file.with_extension("tmp");
        tokio::fs::write(&tmp, bytes).await?;
        tokio::fs::rename(&tmp, &file).await?;
        Ok(())
    }

    pub async fn get(&self, key: &str) -> Result<Option<Vec<u8>>> {
        match tokio::fs::read(self.at(key)?).await {
            Ok(b) => Ok(Some(b)),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
            Err(e) => Err(e.into()),
        }
    }

    pub async fn del(&self, key: &str) -> Result<()> {
        match tokio::fs::remove_file(self.at(key)?).await {
            Ok(()) => Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(e) => Err(e.into()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keys_are_checked() {
        let id = "0123456789abcdef0123456789abcdef";
        assert!(valid_key(&format!("images/{id}"), true));
        assert!(!valid_key(&format!("files/{id}"), true));
        assert!(valid_key(&format!("files/{id}"), false));
        assert!(!valid_key("images/../../etc/passwd", false));
        assert!(!valid_key(&format!("images/{}", id.to_uppercase()), false));
        assert!(!valid_key("images/abc", false));
    }

    #[test]
    fn loc_round_trips() {
        for l in [Loc::R2, Loc::Vm, Loc::Posts] {
            assert_eq!(Loc::parse(l.as_str()), l);
        }
    }
}
