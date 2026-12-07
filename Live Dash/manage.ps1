param([ValidateSet('Start','Stop','Status')][string]$Action = 'Start')
$ErrorActionPreference = 'Stop'
$appRoot = $PSScriptRoot
$settings = Get-Content -LiteralPath (Join-Path $appRoot 'settings.json') -Raw | ConvertFrom-Json
$pidPath = Join-Path $appRoot 'data\server.pid'
$proxyPidPath = Join-Path $appRoot 'data\lan\proxy.pid'
$serviceUrl = "http://127.0.0.1:$($settings.port)"
$lanUrl = "https://$($settings.allowed_hosts[0]):$($settings.lan_port)"
$caddy = Join-Path $appRoot 'data\lan\caddy.exe'
function Get-ServiceHealth {
    try { $result = Invoke-RestMethod "$serviceUrl/health" -TimeoutSec 3; return ($result.service -eq 'Live Dash') } catch { return $false }
}
function Get-ProxyProcess {
    if (!(Test-Path -LiteralPath $proxyPidPath)) { return $null }
    $proxyPid = [int](Get-Content -LiteralPath $proxyPidPath)
    $process = Get-CimInstance Win32_Process -Filter "ProcessId=$proxyPid"
    if ($process -and $process.ExecutablePath -eq $caddy) { return $process }
    return $null
}
if ($Action -eq 'Status') {
    [pscustomobject]@{ BackendHealthy=(Get-ServiceHealth); LocalLogin="$serviceUrl/login"; LAN=$lanUrl; HTTPSProxyRunning=($null -ne (Get-ProxyProcess)) } | Format-List
    exit
}
if ($Action -eq 'Stop') {
    if ($null -ne (Get-ProxyProcess)) {
        & $caddy stop --address 127.0.0.1:20199
        if ($LASTEXITCODE -ne 0) { throw 'The HTTPS proxy could not stop. Check logs\lan.err.log.' }
        Remove-Item -LiteralPath $proxyPidPath -ErrorAction SilentlyContinue
    }
    if (Test-Path -LiteralPath $pidPath) {
        $servicePid = [int](Get-Content -LiteralPath $pidPath)
        $service = Get-CimInstance Win32_Process -Filter "ProcessId=$servicePid"
        if ($service -and ($service.CommandLine -like "*$appRoot\app.py*" -or $service.CommandLine -like '*".\Live Dash\app.py"*')) {
            Set-Content -LiteralPath (Join-Path $appRoot 'data\stop.request') -Value 'stop'
            for ($attempt=0; $attempt -lt 90; $attempt++) {
                if (!(Get-Process -Id $servicePid -ErrorAction SilentlyContinue)) {
                    Write-Host 'Live Dash stopped. Accounts and completed ingestion progress are saved.'
                    exit
                }
                Start-Sleep -Milliseconds 500
            }
            throw 'Shutdown is still finishing. Wait and check Status before starting again.'
        }
    }
    Write-Host 'Live Dash is not running.'
    exit
}
$pythonExe = Join-Path (Split-Path $appRoot) 'venv\Scripts\python.exe'
if (!(Test-Path -LiteralPath $pythonExe)) { throw 'Workspace Python was not found. See READ ME.txt.' }
New-Item -ItemType Directory -Force -Path (Join-Path $appRoot 'logs') | Out-Null
if (!(Get-ServiceHealth)) {
    Start-Process -FilePath $pythonExe -ArgumentList @('-u', ('"' + (Join-Path $appRoot 'app.py') + '"')) -WorkingDirectory $appRoot -WindowStyle Hidden -RedirectStandardOutput (Join-Path $appRoot 'logs\server.out.log') -RedirectStandardError (Join-Path $appRoot 'logs\server.err.log') | Out-Null
    $healthy = $false
    for ($attempt=0; $attempt -lt 40; $attempt++) {
        Start-Sleep -Milliseconds 500
        if (Get-ServiceHealth) { $healthy=$true; break }
    }
    if (!$healthy) { throw 'Backend startup failed. Check logs\server.err.log.' }
}
Write-Host "Local login: $serviceUrl/login"
if ($settings.lan_enabled) {
    if (!(Test-Path -LiteralPath $caddy)) { throw 'LAN proxy missing. Run tools\setup_lan.py.' }
    if ($null -eq (Get-ProxyProcess)) {
        $configPath = Join-Path $appRoot 'data\lan\Caddyfile'
        $proxy = Start-Process -FilePath $caddy -ArgumentList @('run','--config',('"'+$configPath+'"'),'--adapter','caddyfile') -WorkingDirectory $appRoot -WindowStyle Hidden -RedirectStandardOutput (Join-Path $appRoot 'logs\lan.out.log') -RedirectStandardError (Join-Path $appRoot 'logs\lan.err.log') -PassThru
        Set-Content -LiteralPath $proxyPidPath -Value $proxy.Id
        Start-Sleep -Milliseconds 1000
        if ($null -eq (Get-ProxyProcess)) { throw 'HTTPS proxy failed to start. Check logs\lan.err.log.' }
    }
    Write-Host "LAN HTTPS: $lanUrl (client certificate trust and firewall rule required)"
}
