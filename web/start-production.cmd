REM 文件职责：启动 Web 生产服务并准备运行环境。

@echo off
setlocal
set "HOSTNAME=127.0.0.1"
set "PORT=3000"
set "API_BASE_URL=http://127.0.0.1:18080"
set "AGENT_BASE_URL=http://127.0.0.1:3210"
set "NODE_RUNTIME=%~dp0..\tigerowo-canvas-agent\runtime\node.exe"
if not exist "%NODE_RUNTIME%" (
    echo Missing relative Node runtime: %NODE_RUNTIME%
    exit /b 1
)
cd /d "%~dp0.next\standalone"
"%NODE_RUNTIME%" server.js
