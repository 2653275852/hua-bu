$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$exe = Join-Path $root 'dist\InfiniteCanvas-ComfyBridge.exe'
if (!(Test-Path -LiteralPath $exe)) { throw 'Missing executable. Run scripts/build.ps1 first.' }
if (!(Test-Path -LiteralPath (Join-Path $root '.env'))) { throw 'Missing project .env. Configure the backend and Bridge token first.' }
$existing = @(Get-CimInstance Win32_Process -Filter "Name='InfiniteCanvas-ComfyBridge.exe'" | Where-Object { $_.ExecutablePath -eq $exe })
if ($existing.Count -gt 0) {
    Write-Output ('ComfyUI Bridge is already running. PID: ' + ($existing.ProcessId -join ', '))
    exit 0
}
$logs = Join-Path $root 'logs'
New-Item -ItemType Directory -Path $logs -Force | Out-Null
$process = Start-Process -FilePath $exe -WorkingDirectory $root -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $logs 'bridge.out.log') -RedirectStandardError (Join-Path $logs 'bridge.err.log')
Start-Sleep -Milliseconds 800
$process.Refresh()
if ($process.HasExited) { throw 'ComfyUI Bridge exited. See logs/bridge.err.log.' }
Write-Output ('ComfyUI Bridge started. PID: ' + $process.Id)
