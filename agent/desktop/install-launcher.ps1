param([string]$CanvasUrl = '')
$ErrorActionPreference = 'Stop'
$agentRoot = Split-Path -Parent $PSScriptRoot
$exe = Join-Path $agentRoot 'CanvasAgent.exe'
if (!(Test-Path -LiteralPath $exe)) { throw '请先构建 Windows 工具' }
$arguments = '--start'
if ($CanvasUrl) {
    $target = [Uri]$CanvasUrl
    if ($target.Scheme -notin @('http','https') -or $target.UserInfo) { throw '网页地址无效' }
    $arguments += ' --canvas-url "' + $target.AbsoluteUri + '"'
}
$desktop = [Environment]::GetFolderPath('Desktop')
$shell = New-Object -ComObject WScript.Shell
foreach ($item in @(@{Name='Infinite Canvas Agent.lnk'; Arguments=$arguments}, @{Name='停止 Infinite Canvas Agent.lnk'; Arguments='--stop'})) {
    $shortcut = $shell.CreateShortcut((Join-Path $desktop $item.Name))
    $shortcut.TargetPath = $exe
    $shortcut.Arguments = $item.Arguments
    $shortcut.WorkingDirectory = $agentRoot
    $shortcut.Description = 'Canvas Agent Windows 工具（配置统一保存在项目 .env）'
    $shortcut.IconLocation = $exe + ',0'
    $shortcut.Save()
}
Write-Output 'Windows 工具桌面快捷方式已更新。'
