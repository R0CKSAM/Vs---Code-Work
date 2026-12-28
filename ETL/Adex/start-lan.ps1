[CmdletBinding()]
param(
    [ValidateRange(1024, 65535)][int]$Port = 8070,
    [ipaddress]$ListenAddress = '192.168.50.126',
    [switch]$Reload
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
if ($Port -in 8090, 8842, 8850) { throw 'Choose a separate LAN port for Adex.' }
if ((Invoke-RestMethod 'http://127.0.0.1:8842/health' -TimeoutSec 4).status -ne 'running') {
    throw 'The local Adex server is unavailable on port 8842.'
}
if ($Reload) {
    $master = Get-Process -Id ([int](Get-Content -LiteralPath (Join-Path $runtime 'nginx.pid') -Raw))
    if ($master.Path -ne $nginx) { throw 'Adex LAN master process mismatch.' }
} elseif (netstat.exe -ano -p tcp | Where-Object { $_ -match "^\s*TCP\s+\S+:${Port}\s+\S+\s+LISTENING\s" }) {
    throw "TCP $Port is already in use."
}
$existing = Get-Content -LiteralPath (Join-Path $etl 'Yt Dash/instance/lan/nginx.conf') -Raw
$certificate = [regex]::Match($existing, '(?m)^\s*ssl_certificate\s+"([^"]+)";').Groups[1].Value
$key = [regex]::Match($existing, '(?m)^\s*ssl_certificate_key\s+"([^"]+)";').Groups[1].Value
if (!$certificate -or !$key -or !(Test-Path -LiteralPath $certificate -PathType Leaf) -or !(Test-Path -LiteralPath $key -PathType Leaf)) {
    throw 'The office HTTPS certificate is unavailable.'
}
$null = New-Item -ItemType Directory -Force -Path $runtime, (Join-Path $runtime 'temp'), (Join-Path $runtime 'logs')
$config = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'lan-nginx.conf') -Raw
$config = $config.Replace('__LAN_PORT__', "$Port").Replace('__LAN_HOST__', $ip)
$config = $config.Replace('__CERTIFICATE__', $certificate).Replace('__PRIVATE_KEY__', $key)
$candidate = Join-Path $runtime 'nginx.next.conf'
$live = Join-Path $runtime 'nginx.conf'
[IO.File]::WriteAllText($candidate, $config)
& $nginx -p $prefix -c 'nginx.next.conf' -t
if ($LASTEXITCODE -ne 0) { throw 'Adex Nginx configuration validation failed.' }
if (Test-Path -LiteralPath $live) {
    [IO.File]::Replace($candidate, $live, (Join-Path $runtime 'nginx.previous.conf'))
} else {
    [IO.File]::Move($candidate, $live)
}
if ($Reload) {
    & $nginx -p $prefix -c 'nginx.conf' -s reload
    if ($LASTEXITCODE -ne 0) {
        Copy-Item -LiteralPath (Join-Path $runtime 'nginx.previous.conf') -Destination $live -Force
        throw 'Adex Nginx reload failed.'
    }
} else {
    Start-Process -FilePath $nginx -WorkingDirectory $runtime -WindowStyle Hidden -ArgumentList @('-p', ('"' + $prefix + '"'), '-c', 'nginx.conf') | Out-Null
}
Write-Output "Adex LAN routes at https://${ip}:$Port/ and https://${ip}:$Port/Adex/"
