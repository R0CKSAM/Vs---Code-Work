param(
    [Parameter(Mandatory)]
    [ValidateSet('Start', 'Stop', 'InstallSchedule')]
    [string]$Action,
    [switch]$Scheduled
)

$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..')).ProviderPath
$app = Join-Path $PSScriptRoot 'app.py'
$python = Join-Path $repo 'venv\Scripts\python.exe'
$instance = Join-Path $PSScriptRoot 'instance'
$port = 8822
$lanAddress = '192.168.50.126'
$lanPort = 8090
$lanBackendPort = 8823
$lanRuntime = Join-Path $instance 'lan'
$nginx = Join-Path $repo 'ETL\tools\nginx\nginx.exe'
$lanPrefix = $lanRuntime.Replace('\', '/') + '/'
$opens = [TimeSpan]::FromHours(9)
$closes = [TimeSpan]::FromHours(21)
$ist = [TimeZoneInfo]::FindSystemTimeZoneById('India Standard Time')

if ($Action -eq 'InstallSchedule') {
    if ((Get-TimeZone).Id -ne $ist.Id) {
        throw 'Set Windows Task Scheduler to India Standard Time before installing this schedule.'
    }
    $account = [Security.Principal.WindowsIdentity]::GetCurrent().Name
    $principal = New-ScheduledTaskPrincipal -UserId $account -LogonType Interactive -RunLevel Limited
    $settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -MultipleInstances IgnoreNew `
        -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
    $shell = Join-Path $PSHOME 'powershell.exe'
    $logon = New-ScheduledTaskTrigger -AtLogOn -User $account
    foreach ($entry in @(
        @{ Name = 'Veto YouTube Dashboard Start'; Mode = 'Start'; At = $opens },
        @{ Name = 'Veto YouTube Dashboard Stop'; Mode = 'Stop'; At = $closes }
    )) {
        $arguments = '-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File "{0}" -Action {1} -Scheduled' -f $PSCommandPath, $entry.Mode
        $taskAction = New-ScheduledTaskAction -Execute $shell -Argument $arguments -WorkingDirectory $repo
        $daily = New-ScheduledTaskTrigger -Daily -At ([datetime]::Today.Add($entry.At))
        Register-ScheduledTask -TaskName $entry.Name -Action $taskAction -Trigger @($daily, $logon) `
            -Settings $settings -Principal $principal -Force | Out-Null
    }
    return
}

$now = [TimeZoneInfo]::ConvertTimeFromUtc([DateTime]::UtcNow, $ist).TimeOfDay
$inHours = $now -ge $opens -and $now -lt $closes
if ($Scheduled -and (($Action -eq 'Start') -ne $inHours)) { return }

$signature = '(?i)(?:^|\s)"?' + [regex]::Escape($app) + '"?\s+serve\s+--port\s+'
function Get-DashboardProcesses {
    param([int]$ServerPort)
    Get-CimInstance Win32_Process -Filter "Name LIKE 'python%.exe'" |
        Where-Object { $_.CommandLine -match ($signature + $ServerPort + '(?:\s|$)') }
}

function Get-LanProxy {
    $pidFile = Join-Path $lanRuntime 'nginx.pid'
    if (!(Test-Path -LiteralPath $pidFile -PathType Leaf)) { return }
    $proxyId = (Get-Content -LiteralPath $pidFile -Raw).Trim()
    if ($proxyId -notmatch '^\d+$') { return }
    Get-CimInstance Win32_Process -Filter "ProcessId = $proxyId" |
        Where-Object { $_.ExecutablePath -eq $nginx -and $_.CommandLine.Contains($lanPrefix) }
}

function Stop-DashboardWorkers {
    param([int]$ServerPort)
    $workers = @(Get-DashboardProcesses $ServerPort)
    if (!$workers.Count) { return }
    foreach ($worker in ($workers | Sort-Object ParentProcessId -Descending)) {
        Stop-Process -Id $worker.ProcessId -ErrorAction SilentlyContinue
    }
    Wait-Process -Id $workers.ProcessId -Timeout 10 -ErrorAction SilentlyContinue
    if (@(Get-DashboardProcesses $ServerPort).Count) {
        throw "The YouTube dashboard process on port $ServerPort is still running."
    }
}

function Stop-LanProxy {
    if (!(Get-LanProxy)) { return }
    & $nginx -p $lanPrefix -c 'nginx.conf' -s stop
    if ($LASTEXITCODE) { throw 'The YouTube LAN proxy could not be stopped.' }
    $deadline = (Get-Date).AddSeconds(10)
    while ((Get-LanProxy) -and (Get-Date) -lt $deadline) { Start-Sleep -Milliseconds 250 }
    if (Get-LanProxy) { throw 'The YouTube LAN proxy is still running.' }
}

if ($Action -eq 'Stop') {
    Stop-LanProxy
    Stop-DashboardWorkers $lanBackendPort
    Stop-DashboardWorkers $port
    return
}

if (!@(Get-DashboardProcesses $port).Count) {
    if (Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue) {
        throw "Port $port is already in use."
    }
    if (!(Test-Path -LiteralPath (Join-Path $instance 'accounts.sqlite3') -PathType Leaf)) {
        throw 'The YouTube dashboard account database is missing.'
    }
    Start-Process -FilePath $python -ArgumentList @('-u', ('"{0}"' -f $app), 'serve', '--port', "$port") `
        -WorkingDirectory $repo -WindowStyle Hidden `
        -RedirectStandardOutput (Join-Path $instance 'server.out.log') `
        -RedirectStandardError (Join-Path $instance 'server.err.log')
}

$ready = $false
for ($attempt = 0; $attempt -lt 25; $attempt++) {
    try {
        $response = Invoke-WebRequest -UseBasicParsing -Uri "http://127.0.0.1:$port/login" -TimeoutSec 2
        if ($response.StatusCode -eq 200) { $ready = $true; break }
    } catch {
        Start-Sleep -Milliseconds 400
    }
}
if (!$ready) { throw 'The YouTube dashboard login did not become ready. Check instance/server.err.log.' }

$proxy = Get-LanProxy
$backend = @(Get-DashboardProcesses $lanBackendPort)
if ($proxy -and $backend.Count) { return }

# Recover only processes started for this dashboard. The LAN launcher checks
# port ownership again and leaves any existing War Room listener in place.
Stop-LanProxy
Stop-DashboardWorkers $lanBackendPort
$certificate = Join-Path $instance 'tls\veto-youtube-lan.pem'
$privateKey = Join-Path $instance 'tls\veto-youtube-lan.key'
& (Join-Path $PSScriptRoot 'start-lan.ps1') -Hostname $lanAddress -ListenAddress $lanAddress `
    -Port $lanPort -BackendPort $lanBackendPort -Certificate $certificate -PrivateKey $privateKey `
    -VerificationCertificate $certificate
