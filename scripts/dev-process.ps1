# Dot-sourced process registry helpers. The caller owns the launcher lock.
function Get-ServiceStatePath([string] $StateRoot, [string] $ServiceName) {
    Join-Path $StateRoot "$ServiceName.json"
}

function Read-ServiceState([string] $Path) {
    if (-not [IO.File]::Exists($Path)) { return $null }
    try { return [IO.File]::ReadAllText($Path) | ConvertFrom-Json -ErrorAction Stop }
    catch { throw 'A project launcher state file is unreadable. No process was stopped.' }
}

function Get-ServiceCommandArguments([string] $LauncherPath, [string] $ServiceName, [guid] $Marker) {
    '-NoProfile -File "{0}" -Mode {1} -LaunchId {2}' -f $LauncherPath, $ServiceName, $Marker.ToString('D')
}

function Get-ProcessOwnerSid($CimProcess) {
    $owner = Invoke-CimMethod -InputObject $CimProcess -MethodName GetOwnerSid -ErrorAction Stop
    if ($owner.ReturnValue -ne 0 -or -not $owner.Sid) {
        throw 'Process ownership could not be verified. No process was stopped.'
    }
    return $owner.Sid
}

function Get-RecordedService([string] $StateRoot, [string] $LauncherPath, [string] $ServiceName) {
    $record = Read-ServiceState (Get-ServiceStatePath $StateRoot $ServiceName)
    if ($null -eq $record) { return }

    $marker = [guid]::Empty
    $recordedPid = 0
    $ticks = 0L
    if ($record.Service -cne $ServiceName -or
        -not [guid]::TryParse([string]$record.LaunchId, [ref]$marker) -or $marker -eq [guid]::Empty -or
        -not [int]::TryParse([string]$record.Pid, [ref]$recordedPid) -or $recordedPid -le 0 -or
        -not [long]::TryParse([string]$record.CreatedUtcTicks, [ref]$ticks) -or $ticks -le 0) {
        throw 'Project launcher state is invalid. No process was stopped.'
    }
    $running = Get-Process -Id $recordedPid -ErrorAction SilentlyContinue
    if ($null -eq $running) { return }
    $keepHandle = $false
    try {
        # Keep the native handle open between the identity checks and the caller's stop.
        $null = $running.Handle
        if ($running.HasExited -or $running.StartTime.ToUniversalTime().Ticks -ne $ticks) { return }
        $ownSid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
        $exe = [string]$record.Executable
        if ($record.OwnerSid -cne $ownSid -or $running.Path -ine $exe -or
            [IO.Path]::GetFileName($exe) -notin @('powershell.exe','pwsh.exe')) {
            throw 'Recorded service owner or executable does not match. No process was stopped.'
        }
        $meta = Get-CimInstance -ClassName Win32_Process -Filter "ProcessId = $recordedPid" -ErrorAction Stop
        if ($running.HasExited) { return }
        $arguments = Get-ServiceCommandArguments $LauncherPath $ServiceName $marker
        if ($null -eq $meta -or (Get-ProcessOwnerSid $meta) -cne $ownSid -or
            $meta.CommandLine -cne $record.CommandLine -or
            -not ([string]$meta.CommandLine).TrimEnd().EndsWith(" $arguments", [StringComparison]::Ordinal)) {
            throw 'Recorded service command or owner does not match. No process was stopped.'
        }
        $keepHandle = $true
        return $running
    } finally {
        if (-not $keepHandle) { $running.Dispose() }
    }
}

function Stop-TrackedService([string] $StateRoot, [string] $LauncherPath, [string] $ServiceName) {
    $running = Get-RecordedService $StateRoot $LauncherPath $ServiceName
    if ($null -eq $running) {
        Write-Host "$ServiceName has no running managed process."
        return
    }
    try {
        try { $running.Kill() }
        catch [InvalidOperationException] { if (-not $running.HasExited) { throw } }
        if (-not $running.WaitForExit(10000)) { throw "$ServiceName did not stop in time." }
        Write-Host "$ServiceName stopped."
    } finally { $running.Dispose() }
}

function Wait-ServiceRegistration([string] $StatePath, [guid] $Marker, [int] $ProcessId) {
    $deadline = [datetime]::UtcNow.AddSeconds(15)
    do {
        try { $record = Read-ServiceState $StatePath }
        catch { $record = $null }
        if ($null -ne $record -and $record.Pid -eq $ProcessId -and $record.LaunchId -eq $Marker.ToString('D')) { return }
        Start-Sleep -Milliseconds 100
    } while ([datetime]::UtcNow -lt $deadline)
    throw 'Managed service was not registered. Startup cancelled.'
}
