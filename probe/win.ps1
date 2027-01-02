$ErrorActionPreference = "Continue"
$w = "$env:RUNNER_TEMP\w"; mkdir $w | Out-Null; cd $w
$r = "https://github.com/tarik02-org/loft/releases/download"
foreach ($v in "20270102.5a67df3","20270102.b705b3d") { node -e "fetch('$r/v0.1.0-nightly.$v/loft-desktop-windows-x64-setup.exe').then(r=>r.arrayBuffer()).then(b=>require('fs').writeFileSync('$v.exe',Buffer.from(b)))" ; Get-Item "$v.exe" -Stream * | Select Stream,Length }
whoami /groups | Select-String "Mandatory"
Get-MpComputerStatus | Select RealTimeProtectionEnabled,AntivirusEnabled,AMServiceEnabled

function Secs($b) { [math]::Round((Measure-Command $b).TotalSeconds,1) }
auditpol /set /subcategory:"Process Creation" /success:enable | Out-Null
reg add HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\System\Audit /v ProcessCreationIncludeCmdLine_Enabled /t REG_DWORD /d 1 /f | Out-Null
function Decoys { foreach ($d in "$env:LOCALAPPDATA\Loft Server\bin","$env:USERPROFILE\.loft\bin") { mkdir $d -Force | Out-Null; if (!(Test-Path "$d\loft.exe")) { Copy-Item "$env:SystemRoot\System32\PING.EXE" "$d\loft.exe" }; if (!(Get-CimInstance Win32_Process | ? ExecutablePath -eq "$d\loft.exe")) { Start-Process "$d\loft.exe" -ArgumentList "-t","127.0.0.1" -WindowStyle Hidden } } }
function Show($t) { "-- $t"; Get-CimInstance Win32_Process | ? { $_.Name -ieq "loft.exe" } | % { "   $($_.ProcessId) $($_.ExecutablePath) $(if ($_.CommandLine -match '--type=(\S+)') { $Matches[1] })" } }
function Commands($from) { Get-WinEvent -FilterHashtable @{LogName='Security';Id=4688;StartTime=$from} -EA SilentlyContinue | Sort TimeCreated | % { $x=[xml]$_.ToXml(); $c=($x.Event.EventData.Data | ? Name -eq CommandLine).'#text'; $p=($x.Event.EventData.Data | ? Name -eq ParentProcessName).'#text'; if ($c -match 'taskkill|tasklist|powershell|uninstall|Un_') { "   $($_.TimeCreated.ToString('ss.fff')) [$(Split-Path $p -Leaf)] $c" } } }
"install: $(Secs { Start-Process '.\20270102.5a67df3.exe' -ArgumentList '/S' -Wait }) s"
$loft = "$env:LOCALAPPDATA\Programs\@loftdesktop\Loft.exe"
"== nothing of the app runs, only the others"
Decoys; Start-Sleep 5; Show "before"; $t=Get-Date
"update: $(Secs { Start-Process '.\20270102.b705b3d.exe' -ArgumentList '--updated','/S' -Wait }) s"; Show "after"; Commands $t
(Get-ItemProperty "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*" | ? DisplayName -like "Loft*").DisplayVersion
"== the app runs too"
Decoys; Start-Process $loft; Start-Sleep 12; Show "before"; $t=Get-Date
"update: $(Secs { Start-Process '.\20270102.5a67df3.exe' -ArgumentList '--updated','/S','--force-run' -Wait }) s"; Start-Sleep 6; Show "after"; Commands $t
(Get-ItemProperty "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*" | ? DisplayName -like "Loft*").DisplayVersion
