<#
.SYNOPSIS
Single-command operations helper for Snapmap+ Cloudflare infrastructure.

.DESCRIPTION
Manage the snapmap-plus-community Worker, D1 database, R2 buckets, logs, and
moderator roles without clicking through the Cloudflare dashboard.

Usage:
  .\scripts\ops.ps1 status
  .\scripts\ops.ps1 check-oauth
  .\scripts\ops.ps1 logs
  .\scripts\ops.ps1 deploy
  .\scripts\ops.ps1 backup
  .\scripts\ops.ps1 secret <SECRET_NAME>
  .\scripts\ops.ps1 mod <github|discord|steam|google> <subject> [mod|user]
#>
param(
    [Parameter(Position = 0)]
    [ValidateSet('status', 'check-oauth', 'logs', 'deploy', 'backup', 'secret', 'mod', 'help')]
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

$DirectSecrets = @('R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY')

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
        $names = @($secObj | ForEach-Object { $_.name })
        Write-Host ("  " + ($names -join ', '))
        $missing = @($DirectSecrets | Where-Object { $names -cnotcontains $_ })
        if ($missing.Count) {
            Write-Host ("  Streaming tickets. Direct R2 needs " + ($missing -join ', '))
        } else {
            Write-Host "  Direct R2 configured. All three signing secrets are present."
        }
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

function Get-WranglerVar([string]$VarName) {
    $toml = Get-Content -Raw -Path $Config
    $m = [regex]::Match($toml, "(?m)^\s*$([regex]::Escape($VarName))\s*=\s*`"([^`"]*)`"")
    if ($m.Success) { return $m.Groups[1].Value.Trim() }
    return ''
}

function Test-OAuthClientSecret([string]$SecretName, [string]$SecretValue) {
    $spec = switch ($SecretName) {
        'GOOGLE_CLIENT_SECRET' {
            @{
                Provider = 'Google'
                IdVar    = 'GOOGLE_CLIENT_ID'
                TokenUrl = 'https://oauth2.googleapis.com/token'
                Redirect = 'https://www.snapmapplus.com/auth/callback/google'
            }
        }
        'DISCORD_CLIENT_SECRET' {
            @{
                Provider = 'Discord'
                IdVar    = 'DISCORD_CLIENT_ID'
                TokenUrl = 'https://discord.com/api/oauth2/token'
                Redirect = 'https://www.snapmapplus.com/auth/callback/discord'
            }
        }
        'GITHUB_CLIENT_SECRET' {
            @{
                Provider = 'GitHub'
                IdVar    = 'GITHUB_CLIENT_ID'
                TokenUrl = 'https://github.com/login/oauth/access_token'
                Redirect = 'https://www.snapmapplus.com/auth/callback/github'
            }
        }
        default { $null }
    }
    if ($null -eq $spec) { return }

    $clientId = Get-WranglerVar $spec.IdVar
    if (-not $clientId) {
        throw "$($spec.IdVar) is empty in api\wrangler.toml; set it before uploading $SecretName."
    }
    if ($SecretValue -eq $clientId -or $SecretValue -match '\.apps\.googleusercontent\.com$') {
        throw "That value is an OAuth Client ID, not a Client Secret; nothing uploaded."
    }

    Add-Type -AssemblyName System.Net.Http
    [System.Net.ServicePointManager]::SecurityProtocol = [System.Net.SecurityProtocolType]::Tls12
    $client = New-Object System.Net.Http.HttpClient
    try {
        $client.Timeout = [TimeSpan]::FromSeconds(15)
        $client.DefaultRequestHeaders.Accept.Add((New-Object System.Net.Http.Headers.MediaTypeWithQualityHeaderValue('application/json')))
        $formFields = @(
            "client_id=$([System.Uri]::EscapeDataString($clientId))",
            "client_secret=$([System.Uri]::EscapeDataString($SecretValue))",
            "code=ops_preflight_probe",
            "grant_type=authorization_code",
            "redirect_uri=$([System.Uri]::EscapeDataString($spec.Redirect))",
            "code_verifier=$(('a' * 64))"
        ) -join '&'
        $content = [System.Net.Http.StringContent]::new($formFields, [System.Text.Encoding]::UTF8, 'application/x-www-form-urlencoded')
        $resp = $client.PostAsync($spec.TokenUrl, $content).GetAwaiter().GetResult()
        $status = [int]$resp.StatusCode
        $raw = $resp.Content.ReadAsStringAsync().GetAwaiter().GetResult()
        $parsed = $null
        try { $parsed = $raw | ConvertFrom-Json } catch { $parsed = $null }
        $errCode = if ($parsed -and $parsed.error) { [string]$parsed.error } else { '' }
        $errDesc = if ($parsed -and $parsed.error_description) { [string]$parsed.error_description } else { '' }

        if ($status -eq 401 -or $errCode -in @('invalid_client', 'incorrect_client_credentials', 'unauthorized_client')) {
            $detail = if ($errDesc) { "$errCode - $errDesc" } elseif ($errCode) { $errCode } else { "HTTP $status" }
            throw "$($spec.Provider) rejected $SecretName for $($spec.IdVar) '$clientId' ($detail). Copy or create an active full secret for that exact OAuth client (never a masked **** preview) and try again; nothing uploaded."
        }
        Write-Host "  Preflight OK: $($spec.Provider) accepted $($spec.IdVar) + $SecretName (token endpoint returned $status $errCode on dummy code)."
    } finally {
        $client.Dispose()
    }
}

function Invoke-CheckOAuth {
    Push-Location $RepoRoot
    try {
        node "$RepoRoot\scripts\check_oauth.mjs"
        if ($LASTEXITCODE -ne 0) { throw "OAuth check reported failures (exit $LASTEXITCODE)" }
    } finally {
        Pop-Location
    }
}

function Test-R2Candidate([string]$Name, [string]$Value) {
    if ($Name -notin ($DirectSecrets + 'R2_MODS_BUCKET')) { return }
    if ($Name -cne $Name.ToUpperInvariant()) { throw 'Use the exact uppercase binding name.' }
    # Existing remote values are write-only. Use local companion values solely
    # for this preflight. Wrangler still receives just the requested binding.
    $values = @{}
    foreach ($field in ($DirectSecrets + 'R2_MODS_BUCKET')) {
        if ($field -eq $Name) {
            $values[$field] = $Value
        } elseif ($field -eq 'R2_MODS_BUCKET') {
            $values[$field] = $env:R2_MODS_BUCKET
        } else {
            $values[$field] = [Environment]::GetEnvironmentVariable($field)
            if (-not $values[$field]) {
                $secure = Read-Host -AsSecureString "Enter $field for R2 validation only"
                $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
                try { $values[$field] = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr).Trim() }
                finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
            }
        }
    }
    try {
        ($values | ConvertTo-Json -Compress) | node "$RepoRoot\scripts\check_r2.mjs"
        if ($LASTEXITCODE -ne 0) { throw 'R2 preflight failed. Nothing uploaded.' }
        Write-Host '  R2 accepted the signed bucket HEAD request.'
    } finally {
        $values.Clear()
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
    if ($plain.Length -ge 2 -and (($plain.StartsWith('"') -and $plain.EndsWith('"')) -or ($plain.StartsWith("'") -and $plain.EndsWith("'")))) {
        $plain = $plain.Substring(1, $plain.Length - 2) -replace '^[\s\uFEFF]+|[\s\uFEFF]+$', ''
    }
    # If the user pasted a single-line Google client_secret_*.json payload, extract client_secret and check client_id.
    if ($Arg1 -eq 'GOOGLE_CLIENT_SECRET' -and $plain.StartsWith('{') -and $plain.EndsWith('}')) {
        try {
            $jsonObj = $plain | ConvertFrom-Json
            $node = if ($jsonObj.web) { $jsonObj.web } elseif ($jsonObj.installed) { $jsonObj.installed } else { $null }
            if ($null -eq $node -or -not $node.client_secret) {
                throw "JSON did not contain web.client_secret."
            }
            $expectedId = Get-WranglerVar 'GOOGLE_CLIENT_ID'
            if ($expectedId -and $node.client_id -and ([string]$node.client_id).Trim() -ne $expectedId) {
                throw "JSON client_id '$($node.client_id)' does not match GOOGLE_CLIENT_ID '$expectedId' in api\wrangler.toml."
            }
            $plain = ([string]$node.client_secret) -replace '^[\s\uFEFF]+|[\s\uFEFF]+$', ''
            Write-Host "  Extracted client_secret from Google OAuth JSON payload."
        } catch {
            throw "Invalid Google OAuth JSON pasted ($($_.Exception.Message)); nothing uploaded."
        }
    }
    if ($plain.Length -lt 8) {
        throw "Secret value was empty or too short ($($plain.Length) chars); nothing uploaded."
    }
    if ($plain -match '\*{3,}|\u2022{3,}') {
        throw "Secret value looks masked (****). Google Cloud Console masks existing secrets after creation; click '+ Add secret' on the OAuth client to generate and copy a full GOCSPX-... value. Nothing uploaded."
    }
    if ($plain -match '[\x00-\x1F\x7F\uFEFF]') {
        throw "Secret value contains control characters or a BOM; nothing uploaded."
    }
    if ($plain -match '(?i)^\.\\scripts\\|^npx\s+wrangler') {
        throw "That looks like a shell command rather than a secret; nothing uploaded."
    }

    Test-R2Candidate $Arg1 $plain
    Test-OAuthClientSecret -SecretName $Arg1 -SecretValue $plain

    $wranglerJs = Join-Path $RepoRoot 'node_modules\wrangler\bin\wrangler.js'
    if (-not (Test-Path $wranglerJs)) {
        throw "Local wrangler not found at $wranglerJs. Run 'npm ci' first."
    }
    Push-Location $RepoRoot
    try {
        # Write exact UTF-8 (no BOM, no trailing CRLF) bytes directly to wrangler.js stdin,
        # bypassing PowerShell text pipelines and npx.ps1 wrappers completely.
        $psi = New-Object System.Diagnostics.ProcessStartInfo
        $psi.FileName = 'node'
        $psi.Arguments = "`"$wranglerJs`" secret put $Arg1 --config `"$Config`""
        $psi.WorkingDirectory = $RepoRoot
        $psi.UseShellExecute = $false
        $psi.RedirectStandardInput = $true
        $proc = [System.Diagnostics.Process]::Start($psi)
        $bytes = (New-Object System.Text.UTF8Encoding($false)).GetBytes($plain)
        try {
            $proc.StandardInput.BaseStream.Write($bytes, 0, $bytes.Length)
            $proc.StandardInput.BaseStream.Flush()
            $proc.StandardInput.Close()
        } finally {
            [Array]::Clear($bytes, 0, $bytes.Length)
        }
        $proc.WaitForExit()
        if ($proc.ExitCode -ne 0) { throw "wrangler secret put failed (exit $($proc.ExitCode))" }
    } finally {
        $plain = $null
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
    'status'      { Invoke-Status }
    'check-oauth' { Invoke-CheckOAuth }
    'logs'        { Invoke-Logs }
    'deploy'      { Invoke-Deploy }
    'backup'      { Invoke-Backup }
    'secret'      { Invoke-Secret }
    'mod'         { Invoke-Mod }
    default       { Get-Help $PSCommandPath -Detailed }
}
