# Starts the lab notebook and its link for testers with Windows: makes a scheduled task "Lab notebook (start with
# Windows)" that runs tools\lan\autostart.ps1 hidden at each log-in of this user. No administrator rights needed.
#   powershell -ExecutionPolicy Bypass -File tools\lan\autostart-on.ps1
# Undo: tools\lan\autostart-off.ps1. The PC must be on, logged in and awake for testers to reach it.
$ErrorActionPreference = 'Stop'
$task = 'Lab notebook (start with Windows)'
$me = "$env:USERDOMAIN\$env:USERNAME"
$script = Join-Path $PSScriptRoot 'autostart.ps1'

$action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$script`""
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $me
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
    -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew
$principal = New-ScheduledTaskPrincipal -UserId $me -LogonType Interactive -RunLevel Limited
Register-ScheduledTask -TaskName $task -Action $action -Trigger $trigger -Settings $settings -Principal $principal `
    -Description 'Starts the lab notebook (Docker in Debian) and keeps its link for testers working. tools\lan\autostart-off.ps1 removes it.' -Force | Out-Null

# a link for testers, if none is open yet (keeps the one that works)
& (Join-Path $PSScriptRoot 'tunnel.ps1')
Start-ScheduledTask -TaskName $task
Write-Host ''
Write-Host "The notebook now starts when you log in to Windows, and its link for testers is kept working."
Write-Host "When the link changes you get a notification; the current one is always in tester-link.txt and on the Status page."
Write-Host "Undo: tools\lan\autostart-off.ps1"
