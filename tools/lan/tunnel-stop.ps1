# Stops the public link made by tools\lan\tunnel.ps1. The notebook keeps running on this PC (https://localhost) and
# on the local network if shared with share.ps1; its data is not touched.
#   powershell -ExecutionPolicy Bypass -File tools\lan\tunnel-stop.ps1
$ErrorActionPreference = 'Stop'
$project = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
# docker writes its progress to the error stream: not a failure (check $LASTEXITCODE instead)
function Compose { $ErrorActionPreference = 'Continue'; wsl.exe -d Debian -u root --cd "$project" -- docker compose --profile tunnel @args 2>&1 | ForEach-Object { "$_" } }

Compose rm -sf tunnel | Out-Null
$ErrorActionPreference = 'Continue'
wsl.exe -d Debian -u root --cd "$project" -- docker compose --profile named rm -sf named-tunnel 2>&1 | Out-Null   # the fixed address too
wsl.exe -d Debian -u root --cd "$project" -- docker compose --profile funnel rm -sf funnel 2>&1 | Out-Null   # and the Tailscale Funnel one
$ErrorActionPreference = 'Stop'
$envFile = Join-Path $project '.env'
$lines = @(Get-Content $envFile | Where-Object { $_ -notmatch '^TUNNEL_ORIGIN=' })
[IO.File]::WriteAllText($envFile, (($lines -join "`n") + "`n"))
Compose up -d backend | Out-Null                      # the old link's address is no longer trusted
Write-Host 'The public link is closed.'
