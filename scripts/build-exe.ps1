<#
 Windows EXE build script.
 Usage (PowerShell, project root):   powershell -ExecutionPolicy Bypass -File scripts\build-exe.ps1
 Optional:  -Installer   (Inno Setup install korle Setup.exe o banabe)
#>
param([switch]$Installer)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$proj = Join-Path $root 'windows-client\ScreenShareClient.csproj'
$out  = Join-Path $root 'dist\client'

function Fail($m) { Write-Host "ERROR: $m" -ForegroundColor Red; exit 1 }

Write-Host '== Dependency check ==' -ForegroundColor Cyan
if ($env:OS -ne 'Windows_NT') { Fail 'Eta Windows e chalate hobe.' }
$dotnet = Get-Command dotnet -ErrorAction SilentlyContinue
if (-not $dotnet) { Fail '.NET 8 SDK nei. Install: https://dotnet.microsoft.com/download/dotnet/8.0  (SDK, not Runtime)' }
$sdks = & dotnet --list-sdks
if (-not ($sdks | Select-String '^8\.')) { Fail ".NET SDK 8.x paoa jay nai. Installed: $sdks" }
Write-Host "dotnet OK: $(& dotnet --version)"

Write-Host '== Restore + Publish (self-contained single EXE) ==' -ForegroundColor Cyan
if (Test-Path $out) { Remove-Item $out -Recurse -Force }
& dotnet publish $proj -c Release -r win-x64 --self-contained true `
    -p:PublishSingleFile=true -p:IncludeNativeLibrariesForSelfExtract=true -p:EnableCompressionInSingleFile=true `
    -o $out
if ($LASTEXITCODE -ne 0) { Fail 'dotnet publish fail korse. Upore error ta dekho.' }

Copy-Item (Join-Path $root 'windows-client\.env.client.example') (Join-Path $out '.env.client.example') -Force
$exe = Join-Path $out 'ScreenShareClient.exe'
if (-not (Test-Path $exe)) { Fail 'EXE toiri hoy nai.' }
Write-Host "`nEXE ready: $exe" -ForegroundColor Green

if ($Installer) {
    $iscc = @("$env:ProgramFiles(x86)\Inno Setup 6\ISCC.exe", "$env:ProgramFiles\Inno Setup 6\ISCC.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
    if (-not $iscc) { Fail 'Inno Setup 6 paoa jay nai: https://jrsoftware.org/isdl.php' }
    & $iscc (Join-Path $root 'installer\installer.iss')
    if ($LASTEXITCODE -ne 0) { Fail 'Inno Setup compile fail.' }
    Write-Host "Installer ready: $(Join-Path $root 'dist\installer\ScreenShareClient-Setup.exe')" -ForegroundColor Green
}
