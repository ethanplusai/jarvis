# Stop JARVIS: the processes listening on the backend (8340) and frontend (5173) ports.

foreach ($port in 8340, 5173) {
    Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue |
        Select-Object -ExpandProperty OwningProcess -Unique |
        ForEach-Object {
            Write-Output "Stopping $((Get-Process -Id $_).ProcessName) (pid $_) on port $port"
            Stop-Process -Id $_ -Force
        }
}
