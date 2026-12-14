[CmdletBinding()]
param(
    [ValidateRange(1024, 65535)][int]$Port = 8070,
    [ipaddress]$ListenAddress = '192.168.50.126'
)
$ErrorActionPreference = 'Stop'
$etl = Split-Path -Parent $PSScriptRoot
$nginx = (Resolve-Path -LiteralPath (Join-Path $etl 'tools/nginx/nginx.exe')).ProviderPath
$runtime = Join-Path $PSScriptRoot 'instance/lan'
$prefix = $runtime.Replace('\', '/') + '/'
$ip = $ListenAddress.IPAddressToString
if ($ListenAddress.AddressFamily -ne 'InterNetwork' -or $ip -notmatch '^192\.168\.(50|55|56)\.[0-9]+$') {
    throw 'Use the dashboard PC office IPv4 address.'
}
if ($Port -in 8090, 8842) { throw 'Choose a separate LAN port for Adex.' }
if ((Invoke-RestMethod 'http://127.0.0.1:8842/health' -TimeoutSec 4).status -ne 'running') {
    throw 'The local Adex server is unavailable on port 8842.'
}
if (netstat.exe -ano -p tcp | Where-Object { $_ -match "^\s*TCP\s+\S+:${Port}\s+\S+\s+LISTENING\s" }) {
    throw "TCP $Port is already in use."
}
$existing = Get-Content -LiteralPath (Join-Path $etl 'Yt Dash/instance/lan/nginx.conf') -Raw
$certificate = [regex]::Match($existing, '(?m)^\s*ssl_certificate\s+"([^"]+)";').Groups[1].Value
$key = [regex]::Match($existing, '(?m)^\s*ssl_certificate_key\s+"([^"]+)";').Groups[1].Value
if (!$certificate -or !$key -or !(Test-Path -LiteralPath $certificate -PathType Leaf) -or !(Test-Path -LiteralPath $key -PathType Leaf)) {
    throw 'The office HTTPS certificate is unavailable.'
}
$null = New-Item -ItemType Directory -Force -Path $runtime, (Join-Path $runtime 'temp'), (Join-Path $runtime 'logs')
$config = Get-Content -LiteralPath (Join-Path $etl 'Yt Dash/lan-nginx.conf') -Raw
$config = $config.Replace('__LISTEN_ADDRESS__', $ip).Replace('__LAN_PORT__', "$Port").Replace('__LAN_HOST__', $ip)
$config = $config.Replace('__BACKEND_PORT__', '8842').Replace('__CERTIFICATE__', $certificate).Replace('__PRIVATE_KEY__', $key)
$config = $config.Replace('proxy_set_header Host $http_host;', 'proxy_set_header Host 127.0.0.1; proxy_cookie_flags adex_session secure httponly samesite=strict;')
[IO.File]::WriteAllText((Join-Path $runtime 'nginx.conf'), $config)
& $nginx -p $prefix -c 'nginx.conf' -t
if ($LASTEXITCODE -ne 0) { throw 'Adex Nginx configuration validation failed.' }
Start-Process -FilePath $nginx -WorkingDirectory $runtime -WindowStyle Hidden -ArgumentList @('-p', ('"' + $prefix + '"'), '-c', 'nginx.conf') | Out-Null
Write-Output "Adex LAN listener requested at https://${ip}:$Port/"
