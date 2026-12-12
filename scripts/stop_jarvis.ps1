# stop_jarvis.ps1 -- stops the JARVIS backend (8340) and front end (5173).
#
# Tree-kills each PID start_jarvis.ps1 recorded and, in case a PID file is
# stale, whatever python/node process is listening on those two ports (npm runs
# Vite as a child; the server runs the brain and Claude Code as children).

$state = Join-Path $env:LOCALAPPDATA 'JARVIS\launcher'
$root = Split-Path -Parent $PSScriptRoot

# The front-end port: JARVIS_UI_PORT from the environment or .env, else 5173.
# Never sweep a port JARVIS is not using -- it may be another project's Vite.
$uiPort = $env:JARVIS_UI_PORT
$envFile = Join-Path $root '.env'
if (-not $uiPort -and (Test-Path $envFile)) {
    $line = Select-String -Path $envFile -Pattern '^\s*JARVIS_UI_PORT\s*=\s*(\d+)' | Select-Object -First 1
    if ($line) { $uiPort = $line.Matches[0].Groups[1].Value }
}
if (-not $uiPort) { $uiPort = '5173' }
$uiPort = [int]$uiPort

$ids = @()
foreach ($name in 'frontend', 'server') {
    $pidFile = Join-Path $state "$name.pid"
    if (Test-Path $pidFile) {
        $ids += Get-Content $pidFile -ErrorAction SilentlyContinue | Select-Object -First 1
        Remove-Item $pidFile -ErrorAction SilentlyContinue
    }
}
$ids += Get-NetTCPConnection -LocalPort 8340, $uiPort -State Listen -ErrorAction SilentlyContinue |
    Select-Object -ExpandProperty OwningProcess

foreach ($id in ($ids | Where-Object { $_ } | Sort-Object -Unique)) {
    $p = Get-Process -Id $id -ErrorAction SilentlyContinue
    if ($p -and $p.ProcessName -in 'python', 'node', 'cmd') {
        & taskkill.exe /PID $id /T /F 2>$null | Out-Null
    }
}
