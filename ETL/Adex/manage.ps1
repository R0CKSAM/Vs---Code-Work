[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [ValidateSet('Start', 'Stop', 'InstallSchedule')]
    [string]$Action,
    [switch]$Scheduled
)

$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..')).ProviderPath
$python = Join-Path $repo 'venv\Scripts\python.exe'
$app = Join-Path $PSScriptRoot 'app.py'
$instance = Join-Path $PSScriptRoot 'instance'
$nginx = Join-Path $repo 'ETL\tools\nginx\nginx.exe'
$lanRuntime = Join-Path $instance 'lan'
$lanPrefix = $lanRuntime.Replace('\', '/') + '/'
$opens = [TimeSpan]::FromHours(9)
$closes = [TimeSpan]::FromHours(21)
$ist = [TimeZoneInfo]::FindSystemTimeZoneById('India Standard Time')

if ($Action -eq 'InstallSchedule') {
    if ((Get-TimeZone).Id -ne $ist.Id) {
        throw 'Windows Task Scheduler must use India Standard Time for this schedule.'
    }
    $account = [Security.Principal.WindowsIdentity]::GetCurrent().Name
    $principal = New-ScheduledTaskPrincipal -UserId $account -LogonType Interactive -RunLevel Limited
    $settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -MultipleInstances IgnoreNew `
        -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
    $shell = Join-Path $PSHOME 'powershell.exe'
    $logon = New-ScheduledTaskTrigger -AtLogOn -User $account
    foreach ($entry in @(
        @{ Mode = 'Start'; At = $opens },
        @{ Mode = 'Stop'; At = $closes }
    )) {
        $arguments = '-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File "{0}" -Action {1} -Scheduled' -f $PSCommandPath, $entry.Mode
        $taskAction = New-ScheduledTaskAction -Execute $shell -Argument $arguments -WorkingDirectory $repo
        $daily = New-ScheduledTaskTrigger -Daily -At ([datetime]::Today.Add($entry.At))
        Register-ScheduledTask -TaskName "Veto Adex Dashboard $($entry.Mode)" -Action $taskAction `
            -Trigger @($daily, $logon) -Settings $settings -Principal $principal -Force | Out-Null
    }
    return
}

$now = [TimeZoneInfo]::ConvertTimeFromUtc([DateTime]::UtcNow, $ist).TimeOfDay
$inHours = $now -ge $opens -and $now -lt $closes
if ($Scheduled -and (($Action -eq 'Start') -ne $inHours)) { return }

function Get-AdexWorker {
    $listener = Get-NetTCPConnection -LocalAddress '127.0.0.1' -LocalPort 8842 -State Listen -ErrorAction SilentlyContinue
    if (!$listener) { return }
    $worker = Get-CimInstance Win32_Process -Filter "ProcessId = $($listener.OwningProcess)"
    $scriptPattern = [regex]::Escape($app) + '|app\.py'
    if ($worker.Name -notmatch '^python[\d.]*\.exe$' -or
        $worker.CommandLine -notmatch ('(?i)(?:^|\s)"?(?:' + $scriptPattern + ')"?\s+--port\s+8842(?:\s|$)')) {
        throw 'The listener on port 8842 is not an Adex process.'
    }
    if ($worker.CommandLine -notmatch [regex]::Escape($app)) {
        $login = Invoke-WebRequest -UseBasicParsing 'http://127.0.0.1:8842/login' -TimeoutSec 4
        if ($login.Content -notmatch '(?:Veto|India TV) Adex') { throw 'The legacy listener could not be verified as Adex.' }
    }
    return $worker
}

function Get-AdexProxy {
    $pidFile = Join-Path $lanRuntime 'nginx.pid'
    if (!(Test-Path -LiteralPath $pidFile -PathType Leaf)) { return }
    $proxyId = (Get-Content -LiteralPath $pidFile -Raw).Trim()
    if ($proxyId -notmatch '^\d+$') { return }
    Get-CimInstance Win32_Process -Filter "ProcessId = $proxyId" |
        Where-Object { $_.ExecutablePath -eq $nginx -and $_.CommandLine.Contains($lanPrefix) }
}

if ($Action -eq 'Stop') {
    if (Get-AdexProxy) {
        & $nginx -p $lanPrefix -c 'nginx.conf' -s stop
        if ($LASTEXITCODE) { throw 'The Adex LAN proxy could not be stopped.' }
        $deadline = (Get-Date).AddSeconds(10)
        while ((Get-AdexProxy) -and (Get-Date) -lt $deadline) { Start-Sleep -Milliseconds 250 }
        if (Get-AdexProxy) { throw 'The Adex LAN proxy is still running.' }
    }
    $worker = Get-AdexWorker
    if ($worker) {
        Stop-Process -Id $worker.ProcessId
        Wait-Process -Id $worker.ProcessId -Timeout 10 -ErrorAction SilentlyContinue
        if (Get-AdexWorker) { throw 'The Adex server is still running.' }
    }
    return
}

if (!(Get-AdexWorker)) {
    if (Get-NetTCPConnection -State Listen -LocalPort 8842 -ErrorAction SilentlyContinue) {
        throw 'Port 8842 is already in use.'
    }
    $accountDatabase = Join-Path $instance 'accounts.sqlite3'
    $bootstrapDatabase = Join-Path $repo 'ETL\Yt Dash\instance\accounts.sqlite3'
    if (!(Test-Path -LiteralPath $accountDatabase -PathType Leaf) -and
        !(Test-Path -LiteralPath $bootstrapDatabase -PathType Leaf)) {
        throw 'An Adex account database or the existing Veto admin account database is required for first start.'
    }
    Start-Process -FilePath $python -ArgumentList @('-u', ('"{0}"' -f $app), '--port', '8842') `
        -WorkingDirectory $PSScriptRoot -WindowStyle Hidden `
        -RedirectStandardOutput (Join-Path $instance 'server.out.log') `
        -RedirectStandardError (Join-Path $instance 'server.err.log')
}

$ready = $false
for ($attempt = 0; $attempt -lt 25; $attempt++) {
    try {
        if ((Invoke-RestMethod 'http://127.0.0.1:8842/health' -TimeoutSec 2).status -eq 'running') {
            $ready = $true
            break
        }
    } catch { Start-Sleep -Milliseconds 400 }
}
if (!$ready) { throw 'Adex did not become ready. Check instance/server.err.log.' }
if (!(Get-AdexProxy)) { & (Join-Path $PSScriptRoot 'start-lan.ps1') }
