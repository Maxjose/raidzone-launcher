# Publishes Tauri v2 updater manifest (`latest.json`) from a GitHub Release to the RaidZone CDN
# over SSH using `tools/vps-config.json`.
#
# Usage:
#   .\tools\publish_launcher_v2.ps1 -Tag "v1.0.0"
#   .\tools\publish_launcher_v2.ps1 -DryRun
param(
    [string]$Repo = 'Maxjose/raidzone-launcher',
    [string]$Tag = '',
    [string]$Cdn = 'https://cdn.raidzone.online',
    [string]$VpsConfig = "$PSScriptRoot\vps-config.json",
    [switch]$DryRun
)
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$headers = @{ 'User-Agent' = 'RaidZone-publish-launcher' }

$api = if ($Tag) {
    "https://api.github.com/repos/$Repo/releases/tags/$Tag"
} else {
    "https://api.github.com/repos/$Repo/releases/latest"
}
$release = Invoke-RestMethod $api -Headers $headers
$asset = $release.assets | Where-Object { $_.name -eq 'latest.json' } | Select-Object -First 1
if (-not $asset) {
    throw "La release $($release.tag_name) en $Repo no contiene latest.json (verifica TAURI_SIGNING_PRIVATE_KEY en GitHub Secrets)."
}

$raw = (Invoke-WebRequest $asset.browser_download_url -Headers $headers -UseBasicParsing).Content
if ($raw -is [byte[]]) { $raw = [Text.Encoding]::UTF8.GetString($raw) }
$parsed = $raw | ConvertFrom-Json
if (-not $parsed.version -or -not $parsed.platforms) {
    throw "latest.json no tiene el formato esperado de Tauri (version + platforms)."
}

$platforms = ($parsed.platforms.PSObject.Properties.Name) -join ', '
Write-Host "Release:     $($release.tag_name)"
Write-Host "Version:     $($parsed.version)"
Write-Host "Plataformas: $platforms"

if ($DryRun) {
    Write-Host "DryRun: no se subio nada."
    return
}

if (-not (Test-Path $VpsConfig)) {
    throw "No se encontro $VpsConfig (copia tools/vps-config.example.json a tools/vps-config.json)."
}
$cfg = Get-Content $VpsConfig -Raw | ConvertFrom-Json
$remoteDir = "$($cfg.remote_root.TrimEnd('/'))/launcher"
$remotePath = "$remoteDir/latest.json"
$tmpPath = "$remotePath.tmp"

$raw | ssh -i $cfg.key_path -p $cfg.port -o BatchMode=yes "$($cfg.user)@$($cfg.host)" "mkdir -p '$remoteDir' && cat > '$tmpPath' && chmod 0644 '$tmpPath' && mv -f '$tmpPath' '$remotePath'"
if ($LASTEXITCODE -ne 0) { throw "Fallo la subida de latest.json al VPS." }

$live = Invoke-RestMethod "$Cdn/launcher/latest.json?nocache=$([guid]::NewGuid())"
if ($live.version -ne $parsed.version) {
    throw "El CDN devolvio version $($live.version) en lugar de $($parsed.version)."
}
Write-Host "OK: RaidZone Launcher ($($parsed.version)) anunciado en $Cdn/launcher/latest.json"
