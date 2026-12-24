@echo off
setlocal
rem Inicia RaidZone Launcher en modo desarrollo (ventana nativa Tauri + recarga en caliente Vite).
rem Vite corre en la ruta real y Cargo usa R:\ para evitar espacios en OUT_DIR con MinGW.
subst R: /D >nul 2>&1
subst R: "%~dp0." >nul 2>&1
set "CARGO_TARGET_DIR=R:\src-tauri\target"
if exist "%USERPROFILE%\.cargo\winlibs-fix.specs" (
  for %%I in ("%USERPROFILE%\.cargo\winlibs-fix.specs") do set "RUSTFLAGS=-C link-arg=-specs=%%~sI"
)
cd /d "%~dp0."
call npm.cmd run tauri dev
endlocal
