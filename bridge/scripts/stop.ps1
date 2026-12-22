$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$exe = Join-Path $root 'dist\InfiniteCanvas-ComfyBridge.exe'
$processes = @(Get-CimInstance Win32_Process -Filter "Name='InfiniteCanvas-ComfyBridge.exe'" | Where-Object { $_.ExecutablePath -eq $exe })
foreach ($process in $processes) {
    Stop-Process -Id $process.ProcessId -ErrorAction Stop
    Write-Output ('Stopped this project ComfyUI Bridge. PID: ' + $process.ProcessId)
}
if ($processes.Count -eq 0) { Write-Output 'This project ComfyUI Bridge is not running.' }
