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

$signature = '(?i)(?:^|\s)"?' + [regex]::Escape($app) + '"?\s+serve\s+--port\s+' + $port + '(?:\s|$)'
function Get-DashboardProcesses {
    Get-CimInstance Win32_Process -Filter "Name LIKE 'python%.exe'" |
        Where-Object { $_.CommandLine -match $signature }
}

if ($Action -eq 'Stop') {
    $workers = @(Get-DashboardProcesses)
    foreach ($worker in ($workers | Sort-Object ParentProcessId -Descending)) {
        Stop-Process -Id $worker.ProcessId -ErrorAction SilentlyContinue
    }
    if ($workers.Count) {
        Wait-Process -Id $workers.ProcessId -Timeout 10 -ErrorAction SilentlyContinue
        if (@(Get-DashboardProcesses).Count) { throw 'The YouTube dashboard process is still running.' }
    }
    return
}

if (!@(Get-DashboardProcesses).Count) {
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

for ($attempt = 0; $attempt -lt 25; $attempt++) {
    try {
        $response = Invoke-WebRequest -UseBasicParsing -Uri "http://127.0.0.1:$port/login" -TimeoutSec 2
        if ($response.StatusCode -eq 200) { return }
    } catch {
        Start-Sleep -Milliseconds 400
    }
}
throw 'The YouTube dashboard login did not become ready. Check instance/server.err.log.'
