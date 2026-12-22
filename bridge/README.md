# Infinite Canvas ComfyUI Bridge

独立的 ComfyUI 节点池中转项目。负责从 API 获取任务、适配并提交 ComfyUI 工作流、收集结果及恢复未完成任务，不依赖 Agent 项目、Node 或 npm。DeepSeek Harness / Codex 仍由独立的 Agent 项目运行。

## 启动和停止

Windows 双击根目录 `start-comfy-node-pool.cmd`，服务会隐藏在后台运行；再次双击不会重复启动同一路径的服务。双击 `stop-comfy-node-pool.cmd` 只停止本项目的 Bridge，不会停止 Agent 或远端 ComfyUI。

也可直接运行 `dist/InfiniteCanvas-ComfyBridge.exe`。日志位于 `logs/`，任务检查点和结果索引位于 `data/comfy-bridge-state/`。

## 唯一运行配置

所有运行配置保存在项目根目录唯一的 `.env`，不再自动读取用户目录的旧 JSON 配置，也不读取 Agent 的 `.env`。

- `COMFY_BRIDGE_SERVER`：API 后端地址。
- `COMFY_BRIDGE_TOKEN`：后台节点池登记所用的 Bridge Token，与 Agent 连接 Token 不同。
- `COMFYUI_URL`：默认 ComfyUI 地址。
- `COMFYUI_PEERS`：其他节点地址的 JSON 数组，也可使用逗号分隔地址。
- `COMFYUI_WORKERS`：运行卡配置 JSON 数组；后台“ComfyUI 节点池”更新后会自动同步到本文件。
- `COMFY_WORKFLOW_DIR`：本机工作流目录，相对路径以本项目根目录为准。当前使用 `workflows`。
- `COMFY_OUTPUT_ADDRESS`：本机结果服务监听地址，空值默认 `127.0.0.1:8189`。
- `COMFY_OUTPUT_BASE_URL`：结果公开地址前缀，空值保留原有本机结果地址行为。

通常在网页后台管理节点、启用状态和工作流分配即可。手动修改 `.env` 后重启 Bridge。搬家时保留 `.env`、`data/` 和 `workflows/`，不要同时运行相同配置的两份 Bridge。向别人分发源码或程序时不附带本机 `.env`、任务数据和日志。

## 参考素材复用

Bridge 按素材原始字节的 SHA256 生成固定文件名，将素材上传到目标 ComfyUI 的 input/canvas-references。每次提交都通过原生 /view 小范围读取确认目标文件存在且长度一致；存在就复用，文件被清理或目标服务器更换后自动补传。图片、视频、音频和遮罩均按各自 MIME 类型处理。

索引保存在 data/comfy-bridge-state/当前配置目录/references，按完整 ComfyUI 地址（含端口、代理前缀）隔离，重启 Bridge 后继续有效。不同服务器首次使用各自需要上传一次；共享 input 目录的实例可经检查直接复用同一文件。新增服务器只需正常加入节点池，不要求安装缓存插件或共享磁盘。

HTTP 来源有 ETag/Last-Modified 时使用条件请求确认未变化，避免重复下载；来源没有校验信息时仍需下载计算指纹，但不重复上传到已有文件的 ComfyUI。URL 内容变化不会仅因地址相同而复用旧图。并发相同内容在同一 Bridge 内合并上传；日志区分 cache hit 与 uploaded，不输出素材来源 URL。

这里复用的是磁盘文件，不强制长期保留解码后的节点张量或模型显存，也不删除用户原图和生成结果。历史随机文件名不会自动迁移，新逻辑首次使用会建立固定命名文件。

## 构建和测试

开发需要 Go 1.25 或更高版本，日常运行已构建程序不需要安装 Go。

```powershell
go test ./...
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\build.ps1
```

构建脚本默认生成 Windows x64、Linux amd64 和 Linux arm64 三个程序，均位于 `dist/`。可用 `-Target windows` 只构建 Windows，或用 `-GoExe` 指定 Go 编译器路径。

Linux 编译方式为 `go build -trimpath -o dist/InfiniteCanvas-ComfyBridge .`，运行时保留上级项目目录的 `.env`、`workflows/` 和 `data/`。

已有旧版独立 JSON 配置时，可显式执行 `dist/InfiniteCanvas-ComfyBridge.exe --import-config <旧配置路径> --workflow-dir workflows` 导入。仅在根目录不存在 `.env` 时允许导入，普通启动不会自动迁移或覆盖配置。
