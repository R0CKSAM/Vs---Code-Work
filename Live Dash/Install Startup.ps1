# Start the existing workspace when this Windows user signs in; no stored password.
$ErrorActionPreference = 'Stop'
$startupFolder = [Environment]::GetFolderPath('Startup')
$target = Join-Path $startupFolder 'Veto STREAM Live Dash.lnk'
$powershellExe = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$script = Join-Path $PSScriptRoot 'manage.ps1'
$shell = New-Object -ComObject WScript.Shell
if (Test-Path -LiteralPath $target) {
    $existing = $shell.CreateShortcut($target)
    if ($existing.TargetPath -ne $powershellExe -or $existing.Arguments -notlike "*$script*") { throw 'That Startup shortcut belongs to another task. Nothing changed.' }
}
$shortcut = $shell.CreateShortcut($target)
$shortcut.TargetPath = $powershellExe
$shortcut.Arguments = '-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "' + $script + '" -Action Start'
$shortcut.WorkingDirectory = $PSScriptRoot
$shortcut.WindowStyle = 7
$shortcut.Description = 'Start Veto STREAM background ingestion and private LAN HTTPS'
$shortcut.Save()
Write-Host 'Startup installed for this Windows account. Keep the host awake and signed in. This is not a Windows service.'
