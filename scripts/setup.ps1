<# Server setup: dependency check, npm install, server\.env toiri (random JWT secret + admin password hash) #>
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$server = Join-Path $root 'server'
function Fail($m) { Write-Host "ERROR: $m" -ForegroundColor Red; exit 1 }

if (-not (Get-Command node -ErrorAction SilentlyContinue)) { Fail 'Node.js 20+ install koro: https://nodejs.org (LTS)' }
$ver = [int]((& node -v).TrimStart('v').Split('.')[0])
if ($ver -lt 20) { Fail "Node 20+ lagbe, ache v$ver" }
if (-not (Get-Command ffmpeg -ErrorAction SilentlyContinue)) {
    Write-Host 'WARNING: ffmpeg PATH e nei. Recording chalate lagbe: https://www.gyan.dev/ffmpeg/builds/  (ba server\.env e FFMPEG_PATH dao)' -ForegroundColor Yellow
}

Push-Location $server
try {
    Write-Host '== npm install ==' -ForegroundColor Cyan
    & npm install --omit=dev
    if ($LASTEXITCODE -ne 0) { Fail 'npm install fail korse (better-sqlite3 install e error hole Node LTS version use koro).' }

    $envPath = Join-Path $server '.env'
    if (Test-Path $envPath) {
        Write-Host '.env agei ache, ager moto rakhlam.' -ForegroundColor Yellow
    } else {
        $b = New-Object byte[] 48
        $rng = New-Object System.Security.Cryptography.RNGCryptoServiceProvider
        $rng.GetBytes($b)
        $jwt = [Convert]::ToBase64String($b)

        $sec = Read-Host 'Admin password (minimum 8 character)' -AsSecureString
        $plain = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec))
        if ($plain.Length -lt 8) { Fail 'Password kom ekta choto (min 8).' }
        $env:SS_PW = $plain
        $hash = (& node src/tools/hash-password.js).Trim()
        Remove-Item Env:\SS_PW

        $tok = Read-Host 'Telegram Bot Token (ekhon na dile Enter chap, pore Dashboard theke dite parbe)'
        $chan = Read-Host 'Telegram Channel ID (e.g. -100123..., pore dile Enter)'

        $txt = Get-Content (Join-Path $server '.env.example') -Raw
        $txt = $txt -replace 'JWT_SECRET=.*', "JWT_SECRET=$jwt"
        $txt = $txt -replace 'ADMIN_PASSWORD_HASH=.*', "ADMIN_PASSWORD_HASH=$hash"
        if ($tok)  { $txt = $txt -replace 'TELEGRAM_BOT_TOKEN=.*', "TELEGRAM_BOT_TOKEN=$tok" }
        if ($chan) { $txt = $txt -replace 'TELEGRAM_CHANNEL_ID=.*', "TELEGRAM_CHANNEL_ID=$chan" }
        Set-Content -Path $envPath -Value $txt -Encoding UTF8
        Write-Host 'server\.env toiri hoyeche (eta kokhono GitHub e upload korbe na).' -ForegroundColor Green
    }
} finally { Pop-Location }
Write-Host "`nSetup sesh. Server chalate: scripts\start-server.ps1" -ForegroundColor Green
