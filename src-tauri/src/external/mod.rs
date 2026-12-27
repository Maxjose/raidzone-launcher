//! External modpack providers (Modrinth & CurseForge).
//!
//! Each provider is gated behind `brand::ENABLE_MODRINTH` / `brand::ENABLE_CURSEFORGE`
//! so either can be toggled on or off cleanly with a single boolean.

pub mod curseforge;
pub mod modrinth;

use std::collections::HashSet;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use tokio::io::AsyncWriteExt;
use tokio::sync::Semaphore;

use crate::brand::USER_AGENT;
use crate::config::write_atomic;
use crate::error::{AppError, AppResult};
use crate::paths::{validate_pack_id, DataPaths};
use crate::updater::downloader::DownloadProgress;
use crate::updater::manifest::{destination_path, PRESERVED_TOP_DIRS};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ExternalSource {
    Modrinth,
    Curseforge,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExternalSearchHit {
    pub source: ExternalSource,
    pub project_id: String,
    pub slug: String,
    pub pack_id: String,
    pub name: String,
    pub tagline: String,
    pub author: String,
    pub icon_url: Option<String>,
    pub banner_url: Option<String>,
    pub downloads: u64,
    pub categories: Vec<String>,
    pub mc_versions: Vec<String>,
    pub loaders: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExternalProjectDetail {
    pub description: String,
    pub banner_url: Option<String>,
    pub website_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExternalVersion {
    pub version_id: String,
    pub name: String,
    pub version_number: String,
    pub mc_versions: Vec<String>,
    pub loaders: Vec<String>,
    pub published_at: String,
    pub download_url: Option<String>,
    pub file_name: String,
    pub file_size: u64,
    #[serde(default)]
    pub changelog: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledExternalPack {
    pub source: ExternalSource,
    pub pack_id: String,
    pub project_id: String,
    pub slug: String,
    pub version_id: String,
    pub version_name: String,
    pub name: String,
    pub tagline: String,
    pub icon_url: Option<String>,
    #[serde(default)]
    pub banner_url: Option<String>,
    pub minecraft: String,
    pub loader: String,
    pub loader_version: String,
    #[serde(default)]
    pub managed_files: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ManualDownloadItem {
    pub project_id: u64,
    pub file_id: u64,
    pub file_name: String,
    pub website_url: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExternalInstallOutcome {
    pub installed: InstalledExternalPack,
    pub manual_downloads: Vec<ManualDownloadItem>,
}

#[derive(Debug, Clone)]
pub struct DownloadTask {
    pub rel_path: String,
    pub urls: Vec<String>,
    pub size: u64,
}

pub fn sanitize_slug(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    for c in raw.chars() {
        if c.is_ascii_alphanumeric() {
            out.push(c.to_ascii_lowercase());
        } else if (c == '-' || c == '_' || c == ' ') && !out.ends_with('-') {
            out.push('-');
        }
    }
    let trimmed = out.trim_matches('-').to_string();
    let short: String = trimmed.chars().take(48).collect();
    if short.is_empty() {
        "pack".into()
    } else {
        short
    }
}

pub fn make_external_pack_id(source: ExternalSource, slug_or_id: &str) -> String {
    let prefix = match source {
        ExternalSource::Modrinth => "mr",
        ExternalSource::Curseforge => "cf",
    };
    format!("{prefix}-{}", sanitize_slug(slug_or_id))
}

pub fn external_meta_path(paths: &DataPaths, pack_id: &str) -> PathBuf {
    paths.state_dir(pack_id).join("external-meta.json")
}

pub fn read_external_meta(paths: &DataPaths, pack_id: &str) -> Option<InstalledExternalPack> {
    let bytes = std::fs::read(external_meta_path(paths, pack_id)).ok()?;
    serde_json::from_slice(&bytes).ok()
}

pub fn list_installed_external_packs(paths: &DataPaths) -> Vec<InstalledExternalPack> {
    let root = paths.instances_root();
    let Ok(entries) = std::fs::read_dir(&root) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for entry in entries.flatten() {
        let Ok(ft) = entry.file_type() else { continue };
        if !ft.is_dir() {
            continue;
        }
        let Some(name) = entry.file_name().to_str().map(|s| s.to_string()) else {
            continue;
        };
        if validate_pack_id(&name).is_err() {
            continue;
        }
        if let Some(meta) = read_external_meta(paths, &name) {
            if paths.instance_dir(&name).join("mmc-pack.json").is_file() {
                out.push(meta);
            }
        }
    }
    out.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    out
}

pub fn is_safe_external_rel_path(rel: &str) -> bool {
    let normalized = rel.replace('\\', "/");
    if normalized.is_empty() || normalized.starts_with('/') || normalized.contains(':') {
        return false;
    }
    let parts: Vec<&str> = normalized.split('/').collect();
    if parts.iter().any(|p| p.is_empty() || *p == "." || *p == "..") {
        return false;
    }
    let top = parts[0].to_lowercase();
    !PRESERVED_TOP_DIRS.contains(&top.as_str())
}

pub fn build_mmc_pack_json(
    mc_version: &str,
    loader: &str,
    loader_version: &str,
) -> serde_json::Value {
    let mut components = vec![serde_json::json!({
        "important": true,
        "uid": "net.minecraft",
        "version": mc_version
    })];
    let uid = match loader.to_lowercase().as_str() {
        "neoforge" => Some("net.neoforged"),
        "forge" => Some("net.minecraftforge"),
        "fabric" | "fabric-loader" => Some("net.fabricmc.fabric-loader"),
        _ => None,
    };
    if let Some(u) = uid {
        if !loader_version.trim().is_empty() {
            components.push(serde_json::json!({
                "uid": u,
                "version": loader_version
            }));
        }
    }
    serde_json::json!({
        "formatVersion": 1,
        "components": components
    })
}

/// Removes managed files from a previous version of an external pack that are no longer in the new version.
pub fn cleanup_obsolete_external_files(
    paths: &DataPaths,
    pack_id: &str,
    previous_files: &[String],
    next_files: &HashSet<String>,
) {
    let mc_dir = paths.minecraft_dir(pack_id);
    for old in previous_files {
        if is_safe_external_rel_path(old) && !next_files.contains(&old.to_lowercase()) {
            let target = destination_path(&mc_dir, old);
            if target.is_file() {
                let _ = std::fs::remove_file(&target);
            }
        }
    }
}

/// Extracts files inside `prefix` (e.g. `"overrides/"` or `"client-overrides/"`) from a zip archive
/// into `mc_dir`, returning the list of relative paths extracted.
pub fn extract_zip_overrides(
    archive_bytes: &[u8],
    prefixes: &[&str],
    mc_dir: &Path,
) -> AppResult<Vec<String>> {
    let cursor = std::io::Cursor::new(archive_bytes);
    let mut zip = zip::ZipArchive::new(cursor)
        .map_err(|e| AppError::msg(format!("El archivo ZIP del modpack no es válido: {e}")))?;

    let mut extracted = Vec::new();
    for i in 0..zip.len() {
        let mut file = zip
            .by_index(i)
            .map_err(|e| AppError::msg(format!("Error leyendo entrada ZIP: {e}")))?;
        if file.is_dir() {
            continue;
        }
        let raw_name = file.name().replace('\\', "/");
        let matched_rel = prefixes.iter().find_map(|pfx| raw_name.strip_prefix(pfx));
        let Some(rel) = matched_rel else { continue };
        if !is_safe_external_rel_path(rel) {
            continue;
        }
        let target = destination_path(mc_dir, rel);
        if let Some(parent) = target.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let mut buf = Vec::with_capacity(file.size().min(16 * 1024 * 1024) as usize);
        file.read_to_end(&mut buf)?;
        write_atomic(&target, &buf)?;
        extracted.push(rel.to_string());
    }
    Ok(extracted)
}

/// Downloads a batch of external mod files in parallel (up to 12 concurrent connections).
pub async fn download_external_files<F>(
    pack_id: &str,
    mc_dir: &Path,
    tasks: Vec<DownloadTask>,
    on_progress: F,
) -> AppResult<()>
where
    F: Fn(DownloadProgress) + Send + Sync + 'static,
{
    let total_files = tasks.len();
    let total_bytes: u64 = tasks.iter().map(|t| t.size).sum();
    let completed_bytes = Arc::new(AtomicU64::new(0));
    let completed_files = Arc::new(AtomicUsize::new(0));
    let on_progress = Arc::new(on_progress);
    let pack_owned = pack_id.to_string();

    on_progress(DownloadProgress {
        pack_id: pack_owned.clone(),
        completed_bytes: 0,
        total_bytes,
        completed_files: 0,
        total_files,
        speed_bps: 0,
    });

    if tasks.is_empty() {
        return Ok(());
    }

    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(15))
        .read_timeout(Duration::from_secs(45))
        .user_agent(USER_AGENT)
        .build()
        .map_err(|e| AppError::msg(format!("Error creando cliente HTTP: {e}")))?;

    let started = Instant::now();
    let done_flag = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let ticker_done = Arc::clone(&done_flag);
    let ticker_bytes = Arc::clone(&completed_bytes);
    let ticker_files = Arc::clone(&completed_files);
    let ticker_cb = Arc::clone(&on_progress);
    let ticker_pack = pack_owned.clone();
    let ticker = tokio::spawn(async move {
        let mut interval = tokio::time::interval(Duration::from_millis(140));
        while !ticker_done.load(Ordering::Relaxed) {
            interval.tick().await;
            let done = ticker_bytes.load(Ordering::Relaxed);
            let elapsed = started.elapsed().as_secs_f64().max(0.1);
            ticker_cb(DownloadProgress {
                pack_id: ticker_pack.clone(),
                completed_bytes: if total_bytes > 0 { done.min(total_bytes) } else { done },
                total_bytes: total_bytes.max(done),
                completed_files: ticker_files.load(Ordering::Relaxed),
                total_files,
                speed_bps: (done as f64 / elapsed) as u64,
            });
        }
    });

    let sem = Arc::new(Semaphore::new(12));
    let mc_dir = Arc::new(mc_dir.to_path_buf());
    let first_error = Arc::new(tokio::sync::Mutex::new(None::<AppError>));

    let mut handles = Vec::with_capacity(tasks.len());
    for task in tasks {
        let sem = Arc::clone(&sem);
        let client = client.clone();
        let mc_dir = Arc::clone(&mc_dir);
        let bytes_counter = Arc::clone(&completed_bytes);
        let files_counter = Arc::clone(&completed_files);
        let first_error = Arc::clone(&first_error);

        handles.push(tokio::spawn(async move {
            let _permit = match sem.acquire_owned().await {
                Ok(p) => p,
                Err(_) => return,
            };
            if first_error.lock().await.is_some() {
                return;
            }
            let target = destination_path(&mc_dir, &task.rel_path);
            if let Some(parent) = target.parent() {
                if let Err(e) = tokio::fs::create_dir_all(parent).await {
                    let mut g = first_error.lock().await;
                    if g.is_none() {
                        *g = Some(AppError::Io(e));
                    }
                    return;
                }
            }

            let mut last_err = String::from("Sin URLs de descarga disponibles.");
            let mut ok = false;
            for url in &task.urls {
                let tmp_path = {
                    let mut os = target.as_os_str().to_owned();
                    os.push(".ext.tmp");
                    PathBuf::from(os)
                };
                let mut recvd = 0u64;
                let res: AppResult<()> = async {
                    let resp = client
                        .get(url)
                        .send()
                        .await
                        .map_err(|e| AppError::msg(format!("Error descargando {}: {e}", task.rel_path)))?;
                    if !resp.status().is_success() {
                        return Err(AppError::msg(format!(
                            "HTTP {} descargando {}",
                            resp.status().as_u16(),
                            task.rel_path
                        )));
                    }
                    let mut f = tokio::fs::File::create(&tmp_path).await?;
                    let mut stream = resp.bytes_stream();
                    while let Some(chunk) = stream.next().await {
                        let data = chunk.map_err(|e| AppError::msg(format!("Error de red: {e}")))?;
                        f.write_all(&data).await?;
                        let len = data.len() as u64;
                        recvd += len;
                        bytes_counter.fetch_add(len, Ordering::Relaxed);
                    }
                    f.flush().await?;
                    drop(f);
                    if let Err(e) = tokio::fs::rename(&tmp_path, &target).await {
                        let _ = tokio::fs::remove_file(&target).await;
                        tokio::fs::rename(&tmp_path, &target)
                            .await
                            .map_err(|_| AppError::Io(e))?;
                    }
                    Ok(())
                }
                .await;

                match res {
                    Ok(()) => {
                        ok = true;
                        break;
                    }
                    Err(e) => {
                        let _ = tokio::fs::remove_file(&tmp_path).await;
                        if recvd > 0 {
                            bytes_counter.fetch_sub(recvd, Ordering::Relaxed);
                        }
                        last_err = e.to_string();
                    }
                }
            }

            if ok {
                files_counter.fetch_add(1, Ordering::Relaxed);
            } else {
                let mut g = first_error.lock().await;
                if g.is_none() {
                    *g = Some(AppError::msg(last_err));
                }
            }
        }));
    }

    for h in handles {
        let _ = h.await;
    }

    done_flag.store(true, Ordering::Relaxed);
    let _ = ticker.await;

    if let Some(err) = first_error.lock().await.take() {
        return Err(err);
    }

    let final_bytes = completed_bytes.load(Ordering::Relaxed);
    on_progress(DownloadProgress {
        pack_id: pack_owned,
        completed_bytes: final_bytes.max(total_bytes),
        total_bytes: final_bytes.max(total_bytes),
        completed_files: total_files,
        total_files,
        speed_bps: 0,
    });
    Ok(())
}

pub fn finalize_external_install(
    paths: &DataPaths,
    meta: &InstalledExternalPack,
    mmc_pack: &serde_json::Value,
) -> AppResult<()> {
    paths.ensure_instance(&meta.pack_id)?;
    let mmc_bytes = serde_json::to_vec_pretty(mmc_pack)?;
    write_atomic(&paths.instance_dir(&meta.pack_id).join("mmc-pack.json"), &mmc_bytes)?;

    let ext_bytes = serde_json::to_vec_pretty(meta)?;
    write_atomic(&external_meta_path(paths, &meta.pack_id), &ext_bytes)?;

    // Also write a minimal installed-manifest.json so `is_instance_installed` recognizes this instance.
    let marker = serde_json::json!({
        "version": meta.version_name,
        "channel": null,
        "files": []
    });
    write_atomic(
        &paths.state_dir(&meta.pack_id).join("installed-manifest.json"),
        &serde_json::to_vec_pretty(&marker)?,
    )?;
    Ok(())
}
