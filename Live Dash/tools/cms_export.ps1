param([Parameter(Mandatory=$true)][string]$StartDate,[Parameter(Mandatory=$true)][string]$EndDate)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$ae=[System.Windows.Automation.AutomationElement]
$scope=[System.Windows.Automation.TreeScope]::Descendants
function Emit($value){ConvertTo-Json -InputObject $value -Compress | Write-Output}
function Elements($element,$type){
    $condition=New-Object System.Windows.Automation.PropertyCondition($ae::ControlTypeProperty,$type)
    return $element.FindAll($scope,$condition)
}
function Document($window){
    foreach($doc in (Elements $window ([System.Windows.Automation.ControlType]::Document))){
        if($doc.Current.Name -match 'BetaCMS'){return $doc}
    }
    return $null
}
try {
    $deadline=(Get-Date).AddMinutes(10)
    $waiting=$false
    $redirected=$false
    while((Get-Date) -lt $deadline){
        foreach($process in (Get-Process chrome -ErrorAction SilentlyContinue | Where-Object MainWindowHandle -ne 0)){
            $window=$ae::FromHandle([IntPtr]$process.MainWindowHandle)
            foreach($tab in (Elements $window ([System.Windows.Automation.ControlType]::TabItem))){
                if($tab.Current.Name -match 'BetaCMS'){
                    $tab.GetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern).Select()
                    $doc=Document $window
                    if($doc){
                        $text=$null
                        if($doc.TryGetCurrentPattern([System.Windows.Automation.TextPattern]::Pattern,[ref]$text)){
                            $body=$text.DocumentRange.GetText(3000)
                            if($body -match 'Site Performance' -and !$redirected){
                                Emit @{phase='navigate_listing'}
                                $redirected=$true
                            }
                            if($body -match 'VETO VIDEOS LISTING'){
                                Emit @{phase='focus';handle=[long]$process.MainWindowHandle}
                                Start-Sleep -Milliseconds 700
                                # Reset category and status to include the complete listing.
                                foreach($id in @('category_id','status_id')){
                                    $doc=Document $window
                                    $all=$doc.FindAll($scope,[System.Windows.Automation.Condition]::TrueCondition)
                                    foreach($el in $all){if($el.Current.AutomationId -eq $id){
                                        $el.GetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern).Expand()
                                        $placeholder=if($id -eq 'category_id'){'Select Category'}else{'Select Status'}
                                        foreach($option in (Elements $window ([System.Windows.Automation.ControlType]::ListItem))){
                                            if($option.Current.Name -eq $placeholder){$option.GetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern).Select();break}
                                        }
                                        Start-Sleep -Milliseconds 1200
                                        break
                                    }}
                                }
                                $doc=Document $window
                                $all=$doc.FindAll($scope,[System.Windows.Automation.Condition]::TrueCondition)
                                $startSet=$false;$endSet=$false;$download=$null
                                foreach($el in $all){
                                    if($el.Current.AutomationId -eq 'search_text'){$el.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).SetValue('')}
                                    if($el.Current.AutomationId -eq 'start_date'){$el.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).SetValue($StartDate);$startSet=$true}
                                    if($el.Current.AutomationId -eq 'end_date'){$el.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).SetValue($EndDate);$endSet=$true}
                                    if($el.Current.Name -eq 'Download' -and $el.Current.ControlType -eq [System.Windows.Automation.ControlType]::Button){$download=$el}
                                }
                                if(!$startSet -or !$endSet -or !$download){throw 'CMS export controls changed. Use the manual catalogue import.'}
                                Emit @{phase='downloading'}
                                $download.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
                                Emit @{phase='clicked'}
                                exit 0
                            }
                        }
                    }
                }
            }
        }
        if(!$waiting){Emit @{phase='waiting_login'};$waiting=$true}
        Start-Sleep -Seconds 2
    }
    throw 'CMS sign-in timed out. Open the CMS video listing in Chrome, then retry.'
} catch {
    Emit @{phase='error';message='Could not use the CMS export controls. Open the signed-in video listing in Chrome and retry, or import its exported file.'}
    exit 1
}
