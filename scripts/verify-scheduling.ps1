# Run only in the project workspace. No development database writes or dependency installation.
[CmdletBinding()]
param([switch]$RunClientBuilds, [switch]$RunBrowser)
$ErrorActionPreference = 'Stop'
if ($RunBrowser -and -not $RunClientBuilds) { throw 'Use -RunClientBuilds with -RunBrowser to test the current production build.' }
$root = Split-Path -Parent $PSScriptRoot
$python = Join-Path $root '.m1-local\backend-venv\Scripts\python.exe'
if (-not (Test-Path -LiteralPath $python)) { throw 'Existing project Python environment not found.' }
$credentialFile = Join-Path $env:LOCALAPPDATA 'SmartQueueAI\db-password.enc'
if (-not (Test-Path -LiteralPath $credentialFile)) { throw 'Local encrypted database credential is unavailable.' }
$variables = @('DATABASE_URL','TEST_DATABASE_URL','SMARTQUEUE_SECRET','SMARTQUEUE_ENV','SMARTQUEUE_ENABLE_MOCK_OTP','SMARTQUEUE_MOCK_OTP_CODE')
$previous = @{}
foreach ($name in $variables) { $previous[$name] = [Environment]::GetEnvironmentVariable($name, 'Process') }
$failures = [System.Collections.Generic.List[string]]::new()
function Invoke-Check([string]$Name, [string]$Executable, [string[]]$Arguments) {
    Write-Host "`n=== $Name ==="
    & $Executable @Arguments
    if ($LASTEXITCODE -ne 0) { $failures.Add($Name); Write-Warning "$Name failed ($LASTEXITCODE)." }
}
Push-Location $root
try {
    $secure = Get-Content -LiteralPath $credentialFile | ConvertTo-SecureString
    $password = [Uri]::EscapeDataString([System.Net.NetworkCredential]::new('', $secure).Password)
    $env:TEST_DATABASE_URL = "postgresql+psycopg://smartqueue:${password}@127.0.0.1:5432/smartqueue_test"
    $env:DATABASE_URL = $env:TEST_DATABASE_URL
    if (([Uri]$env:DATABASE_URL).AbsolutePath -ne '/smartqueue_test') { throw 'Wrong database; stopping.' }
    $env:SMARTQUEUE_SECRET = [Guid]::NewGuid().ToString('N') + [Guid]::NewGuid().ToString('N')
    $env:SMARTQUEUE_ENV = 'test'
    $env:SMARTQUEUE_ENABLE_MOCK_OTP = 'true'
    $env:SMARTQUEUE_MOCK_OTP_CODE = '246810'
    Set-Location (Join-Path $root 'backend')
    Invoke-Check 'Test DB migration' $python @('-m','alembic','upgrade','head')
    if ($failures.Count -eq 0) {
        Invoke-Check 'Schema drift' $python @('-m','alembic','check')
        Invoke-Check 'Backend regression + scheduling integration' $python @('-m','pytest','tests','-q')
    }
    Invoke-Check 'Backend lint' $python @('-m','ruff','check','.')
    Invoke-Check 'Backend types' $python @('-m','mypy','app')
    foreach ($client in @('web','mobile')) {
        Set-Location (Join-Path $root "apps\$client")
        if (-not (Test-Path -LiteralPath 'node_modules')) { $failures.Add("$client dependencies missing"); continue }
        Invoke-Check "$client lint" 'npm.cmd' @('run','lint')
        Invoke-Check "$client types" 'npm.cmd' @('run','typecheck')
        Invoke-Check "$client unit tests" 'npm.cmd' @('test')
        if ($RunClientBuilds) { Invoke-Check "$client build" 'npm.cmd' @('run','build') }
    }
    if ($RunBrowser -and $failures.Count -eq 0) {
        Set-Location (Join-Path $root 'qa\browser')
        if (-not (Test-Path -LiteralPath 'node_modules\@playwright\test')) {
            $failures.Add('Browser test dependencies missing')
        } else {
            Invoke-Check 'Browser regression' 'npm.cmd' @('test')
        }
    }
} finally {
    Pop-Location
    foreach ($name in $variables) { [Environment]::SetEnvironmentVariable($name, $previous[$name], 'Process') }
    Remove-Variable password,secure -ErrorAction SilentlyContinue
}
if ($failures.Count) { throw ('Verification gates not passed: ' + ($failures -join '; ')) }
Write-Host 'Requested checks completed. No development database migration performed.'
if (-not $RunClientBuilds) { Write-Host 'Client builds were not requested; that gate is still open.' }
