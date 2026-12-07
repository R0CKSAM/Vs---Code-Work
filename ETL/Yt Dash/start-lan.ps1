[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Certificate,
    [Parameter(Mandatory)][string]$PrivateKey,
    [ValidatePattern('^[a-zA-Z0-9.-]+$')][string]$Hostname = 'ITVINTERN03.indiatvnews.com',
    [ipaddress]$ListenAddress = '192.168.50.126',
    [ValidateRange(1024, 65535)][int]$Port = 8090,
    [ValidateRange(1024, 65535)][int]$BackendPort = 8823,
    [string]$VerificationCertificate,
    [switch]$AllowFirewall
)

$ErrorActionPreference = 'Stop'
$Hostname = $Hostname.ToLowerInvariant()
$dashboard = $PSScriptRoot
$nginx = (Resolve-Path -LiteralPath (Join-Path $dashboard '..\tools\nginx\nginx.exe')).ProviderPath
$python = (Resolve-Path -LiteralPath (Join-Path $dashboard '..\..\venv\Scripts\python.exe')).ProviderPath
$instance = Join-Path $dashboard 'instance'
$runtime = Join-Path $instance 'lan'
if ($ListenAddress.AddressFamily -ne 'InterNetwork' -or $Port -eq $BackendPort) {
    throw 'Use a specific IPv4 address and separate LAN and backend ports.'
}
if ($ListenAddress.IPAddressToString -eq '0.0.0.0') { throw 'Set the specific office IP.' }
$principal = [Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())
if ($AllowFirewall -and -not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw 'Run from an elevated PowerShell to add the office firewall rule.'
}
foreach ($path in @($Certificate, $PrivateKey)) {
    if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { throw "TLS file missing: $path" }
}
$listeners = netstat.exe -ano -p tcp | ForEach-Object {
    if ($_ -match '^\s*TCP\s+(\S+)\s+\S+\s+LISTENING\s') { $Matches[1] }
}
$occupied = @("${ListenAddress}:$Port", "0.0.0.0:$Port", "[::]:$Port",
              "127.0.0.1:$BackendPort", "0.0.0.0:$BackendPort", "[::]:$BackendPort")
$conflicts = @($listeners | Where-Object { $_ -in $occupied })
if ($conflicts) {
    throw "Listener already running on $($conflicts -join ', '). Check War Room before starting YouTube on port $Port."
}
$certificatePath = (Resolve-Path -LiteralPath $Certificate).ProviderPath.Replace('\', '/')
$privateKeyPath = (Resolve-Path -LiteralPath $PrivateKey).ProviderPath.Replace('\', '/')
if ($certificatePath -match '["$\r\n]' -or $privateKeyPath -match '["$\r\n]') {
    throw 'Use certificate and key paths without quotes, dollar signs, or line breaks.'
}
$null = New-Item -Path (Join-Path $runtime 'temp'), (Join-Path $runtime 'logs') -ItemType Directory -Force
$prefix = $runtime.Replace('\', '/') + '/'
$config = Join-Path $runtime 'nginx.conf'
$body = Get-Content -Raw -LiteralPath (Join-Path $dashboard 'lan-nginx.conf')
$body = $body.Replace('__LISTEN_ADDRESS__', $ListenAddress.IPAddressToString).Replace('__LAN_PORT__', "$Port")
$body = $body.Replace('__LAN_HOST__', $Hostname).Replace('__BACKEND_PORT__', "$BackendPort")
$body = $body.Replace('__CERTIFICATE__', $certificatePath).Replace('__PRIVATE_KEY__', $privateKeyPath)
[IO.File]::WriteAllText($config, $body)
& $nginx -p $prefix -c 'nginx.conf' -t
if ($LASTEXITCODE -ne 0) { throw 'Nginx configuration or certificate validation failed.' }

$origin = "https://${Hostname}:$Port"
if ($VerificationCertificate) {
    $VerificationCertificate = (Resolve-Path -LiteralPath $VerificationCertificate).ProviderPath
}
$previousHosts = $env:YT_DASH_TRUSTED_HOSTS
$previousOrigin = $env:YT_DASH_SHARE_ORIGIN
try {
    $env:YT_DASH_TRUSTED_HOSTS = $Hostname
    $env:YT_DASH_SHARE_ORIGIN = $origin
    $backend = Start-Process -FilePath $python -WorkingDirectory $dashboard -WindowStyle Hidden -PassThru `
        -ArgumentList @('-u', ('"{0}"' -f (Join-Path $dashboard 'app.py')), 'serve', '--port', "$BackendPort", '--https-cookie', '--viewer-only') `
        -RedirectStandardOutput (Join-Path $runtime 'backend.out.log') -RedirectStandardError (Join-Path $runtime 'backend.err.log')
} finally {
    $env:YT_DASH_TRUSTED_HOSTS = $previousHosts
    $env:YT_DASH_SHARE_ORIGIN = $previousOrigin
}
try {
    Start-Sleep -Seconds 1
    $backend.Refresh()
    if ($backend.HasExited) { throw "Dashboard backend exited. See $runtime\backend.err.log." }
    $proxy = Start-Process -FilePath $nginx -WorkingDirectory $runtime -WindowStyle Hidden -PassThru `
        -ArgumentList @('-p', ('"' + $prefix + '"'), '-c', 'nginx.conf')
    $deadline = (Get-Date).AddSeconds(12)
    if ($VerificationCertificate) {
        $verify = @'
import ssl
import sys
from urllib.request import HTTPSHandler, ProxyHandler, build_opener

context = ssl.create_default_context(cafile=sys.argv[2])
client = build_opener(ProxyHandler({}), HTTPSHandler(context=context))
try:
    with client.open(sys.argv[1] + "/login", timeout=3) as response:
        sys.exit(0 if response.status == 200 else 1)
except OSError:
    sys.exit(1)
'@
        do {
            $verify | & $python -B - $origin $VerificationCertificate 2>$null
            $ready = $LASTEXITCODE -eq 0
            if ($ready) { break }
            Start-Sleep -Milliseconds 350
        } while ((Get-Date) -lt $deadline)
        if (-not $ready) { throw 'HTTPS login verification failed with the selected certificate.' }
    } else {
        do {
            try {
                $login = Invoke-WebRequest -Uri "$origin/login" -UseBasicParsing -TimeoutSec 3
                if ($login.StatusCode -eq 200) { break }
            } catch {
                $lastError = $_.Exception.Message
            }
            Start-Sleep -Milliseconds 350
        } while ((Get-Date) -lt $deadline)
        if (-not $login -or $login.StatusCode -ne 200) { throw "HTTPS login verification failed: $lastError" }
    }
    if ($AllowFirewall) {
        $rule = 'Veto YouTube Dashboard LAN'
        $networks = @('192.168.50.0/24', '192.168.55.0/24', '192.168.56.0/24')
        if (Get-NetFirewallRule -Name $rule -ErrorAction SilentlyContinue) {
            Set-NetFirewallRule -Name $rule -Enabled True -Direction Inbound -Action Allow -Protocol TCP `
                -LocalPort $Port -LocalAddress $ListenAddress.IPAddressToString -Profile Domain,Private -RemoteAddress $networks -Program $nginx | Out-Null
        } else {
            New-NetFirewallRule -Name $rule -DisplayName $rule -Direction Inbound -Action Allow -Protocol TCP `
                -LocalPort $Port -LocalAddress $ListenAddress.IPAddressToString -Profile Domain,Private -RemoteAddress $networks -Program $nginx | Out-Null
        }
    }
} catch {
    if ($proxy -and (Test-Path -LiteralPath (Join-Path $runtime 'nginx.pid'))) {
        & $nginx -p $prefix -c 'nginx.conf' -s quit
    }
    if (Get-Process -Id $backend.Id -ErrorAction SilentlyContinue) { Stop-Process -Id $backend.Id }
    throw
}
Write-Host "YouTube dashboard: $origin/"
