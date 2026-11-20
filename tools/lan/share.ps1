# Lets other people on the same network (same Wi-Fi / router) open the lab notebook running on this PC in Docker,
# at https://<this PC's address>. Run it yourself, as administrator (right-click > Run with PowerShell, or from an
# administrator PowerShell):   powershell -ExecutionPolicy Bypass -File tools\lan\share.ps1
#
# What it changes on this PC, all undone by tools\lan\unshare.ps1:
#   - .env: LAN_ADDRESS=<this PC's address>, so Caddy and Django answer on it
#   - a port forward (netsh portproxy) from <address>:80/443 to the Debian WSL machine, where Docker runs
#   - a Windows Firewall rule "Lab notebook (LAN test)" letting in ports 80 and 443 from the local network only
#   - a hidden "wsl sleep" process that keeps Debian (and Docker) running while it is shared
# The PC must stay on and awake while people test.
$ErrorActionPreference = 'Stop'
$project = Resolve-Path (Join-Path $PSScriptRoot '..\..')
$ruleName = 'Lab notebook (LAN test)'

$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) {
    Write-Host 'This needs administrator rights (port forward and firewall rule). Asking Windows for them...'
    Start-Process powershell -Verb RunAs -ArgumentList "-NoExit -ExecutionPolicy Bypass -File `"$PSCommandPath`""
    exit
}

# 1. this PC's address on the network that has the default route (the Wi-Fi or cable the testers are on)
$route = Get-NetRoute -DestinationPrefix '0.0.0.0/0' | Sort-Object RouteMetric, InterfaceMetric | Select-Object -First 1
$lan = (Get-NetIPAddress -InterfaceIndex $route.InterfaceIndex -AddressFamily IPv4 | Select-Object -First 1).IPAddress
if (-not $lan) { throw 'No network address found: is the PC connected?' }
Write-Host "This PC's address: $lan"

# 2. .env: LAN_ADDRESS
$envFile = Join-Path $project '.env'
$lines = @(Get-Content $envFile | Where-Object { $_ -notmatch '^LAN_ADDRESS=' }) + "LAN_ADDRESS=$lan"
[IO.File]::WriteAllText($envFile, (($lines -join "`n") + "`n"))      # Unix line ends: Docker reads this file

# 3. keep Debian running while shared (WSL stops it, and Docker with it, when nothing on Windows uses it)
$keep = Get-CimInstance Win32_Process -Filter "Name = 'wsl.exe'" | Where-Object { $_.CommandLine -match 'labnotebook-keepalive' }
if (-not $keep) {
    Start-Process wsl.exe -WindowStyle Hidden -ArgumentList '-d Debian -u root -- sh -c "exec sleep infinity # labnotebook-keepalive"'
    Start-Sleep -Seconds 3
}

# 4. the notebook, with the new address (rebuilds only what changed)
Write-Host 'Starting the notebook in Docker...'
wsl.exe -d Debian -u root --cd "$project" -- docker compose up -d --build
if ($LASTEXITCODE -ne 0) { throw 'docker compose did not start the notebook' }

# 5. port forward <lan>:80/443 -> Debian's address (it changes when WSL restarts, so this runs every time)
$wslIp = ((wsl.exe -d Debian -u root -- hostname -I) -split '\s+')[0]
foreach ($port in 80, 443) {
    netsh interface portproxy delete v4tov4 listenaddress=$lan listenport=$port 2>$null | Out-Null
    netsh interface portproxy add v4tov4 listenaddress=$lan listenport=$port connectaddress=$wslIp connectport=$port | Out-Null
}

# 6. firewall: ports 80 and 443, from the local network only (any profile: Windows calls many home Wi-Fis "Public")
Get-NetFirewallRule -DisplayName $ruleName -ErrorAction SilentlyContinue | Remove-NetFirewallRule
New-NetFirewallRule -DisplayName $ruleName -Direction Inbound -Protocol TCP -LocalPort 80, 443 -RemoteAddress LocalSubnet `
    -Action Allow -Profile Any | Out-Null

Write-Host ''
Write-Host '  ============================================================'
Write-Host "   Shared.  Testers on the same network open:  https://$lan"
Write-Host '   Their browser warns about the certificate once (made by this PC):'
Write-Host '   "Advanced" > "Continue to the site".'
Write-Host '   Stop sharing:  tools\lan\unshare.ps1  (as administrator)'
Write-Host '  ============================================================'
