$ErrorActionPreference = 'Stop'
$videoPython = Join-Path $PSScriptRoot '..\venv\Scripts\python.exe'
$videoApp = Join-Path $PSScriptRoot 'video_upscaler.py'
& $videoPython $videoApp
if ($LASTEXITCODE -ne 0) {
    Read-Host 'The video enhancer stopped with an error. Press Enter to close'
}
