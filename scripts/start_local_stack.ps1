[CmdletBinding()]
param([int]$Port=8787)
$ErrorActionPreference='Stop'
Push-Location (Split-Path -Parent $PSScriptRoot)
try {
    $env:TEMP=(New-Item -ItemType Directory -Force build/temp).FullName
    $env:TMP=$env:TEMP
    $env:npm_config_cache=Join-Path $PWD 'build/npm-cache'
    $env:WRANGLER_LOG_PATH=Join-Path $PWD 'build/wrangler.log'
    $env:WRANGLER_SEND_METRICS='false'
    $env:SNAPMAP_LOCAL_PORT=[string]$Port
    if (!(Test-Path node_modules/miniflare)) {
        npm ci --no-audit --no-fund
        if ($LASTEXITCODE) { throw 'npm ci failed' }
    }
    node scripts/local_stack.mjs --mock-idp
    exit $LASTEXITCODE
} finally { Pop-Location }
