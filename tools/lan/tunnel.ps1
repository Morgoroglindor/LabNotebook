# A temporary public link to the lab notebook running on this PC, for testers on other networks (another house,
# another city), through a Cloudflare quick tunnel: https://<random words>.trycloudflare.com. No account, nothing to
# install on Windows (it runs as a Docker container), no router or firewall changes, no administrator rights:
#   powershell -ExecutionPolicy Bypass -File tools\lan\tunnel.ps1
# Each start gives a NEW link (send the new one). Stop it with tools\lan\tunnel-stop.ps1.
# While it runs, anyone with the link reaches the notebook's login page: give testers their own accounts (Accounts page)
# and stop the tunnel when testing is over. The PC must stay on and awake. Uploads through the link are limited to
# 100 MB per file (Cloudflare's limit).
$ErrorActionPreference = 'Stop'
$project = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
# docker writes its progress to the error stream: not a failure (check $LASTEXITCODE instead)
function Compose { $ErrorActionPreference = 'Continue'; wsl.exe -d Debian -u root --cd "$project" -- docker compose --profile tunnel @args 2>&1 | ForEach-Object { "$_" } }

# keep Debian (and Docker) running while the link is in use: WSL stops it when nothing on Windows uses it
$keep = Get-CimInstance Win32_Process -Filter "Name = 'wsl.exe'" | Where-Object { $_.CommandLine -match 'labnotebook-keepalive' }
if (-not $keep) {
    Start-Process wsl.exe -WindowStyle Hidden -ArgumentList '-d Debian -u root -- sh -c "exec sleep infinity # labnotebook-keepalive"'
    Start-Sleep -Seconds 3
}

Write-Host 'Starting the notebook and the tunnel...'
Compose up -d --build db backend web
if ($LASTEXITCODE -ne 0) { throw 'docker compose did not start the notebook' }
Compose rm -sf tunnel | Out-Null            # an old tunnel's link is dead: start a fresh one
Compose up -d tunnel
if ($LASTEXITCODE -ne 0) { throw 'docker compose did not start the tunnel' }

# the link appears in the tunnel's log after a few seconds
$link = $null
foreach ($i in 1..60) {
    Start-Sleep -Seconds 1
    $log = (Compose logs tunnel 2>&1) -join "`n"
    if ($log -match '(https://[a-z0-9-]+\.trycloudflare\.com)') { $link = $Matches[1]; break }
}
if (-not $link) { Compose logs --tail 20 tunnel; throw 'The tunnel did not give a link (see its log above). Is the internet connection up?' }

# tell the notebook to accept requests from that address (logins and saves check where they come from)
$envFile = Join-Path $project '.env'
$lines = @(Get-Content $envFile | Where-Object { $_ -notmatch '^TUNNEL_ORIGIN=' }) + "TUNNEL_ORIGIN=$link"
[IO.File]::WriteAllText($envFile, (($lines -join "`n") + "`n"))      # Unix line ends: Docker reads this file
Compose up -d backend | Out-Null

# wait until the link answers (Cloudflare needs a few seconds to route a new tunnel)
foreach ($i in 1..30) {
    try { if ((Invoke-WebRequest "$link/api/auth/me/" -UseBasicParsing -TimeoutSec 10).StatusCode -eq 200) { break } } catch { Start-Sleep -Seconds 2 }
}

Write-Host ''
Write-Host '  ============================================================'
Write-Host "   Link for testers (any network):  $link"
Write-Host '   Make each tester an account first (Accounts, top bar).'
Write-Host '   Stop:  tools\lan\tunnel-stop.ps1   (the next start gives a new link)'
Write-Host '  ============================================================'
