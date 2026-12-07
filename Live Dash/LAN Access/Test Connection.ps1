# Run on a different office-LAN PC. This script changes no firewall settings.
$ErrorActionPreference = 'Stop'
$connection = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'connection.json') -Raw | ConvertFrom-Json
$address = [Uri]$connection.url
$client = New-Object Net.Sockets.TcpClient
$reachable = $false
try {
    $task = $client.ConnectAsync($address.Host, $address.Port)
    $reachable = $task.Wait(2500) -and $client.Connected
} catch { $reachable = $false } finally { $client.Dispose() }
if (!$reachable) {
    Write-Host "Cannot reach $($address.Host):$($address.Port) from this device. Check the LAN path/firewall with IT."
    exit 1
}
Write-Host 'TCP connection succeeded. The port is reachable from this device.'
try {
    $health = Invoke-RestMethod -Uri ($connection.url.TrimEnd('/') + '/health') -TimeoutSec 10
    if ($health.service -eq 'Live Dash') { Write-Host "HTTPS verification passed. Open $($connection.url) and sign in." }
    else { throw 'The endpoint returned an unexpected service.' }
} catch {
    Write-Host 'The port is reachable, but HTTPS verification failed. If the certificate is untrusted, run Install Certificate.ps1 from this verified bundle and retry.'
    Write-Host $_.Exception.Message
    exit 2
}
