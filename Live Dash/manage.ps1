param([ValidateSet('Start','Stop','Status')][string]$Action = 'Start')
$ErrorActionPreference = 'Stop'
$appRoot = $PSScriptRoot
$settings = Get-Content -LiteralPath (Join-Path $appRoot 'settings.json') -Raw | ConvertFrom-Json
$pidPath = Join-Path $appRoot 'data\server.pid'
$serviceUrl = "http://127.0.0.1:$($settings.port)"
if ($Action -eq 'Status') {
    try { Invoke-RestMethod "$serviceUrl/api/status" -TimeoutSec 10 | Format-List } catch { Write-Host 'Live Dash is not responding.' }
    exit
}
if ($Action -eq 'Stop') {
    if (Test-Path -LiteralPath $pidPath) {
        $servicePid = [int](Get-Content -LiteralPath $pidPath)
        $service = Get-CimInstance Win32_Process -Filter "ProcessId=$servicePid"
        if ($service -and ($service.CommandLine -like "*$appRoot\app.py*" -or $service.CommandLine -like '*".\Live Dash\app.py"*')) {
            Set-Content -LiteralPath (Join-Path $appRoot 'data\stop.request') -Value 'stop'
            for ($attempt=0; $attempt -lt 90; $attempt++) {
                if (!(Get-Process -Id $servicePid -ErrorAction SilentlyContinue)) {
                    Write-Host 'Live Dash stopped. Completed progress is saved; unfinished files retry on restart.'
                    exit
                }
                Start-Sleep -Milliseconds 500
            }
            throw 'Shutdown is still finishing. Wait and check Status before starting again.'
        } else { Write-Host 'No matching Live Dash process. Nothing stopped.' }
    } else { Write-Host 'Live Dash is not running.' }
    exit
}
try {
    $health = Invoke-RestMethod "$serviceUrl/health" -TimeoutSec 2
    if ($health.service -eq 'Live Dash') { Write-Host "Already running: $serviceUrl"; exit }
    throw "Port $($settings.port) is used by another service. Change settings.json."
} catch {
    if ($_.Exception.Message -like 'Port *') { throw }
}
$pythonExe = Join-Path (Split-Path $appRoot) 'venv\Scripts\python.exe'
if (!(Test-Path -LiteralPath $pythonExe)) {
    throw 'Python was not found in the workspace venv. See READ ME.txt for installation.'
}
New-Item -ItemType Directory -Force -Path (Join-Path $appRoot 'logs') | Out-Null
Start-Process -FilePath $pythonExe -ArgumentList @('-u', ('"' + (Join-Path $appRoot 'app.py') + '"')) -WorkingDirectory $appRoot -WindowStyle Hidden -RedirectStandardOutput (Join-Path $appRoot 'logs\server.out.log') -RedirectStandardError (Join-Path $appRoot 'logs\server.err.log') | Out-Null
for ($attempt=0; $attempt -lt 30; $attempt++) {
    Start-Sleep -Milliseconds 500
    try { $health = Invoke-RestMethod "$serviceUrl/health" -TimeoutSec 2; if ($health.service -eq 'Live Dash') { Write-Host "Running: $serviceUrl"; exit } } catch {}
}
throw 'Startup failed. Check logs\server.err.log.'
