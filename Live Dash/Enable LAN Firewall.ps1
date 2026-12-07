# Run this file in an Administrator PowerShell. It does not change other rules.
$ErrorActionPreference = 'Stop'
$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
if (!([Security.Principal.WindowsPrincipal]::new($identity)).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw 'Administrator rights are required to add the LAN firewall rule. Open PowerShell as Administrator and run this file.'
}
$settings = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'settings.json') -Raw | ConvertFrom-Json
$binary = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot 'data\lan\caddy.exe')).Path
$name = 'Veto-STREAM-Live-Dash-HTTPS'
$existing = Get-NetFirewallRule -Name $name -ErrorAction SilentlyContinue
if ($existing) {
    Set-NetFirewallRule -Name $name -Enabled True -Profile Domain,Private -Action Allow -Direction Inbound
    $existing | Get-NetFirewallPortFilter | Set-NetFirewallPortFilter -Protocol TCP -LocalPort $settings.lan_port
    $existing | Get-NetFirewallAddressFilter | Set-NetFirewallAddressFilter -RemoteAddress LocalSubnet
    $existing | Get-NetFirewallApplicationFilter | Set-NetFirewallApplicationFilter -Program $binary
} else {
    New-NetFirewallRule -Name $name -DisplayName 'Veto STREAM - Private LAN HTTPS' -Direction Inbound -Action Allow -Protocol TCP -LocalPort $settings.lan_port -Program $binary -Profile Domain,Private -RemoteAddress LocalSubnet | Out-Null
}
Write-Host "LAN HTTPS allowed on port $($settings.lan_port), for Domain/Private local-subnet clients only."
