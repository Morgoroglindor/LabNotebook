# Stops sharing the notebook on the local network (undoes tools\lan\share.ps1). Run as administrator:
#   powershell -ExecutionPolicy Bypass -File tools\lan\unshare.ps1
# The notebook keeps running for this PC at https://localhost; its data is not touched.
$ErrorActionPreference = 'Stop'
$project = Resolve-Path (Join-Path $PSScriptRoot '..\..')
$ruleName = 'Lab notebook (LAN test)'

$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) {
    Write-Host 'This needs administrator rights. Asking Windows for them...'
    Start-Process powershell -Verb RunAs -ArgumentList "-NoExit -ExecutionPolicy Bypass -File `"$PSCommandPath`""
    exit
}

$envFile = Join-Path $project '.env'
$lan = (Get-Content $envFile | Where-Object { $_ -match '^LAN_ADDRESS=' }) -replace '^LAN_ADDRESS=', ''
if ($lan) {
    foreach ($port in 80, 443) { netsh interface portproxy delete v4tov4 listenaddress=$lan listenport=$port 2>$null | Out-Null }
}
Get-NetFirewallRule -DisplayName $ruleName -ErrorAction SilentlyContinue | Remove-NetFirewallRule
Get-CimInstance Win32_Process -Filter "Name = 'wsl.exe'" | Where-Object { $_.CommandLine -match 'labnotebook-keepalive' } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
Write-Host 'No longer shared on the network (port forward and firewall rule removed).'
