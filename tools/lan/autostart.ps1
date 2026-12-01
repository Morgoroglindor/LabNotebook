# Keeps the lab notebook on this PC running, and its link for testers working, without a terminal open. Started
# hidden at every Windows log-in by the scheduled task that autostart-on.ps1 makes (autostart-off.ps1 removes it).
#   - starts Debian (WSL) and keeps it running, so Docker and the notebook run
#   - if a tester link is wanted (tunnel.ps1 was used and tunnel-stop.ps1 was not): checks it every 2 minutes and
#     opens a new one when it is gone (after a restart of the PC, or of Docker)
#   - writes the current link into tester-link.txt (project folder) and shows a Windows notification when it changes;
#     the Status page shows it too
# Log: %LOCALAPPDATA%\LabNotebook\autostart.log
$ErrorActionPreference = 'Stop'
$project = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$envFile = Join-Path $project '.env'
$linkFile = Join-Path $project 'tester-link.txt'
$logDir = Join-Path $env:LOCALAPPDATA 'LabNotebook'
New-Item -ItemType Directory -Force $logDir | Out-Null
$log = Join-Path $logDir 'autostart.log'

$mutex = New-Object Threading.Mutex($false, 'Local\LabNotebookAutostart')       # one watcher at a time
if (-not $mutex.WaitOne(0)) { exit }

function Log($text) {
    if ((Test-Path $log) -and (Get-Item $log).Length -gt 1MB) { Move-Item -Force $log "$log.old" }
    Add-Content $log "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')  $text"
}
# docker writes its progress to the error stream: not a failure (check $LASTEXITCODE instead)
function Compose { $ErrorActionPreference = 'Continue'; wsl.exe -d Debian -u root --cd "$project" -- docker compose --profile tunnel @args 2>&1 | ForEach-Object { "$_" } }
function Origin { ((Get-Content $envFile -ErrorAction SilentlyContinue) | Where-Object { $_ -match '^TUNNEL_ORIGIN=' }) -replace '^TUNNEL_ORIGIN=', '' }
function Answers($url) {
    # as the rest of the world sees it: public DNS (over HTTPS), so a Tailscale app on this PC, which would send the
    # request inside the tailnet instead of through Funnel, does not make a working address look dead
    $code = & curl.exe -s -m 20 -o NUL -w '%{http_code}' --doh-url https://cloudflare-dns.com/dns-query $url 2>$null
    if ($code -eq '200') { return $true }
    try { return (Invoke-WebRequest $url -UseBasicParsing -TimeoutSec 15).StatusCode -eq 200 } catch { return $false }
}
function Notify($title, $text) {
    try {
        [Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null
        $xml = [Windows.UI.Notifications.ToastNotificationManager]::GetTemplateContent([Windows.UI.Notifications.ToastTemplateType]::ToastText02)
        $lines = $xml.GetElementsByTagName('text')
        [void]$lines.Item(0).AppendChild($xml.CreateTextNode($title))
        [void]$lines.Item(1).AppendChild($xml.CreateTextNode($text))
        $app = '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\WindowsPowerShell\v1.0\powershell.exe'     # shown as "Windows PowerShell"
        [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($app).Show([Windows.UI.Notifications.ToastNotification]::new($xml))
    } catch { Log "notification failed: $($_.Exception.Message)" }
}
function OpenTunnel([switch]$New) {
    $tunnelArgs = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', (Join-Path $PSScriptRoot 'tunnel.ps1'))
    if ($New) { $tunnelArgs += '-New' }
    $ErrorActionPreference = 'Continue'
    & powershell.exe @tunnelArgs 2>&1 | ForEach-Object { "$_".Trim() } | Where-Object { $_ -and $_ -notmatch '^=+$' } | ForEach-Object { Log "  $_" }
}

Log 'started'
$shown = if (Test-Path $linkFile) { (Get-Content $linkFile -TotalCount 1) } else { '' }
$fails = 0
$first = $true
while ($true) {
    try {
        # Debian stops (and Docker with it) when nothing on Windows uses it: a hidden "sleep" keeps it running
        $keep = Get-CimInstance Win32_Process -Filter "Name = 'wsl.exe'" | Where-Object { $_.CommandLine -match 'labnotebook-keepalive' }
        if (-not $keep) {
            Start-Process wsl.exe -WindowStyle Hidden -ArgumentList '-d Debian -u root -- sh -c "exec sleep infinity # labnotebook-keepalive"'
            Start-Sleep -Seconds 5
            Log 'Debian started'
        }
        $origin = Origin
        if ($origin) {                                             # a tester link is wanted
            if (Answers "$origin/api/auth/me/") { $fails = 0 }
            elseif (-not ((Compose ps --status running --services) -contains 'tunnel')) {
                Log 'the tester link is not running: opening one'
                OpenTunnel
            }
            elseif (Answers 'https://www.cloudflare.com/cdn-cgi/trace') {
                # the tunnel runs and the internet works, but the link does not answer: give it a few tries, then replace it
                $fails++
                Log "the tester link does not answer ($fails/3)"
                if ($fails -ge 3) { Log 'replacing the tester link'; OpenTunnel -New; $fails = 0 }
            }
            else { Log 'no internet connection: keeping the link (it comes back with the connection)' }
        }
        elseif ($first) {                                          # no link wanted: just the notebook
            Compose up -d db backend web | Out-Null
            Log "notebook started (exit $LASTEXITCODE)"
        }
        $first = $false

        $now = Origin
        if ($now -ne $shown) {
            if ($now) {
                Set-Content -Encoding UTF8 $linkFile @($now, '', "Link for testers of the lab notebook, since $(Get-Date -Format 'yyyy-MM-dd HH:mm').",
                    'Links sent before this one no longer work.')
                Notify 'Lab notebook: new link for testers' "$now  (also in tester-link.txt and on the Status page)"
                Log "link: $now"
            } else {
                Set-Content -Encoding UTF8 $linkFile @('', 'No link for testers is open (tools\lan\tunnel.ps1 opens one).')
                Log 'no tester link open'
            }
            $shown = $now
        }
    } catch { Log "error: $($_.Exception.Message)" }
    Start-Sleep -Seconds 120
}
