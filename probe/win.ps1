$ErrorActionPreference = "Continue"
$w = "$env:RUNNER_TEMP\w"; mkdir $w | Out-Null; cd $w
$r = "https://github.com/tarik02-org/loft/releases/download"
foreach ($v in "20270102.5a67df3","20270102.b705b3d") { node -e "fetch('$r/v0.1.0-nightly.$v/loft-desktop-windows-x64-setup.exe').then(r=>r.arrayBuffer()).then(b=>require('fs').writeFileSync('$v.exe',Buffer.from(b)))" ; Get-Item "$v.exe" -Stream * | Select Stream,Length }
whoami /groups | Select-String "Mandatory"
Get-MpComputerStatus | Select RealTimeProtectionEnabled,AntivirusEnabled,AMServiceEnabled
"== install the old one"
Measure-Command { Start-Process ".\20270102.5a67df3.exe" -ArgumentList "/S" -Wait } | Select TotalSeconds
foreach ($h in "HKCU","HKLM") { Get-ChildItem "${h}:\Software\Microsoft\Windows\CurrentVersion\Uninstall" | Get-ItemProperty | ? DisplayName -like "Loft*" | Select DisplayName,DisplayVersion,UninstallString,PSPath | fl }
$loft = Get-ChildItem "$env:LOCALAPPDATA\Programs" -Recurse -Filter Loft.exe | Select -First 1 -Expand FullName; "at $loft"
"== others that are called loft.exe"
foreach ($d in "$env:LOCALAPPDATA\Loft Server\bin","$env:USERPROFILE\.loft\bin") { mkdir $d -Force | Out-Null; Copy-Item "$env:SystemRoot\System32\PING.EXE" "$d\loft.exe"; Start-Process "$d\loft.exe" -ArgumentList "-t","127.0.0.1" -WindowStyle Hidden }
function Show($t) { "-- $t"; Get-CimInstance Win32_Process | ? { $_.Name -ieq "loft.exe" } | % { "$($_.ProcessId) $($_.ExecutablePath) $(if ($_.CommandLine -match '--type=(\S+)') { $Matches[1] })" } }
Start-Process $loft; Start-Sleep 12; Show "old runs"; Get-ChildItem "$env:APPDATA\Loft" | Select Name
"== update beside the running app, as electron-updater would"
Measure-Command { Start-Process ".\20270102.b705b3d.exe" -ArgumentList "--updated","/S","--force-run" -Wait } | Select TotalSeconds
Start-Sleep 8; Show "after"; (Get-Item $loft).VersionInfo.ProductVersion
Get-Process -Name Loft | ? Path -eq $loft | Stop-Process -Force; Start-Sleep 2
"== back to the old one by its installer"
Measure-Command { Start-Process ".\20270102.5a67df3.exe" -ArgumentList "--updated","/S","--force-run" -Wait } | Select TotalSeconds
Start-Sleep 8; Show "after"; (Get-Item $loft).VersionInfo.ProductVersion
"== defender"
Set-MpPreference -DisableRealtimeMonitoring $false; Start-Sleep 3; (Get-MpComputerStatus).RealTimeProtectionEnabled
& "$env:ProgramFiles\Windows Defender\MpCmdRun.exe" -Scan -ScanType 3 -File "$w\20270102.b705b3d.exe" -DisableRemediation
