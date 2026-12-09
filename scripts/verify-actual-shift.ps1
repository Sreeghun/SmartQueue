param(
    [Parameter(Mandatory)][string]$Python,
    [ValidateSet('Shift','WaitingRoom','Ticket','Kiosk','CounterFloor','TicketStatus','ServiceModes','AppointmentWaitlist','Locations','AppointmentOffers','ServiceDiscovery','RescheduleProposal','DependentBooking','AppointmentCheckIn','DisruptionTracker','AutoWalkIn')][string]$Scenario = 'Shift',
    [switch]$Visible
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$db = [uri]$env:TEST_DATABASE_URL
if (!$db.IsAbsoluteUri -or $db.Scheme -ne 'postgresql+psycopg' -or
    $db.Host -ne '127.0.0.1' -or $db.AbsolutePath -cne '/smartqueue_test' -or
    $db.Query -or $db.Fragment) {
    throw 'Refusing to run without the isolated local smartqueue_test database.'
}

$env:DATABASE_URL = $env:TEST_DATABASE_URL
$env:SMARTQUEUE_ENV = 'test'
$env:SMARTQUEUE_SECRET = [guid]::NewGuid().ToString('N') + [guid]::NewGuid().ToString('N')
$env:SMARTQUEUE_ENABLE_MOCK_OTP = 'true'
$env:SMARTQUEUE_MOCK_OTP_CODE = '640625'
$env:SMARTQUEUE_ACTUAL_SHIFT = '1'
$env:SMARTQUEUE_TICKET_PREVIEW = if($Scenario -in @('Ticket','CounterFloor')) {'1'} else {'0'}
$env:SMARTQUEUE_SHIFT_BUNDLE = if($Scenario -eq 'CounterFloor') {'1'} else {'0'}
$env:SMARTQUEUE_BROWSER_CHANNEL = 'chrome'

$logs = Join-Path $root '.m1-local'
if (!(Test-Path -LiteralPath $logs -PathType Container)) {
    New-Item -ItemType Directory -Path $logs | Out-Null
}
$stamp = [guid]::NewGuid().ToString('N')
$processOptions = @{
    FilePath = $Python
    WorkingDirectory = Join-Path $root 'backend'
    WindowStyle = 'Hidden'
    ArgumentList = @('-m','uvicorn','app.main:app','--host','127.0.0.1','--port','8188','--no-access-log')
    RedirectStandardOutput = Join-Path $logs "shift-$stamp.out.log"
    RedirectStandardError = Join-Path $logs "shift-$stamp.err.log"
    PassThru = $true
}
$probe = [Net.Sockets.TcpClient]::new()
try {
    try { $probe.Connect('127.0.0.1',8188) } catch [Net.Sockets.SocketException] {}
    if ($probe.Connected) { throw 'Port 8188 already has a service. Refusing to use it.' }
} finally { $probe.Dispose() }
$server = Start-Process @processOptions

try {
    $ready = $false
    for ($i = 0; $i -lt 30; $i++) {
        if ($server.HasExited) { throw 'The isolated test API could not start.' }
        try {
            $response = Invoke-WebRequest -Uri 'http://127.0.0.1:8188/readyz' -TimeoutSec 1
            if ($response.StatusCode -eq 200 -and !$server.HasExited) { $ready = $true; break }
        } catch { Start-Sleep -Seconds 1 }
    }
    if (!$ready) { throw 'The isolated test API did not report ready.' }
    Push-Location (Join-Path $root 'qa/browser')
    try {
        $spec = switch($Scenario) {
            'WaitingRoom' { 'actual-waiting-room.spec.js' }
            'Kiosk' { 'actual-kiosk.spec.js' }
            'TicketStatus' { 'actual-ticket-status.spec.js' }
            'ServiceModes' { 'actual-service-modes.spec.js' }
            'AppointmentWaitlist' { 'actual-appointment-waitlist.spec.js' }
            'Locations' { 'actual-locations.spec.js' }
            'AppointmentOffers' { 'actual-appointment-offers.spec.js' }
            'ServiceDiscovery' { 'actual-service-discovery.spec.js' }
            'RescheduleProposal' { 'actual-reschedule-proposal.spec.js' }
            'DependentBooking' { 'actual-dependent-booking.spec.js' }
            'AppointmentCheckIn' { 'actual-appointment-check-in.spec.js' }
            'DisruptionTracker' { 'actual-disruption-tracker.spec.js' }
            'AutoWalkIn' { 'actual-auto-walk-in.spec.js' }
            'CounterFloor' { 'actual-shift.spec.js'; 'actual-kiosk.spec.js' }
            default { 'actual-shift.spec.js' }
        }
        $playwright = @('test','--') + @($spec) + @('--workers','1')
        if ($Visible) { $env:SMARTQUEUE_SHIFT_VISIBLE='1'; $playwright += '--headed' }
        & npm.cmd @playwright
        if ($LASTEXITCODE) { throw 'The actual browser shift check did not pass.' }
    } finally { Pop-Location }
} finally {
    if (!$server.HasExited) { Stop-Process -InputObject $server }
}
