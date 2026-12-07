# Uses only short-lived test-owned Windows processes. No services, ports or database required.
[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'dev-process.ps1')
$root = Split-Path -Parent $PSScriptRoot
$runRoot = Join-Path $root ('.m1-local\launcher-tests\' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Force -Path $runRoot | Out-Null
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'ProjectProcessJob.cs') -Destination $runRoot
$fixturePath = Join-Path $runRoot 'fixture.ps1'
@'
param([string]$Mode, [guid]$LaunchId, [switch]$Leaf, [switch]$Idle)
$ErrorActionPreference = 'Stop'
if ($Leaf -or $Idle) {
    Start-Sleep -Seconds 90
    exit
}
Add-Type -Path (Join-Path $PSScriptRoot 'ProjectProcessJob.cs')
$job = [ProjectProcessJob]::AttachCurrentProcess()
try {
    $child = Start-Process -FilePath (Get-Process -Id $PID).Path -ArgumentList ('-NoProfile -File "{0}" -Leaf' -f $PSCommandPath) -WindowStyle Hidden -PassThru
    [IO.File]::WriteAllText((Join-Path $PSScriptRoot 'leaf-pid.txt'), $child.Id.ToString())
    Start-Sleep -Seconds 90
} finally { $job.Dispose() }
'@ | Set-Content -LiteralPath $fixturePath -Encoding UTF8

$marker = [guid]::NewGuid()
$shell = (Get-Process -Id $PID).Path
$managed = $null
$leaf = $null
$unmanaged = $null
$statePath = Get-ServiceStatePath $runRoot 'Web'

function Assert-Test([bool]$Condition, [string]$Description) {
    if (-not $Condition) { throw $Description }
    Write-Host "PASS: $Description"
}

function New-TestRecord([System.Diagnostics.Process]$Process, [guid]$Marker) {
    $meta = Get-CimInstance -ClassName Win32_Process -Filter "ProcessId = $($Process.Id)"
    return @{
        Service = 'Web'
        Pid = $Process.Id
        CreatedUtcTicks = $Process.StartTime.ToUniversalTime().Ticks.ToString()
        OwnerSid = Get-ProcessOwnerSid $meta
        Executable = $Process.Path
        CommandLine = $meta.CommandLine
        LaunchId = $Marker.ToString('D')
    }
}

function Write-TestRecord([hashtable]$Record) {
    [IO.File]::WriteAllText($statePath, ($Record | ConvertTo-Json -Compress))
}

try {
    Assert-Test ($null -eq (Get-RecordedService $runRoot $fixturePath 'Web')) 'Missing state leaves running processes alone'
    $argsForChild = Get-ServiceCommandArguments $fixturePath 'Web' $marker
    $managed = Start-Process $shell -ArgumentList $argsForChild -WindowStyle Hidden -PassThru -RedirectStandardError (Join-Path $runRoot 'fixture.stderr.log')
    $unmanaged = Start-Process $shell -ArgumentList ('-NoProfile -File "{0}" -Idle' -f $fixturePath) -WindowStyle Hidden -PassThru
    $leafPidPath = Join-Path $runRoot 'leaf-pid.txt'
    $deadline = [datetime]::UtcNow.AddSeconds(20)
    while (-not [IO.File]::Exists($leafPidPath)) {
        if ($managed.HasExited -or [datetime]::UtcNow -gt $deadline) {
            throw ('Managed test fixture did not become ready. See ' + (Join-Path $runRoot 'fixture.stderr.log'))
        }
        Start-Sleep -Milliseconds 100
    }
    $leaf = Get-Process -Id ([int]([IO.File]::ReadAllText($leafPidPath))) -ErrorAction Stop
    $null = $leaf.Handle

    $stale = New-TestRecord $unmanaged $marker
    $stale.CreatedUtcTicks = ([long]$stale.CreatedUtcTicks - 1).ToString()
    Write-TestRecord $stale
    Stop-TrackedService $runRoot $fixturePath 'Web'
    Assert-Test (-not $unmanaged.HasExited) 'Stale PID and creation-time mismatch leave an unrelated test process running'

    Write-TestRecord (New-TestRecord $unmanaged $marker)
    $rejected = $false
    try { Stop-TrackedService $runRoot $fixturePath 'Web' }
    catch { $rejected = $_.Exception.Message -like 'Recorded service command or owner does not match*' }
    Assert-Test ($rejected -and -not $unmanaged.HasExited) 'Same-owner process with a different command is refused'

    $ready = New-TestRecord $managed $marker
    $wrongOwner = $ready.Clone()
    $wrongOwner.OwnerSid = 'S-1-5-18'
    Write-TestRecord $wrongOwner
    $rejected = $false
    try { Stop-TrackedService $runRoot $fixturePath 'Web' }
    catch { $rejected = $_.Exception.Message -like 'Recorded service owner or executable does not match*' }
    Assert-Test ($rejected -and -not $managed.HasExited) 'Incorrect owner SID is refused'

    [IO.File]::WriteAllText($statePath, '{')
    $rejected = $false
    try { Stop-TrackedService $runRoot $fixturePath 'Web' }
    catch { $rejected = $_.Exception.Message -like 'A project launcher state file is unreadable*' }
    Assert-Test ($rejected -and -not $managed.HasExited) 'Malformed state is refused'

    Write-TestRecord $ready
    Stop-TrackedService $runRoot $fixturePath 'Web'
    Assert-Test ($managed.HasExited -and $leaf.WaitForExit(10000) -and -not $unmanaged.HasExited) 'Stopping the verified wrapper cleans its child and keeps peers running'
    Stop-TrackedService $runRoot $fixturePath 'Web'
    Assert-Test (-not $unmanaged.HasExited) 'Repeating stop leaves unmanaged processes alone'
} finally {
    foreach ($process in @($managed, $leaf, $unmanaged)) {
        if ($process) {
            # These native handles refer only to processes spawned by this test.
            if (-not $process.HasExited) { $process.Kill() }
            $process.Dispose()
        }
    }
}
