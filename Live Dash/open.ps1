$ErrorActionPreference = 'Stop'
& (Join-Path $PSScriptRoot 'manage.ps1') -Action Start
$liveSettings = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'settings.json') -Raw | ConvertFrom-Json
Start-Process "http://127.0.0.1:$($liveSettings.port)"
