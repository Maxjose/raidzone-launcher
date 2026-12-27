//! Modrinth API v2 integration (search, versions, `.mrpack` install & update).

use std::collections::{HashMap, HashSet};
use std::io::Read;
use std::time::Duration;

use serde::Deserialize;

use crate::brand::{ENABLE_MODRINTH, MODRINTH_API_BASE, USER_AGENT};
use crate::error::{AppError, AppResult};
use crate::paths::DataPaths;
use crate::updater::downloader::DownloadProgress;

use super::{
    build_mmc_pack_json, cleanup_obsolete_external_files, download_external_files,
    extract_zip_overrides, finalize_external_install, is_safe_external_rel_path,
    make_external_pack_id, read_external_meta, DownloadTask, ExternalInstallOutcome,
    ExternalProjectDetail, ExternalSearchHit, ExternalSource, ExternalVersion,
    InstalledExternalPack,
};

fn ensure_enabled() -> AppResult<()> {
    if !ENABLE_MODRINTH {
        return Err(AppError::msg("La integración con Modrinth está desactivada."));
    }
    Ok(())
}

fn http_client() -> AppResult<reqwest::Client> {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(25))
        .user_agent(USER_AGENT)
        .build()
        .map_err(|e| AppError::msg(format!("Error HTTP Modrinth: {e}")))
}

#[derive(Deserialize)]
struct MrSearchResponse {
    hits: Vec<MrSearchHit>,
}

#[derive(Deserialize)]
struct MrSearchHit {
    project_id: String,
    slug: String,
    title: String,
    description: String,
    #[serde(default)]
    author: String,
    #[serde(default)]
    icon_url: Option<String>,
    #[serde(default)]
    featured_gallery: Option<String>,
    #[serde(default)]
    gallery: Vec<String>,
    #[serde(default)]
    downloads: u64,
    #[serde(default)]
    categories: Vec<String>,
    #[serde(default)]
    versions: Vec<String>,
}

#[derive(Deserialize)]
struct MrVersion {
    id: String,
    name: String,
    version_number: String,
    #[serde(default)]
    changelog: Option<String>,
    #[serde(default)]
    game_versions: Vec<String>,
    #[serde(default)]
    loaders: Vec<String>,
    #[serde(default)]
    date_published: String,
    #[serde(default)]
    files: Vec<MrVersionFile>,
}

#[derive(Deserialize)]
struct MrProject {
    #[serde(default)]
    slug: String,
    #[serde(default)]
    description: String,
    #[serde(default)]
    body: String,
    #[serde(default)]
    gallery: Vec<MrGalleryItem>,
}

#[derive(Deserialize)]
struct MrGalleryItem {
    url: String,
    #[serde(default)]
    featured: bool,
}

#[derive(Deserialize)]
struct MrVersionFile {
    url: String,
    filename: String,
    #[serde(default)]
    primary: bool,
    #[serde(default)]
    size: u64,
}

#[derive(Deserialize)]
struct MrPackIndex {
    #[serde(default)]
    dependencies: HashMap<String, String>,
    #[serde(default)]
    files: Vec<MrPackFile>,
}

#[derive(Deserialize)]
struct MrPackFile {
    path: String,
    #[serde(default)]
    downloads: Vec<String>,
    #[serde(default)]
    file_size: u64,
    #[serde(default)]
    env: Option<MrPackEnv>,
}

#[derive(Deserialize)]
struct MrPackEnv {
    #[serde(default)]
    client: Option<String>,
}

pub async fn search(
    query: &str,
    mc_version: Option<&str>,
    loader: Option<&str>,
    offset: u32,
    limit: u32,
) -> AppResult<Vec<ExternalSearchHit>> {
    ensure_enabled()?;
    let client = http_client()?;

    let mut facets: Vec<Vec<String>> = vec![vec!["project_type:modpack".into()]];
    if let Some(mc) = mc_version.map(str::trim).filter(|s| !s.is_empty()) {
        facets.push(vec![format!("versions:{mc}")]);
    }
    if let Some(ld) = loader.map(str::trim).filter(|s| !s.is_empty()) {
        facets.push(vec![format!("categories:{ld}")]);
    }
    let facets_json = serde_json::to_string(&facets)?;

    let resp = client
        .get(format!("{MODRINTH_API_BASE}/search"))
        .query(&[
            ("query", query.trim()),
            ("facets", facets_json.as_str()),
            ("index", "downloads"),
            ("offset", &offset.to_string()),
            ("limit", &limit.min(30).to_string()),
        ])
        .send()
        .await
        .map_err(|e| AppError::msg(format!("No se pudo consultar Modrinth: {e}")))?;

    if !resp.status().is_success() {
        return Err(AppError::msg(format!(
            "Modrinth devolvió HTTP {}.",
            resp.status().as_u16()
        )));
    }

    let data: MrSearchResponse = resp
        .json()
        .await
        .map_err(|e| AppError::msg(format!("Respuesta inválida de Modrinth: {e}")))?;

    let known_loaders = ["fabric", "neoforge", "forge", "quilt"];
    Ok(data
        .hits
        .into_iter()
        .map(|h| {
            let loaders = h
                .categories
                .iter()
                .filter(|c| known_loaders.contains(&c.to_lowercase().as_str()))
                .cloned()
                .collect();
            let pack_id = make_external_pack_id(ExternalSource::Modrinth, &h.slug);
            let banner_url = h
                .featured_gallery
                .filter(|s| !s.trim().is_empty())
                .or_else(|| h.gallery.into_iter().find(|s| !s.trim().is_empty()));
            ExternalSearchHit {
                source: ExternalSource::Modrinth,
                project_id: h.project_id,
                slug: h.slug,
                pack_id,
                name: h.title,
                tagline: h.description,
                author: h.author,
                icon_url: h.icon_url.filter(|s| !s.trim().is_empty()),
                banner_url,
                downloads: h.downloads,
                categories: h.categories,
                mc_versions: h.versions,
                loaders,
            }
        })
        .collect())
}

pub async fn list_versions(project_id: &str) -> AppResult<Vec<ExternalVersion>> {
    ensure_enabled()?;
    let client = http_client()?;
    let resp = client
        .get(format!("{MODRINTH_API_BASE}/project/{project_id}/version"))
        .send()
        .await
        .map_err(|e| AppError::msg(format!("No se pudieron listar versiones en Modrinth: {e}")))?;

    if !resp.status().is_success() {
        return Err(AppError::msg(format!(
            "Modrinth devolvió HTTP {} al listar versiones.",
            resp.status().as_u16()
        )));
    }

    let versions: Vec<MrVersion> = resp
        .json()
        .await
        .map_err(|e| AppError::msg(format!("Versiones inválidas de Modrinth: {e}")))?;

    Ok(versions
        .into_iter()
        .take(25)
        .filter_map(|v| {
            let primary = v
                .files
                .iter()
                .find(|f| f.primary && f.filename.ends_with(".mrpack"))
                .or_else(|| v.files.iter().find(|f| f.filename.ends_with(".mrpack")))
                .or_else(|| v.files.first())?;
            Some(ExternalVersion {
                version_id: v.id,
                name: v.name,
                version_number: v.version_number,
                mc_versions: v.game_versions,
                loaders: v.loaders,
                published_at: v.date_published.chars().take(10).collect(),
                download_url: Some(primary.url.clone()),
                file_name: primary.filename.clone(),
                file_size: primary.size,
                changelog: v.changelog.filter(|s| !s.trim().is_empty()),
            })
        })
        .collect())
}

pub async fn get_project_detail(project_id: &str) -> AppResult<ExternalProjectDetail> {
    ensure_enabled()?;
    let client = http_client()?;
    let resp = client
        .get(format!("{MODRINTH_API_BASE}/project/{project_id}"))
        .send()
        .await
        .map_err(|e| AppError::msg(format!("No se pudo consultar el detalle en Modrinth: {e}")))?;
    if !resp.status().is_success() {
        return Err(AppError::msg(format!(
            "Modrinth devolvió HTTP {} al obtener el proyecto.",
            resp.status().as_u16()
        )));
    }
    let proj: MrProject = resp.json().await?;
    let banner_url = proj
        .gallery
        .iter()
        .find(|g| g.featured)
        .or_else(|| proj.gallery.first())
        .map(|g| g.url.clone());
    let description = if !proj.body.trim().is_empty() {
        proj.body
    } else {
        proj.description
    };
    let website_url = if !proj.slug.is_empty() {
        Some(format!("https://modrinth.com/modpack/{}", proj.slug))
    } else {
        None
    };
    Ok(ExternalProjectDetail {
        description,
        banner_url,
        website_url,
    })
}

pub async fn install_version<F>(
    paths: &DataPaths,
    project_id: &str,
    slug: &str,
    version_id: &str,
    name: &str,
    tagline: &str,
    icon_url: Option<String>,
    banner_url: Option<String>,
    on_progress: F,
) -> AppResult<ExternalInstallOutcome>
where
    F: Fn(DownloadProgress) + Send + Sync + 'static,
{
    ensure_enabled()?;
    let client = http_client()?;
    let pack_id = make_external_pack_id(ExternalSource::Modrinth, slug);
    paths.ensure_instance(&pack_id)?;

    let resp = client
        .get(format!("{MODRINTH_API_BASE}/version/{version_id}"))
        .send()
        .await
        .map_err(|e| AppError::msg(format!("No se pudo obtener la versión de Modrinth: {e}")))?;
    if !resp.status().is_success() {
        return Err(AppError::msg(format!(
            "Modrinth devolvió HTTP {} para la versión.",
            resp.status().as_u16()
        )));
    }
    let ver: MrVersion = resp.json().await?;
    let mrpack = ver
        .files
        .iter()
        .find(|f| f.primary && f.filename.ends_with(".mrpack"))
        .or_else(|| ver.files.iter().find(|f| f.filename.ends_with(".mrpack")))
        .ok_or_else(|| AppError::msg("Esta versión de Modrinth no contiene un archivo .mrpack."))?;

    let archive_bytes = client
        .get(&mrpack.url)
        .send()
        .await
        .map_err(|e| AppError::msg(format!("No se pudo descargar el .mrpack: {e}")))?
        .bytes()
        .await
        .map_err(|e| AppError::msg(format!("Error leyendo .mrpack: {e}")))?
        .to_vec();

    // Parse modrinth.index.json inside .mrpack
    let index: MrPackIndex = {
        let mut zip = zip::ZipArchive::new(std::io::Cursor::new(&archive_bytes))
            .map_err(|e| AppError::msg(format!("El .mrpack no es un ZIP válido: {e}")))?;
        let mut idx_file = zip
            .by_name("modrinth.index.json")
            .map_err(|_| AppError::msg("El .mrpack no contiene modrinth.index.json."))?;
        let mut raw = String::new();
        idx_file.read_to_string(&mut raw)?;
        serde_json::from_str(&raw)
            .map_err(|e| AppError::msg(format!("modrinth.index.json inválido: {e}")))?
    };

    let mc_version = index
        .dependencies
        .get("minecraft")
        .cloned()
        .ok_or_else(|| AppError::msg("El modpack no especifica versión de Minecraft."))?;

    let (loader_name, loader_version) = if let Some(v) = index.dependencies.get("neoforge") {
        ("neoforge".to_string(), v.clone())
    } else if let Some(v) = index.dependencies.get("forge") {
        ("forge".to_string(), v.clone())
    } else if let Some(v) = index.dependencies.get("fabric-loader") {
        ("fabric".to_string(), v.clone())
    } else {
        ("vanilla".to_string(), String::new())
    };

    let mut tasks = Vec::new();
    let mut managed_files = Vec::new();
    for entry in index.files {
        if entry
            .env
            .as_ref()
            .and_then(|e| e.client.as_deref())
            == Some("unsupported")
        {
            continue;
        }
        let rel = entry.path.replace('\\', "/");
        if !is_safe_external_rel_path(&rel) || entry.downloads.is_empty() {
            continue;
        }
        managed_files.push(rel.clone());
        tasks.push(DownloadTask {
            rel_path: rel,
            urls: entry.downloads,
            size: entry.file_size,
        });
    }

    let mc_dir = paths.minecraft_dir(&pack_id);
    download_external_files(&pack_id, &mc_dir, tasks, on_progress).await?;

    let override_files = extract_zip_overrides(
        &archive_bytes,
        &["overrides/", "client-overrides/"],
        &mc_dir,
    )?;
    managed_files.extend(override_files);

    let next_set: HashSet<String> = managed_files.iter().map(|p| p.to_lowercase()).collect();
    if let Some(prev) = read_external_meta(paths, &pack_id) {
        cleanup_obsolete_external_files(paths, &pack_id, &prev.managed_files, &next_set);
    }

    let mmc_pack = build_mmc_pack_json(&mc_version, &loader_name, &loader_version);
    let installed = InstalledExternalPack {
        source: ExternalSource::Modrinth,
        pack_id: pack_id.clone(),
        project_id: project_id.to_string(),
        slug: slug.to_string(),
        version_id: ver.id,
        version_name: ver.version_number,
        name: name.to_string(),
        tagline: tagline.to_string(),
        icon_url,
        banner_url,
        minecraft: mc_version,
        loader: loader_name,
        loader_version,
        managed_files,
    };
    finalize_external_install(paths, &installed, &mmc_pack)?;

    Ok(ExternalInstallOutcome {
        installed,
        manual_downloads: Vec::new(),
    })
}
