# A temporary public link to the lab notebook running on this PC, for testers on other networks (another house,
# another city), through a Cloudflare quick tunnel: https://<random words>.trycloudflare.com. No account, nothing to
# install on Windows (it runs as a Docker container), no router or firewall changes, no administrator rights:
#   powershell -ExecutionPolicy Bypass -File tools\lan\tunnel.ps1          (prints the link; keeps a link that works)
#   powershell -ExecutionPolicy Bypass -File tools\lan\tunnel.ps1 -New     (closes it and makes a new link)
# Running it again while the link works only prints that link again: the link you sent keeps working. A new link is
# made when there is none (first start, after tunnel-stop.ps1, after the PC restarted) or with -New.
# Stop it with tools\lan\tunnel-stop.ps1.
# While it runs, anyone with the link reaches the notebook's login page: give testers their own accounts (Accounts page)
# and stop the tunnel when testing is over. The PC must stay on and awake. Uploads through the link are limited to
# 100 MB per file (Cloudflare's limit).
param([switch]$New)
$ErrorActionPreference = 'Stop'
$project = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$envFile = Join-Path $project '.env'
# docker writes its progress to the error stream: not a failure (check $LASTEXITCODE instead)
function Compose { $ErrorActionPreference = 'Continue'; wsl.exe -d Debian -u root --cd "$project" -- docker compose --profile tunnel @args 2>&1 | ForEach-Object { "$_" } }
function Answers($url) {
    try { return (Invoke-WebRequest "$url/api/auth/me/" -UseBasicParsing -TimeoutSec 10).StatusCode -eq 200 } catch { return $false }
}
function Show($link, $note) {
    Write-Host ''
    Write-Host '  ============================================================'
    Write-Host "   Link for testers (any network):  $link"
    Write-Host "   $note"
    Write-Host '   Make each tester an account first (Accounts, top bar).'
    Write-Host '   Stop:  tools\lan\tunnel-stop.ps1'
    Write-Host '  ============================================================'
}

# keep Debian (and Docker) running while the link is in use: WSL stops it when nothing on Windows uses it
$keep = Get-CimInstance Win32_Process -Filter "Name = 'wsl.exe'" | Where-Object { $_.CommandLine -match 'labnotebook-keepalive' }
if (-not $keep) {
    Start-Process wsl.exe -WindowStyle Hidden -ArgumentList '-d Debian -u root -- sh -c "exec sleep infinity # labnotebook-keepalive"'
    Start-Sleep -Seconds 3
}

Write-Host 'Starting the notebook...'
Compose up -d --build db backend web | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'docker compose did not start the notebook' }
# the library's AI assistant on this PC's graphics card, when .env turns it on (AI_ASSISTANT=on, AI_PROVIDER local)
$envText = Get-Content $envFile -Raw
if ($envText -match '(?m)^AI_ASSISTANT=(on|1|yes|true)\s*$' -and $envText -notmatch '(?m)^AI_PROVIDER=anthropic') {
    $ErrorActionPreference = 'Continue'
    wsl.exe -d Debian -u root --cd "$project" -- docker compose --profile ai up -d ollama 2>&1 | Out-Null
    $ErrorActionPreference = 'Stop'
}
# the structure reader (structures drawn in the library's figures), when .env names it
if ($envText -match '(?m)^STRUCTURE_READER_URL=\S') {
    $ErrorActionPreference = 'Continue'
    wsl.exe -d Debian -u root --cd "$project" -- docker compose --profile structures up -d --build structures 2>&1 | Out-Null
    $ErrorActionPreference = 'Stop'
}
# a backend that was just rebuilt takes a few seconds to answer: wait for it before judging the link
foreach ($i in 1..60) {
    Compose exec -T backend python -c "import urllib.request; urllib.request.urlopen('http://localhost:8000/api/auth/me/')" | Out-Null
    if ($LASTEXITCODE -eq 0) { break }
    Start-Sleep -Seconds 2
}

# a tunnel that is running and answers keeps its link (unless -New); a few tries, so a slow answer does not lose it
$current = (Get-Content $envFile | Where-Object { $_ -match '^TUNNEL_ORIGIN=' }) -replace '^TUNNEL_ORIGIN=', ''
$running = (Compose ps --status running --services) -contains 'tunnel'
$works = $false
if (-not $New -and $current -and $running) {
    foreach ($i in 1..3) { if (Answers $current) { $works = $true; break }; Start-Sleep -Seconds 5 }
}
if ($works) {
    Show $current 'Already open: the same link as before.'
    exit
}

Write-Host 'Opening a new link...'
Compose rm -sf tunnel | Out-Null            # a stopped or replaced tunnel's link is dead: start a fresh one
Compose up -d tunnel | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'docker compose did not start the tunnel' }

# the link appears in the tunnel's log after a few seconds
$link = $null
foreach ($i in 1..60) {
    Start-Sleep -Seconds 1
    $log = (Compose logs tunnel) -join "`n"
    if ($log -match '(https://[a-z0-9-]+\.trycloudflare\.com)') { $link = $Matches[1]; break }
}
if (-not $link) { Compose logs --tail 20 tunnel; throw 'The tunnel did not give a link (see its log above). Is the internet connection up?' }

# tell the notebook to accept requests from that address (logins and saves check where they come from)
$lines = @(Get-Content $envFile | Where-Object { $_ -notmatch '^TUNNEL_ORIGIN=' }) + "TUNNEL_ORIGIN=$link"
[IO.File]::WriteAllText($envFile, (($lines -join "`n") + "`n"))      # Unix line ends: Docker reads this file
Compose up -d backend | Out-Null

# wait until the link answers (Cloudflare needs a few seconds to route a new tunnel)
foreach ($i in 1..30) { if (Answers $link) { break }; Start-Sleep -Seconds 2 }

Show $link 'NEW link: links sent before no longer work.'
