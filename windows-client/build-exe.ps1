# Shortcut: runs the main build script in ..\scripts
& (Join-Path (Split-Path -Parent $PSScriptRoot) 'scripts\build-exe.ps1') @args
