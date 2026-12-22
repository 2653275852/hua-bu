param(
    [ValidateSet('all', 'windows', 'linux-amd64', 'linux-arm64')][string]$Target = 'all',
    [string]$GoExe = 'go'
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$compiler = (Get-Command $GoExe -ErrorAction Stop).Source
$output = Join-Path $root 'dist'
New-Item -ItemType Directory -Path $output -Force | Out-Null
$targets = @(
    @{ Name='windows'; OS='windows'; Arch='amd64'; File='InfiniteCanvas-ComfyBridge.exe' },
    @{ Name='linux-amd64'; OS='linux'; Arch='amd64'; File='InfiniteCanvas-ComfyBridge-linux-amd64' },
    @{ Name='linux-arm64'; OS='linux'; Arch='arm64'; File='InfiniteCanvas-ComfyBridge-linux-arm64' }
)
$previous = @{}
foreach ($key in @('GOOS', 'GOARCH', 'CGO_ENABLED', 'GOTELEMETRY', 'GOTOOLCHAIN')) {
    $previous[$key] = [Environment]::GetEnvironmentVariable($key, 'Process')
}
Push-Location -LiteralPath $root
try {
    $env:CGO_ENABLED = '0'
    $env:GOTELEMETRY = 'off'
    $env:GOTOOLCHAIN = 'local'
    foreach ($item in $targets) {
        if ($Target -ne 'all' -and $Target -ne $item.Name) { continue }
        $env:GOOS = $item.OS
        $env:GOARCH = $item.Arch
        & $compiler build -trimpath '-ldflags=-s -w' -o (Join-Path $output $item.File) .
        if ($LASTEXITCODE -ne 0) { throw ('Build failed: ' + $item.Name) }
        Write-Output ('Built: dist/' + $item.File)
    }
} finally {
    Pop-Location
    foreach ($key in $previous.Keys) {
        [Environment]::SetEnvironmentVariable($key, $previous[$key], 'Process')
    }
}
