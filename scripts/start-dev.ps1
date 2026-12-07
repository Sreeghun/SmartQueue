# Winterfell local development launcher (Windows PowerShell 5.1+).
[CmdletBinding()]
param(
    [ValidateSet('All','Start','Stop','Restart','Backend','Web','Mobile','Status')]
    [string]$Mode = 'All',
    [ValidateSet('All','Backend','Web','Mobile')]
    [string]$Service = 'All',
    [guid]$LaunchId = [guid]::Empty
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$python = Join-Path $root '.m1-local\backend-venv\Scripts\python.exe'
$compose = Join-Path $root 'infrastructure\compose.yaml'
$secretDir = Join-Path $env:LOCALAPPDATA 'SmartQueueAI'
$launcherState = Join-Path $root '.m1-local\launcher'
$servicePorts = @{ Backend = 8000; Web = 3000; Mobile = 8081 }
$serviceUrls = @{ Backend = 'http://127.0.0.1:8000/readyz'; Web = 'http://127.0.0.1:3000/'; Mobile = 'http://127.0.0.1:8081/' }
. (Join-Path $PSScriptRoot 'dev-process.ps1')

function Assert-Project {
    foreach ($relative in @('backend\alembic.ini','apps\web\package.json','apps\mobile\package.json','infrastructure\compose.yaml')) {
        if (-not (Test-Path -LiteralPath (Join-Path $root $relative) -PathType Leaf)) {
            throw "Project file missing: $relative. Save this script inside SmartQueue-AI\scripts."
        }
    }
}
function Test-Port([int]$Port) {
    return [bool]([Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners() |
        Where-Object Port -eq $Port | Select-Object -First 1)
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
    foreach ($name in @('DATABASE_URL','TEST_DATABASE_URL','SMARTQUEUE_LOCAL_DB_PASSWORD','SMARTQUEUE_SECRET','SMARTQUEUE_MOCK_OTP_CODE','SMARTQUEUE_ENABLE_MOCK_OTP','REDIS_URL')) {
        Remove-Item -LiteralPath "Env:$name" -ErrorAction SilentlyContinue
    }
}
function Wait-Http([string]$Url,[int]$Seconds,[switch]$Readiness,[System.Diagnostics.Process]$Process) {
    $deadline = (Get-Date).AddSeconds($Seconds)
    do {
        if ($Process -and $Process.HasExited) { return $false }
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
    Write-Host "`nApplication ownership and listeners:"
    $services = if ($Service -eq 'All') { @('Backend','Web','Mobile') } else { @($Service) }
    foreach ($name in $services) {
        $running = $null
        try {
            $running = Get-RecordedService $launcherState $PSCommandPath $name
            $state = if ($running) { "Managed (PID $($running.Id))" } elseif (Test-Port $servicePorts[$name]) { 'Unmanaged listener' } else { 'Stopped' }
            $health = if ($running) { Wait-Http $serviceUrls[$name] 3 -Readiness:($name -eq 'Backend') -Process $running } else { $null }
            if ($running) { $state += "; ready: $health" }
            Write-Host ("{0,-12} {1,-5} {2}" -f $name,$servicePorts[$name],$state)
        } catch {
            Write-Warning "${name}: ownership could not be verified."
        } finally {
            if ($running) { $running.Dispose() }
        }
    }
    foreach ($item in @(@{Name='PostgreSQL';Port=5432},@{Name='Redis';Port=6379})) {
        $state = if (Test-Port $item.Port) { 'Listening' } else { 'Not listening' }
        Write-Host ("{0,-12} {1,-5} {2} (port only)" -f $item.Name,$item.Port,$state)
    }
}
function Open-Service([string]$Name) {
    $running = Get-RecordedService $launcherState $PSCommandPath $Name
    if ($running) {
        try {
            if (-not (Wait-Http $serviceUrls[$Name] 120 -Readiness:($Name -eq 'Backend') -Process $running)) {
                throw "$Name is managed but did not become ready. Check the logs in $launcherState."
            }
            Write-Host "$Name is already running."
            return
        } finally { $running.Dispose() }
    }
    Assert-PortFree $servicePorts[$Name]
    $shell = (Get-Process -Id $PID).Path
    $marker = [guid]::NewGuid()
    $argsForChild = Get-ServiceCommandArguments $PSCommandPath $Name $marker
    $logBase = Join-Path $launcherState "$Name-$marker"
    $child = Start-Process -FilePath $shell -ArgumentList $argsForChild -WorkingDirectory $root -WindowStyle Hidden -PassThru `
        -RedirectStandardOutput "$logBase.stdout.log" -RedirectStandardError "$logBase.stderr.log"
    try {
        $null = $child.Handle
        $meta = Get-CimInstance -ClassName Win32_Process -Filter "ProcessId = $($child.Id)" -ErrorAction Stop
        $sid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
        if ($null -eq $meta -or (Get-ProcessOwnerSid $meta) -cne $sid -or
            -not ([string]$meta.CommandLine).TrimEnd().EndsWith(" $argsForChild", [StringComparison]::Ordinal)) {
            throw "$Name child identity could not be validated. It will exit without registering."
        }
        $record = @{
            Service = $Name
            Pid = $child.Id
            CreatedUtcTicks = $child.StartTime.ToUniversalTime().Ticks.ToString()
            OwnerSid = $sid
            Executable = $child.Path
            CommandLine = $meta.CommandLine
            LaunchId = $marker.ToString('D')
        }
        [IO.File]::WriteAllText((Get-ServiceStatePath $launcherState $Name), ($record | ConvertTo-Json -Compress))
        if (-not (Wait-Http $serviceUrls[$Name] 120 -Readiness:($Name -eq 'Backend') -Process $child)) {
            throw "$Name did not become ready. Review $logBase.stdout.log and $logBase.stderr.log."
        }
        Write-Host "$Name ready at $($serviceUrls[$Name])."
    } finally { $child.Dispose() }
}

Assert-Project
$job = $null
$previousEnvironment = @{}
foreach ($variable in @('DATABASE_URL','TEST_DATABASE_URL','SMARTQUEUE_LOCAL_DB_PASSWORD','SMARTQUEUE_SECRET','SMARTQUEUE_MOCK_OTP_CODE',
                       'SMARTQUEUE_ENABLE_MOCK_OTP','SMARTQUEUE_ENV','REDIS_URL','SMARTQUEUE_POSTGRES_PORT','SMARTQUEUE_REDIS_PORT','EXPO_NO_TELEMETRY')) {
    $previousEnvironment[$variable] = [Environment]::GetEnvironmentVariable($variable, 'Process')
}
Push-Location $root
try {
    if ($LaunchId -ne [guid]::Empty) {
        if ($Mode -notin @('Backend','Web','Mobile')) { throw 'Invalid managed service mode.' }
        Wait-ServiceRegistration (Get-ServiceStatePath $launcherState $Mode) $LaunchId $PID
        if (-not ('ProjectProcessJob' -as [type])) { Add-Type -Path (Join-Path $PSScriptRoot 'ProjectProcessJob.cs') }
        $job = [ProjectProcessJob]::AttachCurrentProcess()
    }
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
    { $_ -in @('All','Start','Stop','Restart') } {
        New-Item -ItemType Directory -Force -Path $launcherState | Out-Null
        $lockPath = Join-Path $launcherState 'controller.lock'
        try { $lock = [IO.File]::Open($lockPath, 'OpenOrCreate', 'ReadWrite', 'None') }
        catch { throw 'Could not acquire the launcher lock. Another lifecycle command may be running.' }
        try {
            if ($Mode -in @('Stop','Restart')) {
                $stopping = if ($Service -eq 'All') { @('Mobile','Web','Backend') } else { @($Service) }
                foreach ($name in $stopping) { Stop-TrackedService $launcherState $PSCommandPath $name }
            }
            if ($Mode -ne 'Stop') {
                Clear-ChildSecrets
                $starting = if ($Service -eq 'All') { @('Backend','Web','Mobile') } else { @($Service) }
                foreach ($name in $starting) { Open-Service $name }
            }
        } finally { $lock.Dispose() }
        break
    }
    }
} finally {
    Pop-Location
    foreach ($variable in $previousEnvironment.Keys) {
        [Environment]::SetEnvironmentVariable($variable, $previousEnvironment[$variable], 'Process')
    }
    if ($job) {
        # Closing the last job handle stops this managed wrapper and any surviving children.
        $job.Dispose()
    }
}
