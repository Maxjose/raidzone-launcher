//! RaidZone Launcher backend (Tauri v2, multi-modpack).
//!
//! Module map:
//! - `brand`     central brand, CDN, Discord and Azure client ID constants
//! - `paths`     per-OS data folders (Windows / macOS), portable mode and per-pack isolation
//! - `config`    persistent global + per-pack settings
//! - `catalog`   remote `catalog.json` with ETag caching and starter fallback
//! - `accounts`  Microsoft OAuth2 PKCE + Offline (UUID v3) accounts
//! - `updater`   per-pack manifest, 16-way SHA-256 downloader, verify and uninstall
//! - `minecraft` shared Java/libraries/assets + per-pack Forge/NeoForge launch
//! - `commands`  IPC commands exposed to the web interface

mod accounts;
mod brand;
mod catalog;
mod commands;
mod config;
mod error;
mod external;
mod minecraft;
mod paths;
mod state;
mod updater;

use tauri::Manager;

pub fn run() {
    tauri::Builder::default()
        .plugin(
            tauri_plugin_log::Builder::new()
                .targets([
                    tauri_plugin_log::Target::new(tauri_plugin_log::TargetKind::Stdout),
                    tauri_plugin_log::Target::new(tauri_plugin_log::TargetKind::LogDir {
                        file_name: Some("launcher".into()),
                    }),
                ])
                .level(log::LevelFilter::Info)
                .max_file_size(2_000_000)
                .rotation_strategy(tauri_plugin_log::RotationStrategy::KeepOne)
                .build(),
        )
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            let paths = paths::DataPaths::resolve(app.handle())?;
            paths.ensure()?;
            let settings = config::Settings::load(&paths.settings_file());
            log::info!(
                "RaidZone Launcher {} ({}/{}) data={} portable={}",
                app.package_info().version,
                std::env::consts::OS,
                std::env::consts::ARCH,
                paths.root.display(),
                paths.portable
            );
            app.manage(state::AppState::new(paths, settings));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::app_info,
            commands::get_settings,
            commands::save_settings,
            commands::catalog_refresh,
            commands::open_discord,
            commands::open_external_url,
            commands::external_installed_list,
            commands::external_search,
            commands::external_versions,
            commands::external_project_detail,
            commands::external_install,
            commands::open_game_dir,
            commands::open_logs_dir,
            commands::read_latest_log,
            commands::pack_status,
            commands::pack_check,
            commands::pack_install,
            commands::pack_verify,
            commands::pack_cancel,
            commands::pack_uninstall,
            commands::accounts_list,
            commands::account_add_offline,
            commands::account_login_microsoft,
            commands::account_cancel_login,
            commands::account_select,
            commands::account_remove,
            commands::launch_game,
        ])
        .run(tauri::generate_context!())
        .expect("error while running the RaidZone launcher");
}
