REM 开发版 Windows API 启动入口：检查随包 FFmpeg，绑定本机 7401，并分别记录标准输出和错误日志。

@echo off
setlocal
cd /d "%~dp0"
if not exist ".runlogs" mkdir ".runlogs"
set "FFMPEG_PATH=runtime\ffmpeg\bin\ffmpeg.exe"
set "FFPROBE_PATH=runtime\ffmpeg\bin\ffprobe.exe"
if not exist "%~dp0%FFMPEG_PATH%" (
    echo Missing bundled FFmpeg: %~dp0%FFMPEG_PATH%
    exit /b 1
)
if not exist "%~dp0%FFPROBE_PATH%" (
    echo Missing bundled FFprobe: %~dp0%FFPROBE_PATH%
    exit /b 1
)
set "PORT=7401"
set "BIND_ADDRESS=127.0.0.1"
echo Starting development API on http://127.0.0.1:7401
"%~dp0infinite-canvas.exe" 1>>"%~dp0.runlogs\api.out.log" 2>>"%~dp0.runlogs\api.err.log"
