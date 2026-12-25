import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

export type Language = "es" | "en";

export interface PackOverride {
  memoryMb?: number | null;
  alphaChannel?: boolean | null;
}

export interface Settings {
  language: Language;
  memoryMb: number;
  alphaChannel: boolean;
  activeAccount: string | null;
  selectedPackId: string | null;
  packOverrides: Record<string, PackOverride>;
  pinnedPacks: string[];
  hiddenFromRail: string[];
}

export interface AppInfo {
  version: string;
  os: string;
  arch: string;
  dataDir: string;
  instancesDir: string;
  portable: boolean;
  totalMemoryMb: number;
  minMemoryMb: number;
  maxMemoryMb: number;
  discordUrl: string;
  cdnBaseUrl: string;
}

export type CatalogPackStatus = "active" | "coming_soon" | "archived";

export interface ChangelogEntry {
  version: string;
  date: string;
  title: string;
  changes: string[];
}

export interface CatalogPack {
  id: string;
  name: string;
  tagline: string;
  description: string;
  iconUrl: string | null;
  bannerUrl: string | null;
  accentColor: string | null;
  tags: string[];
  minecraft: string;
  loader: string;
  recommendedRamMb: number;
  serverAddress: string | null;
  latestVersion: string | null;
  status: CatalogPackStatus;
  featured: boolean;
  manifestUrl: string;
  alphaManifestUrl: string | null;
  changelog: ChangelogEntry[];
}

export interface CatalogSnapshot {
  packs: CatalogPack[];
  installedPackIds: string[];
  source: "remote" | "cache" | "fallback" | string;
  warning: string | null;
}

export type PackState =
  | "idle"
  | "checking"
  | "download"
  | "update"
  | "ready"
  | "installing"
  | "verifying"
  | "failed";

export interface PackSnapshot {
  packId: string;
  state: PackState;
  alphaChannel: boolean;
  remoteVersion: string | null;
  installedVersion: string | null;
  installedChannel: string | null;
  minecraft: string | null;
  loader: string | null;
  java: number | null;
  pendingFiles: number;
  pendingBytes: number;
  totalFiles: number;
  isInstalled: boolean;
  canPlayOffline: boolean;
  error: string | null;
}

export interface DownloadProgress {
  packId: string;
  completedBytes: number;
  totalBytes: number;
  completedFiles: number;
  totalFiles: number;
  speedBps: number;
}

export interface VerifyProgress {
  packId: string;
  percent: number;
  checkedFiles: number;
  totalFiles: number;
}

export interface VerifyOutcome {
  mismatches: number;
  snapshot: PackSnapshot;
}

export type AccountKind = "microsoft" | "offline";

export interface AccountRecord {
  id: string;
  kind: AccountKind;
  username: string;
  uuid: string;
  skinUrl: string | null;
  expiresAt: number | null;
}

export interface AccountsSnapshot {
  accounts: AccountRecord[];
  activeAccountId: string | null;
}

export interface LaunchProgress {
  packId: string;
  phase: string;
  percent: number;
  detail: string;
}

export interface LaunchStateEvent {
  packId: string;
  state: "running" | "exited" | "failed" | string;
  exitCode: number | null;
  logFile: string | null;
  error: string | null;
}

export const ipc = {
  appInfo: () => invoke<AppInfo>("app_info"),
  getSettings: () => invoke<Settings>("get_settings"),
  saveSettings: (settings: Settings) => invoke<Settings>("save_settings", { settings }),

  catalogRefresh: () => invoke<CatalogSnapshot>("catalog_refresh"),
  openDiscord: () => invoke<void>("open_discord"),

  packStatus: (packId: string) => invoke<PackSnapshot>("pack_status", { packId }),
  packCheck: (packId: string) => invoke<PackSnapshot>("pack_check", { packId }),
  packInstall: (packId: string) => invoke<PackSnapshot>("pack_install", { packId }),
  packVerify: (packId: string) => invoke<VerifyOutcome>("pack_verify", { packId }),
  packCancel: (packId: string) => invoke<void>("pack_cancel", { packId }),
  packUninstall: (packId: string, keepUserData: boolean) =>
    invoke<PackSnapshot>("pack_uninstall", { packId, keepUserData }),

  openGameDir: (packId: string) => invoke<void>("open_game_dir", { packId }),
  openLogsDir: (packId: string) => invoke<void>("open_logs_dir", { packId }),
  readLatestLog: (packId: string) => invoke<string>("read_latest_log", { packId }),

  accountsList: () => invoke<AccountsSnapshot>("accounts_list"),
  accountAddOffline: (username: string) =>
    invoke<AccountsSnapshot>("account_add_offline", { username }),
  accountLoginMicrosoft: () => invoke<AccountsSnapshot>("account_login_microsoft"),
  accountCancelLogin: () => invoke<void>("account_cancel_login"),
  accountSelect: (accountId: string) =>
    invoke<AccountsSnapshot>("account_select", { accountId }),
  accountRemove: (accountId: string) =>
    invoke<AccountsSnapshot>("account_remove", { accountId }),

  launchGame: (packId: string) => invoke<string>("launch_game", { packId }),

  onPackProgress: (cb: (p: DownloadProgress) => void): Promise<UnlistenFn> =>
    listen<DownloadProgress>("pack://progress", (e) => cb(e.payload)),
  onVerifyProgress: (cb: (p: VerifyProgress) => void): Promise<UnlistenFn> =>
    listen<VerifyProgress>("pack://verify-progress", (e) => cb(e.payload)),
  onLaunchProgress: (cb: (p: LaunchProgress) => void): Promise<UnlistenFn> =>
    listen<LaunchProgress>("launch://progress", (e) => cb(e.payload)),
  onLaunchState: (cb: (s: LaunchStateEvent) => void): Promise<UnlistenFn> =>
    listen<LaunchStateEvent>("launch://state", (e) => cb(e.payload)),
};
