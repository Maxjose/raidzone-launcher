//! CurseForge API v1 integration (search, files/versions, modpack ZIP install & update).
//!
//! Requires either `brand::CURSEFORGE_API_KEY` or a proxy configured in `brand::CURSEFORGE_API_BASE`.

use std::collections::{HashMap, HashSet};
use std::io::Read;
use std::time::Duration;

use serde::Deserialize;

use crate::brand::{CURSEFORGE_API_BASE, CURSEFORGE_API_KEY, ENABLE_CURSEFORGE, USER_AGENT};
use crate::error::{AppError, AppResult};
use crate::paths::DataPaths;
use crate::updater::downloader::DownloadProgress;

use super::{
    build_mmc_pack_json, cleanup_obsolete_external_files, download_external_files,
    extract_zip_overrides, finalize_external_install, is_safe_external_rel_path,
    make_external_pack_id, read_external_meta, DownloadTask, ExternalInstallOutcome,
    ExternalProjectDetail, ExternalSearchHit, ExternalSource, ExternalVersion,
    InstalledExternalPack, ManualDownloadItem,
};

const MINECRAFT_GAME_ID: u32 = 432;
const MODPACKS_CLASS_ID: u32 = 4471;

pub fn is_configured() -> bool {
    ENABLE_CURSEFORGE
        && (!CURSEFORGE_API_KEY.trim().is_empty()
            || !CURSEFORGE_API_BASE.starts_with("https://api.curseforge.com"))
}

fn ensure_ready() -> AppResult<()> {
    if !ENABLE_CURSEFORGE {
        return Err(AppError::msg("La integración con CurseForge está desactivada."));
    }
    if !is_configured() {
        return Err(AppError::msg(
            "CurseForge requiere configurar una API Key gratuita (console.curseforge.com) o un proxy en brand.rs.",
        ));
    }
    Ok(())
}

fn http_client() -> AppResult<reqwest::Client> {
    let mut headers = reqwest::header::HeaderMap::new();
    headers.insert(
        reqwest::header::ACCEPT,
        reqwest::header::HeaderValue::from_static("application/json"),
    );
    if !CURSEFORGE_API_KEY.trim().is_empty() {
        if let Ok(val) = reqwest::header::HeaderValue::from_str(CURSEFORGE_API_KEY.trim()) {
            headers.insert("x-api-key", val);
        }
    }
    reqwest::Client::builder()
        .timeout(Duration::from_secs(25))
        .default_headers(headers)
        .user_agent(USER_AGENT)
        .build()
        .map_err(|e| AppError::msg(format!("Error HTTP CurseForge: {e}")))
}

#[derive(Deserialize)]
struct CfEnvelope<T> {
    data: T,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CfMod {
    id: u64,
    name: String,
    slug: String,
    summary: String,
    #[serde(default)]
    download_count: u64,
    #[serde(default)]
    logo: Option<CfLogo>,
    #[serde(default)]
    screenshots: Vec<CfScreenshot>,
    #[serde(default)]
    links: Option<CfLinks>,
    #[serde(default)]
    authors: Vec<CfAuthor>,
    #[serde(default)]
    categories: Vec<CfCategory>,
    #[serde(default)]
    latest_files_indexes: Vec<CfFileIndex>,
}

#[derive(Deserialize)]
struct CfLogo {
    #[serde(default)]
    url: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CfScreenshot {
    #[serde(default)]
    thumbnail_url: Option<String>,
    #[serde(default)]
    url: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CfLinks {
    #[serde(default)]
    website_url: Option<String>,
}

#[derive(Deserialize)]
struct CfAuthor {
    name: String,
}

#[derive(Deserialize)]
struct CfCategory {
    name: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CfFileIndex {
    #[serde(default)]
    game_version: String,
    #[serde(default)]
    mod_loader: Option<u32>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CfFile {
    id: u64,
    mod_id: u64,
    display_name: String,
    file_name: String,
    #[serde(default)]
    file_date: String,
    #[serde(default)]
    file_length: u64,
    #[serde(default)]
    download_url: Option<String>,
    #[serde(default)]
    game_versions: Vec<String>,
}

#[derive(Deserialize)]
struct CfPackManifest {
    minecraft: CfPackMinecraft,
    #[serde(default = "default_overrides")]
    overrides: String,
    #[serde(default)]
    files: Vec<CfPackFileEntry>,
}

fn default_overrides() -> String {
    "overrides".into()
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CfPackMinecraft {
    version: String,
    #[serde(default)]
    mod_loaders: Vec<CfModLoader>,
}

#[derive(Deserialize)]
struct CfModLoader {
    id: String,
    #[serde(default)]
    primary: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CfPackFileEntry {
    #[serde(rename = "projectID")]
    project_id: u64,
    #[serde(rename = "fileID")]
    file_id: u64,
    #[serde(default = "default_true")]
    required: bool,
}

fn default_true() -> bool {
    true
}

fn loader_type_from_id(id: Option<u32>) -> Option<&'static str> {
    match id {
        Some(1) => Some("forge"),
        Some(4) => Some("fabric"),
        Some(6) => Some("neoforge"),
        _ => None,
    }
}

fn loader_filter_code(loader: &str) -> Option<&'static str> {
    match loader.to_lowercase().as_str() {
        "forge" => Some("1"),
        "fabric" => Some("4"),
        "neoforge" => Some("6"),
        _ => None,
    }
}

pub async fn search(
    query: &str,
    mc_version: Option<&str>,
    loader: Option<&str>,
    offset: u32,
    limit: u32,
) -> AppResult<Vec<ExternalSearchHit>> {
    ensure_ready()?;
    let client = http_client()?;

    let mut params: Vec<(&str, String)> = vec![
        ("gameId", MINECRAFT_GAME_ID.to_string()),
        ("classId", MODPACKS_CLASS_ID.to_string()),
        ("sortField", "2".into()), // Popularity
        ("sortOrder", "desc".into()),
        ("index", offset.to_string()),
        ("pageSize", limit.min(30).to_string()),
    ];
    if !query.trim().is_empty() {
        params.push(("searchFilter", query.trim().to_string()));
    }
    if let Some(mc) = mc_version.map(str::trim).filter(|s| !s.is_empty()) {
        params.push(("gameVersion", mc.to_string()));
    }
    if let Some(ld) = loader.and_then(loader_filter_code) {
        params.push(("modLoaderType", ld.to_string()));
    }

    let resp = client
        .get(format!("{CURSEFORGE_API_BASE}/mods/search"))
        .query(&params)
        .send()
        .await
        .map_err(|e| AppError::msg(format!("No se pudo consultar CurseForge: {e}")))?;

    if !resp.status().is_success() {
        return Err(AppError::msg(format!(
            "CurseForge devolvió HTTP {}.",
            resp.status().as_u16()
        )));
    }

    let env: CfEnvelope<Vec<CfMod>> = resp
        .json()
        .await
        .map_err(|e| AppError::msg(format!("Respuesta inválida de CurseForge: {e}")))?;

    Ok(env
        .data
        .into_iter()
        .map(|m| {
            let mc_versions: Vec<String> = m
                .latest_files_indexes
                .iter()
                .map(|i| i.game_version.clone())
                .filter(|s| !s.is_empty())
                .collect::<HashSet<_>>()
                .into_iter()
                .collect();
            let loaders: Vec<String> = m
                .latest_files_indexes
                .iter()
                .filter_map(|i| loader_type_from_id(i.mod_loader).map(ToString::to_string))
                .collect::<HashSet<_>>()
                .into_iter()
                .collect();
            let pack_id = make_external_pack_id(ExternalSource::Curseforge, &m.slug);
            let banner_url = m
                .screenshots
                .into_iter()
                .find_map(|s| s.url.or(s.thumbnail_url))
                .filter(|s| !s.trim().is_empty());
            ExternalSearchHit {
                source: ExternalSource::Curseforge,
                project_id: m.id.to_string(),
                slug: m.slug,
                pack_id,
                name: m.name,
                tagline: m.summary,
                author: m
                    .authors
                    .first()
                    .map(|a| a.name.clone())
                    .unwrap_or_default(),
                icon_url: m.logo.and_then(|l| l.url),
                banner_url,
                downloads: m.download_count,
                categories: m.categories.into_iter().map(|c| c.name).collect(),
                mc_versions,
                loaders,
            }
        })
        .collect())
}

pub async fn list_versions(project_id: &str) -> AppResult<Vec<ExternalVersion>> {
    ensure_ready()?;
    let client = http_client()?;
    let resp = client
        .get(format!("{CURSEFORGE_API_BASE}/mods/{project_id}/files"))
        .query(&[("pageSize", "25")])
        .send()
        .await
        .map_err(|e| AppError::msg(format!("No se pudieron listar versiones de CurseForge: {e}")))?;

    if !resp.status().is_success() {
        return Err(AppError::msg(format!(
            "CurseForge devolvió HTTP {} al listar archivos.",
            resp.status().as_u16()
        )));
    }

    let env: CfEnvelope<Vec<CfFile>> = resp.json().await?;
    let known_loaders = ["forge", "neoforge", "fabric", "quilt"];
    Ok(env
        .data
        .into_iter()
        .map(|f| {
            let mut loaders = Vec::new();
            let mut mc_versions = Vec::new();
            for gv in f.game_versions {
                if known_loaders.contains(&gv.to_lowercase().as_str()) {
                    loaders.push(gv.to_lowercase());
                } else {
                    mc_versions.push(gv);
                }
            }
            ExternalVersion {
                version_id: f.id.to_string(),
                name: f.display_name.clone(),
                version_number: f.display_name,
                mc_versions,
                loaders,
                published_at: f.file_date.chars().take(10).collect(),
                download_url: f.download_url,
                file_name: f.file_name,
                file_size: f.file_length,
                changelog: None,
            }
        })
        .collect())
}

pub async fn get_project_detail(project_id: &str) -> AppResult<ExternalProjectDetail> {
    ensure_ready()?;
    let client = http_client()?;
    let mod_resp = client
        .get(format!("{CURSEFORGE_API_BASE}/mods/{project_id}"))
        .send()
        .await
        .map_err(|e| AppError::msg(format!("No se pudo consultar el detalle en CurseForge: {e}")))?;
    if !mod_resp.status().is_success() {
        return Err(AppError::msg(format!(
            "CurseForge devolvió HTTP {} al obtener el modpack.",
            mod_resp.status().as_u16()
        )));
    }
    let env: CfEnvelope<CfMod> = mod_resp.json().await?;
    let m = env.data;
    let banner_url = m
        .screenshots
        .into_iter()
        .find_map(|s| s.url.or(s.thumbnail_url))
        .filter(|s| !s.trim().is_empty());
    let website_url = m
        .links
        .and_then(|l| l.website_url)
        .or_else(|| Some(format!("https://www.curseforge.com/minecraft/modpacks/{}", m.slug)));

    // Try fetching full HTML description and strip tags to clean plain text
    let mut description = m.summary;
    if let Ok(desc_resp) = client
        .get(format!("{CURSEFORGE_API_BASE}/mods/{project_id}/description"))
        .send()
        .await
    {
        if desc_resp.status().is_success() {
            if let Ok(desc_env) = desc_resp.json::<CfEnvelope<String>>().await {
                let stripped = strip_html_to_text(&desc_env.data);
                if !stripped.trim().is_empty() {
                    description = stripped;
                }
            }
        }
    }

    Ok(ExternalProjectDetail {
        description,
        banner_url,
        website_url,
    })
}

fn strip_html_to_text(html: &str) -> String {
    let mut out = String::with_capacity(html.len().min(8192));
    let mut in_tag = false;
    let mut tag_buf = String::new();
    for ch in html.chars() {
        if ch == '<' {
            in_tag = true;
            tag_buf.clear();
        } else if ch == '>' {
            in_tag = false;
            let t = tag_buf.trim().to_lowercase();
            if t.starts_with("br")
                || t.starts_with("/p")
                || t.starts_with("/div")
                || t.starts_with("/h")
                || t.starts_with("/li")
            {
                if !out.ends_with('\n') {
                    out.push('\n');
                }
            } else if t.starts_with("li") {
                if !out.ends_with('\n') && !out.is_empty() {
                    out.push('\n');
                }
                out.push_str("• ");
            }
        } else if in_tag {
            if tag_buf.len() < 16 {
                tag_buf.push(ch);
            }
        } else {
            out.push(ch);
        }
    }
    let decoded = out
        .replace("&nbsp;", " ")
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'");
    let lines: Vec<&str> = decoded
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .take(60)
        .collect();
    lines.join("\n\n")
}

pub async fn install_version<F>(
    paths: &DataPaths,
    project_id: &str,
    slug: &str,
    file_id: &str,
    name: &str,
    tagline: &str,
    icon_url: Option<String>,
    banner_url: Option<String>,
    on_progress: F,
) -> AppResult<ExternalInstallOutcome>
where
    F: Fn(DownloadProgress) + Send + Sync + 'static,
{
    ensure_ready()?;
    let client = http_client()?;
    let pack_id = make_external_pack_id(ExternalSource::Curseforge, slug);
    paths.ensure_instance(&pack_id)?;

    let file_resp = client
        .get(format!("{CURSEFORGE_API_BASE}/mods/{project_id}/files/{file_id}"))
        .send()
        .await
        .map_err(|e| AppError::msg(format!("No se pudo consultar el archivo en CurseForge: {e}")))?;
    if !file_resp.status().is_success() {
        return Err(AppError::msg(format!(
            "CurseForge devolvió HTTP {} al obtener el archivo del modpack.",
            file_resp.status().as_u16()
        )));
    }
    let cf_file: CfEnvelope<CfFile> = file_resp.json().await?;
    let zip_url = cf_file.data.download_url.ok_or_else(|| {
        AppError::msg("El autor bloqueó la descarga directa de este modpack en CurseForge.")
    })?;

    let archive_bytes = client
        .get(&zip_url)
        .send()
        .await
        .map_err(|e| AppError::msg(format!("Error descargando ZIP de CurseForge: {e}")))?
        .bytes()
        .await
        .map_err(|e| AppError::msg(format!("Error leyendo ZIP de CurseForge: {e}")))?
        .to_vec();

    let manifest: CfPackManifest = {
        let mut zip = zip::ZipArchive::new(std::io::Cursor::new(&archive_bytes))
            .map_err(|e| AppError::msg(format!("El ZIP de CurseForge no es válido: {e}")))?;
        let mut mf = zip
            .by_name("manifest.json")
            .map_err(|_| AppError::msg("El ZIP de CurseForge no contiene manifest.json."))?;
        let mut raw = String::new();
        mf.read_to_string(&mut raw)?;
        serde_json::from_str(&raw)
            .map_err(|e| AppError::msg(format!("manifest.json de CurseForge inválido: {e}")))?
    };

    let primary_loader = manifest
        .minecraft
        .mod_loaders
        .iter()
        .find(|l| l.primary)
        .or_else(|| manifest.minecraft.mod_loaders.first());

    let (loader_name, loader_version) = match primary_loader {
        Some(l) if l.id.starts_with("neoforge-") => (
            "neoforge".to_string(),
            l.id.trim_start_matches("neoforge-").to_string(),
        ),
        Some(l) if l.id.starts_with("forge-") => (
            "forge".to_string(),
            l.id.trim_start_matches("forge-").to_string(),
        ),
        Some(l) if l.id.starts_with("fabric-") => (
            "fabric".to_string(),
            l.id.trim_start_matches("fabric-").to_string(),
        ),
        _ => ("vanilla".to_string(), String::new()),
    };

    // Batch-resolve mod file URLs in chunks of 100
    let required_entries: Vec<CfPackFileEntry> =
        manifest.files.into_iter().filter(|f| f.required).collect();
    let mut resolved_map: HashMap<u64, CfFile> = HashMap::new();
    for chunk in required_entries.chunks(100) {
        let ids: Vec<u64> = chunk.iter().map(|e| e.file_id).collect();
        let batch_resp = client
            .post(format!("{CURSEFORGE_API_BASE}/mods/files"))
            .json(&serde_json::json!({ "fileIds": ids }))
            .send()
            .await
            .map_err(|e| AppError::msg(format!("Error resolviendo mods de CurseForge: {e}")))?;
        if batch_resp.status().is_success() {
            if let Ok(env) = batch_resp.json::<CfEnvelope<Vec<CfFile>>>().await {
                for f in env.data {
                    resolved_map.insert(f.id, f);
                }
            }
        }
    }

    let mut tasks = Vec::new();
    let mut managed_files = Vec::new();
    let mut manual_downloads = Vec::new();

    for entry in required_entries {
        if let Some(f) = resolved_map.get(&entry.file_id) {
            let rel = format!("mods/{}", f.file_name);
            if let Some(url) = &f.download_url {
                if is_safe_external_rel_path(&rel) {
                    managed_files.push(rel.clone());
                    tasks.push(DownloadTask {
                        rel_path: rel,
                        urls: vec![url.clone()],
                        size: f.file_length,
                    });
                }
            } else {
                manual_downloads.push(ManualDownloadItem {
                    project_id: f.mod_id,
                    file_id: f.id,
                    file_name: f.file_name.clone(),
                    website_url: format!(
                        "https://www.curseforge.com/minecraft/mc-mods/{}/download/{}",
                        f.mod_id, f.id
                    ),
                });
            }
        } else {
            manual_downloads.push(ManualDownloadItem {
                project_id: entry.project_id,
                file_id: entry.file_id,
                file_name: format!("mod-{}-{}.jar", entry.project_id, entry.file_id),
                website_url: format!(
                    "https://www.curseforge.com/minecraft/mc-mods/{}/download/{}",
                    entry.project_id, entry.file_id
                ),
            });
        }
    }

    let mc_dir = paths.minecraft_dir(&pack_id);
    download_external_files(&pack_id, &mc_dir, tasks, on_progress).await?;

    let overrides_prefix = format!("{}/", manifest.overrides.trim_matches('/'));
    let override_files = extract_zip_overrides(&archive_bytes, &[&overrides_prefix], &mc_dir)?;
    managed_files.extend(override_files);

    let next_set: HashSet<String> = managed_files.iter().map(|p| p.to_lowercase()).collect();
    if let Some(prev) = read_external_meta(paths, &pack_id) {
        cleanup_obsolete_external_files(paths, &pack_id, &prev.managed_files, &next_set);
    }

    let mmc_pack = build_mmc_pack_json(&manifest.minecraft.version, &loader_name, &loader_version);
    let installed = InstalledExternalPack {
        source: ExternalSource::Curseforge,
        pack_id: pack_id.clone(),
        project_id: project_id.to_string(),
        slug: slug.to_string(),
        version_id: file_id.to_string(),
        version_name: cf_file.data.display_name,
        name: name.to_string(),
        tagline: tagline.to_string(),
        icon_url,
        banner_url,
        minecraft: manifest.minecraft.version,
        loader: loader_name,
        loader_version,
        managed_files,
    };
    finalize_external_install(paths, &installed, &mmc_pack)?;

    Ok(ExternalInstallOutcome {
        installed,
        manual_downloads,
    })
}
