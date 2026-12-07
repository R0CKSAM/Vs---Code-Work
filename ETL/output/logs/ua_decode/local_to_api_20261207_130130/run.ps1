$ErrorActionPreference='Stop'
$gate=New-Object System.Threading.Mutex($false,'Local\VetoETLFullUaApiDecode')
$ownsGate=$false
try {
    try { $ownsGate=$gate.WaitOne(0) } catch [System.Threading.AbandonedMutexException] { $ownsGate=$true }
    if (!$ownsGate) { throw 'A UA API decode is already active.' }
    $writers=@(Get-CimInstance Win32_Process -Filter "Name = 'python.exe' OR Name = 'pythonw.exe'" | Where-Object CommandLine -Match '(decode_all_distinct_ua_api|decode_distinct_ua_lookup)\.py')
    if ($writers.Count) { throw 'An existing UA decoder is writing the lookup or cache.' }
    & '.\ETL\run_ua_api_decode_remaining.ps1' -PriorityStatuses 'decoded_local'
    if (!$?) { throw 'UA API decode did not complete.' }
    & '.\venv\Scripts\python.exe' 'ETL\src\tools\generate_ua_decode_preview_dashboard.py'
    if ($LASTEXITCODE) { throw "UA preview rebuild exited with $LASTEXITCODE." }
    Set-Content -LiteralPath (Join-Path $PSScriptRoot 'status.txt') -Value 'batch complete'
} catch {
    Set-Content -LiteralPath (Join-Path $PSScriptRoot 'status.txt') -Value "failed $($_.Exception.Message)"
    throw
} finally {
    if ($ownsGate) { $gate.ReleaseMutex() }
    $gate.Dispose()
}

