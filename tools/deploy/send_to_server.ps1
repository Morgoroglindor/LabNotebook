# Sends the notebook from this PC to a cloud server and sets it up there (deploy/server-setup.sh), over SSH. Windows
# has ssh and scp built in. The server: a fresh Ubuntu 24.04 VM with 2 GB RAM or more (Hetzner CX22, DigitalOcean,
# Lightsail, Oracle Cloud's free Ampere A1, ...) that you can log in to with your SSH key: as root, or as a user with
# sudo (Oracle's Ubuntu: ubuntu@IP).
#   powershell -ExecutionPolicy Bypass -File tools\deploy\send_to_server.ps1 -Server root@203.0.113.7
#   powershell -ExecutionPolicy Bypass -File tools\deploy\send_to_server.ps1 -Server ubuntu@203.0.113.7   (Oracle)
#   ... -WithData            also brings this PC's Docker notebook: accounts, projects, entries, files, history
#   ... -Domain notebook.mylab.org    your own domain (its DNS A record must point at the server); default <IP>.sslip.io
# Run it again to update the server to this PC's latest commit (its data and .env stay; -WithData would REPLACE the
# server's data with this PC's, so use it once, when moving).
param([Parameter(Mandatory)][string]$Server, [switch]$WithData, [string]$Domain = '')
$ErrorActionPreference = 'Stop'
$project = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$tmp = Join-Path $env:TEMP "labnotebook-send"
Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue
New-Item -ItemType Directory $tmp | Out-Null
$sudo = if ($Server -like 'root@*') { '' } else { 'sudo ' }
$sshOpts = @('-o', 'StrictHostKeyChecking=accept-new')       # first connection: trust the new server's key without asking
function Run { $ErrorActionPreference = 'Continue'; & $args[0] @($args | Select-Object -Skip 1) 2>&1 | ForEach-Object { "$_" }; if ($LASTEXITCODE) { throw "$($args[0]) failed ($LASTEXITCODE)" } }

# 1. the code: what is committed here (git archive), not the working files, databases or secrets
Push-Location $project
try { Run git archive --format=tar.gz -o "$tmp\notebook.tar.gz" HEAD } finally { Pop-Location }
Write-Host "Code: commit $(git -C $project rev-parse --short HEAD)"

# 2. the data of this PC's Docker notebook, if asked
if ($WithData) {
    Write-Host 'Packing the data of the Docker notebook on this PC...'
    $wslTmp = (wsl.exe -d Debian wslpath -a ($tmp -replace '\\', '/')).Trim()
    wsl.exe -d Debian -u root --cd "$project" -- sh -c "docker compose exec -T db pg_dump -U labnotebook -Fc labnotebook > '$wslTmp/labnotebook.dump' && docker compose run --rm -T --no-deps --user root -v '${wslTmp}:/out' --entrypoint tar backend -czf /out/media.tar.gz -C /data media"
    if ($LASTEXITCODE) { throw 'Could not export the data (is the Docker notebook running?)' }
    Get-ChildItem $tmp | ForEach-Object { Write-Host ("  {0}  {1:N1} MB" -f $_.Name, ($_.Length / 1MB)) }
}

# 3. copy and set up
Write-Host "Copying to $Server..."
Run ssh @sshOpts $Server "${sudo}mkdir -p /opt/labnotebook/transfer && ${sudo}chown -R `$(id -u) /opt/labnotebook"
Run scp @sshOpts "$tmp\notebook.tar.gz" "${Server}:/opt/labnotebook/notebook.tar.gz"
if ($WithData) { Run scp @sshOpts "$tmp\labnotebook.dump" "$tmp\media.tar.gz" "${Server}:/opt/labnotebook/transfer/" }
else { Run ssh @sshOpts $Server 'rmdir /opt/labnotebook/transfer 2>/dev/null || true' }
Write-Host 'Setting up the server (Docker, the notebook, backups)...'
ssh -t @sshOpts $Server "cd /opt/labnotebook && tar -xzf notebook.tar.gz && rm notebook.tar.gz && ${sudo}sh deploy/server-setup.sh $Domain"
if ($LASTEXITCODE) { throw 'The setup on the server did not finish (see above)' }
Remove-Item -Recurse -Force $tmp
