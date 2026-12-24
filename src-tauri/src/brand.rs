//! Central brand & infrastructure constants for RaidZone Launcher.
//!
//! When the final CDN domain or Azure Entra ID Client ID is ready, update the constants here
//! (and `plugins.updater.endpoints` in `src-tauri/tauri.conf.json`).

#[allow(dead_code)]
pub const APP_NAME: &str = "RaidZone";
pub const USER_AGENT: &str = "RaidZone-Launcher/1";
pub const KEYRING_SERVICE: &str = "com.raidzone.launcher";

/// RaidZone CDN base URL (no trailing slash).
pub const CDN_BASE_URL: &str = "https://cdn.raidzone.online";
pub const CATALOG_URL: &str = "https://cdn.raidzone.online/catalog.json";
pub const META_BASE_URL: &str = "https://cdn.raidzone.online/meta/v1/";

pub const DISCORD_URL: &str = "https://discord.gg/uDSpwdBfnt";

/// Application (client) ID from Microsoft Entra ID registration for RaidZone Launcher.
pub const MS_CLIENT_ID: &str = "21a7baea-b371-4c7d-b5ca-dbd8d5126e6a";
