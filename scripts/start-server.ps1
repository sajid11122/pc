$root = Split-Path -Parent $PSScriptRoot
Set-Location (Join-Path $root 'server')
if (-not (Test-Path '.env')) { Write-Host 'server\.env nei. Age scripts\setup.ps1 chalao.' -ForegroundColor Red; exit 1 }
& node src/index.js
