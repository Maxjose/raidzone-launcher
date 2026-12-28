import "./styles/main.css";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { check as checkLauncherUpdate, type Update } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";

import logoUrl from "./assets/logo.png";
import rzMarkUrl from "./assets/rz-mark.png";
import {
  ipc,
  type AccountsSnapshot,
  type AppInfo,
  type CatalogPack,
  type CatalogSnapshot,
  type DownloadProgress,
  type ExternalProjectDetail,
  type ExternalSearchHit,
  type ExternalSource,
  type ExternalVersion,
  type InstalledExternalPack,
  type LaunchProgress,
  type ManualDownloadItem,
  type PackSnapshot,
  type Settings,
  type VerifyProgress,
} from "./ipc";
import { t } from "./i18n";

type DetailTab = "overview" | "changelog" | "options";
type ModalKind =
  | null
  | "accounts"
  | "settings"
  | "logs"
  | "uninstall"
  | "ext-versions"
  | "manual-downloads";
type ExploreViewMode = "banners" | "icons" | "list";
type MainView = "explore" | "pack" | "modrinth" | "curseforge" | "external-pack";

function loadExploreView(): ExploreViewMode {
  try {
    const v = localStorage.getItem("rz_explore_view");
    if (v === "icons" || v === "list" || v === "banners") return v;
  } catch {
    // ignore
  }
  return "banners";
}

interface UiState {
  info: AppInfo | null;
  settings: Settings;
  catalog: CatalogSnapshot | null;
  accounts: AccountsSnapshot;
  snapshots: Record<string, PackSnapshot>;
  downloadProgress: Record<string, DownloadProgress | null>;
  verifyProgress: Record<string, VerifyProgress | null>;
  launchProgress: Record<string, LaunchProgress | null>;
  runningPackId: string | null;

  view: MainView;
  selectedPackId: string | null;
  detailTab: DetailTab;
  exploreView: ExploreViewMode;
  searchQuery: string;
  activeFilter: string;

  // External providers (Modrinth & CurseForge)
  externalInstalled: InstalledExternalPack[];
  extQuery: Record<ExternalSource, string>;
  extMcVersion: Record<ExternalSource, string>;
  extLoader: Record<ExternalSource, string>;
  extResults: Record<ExternalSource, ExternalSearchHit[]>;
  extLoading: Record<ExternalSource, boolean>;
  extLoadedOnce: Record<ExternalSource, boolean>;
  extError: Record<ExternalSource, string | null>;
  extInstallingPackId: string | null;
  activeExternalTarget: {
    source: ExternalSource;
    projectId: string;
    slug: string;
    packId: string;
    name: string;
    tagline: string;
    author: string;
    iconUrl: string | null;
    bannerUrl: string | null;
    downloads: number | null;
    categories: string[];
    mcVersions: string[];
    loaders: string[];
  } | null;
  activeExternalDetail: ExternalProjectDetail | null;
  activeExternalVersions: ExternalVersion[];
  activeExternalLoading: boolean;
  externalReturnView: "explore" | "modrinth" | "curseforge";
  extPickerTarget: {
    source: ExternalSource;
    projectId: string;
    slug: string;
    packId: string;
    name: string;
    tagline: string;
    iconUrl: string | null;
    bannerUrl: string | null;
  } | null;
  extPickerVersions: ExternalVersion[];
  extPickerLoading: boolean;
  manualDownloads: ManualDownloadItem[];
  manualDownloadsPackId: string | null;

  modal: ModalKind;
  msLoginBusy: boolean;
  offlineInput: string;
  modalError: string | null;
  globalError: string | null;
  infoBanner: string | null;

  logsContent: string;
  copiedIp: boolean;
  uninstallKeepData: boolean;

  launcherUpdate: Update | null;
  launcherUpdating: boolean;
  launcherUpdateMsg: string | null;

  contextMenu: { packId: string; x: number; y: number } | null;
}

const state: UiState = {
  info: null,
  settings: {
    language: "es",
    memoryMb: 6144,
    alphaChannel: false,
    activeAccount: null,
    selectedPackId: null,
    packOverrides: {},
    pinnedPacks: [],
    hiddenFromRail: [],
  },
  catalog: null,
  accounts: { accounts: [], activeAccountId: null },
  snapshots: {},
  downloadProgress: {},
  verifyProgress: {},
  launchProgress: {},
  runningPackId: null,

  view: "explore",
  selectedPackId: null,
  detailTab: "overview",
  exploreView: loadExploreView(),
  searchQuery: "",
  activeFilter: "all",

  externalInstalled: [],
  extQuery: { modrinth: "", curseforge: "" },
  extMcVersion: { modrinth: "", curseforge: "" },
  extLoader: { modrinth: "", curseforge: "" },
  extResults: { modrinth: [], curseforge: [] },
  extLoading: { modrinth: false, curseforge: false },
  extLoadedOnce: { modrinth: false, curseforge: false },
  extError: { modrinth: null, curseforge: null },
  extInstallingPackId: null,
  activeExternalTarget: null,
  activeExternalDetail: null,
  activeExternalVersions: [],
  activeExternalLoading: false,
  externalReturnView: "explore",
  extPickerTarget: null,
  extPickerVersions: [],
  extPickerLoading: false,
  manualDownloads: [],
  manualDownloadsPackId: null,

  modal: null,
  msLoginBusy: false,
  offlineInput: "",
  modalError: null,
  globalError: null,
  infoBanner: null,

  logsContent: "",
  copiedIp: false,
  uninstallKeepData: true,

  launcherUpdate: null,
  launcherUpdating: false,
  launcherUpdateMsg: null,

  contextMenu: null,
};

function esc(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(1)} MB`;
  return `${(mb / 1024).toFixed(2)} GB`;
}

function formatRam(mb: number): string {
  return `${(mb / 1024).toFixed(mb % 1024 === 0 ? 0 : 1)} GB (${mb} MB)`;
}

function formatDownloads(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

function errMsg(err: unknown): string {
  if (typeof err === "string") return err;
  if (err && typeof err === "object" && "message" in err) {
    return String((err as { message: unknown }).message);
  }
  return String(err);
}

function monogram(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return name.slice(0, 2).toUpperCase() || "RZ";
}

function activeAccount() {
  return (
    state.accounts.accounts.find((a) => a.id === state.accounts.activeAccountId) ?? null
  );
}

function selectedPack(): CatalogPack | null {
  if (!state.catalog || !state.selectedPackId) return null;
  return state.catalog.packs.find((p) => p.id === state.selectedPackId) ?? null;
}

function selectedExternalPack(): InstalledExternalPack | null {
  if (!state.selectedPackId) return null;
  return state.externalInstalled.find((p) => p.packId === state.selectedPackId) ?? null;
}

function isInstalled(packId: string): boolean {
  if (state.externalInstalled.some((e) => e.packId === packId)) return true;
  const snap = state.snapshots[packId];
  if (snap) return snap.isInstalled;
  return state.catalog?.installedPackIds.includes(packId) ?? false;
}

function isPinned(packId: string): boolean {
  return (state.settings.pinnedPacks ?? []).includes(packId);
}

function isShownInRail(packId: string): boolean {
  if (isPinned(packId)) return true;
  if (!isInstalled(packId)) return false;
  return !(state.settings.hiddenFromRail ?? []).includes(packId);
}

interface RailEntry {
  id: string;
  name: string;
  iconUrl: string | null;
  external: boolean;
}

function railPacks(): RailEntry[] {
  const official = (state.catalog?.packs ?? []).map((p) => ({
    id: p.id,
    name: p.name,
    iconUrl: p.iconUrl,
    external: false,
  }));
  const external = state.externalInstalled.map((e) => ({
    id: e.packId,
    name: e.name,
    iconUrl: e.iconUrl,
    external: true,
  }));
  const all = [...official, ...external];
  const byId = new Map(all.map((p) => [p.id, p]));
  const result: RailEntry[] = [];
  const added = new Set<string>();

  for (const id of state.settings.pinnedPacks ?? []) {
    const p = byId.get(id);
    if (p && !added.has(id)) {
      result.push(p);
      added.add(id);
    }
  }
  const hidden = new Set(state.settings.hiddenFromRail ?? []);
  for (const p of all) {
    if (!added.has(p.id) && isInstalled(p.id) && !hidden.has(p.id)) {
      result.push(p);
      added.add(p.id);
    }
  }
  return result;
}

async function pinPackToTop(packId: string) {
  const pinned = (state.settings.pinnedPacks ?? []).filter((id) => id !== packId);
  pinned.unshift(packId);
  state.settings.pinnedPacks = pinned;
  state.settings.hiddenFromRail = (state.settings.hiddenFromRail ?? []).filter(
    (id) => id !== packId
  );
  state.contextMenu = null;
  state.settings = await ipc.saveSettings(state.settings);
  render();
}

async function unpinPack(packId: string) {
  state.settings.pinnedPacks = (state.settings.pinnedPacks ?? []).filter(
    (id) => id !== packId
  );
  state.contextMenu = null;
  state.settings = await ipc.saveSettings(state.settings);
  render();
}

async function removePackFromRail(packId: string) {
  state.settings.pinnedPacks = (state.settings.pinnedPacks ?? []).filter(
    (id) => id !== packId
  );
  const hidden = new Set(state.settings.hiddenFromRail ?? []);
  hidden.add(packId);
  state.settings.hiddenFromRail = Array.from(hidden);
  state.contextMenu = null;
  state.settings = await ipc.saveSettings(state.settings);
  render();
}

async function togglePackFavorite(packId: string) {
  if (isShownInRail(packId)) {
    await removePackFromRail(packId);
  } else {
    await pinPackToTop(packId);
  }
}

function effectiveRam(packId: string): number {
  return state.settings.packOverrides[packId]?.memoryMb ?? state.settings.memoryMb;
}

function effectiveAlpha(packId: string): boolean {
  return state.settings.packOverrides[packId]?.alphaChannel ?? state.settings.alphaChannel;
}

async function refreshCatalogAndPacks() {
  try {
    const cat = await ipc.catalogRefresh();
    state.catalog = cat;
    state.globalError = null;
    for (const pack of cat.packs) {
      try {
        state.snapshots[pack.id] = await ipc.packStatus(pack.id);
      } catch {
        // Ignore individual status failure
      }
    }
    render();
    // Background check for active packs
    for (const pack of cat.packs) {
      if (pack.status === "active") {
        void checkPack(pack.id, true);
      }
    }
  } catch (err) {
    state.globalError = errMsg(err);
    render();
  }
}

async function checkPack(packId: string, silent = false) {
  const pack = state.catalog?.packs.find((p) => p.id === packId);
  if (!pack || pack.status === "coming_soon") return;
  if (!silent) {
    state.globalError = null;
  }
  try {
    const snap = await ipc.packCheck(packId);
    state.snapshots[packId] = snap;
  } catch (err) {
    if (!silent) state.globalError = errMsg(err);
  }
  render();
}

async function openExternalDetailView(
  target: NonNullable<UiState["activeExternalTarget"]>,
  returnView: "explore" | "modrinth" | "curseforge"
) {
  state.view = "external-pack";
  state.selectedPackId = target.packId;
  state.detailTab = "overview";
  state.activeExternalTarget = target;
  state.activeExternalDetail = null;
  state.activeExternalVersions = [];
  state.activeExternalLoading = true;
  state.externalReturnView = returnView;
  render();

  const requestPackId = target.packId;
  const [detailRes, versionsRes] = await Promise.allSettled([
    ipc.externalProjectDetail(target.source, target.projectId),
    ipc.externalVersions(target.source, target.projectId),
  ]);
  if (state.selectedPackId !== requestPackId) return;

  if (detailRes.status === "fulfilled") {
    state.activeExternalDetail = detailRes.value;
    if (!target.bannerUrl && detailRes.value.bannerUrl) {
      target.bannerUrl = detailRes.value.bannerUrl;
    }
  }
  if (versionsRes.status === "fulfilled") {
    state.activeExternalVersions = versionsRes.value;
  }
  state.activeExternalLoading = false;
  render();
}

async function openPackView(packId: string) {
  const ext = state.externalInstalled.find((e) => e.packId === packId);
  if (ext) {
    state.settings.selectedPackId = packId;
    void ipc.saveSettings(state.settings).catch(() => {});
    await openExternalDetailView(
      {
        source: ext.source,
        projectId: ext.projectId,
        slug: ext.slug,
        packId: ext.packId,
        name: ext.name,
        tagline: ext.tagline,
        author: "",
        iconUrl: ext.iconUrl,
        bannerUrl: ext.bannerUrl,
        downloads: null,
        categories: [],
        mcVersions: [ext.minecraft],
        loaders: [ext.loader],
      },
      "explore"
    );
    return;
  }

  state.view = "pack";
  state.selectedPackId = packId;
  state.detailTab = "overview";
  state.copiedIp = false;
  state.settings.selectedPackId = packId;
  void ipc.saveSettings(state.settings).catch(() => {});
  render();

  const pack = selectedPack();
  if (pack && pack.status === "active") {
    const snap = state.snapshots[packId];
    if (!snap || snap.state === "idle" || snap.state === "failed") {
      await checkPack(packId, true);
    }
  }
}

async function openExternalBrowser(source: ExternalSource) {
  state.view = source;
  render();
  if (!state.extLoadedOnce[source]) {
    if (source === "curseforge" && !state.info?.curseforgeConfigured) return;
    await searchExternal(source);
  }
}

async function searchExternal(source: ExternalSource) {
  state.extLoading[source] = true;
  state.extError[source] = null;
  render();
  try {
    state.extResults[source] = await ipc.externalSearch(
      source,
      state.extQuery[source],
      state.extMcVersion[source] || undefined,
      state.extLoader[source] || undefined,
      0,
      24
    );
    state.extLoadedOnce[source] = true;
  } catch (err) {
    state.extError[source] = errMsg(err);
  } finally {
    state.extLoading[source] = false;
    render();
  }
}

async function installExternalVersion(
  versionId: string,
  explicitTarget?: NonNullable<UiState["extPickerTarget"]>
) {
  const target = explicitTarget ?? state.extPickerTarget;
  if (!target || state.extInstallingPackId) return;
  state.modal = null;
  state.globalError = null;
  state.infoBanner = null;
  state.extInstallingPackId = target.packId;
  state.downloadProgress[target.packId] = null;
  render();
  try {
    const outcome = await ipc.externalInstall({
      source: target.source,
      projectId: target.projectId,
      slug: target.slug,
      versionId,
      name: target.name,
      tagline: target.tagline,
      iconUrl: target.iconUrl,
      bannerUrl: target.bannerUrl,
    });
    state.externalInstalled = await ipc.externalInstalledList();
    if ((state.settings.hiddenFromRail ?? []).includes(outcome.installed.packId)) {
      state.settings.hiddenFromRail = state.settings.hiddenFromRail.filter(
        (id) => id !== outcome.installed.packId
      );
      state.settings = await ipc.saveSettings(state.settings);
    }
    state.view = "external-pack";
    state.selectedPackId = outcome.installed.packId;
    if (outcome.manualDownloads.length > 0) {
      state.manualDownloads = outcome.manualDownloads;
      state.manualDownloadsPackId = outcome.installed.packId;
      state.modal = "manual-downloads";
    }
  } catch (err) {
    state.globalError = errMsg(err);
  } finally {
    state.extInstallingPackId = null;
    state.downloadProgress[target.packId] = null;
    render();
  }
}

async function handleLaunchById(packId: string) {
  if (!activeAccount()) {
    state.modal = "accounts";
    state.modalError = null;
    render();
    return;
  }
  state.globalError = null;
  state.infoBanner = null;
  state.runningPackId = packId;
  render();
  try {
    await ipc.launchGame(packId);
    try {
      await getCurrentWindow().minimize();
    } catch {
      // ignore
    }
  } catch (err) {
    state.runningPackId = null;
    state.launchProgress[packId] = null;
    state.globalError = errMsg(err);
    render();
  }
}

async function handlePrimaryAction(pack: CatalogPack) {
  const snap = state.snapshots[pack.id];
  if (pack.status === "coming_soon") return;

  if (snap?.state === "installing" || snap?.state === "verifying") {
    await ipc.packCancel(pack.id);
    return;
  }

  if (state.runningPackId === pack.id) return;

  if (!snap || snap.state === "idle" || snap.state === "failed") {
    if (snap?.canPlayOffline && snap.isInstalled && snap.state === "failed") {
      await handleLaunch(pack);
      return;
    }
    await checkPack(pack.id);
    const refreshed = state.snapshots[pack.id];
    if (refreshed && (refreshed.state === "download" || refreshed.state === "update")) {
      await handleInstall(pack.id);
    }
    return;
  }

  if (snap.state === "download" || snap.state === "update") {
    await handleInstall(pack.id);
    return;
  }

  if (snap.state === "ready") {
    await handleLaunch(pack);
  }
}

async function handleInstall(packId: string) {
  state.globalError = null;
  state.infoBanner = null;
  try {
    const snap = await ipc.packInstall(packId);
    state.snapshots[packId] = snap;
    state.downloadProgress[packId] = null;
    if (state.catalog && !state.catalog.installedPackIds.includes(packId)) {
      state.catalog.installedPackIds.push(packId);
    }
    if ((state.settings.hiddenFromRail ?? []).includes(packId)) {
      state.settings.hiddenFromRail = state.settings.hiddenFromRail.filter(
        (id) => id !== packId
      );
      state.settings = await ipc.saveSettings(state.settings);
    }
  } catch (err) {
    state.downloadProgress[packId] = null;
    state.globalError = errMsg(err);
    try {
      state.snapshots[packId] = await ipc.packStatus(packId);
    } catch {
      // ignore
    }
  }
  render();
}

async function handleVerify(packId: string) {
  state.globalError = null;
  state.infoBanner = null;
  const s = t(state.settings.language);
  try {
    const outcome = await ipc.packVerify(packId);
    state.snapshots[packId] = outcome.snapshot;
    state.verifyProgress[packId] = null;
    state.infoBanner = outcome.mismatches === 0 ? s.verifyOk : `${s.verifyFound} (${outcome.mismatches})`;
  } catch (err) {
    state.verifyProgress[packId] = null;
    state.globalError = errMsg(err);
  }
  render();
}

async function handleLaunch(pack: CatalogPack) {
  if (!activeAccount()) {
    state.modal = "accounts";
    state.modalError = null;
    render();
    return;
  }
  state.globalError = null;
  state.infoBanner = null;
  state.runningPackId = pack.id;
  render();
  try {
    await ipc.launchGame(pack.id);
    try {
      await getCurrentWindow().minimize();
    } catch {
      // ignore minimize errors
    }
  } catch (err) {
    state.runningPackId = null;
    state.launchProgress[pack.id] = null;
    state.globalError = errMsg(err);
    render();
  }
}

async function handleUninstall(packId: string) {
  state.globalError = null;
  try {
    const snap = await ipc.packUninstall(packId, state.uninstallKeepData);
    state.snapshots[packId] = snap;
    if (state.catalog) {
      state.catalog.installedPackIds = state.catalog.installedPackIds.filter(
        (id) => id !== packId
      );
    }
    const wasExternal = state.externalInstalled.some((e) => e.packId === packId);
    state.externalInstalled = await ipc.externalInstalledList();
    state.modal = null;
    if (wasExternal && state.view === "external-pack" && state.selectedPackId === packId) {
      state.view = "explore";
      state.selectedPackId = null;
    }
  } catch (err) {
    state.modalError = errMsg(err);
  }
  render();
}

async function checkSelfUpdate(manual = false) {
  const s = t(state.settings.language);
  try {
    const update = await checkLauncherUpdate();
    state.launcherUpdate = update;
    if (manual) {
      state.launcherUpdateMsg = update
        ? `${s.launcherUpdateReady}: v${update.version}`
        : s.launcherUpToDate;
    }
  } catch {
    if (manual) {
      state.launcherUpdateMsg = s.launcherUpToDate;
    }
  }
  render();
}

async function installSelfUpdate() {
  if (!state.launcherUpdate || state.launcherUpdating) return;
  state.launcherUpdating = true;
  render();
  try {
    await state.launcherUpdate.downloadAndInstall();
    await relaunch();
  } catch (err) {
    state.launcherUpdating = false;
    state.globalError = errMsg(err);
    render();
  }
}

/* ==================== RENDERING ==================== */

function renderRail(): string {
  const s = t(state.settings.language);
  const packs = railPacks();
  const packIcons = packs
    .map((pack) => {
      const snap = state.snapshots[pack.id];
      const installed = isInstalled(pack.id);
      const needsUpdate = snap?.state === "update";
      const isSelected =
        (state.view === "pack" || state.view === "external-pack") &&
        state.selectedPackId === pack.id;
      const dot = needsUpdate
        ? `<span class="rail-dot update"></span>`
        : installed
          ? `<span class="rail-dot installed"></span>`
          : "";
      const iconHtml = pack.iconUrl
        ? `<img class="rail-pack-img" src="${esc(pack.iconUrl)}" alt="${esc(pack.name)}" draggable="false" />`
        : `<span class="rail-pack-monogram">${esc(monogram(pack.name))}</span>`;
      return `
        <button class="rail-btn ${isSelected ? "active" : ""}" data-rail-pack="${esc(pack.id)}" data-open-pack="${esc(pack.id)}" title="${esc(pack.name)}">
          ${iconHtml}
          ${dot}
        </button>
      `;
    })
    .join("");

  return `
    <aside class="rail">
      <button class="rail-btn rz-home ${state.view === "explore" ? "active" : ""}" data-nav="home" title="${esc(s.raidzoneOfficialTooltip)}">
        <span class="rz-mark-icon" style="-webkit-mask-image:url('${rzMarkUrl}');mask-image:url('${rzMarkUrl}')"></span>
      </button>
      ${
        state.info?.enableModrinth
          ? `<button class="rail-btn modrinth ${state.view === "modrinth" ? "active" : ""}" data-nav="modrinth" title="${esc(s.modrinthTitle)}">
               <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor">
                 <path d="M12.252.004a11.78 11.768 0 0 0-8.92 3.73 11 10.999 0 0 0-2.17 3.11 11.37 11.359 0 0 0-1.16 5.169c0 1.42.17 2.5.6 3.77.24.759.77 1.899 1.17 2.529a12.3 12.298 0 0 0 8.85 5.639c.44.05 2.54.07 2.76.02.2-.04.22.1-.26-1.7l-.36-1.37-1.01-.06a8.5 8.489 0 0 1-5.18-1.8 5.34 5.34 0 0 1-1.3-1.26c0-.05.34-.28.74-.5a37.572 37.572 0 0 1 2.88-1.629c.03 0 .5.45 1.06.98l1 .97 2.07-.43 2.06-.43 1.47-1.47c.8-.8 1.48-1.5 1.48-1.52 0-.09-.42-1.63-.46-1.7-.04-.06-.2-.03-1.02.18-.53.13-1.2.3-1.45.4l-.48.15-.53.53-.53.53-.93.1-.93.07-.52-.5a2.7 2.7 0 0 1-.96-1.7l-.13-.6.43-.57c.68-.9.68-.9 1.46-1.1.4-.1.65-.2.83-.33.13-.099.65-.579 1.14-1.069l.9-.9-.7-.7-.7-.7-1.95.54c-1.07.3-1.96.53-1.97.53-.03 0-2.23 2.48-2.63 2.97l-.29.35.28 1.03c.16.56.3 1.16.31 1.34l.03.3-.34.23c-.37.23-2.22 1.3-2.84 1.63-.36.2-.37.2-.44.1-.08-.1-.23-.6-.32-1.03-.18-.86-.17-2.75.02-3.73a8.84 8.839 0 0 1 7.9-6.93c.43-.03.77-.08.78-.1.06-.17.5-2.999.47-3.039-.01-.02-.1-.02-.2-.03Zm3.68.67c-.2 0-.3.1-.37.38-.06.23-.46 2.42-.46 2.52 0 .04.1.11.22.16a8.51 8.499 0 0 1 2.99 2 8.38 8.379 0 0 1 2.16 3.449 6.9 6.9 0 0 1 .4 2.8c0 1.07 0 1.27-.1 1.73a9.37 9.369 0 0 1-1.76 3.769c-.32.4-.98 1.06-1.37 1.38-.38.32-1.54 1.1-1.7 1.14-.1.03-.1.06-.07.26.03.18.64 2.56.7 2.78l.06.06a12.07 12.058 0 0 0 7.27-9.4c.13-.77.13-2.58 0-3.4a11.96 11.948 0 0 0-5.73-8.578c-.7-.42-2.05-1.06-2.25-1.06Z"/>
               </svg>
             </button>`
          : ""
      }
      ${
        state.info?.enableCurseforge
          ? `<button class="rail-btn curseforge ${state.view === "curseforge" ? "active" : ""}" data-nav="curseforge" title="${esc(s.curseforgeTitle)}">
               <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor">
                 <path d="M18.326 9.2145S23.2261 8.4418 24 6.1882h-7.5066V4.4H0l2.0318 2.3576V9.173s5.1267-.2665 7.1098 1.2372c2.7146 2.516-3.053 5.917-3.053 5.917L5.0995 19.6c1.5465-1.4726 4.494-3.3775 9.8983-3.2857-2.0565.65-4.1245 1.6651-5.7344 3.2857h10.9248l-1.0288-3.2726s-7.918-4.6688-.8336-7.1127z"/>
               </svg>
             </button>`
          : ""
      }
      <div class="rail-divider"></div>
      <div class="rail-packs">${packIcons}</div>
      <div class="rail-divider"></div>
      <div class="rail-bottom">
        <button class="rail-btn discord" data-action="discord" title="${esc(s.discordTooltip)}">
          <svg width="22" height="22" viewBox="0 0 127.14 96.36" fill="currentColor">
            <path d="M107.7,8.07A105.15,105.15,0,0,0,81.47,0a72.06,72.06,0,0,0-3.36,6.83A97.68,97.68,0,0,0,49,6.83,72.37,72.37,0,0,0,45.64,0,105.89,105.89,0,0,0,19.39,8.09C2.79,32.65-1.71,56.6.54,80.21h0A105.73,105.73,0,0,0,32.71,96.36,77.7,77.7,0,0,0,39.6,85.25a68.42,68.42,0,0,1-10.85-5.18c.91-.66,1.8-1.34,2.66-2a75.57,75.57,0,0,0,64.32,0c.87.71,1.76,1.39,2.66,2a68.68,68.68,0,0,1-10.87,5.19,77,77,0,0,0,6.89,11.1A105.25,105.25,0,0,0,126.6,80.22h0C129.24,52.84,122.09,29.11,107.7,8.07ZM42.45,65.69C36.18,65.69,31,60,31,53s5-12.74,11.43-12.74S54,46,53.89,53,48.84,65.69,42.45,65.69Zm42.24,0C78.41,65.69,73.25,60,73.25,53s5-12.74,11.44-12.74S96.23,46,96.12,53,91.08,65.69,84.69,65.69Z"/>
          </svg>
        </button>
        <button class="rail-btn" data-open-modal="accounts" title="${esc(s.accounts)}">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path>
            <circle cx="12" cy="7" r="4"></circle>
          </svg>
        </button>
        <button class="rail-btn" data-open-modal="settings" title="${esc(s.settings)}">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <circle cx="12" cy="12" r="3"></circle>
            <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.604.852.997 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"></path>
          </svg>
        </button>
      </div>
    </aside>
  `;
}

function renderTopbar(): string {
  const s = t(state.settings.language);
  const acct = activeAccount();
  const pack = selectedPack();
  const extTarget = state.activeExternalTarget;
  const crumb =
    state.view === "pack" && pack
      ? pack.name
      : state.view === "external-pack" && extTarget
        ? extTarget.name
        : state.view === "modrinth"
          ? s.modrinthTitle
          : state.view === "curseforge"
            ? s.curseforgeTitle
            : s.explore;
  const updatePill = state.launcherUpdate
    ? `<button class="pill-btn update-pill" data-action="self-update" ${state.launcherUpdating ? "disabled" : ""}>
         ${state.launcherUpdating ? esc(s.launcherUpdating) : `↑ v${esc(state.launcherUpdate.version)}`}
       </button>`
    : "";

  return `
    <header class="topbar" data-tauri-drag-region>
      <div class="topbar-left" data-tauri-drag-region>
        <div class="topbar-brand" data-tauri-drag-region>RAID<span>ZONE</span></div>
        <span class="topbar-sep">/</span>
        <div class="topbar-crumb" data-tauri-drag-region>${esc(crumb)}</div>
      </div>
      <div class="topbar-right">
        ${updatePill}
        <button class="pill-btn" data-action="refresh-catalog" title="${esc(s.refreshCatalog)}">↻</button>
        <button class="pill-btn" data-open-modal="accounts">
          <span class="acct-dot ${acct ? acct.kind : ""}"></span>
          <span>${acct ? esc(acct.username) : esc(s.noAccount)}</span>
        </button>
        <div class="win-controls">
          <button class="win-btn" data-win="min" title="Minimizar">
            <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round">
              <line x1="2" y1="6" x2="10" y2="6"></line>
            </svg>
          </button>
          <button class="win-btn" data-win="max" title="Maximizar">
            <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.4">
              <rect x="2" y="2" width="8" height="8" rx="1"></rect>
            </svg>
          </button>
          <button class="win-btn close" data-win="close" title="Cerrar">
            <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round">
              <line x1="2.2" y1="2.2" x2="9.8" y2="9.8"></line>
              <line x1="9.8" y1="2.2" x2="2.2" y2="9.8"></line>
            </svg>
          </button>
        </div>
      </div>
    </header>
  `;
}

function renderNotices(): string {
  const bars: string[] = [];
  if (state.globalError) {
    bars.push(`
      <div class="notice-bar error">
        <span>${esc(state.globalError)}</span>
        <button class="btn btn-sm" data-action="clear-error">✕</button>
      </div>
    `);
  }
  if (state.infoBanner) {
    bars.push(`
      <div class="notice-bar">
        <span>${esc(state.infoBanner)}</span>
        <button class="btn btn-sm" data-action="clear-info">✕</button>
      </div>
    `);
  }
  if (state.catalog?.warning) {
    bars.push(`
      <div class="notice-bar">
        <span>${esc(state.catalog.warning)}</span>
      </div>
    `);
  }
  return bars.join("");
}

function packBadge(pack: CatalogPack): { cls: string; label: string } {
  const s = t(state.settings.language);
  const snap = state.snapshots[pack.id];
  if (pack.status === "coming_soon") return { cls: "coming_soon", label: s.statusComingSoon };
  if (pack.status === "archived") return { cls: "", label: s.statusArchived };
  if (snap?.state === "update") return { cls: "update", label: s.statusUpdate };
  if (isInstalled(pack.id)) return { cls: "installed", label: s.statusInstalled };
  return { cls: "", label: s.statusActive };
}

function renderExplore(): string {
  const s = t(state.settings.language);
  const packs = state.catalog?.packs ?? [];
  const featured = packs.find((p) => p.featured) ?? packs[0] ?? null;

  const allTags = Array.from(new Set(packs.flatMap((p) => p.tags))).slice(0, 6);
  const q = state.searchQuery.trim().toLowerCase();

  const filtered = packs.filter((pack) => {
    if (state.activeFilter === "installed" && !isInstalled(pack.id)) return false;
    if (
      state.activeFilter !== "all" &&
      state.activeFilter !== "installed" &&
      !pack.tags.includes(state.activeFilter)
    ) {
      return false;
    }
    if (!q) return true;
    const hay = `${pack.name} ${pack.tagline} ${pack.minecraft} ${pack.loader} ${pack.tags.join(" ")}`.toLowerCase();
    return hay.includes(q);
  });

  const heroHtml = featured
    ? `
      <section class="featured-hero">
        ${featured.bannerUrl ? `<img class="featured-hero-img" src="${esc(featured.bannerUrl)}" alt="" />` : ""}
        <div class="featured-hero-overlay"></div>
        <div class="featured-hero-body">
          <span class="featured-tag">${esc(s.featuredBadge)} · MC ${esc(featured.minecraft)}</span>
          <h2>${esc(featured.name)}</h2>
          <p>${esc(featured.tagline)}</p>
          <div class="featured-actions">
            <button class="btn btn-primary" data-open-pack="${esc(featured.id)}">${esc(s.viewPack)}</button>
            <span class="spec-val">${esc(featured.loader)}</span>
          </div>
        </div>
      </section>
    `
    : "";

  const chipsHtml = [
    `<button class="chip ${state.activeFilter === "all" ? "active" : ""}" data-filter="all">${esc(s.filterAll)}</button>`,
    `<button class="chip ${state.activeFilter === "installed" ? "active" : ""}" data-filter="installed">${esc(s.filterInstalled)}</button>`,
    ...allTags.map(
      (tag) =>
        `<button class="chip ${state.activeFilter === tag ? "active" : ""}" data-filter="${esc(tag)}">${esc(tag)}</button>`
    ),
  ].join("");

  let cardsHtml = "";
  if (filtered.length === 0) {
    cardsHtml = `<div class="empty-state">${esc(s.noPacksMatch)}</div>`;
  } else if (state.exploreView === "icons") {
    cardsHtml = `<div class="pack-grid-icons">${filtered
      .map((pack) => {
        const badge = packBadge(pack);
        const icon = pack.iconUrl
          ? `<img src="${esc(pack.iconUrl)}" alt="${esc(pack.name)}" />`
          : `<span class="rail-pack-monogram" style="font-size:22px">${esc(monogram(pack.name))}</span>`;
        return `
          <button class="pack-icon-card" data-open-pack="${esc(pack.id)}">
            <span class="pack-card-badge ${badge.cls}">${esc(badge.label)}</span>
            <div class="pack-icon-box xl">${icon}</div>
            <div>
              <h3 class="pack-card-title">${esc(pack.name)}</h3>
              <div class="pack-card-meta">MC ${esc(pack.minecraft)}</div>
            </div>
            <p class="pack-card-tagline">${esc(pack.tagline)}</p>
          </button>
        `;
      })
      .join("")}</div>`;
  } else if (state.exploreView === "list") {
    cardsHtml = `<div class="pack-list">${filtered
      .map((pack) => {
        const badge = packBadge(pack);
        const icon = pack.iconUrl
          ? `<img src="${esc(pack.iconUrl)}" alt="${esc(pack.name)}" />`
          : `<span class="rail-pack-monogram">${esc(monogram(pack.name))}</span>`;
        return `
          <button class="pack-list-row" data-open-pack="${esc(pack.id)}">
            <div class="pack-icon-box">${icon}</div>
            <div class="pack-list-info">
              <h3 class="pack-card-title">${esc(pack.name)}</h3>
              <p class="pack-list-desc">${esc(pack.tagline)}</p>
            </div>
            <div class="pack-list-right">
              <span class="pack-card-meta">MC ${esc(pack.minecraft)} · ${esc(pack.loader)}</span>
              <span class="pack-badge-inline ${badge.cls}">${esc(badge.label)}</span>
            </div>
          </button>
        `;
      })
      .join("")}</div>`;
  } else {
    cardsHtml = `<div class="pack-grid">${filtered
      .map((pack) => {
        const badge = packBadge(pack);
        const banner = pack.bannerUrl
          ? `<img src="${esc(pack.bannerUrl)}" alt="" />`
          : `<div class="pack-card-banner-fallback"><img src="${logoUrl}" alt="" /></div>`;
        const icon = pack.iconUrl
          ? `<img src="${esc(pack.iconUrl)}" alt="${esc(pack.name)}" />`
          : `<span class="rail-pack-monogram">${esc(monogram(pack.name))}</span>`;
        const tags = pack.tags
          .slice(0, 3)
          .map((tg) => `<span class="tag-pill">${esc(tg)}</span>`)
          .join("");
        return `
          <button class="pack-card" data-open-pack="${esc(pack.id)}">
            <div class="pack-card-banner">
              ${banner}
              <span class="pack-card-badge ${badge.cls}">${esc(badge.label)}</span>
            </div>
            <div class="pack-card-body">
              <div class="pack-card-head">
                <div class="pack-icon-box">${icon}</div>
                <div>
                  <h3 class="pack-card-title">${esc(pack.name)}</h3>
                  <div class="pack-card-meta">MC ${esc(pack.minecraft)} · ${esc(pack.loader)}</div>
                </div>
              </div>
              <p class="pack-card-tagline">${esc(pack.tagline)}</p>
              <div class="tag-row">${tags}</div>
            </div>
          </button>
        `;
      })
      .join("")}</div>`;
  }

  const viewSwitcherHtml = `
    <div class="view-switcher" role="group">
      <button class="view-btn ${state.exploreView === "banners" ? "active" : ""}" data-view-mode="banners" title="${esc(s.viewBanners)}">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <rect x="3" y="3" width="18" height="8" rx="1.5"></rect>
          <rect x="3" y="14" width="8" height="7" rx="1.5"></rect>
          <rect x="13" y="14" width="8" height="7" rx="1.5"></rect>
        </svg>
      </button>
      <button class="view-btn ${state.exploreView === "icons" ? "active" : ""}" data-view-mode="icons" title="${esc(s.viewIcons)}">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <rect x="3" y="3" width="7" height="7" rx="1.5"></rect>
          <rect x="14" y="3" width="7" height="7" rx="1.5"></rect>
          <rect x="3" y="14" width="7" height="7" rx="1.5"></rect>
          <rect x="14" y="14" width="7" height="7" rx="1.5"></rect>
        </svg>
      </button>
      <button class="view-btn ${state.exploreView === "list" ? "active" : ""}" data-view-mode="list" title="${esc(s.viewList)}">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <line x1="8" y1="6" x2="21" y2="6"></line>
          <line x1="8" y1="12" x2="21" y2="12"></line>
          <line x1="8" y1="18" x2="21" y2="18"></line>
          <circle cx="4" cy="6" r="1"></circle>
          <circle cx="4" cy="12" r="1"></circle>
          <circle cx="4" cy="18" r="1"></circle>
        </svg>
      </button>
    </div>
  `;

  return `
    <div class="explore-wrap">
      <div class="explore-header">
        <div>
          <h1>${esc(s.explore)}</h1>
          <p>${esc(s.exploreSubtitle)}</p>
        </div>
      </div>
      ${heroHtml}
      <div class="toolbar">
        <input
          id="explore-search"
          class="search-input"
          type="text"
          placeholder="${esc(s.searchPlaceholder)}"
          value="${esc(state.searchQuery)}"
        />
        <div class="filter-chips">${chipsHtml}</div>
        ${viewSwitcherHtml}
      </div>
      ${cardsHtml}
    </div>
  `;
}

function renderPackDetail(pack: CatalogPack): string {
  const s = t(state.settings.language);
  const snap = state.snapshots[pack.id];
  const installed = isInstalled(pack.id);
  const icon = pack.iconUrl
    ? `<img src="${esc(pack.iconUrl)}" alt="${esc(pack.name)}" />`
    : `<span class="rail-pack-monogram" style="font-size:22px">${esc(monogram(pack.name))}</span>`;

  let tabContent = "";
  if (state.detailTab === "overview") {
    const tagsHtml = pack.tags
      .map((tg) => `<span class="tag-pill">${esc(tg)}</span>`)
      .join("");
    const serverRow = pack.serverAddress
      ? `
        <div class="spec-row">
          <span class="spec-label">${esc(s.serverIp)}</span>
          <div style="display:flex;align-items:center;gap:8px">
            <span class="spec-val">${esc(pack.serverAddress)}</span>
            <button class="btn btn-sm" data-copy-ip="${esc(pack.serverAddress)}">
              ${state.copiedIp ? esc(s.copied) : esc(s.copyIp)}
            </button>
          </div>
        </div>
      `
      : "";
    tabContent = `
      <div class="overview-grid">
        <div class="panel">
          <h3>${esc(s.aboutPack)}</h3>
          <p class="pack-description">${esc(pack.description)}</p>
          <div class="tag-row" style="margin-top:16px">${tagsHtml}</div>
        </div>
        <div class="panel">
          <h3>${esc(s.technicalInfo)}</h3>
          <div class="spec-list">
            <div class="spec-row">
              <span class="spec-label">${esc(s.minecraftLabel)}</span>
              <span class="spec-val">${esc(pack.minecraft)}</span>
            </div>
            <div class="spec-row">
              <span class="spec-label">${esc(s.loaderLabel)}</span>
              <span class="spec-val">${esc(pack.loader)}</span>
            </div>
            <div class="spec-row">
              <span class="spec-label">${esc(s.ramRecommended)}</span>
              <span class="spec-val">${esc(formatRam(pack.recommendedRamMb))}</span>
            </div>
            <div class="spec-row">
              <span class="spec-label">${esc(s.installedVersion)}</span>
              <span class="spec-val">${snap?.installedVersion ? `v${esc(snap.installedVersion)}` : esc(s.notInstalled)}</span>
            </div>
            ${serverRow}
          </div>
        </div>
      </div>
    `;
  } else if (state.detailTab === "changelog") {
    tabContent =
      pack.changelog.length === 0
        ? `<div class="empty-state">${esc(s.noChangelog)}</div>`
        : `<div class="changelog-list">${pack.changelog
            .map(
              (entry) => `
              <article class="changelog-card">
                <div class="changelog-head">
                  <span class="changelog-ver">v${esc(entry.version)}</span>
                  <span class="changelog-title">${esc(entry.title)}</span>
                  <span class="changelog-date">${esc(entry.date)}</span>
                </div>
                <ul class="changelog-items">
                  ${entry.changes.map((c) => `<li>${esc(c)}</li>`).join("")}
                </ul>
              </article>
            `
            )
            .join("")}</div>`;
  } else {
    const ov = state.settings.packOverrides[pack.id];
    const hasCustomRam = ov?.memoryMb != null;
    const ramVal = effectiveRam(pack.id);
    const minRam = state.info?.minMemoryMb ?? 2048;
    const maxRam = state.info?.maxMemoryMb ?? 16384;
    const alphaOn = effectiveAlpha(pack.id);

    tabContent = `
      <div class="options-grid">
        <div class="panel">
          <h3>${esc(s.packRamOverride)}</h3>
          <div class="field">
            <label class="checkbox-row">
              <input type="checkbox" id="pack-ram-global" ${!hasCustomRam ? "checked" : ""} />
              <span>${esc(s.packRamUseGlobal)} (${esc(formatRam(state.settings.memoryMb))})</span>
            </label>
          </div>
          <div class="field">
            <div class="field-row">
              <label for="pack-ram-slider">RAM</label>
              <span class="spec-val">${esc(formatRam(ramVal))}</span>
            </div>
            <input
              id="pack-ram-slider"
              class="range-input"
              type="range"
              min="${minRam}"
              max="${maxRam}"
              step="256"
              value="${ramVal}"
              ${!hasCustomRam ? "disabled" : ""}
            />
          </div>
          ${
            pack.alphaManifestUrl
              ? `
            <div class="field" style="margin-top:18px">
              <label class="checkbox-row">
                <input type="checkbox" id="pack-alpha-toggle" ${alphaOn ? "checked" : ""} />
                <span>${esc(s.packAlphaChannel)}</span>
              </label>
              <span class="field-hint">${esc(s.packAlphaDesc)}</span>
            </div>
          `
              : ""
          }
        </div>
        <div class="panel">
          <h3>${esc(s.packActionsTitle)}</h3>
          <div class="action-stack">
            <button class="btn" data-pack-action="verify" ${!installed || pack.status === "coming_soon" ? "disabled" : ""}>
              ${esc(s.verifyFiles)}
            </button>
            <button class="btn" data-pack-action="open-dir" ${!installed ? "disabled" : ""}>
              ${esc(s.openFolder)}
            </button>
            <button class="btn" data-pack-action="view-logs" ${!installed ? "disabled" : ""}>
              ${esc(s.viewLogs)}
            </button>
            <button class="btn btn-danger" data-pack-action="uninstall" ${!installed ? "disabled" : ""}>
              ${esc(s.uninstallPack)}
            </button>
          </div>
        </div>
      </div>
    `;
  }

  const inRail = isShownInRail(pack.id);
  return `
    <section class="detail-hero">
      ${pack.bannerUrl ? `<img class="detail-hero-img" src="${esc(pack.bannerUrl)}" alt="" />` : ""}
      <div class="detail-hero-overlay"></div>
      <button class="detail-back-btn" data-nav="explore">← ${esc(s.backToExplore)}</button>
      <div class="detail-hero-content">
        <div class="pack-icon-box lg">${icon}</div>
        <div class="detail-title-col">
          <h1>${esc(pack.name)}</h1>
          <p class="detail-tagline">${esc(pack.tagline)}</p>
        </div>
        <button class="fav-btn ${inRail ? "active" : ""}" data-action="toggle-fav">
          <span>${inRail ? "★" : "☆"}</span>
          <span>${inRail ? esc(s.inFavorites) : esc(s.addFavorite)}</span>
        </button>
      </div>
    </section>
    <nav class="detail-tabs">
      <button class="tab-btn ${state.detailTab === "overview" ? "active" : ""}" data-tab="overview">${esc(s.tabOverview)}</button>
      <button class="tab-btn ${state.detailTab === "changelog" ? "active" : ""}" data-tab="changelog">${esc(s.tabChangelog)}</button>
      <button class="tab-btn ${state.detailTab === "options" ? "active" : ""}" data-tab="options">${esc(s.tabOptions)}</button>
    </nav>
    <div class="detail-body">${tabContent}</div>
  `;
}

function renderViewSwitcher(): string {
  const s = t(state.settings.language);
  return `
    <div class="view-switcher" role="group">
      <button class="view-btn ${state.exploreView === "banners" ? "active" : ""}" data-view-mode="banners" title="${esc(s.viewBanners)}">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <rect x="3" y="3" width="18" height="8" rx="1.5"></rect>
          <rect x="3" y="14" width="8" height="7" rx="1.5"></rect>
          <rect x="13" y="14" width="8" height="7" rx="1.5"></rect>
        </svg>
      </button>
      <button class="view-btn ${state.exploreView === "icons" ? "active" : ""}" data-view-mode="icons" title="${esc(s.viewIcons)}">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <rect x="3" y="3" width="7" height="7" rx="1.5"></rect>
          <rect x="14" y="3" width="7" height="7" rx="1.5"></rect>
          <rect x="3" y="14" width="7" height="7" rx="1.5"></rect>
          <rect x="14" y="14" width="7" height="7" rx="1.5"></rect>
        </svg>
      </button>
      <button class="view-btn ${state.exploreView === "list" ? "active" : ""}" data-view-mode="list" title="${esc(s.viewList)}">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <line x1="8" y1="6" x2="21" y2="6"></line>
          <line x1="8" y1="12" x2="21" y2="12"></line>
          <line x1="8" y1="18" x2="21" y2="18"></line>
          <circle cx="4" cy="6" r="1"></circle>
          <circle cx="4" cy="12" r="1"></circle>
          <circle cx="4" cy="18" r="1"></circle>
        </svg>
      </button>
    </div>
  `;
}

function renderExternalBrowser(source: ExternalSource): string {
  const s = t(state.settings.language);
  const title = source === "modrinth" ? s.modrinthTitle : s.curseforgeTitle;
  const subtitle = source === "modrinth" ? s.modrinthSubtitle : s.curseforgeSubtitle;
  const query = state.extQuery[source];
  const mc = state.extMcVersion[source];
  const loader = state.extLoader[source];
  const loading = state.extLoading[source];
  const err = state.extError[source];
  const hits = state.extResults[source];

  const notConfiguredHtml =
    source === "curseforge" && !state.info?.curseforgeConfigured
      ? `<div class="empty-state">${esc(s.cfNotConfigured)}</div>`
      : "";

  const errHtml = err
    ? `<div class="notice-bar error" style="border-radius:10px">${esc(err)}</div>`
    : "";

  let bodyHtml = "";
  if (notConfiguredHtml) {
    bodyHtml = notConfiguredHtml;
  } else if (loading) {
    bodyHtml = `<div class="empty-state">${esc(s.loadingResults)}</div>`;
  } else if (hits.length === 0) {
    bodyHtml = `<div class="empty-state">${esc(s.noExternalResults)}</div>`;
  } else if (state.exploreView === "icons") {
    bodyHtml = `<div class="pack-grid-icons">${hits
      .map((h) => {
        const installed = state.externalInstalled.some((e) => e.packId === h.packId);
        const icon = h.iconUrl
          ? `<img src="${esc(h.iconUrl)}" alt="${esc(h.name)}" />`
          : `<span class="rail-pack-monogram" style="font-size:22px">${esc(monogram(h.name))}</span>`;
        const badgeCls = installed ? "installed" : "";
        const badgeLabel = installed ? s.statusInstalled : `↓ ${formatDownloads(h.downloads)}`;
        return `
          <button class="pack-icon-card" data-ext-open="${esc(h.projectId)}" data-ext-source="${esc(source)}">
            <span class="pack-card-badge ${badgeCls}">${esc(badgeLabel)}</span>
            <div class="pack-icon-box xl">${icon}</div>
            <div style="width:100%;min-width:0">
              <h3 class="pack-card-title">${esc(h.name)}</h3>
              <div class="pack-card-meta">${esc(h.author || source)}</div>
            </div>
            <p class="pack-card-tagline">${esc(h.tagline)}</p>
          </button>
        `;
      })
      .join("")}</div>`;
  } else if (state.exploreView === "list") {
    bodyHtml = `<div class="pack-list">${hits
      .map((h) => {
        const installed = state.externalInstalled.some((e) => e.packId === h.packId);
        const icon = h.iconUrl
          ? `<img src="${esc(h.iconUrl)}" alt="${esc(h.name)}" />`
          : `<span class="rail-pack-monogram">${esc(monogram(h.name))}</span>`;
        const meta = `${h.author || source} · ↓ ${formatDownloads(h.downloads)}${h.loaders.length ? ` · ${h.loaders.slice(0, 2).join(", ")}` : ""}`;
        return `
          <button class="pack-list-row" data-ext-open="${esc(h.projectId)}" data-ext-source="${esc(source)}">
            <div class="pack-icon-box">${icon}</div>
            <div class="pack-list-info">
              <h3 class="pack-card-title">${esc(h.name)}</h3>
              <p class="pack-list-desc">${esc(h.tagline)}</p>
            </div>
            <div class="pack-list-right">
              <span class="pack-card-meta">${esc(meta)}</span>
              ${
                installed
                  ? `<span class="pack-badge-inline installed">${esc(s.statusInstalled)}</span>`
                  : `<span class="pack-badge-inline">${esc(s.statusActive)}</span>`
              }
            </div>
          </button>
        `;
      })
      .join("")}</div>`;
  } else {
    bodyHtml = `<div class="pack-grid">${hits
      .map((h) => {
        const installed = state.externalInstalled.some((e) => e.packId === h.packId);
        const banner = h.bannerUrl
          ? `<img src="${esc(h.bannerUrl)}" alt="" loading="lazy" />`
          : h.iconUrl
            ? `<img class="banner-blur-fallback" src="${esc(h.iconUrl)}" alt="" loading="lazy" />`
            : `<div class="pack-card-banner-fallback"><img src="${rzMarkUrl}" alt="" /></div>`;
        const icon = h.iconUrl
          ? `<img src="${esc(h.iconUrl)}" alt="${esc(h.name)}" />`
          : `<span class="rail-pack-monogram">${esc(monogram(h.name))}</span>`;
        const tags = (h.loaders.length ? h.loaders : h.categories)
          .slice(0, 3)
          .map((tg) => `<span class="tag-pill">${esc(tg)}</span>`)
          .join("");
        const badgeCls = installed ? "installed" : "";
        const badgeLabel = installed ? s.statusInstalled : `↓ ${formatDownloads(h.downloads)}`;
        return `
          <button class="pack-card" data-ext-open="${esc(h.projectId)}" data-ext-source="${esc(source)}">
            <div class="pack-card-banner">
              ${banner}
              <span class="pack-card-badge ${badgeCls}">${esc(badgeLabel)}</span>
            </div>
            <div class="pack-card-body">
              <div class="pack-card-head">
                <div class="pack-icon-box">${icon}</div>
                <div>
                  <h3 class="pack-card-title">${esc(h.name)}</h3>
                  <div class="pack-card-meta">${esc(h.author || source)}</div>
                </div>
              </div>
              <p class="pack-card-tagline">${esc(h.tagline)}</p>
              <div class="tag-row">${tags}</div>
            </div>
          </button>
        `;
      })
      .join("")}</div>`;
  }

  return `
    <div class="explore-wrap">
      <div class="explore-header">
        <div>
          <h1>${esc(title)}</h1>
          <p>${esc(subtitle)}</p>
        </div>
      </div>
      <form id="ext-search-form" class="ext-toolbar" data-ext-source="${esc(source)}">
        <input
          id="ext-search-input"
          class="search-input"
          type="text"
          placeholder="${esc(s.searchPlaceholder)}"
          value="${esc(query)}"
        />
        <select id="ext-mc-select" class="ext-select">
          <option value="" ${mc === "" ? "selected" : ""}>${esc(s.allVersions)}</option>
          <option value="1.21.4" ${mc === "1.21.4" ? "selected" : ""}>1.21.4</option>
          <option value="1.21.1" ${mc === "1.21.1" ? "selected" : ""}>1.21.1</option>
          <option value="1.20.1" ${mc === "1.20.1" ? "selected" : ""}>1.20.1</option>
          <option value="1.19.2" ${mc === "1.19.2" ? "selected" : ""}>1.19.2</option>
          <option value="1.18.2" ${mc === "1.18.2" ? "selected" : ""}>1.18.2</option>
        </select>
        <select id="ext-loader-select" class="ext-select">
          <option value="" ${loader === "" ? "selected" : ""}>${esc(s.allLoaders)}</option>
          <option value="neoforge" ${loader === "neoforge" ? "selected" : ""}>NeoForge</option>
          <option value="forge" ${loader === "forge" ? "selected" : ""}>Forge</option>
          <option value="fabric" ${loader === "fabric" ? "selected" : ""}>Fabric</option>
        </select>
        <button class="btn btn-primary" type="submit" ${loading ? "disabled" : ""}>${esc(s.searchBtn)}</button>
        <div style="margin-left:auto">${renderViewSwitcher()}</div>
      </form>
      ${errHtml}
      ${bodyHtml}
    </div>
  `;
}

function renderExternalPackDetail(
  target: NonNullable<UiState["activeExternalTarget"]>
): string {
  const s = t(state.settings.language);
  const installed = state.externalInstalled.find((e) => e.packId === target.packId) ?? null;
  const detail = state.activeExternalDetail;
  const versions = state.activeExternalVersions;
  const latest = versions[0] ?? null;
  const bannerUrl = detail?.bannerUrl ?? target.bannerUrl ?? installed?.bannerUrl ?? null;

  const icon = target.iconUrl
    ? `<img src="${esc(target.iconUrl)}" alt="${esc(target.name)}" />`
    : `<span class="rail-pack-monogram" style="font-size:22px">${esc(monogram(target.name))}</span>`;
  const inRail = isShownInRail(target.packId);
  const backText =
    state.externalReturnView === "modrinth"
      ? `${s.backLabel} a ${s.modrinthTitle}`
      : state.externalReturnView === "curseforge"
        ? `${s.backLabel} a ${s.curseforgeTitle}`
        : s.backToExplore;

  let tabContent = "";
  if (state.detailTab === "overview") {
    const descText = detail?.description || target.tagline;
    const mcVal = installed?.minecraft || latest?.mcVersions.slice(0, 2).join(", ") || target.mcVersions.slice(0, 2).join(", ") || "—";
    const loaderVal = installed
      ? `${installed.loader} ${installed.loaderVersion}`.trim()
      : latest?.loaders.join(", ") || target.loaders.join(", ") || "—";
    const tagsHtml = (target.categories.length ? target.categories : target.loaders)
      .slice(0, 6)
      .map((tg) => `<span class="tag-pill">${esc(tg)}</span>`)
      .join("");

    tabContent = `
      <div class="overview-grid">
        <div class="panel">
          <h3>${esc(s.aboutPack)}</h3>
          <p class="pack-description">${esc(descText)}</p>
          ${tagsHtml ? `<div class="tag-row" style="margin-top:16px">${tagsHtml}</div>` : ""}
          ${
            detail?.websiteUrl
              ? `<div style="margin-top:16px"><button class="btn btn-sm" data-open-url="${esc(detail.websiteUrl)}">${esc(s.openWebsite)} ↗</button></div>`
              : ""
          }
        </div>
        <div class="panel">
          <h3>${esc(s.technicalInfo)}</h3>
          <div class="spec-list">
            <div class="spec-row">
              <span class="spec-label">${esc(s.minecraftLabel)}</span>
              <span class="spec-val">${esc(mcVal)}</span>
            </div>
            <div class="spec-row">
              <span class="spec-label">${esc(s.loaderLabel)}</span>
              <span class="spec-val">${esc(loaderVal)}</span>
            </div>
            ${
              target.author
                ? `<div class="spec-row"><span class="spec-label">${esc(s.authorLabel)}</span><span class="spec-val">${esc(target.author)}</span></div>`
                : ""
            }
            ${
              target.downloads != null
                ? `<div class="spec-row"><span class="spec-label">${esc(s.downloadsLabel)}</span><span class="spec-val">${esc(formatDownloads(target.downloads))}</span></div>`
                : ""
            }
            <div class="spec-row">
              <span class="spec-label">${esc(s.installedVersion)}</span>
              <span class="spec-val">${installed ? esc(installed.versionName) : esc(s.notInstalled)}</span>
            </div>
            ${
              latest
                ? `<div class="spec-row"><span class="spec-label">${esc(s.latestVersionLabel)}</span><span class="spec-val">${esc(latest.versionNumber)}</span></div>`
                : ""
            }
          </div>
        </div>
      </div>
    `;
  } else if (state.detailTab === "changelog") {
    if (state.activeExternalLoading) {
      tabContent = `<div class="empty-state">${esc(s.loadingResults)}</div>`;
    } else if (versions.length === 0) {
      tabContent = `<div class="empty-state">${esc(s.noChangelog)}</div>`;
    } else {
      tabContent = `<div class="changelog-list">${versions
        .map((v) => {
          const isCur = installed?.versionId === v.versionId;
          const meta = `${v.mcVersions.slice(0, 2).join(", ")} · ${v.loaders.join(", ")}`;
          return `
            <article class="changelog-card">
              <div class="changelog-head">
                <span class="changelog-ver">${esc(v.versionNumber)}</span>
                <span class="changelog-title">${esc(v.name || v.versionNumber)}</span>
                <span class="changelog-date">${esc(meta)} · ${esc(v.publishedAt)}</span>
                <button
                  class="btn btn-sm ${isCur ? "" : "btn-primary"}"
                  data-ext-detail-install="${esc(v.versionId)}"
                  ${state.extInstallingPackId ? "disabled" : ""}
                >
                  ${isCur ? esc(s.statusInstalled) : installed ? esc(s.btnUpdate) : esc(s.btnInstall)}
                </button>
              </div>
              ${v.changelog ? `<p class="ext-changelog-text">${esc(v.changelog)}</p>` : ""}
            </article>
          `;
        })
        .join("")}</div>`;
    }
  } else {
    const ov = state.settings.packOverrides[target.packId];
    const hasCustomRam = ov?.memoryMb != null;
    const ramVal = effectiveRam(target.packId);
    const minRam = state.info?.minMemoryMb ?? 2048;
    const maxRam = state.info?.maxMemoryMb ?? 16384;
    tabContent = `
      <div class="options-grid">
        <div class="panel">
          <h3>${esc(s.packRamOverride)}</h3>
          <div class="field">
            <label class="checkbox-row">
              <input type="checkbox" id="pack-ram-global" ${!hasCustomRam ? "checked" : ""} />
              <span>${esc(s.packRamUseGlobal)} (${esc(formatRam(state.settings.memoryMb))})</span>
            </label>
          </div>
          <div class="field">
            <div class="field-row">
              <label for="pack-ram-slider">RAM</label>
              <span class="spec-val">${esc(formatRam(ramVal))}</span>
            </div>
            <input
              id="pack-ram-slider"
              class="range-input"
              type="range"
              min="${minRam}"
              max="${maxRam}"
              step="256"
              value="${ramVal}"
              ${!hasCustomRam ? "disabled" : ""}
            />
          </div>
        </div>
        <div class="panel">
          <h3>${esc(s.packActionsTitle)}</h3>
          <div class="action-stack">
            <button class="btn" data-pack-action="open-dir" ${!installed ? "disabled" : ""}>${esc(s.openFolder)}</button>
            <button class="btn" data-pack-action="view-logs" ${!installed ? "disabled" : ""}>${esc(s.viewLogs)}</button>
            <button class="btn btn-danger" data-pack-action="uninstall" ${!installed ? "disabled" : ""}>${esc(s.uninstallPack)}</button>
          </div>
        </div>
      </div>
    `;
  }

  return `
    <section class="detail-hero">
      ${
        bannerUrl
          ? `<img class="detail-hero-img" src="${esc(bannerUrl)}" alt="" />`
          : target.iconUrl
            ? `<img class="detail-hero-img" style="filter:blur(18px) brightness(0.6);transform:scale(1.2)" src="${esc(target.iconUrl)}" alt="" />`
            : ""
      }
      <div class="detail-hero-overlay"></div>
      <button class="detail-back-btn" data-action="ext-back">← ${esc(backText)}</button>
      <div class="detail-hero-content">
        <div class="pack-icon-box lg">${icon}</div>
        <div class="detail-title-col">
          <div style="display:flex;align-items:center;gap:10px">
            <h1>${esc(target.name)}</h1>
            <span class="source-pill ${esc(target.source)}">${esc(target.source)}</span>
          </div>
          <p class="detail-tagline">${esc(target.tagline)}</p>
        </div>
        ${
          installed
            ? `<button class="fav-btn ${inRail ? "active" : ""}" data-action="toggle-fav">
                 <span>${inRail ? "★" : "☆"}</span>
                 <span>${inRail ? esc(s.inFavorites) : esc(s.addFavorite)}</span>
               </button>`
            : ""
        }
      </div>
    </section>
    <nav class="detail-tabs">
      <button class="tab-btn ${state.detailTab === "overview" ? "active" : ""}" data-tab="overview">${esc(s.tabOverview)}</button>
      <button class="tab-btn ${state.detailTab === "changelog" ? "active" : ""}" data-tab="changelog">${esc(s.tabChangelog)}</button>
      <button class="tab-btn ${state.detailTab === "options" ? "active" : ""}" data-tab="options">${esc(s.tabOptions)}</button>
    </nav>
    <div class="detail-body">${tabContent}</div>
  `;
}

function renderExternalActionBar(
  target: NonNullable<UiState["activeExternalTarget"]>
): string {
  const s = t(state.settings.language);
  const installed = state.externalInstalled.find((e) => e.packId === target.packId) ?? null;
  const latest = state.activeExternalVersions[0] ?? null;
  const dl = state.downloadProgress[target.packId];
  const launch = state.launchProgress[target.packId];
  const isInstalling = state.extInstallingPackId === target.packId;
  const isRunning = state.runningPackId === target.packId;
  const hasUpdate = Boolean(installed && latest && latest.versionId !== installed.versionId);

  let statusText = installed
    ? `${s.installedVersion}: ${installed.versionName}`
    : latest
      ? `${s.latestVersionLabel}: ${latest.versionNumber}`
      : state.activeExternalLoading
        ? s.btnChecking
        : s.notInstalled;
  let metaText = installed
    ? `MC ${installed.minecraft} · ${installed.loader} ${installed.loaderVersion}`
    : latest
      ? `MC ${latest.mcVersions.slice(0, 2).join(", ")} · ${latest.loaders.join(", ")}`
      : "";
  let percent = 0;
  let showBar = false;
  let buttonsHtml = "";

  if (isInstalling) {
    showBar = true;
    percent =
      dl && dl.totalBytes > 0
        ? Math.min(100, Math.round((dl.completedBytes * 100) / dl.totalBytes))
        : 0;
    statusText = dl
      ? `${dl.completedFiles}/${dl.totalFiles} archivos · ${formatBytes(dl.completedBytes)}`
      : s.installingPack;
    metaText = dl && dl.speedBps > 0 ? `${formatBytes(dl.speedBps)}/s` : `${percent}%`;
    buttonsHtml = `<button class="btn btn-primary btn-play" disabled>${esc(s.installingPack)}</button>`;
  } else if (isRunning) {
    showBar = true;
    percent = launch?.percent ?? 100;
    statusText = launch?.detail || s.btnPlaying;
    buttonsHtml = `<button class="btn btn-primary btn-play" disabled>${esc(s.btnPlaying)}</button>`;
  } else if (!installed) {
    const canInstall = Boolean(latest) && !state.extInstallingPackId;
    buttonsHtml = `<button class="btn btn-primary btn-play" data-action="ext-install-latest" ${canInstall ? "" : "disabled"}>${esc(s.btnInstall)}</button>`;
  } else if (hasUpdate && latest) {
    statusText = `${s.installedVersion}: ${installed.versionName} · Nueva versión: ${latest.versionNumber}`;
    buttonsHtml = `
      <button class="btn" data-action="ext-install-latest" ${state.extInstallingPackId ? "disabled" : ""}>${esc(s.btnUpdate)}</button>
      <button class="btn btn-primary btn-play" data-action="ext-play">${esc(s.btnPlay)}</button>
    `;
  } else {
    buttonsHtml = `<button class="btn btn-primary btn-play" data-action="ext-play">${esc(s.btnPlay)}</button>`;
  }

  return `
    <footer class="action-bar">
      <div class="action-status">
        <div class="action-status-top">
          <span class="action-status-text">${esc(statusText)}</span>
          <span class="action-status-meta">${esc(metaText)}</span>
        </div>
        ${
          showBar
            ? `<div class="progress-track"><div class="progress-fill" style="width:${percent}%"></div></div>`
            : ""
        }
      </div>
      <div class="action-buttons">${buttonsHtml}</div>
    </footer>
  `;
}

function renderExternalInstallBar(): string {
  const packId = state.extInstallingPackId;
  if (!packId) return "";
  const s = t(state.settings.language);
  const dl = state.downloadProgress[packId];
  const percent =
    dl && dl.totalBytes > 0
      ? Math.min(100, Math.round((dl.completedBytes * 100) / dl.totalBytes))
      : 0;
  const statusText = dl
    ? `${s.installingPack} (${dl.completedFiles}/${dl.totalFiles} · ${formatBytes(dl.completedBytes)})`
    : s.installingPack;
  const metaText = dl && dl.speedBps > 0 ? `${formatBytes(dl.speedBps)}/s` : `${percent}%`;
  return `
    <footer class="action-bar">
      <div class="action-status">
        <div class="action-status-top">
          <span class="action-status-text">${esc(statusText)}</span>
          <span class="action-status-meta">${esc(metaText)}</span>
        </div>
        <div class="progress-track"><div class="progress-fill" style="width:${percent}%"></div></div>
      </div>
    </footer>
  `;
}

function renderActionBar(pack: CatalogPack): string {
  const s = t(state.settings.language);
  const snap = state.snapshots[pack.id];
  const dl = state.downloadProgress[pack.id];
  const ver = state.verifyProgress[pack.id];
  const launch = state.launchProgress[pack.id];
  const isRunning = state.runningPackId === pack.id;

  let statusText = snap?.installedVersion
    ? `${s.installedVersion}: v${snap.installedVersion}`
    : s.notInstalled;
  let metaText = pack.latestVersion ? `Última: v${pack.latestVersion}` : "";
  let percent = 0;
  let showBar = false;
  let btnLabel = s.btnInstall;
  let btnDisabled = false;
  let btnClass = "btn btn-primary btn-play";

  if (pack.status === "coming_soon") {
    statusText = s.statusComingSoon;
    btnLabel = s.btnComingSoon;
    btnDisabled = true;
    btnClass = "btn btn-play";
  } else if (isRunning) {
    statusText = launch?.detail || s.btnPlaying;
    percent = launch?.percent ?? 100;
    showBar = true;
    btnLabel = s.btnPlaying;
    btnDisabled = true;
  } else if (snap?.state === "installing") {
    showBar = true;
    percent =
      dl && dl.totalBytes > 0
        ? Math.min(100, Math.round((dl.completedBytes * 100) / dl.totalBytes))
        : 0;
    statusText = dl
      ? `${dl.completedFiles}/${dl.totalFiles} archivos · ${formatBytes(dl.completedBytes)} / ${formatBytes(dl.totalBytes)}`
      : `${s.btnInstall}...`;
    metaText = dl && dl.speedBps > 0 ? `${formatBytes(dl.speedBps)}/s` : `${percent}%`;
    btnLabel = s.btnCancel;
    btnClass = "btn btn-danger btn-play";
  } else if (snap?.state === "verifying") {
    showBar = true;
    percent = ver?.percent ?? 0;
    statusText = ver
      ? `SHA-256: ${ver.checkedFiles}/${ver.totalFiles}`
      : s.verifyFiles;
    metaText = `${percent}%`;
    btnLabel = s.btnCancel;
    btnClass = "btn btn-danger btn-play";
  } else if (snap?.state === "checking") {
    statusText = s.btnChecking;
    btnLabel = s.btnChecking;
    btnDisabled = true;
  } else if (snap?.state === "ready") {
    statusText = `${s.installedVersion}: v${snap.installedVersion ?? snap.remoteVersion ?? ""}`;
    metaText = `${pack.minecraft} · ${pack.loader}`;
    btnLabel = s.btnPlay;
  } else if (snap?.state === "update") {
    statusText = `Actualización disponible: v${snap.remoteVersion ?? ""} (${snap.pendingFiles} archivos · ${formatBytes(snap.pendingBytes)})`;
    btnLabel = s.btnUpdate;
  } else if (snap?.state === "download") {
    statusText = `Listo para instalar: v${snap.remoteVersion ?? ""} (${snap.pendingFiles} archivos · ${formatBytes(snap.pendingBytes)})`;
    btnLabel = s.btnInstall;
  } else if (snap?.state === "failed") {
    statusText = snap.error || "Error consultando el servidor.";
    btnLabel = snap.canPlayOffline && snap.isInstalled ? s.btnPlay : s.btnRetry;
  }

  return `
    <footer class="action-bar">
      <div class="action-status">
        <div class="action-status-top">
          <span class="action-status-text">${esc(statusText)}</span>
          <span class="action-status-meta">${esc(metaText)}</span>
        </div>
        ${
          showBar
            ? `<div class="progress-track"><div class="progress-fill" style="width:${percent}%"></div></div>`
            : ""
        }
      </div>
      <div class="action-buttons">
        <button class="${btnClass}" data-action="primary" ${btnDisabled ? "disabled" : ""}>
          ${esc(btnLabel)}
        </button>
      </div>
    </footer>
  `;
}

function renderModal(): string {
  if (!state.modal) return "";
  const s = t(state.settings.language);
  const modalErr = state.modalError
    ? `<div class="notice-bar error" style="border-radius:10px">${esc(state.modalError)}</div>`
    : "";

  if (state.modal === "accounts") {
    const list =
      state.accounts.accounts.length === 0
        ? `<div class="empty-state">${esc(s.accountEmpty)}</div>`
        : `<div class="acct-list">${state.accounts.accounts
            .map((a) => {
              const isAct = a.id === state.accounts.activeAccountId;
              return `
                <div class="acct-row ${isAct ? "active" : ""}">
                  <div class="acct-info">
                    <span class="acct-name">${esc(a.username)}</span>
                    <span class="acct-kind">${a.kind === "microsoft" ? "Microsoft" : "Offline"}</span>
                  </div>
                  <div style="display:flex;gap:6px">
                    ${
                      isAct
                        ? `<span class="tag-pill" style="border-color:var(--crimson);color:#fda4af">${esc(s.accountActive)}</span>`
                        : `<button class="btn btn-sm" data-acct-select="${esc(a.id)}">${esc(s.accountSelect)}</button>`
                    }
                    <button class="btn btn-sm btn-danger" data-acct-remove="${esc(a.id)}">${esc(s.accountRemove)}</button>
                  </div>
                </div>
              `;
            })
            .join("")}</div>`;

    return `
      <div class="modal-backdrop" data-close-modal>
        <div class="modal" role="dialog" aria-modal="true">
          <div class="modal-header">
            <h2>${esc(s.accountsTitle)}</h2>
            <button class="win-btn" data-close-modal>✕</button>
          </div>
          <div class="modal-body">
            <p class="field-hint" style="margin:0">${esc(s.accountsSubtitle)}</p>
            ${modalErr}
            <div style="display:flex;gap:8px">
              <button class="btn btn-primary" style="flex:1" data-action="ms-login" ${state.msLoginBusy ? "disabled" : ""}>
                ${state.msLoginBusy ? esc(s.loginMicrosoftBusy) : esc(s.loginMicrosoft)}
              </button>
              ${
                state.msLoginBusy
                  ? `<button class="btn btn-danger" data-action="ms-cancel">${esc(s.btnCancel)}</button>`
                  : ""
              }
            </div>
            <div class="field" style="margin-bottom:0">
              <label>${esc(s.offlineHeading)}</label>
              <form id="offline-form" class="inline-form">
                <input
                  id="offline-username"
                  type="text"
                  maxlength="16"
                  placeholder="${esc(s.offlinePlaceholder)}"
                  value="${esc(state.offlineInput)}"
                />
                <button class="btn" type="submit">${esc(s.offlineAdd)}</button>
              </form>
            </div>
            ${list}
          </div>
          <div class="modal-footer">
            <button class="btn" data-close-modal>${esc(s.close)}</button>
          </div>
        </div>
      </div>
    `;
  }

  if (state.modal === "settings") {
    const minRam = state.info?.minMemoryMb ?? 2048;
    const maxRam = state.info?.maxMemoryMb ?? 16384;
    return `
      <div class="modal-backdrop" data-close-modal>
        <div class="modal" role="dialog" aria-modal="true">
          <div class="modal-header">
            <h2>${esc(s.settingsTitle)}</h2>
            <button class="win-btn" data-close-modal>✕</button>
          </div>
          <div class="modal-body">
            <div class="field">
              <label for="set-lang">${esc(s.languageLabel)}</label>
              <select id="set-lang" class="search-input" style="max-width:none">
                <option value="es" ${state.settings.language === "es" ? "selected" : ""}>Español</option>
                <option value="en" ${state.settings.language === "en" ? "selected" : ""}>English</option>
              </select>
            </div>
            <div class="field">
              <div class="field-row">
                <label for="set-ram">${esc(s.globalRamLabel)}</label>
                <span class="spec-val">${esc(formatRam(state.settings.memoryMb))}</span>
              </div>
              <input
                id="set-ram"
                class="range-input"
                type="range"
                min="${minRam}"
                max="${maxRam}"
                step="256"
                value="${state.settings.memoryMb}"
              />
            </div>
            <div class="field">
              <label class="checkbox-row">
                <input type="checkbox" id="set-alpha" ${state.settings.alphaChannel ? "checked" : ""} />
                <span>${esc(s.globalAlphaLabel)}</span>
              </label>
              <span class="field-hint">${esc(s.globalAlphaDesc)}</span>
            </div>
            <div class="spec-list">
              <div class="spec-row">
                <span class="spec-label">${esc(s.launcherVersionLabel)}</span>
                <span class="spec-val">v${esc(state.info?.version ?? "1.0.0")}</span>
              </div>
              <div class="spec-row">
                <span class="spec-label">${esc(s.dataDirLabel)}</span>
                <span class="spec-val" style="font-size:11px;word-break:break-all">${esc(state.info?.dataDir ?? "")}</span>
              </div>
            </div>
            <div class="field-row">
              <button class="btn btn-sm" data-action="check-self-update">${esc(s.checkLauncherUpdate)}</button>
              <span class="field-hint">${esc(state.launcherUpdateMsg ?? "")}</span>
            </div>
          </div>
          <div class="modal-footer">
            <button class="btn btn-primary" data-close-modal>${esc(s.close)}</button>
          </div>
        </div>
      </div>
    `;
  }

  if (state.modal === "logs") {
    return `
      <div class="modal-backdrop" data-close-modal>
        <div class="modal wide" role="dialog" aria-modal="true">
          <div class="modal-header">
            <h2>${esc(s.logsTitle)}</h2>
            <button class="win-btn" data-close-modal>✕</button>
          </div>
          <div class="modal-body">
            <pre class="log-pre">${esc(state.logsContent)}</pre>
          </div>
          <div class="modal-footer">
            <button class="btn" data-action="open-logs-dir">${esc(s.openLogsFolder)}</button>
            <button class="btn" data-action="copy-logs">${esc(s.copyLogs)}</button>
            <button class="btn btn-primary" data-close-modal>${esc(s.close)}</button>
          </div>
        </div>
      </div>
    `;
  }

  if (state.modal === "uninstall") {
    const pack = selectedPack();
    const ext = selectedExternalPack();
    const packTitle = pack?.name ?? ext?.name ?? "";
    return `
      <div class="modal-backdrop" data-close-modal>
        <div class="modal" role="dialog" aria-modal="true">
          <div class="modal-header">
            <h2>${esc(s.uninstallConfirmTitle)}</h2>
            <button class="win-btn" data-close-modal>✕</button>
          </div>
          <div class="modal-body">
            ${modalErr}
            <p style="margin:0;color:#cbd5e1">${esc(packTitle)} — ${esc(s.uninstallConfirmDesc)}</p>
            <label class="checkbox-row">
              <input type="checkbox" id="uninstall-keep" ${state.uninstallKeepData ? "checked" : ""} />
              <span>${esc(s.uninstallKeepData)}</span>
            </label>
          </div>
          <div class="modal-footer">
            <button class="btn" data-close-modal>${esc(s.btnCancel)}</button>
            <button class="btn btn-danger" data-action="confirm-uninstall">${esc(s.uninstallAction)}</button>
          </div>
        </div>
      </div>
    `;
  }

  if (state.modal === "ext-versions" && state.extPickerTarget) {
    const target = state.extPickerTarget;
    const installed = state.externalInstalled.find((e) => e.packId === target.packId);
    const listHtml = state.extPickerLoading
      ? `<div class="empty-state">${esc(s.loadingResults)}</div>`
      : state.extPickerVersions.length === 0
        ? `<div class="empty-state">${esc(s.noExternalResults)}</div>`
        : `<div class="version-list">${state.extPickerVersions
            .map((v) => {
              const isCur = installed?.versionId === v.versionId;
              const meta = `${v.mcVersions.slice(0, 2).join(", ")} · ${v.loaders.join(", ")} · ${v.publishedAt}`;
              return `
                <div class="version-row ${isCur ? "current" : ""}">
                  <div class="acct-info" style="min-width:0">
                    <span class="acct-name" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(v.name || v.versionNumber)}</span>
                    <span class="acct-kind">${esc(meta)}</span>
                  </div>
                  <button
                    class="btn btn-sm ${isCur ? "" : "btn-primary"}"
                    data-ext-install="${esc(v.versionId)}"
                    ${state.extInstallingPackId ? "disabled" : ""}
                  >
                    ${isCur ? esc(s.statusInstalled) : installed ? esc(s.btnUpdate) : esc(s.btnInstall)}
                  </button>
                </div>
              `;
            })
            .join("")}</div>`;

    return `
      <div class="modal-backdrop" data-close-modal>
        <div class="modal wide" role="dialog" aria-modal="true">
          <div class="modal-header">
            <h2>${esc(target.name)} — ${esc(s.chooseVersion)}</h2>
            <button class="win-btn" data-close-modal>✕</button>
          </div>
          <div class="modal-body">
            ${modalErr}
            ${listHtml}
          </div>
          <div class="modal-footer">
            <button class="btn" data-close-modal>${esc(s.close)}</button>
          </div>
        </div>
      </div>
    `;
  }

  if (state.modal === "manual-downloads") {
    const rows = state.manualDownloads
      .map(
        (m) => `
          <div class="version-row">
            <div class="acct-info" style="min-width:0">
              <span class="acct-name">${esc(m.fileName)}</span>
              <span class="acct-kind">CurseForge #${m.projectId}</span>
            </div>
            <button class="btn btn-sm btn-primary" data-open-url="${esc(m.websiteUrl)}">
              ${esc(s.openLink)}
            </button>
          </div>
        `
      )
      .join("");
    return `
      <div class="modal-backdrop" data-close-modal>
        <div class="modal wide" role="dialog" aria-modal="true">
          <div class="modal-header">
            <h2>${esc(s.manualDownloadsTitle)}</h2>
            <button class="win-btn" data-close-modal>✕</button>
          </div>
          <div class="modal-body">
            <p class="field-hint" style="margin:0">${esc(s.manualDownloadsDesc)}</p>
            <div class="version-list">${rows}</div>
          </div>
          <div class="modal-footer">
            ${
              state.manualDownloadsPackId
                ? `<button class="btn" data-open-manual-dir="${esc(state.manualDownloadsPackId)}">${esc(s.openFolder)}</button>`
                : ""
            }
            <button class="btn btn-primary" data-close-modal>${esc(s.close)}</button>
          </div>
        </div>
      </div>
    `;
  }

  return "";
}

function renderContextMenu(): string {
  const ctx = state.contextMenu;
  if (!ctx) return "";
  const official = state.catalog?.packs.find((p) => p.id === ctx.packId);
  const ext = state.externalInstalled.find((p) => p.packId === ctx.packId);
  const packName = official?.name ?? ext?.name;
  const packId = official?.id ?? ext?.packId;
  if (!packName || !packId) return "";
  const s = t(state.settings.language);
  const pinned = isPinned(packId);
  const isFirstPinned = (state.settings.pinnedPacks ?? [])[0] === packId;
  const installed = isInstalled(packId);
  const left = Math.min(ctx.x, Math.max(12, window.innerWidth - 230));
  const top = Math.min(ctx.y, Math.max(12, window.innerHeight - 170));

  return `
    <div class="ctx-menu" style="left:${left}px;top:${top}px" role="menu">
      <div class="ctx-menu-title">${esc(packName)}</div>
      ${
        !isFirstPinned
          ? `<button class="ctx-item" data-ctx-action="pin">★ ${esc(s.pinToTop)}</button>`
          : ""
      }
      ${
        pinned
          ? `<button class="ctx-item" data-ctx-action="unpin">☆ ${esc(s.unpinPack)}</button>`
          : ""
      }
      ${
        installed
          ? `<button class="ctx-item" data-ctx-action="open-dir">📂 ${esc(s.openFolder)}</button>`
          : ""
      }
      <button class="ctx-item danger" data-ctx-action="remove">✕ ${esc(s.removeFromRail)}</button>
    </div>
  `;
}

function render() {
  const root = document.getElementById("app");
  if (!root) return;

  const pack = selectedPack();
  const extTarget = state.activeExternalTarget;
  let mainHtml = "";
  let footerHtml = "";

  if (state.view === "pack" && pack) {
    mainHtml = renderPackDetail(pack);
    footerHtml = renderActionBar(pack);
  } else if (state.view === "external-pack" && extTarget) {
    mainHtml = renderExternalPackDetail(extTarget);
    footerHtml = renderExternalActionBar(extTarget);
  } else if (state.view === "modrinth" || state.view === "curseforge") {
    mainHtml = renderExternalBrowser(state.view);
    footerHtml = renderExternalInstallBar();
  } else {
    mainHtml = renderExplore();
    footerHtml = renderExternalInstallBar();
  }

  root.innerHTML = `
    <div class="shell">
      ${renderRail()}
      <div class="workspace">
        ${renderTopbar()}
        ${renderNotices()}
        <main class="content">${mainHtml}</main>
        ${footerHtml}
      </div>
    </div>
    ${renderModal()}
    ${renderContextMenu()}
  `;

  bindEvents(root);
}

function bindEvents(root: HTMLElement) {
  root.querySelectorAll<HTMLElement>("[data-nav='home']").forEach((el) => {
    el.addEventListener("click", () => {
      state.view = "explore";
      state.searchQuery = "";
      state.activeFilter = "all";
      render();
      document.querySelector(".content")?.scrollTo({ top: 0, behavior: "smooth" });
    });
  });

  root.querySelectorAll<HTMLElement>("[data-nav='explore']").forEach((el) => {
    el.addEventListener("click", () => {
      state.view = "explore";
      render();
    });
  });

  root.querySelectorAll<HTMLElement>("[data-nav='modrinth']").forEach((el) => {
    el.addEventListener("click", () => {
      void openExternalBrowser("modrinth");
    });
  });

  root.querySelectorAll<HTMLElement>("[data-nav='curseforge']").forEach((el) => {
    el.addEventListener("click", () => {
      void openExternalBrowser("curseforge");
    });
  });

  // External browser search & version picking
  const extForm = root.querySelector<HTMLFormElement>("#ext-search-form");
  if (extForm) {
    const src = extForm.dataset.extSource as ExternalSource;
    const inp = root.querySelector<HTMLInputElement>("#ext-search-input");
    const mcSel = root.querySelector<HTMLSelectElement>("#ext-mc-select");
    const ldSel = root.querySelector<HTMLSelectElement>("#ext-loader-select");
    inp?.addEventListener("input", () => {
      state.extQuery[src] = inp.value;
    });
    mcSel?.addEventListener("change", () => {
      state.extMcVersion[src] = mcSel.value;
      void searchExternal(src);
    });
    ldSel?.addEventListener("change", () => {
      state.extLoader[src] = ldSel.value;
      void searchExternal(src);
    });
    extForm.addEventListener("submit", (e) => {
      e.preventDefault();
      if (inp) state.extQuery[src] = inp.value;
      void searchExternal(src);
    });
  }

  root.querySelectorAll<HTMLElement>("[data-ext-open]").forEach((el) => {
    el.addEventListener("click", () => {
      const pid = el.dataset.extOpen;
      const src = el.dataset.extSource as ExternalSource | undefined;
      if (!pid || !src) return;
      const hit = state.extResults[src].find((h) => h.projectId === pid);
      if (!hit) return;
      void openExternalDetailView(
        {
          source: hit.source,
          projectId: hit.projectId,
          slug: hit.slug,
          packId: hit.packId,
          name: hit.name,
          tagline: hit.tagline,
          author: hit.author,
          iconUrl: hit.iconUrl,
          bannerUrl: hit.bannerUrl,
          downloads: hit.downloads,
          categories: hit.categories,
          mcVersions: hit.mcVersions,
          loaders: hit.loaders,
        },
        src
      );
    });
  });

  root.querySelectorAll<HTMLElement>("[data-ext-install]").forEach((el) => {
    el.addEventListener("click", () => {
      const vid = el.dataset.extInstall;
      if (vid) void installExternalVersion(vid);
    });
  });

  root.querySelectorAll<HTMLElement>("[data-open-url]").forEach((el) => {
    el.addEventListener("click", () => {
      const url = el.dataset.openUrl;
      if (url) void ipc.openExternalUrl(url);
    });
  });

  root.querySelectorAll<HTMLElement>("[data-open-manual-dir]").forEach((el) => {
    el.addEventListener("click", () => {
      const pid = el.dataset.openManualDir;
      if (pid) void ipc.openGameDir(pid);
    });
  });

  root.querySelectorAll<HTMLElement>("[data-open-pack]").forEach((el) => {
    el.addEventListener("click", () => {
      state.contextMenu = null;
      const id = el.dataset.openPack;
      if (id) void openPackView(id);
    });
  });

  root.querySelectorAll<HTMLElement>("[data-rail-pack]").forEach((el) => {
    el.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      e.stopPropagation();
      const id = el.dataset.railPack;
      if (!id) return;
      state.contextMenu = { packId: id, x: e.clientX, y: e.clientY };
      render();
    });
  });

  if (state.contextMenu) {
    const ctxPackId = state.contextMenu.packId;
    root.querySelector("[data-ctx-action='pin']")?.addEventListener("click", () => {
      void pinPackToTop(ctxPackId);
    });
    root.querySelector("[data-ctx-action='unpin']")?.addEventListener("click", () => {
      void unpinPack(ctxPackId);
    });
    root.querySelector("[data-ctx-action='remove']")?.addEventListener("click", () => {
      void removePackFromRail(ctxPackId);
    });
    root.querySelector("[data-ctx-action='open-dir']")?.addEventListener("click", () => {
      state.contextMenu = null;
      render();
      void ipc.openGameDir(ctxPackId).catch((err) => {
        state.globalError = errMsg(err);
        render();
      });
    });
  }

  root.querySelectorAll<HTMLElement>("[data-tab]").forEach((el) => {
    el.addEventListener("click", () => {
      const tab = el.dataset.tab as DetailTab | undefined;
      if (tab) {
        state.detailTab = tab;
        render();
      }
    });
  });

  root.querySelectorAll<HTMLElement>("[data-filter]").forEach((el) => {
    el.addEventListener("click", () => {
      state.activeFilter = el.dataset.filter ?? "all";
      render();
    });
  });

  root.querySelectorAll<HTMLElement>("[data-view-mode]").forEach((el) => {
    el.addEventListener("click", () => {
      const mode = el.dataset.viewMode as ExploreViewMode | undefined;
      if (!mode) return;
      state.exploreView = mode;
      try {
        localStorage.setItem("rz_explore_view", mode);
      } catch {
        // ignore
      }
      render();
    });
  });

  const search = root.querySelector<HTMLInputElement>("#explore-search");
  if (search) {
    search.addEventListener("input", () => {
      state.searchQuery = search.value;
      const pos = search.selectionStart ?? search.value.length;
      render();
      const next = document.getElementById("explore-search") as HTMLInputElement | null;
      if (next) {
        next.focus();
        next.setSelectionRange(pos, pos);
      }
    });
  }

  root.querySelectorAll<HTMLElement>("[data-open-modal]").forEach((el) => {
    el.addEventListener("click", () => {
      state.modal = (el.dataset.openModal as ModalKind) ?? null;
      state.modalError = null;
      render();
    });
  });

  root.querySelectorAll<HTMLElement>("[data-close-modal]").forEach((el) => {
    el.addEventListener("click", (e) => {
      if (e.target === el || el.tagName === "BUTTON") {
        state.modal = null;
        state.modalError = null;
        render();
      }
    });
  });

  root.querySelectorAll<HTMLElement>("[data-win]").forEach((el) => {
    el.addEventListener("click", async () => {
      const win = getCurrentWindow();
      const act = el.dataset.win;
      if (act === "min") await win.minimize();
      if (act === "max") await win.toggleMaximize();
      if (act === "close") await win.close();
    });
  });

  root.querySelector("[data-action='discord']")?.addEventListener("click", () => {
    void ipc.openDiscord().catch((err) => {
      state.globalError = errMsg(err);
      render();
    });
  });

  root.querySelector("[data-action='refresh-catalog']")?.addEventListener("click", () => {
    void refreshCatalogAndPacks();
  });

  root.querySelector("[data-action='clear-error']")?.addEventListener("click", () => {
    state.globalError = null;
    render();
  });

  root.querySelector("[data-action='clear-info']")?.addEventListener("click", () => {
    state.infoBanner = null;
    render();
  });

  root.querySelector("[data-action='self-update']")?.addEventListener("click", () => {
    void installSelfUpdate();
  });

  root.querySelector("[data-action='check-self-update']")?.addEventListener("click", () => {
    void checkSelfUpdate(true);
  });

  root.querySelector("[data-action='primary']")?.addEventListener("click", () => {
    const pack = selectedPack();
    if (pack) void handlePrimaryAction(pack);
  });

  root.querySelector<HTMLElement>("[data-copy-ip]")?.addEventListener("click", async (e) => {
    const ip = (e.currentTarget as HTMLElement).dataset.copyIp;
    if (!ip) return;
    try {
      await navigator.clipboard.writeText(ip);
      state.copiedIp = true;
      render();
      setTimeout(() => {
        state.copiedIp = false;
        render();
      }, 1800);
    } catch {
      // ignore
    }
  });

  // External pack detail actions
  const extTarget = state.activeExternalTarget;
  if (state.view === "external-pack" && extTarget) {
    const buildInstallTarget = () => ({
      source: extTarget.source,
      projectId: extTarget.projectId,
      slug: extTarget.slug,
      packId: extTarget.packId,
      name: extTarget.name,
      tagline: extTarget.tagline,
      iconUrl: extTarget.iconUrl,
      bannerUrl: state.activeExternalDetail?.bannerUrl ?? extTarget.bannerUrl,
    });
    root.querySelector("[data-action='ext-back']")?.addEventListener("click", () => {
      state.view = state.externalReturnView;
      render();
    });
    root.querySelector("[data-action='toggle-fav']")?.addEventListener("click", () => {
      void togglePackFavorite(extTarget.packId);
    });
    root.querySelector("[data-action='ext-play']")?.addEventListener("click", () => {
      void handleLaunchById(extTarget.packId);
    });
    root.querySelector("[data-action='ext-install-latest']")?.addEventListener("click", () => {
      const latest = state.activeExternalVersions[0];
      if (latest) void installExternalVersion(latest.versionId, buildInstallTarget());
    });
    root.querySelectorAll<HTMLElement>("[data-ext-detail-install]").forEach((el) => {
      el.addEventListener("click", () => {
        const vid = el.dataset.extDetailInstall;
        if (vid) void installExternalVersion(vid, buildInstallTarget());
      });
    });
    root.querySelector("[data-pack-action='open-dir']")?.addEventListener("click", () => {
      void ipc.openGameDir(extTarget.packId).catch((err) => {
        state.globalError = errMsg(err);
        render();
      });
    });
    root.querySelector("[data-pack-action='view-logs']")?.addEventListener("click", async () => {
      try {
        state.logsContent = await ipc.readLatestLog(extTarget.packId);
        state.modal = "logs";
      } catch (err) {
        state.globalError = errMsg(err);
      }
      render();
    });
    root.querySelector("[data-pack-action='uninstall']")?.addEventListener("click", () => {
      state.uninstallKeepData = true;
      state.modalError = null;
      state.modal = "uninstall";
      render();
    });
    const ramGlobal = root.querySelector<HTMLInputElement>("#pack-ram-global");
    ramGlobal?.addEventListener("change", async () => {
      const ov = { ...(state.settings.packOverrides[extTarget.packId] ?? {}) };
      ov.memoryMb = ramGlobal.checked ? null : state.settings.memoryMb;
      state.settings.packOverrides[extTarget.packId] = ov;
      state.settings = await ipc.saveSettings(state.settings);
      render();
    });
    const ramSlider = root.querySelector<HTMLInputElement>("#pack-ram-slider");
    ramSlider?.addEventListener("change", async () => {
      const ov = { ...(state.settings.packOverrides[extTarget.packId] ?? {}) };
      ov.memoryMb = Number(ramSlider.value);
      state.settings.packOverrides[extTarget.packId] = ov;
      state.settings = await ipc.saveSettings(state.settings);
      render();
    });
  }

  // Pack-level actions
  const pack = selectedPack();
  if (state.view === "pack" && pack) {
    root.querySelector("[data-action='toggle-fav']")?.addEventListener("click", () => {
      void togglePackFavorite(pack.id);
    });
    root.querySelector("[data-pack-action='verify']")?.addEventListener("click", () => {
      void handleVerify(pack.id);
    });
    root.querySelector("[data-pack-action='open-dir']")?.addEventListener("click", () => {
      void ipc.openGameDir(pack.id).catch((err) => {
        state.globalError = errMsg(err);
        render();
      });
    });
    root.querySelector("[data-pack-action='view-logs']")?.addEventListener("click", async () => {
      try {
        state.logsContent = await ipc.readLatestLog(pack.id);
        state.modal = "logs";
      } catch (err) {
        state.globalError = errMsg(err);
      }
      render();
    });
    root.querySelector("[data-pack-action='uninstall']")?.addEventListener("click", () => {
      state.uninstallKeepData = true;
      state.modalError = null;
      state.modal = "uninstall";
      render();
    });

    const ramGlobal = root.querySelector<HTMLInputElement>("#pack-ram-global");
    ramGlobal?.addEventListener("change", async () => {
      const ov = { ...(state.settings.packOverrides[pack.id] ?? {}) };
      ov.memoryMb = ramGlobal.checked ? null : state.settings.memoryMb;
      state.settings.packOverrides[pack.id] = ov;
      state.settings = await ipc.saveSettings(state.settings);
      render();
    });

    const ramSlider = root.querySelector<HTMLInputElement>("#pack-ram-slider");
    ramSlider?.addEventListener("change", async () => {
      const ov = { ...(state.settings.packOverrides[pack.id] ?? {}) };
      ov.memoryMb = Number(ramSlider.value);
      state.settings.packOverrides[pack.id] = ov;
      state.settings = await ipc.saveSettings(state.settings);
      render();
    });

    const packAlpha = root.querySelector<HTMLInputElement>("#pack-alpha-toggle");
    packAlpha?.addEventListener("change", async () => {
      const ov = { ...(state.settings.packOverrides[pack.id] ?? {}) };
      ov.alphaChannel = packAlpha.checked;
      state.settings.packOverrides[pack.id] = ov;
      state.settings = await ipc.saveSettings(state.settings);
      await checkPack(pack.id, true);
      render();
    });
  }

  // Accounts modal
  root.querySelector("[data-action='ms-login']")?.addEventListener("click", async () => {
    state.msLoginBusy = true;
    state.modalError = null;
    render();
    try {
      state.accounts = await ipc.accountLoginMicrosoft();
    } catch (err) {
      state.modalError = errMsg(err);
    } finally {
      state.msLoginBusy = false;
      render();
    }
  });

  root.querySelector("[data-action='ms-cancel']")?.addEventListener("click", () => {
    void ipc.accountCancelLogin();
  });

  const offlineForm = root.querySelector<HTMLFormElement>("#offline-form");
  offlineForm?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const input = root.querySelector<HTMLInputElement>("#offline-username");
    const username = input?.value.trim() ?? "";
    if (!username) return;
    state.modalError = null;
    try {
      state.accounts = await ipc.accountAddOffline(username);
      state.offlineInput = "";
    } catch (err) {
      state.modalError = errMsg(err);
    }
    render();
  });

  root.querySelectorAll<HTMLElement>("[data-acct-select]").forEach((el) => {
    el.addEventListener("click", async () => {
      const id = el.dataset.acctSelect;
      if (!id) return;
      state.accounts = await ipc.accountSelect(id);
      render();
    });
  });

  root.querySelectorAll<HTMLElement>("[data-acct-remove]").forEach((el) => {
    el.addEventListener("click", async () => {
      const id = el.dataset.acctRemove;
      if (!id) return;
      state.accounts = await ipc.accountRemove(id);
      render();
    });
  });

  // Global settings modal
  const setLang = root.querySelector<HTMLSelectElement>("#set-lang");
  setLang?.addEventListener("change", async () => {
    state.settings.language = setLang.value === "en" ? "en" : "es";
    state.settings = await ipc.saveSettings(state.settings);
    render();
  });

  const setRam = root.querySelector<HTMLInputElement>("#set-ram");
  setRam?.addEventListener("change", async () => {
    state.settings.memoryMb = Number(setRam.value);
    state.settings = await ipc.saveSettings(state.settings);
    render();
  });

  const setAlpha = root.querySelector<HTMLInputElement>("#set-alpha");
  setAlpha?.addEventListener("change", async () => {
    state.settings.alphaChannel = setAlpha.checked;
    state.settings = await ipc.saveSettings(state.settings);
    render();
  });

  // Logs & uninstall modals
  root.querySelector("[data-action='copy-logs']")?.addEventListener("click", () => {
    void navigator.clipboard.writeText(state.logsContent);
  });

  root.querySelector("[data-action='open-logs-dir']")?.addEventListener("click", () => {
    if (state.selectedPackId) void ipc.openLogsDir(state.selectedPackId);
  });

  const uninstallKeep = root.querySelector<HTMLInputElement>("#uninstall-keep");
  uninstallKeep?.addEventListener("change", () => {
    state.uninstallKeepData = uninstallKeep.checked;
  });

  root.querySelector("[data-action='confirm-uninstall']")?.addEventListener("click", () => {
    if (state.selectedPackId) void handleUninstall(state.selectedPackId);
  });
}

function navigateBack() {
  if (state.contextMenu) {
    state.contextMenu = null;
    render();
    return;
  }
  if (state.modal) {
    state.modal = null;
    state.modalError = null;
    render();
    return;
  }
  if (state.view === "external-pack") {
    state.view = state.externalReturnView;
    render();
  } else if (state.view === "pack") {
    state.view = "explore";
    render();
  }
}

async function bootstrap() {
  document.addEventListener("contextmenu", (e) => {
    const target = e.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === "INPUT" ||
        target.tagName === "TEXTAREA" ||
        target.closest(".log-pre"))
    ) {
      return;
    }
    e.preventDefault();
  });

  document.addEventListener("click", (e) => {
    if (!state.contextMenu) return;
    const target = e.target as HTMLElement | null;
    if (!target?.closest(".ctx-menu")) {
      state.contextMenu = null;
      render();
    }
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && state.contextMenu) {
      state.contextMenu = null;
      render();
      return;
    }
    if (e.altKey && e.key === "ArrowLeft") {
      e.preventDefault();
      navigateBack();
    }
  });

  // Mouse Back side button (button === 3)
  window.addEventListener("mouseup", (e) => {
    if (e.button === 3) {
      e.preventDefault();
      navigateBack();
    }
  });
  window.addEventListener("mousedown", (e) => {
    if (e.button === 3) {
      e.preventDefault();
    }
  });

  const [info, settings, accounts, externalInstalled] = await Promise.all([
    ipc.appInfo(),
    ipc.getSettings(),
    ipc.accountsList(),
    ipc.externalInstalledList(),
  ]);
  state.info = info;
  state.settings = settings;
  state.accounts = accounts;
  state.externalInstalled = externalInstalled;

  await Promise.all([
    ipc.onPackProgress((p) => {
      state.downloadProgress[p.packId] = p;
      render();
    }),
    ipc.onVerifyProgress((p) => {
      state.verifyProgress[p.packId] = p;
      render();
    }),
    ipc.onLaunchProgress((p) => {
      state.launchProgress[p.packId] = p;
      render();
    }),
    ipc.onLaunchState(async (ev) => {
      if (ev.state === "exited" || ev.state === "failed") {
        if (state.runningPackId === ev.packId) {
          state.runningPackId = null;
        }
        state.launchProgress[ev.packId] = null;
        if (ev.error) {
          state.globalError = ev.error;
        }
        try {
          const win = getCurrentWindow();
          await win.unminimize();
          await win.setFocus();
        } catch {
          // ignore
        }
        render();
      }
    }),
  ]);

  render();
  await refreshCatalogAndPacks();
  void checkSelfUpdate(false);
}

void bootstrap();
