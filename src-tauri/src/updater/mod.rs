//! Multi-modpack updater.
//!
//! Manages independent update state per `pack_id`, reading each pack's `manifest.json`
//! (or `manifest-alpha.json`), diffing incrementally against `.raidzone/installed-manifest.json`,
//! downloading up to 16 files in parallel over HTTP/1.1 with streaming SHA-256 verification and
//! atomic writes, verifying integrity, and uninstalling instances cleanly.

pub mod downloader;
pub mod manifest;
pub mod verify;

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use serde::Serialize;
use tokio::sync::Mutex;

use crate::error::{AppError, AppResult};
use crate::paths::{validate_pack_id, DataPaths};

use self::downloader::{install_pending, DownloadProgress};
use self::manifest::{
    fetch_manifest, is_instance_installed, plan_update, read_installed_manifest, Manifest,
    ManifestFile, PRESERVED_TOP_DIRS,
};
use self::verify::{verify_all, VerifyProgress};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum PackState {
    Idle,
    Checking,
    Download,
    Update,
    Ready,
    Installing,
    Verifying,
    Failed,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PackSnapshot {
    pub pack_id: String,
    pub state: PackState,
    pub alpha_channel: bool,
    pub remote_version: Option<String>,
    pub installed_version: Option<String>,
    pub installed_channel: Option<String>,
    pub minecraft: Option<String>,
    pub loader: Option<String>,
    pub java: Option<u32>,
    pub pending_files: usize,
    pub pending_bytes: u64,
    pub total_files: usize,
    pub is_installed: bool,
    pub can_play_offline: bool,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VerifyOutcome {
    pub mismatches: usize,
    pub snapshot: PackSnapshot,
}

struct PackSlot {
    state: PackState,
    alpha_channel: bool,
    manifest: Option<Manifest>,
    manifest_bytes: Option<Vec<u8>>,
    pending: Vec<ManifestFile>,
    pending_bytes: u64,
    can_play_offline: bool,
    error: Option<String>,
    cancel_flag: Option<Arc<AtomicBool>>,
}

impl Default for PackSlot {
    fn default() -> Self {
        Self {
            state: PackState::Idle,
            alpha_channel: false,
            manifest: None,
            manifest_bytes: None,
            pending: Vec::new(),
            pending_bytes: 0,
            can_play_offline: false,
            error: None,
            cancel_flag: None,
        }
    }
}

pub struct PackManager {
    slots: Mutex<HashMap<String, PackSlot>>,
}

impl PackManager {
    pub fn new() -> Self {
        Self {
            slots: Mutex::new(HashMap::new()),
        }
    }

    pub async fn snapshot(&self, paths: &DataPaths, pack_id: &str) -> AppResult<PackSnapshot> {
        validate_pack_id(pack_id)?;
        let guard = self.slots.lock().await;
        let slot = guard.get(pack_id);
        Ok(Self::build_snapshot(pack_id, slot, paths))
    }

    fn build_snapshot(pack_id: &str, slot: Option<&PackSlot>, paths: &DataPaths) -> PackSnapshot {
        let installed_info = read_installed_manifest(paths, pack_id);
        let is_installed = is_instance_installed(paths, pack_id);
        match slot {
            Some(inner) => PackSnapshot {
                pack_id: pack_id.to_string(),
                state: inner.state,
                alpha_channel: inner.alpha_channel,
                remote_version: inner.manifest.as_ref().map(|m| m.version.clone()),
                installed_version: installed_info.as_ref().map(|i| i.version.clone()),
                installed_channel: installed_info.and_then(|i| i.channel),
                minecraft: inner.manifest.as_ref().map(|m| m.minecraft.clone()),
                loader: inner.manifest.as_ref().map(|m| m.loader_summary()),
                java: inner.manifest.as_ref().map(|m| m.java),
                pending_files: inner.pending.len(),
                pending_bytes: inner.pending_bytes,
                total_files: inner.manifest.as_ref().map(|m| m.files.len()).unwrap_or(0),
                is_installed,
                can_play_offline: inner.can_play_offline || is_installed,
                error: inner.error.clone(),
            },
            None => PackSnapshot {
                pack_id: pack_id.to_string(),
                state: if is_installed {
                    PackState::Ready
                } else {
                    PackState::Idle
                },
                alpha_channel: false,
                remote_version: None,
                installed_version: installed_info.as_ref().map(|i| i.version.clone()),
                installed_channel: installed_info.and_then(|i| i.channel),
                minecraft: None,
                loader: None,
                java: None,
                pending_files: 0,
                pending_bytes: 0,
                total_files: 0,
                is_installed,
                can_play_offline: is_installed,
                error: None,
            },
        }
    }

    pub async fn cancel(&self, pack_id: &str) {
        let guard = self.slots.lock().await;
        if let Some(slot) = guard.get(pack_id) {
            if let Some(flag) = &slot.cancel_flag {
                flag.store(true, Ordering::Relaxed);
            }
        }
    }

    pub async fn check(
        &self,
        paths: &DataPaths,
        pack_id: &str,
        manifest_url: &str,
        alpha: bool,
    ) -> AppResult<PackSnapshot> {
        validate_pack_id(pack_id)?;
        {
            let mut guard = self.slots.lock().await;
            let slot = guard.entry(pack_id.to_string()).or_default();
            if matches!(slot.state, PackState::Installing | PackState::Verifying) {
                return Ok(Self::build_snapshot(pack_id, Some(slot), paths));
            }
            slot.state = PackState::Checking;
            slot.alpha_channel = alpha;
            slot.can_play_offline = false;
            slot.error = None;
        }

        match fetch_manifest(paths, pack_id, manifest_url, alpha).await {
            Ok((manifest, bytes)) => {
                let plan = plan_update(&manifest, paths, pack_id);
                let mut guard = self.slots.lock().await;
                let slot = guard.entry(pack_id.to_string()).or_default();
                slot.pending_bytes = plan.total_bytes;
                slot.pending = plan.pending;
                slot.state = if slot.pending.is_empty() && plan.is_installed && plan.is_current {
                    PackState::Ready
                } else if plan.is_installed {
                    PackState::Update
                } else {
                    PackState::Download
                };
                log::info!(
                    "RaidZone pack check [{pack_id}]: channel={} version={} pending={} ({} bytes) state={:?}",
                    if alpha { "alpha" } else { "release" },
                    manifest.version,
                    slot.pending.len(),
                    slot.pending_bytes,
                    slot.state
                );
                slot.manifest = Some(manifest);
                slot.manifest_bytes = Some(bytes);
                slot.error = None;
                Ok(Self::build_snapshot(pack_id, Some(slot), paths))
            }
            Err(err) => {
                let mut guard = self.slots.lock().await;
                let slot = guard.entry(pack_id.to_string()).or_default();
                slot.state = PackState::Failed;
                slot.can_play_offline = is_instance_installed(paths, pack_id);
                slot.error = Some(err.to_string());
                log::warn!("RaidZone pack check [{pack_id}] failed: {err}");
                Ok(Self::build_snapshot(pack_id, Some(slot), paths))
            }
        }
    }

    pub async fn install<F>(
        &self,
        paths: &DataPaths,
        pack_id: &str,
        on_progress: F,
    ) -> AppResult<PackSnapshot>
    where
        F: Fn(DownloadProgress) + Send + Sync + 'static,
    {
        validate_pack_id(pack_id)?;
        let (manifest, manifest_bytes, pending, cancel) = {
            let mut guard = self.slots.lock().await;
            let slot = guard.entry(pack_id.to_string()).or_default();
            if !matches!(slot.state, PackState::Download | PackState::Update) {
                return Err(AppError::msg(
                    "No hay ninguna descarga o actualización pendiente para este modpack.",
                ));
            }
            let manifest = slot
                .manifest
                .clone()
                .ok_or_else(|| AppError::msg("No se ha cargado ningún manifiesto."))?;
            let bytes = slot
                .manifest_bytes
                .clone()
                .ok_or_else(|| AppError::msg("No se ha cargado ningún manifiesto."))?;
            let pending = slot.pending.clone();
            let cancel = Arc::new(AtomicBool::new(false));
            slot.state = PackState::Installing;
            slot.error = None;
            slot.cancel_flag = Some(Arc::clone(&cancel));
            (manifest, bytes, pending, cancel)
        };

        let result = install_pending(
            pack_id,
            &manifest,
            &manifest_bytes,
            pending,
            paths,
            cancel,
            on_progress,
        )
        .await;

        let mut guard = self.slots.lock().await;
        let slot = guard.entry(pack_id.to_string()).or_default();
        slot.cancel_flag = None;
        match result {
            Ok(()) => {
                slot.pending.clear();
                slot.pending_bytes = 0;
                slot.state = PackState::Ready;
                slot.error = None;
                Ok(Self::build_snapshot(pack_id, Some(slot), paths))
            }
            Err(err) => {
                slot.state = PackState::Failed;
                slot.can_play_offline = is_instance_installed(paths, pack_id);
                slot.error = Some(err.to_string());
                Err(err)
            }
        }
    }

    pub async fn verify<F>(
        &self,
        paths: &DataPaths,
        pack_id: &str,
        manifest_url: &str,
        alpha: bool,
        on_progress: F,
    ) -> AppResult<VerifyOutcome>
    where
        F: Fn(VerifyProgress) + Send + Sync + 'static,
    {
        validate_pack_id(pack_id)?;
        let check_snap = self.check(paths, pack_id, manifest_url, alpha).await?;
        if check_snap.state == PackState::Failed {
            return Err(AppError::msg(
                check_snap
                    .error
                    .unwrap_or_else(|| "No se pudo consultar el manifiesto.".into()),
            ));
        }

        let (manifest, cancel) = {
            let mut guard = self.slots.lock().await;
            let slot = guard.entry(pack_id.to_string()).or_default();
            let manifest = slot
                .manifest
                .clone()
                .ok_or_else(|| AppError::msg("No se ha cargado ningún manifiesto."))?;
            let cancel = Arc::new(AtomicBool::new(false));
            slot.state = PackState::Verifying;
            slot.error = None;
            slot.cancel_flag = Some(Arc::clone(&cancel));
            (manifest, cancel)
        };

        let res = verify_all(
            pack_id.to_string(),
            manifest.clone(),
            paths.clone(),
            cancel,
            on_progress,
        )
        .await;

        let mut guard = self.slots.lock().await;
        let slot = guard.entry(pack_id.to_string()).or_default();
        slot.cancel_flag = None;
        match res {
            Ok(bad) => {
                let mismatches = bad.len();
                let pending_bytes: u64 = bad.iter().map(|f| f.size).sum();
                let installed = read_installed_manifest(paths, pack_id);
                let current = installed
                    .as_ref()
                    .is_some_and(|i| i.version == manifest.version);
                slot.pending = bad;
                slot.pending_bytes = pending_bytes;
                slot.state = if mismatches == 0 && current && is_instance_installed(paths, pack_id) {
                    PackState::Ready
                } else {
                    PackState::Update
                };
                slot.error = None;
                let snapshot = Self::build_snapshot(pack_id, Some(slot), paths);
                Ok(VerifyOutcome {
                    mismatches,
                    snapshot,
                })
            }
            Err(err) => {
                slot.state = PackState::Failed;
                slot.error = Some(err.to_string());
                Err(err)
            }
        }
    }

    /// Removes a modpack instance from disk. When `keep_user_data` is true, user folders/files
    /// (`saves/`, `screenshots/`, `options.txt`, etc.) are preserved inside `minecraft/`.
    pub async fn uninstall(
        &self,
        paths: &DataPaths,
        pack_id: &str,
        keep_user_data: bool,
    ) -> AppResult<PackSnapshot> {
        validate_pack_id(pack_id)?;
        {
            let guard = self.slots.lock().await;
            if let Some(slot) = guard.get(pack_id) {
                if matches!(slot.state, PackState::Installing | PackState::Verifying) {
                    return Err(AppError::msg(
                        "Cancela la descarga o verificación antes de desinstalar.",
                    ));
                }
            }
        }

        let inst_dir = paths.instance_dir(pack_id);
        if inst_dir.exists() {
            if !keep_user_data {
                std::fs::remove_dir_all(&inst_dir)?;
            } else {
                let _ = std::fs::remove_file(inst_dir.join("mmc-pack.json"));
                let _ = std::fs::remove_dir_all(inst_dir.join("natives"));
                let _ = std::fs::remove_dir_all(paths.state_dir(pack_id));

                let mc_dir = paths.minecraft_dir(pack_id);
                if mc_dir.is_dir() {
                    for entry in std::fs::read_dir(&mc_dir)?.flatten() {
                        let name = entry.file_name().to_string_lossy().to_lowercase();
                        if PRESERVED_TOP_DIRS.contains(&name.as_str()) {
                            continue;
                        }
                        let path = entry.path();
                        if path.is_dir() {
                            let _ = std::fs::remove_dir_all(&path);
                        } else {
                            let _ = std::fs::remove_file(&path);
                        }
                    }
                }
            }
        }

        let mut guard = self.slots.lock().await;
        guard.remove(pack_id);
        Ok(Self::build_snapshot(pack_id, None, paths))
    }
}
