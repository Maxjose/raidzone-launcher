use std::path::{Path, PathBuf};

use tauri::{AppHandle, Manager};

use crate::error::{AppError, AppResult};

/// Validates that a `pack_id` is a safe single-segment slug (`[a-z0-9-_]`, 1..=64 chars).
pub fn validate_pack_id(pack_id: &str) -> AppResult<()> {
    let trimmed = pack_id.trim();
    if trimmed.is_empty()
        || trimmed.len() > 64
        || trimmed != pack_id
        || trimmed.starts_with('.')
        || !trimmed
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-' || b == b'_')
    {
        return Err(AppError::msg(format!(
            "Identificador de modpack no válido: '{pack_id}'."
        )));
    }
    Ok(())
}

/// Every folder the launcher writes to.
///
/// - Windows: `%LOCALAPPDATA%\com.raidzone.launcher\`
///   Portable mode: if `portable.txt` sits next to the executable, everything lives next to it instead.
/// - macOS:   `~/Library/Application Support/com.raidzone.launcher/`.
#[derive(Debug, Clone)]
pub struct DataPaths {
    pub root: PathBuf,
    pub portable: bool,
}

#[allow(dead_code)]
impl DataPaths {
    pub fn resolve(app: &AppHandle) -> AppResult<Self> {
        if let Some(root) = portable_root() {
            return Ok(Self {
                root,
                portable: true,
            });
        }
        Ok(Self {
            root: app.path().app_local_data_dir()?,
            portable: false,
        })
    }

    pub fn instances_root(&self) -> PathBuf {
        self.root.join("instances")
    }

    /// Root folder of a specific modpack instance (holds `mmc-pack.json`, `natives/`, `.raidzone/`).
    pub fn instance_dir(&self, pack_id: &str) -> PathBuf {
        self.instances_root().join(pack_id)
    }

    /// Game directory passed to Minecraft (`--gameDir`) for a specific modpack.
    pub fn minecraft_dir(&self, pack_id: &str) -> PathBuf {
        self.instance_dir(pack_id).join("minecraft")
    }

    /// Launcher bookkeeping for a specific modpack: installed manifest, manifest caches and ETags.
    pub fn state_dir(&self, pack_id: &str) -> PathBuf {
        self.instance_dir(pack_id).join(".raidzone")
    }

    /// Shared Java runtimes downloaded by the launcher (java-17, java-21).
    pub fn runtime_dir(&self) -> PathBuf {
        self.root.join("runtime")
    }

    /// Shared Minecraft libraries and assets across all modpacks.
    pub fn libraries_dir(&self) -> PathBuf {
        self.root.join("libraries")
    }

    pub fn assets_dir(&self) -> PathBuf {
        self.root.join("assets")
    }

    /// Cached copies of `<CDN>/meta/v1/`.
    pub fn meta_cache_dir(&self) -> PathBuf {
        self.root.join("cache").join("meta")
    }

    /// Cached copy of `<CDN>/catalog.json` + ETag.
    pub fn catalog_cache_dir(&self) -> PathBuf {
        self.root.join("cache").join("catalog")
    }

    pub fn settings_file(&self) -> PathBuf {
        self.root.join("settings.json")
    }

    /// Creates the base folders that must exist from the first start.
    pub fn ensure(&self) -> AppResult<()> {
        std::fs::create_dir_all(&self.root)?;
        std::fs::create_dir_all(self.instances_root())?;
        Ok(())
    }

    /// Ensures the directories for a specific modpack exist.
    pub fn ensure_instance(&self, pack_id: &str) -> AppResult<()> {
        validate_pack_id(pack_id)?;
        std::fs::create_dir_all(self.minecraft_dir(pack_id))?;
        std::fs::create_dir_all(self.state_dir(pack_id))?;
        Ok(())
    }
}

#[cfg(target_os = "windows")]
fn portable_root() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    let dir = exe.parent()?;
    is_portable_dir(dir).then(|| dir.to_path_buf())
}

// On macOS the executable lives inside the .app bundle, which must stay read-only: no portable mode.
#[cfg(not(target_os = "windows"))]
fn portable_root() -> Option<PathBuf> {
    None
}

#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
fn is_portable_dir(dir: &Path) -> bool {
    dir.join("portable.txt").is_file()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample() -> DataPaths {
        DataPaths {
            root: PathBuf::from("root"),
            portable: false,
        }
    }

    #[test]
    fn instance_layout_is_isolated_per_pack() {
        let paths = sample();
        assert_eq!(
            paths.minecraft_dir("rz-survival"),
            PathBuf::from("root")
                .join("instances")
                .join("rz-survival")
                .join("minecraft")
        );
        assert_eq!(
            paths.state_dir("rz-survival"),
            PathBuf::from("root")
                .join("instances")
                .join("rz-survival")
                .join(".raidzone")
        );
    }

    #[test]
    fn validates_pack_ids() {
        assert!(validate_pack_id("rz-survival").is_ok());
        assert!(validate_pack_id("raidzone_v2").is_ok());
        assert!(validate_pack_id("../escape").is_err());
        assert!(validate_pack_id("UpperCase").is_err());
        assert!(validate_pack_id("").is_err());
        assert!(validate_pack_id("a/b").is_err());
    }

    #[test]
    fn portable_marker_is_detected() {
        let dir = std::env::temp_dir().join(format!("raidzone-portable-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        assert!(!is_portable_dir(&dir));
        std::fs::write(dir.join("portable.txt"), "").unwrap();
        assert!(is_portable_dir(&dir));
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
