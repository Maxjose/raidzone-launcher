//! Remote modpack catalog (`catalog.json`) with ETag caching and offline fallback.

use std::time::Duration;

use reqwest::header::{ETAG, IF_NONE_MATCH};
use reqwest::StatusCode;
use serde::{Deserialize, Serialize};
use url::Url;

use crate::brand::{CATALOG_URL, USER_AGENT};
use crate::config::write_atomic;
use crate::error::{AppError, AppResult};
use crate::paths::{validate_pack_id, DataPaths};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CatalogPackStatus {
    Active,
    ComingSoon,
    Archived,
}

impl Default for CatalogPackStatus {
    fn default() -> Self {
        Self::Active
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChangelogEntry {
    pub version: String,
    pub date: String,
    pub title: String,
    #[serde(default)]
    pub changes: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CatalogPack {
    pub id: String,
    pub name: String,
    pub tagline: String,
    pub description: String,
    #[serde(default)]
    pub icon_url: Option<String>,
    #[serde(default)]
    pub banner_url: Option<String>,
    #[serde(default)]
    pub accent_color: Option<String>,
    #[serde(default)]
    pub tags: Vec<String>,
    pub minecraft: String,
    pub loader: String,
    #[serde(default = "default_recommended_ram")]
    pub recommended_ram_mb: u32,
    #[serde(default)]
    pub server_address: Option<String>,
    #[serde(default)]
    pub latest_version: Option<String>,
    #[serde(default)]
    pub status: CatalogPackStatus,
    #[serde(default)]
    pub featured: bool,
    pub manifest_url: String,
    #[serde(default)]
    pub alpha_manifest_url: Option<String>,
    #[serde(default)]
    pub changelog: Vec<ChangelogEntry>,
}

fn default_recommended_ram() -> u32 {
    6144
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Catalog {
    pub schema: u32,
    #[serde(default)]
    pub updated_at: Option<String>,
    pub packs: Vec<CatalogPack>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CatalogSnapshot {
    pub packs: Vec<CatalogPack>,
    pub installed_pack_ids: Vec<String>,
    /// `"remote"` when fetched from CDN, `"cache"` when using local cache, `"fallback"` when CDN is not yet reachable.
    pub source: String,
    pub warning: Option<String>,
}

impl Catalog {
    pub fn parse_and_validate(bytes: &[u8]) -> AppResult<Self> {
        let catalog: Catalog = serde_json::from_slice(bytes)
            .map_err(|e| AppError::msg(format!("El catálogo de RaidZone no es válido: {e}")))?;
        if catalog.schema != 1 {
            return Err(AppError::msg(
                "La versión del catálogo de RaidZone no es compatible con este launcher.",
            ));
        }
        let mut seen = std::collections::HashSet::with_capacity(catalog.packs.len());
        for pack in &catalog.packs {
            validate_pack_id(&pack.id)?;
            if !seen.insert(pack.id.as_str()) {
                return Err(AppError::msg(format!(
                    "El catálogo contiene un modpack duplicado: '{}'.",
                    pack.id
                )));
            }
            if pack.name.trim().is_empty() {
                return Err(AppError::msg(format!(
                    "El modpack '{}' no tiene nombre.",
                    pack.id
                )));
            }
            if pack.status != CatalogPackStatus::ComingSoon {
                validate_http_url(&pack.manifest_url, "manifestUrl")?;
                if let Some(alpha) = &pack.alpha_manifest_url {
                    validate_http_url(alpha, "alphaManifestUrl")?;
                }
            }
        }
        Ok(catalog)
    }

    pub fn find_pack(&self, pack_id: &str) -> Option<&CatalogPack> {
        self.packs.iter().find(|p| p.id == pack_id)
    }
}

fn validate_http_url(raw: &str, field: &str) -> AppResult<()> {
    let parsed = Url::parse(raw)
        .map_err(|_| AppError::msg(format!("URL no válida en el catálogo ({field}).")))?;
    if parsed.scheme() != "https" && parsed.scheme() != "http" {
        return Err(AppError::msg(format!(
            "Esquema de URL no permitido en el catálogo ({field})."
        )));
    }
    Ok(())
}

/// Scans `instances/` for already-installed modpacks (checks `mmc-pack.json` and `.raidzone/installed-manifest.json`).
pub fn list_installed_pack_ids(paths: &DataPaths) -> Vec<String> {
    let root = paths.instances_root();
    let Ok(entries) = std::fs::read_dir(&root) else {
        return Vec::new();
    };
    let mut ids = Vec::new();
    for entry in entries.flatten() {
        let Ok(ft) = entry.file_type() else {
            continue;
        };
        if !ft.is_dir() {
            continue;
        }
        let Some(name) = entry.file_name().to_str().map(|s| s.to_string()) else {
            continue;
        };
        if validate_pack_id(&name).is_ok()
            && paths.instance_dir(&name).join("mmc-pack.json").is_file()
            && paths
                .state_dir(&name)
                .join("installed-manifest.json")
                .is_file()
        {
            ids.push(name);
        }
    }
    ids.sort();
    ids
}

/// Fetches `catalog.json` with ETag caching. Falls back to local cache or built-in starter catalog
/// so the UI remains usable before the CDN domain is configured.
pub async fn fetch_catalog(paths: &DataPaths) -> (Catalog, String, Option<String>) {
    let cache_dir = paths.catalog_cache_dir();
    let cache_file = cache_dir.join("catalog.json");
    let etag_file = cache_dir.join("catalog.etag");

    match fetch_catalog_remote(&cache_file, &etag_file).await {
        Ok(catalog) => (catalog, "remote".into(), None),
        Err(err) => {
            log::warn!("No se pudo obtener catalog.json remoto: {err}");
            if let Ok(cached_bytes) = std::fs::read(&cache_file) {
                if let Ok(catalog) = Catalog::parse_and_validate(&cached_bytes) {
                    return (
                        catalog,
                        "cache".into(),
                        Some("Sin conexión con el CDN de RaidZone. Mostrando catálogo en caché.".into()),
                    );
                }
            }
            (
                starter_fallback_catalog(),
                "fallback".into(),
                Some(
                    "CDN de RaidZone aún no configurado o sin conexión. Mostrando catálogo de vista previa."
                        .into(),
                ),
            )
        }
    }
}

async fn fetch_catalog_remote(
    cache_file: &std::path::Path,
    etag_file: &std::path::Path,
) -> AppResult<Catalog> {
    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(8))
        .timeout(Duration::from_secs(15))
        .user_agent(USER_AGENT)
        .build()
        .map_err(|e| AppError::msg(format!("No se pudo inicializar la red: {e}")))?;

    let mut req = client.get(CATALOG_URL);
    if cache_file.is_file() {
        if let Ok(etag) = std::fs::read_to_string(etag_file) {
            let trimmed = etag.trim();
            if !trimmed.is_empty() {
                req = req.header(IF_NONE_MATCH, trimmed);
            }
        }
    }

    let response = req
        .send()
        .await
        .map_err(|e| AppError::msg(format!("Error conectando con el CDN: {e}")))?;

    if response.status() == StatusCode::NOT_MODIFIED {
        let cached = std::fs::read(cache_file)?;
        return Catalog::parse_and_validate(&cached);
    }

    if !response.status().is_success() {
        return Err(AppError::msg(format!(
            "El CDN devolvió HTTP {} al consultar el catálogo.",
            response.status().as_u16()
        )));
    }

    let new_etag = response
        .headers()
        .get(ETAG)
        .and_then(|v| v.to_str().ok())
        .map(|s| s.to_string());

    let bytes = response
        .bytes()
        .await
        .map_err(|e| AppError::msg(format!("Error leyendo el catálogo: {e}")))?
        .to_vec();

    let catalog = Catalog::parse_and_validate(&bytes)?;
    let _ = write_atomic(cache_file, &bytes);
    if let Some(etag) = new_etag {
        let _ = write_atomic(etag_file, etag.as_bytes());
    }
    Ok(catalog)
}

/// Built-in preview catalog shown only when neither the remote CDN nor a local cache exists yet.
pub fn starter_fallback_catalog() -> Catalog {
    Catalog {
        schema: 1,
        updated_at: Some("2026-01-01".into()),
        packs: vec![
            CatalogPack {
                id: "rz-survival".into(),
                name: "RaidZone Survival".into(),
                tagline: "Supervivencia modded competitiva con facciones, mazmorras y progresión RPG.".into(),
                description: "El modpack insignia de la comunidad RaidZone. Combina combate dinámico, exploración de biomas renovados, economía de jugadores y eventos semanales.\n\n• Progresión balanceada de armas y armaduras\n• Mazmorras y jefes personalizados para jugar en equipo\n• Optimización integrada para FPS estables\n• Actualizaciones automáticas desde RaidZone Launcher".into(),
                icon_url: None,
                banner_url: None,
                accent_color: Some("#e11d35".into()),
                tags: vec!["RPG".into(), "PvP".into(), "Facciones".into(), "NeoForge".into()],
                minecraft: "1.21.1".into(),
                loader: "NeoForge 21.1".into(),
                recommended_ram_mb: 6144,
                server_address: Some("play.raidzone.online".into()),
                latest_version: Some("1.0.0".into()),
                status: CatalogPackStatus::ComingSoon,
                featured: true,
                manifest_url: "https://cdn.raidzone.online/packs/rz-survival/manifest.json".into(),
                alpha_manifest_url: Some(
                    "https://cdn.raidzone.online/packs/rz-survival/manifest-alpha.json".into(),
                ),
                changelog: vec![ChangelogEntry {
                    version: "1.0.0".into(),
                    date: "Próximamente".into(),
                    title: "Lanzamiento Temporada 1".into(),
                    changes: vec![
                        "Publicación inicial del modpack RaidZone Survival.".into(),
                        "Configuración optimizada para servidor oficial.".into(),
                        "Integración de actualizaciones incrementales SHA-256.".into(),
                    ],
                }],
            },
            CatalogPack {
                id: "rz-tactical".into(),
                name: "RaidZone Tactical".into(),
                tagline: "Acción táctica, extracción y combate por escuadras en mapas hostiles.".into(),
                description: "Diseñado para partidas intensas de extracción y supervivencia táctica con armas modernas, vehículos y zonas de alto riesgo.\n\n• Combate táctico por escuadras\n• Zonas de loot y extracción con riesgo real\n• Audio direccional y chat de voz por proximidad".into(),
                icon_url: None,
                banner_url: None,
                accent_color: Some("#f97316".into()),
                tags: vec!["Táctico".into(), "Extracción".into(), "Forge".into()],
                minecraft: "1.20.1".into(),
                loader: "Forge 47.4".into(),
                recommended_ram_mb: 6144,
                server_address: Some("tactical.raidzone.online".into()),
                latest_version: Some("0.9.0".into()),
                status: CatalogPackStatus::ComingSoon,
                featured: false,
                manifest_url: "https://cdn.raidzone.online/packs/rz-tactical/manifest.json".into(),
                alpha_manifest_url: None,
                changelog: vec![ChangelogEntry {
                    version: "0.9.0".into(),
                    date: "En preparación".into(),
                    title: "Beta cerrada de la comunidad".into(),
                    changes: vec![
                        "Selección base de mods tácticos y optimización.".into(),
                        "Pruebas de balance de armas y armaduras.".into(),
                    ],
                }],
            },
        ],
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn starter_catalog_is_valid_json_roundtrip() {
        let cat = starter_fallback_catalog();
        let bytes = serde_json::to_vec(&cat).unwrap();
        let parsed = Catalog::parse_and_validate(&bytes).unwrap();
        assert_eq!(parsed.packs.len(), 2);
        assert_eq!(parsed.packs[0].id, "rz-survival");
    }

    #[test]
    fn rejects_duplicate_pack_ids() {
        let json = serde_json::json!({
            "schema": 1,
            "packs": [
                {
                    "id": "dup",
                    "name": "Pack 1",
                    "tagline": "a",
                    "description": "b",
                    "minecraft": "1.21.1",
                    "loader": "NeoForge",
                    "manifestUrl": "https://cdn.raidzone.gg/packs/dup/manifest.json"
                },
                {
                    "id": "dup",
                    "name": "Pack 2",
                    "tagline": "a",
                    "description": "b",
                    "minecraft": "1.21.1",
                    "loader": "NeoForge",
                    "manifestUrl": "https://cdn.raidzone.gg/packs/dup/manifest.json"
                }
            ]
        });
        assert!(Catalog::parse_and_validate(json.to_string().as_bytes()).is_err());
    }
}
