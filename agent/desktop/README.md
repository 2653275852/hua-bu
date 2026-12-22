# Windows 工具

首次安装快捷方式：

```powershell
powershell -ExecutionPolicy Bypass -File .\desktop\install-launcher.ps1 -CanvasUrl "http://服务器:7072/canvas/画布ID"
```

之后双击桌面的 `Infinite Canvas Agent`，打开根目录的 `CanvasAgent.exe`：

- 使用工具自带的 Node 启动 Agent，不依赖系统 PATH；
- 在界面启动、停止、重启、检查 Harness 与导出诊断；
- 所有配置只保存在根目录 `.env`，不再使用用户目录 JSON；
- 具体画布地址可自动带入连接信息，使用系统默认浏览器；
- 关闭工具窗口后收至托盘，右键托盘退出时清理 Agent 子进程。

完整使用与便携版打包说明见 `WINDOWS-TOOL.md`。日常直接使用 EXE；`install-launcher.ps1` 仅用于创建或重建桌面快捷方式。旧的启动、停止和混合项目启动脚本已移除。
