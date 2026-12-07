<#
.SYNOPSIS
Single-command operations helper for Snapmap+ Cloudflare infrastructure.

.DESCRIPTION
Manage the snapmap-plus-community Worker, D1 database, R2 buckets, logs, and
moderator roles without clicking through the Cloudflare dashboard.

Usage:
  .\scripts\ops.ps1 status
  .\scripts\ops.ps1 logs
  .\scripts\ops.ps1 deploy
  .\scripts\ops.ps1 backup
  .\scripts\ops.ps1 secret <SECRET_NAME>
  .\scripts\ops.ps1 mod <github|discord|steam|google> <subject> [mod|user]
#>
param(
    [Parameter(Position = 0)]
    [ValidateSet('status', 'logs', 'deploy', 'backup', 'secret', 'mod', 'help')]
    [string]$Command = 'help',

    [Parameter(Position = 1)]
    [string]$Arg1 = '',

    [Parameter(Position = 2)]
    [string]$Arg2 = '',

    [Parameter(Position = 3)]
    [string]$Arg3 = 'mod'
)

$ErrorActionPreference = 'Stop'
$RepoRoot = Split-Path -Parent $PSScriptRoot
$Config = Join-Path $RepoRoot 'api\wrangler.toml'

# Clear any narrow D1-only token so Wrangler always uses the full OAuth login.
Remove-Item Env:CLOUDFLARE_API_TOKEN -ErrorAction SilentlyContinue

function Invoke-Status {
    Write-Host "=== Live Endpoints ==="
    foreach ($u in @(
        'https://api.snapmapplus.com/health',
        'https://www.snapmapplus.com/releases/latest',
        'https://api.snapmapplus.com/workshop/mods'
    )) {
        try {
            $r = Invoke-WebRequest -UseBasicParsing -Uri $u -TimeoutSec 10
            $preview = ($r.Content -replace '\s+', ' ')
            if ($preview.Length -gt 100) { $preview = $preview.Substring(0, 100) + '...' }
            Write-Host "  OK $($r.StatusCode) $u -> $preview"
        } catch {
            Write-Host "  ERR $u -> $($_.Exception.Message)"
        }
    }

    Write-Host "`n=== D1 Database (snapmap-platform) ==="
    Push-Location $RepoRoot
    try {
        $sql = "SELECT (SELECT COUNT(*) FROM account) AS accounts, (SELECT COUNT(*) FROM device WHERE revoked IS NULL) AS active_devices, (SELECT COUNT(*) FROM mod) AS mods, (SELECT COUNT(*) FROM release) AS releases, (SELECT COUNT(*) FROM subscription WHERE state='subscribed') AS subscriptions, (SELECT COUNT(*) FROM post) AS posts, (SELECT COUNT(*) FROM comment) AS comments, (SELECT COUNT(*) FROM report WHERE state='open') AS open_reports;"
        $prevEap = $ErrorActionPreference
        $ErrorActionPreference = 'Continue'
        $raw = (npx wrangler d1 execute DB --remote --config $Config --json --command $sql 2>$null) -join "`n"
        $ErrorActionPreference = $prevEap
        $jsonStart = $raw.IndexOf('[')
        if ($jsonStart -lt 0) { throw "Unexpected D1 output: $raw" }
        $parsed = $raw.Substring($jsonStart) | ConvertFrom-Json
        $row = $parsed[0].results[0]
        $sizeBytes = [double]$parsed[0].meta.size_after
        $sizeMB = [math]::Round($sizeBytes / 1MB, 2)
        Write-Host ("  Size: {0} MB / 10240 MB (warn at 8192 MB)" -f $sizeMB)
        if ($sizeBytes -ge 8GB) {
            Write-Warning "D1 size is at or above 8 GB; rehearse Postgres cutover."
        }
        $row | Format-List | Out-String | ForEach-Object { $_.TrimEnd() } | Write-Host

        Write-Host "`n=== Worker Secrets ==="
        $ErrorActionPreference = 'Continue'
        $sec = (npx wrangler secret list --config $Config 2>$null) -join "`n"
        $ErrorActionPreference = $prevEap
        $secStart = $sec.IndexOf('[')
        $secObj = $sec.Substring($secStart) | ConvertFrom-Json
        Write-Host ("  " + (($secObj | ForEach-Object { $_.name }) -join ', '))
    } finally {
        Pop-Location
    }
}

function Invoke-Logs {
    Push-Location $RepoRoot
    try {
        npx wrangler tail --config $Config
    } finally {
        Pop-Location
    }
}

function Invoke-Deploy {
    Push-Location $RepoRoot
    try {
        npm run build
        if ($LASTEXITCODE -ne 0) { throw "npm run build failed" }
        npx wrangler deploy --config $Config
        if ($LASTEXITCODE -ne 0) { throw "wrangler deploy failed" }
    } finally {
        Pop-Location
    }
}

function Invoke-Backup {
    $dir = Join-Path $RepoRoot 'backups'
    New-Item -ItemType Directory -Force -Path $dir | Out-Null
    $stamp = (Get-Date).ToUniversalTime().ToString('yyyyMMdd-HHmmss')
    $out = Join-Path $dir "snapmap-platform-$stamp.sql"
    Push-Location $RepoRoot
    try {
        npx wrangler d1 export DB --remote --config $Config --output $out
        if ($LASTEXITCODE -ne 0) { throw "d1 export failed" }
        Write-Host "Saved D1 backup to $out"
    } finally {
        Pop-Location
    }
}

function Invoke-Secret {
    if ($Arg1 -notmatch '^[A-Z][A-Z0-9_]{1,63}$') {
        throw "Provide a valid uppercase secret name, e.g.: .\scripts\ops.ps1 secret GOOGLE_CLIENT_SECRET"
    }
    $sec = Read-Host -AsSecureString "Paste secret value for $Arg1 and press Enter"
    $bstr = [System.Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec)
    try {
        $plain = [System.Runtime.InteropServices.Marshal]::PtrToStringAuto($bstr)
    } finally {
        [System.Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
    }
    if ($null -eq $plain) { $plain = '' }
    $plain = $plain -replace '^[\s\uFEFF]+|[\s\uFEFF]+$', ''
    if ($plain.Length -lt 8) {
        throw "Secret value was empty or too short ($($plain.Length) chars); nothing uploaded."
    }
    if ($plain -match '[\x00-\x1F\x7F\uFEFF]') {
        throw "Secret value contains control characters or a BOM; nothing uploaded."
    }
    if ($plain -match '(?i)^\.\\scripts\\|^npx\s+wrangler') {
        throw "That looks like a shell command rather than a secret; nothing uploaded."
    }
    Push-Location $RepoRoot
    try {
        # PowerShell 5.1 under UTF-8 (chcp 65001) uses a BOM-emitting Console.InputEncoding for
        # native-command stdin pipes, and wrangler secret put only trims trailing whitespace.
        $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
        $prevIn = [Console]::InputEncoding
        $prevOut = $OutputEncoding
        $prevEap = $ErrorActionPreference
        try {
            [Console]::InputEncoding = $utf8NoBom
            $OutputEncoding = $utf8NoBom
            $ErrorActionPreference = 'Continue'
            $plain | npx wrangler secret put $Arg1 --config $Config
            $code = $LASTEXITCODE
        } finally {
            [Console]::InputEncoding = $prevIn
            $OutputEncoding = $prevOut
            $ErrorActionPreference = $prevEap
        }
        if ($code -ne 0) { throw "wrangler secret put failed (exit $code)" }
    } finally {
        Pop-Location
    }
}

function Invoke-Mod {
    if ($Arg1 -notmatch '^(github|discord|steam|google)$') {
        throw "Provider must be github, discord, steam, or google."
    }
    if ($Arg2 -notmatch '^[A-Za-z0-9._:-]{1,128}$') {
        throw "Invalid provider subject."
    }
    if ($Arg3 -notmatch '^(user|mod|admin)$') {
        throw "Role must be user, mod, or admin."
    }
    Push-Location $RepoRoot
    try {
        $sql = "UPDATE account SET role='$Arg3' WHERE id=(SELECT account FROM identity WHERE provider='$Arg1' AND subject='$Arg2'); SELECT a.id, a.handle, a.display, a.role FROM account a JOIN identity i ON i.account=a.id WHERE i.provider='$Arg1' AND i.subject='$Arg2';"
        npx wrangler d1 execute DB --remote --config $Config --command $sql
    } finally {
        Pop-Location
    }
}

switch ($Command) {
    'status' { Invoke-Status }
    'logs'   { Invoke-Logs }
    'deploy' { Invoke-Deploy }
    'backup' { Invoke-Backup }
    'secret' { Invoke-Secret }
    'mod'    { Invoke-Mod }
    default  { Get-Help $PSCommandPath -Detailed }
}
