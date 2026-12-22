# Infinite Canvas Local Agent

这是 Infinite Canvas 的本地 Agent 服务。网页仍运行在服务器上，Codex 或 DeepSeek Harness 运行在用户自己的电脑上；本服务负责在两者之间传递对话和画布操作。

## 目录职责

- `index.mjs`：只处理启动命令。
- `src/config.mjs`：校验从根目录 `.env` 加载的连接配置，不再迁移历史 JSON 配置。
- `src/local-server.mjs`：浏览器连接、会话与工具回传。
- `src/mcp-server.mjs`：向外部 Agent 暴露当前画布工具。
- `src/runtime-registry.mjs`：登记可用 Runtime。
- `src/runtimes/`：Codex 与 DeepSeek Harness 的独立实现。
- `desktop/windows/`：Windows 工具源码；`scripts/build-windows.mjs` 负责构建和打包。
- `runtime/`、`node_modules/`：EXE 启动 Agent 所需的 Node 和依赖，必须保留。
- ComfyUI 节点池 Bridge 已拆到同级独立项目 `tigerowo-infinite-canvas-comfyui`，不由 Agent 构建或启动。
- `dist/windows/`：供分发的 Windows 便携 ZIP 包；打包时生成的解压目录可在确认 ZIP 完整后清理。
- `logs/`：Windows 工具日志。

## 用户启动

Windows 用户可直接双击根目录 `CanvasAgent.exe`，使用带界面的启动、停止、重启、Harness 自检和诊断导出工具。Node 随工具打包，所有设置只保存在根目录 `.env`。窗口关闭后进入托盘，退出工具时清理其管理的子进程。完整说明见 `desktop/WINDOWS-TOOL.md`。

安装 Node.js 24.9+ 后，在终端执行，npx 会从 npm 获取服务及依赖：

```sh
npx -y @tigerowo/canvas-agent@latest
```

运行配置统一放在项目根目录 `.env`，不再读取用户目录里的历史 JSON 配置。直接运行 Node 时需要先配置至少 32 位的 `CANVAS_AGENT_TOKEN`；Windows 工具首次启动会在缺失时生成。默认地址为 `http://127.0.0.1:3210`。在网页选择 Codex 或 DeepSeek Harness，使用工具复制的连接 Token。

Codex 尚未登录时执行 `npx -y @openai/codex@0.159.2 login` 并完成登录，已有登录态会直接复用。

网页选择 DeepSeek Harness 时，本地服务自动启动 SDK 运行时。DeepSeek 官方 API Key、Provider 和模型从 Agent 根目录 `.env` 读取，可在 Windows 工具配置页修改，保存并重启后生效。

## 运行方式

网页中的 DeepSeek Harness 支持执行中补充要求：消息通过本项目的 SDK 扩展调用内核 `agent.steer()`，进入 `next-step` 收件箱，当前模型请求或工具完成后的下一次决策即可读取。普通 `session/prompt` 的排队入口不用于中途引导。网页区分“发送中 / 已接收 / 已进入决策上下文”；工作日志记录 `turn/steer` 请求、回执与读取状态。若补充赶上本轮结束，网页会在同一会话自动接续处理。停止或断线时明确提示未确认的消息，不自动重发不确定是否已送达的内容。已经提交的媒体任务不因补充而自动撤回。

- `Codex`：使用这台电脑上的 Codex 登录状态。
- `DeepSeek Harness`：使用本项目 `.env` 的 DeepSeek 官方接口配置。
- `mcp`：供 Codex、WorkBuddy 等外部 Agent 操作当前画布。

## 插件自动连接

在 Codex 所在电脑执行：

```sh
codex plugin marketplace add https://github.com/tigerowo/infinite-canvas.git
codex plugin add canvas-agent@infinite-canvas
```

安装后新建 Codex 对话，说“帮我打开并连接到 Infinite Canvas”。插件优先使用当前对话提供的画布地址或原画布标签；无法确定站点时再询问地址。

插件市场定义在仓库根目录的 `.agents/plugins/marketplace.json`，指向仓库内的 `canvas-agent` 插件目录。市场名 `infinite-canvas` 仅为安装标识；插件由 GitHub 获取，MCP 和连接 Skill 通过 npx 使用 npm 上的服务，无需进入插件缓存安装依赖。

插件会启动服务、自动带入连接信息，并通过 MCP 确认目标画布。已有画布优先复用原浏览器标签；标签不可控时使用 `npx -y @tigerowo/canvas-agent@latest open "<画布URL>" <浏览器> [浏览器参数...]`。浏览器支持 `chrome`、`edge`、`firefox`、`brave` 和 `default`，保持原浏览器及配置；画布地址沿用实际的 `/canvas/[id]` 路由。浏览器的本地网络权限提示由用户允许。

移除插件执行 `codex plugin remove canvas-agent`。

## 直接注册 MCP

与插件安装二选一：

```sh
codex mcp add infinite-canvas -- npx -y @tigerowo/canvas-agent@latest mcp
```

直接注册 MCP 不包含自动打开 Skill，需要先启动服务并连接画布。移除时执行 `codex mcp remove infinite-canvas`。

WorkBuddy 使用相同的 stdio MCP 命令：

```sh
npx -y @tigerowo/canvas-agent@latest mcp
```

将 command 设置为 `npx`，args 设置为 `-y`、`@tigerowo/canvas-agent@latest`、`mcp`。WorkBuddy 是外部 MCP 客户端，不作为网页内第三种 Runtime；连接规则见包内 `skills/open-canvas-workbuddy/SKILL.md`。

## 开发配置

`npx -y @tigerowo/canvas-agent@latest config` 输出 `{url, token, origins}`，首次尚未启动时会提示先启动服务。HTTP `GET /config` 返回 `{url, hasToken, runtimes}`；Token 和包含它的连接链接不要分享。

`CANVAS_AGENT_TOKEN`、`CANVAS_AGENT_PORT`、`CANVAS_AGENT_ORIGINS` 可选环境变量覆盖 Token、端口和预置来源；更改后重启服务。通常无需设置。

外部 MCP 默认只操作唯一已连接的画布；多个画布连接时，通过 MCP 环境变量 `CANVAS_AGENT_CLIENT_ID` 明确目标。断开连接会结束对应 Codex 或 DeepSeek Harness 进程，已提交的生成任务仍由现有画布流程处理。

网页内的 DeepSeek Harness 不经关键词路由自动附加业务 Skill 或目录，仅用户本轮明确携带的 Skill 会预附正文。Harness 可通过画布 MCP 的 `list_skills` 自主发现后台系统、当前用户和代码内置技能，再用 `read_skill` 加载正文、`read_skill_file` 读取系统附件。内置内容直接复用网页项目 `agent/skills` 的原文，系统与用户技能沿用原有存储，不在 Agent 中维护第二份。普通页面/API 的现有创作流程和 Codex 的目录预载方式保留；独立外部 MCP 客户端不暴露这组账号技能工具。

默认权限为 `workspace-write` 与 `on-request`，工作目录为实际 Agent 包目录。服务不写 Codex 全局配置文件；其他全局 MCP 是否合并到当前会话尚未联调确认。
