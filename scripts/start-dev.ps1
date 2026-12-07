# SmartQueue AI local development launcher (Windows PowerShell 5.1+).
# Save in D:\SmartQueue-AI\scripts\start-dev.ps1.
# No global installation, database reset, dependency upgrade or process termination.
[CmdletBinding()]
param([ValidateSet('All','Backend','Web','Mobile','Status')][string]$Mode = 'All')

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$python = Join-Path $root '.m1-local\backend-venv\Scripts\python.exe'
$compose = Join-Path $root 'infrastructure\compose.yaml'
$secretDir = Join-Path $env:LOCALAPPDATA 'SmartQueueAI'

function Assert-Project {
    foreach ($relative in @('backend\alembic.ini','apps\web\package.json','apps\mobile\package.json','infrastructure\compose.yaml')) {
        if (-not (Test-Path -LiteralPath (Join-Path $root $relative) -PathType Leaf)) {
            throw "Project file missing: $relative. Save this script inside SmartQueue-AI\scripts."
        }
    }
}
function Test-Port([int]$Port) {
    return [bool](Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue | Select-Object -First 1)
}
function Assert-PortFree([int]$Port) {
    if (Test-Port $Port) { throw "Port $Port is already occupied. No process was stopped. Inspect the existing service first." }
}
function Read-LocalSecret([string]$Name) {
    $path = Join-Path $secretDir $Name
    if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { throw "Missing encrypted credential: $Name" }
    $secure = Get-Content -LiteralPath $path -Raw | ForEach-Object { $_.Trim() } | ConvertTo-SecureString
    return [System.Net.NetworkCredential]::new('', $secure).Password
}
function Assert-NativeSuccess([string]$Action) {
    if ($LASTEXITCODE -ne 0) { throw "$Action failed (exit $LASTEXITCODE)." }
}
function Clear-ChildSecrets {
    foreach ($name in @('DATABASE_URL','TEST_DATABASE_URL','SMARTQUEUE_LOCAL_DB_PASSWORD','SMARTQUEUE_SECRET','SMARTQUEUE_MOCK_OTP_CODE','SMARTQUEUE_ENABLE_MOCK_OTP')) {
        Remove-Item -LiteralPath "Env:$name" -ErrorAction SilentlyContinue
    }
}
function Wait-Http([string]$Url,[int]$Seconds,[switch]$Readiness) {
    $deadline = (Get-Date).AddSeconds($Seconds)
    do {
        try {
            $r = Invoke-WebRequest -Uri $Url -UseBasicParsing -TimeoutSec 3 -ErrorAction Stop
            if ($r.StatusCode -eq 200) {
                if (-not $Readiness) { return $true }
                if (($r.Content | ConvertFrom-Json).status -eq 'ready') { return $true }
            }
        } catch { }
        Start-Sleep -Seconds 2
    } while ((Get-Date) -lt $deadline)
    return $false
}
function Show-Status {
    Write-Host "`nLocal service ports (listener check, not application health):"
    foreach ($item in @(@{Name='PostgreSQL';Port=5432},@{Name='Redis';Port=6379},@{Name='FastAPI';Port=8000},@{Name='Next.js';Port=3000},@{Name='Mobile static preview';Port=8081})) {
        $state = if (Test-Port $item.Port) { 'Listening' } else { 'Not listening' }
        Write-Host ("{0,-23} {1,-5} {2}" -f $item.Name,$item.Port,$state)
    }
    if (Test-Port 8000) {
        $ready = Wait-Http 'http://127.0.0.1:8000/readyz' 3 -Readiness
        Write-Host "Backend readiness: $ready"
    }
}
function Open-Service([string]$Service) {
    $shell = (Get-Process -Id $PID).Path
    # Each service gets its own console. No execution-policy bypass is requested.
    Start-Process -FilePath $shell -ArgumentList ('-NoProfile -NoExit -File "{0}" -Mode {1}' -f $PSCommandPath,$Service) -WorkingDirectory $root | Out-Null
}

Assert-Project
switch ($Mode) {
    'Status' { Show-Status; break }
    'Backend' {
        Assert-PortFree 8000
        if (-not (Test-Path -LiteralPath $python -PathType Leaf)) { throw 'Existing backend virtual environment is missing.' }
        Get-Command docker -ErrorAction Stop | Out-Null
        & docker info --format '{{.ServerVersion}}' | Out-Null
        Assert-NativeSuccess 'Docker engine check'
        Clear-ChildSecrets
        try {
            $env:SMARTQUEUE_LOCAL_DB_PASSWORD = Read-LocalSecret 'db-password.enc'
            $env:SMARTQUEUE_SECRET = Read-LocalSecret 'backend-secret.enc'
            if ([string]::IsNullOrWhiteSpace($env:SMARTQUEUE_LOCAL_DB_PASSWORD) -or $env:SMARTQUEUE_SECRET.Length -lt 32) { throw 'Invalid saved credential.' }
            $encodedPassword = [Uri]::EscapeDataString($env:SMARTQUEUE_LOCAL_DB_PASSWORD)
            $env:DATABASE_URL = "postgresql+psycopg://smartqueue:${encodedPassword}@127.0.0.1:5432/smartqueue"
            $env:SMARTQUEUE_ENV = 'development'
            $env:SMARTQUEUE_ENABLE_MOCK_OTP = 'true'
            $env:SMARTQUEUE_MOCK_OTP_CODE = '246810'
            $env:REDIS_URL = 'redis://127.0.0.1:6379/0'
            $env:SMARTQUEUE_POSTGRES_PORT = '5432'
            $env:SMARTQUEUE_REDIS_PORT = '6379'
            if (([Uri]$env:DATABASE_URL).AbsolutePath -ne '/smartqueue') { throw 'Unexpected development database target.' }
            Write-Host 'Starting existing local database services (no recreation or volume deletion)...'
            & docker compose -f $compose up -d --no-recreate --wait --wait-timeout 90
            Assert-NativeSuccess 'Docker Compose startup'
            Set-Location (Join-Path $root 'backend')
            $currentRevision = & $python -m alembic current
            Assert-NativeSuccess 'Migration revision check'
            $expectedRevision = & $python -m alembic heads
            Assert-NativeSuccess 'Migration head lookup'
            if (($currentRevision -join "`n").Trim() -ne ($expectedRevision -join "`n").Trim()) {
                throw 'Development database is behind. Verify the migration against the test database and back up development data before applying it separately.'
            }
            Write-Host 'Backend: http://127.0.0.1:8000/docs'
            & $python -m uvicorn app.main:app --host 127.0.0.1 --port 8000
            Assert-NativeSuccess 'FastAPI'
        } finally {
            Clear-ChildSecrets
        }
        break
    }
    'Web' {
        Assert-PortFree 3000
        Clear-ChildSecrets
        Set-Location (Join-Path $root 'apps\web')
        if (-not (Test-Path '.\node_modules\next')) { throw 'Web dependencies missing. Review and run npm.cmd ci separately.' }
        & npm.cmd run dev -- --hostname 127.0.0.1 --port 3000
        Assert-NativeSuccess 'Next.js'
        break
    }
    'Mobile' {
        Assert-PortFree 8081
        Clear-ChildSecrets
        Set-Location (Join-Path $root 'apps\mobile')
        if (-not (Test-Path '.\node_modules\expo')) { throw 'Mobile dependencies missing. Review and run npm.cmd ci separately.' }
        if (-not (Test-Path -LiteralPath $python -PathType Leaf)) { throw 'Existing Python virtual environment is missing.' }
        $env:EXPO_NO_TELEMETRY = '1'
        Write-Host 'Exporting static mobile preview (Metro development watcher workaround)...'
        & npm.cmd exec --offline -- expo export --platform web
        Assert-NativeSuccess 'Mobile web export'
        if (-not (Test-Path '.\dist\index.html' -PathType Leaf)) { throw 'Mobile export did not produce index.html.' }
        & $python -m http.server 8081 --bind 127.0.0.1 --directory dist
        Assert-NativeSuccess 'Mobile preview'
        break
    }
    'All' {
        foreach ($port in @(8000,3000,8081)) { Assert-PortFree $port }
        if (-not (Test-Path -LiteralPath $python -PathType Leaf)) { throw 'Existing backend virtual environment is missing.' }
        foreach ($name in @('db-password.enc','backend-secret.enc')) {
            if (-not (Test-Path -LiteralPath (Join-Path $secretDir $name) -PathType Leaf)) { throw "Missing encrypted credential: $name" }
        }
        foreach ($path in @('apps\web\node_modules\next','apps\mobile\node_modules\expo')) {
            if (-not (Test-Path -LiteralPath (Join-Path $root $path))) { throw "Missing dependencies: $path" }
        }
        Get-Command npm.cmd,docker -ErrorAction Stop | Out-Null
        Clear-ChildSecrets
        Open-Service 'Backend'
        if (-not (Wait-Http 'http://127.0.0.1:8000/readyz' 120 -Readiness)) { throw 'Backend did not become ready. Inspect its console. No existing processes were stopped.' }
        Open-Service 'Web'
        Open-Service 'Mobile'
        $webReady = Wait-Http 'http://127.0.0.1:3000/' 90
        $mobileReady = Wait-Http 'http://127.0.0.1:8081/' 90
        Write-Host "`nBackend: http://127.0.0.1:8000/docs (ready)"
        Write-Host "Web:     http://127.0.0.1:3000/ (HTTP ready: $webReady)"
        Write-Host "Mobile:  http://127.0.0.1:8081/ (HTTP ready: $mobileReady)"
        if (-not ($webReady -and $mobileReady)) { Write-Warning 'Inspect the corresponding service window. No existing processes were stopped.' }
        Show-Status
        break
    }
}
