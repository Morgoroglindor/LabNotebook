# Undoes autostart-on.ps1: removes the scheduled task and stops its watcher. The notebook and the link for testers
# keep running until the PC restarts (stop the link now with tunnel-stop.ps1).
#   powershell -ExecutionPolicy Bypass -File tools\lan\autostart-off.ps1
$ErrorActionPreference = 'Stop'
$task = 'Lab notebook (start with Windows)'
if (Get-ScheduledTask -TaskName $task -ErrorAction SilentlyContinue) { Unregister-ScheduledTask -TaskName $task -Confirm:$false }
Get-CimInstance Win32_Process -Filter "Name = 'powershell.exe'" | Where-Object { $_.CommandLine -match 'autostart\.ps1' } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
Write-Host 'The notebook no longer starts with Windows.'
