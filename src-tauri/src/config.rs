use std::collections::HashMap;
use std::path::Path;

use serde::{Deserialize, Serialize};

use crate::error::AppResult;

pub const MIN_MEMORY_MB: u32 = 2048;
pub const MAX_MEMORY_MB: u32 = 32768;
const MEMORY_STEP_MB: u32 = 256;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Language {
    Es,
    En,
}

#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct PackOverride {
    /// Optional per-modpack Java heap (-Xmx) in MiB. Falls back to global `memory_mb` when None.
    pub memory_mb: Option<u32>,
    /// Optional per-modpack alpha channel toggle. Falls back to global `alpha_channel` when None.
    pub alpha_channel: Option<bool>,
}

/// Persistent launcher settings, stored as `settings.json` in the data root.
/// Unknown or missing fields fall back to their defaults, so older files keep working.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Settings {
    pub language: Language,
    /// Global maximum Java heap (-Xmx) in MiB.
    pub memory_mb: u32,
    /// Global alpha channel default.
    pub alpha_channel: bool,
    /// Identifier of the account used to play.
    pub active_account: Option<String>,
    /// Last opened modpack in the launcher UI.
    pub selected_pack_id: Option<String>,
    /// Per-modpack overrides (RAM, alpha channel).
    pub pack_overrides: HashMap<String, PackOverride>,
    /// Ordered list of modpacks pinned/favorited at the top of the left sidebar.
    pub pinned_packs: Vec<String>,
    /// Installed modpacks explicitly hidden from the left sidebar.
    pub hidden_from_rail: Vec<String>,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            language: Language::Es,
            memory_mb: 6144,
            alpha_channel: false,
            active_account: None,
            selected_pack_id: None,
            pack_overrides: HashMap::new(),
            pinned_packs: Vec::new(),
            hidden_from_rail: Vec::new(),
        }
    }
}

fn clamp_memory(mb: u32) -> u32 {
    let clamped = mb.clamp(MIN_MEMORY_MB, MAX_MEMORY_MB);
    (clamped / MEMORY_STEP_MB) * MEMORY_STEP_MB
}

impl Settings {
    /// Reads the settings file; a missing or damaged file gives the defaults (and is logged), never an error.
    pub fn load(path: &Path) -> Self {
        match std::fs::read(path) {
            Ok(bytes) => match serde_json::from_slice::<Settings>(&bytes) {
                Ok(settings) => settings.sanitized(),
                Err(error) => {
                    log::warn!("settings.json no es válido ({error}); se usan los valores por defecto");
                    Self::default()
                }
            },
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Self::default(),
            Err(error) => {
                log::warn!("No se pudo leer settings.json ({error}); se usan los valores por defecto");
                Self::default()
            }
        }
    }

    /// Writes the settings atomically: a crash mid-write never leaves a half-written file behind.
    pub fn save(&self, path: &Path) -> AppResult<()> {
        let bytes = serde_json::to_vec_pretty(self)?;
        write_atomic(path, &bytes)
    }

    /// Keeps values inside the ranges the interface offers.
    pub fn sanitized(mut self) -> Self {
        self.memory_mb = clamp_memory(self.memory_mb);
        for ov in self.pack_overrides.values_mut() {
            if let Some(m) = ov.memory_mb {
                ov.memory_mb = Some(clamp_memory(m));
            }
        }
        self
    }

    pub fn effective_memory_mb(&self, pack_id: &str) -> u32 {
        self.pack_overrides
            .get(pack_id)
            .and_then(|o| o.memory_mb)
            .map(clamp_memory)
            .unwrap_or(self.memory_mb)
    }

    pub fn effective_alpha(&self, pack_id: &str) -> bool {
        self.pack_overrides
            .get(pack_id)
            .and_then(|o| o.alpha_channel)
            .unwrap_or(self.alpha_channel)
    }
}

/// Writes `bytes` to a temporary file next to `path`, then renames it over `path`.
pub fn write_atomic(path: &Path, bytes: &[u8]) -> AppResult<()> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let mut tmp = path.as_os_str().to_owned();
    tmp.push(".tmp");
    let tmp = std::path::PathBuf::from(tmp);
    std::fs::write(&tmp, bytes)?;
    std::fs::rename(&tmp, path)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_file(name: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("raidzone-config-{}-{name}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        dir.join("settings.json")
    }

    #[test]
    fn memory_is_clamped_and_rounded() {
        let low = Settings {
            memory_mb: 100,
            ..Settings::default()
        }
        .sanitized();
        assert_eq!(low.memory_mb, MIN_MEMORY_MB);
        let high = Settings {
            memory_mb: 999_999,
            ..Settings::default()
        }
        .sanitized();
        assert_eq!(high.memory_mb, MAX_MEMORY_MB);
        let odd = Settings {
            memory_mb: 5000,
            ..Settings::default()
        }
        .sanitized();
        assert_eq!(odd.memory_mb, 4864);
    }

    #[test]
    fn save_and_load_round_trip() {
        let path = temp_file("roundtrip");
        let mut overrides = HashMap::new();
        overrides.insert(
            "rz-survival".into(),
            PackOverride {
                memory_mb: Some(8192),
                alpha_channel: Some(true),
            },
        );
        let settings = Settings {
            language: Language::En,
            memory_mb: 6144,
            alpha_channel: false,
            active_account: None,
            selected_pack_id: Some("rz-survival".into()),
            pack_overrides: overrides,
            pinned_packs: vec!["rz-survival".into()],
            hidden_from_rail: Vec::new(),
        };
        settings.save(&path).unwrap();
        let loaded = Settings::load(&path);
        assert_eq!(loaded, settings);
        assert_eq!(loaded.effective_memory_mb("rz-survival"), 8192);
        assert_eq!(loaded.effective_memory_mb("other"), 6144);
        assert!(loaded.effective_alpha("rz-survival"));
        assert!(!loaded.effective_alpha("other"));
        std::fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }

    #[test]
    fn damaged_or_partial_files_fall_back_to_defaults() {
        let path = temp_file("damaged");
        std::fs::write(&path, b"{ not json").unwrap();
        assert_eq!(Settings::load(&path), Settings::default());
        std::fs::write(&path, br#"{ "alphaChannel": true }"#).unwrap();
        let partial = Settings::load(&path);
        assert!(partial.alpha_channel);
        std::fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }
}
