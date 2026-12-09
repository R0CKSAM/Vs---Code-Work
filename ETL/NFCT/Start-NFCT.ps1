param(
    [string[]]$Source,
    [string]$AdvertiserMap,
    [switch]$Refresh,
    [switch]$ImportOnly,
    [ValidateRange(1,65535)][int]$Port = 8835
)

$ErrorActionPreference = 'Stop'
$python = Join-Path $PSScriptRoot '..\..\venv\Scripts\python.exe'
$database = Join-Path $PSScriptRoot 'data\nfct.duckdb'
if (-not (Test-Path -LiteralPath $python -PathType Leaf)) {
    throw "Workspace Python environment was not found at $python"
}

if ($Refresh -or $ImportOnly -or $Source -or $AdvertiserMap -or -not (Test-Path -LiteralPath $database)) {
    if (-not $Source) {
        $Source = @((Join-Path ([Environment]::GetFolderPath('UserProfile')) 'Downloads\NFCT_Combined_Deduplicated.xlsx'))
    }
    if (-not $AdvertiserMap) {
        $defaultMap = Join-Path $PSScriptRoot 'advertiser_groups.csv'
        if (Test-Path -LiteralPath $defaultMap -PathType Leaf) { $AdvertiserMap = $defaultMap }
    }
    $importArgs = @((Join-Path $PSScriptRoot 'mart.py')) + $Source
    if ($AdvertiserMap) { $importArgs += @('--advertiser-map', $AdvertiserMap) }
    & $python @importArgs
    if ($LASTEXITCODE -ne 0) { throw "NFCT import failed with exit code $LASTEXITCODE" }
}

if (-not $ImportOnly) {
    & $python (Join-Path $PSScriptRoot 'app.py') --port $Port
    if ($LASTEXITCODE -ne 0) { throw "NFCT server exited with code $LASTEXITCODE" }
}
