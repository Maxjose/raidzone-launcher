import type { Language } from "../ipc";

export interface Strings {
  explore: string;
  exploreSubtitle: string;
  searchPlaceholder: string;
  filterAll: string;
  filterInstalled: string;
  featuredBadge: string;
  viewPack: string;
  refreshCatalog: string;
  discordTooltip: string;
  accounts: string;
  noAccount: string;
  settings: string;
  tabOverview: string;
  tabChangelog: string;
  tabOptions: string;
  aboutPack: string;
  technicalInfo: string;
  minecraftLabel: string;
  loaderLabel: string;
  ramRecommended: string;
  serverIp: string;
  copyIp: string;
  copied: string;
  installedVersion: string;
  notInstalled: string;
  statusActive: string;
  statusInstalled: string;
  statusUpdate: string;
  statusComingSoon: string;
  statusArchived: string;
  btnInstall: string;
  btnUpdate: string;
  btnPlay: string;
  btnPlaying: string;
  btnChecking: string;
  btnRetry: string;
  btnCancel: string;
  btnComingSoon: string;
  noChangelog: string;
  packRamOverride: string;
  packRamUseGlobal: string;
  packAlphaChannel: string;
  packAlphaDesc: string;
  packActionsTitle: string;
  verifyFiles: string;
  openFolder: string;
  viewLogs: string;
  uninstallPack: string;
  uninstallConfirmTitle: string;
  uninstallConfirmDesc: string;
  uninstallKeepData: string;
  uninstallAction: string;
  close: string;
  accountsTitle: string;
  accountsSubtitle: string;
  loginMicrosoft: string;
  loginMicrosoftBusy: string;
  offlineHeading: string;
  offlinePlaceholder: string;
  offlineAdd: string;
  accountActive: string;
  accountSelect: string;
  accountRemove: string;
  accountEmpty: string;
  settingsTitle: string;
  languageLabel: string;
  globalRamLabel: string;
  globalAlphaLabel: string;
  globalAlphaDesc: string;
  dataDirLabel: string;
  launcherVersionLabel: string;
  checkLauncherUpdate: string;
  launcherUpdateReady: string;
  launcherUpdating: string;
  launcherUpToDate: string;
  logsTitle: string;
  copyLogs: string;
  openLogsFolder: string;
  verifyOk: string;
  verifyFound: string;
  noPacksMatch: string;
  pinToTop: string;
  unpinPack: string;
  removeFromRail: string;
  addFavorite: string;
  inFavorites: string;
  viewBanners: string;
  viewIcons: string;
  viewList: string;
  backToExplore: string;
}

const ES: Strings = {
  explore: "Explorar",
  exploreSubtitle: "Descubre, instala y actualiza los modpacks oficiales de la comunidad RaidZone.",
  searchPlaceholder: "Buscar modpacks, versiones o etiquetas...",
  filterAll: "Todos",
  filterInstalled: "Instalados",
  featuredBadge: "Destacado",
  viewPack: "Ver modpack",
  refreshCatalog: "Actualizar catálogo",
  discordTooltip: "Unirse al Discord de RaidZone",
  accounts: "Cuentas",
  noAccount: "Sin cuenta",
  settings: "Ajustes",
  tabOverview: "Resumen",
  tabChangelog: "Actualizaciones",
  tabOptions: "Instancia",
  aboutPack: "Acerca de este modpack",
  technicalInfo: "Ficha técnica",
  minecraftLabel: "Minecraft",
  loaderLabel: "Loader",
  ramRecommended: "RAM recomendada",
  serverIp: "Servidor oficial",
  copyIp: "Copiar IP",
  copied: "Copiado",
  installedVersion: "Instalado",
  notInstalled: "Sin instalar",
  statusActive: "Disponible",
  statusInstalled: "Instalado",
  statusUpdate: "Actualización",
  statusComingSoon: "Próximamente",
  statusArchived: "Archivado",
  btnInstall: "Instalar",
  btnUpdate: "Actualizar",
  btnPlay: "Jugar",
  btnPlaying: "En ejecución",
  btnChecking: "Comprobando...",
  btnRetry: "Reintentar",
  btnCancel: "Cancelar",
  btnComingSoon: "Próximamente",
  noChangelog: "Todavía no hay notas de actualización publicadas para este modpack.",
  packRamOverride: "Memoria RAM para este modpack",
  packRamUseGlobal: "Usar ajuste global",
  packAlphaChannel: "Canal Alpha / Pruebas",
  packAlphaDesc: "Recibe compilaciones anticipadas para testers de este modpack.",
  packActionsTitle: "Mantenimiento de la instancia",
  verifyFiles: "Verificar integridad (SHA-256)",
  openFolder: "Abrir carpeta del juego",
  viewLogs: "Ver último log",
  uninstallPack: "Desinstalar modpack",
  uninstallConfirmTitle: "¿Desinstalar modpack?",
  uninstallConfirmDesc: "Se eliminarán los mods y configuraciones gestionadas de esta instancia.",
  uninstallKeepData: "Conservar mis mundos (saves), capturas y options.txt",
  uninstallAction: "Sí, desinstalar",
  close: "Cerrar",
  accountsTitle: "Cuentas de Minecraft",
  accountsSubtitle: "Inicia sesión con tu cuenta Microsoft oficial o agrega un perfil en Modo Offline.",
  loginMicrosoft: "Iniciar sesión con Microsoft",
  loginMicrosoftBusy: "Esperando respuesta en el navegador...",
  offlineHeading: "Modo Offline (Sin conexión)",
  offlinePlaceholder: "Nombre de usuario (3–16 caracteres)",
  offlineAdd: "Agregar perfil Offline",
  accountActive: "Activa",
  accountSelect: "Usar",
  accountRemove: "Quitar",
  accountEmpty: "Todavía no has agregado ninguna cuenta.",
  settingsTitle: "Ajustes de RaidZone Launcher",
  languageLabel: "Idioma",
  globalRamLabel: "Memoria RAM global por defecto",
  globalAlphaLabel: "Canal Alpha por defecto",
  globalAlphaDesc: "Activa actualizaciones de prueba en modpacks compatibles.",
  dataDirLabel: "Carpeta de datos",
  launcherVersionLabel: "Versión del launcher",
  checkLauncherUpdate: "Buscar actualización",
  launcherUpdateReady: "Nueva versión del launcher disponible",
  launcherUpdating: "Actualizando launcher...",
  launcherUpToDate: "Tu launcher está al día.",
  logsTitle: "Registro del modpack",
  copyLogs: "Copiar log",
  openLogsFolder: "Abrir carpeta logs",
  verifyOk: "Todos los archivos coinciden con el manifiesto oficial.",
  verifyFound: "Se detectaron archivos faltantes o modificados. Pulsa Actualizar para repararlos.",
  noPacksMatch: "No se encontraron modpacks con ese filtro.",
  pinToTop: "Fijar arriba en la barra",
  unpinPack: "Quitar de fijados",
  removeFromRail: "Quitar de la barra lateral",
  addFavorite: "Añadir a la barra",
  inFavorites: "En favoritos",
  viewBanners: "Vista banners",
  viewIcons: "Vista íconos",
  viewList: "Vista listado",
  backToExplore: "Volver a Explorar",
};

const EN: Strings = {
  explore: "Explore",
  exploreSubtitle: "Browse, install and update official RaidZone community modpacks.",
  searchPlaceholder: "Search modpacks, versions or tags...",
  filterAll: "All",
  filterInstalled: "Installed",
  featuredBadge: "Featured",
  viewPack: "View modpack",
  refreshCatalog: "Refresh catalog",
  discordTooltip: "Join RaidZone Discord",
  accounts: "Accounts",
  noAccount: "No account",
  settings: "Settings",
  tabOverview: "Overview",
  tabChangelog: "Updates",
  tabOptions: "Instance",
  aboutPack: "About this modpack",
  technicalInfo: "Specifications",
  minecraftLabel: "Minecraft",
  loaderLabel: "Loader",
  ramRecommended: "Recommended RAM",
  serverIp: "Official Server",
  copyIp: "Copy IP",
  copied: "Copied",
  installedVersion: "Installed",
  notInstalled: "Not installed",
  statusActive: "Available",
  statusInstalled: "Installed",
  statusUpdate: "Update",
  statusComingSoon: "Coming Soon",
  statusArchived: "Archived",
  btnInstall: "Install",
  btnUpdate: "Update",
  btnPlay: "Play",
  btnPlaying: "Running",
  btnChecking: "Checking...",
  btnRetry: "Retry",
  btnCancel: "Cancel",
  btnComingSoon: "Coming Soon",
  noChangelog: "No changelog entries have been published for this modpack yet.",
  packRamOverride: "RAM allocation for this modpack",
  packRamUseGlobal: "Use global setting",
  packAlphaChannel: "Alpha / Testing Channel",
  packAlphaDesc: "Receive early preview builds for this modpack.",
  packActionsTitle: "Instance maintenance",
  verifyFiles: "Verify integrity (SHA-256)",
  openFolder: "Open game folder",
  viewLogs: "View latest log",
  uninstallPack: "Uninstall modpack",
  uninstallConfirmTitle: "Uninstall modpack?",
  uninstallConfirmDesc: "Managed mods and configs for this instance will be deleted.",
  uninstallKeepData: "Keep my worlds (saves), screenshots and options.txt",
  uninstallAction: "Yes, uninstall",
  close: "Close",
  accountsTitle: "Minecraft Accounts",
  accountsSubtitle: "Sign in with your Microsoft account or add an Offline Mode profile.",
  loginMicrosoft: "Sign in with Microsoft",
  loginMicrosoftBusy: "Waiting for browser sign-in...",
  offlineHeading: "Offline Mode",
  offlinePlaceholder: "Username (3–16 chars)",
  offlineAdd: "Add Offline profile",
  accountActive: "Active",
  accountSelect: "Select",
  accountRemove: "Remove",
  accountEmpty: "No accounts added yet.",
  settingsTitle: "RaidZone Launcher Settings",
  languageLabel: "Language",
  globalRamLabel: "Default global RAM",
  globalAlphaLabel: "Default Alpha channel",
  globalAlphaDesc: "Enable preview builds on supported modpacks.",
  dataDirLabel: "Data directory",
  launcherVersionLabel: "Launcher version",
  checkLauncherUpdate: "Check for updates",
  launcherUpdateReady: "New launcher version available",
  launcherUpdating: "Updating launcher...",
  launcherUpToDate: "Your launcher is up to date.",
  logsTitle: "Modpack log",
  copyLogs: "Copy log",
  openLogsFolder: "Open logs folder",
  verifyOk: "All files match the official manifest.",
  verifyFound: "Missing or modified files detected. Click Update to repair them.",
  noPacksMatch: "No modpacks match your current filter.",
  pinToTop: "Pin to top of sidebar",
  unpinPack: "Unpin from top",
  removeFromRail: "Remove from sidebar",
  addFavorite: "Add to sidebar",
  inFavorites: "Favorited",
  viewBanners: "Banner view",
  viewIcons: "Icon view",
  viewList: "List view",
  backToExplore: "Back to Explore",
};

export function t(lang: Language): Strings {
  return lang === "en" ? EN : ES;
}
