use serde::Serialize;
use tauri::{AppHandle, Emitter, State};
use tauri_plugin_opener::OpenerExt;

use crate::accounts::AccountsSnapshot;
use crate::brand::{CDN_BASE_URL, DISCORD_URL, ENABLE_CURSEFORGE, ENABLE_MODRINTH};
use crate::catalog::{fetch_catalog, list_installed_pack_ids, CatalogPack, CatalogSnapshot};
use crate::config::{Settings, MAX_MEMORY_MB, MIN_MEMORY_MB};
use crate::error::{AppError, AppResult};
use crate::external::{
    self, ExternalInstallOutcome, ExternalProjectDetail, ExternalSearchHit, ExternalSource,
    ExternalVersion, InstalledExternalPack,
};
use crate::paths::validate_pack_id;
use crate::state::AppState;
use crate::updater::{PackSnapshot, VerifyOutcome};

pub const EVENT_PACK_PROGRESS: &str = "pack://progress";
pub const EVENT_VERIFY_PROGRESS: &str = "pack://verify-progress";
pub const EVENT_LAUNCH_PROGRESS: &str = "launch://progress";
pub const EVENT_LAUNCH_STATE: &str = "launch://state";

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    pub version: String,
    pub os: &'static str,
    pub arch: &'static str,
    pub data_dir: String,
    pub instances_dir: String,
    pub portable: bool,
    pub total_memory_mb: u32,
    pub min_memory_mb: u32,
    pub max_memory_mb: u32,
    pub discord_url: &'static str,
    pub cdn_base_url: &'static str,
    pub enable_modrinth: bool,
    pub enable_curseforge: bool,
    pub curseforge_configured: bool,
}

#[tauri::command]
pub fn app_info(app: AppHandle, state: State<'_, AppState>) -> AppInfo {
    let mut sys = sysinfo::System::new();
    sys.refresh_memory();
    let total_mb = (sys.total_memory() / (1024 * 1024)) as u32;
    let safe_max = total_mb
        .saturating_sub(2048)
        .clamp(4096, MAX_MEMORY_MB);
    let max_memory_mb = (safe_max / 256) * 256;

    AppInfo {
        version: app.package_info().version.to_string(),
        os: std::env::consts::OS,
        arch: std::env::consts::ARCH,
        data_dir: state.paths.root.display().to_string(),
        instances_dir: state.paths.instances_root().display().to_string(),
        portable: state.paths.portable,
        total_memory_mb: total_mb,
        min_memory_mb: MIN_MEMORY_MB,
        max_memory_mb,
        discord_url: DISCORD_URL,
        cdn_base_url: CDN_BASE_URL,
        enable_modrinth: ENABLE_MODRINTH,
        enable_curseforge: ENABLE_CURSEFORGE,
        curseforge_configured: external::curseforge::is_configured(),
    }
}

#[tauri::command]
pub fn get_settings(state: State<'_, AppState>) -> Settings {
    state.settings()
}

#[tauri::command]
pub fn save_settings(state: State<'_, AppState>, settings: Settings) -> AppResult<Settings> {
    let settings = settings.sanitized();
    settings.save(&state.paths.settings_file())?;
    *state
        .settings
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner()) = settings.clone();
    Ok(settings)
}

#[tauri::command]
pub async fn catalog_refresh(state: State<'_, AppState>) -> AppResult<CatalogSnapshot> {
    let (catalog, source, warning) = fetch_catalog(&state.paths).await;
    let installed_pack_ids = list_installed_pack_ids(&state.paths);
    let packs = catalog.packs.clone();
    *state.catalog.write().await = Some(catalog);
    Ok(CatalogSnapshot {
        packs,
        installed_pack_ids,
        source,
        warning,
    })
}

async fn resolve_pack_from_catalog(
    state: &State<'_, AppState>,
    pack_id: &str,
) -> AppResult<CatalogPack> {
    validate_pack_id(pack_id)?;
    if let Some(cat) = state.catalog.read().await.as_ref() {
        if let Some(pack) = cat.find_pack(pack_id) {
            return Ok(pack.clone());
        }
    }
    let (catalog, _, _) = fetch_catalog(&state.paths).await;
    let found = catalog.find_pack(pack_id).cloned();
    *state.catalog.write().await = Some(catalog);
    found.ok_or_else(|| AppError::msg(format!("El modpack '{pack_id}' no existe en el catálogo.")))
}

fn manifest_url_for_pack(pack: &CatalogPack, alpha: bool) -> (&str, bool) {
    if alpha {
        if let Some(alpha_url) = pack.alpha_manifest_url.as_deref() {
            return (alpha_url, true);
        }
    }
    (&pack.manifest_url, false)
}

#[tauri::command]
pub fn open_discord(app: AppHandle) -> AppResult<()> {
    app.opener()
        .open_url(DISCORD_URL, None::<&str>)
        .map_err(|error| AppError::msg(format!("No se pudo abrir Discord: {error}")))
}

#[tauri::command]
pub fn open_external_url(app: AppHandle, url: String) -> AppResult<()> {
    if !url.starts_with("https://") {
        return Err(AppError::msg("Solo se permiten enlaces HTTPS."));
    }
    app.opener()
        .open_url(&url, None::<&str>)
        .map_err(|error| AppError::msg(format!("No se pudo abrir el enlace: {error}")))
}

#[tauri::command]
pub fn external_installed_list(state: State<'_, AppState>) -> Vec<InstalledExternalPack> {
    external::list_installed_external_packs(&state.paths)
}

#[tauri::command]
pub async fn external_search(
    source: ExternalSource,
    query: String,
    mc_version: Option<String>,
    loader: Option<String>,
    offset: Option<u32>,
    limit: Option<u32>,
) -> AppResult<Vec<ExternalSearchHit>> {
    let off = offset.unwrap_or(0);
    let lim = limit.unwrap_or(20);
    match source {
        ExternalSource::Modrinth => {
            external::modrinth::search(&query, mc_version.as_deref(), loader.as_deref(), off, lim)
                .await
        }
        ExternalSource::Curseforge => {
            external::curseforge::search(&query, mc_version.as_deref(), loader.as_deref(), off, lim)
                .await
        }
    }
}

#[tauri::command]
pub async fn external_versions(
    source: ExternalSource,
    project_id: String,
) -> AppResult<Vec<ExternalVersion>> {
    match source {
        ExternalSource::Modrinth => external::modrinth::list_versions(&project_id).await,
        ExternalSource::Curseforge => external::curseforge::list_versions(&project_id).await,
    }
}

#[tauri::command]
pub async fn external_project_detail(
    source: ExternalSource,
    project_id: String,
) -> AppResult<ExternalProjectDetail> {
    match source {
        ExternalSource::Modrinth => external::modrinth::get_project_detail(&project_id).await,
        ExternalSource::Curseforge => external::curseforge::get_project_detail(&project_id).await,
    }
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn external_install(
    app: AppHandle,
    state: State<'_, AppState>,
    source: ExternalSource,
    project_id: String,
    slug: String,
    version_id: String,
    name: String,
    tagline: String,
    icon_url: Option<String>,
    banner_url: Option<String>,
) -> AppResult<ExternalInstallOutcome> {
    let app_for_events = app.clone();
    let cb = move |progress| {
        let _ = app_for_events.emit(EVENT_PACK_PROGRESS, &progress);
    };
    match source {
        ExternalSource::Modrinth => {
            external::modrinth::install_version(
                &state.paths,
                &project_id,
                &slug,
                &version_id,
                &name,
                &tagline,
                icon_url,
                banner_url,
                cb,
            )
            .await
        }
        ExternalSource::Curseforge => {
            external::curseforge::install_version(
                &state.paths,
                &project_id,
                &slug,
                &version_id,
                &name,
                &tagline,
                icon_url,
                banner_url,
                cb,
            )
            .await
        }
    }
}

#[tauri::command]
pub fn open_game_dir(
    app: AppHandle,
    state: State<'_, AppState>,
    pack_id: String,
) -> AppResult<()> {
    validate_pack_id(&pack_id)?;
    let dir = state.paths.minecraft_dir(&pack_id);
    std::fs::create_dir_all(&dir)?;
    app.opener()
        .open_path(dir.display().to_string(), None::<&str>)
        .map_err(|error| AppError::msg(format!("No se pudo abrir la carpeta del juego: {error}")))
}

#[tauri::command]
pub fn open_logs_dir(
    app: AppHandle,
    state: State<'_, AppState>,
    pack_id: String,
) -> AppResult<()> {
    validate_pack_id(&pack_id)?;
    let dir = state.paths.minecraft_dir(&pack_id).join("logs");
    std::fs::create_dir_all(&dir)?;
    app.opener()
        .open_path(dir.display().to_string(), None::<&str>)
        .map_err(|error| AppError::msg(format!("No se pudo abrir la carpeta de logs: {error}")))
}

#[tauri::command]
pub fn read_latest_log(state: State<'_, AppState>, pack_id: String) -> AppResult<String> {
    validate_pack_id(&pack_id)?;
    let logs = state.paths.minecraft_dir(&pack_id).join("logs");
    let candidates = [logs.join("latest.log"), logs.join("launcher-latest.log")];
    let path = candidates
        .into_iter()
        .find(|p| p.is_file())
        .ok_or_else(|| AppError::msg("Todavía no existe ningún archivo de log para este modpack."))?;
    let raw = std::fs::read_to_string(&path)?;
    let lines: Vec<&str> = raw.lines().collect();
    let start = lines.len().saturating_sub(300);
    Ok(lines[start..].join("\n"))
}

#[tauri::command]
pub async fn pack_status(
    state: State<'_, AppState>,
    pack_id: String,
) -> AppResult<PackSnapshot> {
    state.pack.snapshot(&state.paths, &pack_id).await
}

#[tauri::command]
pub async fn pack_check(
    state: State<'_, AppState>,
    pack_id: String,
) -> AppResult<PackSnapshot> {
    let pack = resolve_pack_from_catalog(&state, &pack_id).await?;
    let settings = state.settings();
    let alpha_pref = settings.effective_alpha(&pack_id);
    let (url, effective_alpha) = manifest_url_for_pack(&pack, alpha_pref);
    state
        .pack
        .check(&state.paths, &pack_id, url, effective_alpha)
        .await
}

#[tauri::command]
pub async fn pack_install(
    app: AppHandle,
    state: State<'_, AppState>,
    pack_id: String,
) -> AppResult<PackSnapshot> {
    let app_for_events = app.clone();
    state
        .pack
        .install(&state.paths, &pack_id, move |progress| {
            let _ = app_for_events.emit(EVENT_PACK_PROGRESS, &progress);
        })
        .await
}

#[tauri::command]
pub async fn pack_verify(
    app: AppHandle,
    state: State<'_, AppState>,
    pack_id: String,
) -> AppResult<VerifyOutcome> {
    let pack = resolve_pack_from_catalog(&state, &pack_id).await?;
    let settings = state.settings();
    let alpha_pref = settings.effective_alpha(&pack_id);
    let (url, effective_alpha) = manifest_url_for_pack(&pack, alpha_pref);
    let app_for_events = app.clone();
    state
        .pack
        .verify(
            &state.paths,
            &pack_id,
            url,
            effective_alpha,
            move |progress| {
                let _ = app_for_events.emit(EVENT_VERIFY_PROGRESS, &progress);
            },
        )
        .await
}

#[tauri::command]
pub async fn pack_cancel(state: State<'_, AppState>, pack_id: String) -> AppResult<()> {
    state.pack.cancel(&pack_id).await;
    Ok(())
}

#[tauri::command]
pub async fn pack_uninstall(
    state: State<'_, AppState>,
    pack_id: String,
    keep_user_data: bool,
) -> AppResult<PackSnapshot> {
    state
        .pack
        .uninstall(&state.paths, &pack_id, keep_user_data)
        .await
}

#[tauri::command]
pub async fn accounts_list(state: State<'_, AppState>) -> AppResult<AccountsSnapshot> {
    let active = state.settings().active_account;
    Ok(state.accounts.snapshot(active).await)
}

#[tauri::command]
pub async fn account_add_offline(
    state: State<'_, AppState>,
    username: String,
) -> AppResult<AccountsSnapshot> {
    let record = state.accounts.add_offline(&username).await?;
    state.set_active_account(Some(record.id.clone()));
    Ok(state.accounts.snapshot(Some(record.id)).await)
}

#[tauri::command]
pub async fn account_login_microsoft(
    app: AppHandle,
    state: State<'_, AppState>,
) -> AppResult<AccountsSnapshot> {
    let app_for_url = app.clone();
    let record = state
        .accounts
        .login_microsoft(move |url| {
            app_for_url
                .opener()
                .open_url(url, None::<&str>)
                .map_err(|e| AppError::msg(format!("No se pudo abrir el navegador: {e}")))
        })
        .await?;
    state.set_active_account(Some(record.id.clone()));
    Ok(state.accounts.snapshot(Some(record.id)).await)
}

#[tauri::command]
pub async fn account_cancel_login(state: State<'_, AppState>) -> AppResult<()> {
    state.accounts.cancel_microsoft_login().await;
    Ok(())
}

#[tauri::command]
pub async fn account_select(
    state: State<'_, AppState>,
    account_id: String,
) -> AppResult<AccountsSnapshot> {
    let exists = state
        .accounts
        .snapshot(None)
        .await
        .accounts
        .iter()
        .any(|a| a.id == account_id);
    if !exists {
        return Err(AppError::msg("La cuenta seleccionada no existe."));
    }
    state.set_active_account(Some(account_id.clone()));
    Ok(state.accounts.snapshot(Some(account_id)).await)
}

#[tauri::command]
pub async fn account_remove(
    state: State<'_, AppState>,
    account_id: String,
) -> AppResult<AccountsSnapshot> {
    let current_active = state.settings().active_account;
    let fallback_next = state.accounts.remove(&account_id).await?;
    let next_active = if current_active.as_deref() == Some(account_id.as_str()) {
        fallback_next
    } else {
        current_active
    };
    state.set_active_account(next_active.clone());
    Ok(state.accounts.snapshot(next_active).await)
}

#[tauri::command]
pub async fn launch_game(
    app: AppHandle,
    state: State<'_, AppState>,
    pack_id: String,
) -> AppResult<String> {
    validate_pack_id(&pack_id)?;
    let settings = state.settings();
    let active_id = settings.active_account.clone().ok_or_else(|| {
        AppError::msg(
            "Agrega o selecciona una cuenta (Microsoft u Offline) antes de jugar.",
        )
    })?;

    let pack_name = state
        .catalog
        .read()
        .await
        .as_ref()
        .and_then(|c| c.find_pack(&pack_id))
        .map(|p| p.name.clone())
        .or_else(|| external::read_external_meta(&state.paths, &pack_id).map(|m| m.name))
        .unwrap_or_else(|| pack_id.clone());

    let account = state
        .accounts
        .resolve_for_launch(Some(active_id))
        .await?;
    let memory_mb = settings.effective_memory_mb(&pack_id);
    let paths = state.paths.clone();
    let app_progress = app.clone();
    let app_state = app.clone();

    state
        .launcher
        .prepare_and_launch(
            paths,
            pack_id,
            pack_name,
            memory_mb,
            account,
            move |progress| {
                let _ = app_progress.emit(EVENT_LAUNCH_PROGRESS, &progress);
            },
            move |ev| {
                let _ = app_state.emit(EVENT_LAUNCH_STATE, &ev);
            },
        )
        .await
}
