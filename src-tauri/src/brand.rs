//! Central brand, infrastructure and feature-flag constants for RaidZone Launcher.

#[allow(dead_code)]
pub const APP_NAME: &str = "RaidZone";
pub const USER_AGENT: &str = "RaidZone-Launcher/1 (https://raidzone.online)";
pub const KEYRING_SERVICE: &str = "com.raidzone.launcher";

/// RaidZone CDN base URL (no trailing slash).
pub const CDN_BASE_URL: &str = "https://cdn.raidzone.online";
pub const CATALOG_URL: &str = "https://cdn.raidzone.online/catalog.json";
pub const META_BASE_URL: &str = "https://cdn.raidzone.online/meta/v1/";
pub const PRISM_META_BASE_URL: &str = "https://meta.prismlauncher.org/v1/";

pub const DISCORD_URL: &str = "https://discord.gg/uDSpwdBfnt";

/// Application (client) ID from Microsoft Entra ID registration for RaidZone Launcher.
pub const MS_CLIENT_ID: &str = "21a7baea-b371-4c7d-b5ca-dbd8d5126e6a";

// ==================== EXTERNAL PROVIDER FEATURE FLAGS ====================
// Flip either boolean to `false` to disable the tab & backend endpoints cleanly.
pub const ENABLE_MODRINTH: bool = true;
pub const ENABLE_CURSEFORGE: bool = true;

/// Modrinth public API v2 base URL (no API key required).
pub const MODRINTH_API_BASE: &str = "https://api.modrinth.com/v2";

/// CurseForge API v1 base URL (Cloudflare Worker proxy holding the encrypted x-api-key).
pub const CURSEFORGE_API_BASE: &str = "https://cf-api.raidzone.online/v1";
/// CurseForge API Key (empty because `cf-api.raidzone.online` injects `x-api-key` server-side).
pub const CURSEFORGE_API_KEY: &str = "";
