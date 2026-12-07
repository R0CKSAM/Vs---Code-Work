param([long]$WindowHandle=919096,[int]$BrowserPid=14020)
Add-Type -AssemblyName UIAutomationClient
$root=[System.Windows.Automation.AutomationElement]::FromHandle([IntPtr]$WindowHandle)
$prompt=$root.FindAll([System.Windows.Automation.TreeScope]::Descendants,[System.Windows.Automation.Condition]::TrueCondition) | Where-Object { $_.Current.Name -eq 'Console prompt' } | Select-Object -First 1
if (!$prompt) { throw 'Grafana Console prompt not found' }
$code=Get-Content -LiteralPath (Join-Path $PSScriptRoot 'grafana-check.js') -Raw
$prompt.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).SetValue($code)
$focus=@'
import ctypes,time,sys
u=ctypes.windll.user32
h=int(sys.argv[1]);u.ShowWindow(h,9)
u.keybd_event(0x12,0,0,0);u.keybd_event(0x12,0,2,0);u.SetForegroundWindow(h);time.sleep(.15)
sys.exit(0 if u.GetForegroundWindow()==h else 1)
'@
$focus | & 'D:\Vs - Code Work\venv\Scripts\python.exe' - $WindowHandle
if($LASTEXITCODE -ne 0) { throw 'Chrome lost focus; no keys sent' }
$prompt.SetFocus()
if ([System.Windows.Automation.AutomationElement]::FocusedElement.Current.ProcessId -ne $BrowserPid) { throw 'Console lost focus; no keys sent' }
(New-Object -ComObject WScript.Shell).SendKeys('{ENTER}')
Write-Output 'Read-only Grafana comparison started.'
