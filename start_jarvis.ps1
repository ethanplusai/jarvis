# Start JARVIS (backend + frontend) in the background and open it in the browser.
# Used by the "JARVIS" log-on task in Task Scheduler; safe to run by hand too.
# Output goes to logs\. Running it twice does not start a second copy.

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$logs = Join-Path $root 'logs'
New-Item -ItemType Directory -Force $logs | Out-Null

function Test-Port([int]$port) {
    [bool](Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue)
}

# Backend (HTTPS on 8340)
if (-not (Test-Port 8340)) {
    Start-Process -FilePath (Join-Path $root '.venv\Scripts\python.exe') `
        -ArgumentList 'server.py', '--host', '127.0.0.1' `
        -WorkingDirectory $root -WindowStyle Hidden `
        -RedirectStandardOutput (Join-Path $logs 'server.out.log') `
        -RedirectStandardError (Join-Path $logs 'server.err.log')
}

# Frontend (Vite on 5173). Node runs vite directly, not through the npm.cmd shim.
$frontend = Join-Path $root 'frontend'
if (-not (Test-Port 5173)) {
    $node = (Get-Command node.exe).Source
    Start-Process -FilePath $node `
        -ArgumentList (Join-Path $frontend 'node_modules\vite\bin\vite.js') `
        -WorkingDirectory $frontend -WindowStyle Hidden `
        -RedirectStandardOutput (Join-Path $logs 'frontend.out.log') `
        -RedirectStandardError (Join-Path $logs 'frontend.err.log')
}

# Wait up to a minute for the page, then open it. The microphone needs
# Chrome or Edge (Web Speech API).
$url = 'http://localhost:5173/'
for ($i = 0; $i -lt 60; $i++) {
    try { Invoke-WebRequest $url -UseBasicParsing -TimeoutSec 2 | Out-Null; break }
    catch { Start-Sleep -Seconds 1 }
}
$browser = @(
    "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
    "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
    "$env:LocalAppData\Google\Chrome\Application\chrome.exe",
    "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
    "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe"
) | Where-Object { Test-Path $_ } | Select-Object -First 1
if ($browser) { Start-Process $browser $url } else { Start-Process $url }
