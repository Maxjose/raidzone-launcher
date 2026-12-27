@echo off
setlocal
rem Inicia RaidZone Launcher en modo desarrollo (ventana nativa Tauri + recarga en caliente Vite).
set "CARGO_TARGET_DIR=C:\Temp\raidzone-target"
if exist "%USERPROFILE%\.cargo\winlibs-fix.specs" (
  for %%I in ("%USERPROFILE%\.cargo\winlibs-fix.specs") do set "RUSTFLAGS=-C link-arg=-specs=%%~sI"
)
cd /d "%~dp0."
call npm.cmd run tauri dev
endlocal
