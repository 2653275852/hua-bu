# 网页内置 Agent 与 DeepSeek Harness 运行架构

基于源码快照 `2026.12.22.2` 核对。本文说明画布侧的网页内置 Agent（`api/web` 模式）与连接本地 DeepSeek Harness（`dsh` 模式）的启动、推理、工具调用和数据边界。

网页内置模式的详细分步说明：[打开 HTML 技术页面](agent-runtime-web.html)。HTML 的第 1—3 节分别展开输入准备、浏览器控制循环和协议适配；输入准备字段来源、时序、分页/预算边界与失败行为另见[专题说明](agent-input-context.md)。

## 结论

**两种模式不是同一条 Agent 执行流程。** 网页内置模式在浏览器中执行 `runCanvasAgent`，由前端组装上下文、选择工具、循环请求模型并处理工具回执。DeepSeek Harness 模式由本机 `source/agent` Node 服务启动 DeepSeek Agent SDK；网页负责会话面板、画布上下文、审批和工具执行，SDK 通过 MCP 请求工具。

两种模式共用画布工具定义和浏览器侧执行入口。区别集中在谁维护模型会话、谁驱动模型调用，以及工具调用如何到达浏览器。

## 架构图

![网页内置 Agent 与 DeepSeek Harness 架构](agent-runtime-architecture.svg)

图中模型与控制循环分居两处；画布操作最后回到浏览器工具执行器。DeepSeek Harness 的工具调用会经过本机 MCP/Agent 服务和网页轮询通道。

## 网页内置 Agent（`api/web` 模式）

1. `CanvasAssistantPanel` 收到用户输入后读取当前模型配置、画布上下文、会话历史、引用节点和 Skill 选择。页面将请求分类，并为本轮构造相应的工具集合。
2. `runCanvasAgent` 在浏览器中维护 `protocolMessages`、Agent 阶段、上下文预算和步骤循环，生成系统提示词并调用 `requestCanvasAgentTurn`。
3. `requestCanvasAgentTurn` 选择 Chat Completions、Responses 或 Gemini 协议，解析文本和工具调用。模型请求通过 `aiApiUrl` 访问配置的模型服务；带账号代理的渠道可经同源 `/huabu/api/v1/...`，本地或直连渠道则按配置访问服务商。
4. 网页收到工具调用后，先解析并绑定真实引用节点，再通过共享工具注册表选择 Skill 处理器或画布处理器。画布操作由 `CanvasAssistantPanel.executeCanvasTool` 和 `canvas-client-page.tsx` 的 `executeCanvasAgentAction` 完成；操作结果加入对话协议消息，再由网页运行循环请求下一轮模型决策。
5. 画布节点状态和用户界面由浏览器维护。需要持久化、模型代理、生成排队或媒体结果时，再调用 Go API、Bridge 等服务；模型编排本身不由 Go API 执行。

网页模式的请求循环、工具调用适配和回执处理主要在浏览器中。它可在原生工具调用不兼容时退回结构化 JSON 或提示词 JSON；上下文裁剪、归档、请求预算和阶段路由也由网页 Agent 逻辑管理。

## DeepSeek Harness（`dsh` 模式）

1. 网页通过 `createLocalAgentClient` 连接本机 Agent 服务，默认地址为 `http://127.0.0.1:3210`。它注册画布 ID 和当前工具定义，再通过 `/events/poll` 长轮询接收运行时事件和工具调用。
2. `useLocalAgent` 为 DSH 会话构造 Harness 提示词和真实画布上下文，然后通过 `/rpc` 发起 `thread/start` 或 `thread/resume`，再发起 `turn/start`。模型、Provider、API Key 和输出预算来自本地 Agent 运行配置，默认读取 Agent 根目录 `.env`。
3. `DeepSeekHarnessClient` 在本机创建 DeepSeek Agent SDK 会话并运行 `session.run`。SDK 使用 Harness 自己的对话状态和上下文策略；此模式不会调用网页的 `runCanvasAgent` 或 `requestCanvasAgentTurn` 模型循环。
4. Harness SDK 启动 `mcp-server.mjs` 子进程。SDK 通过 MCP `tools/list` 取得当前网页注册的工具；模型发出工具调用后，MCP 服务将其 POST 到本机 Agent 服务 `/tools/call`。
5. 本机 `local-server.mjs` 暂存未完成的工具请求，并将工具事件送入网页轮询队列。网页的 `useLocalAgent` 收到事件后，通过共享 `executeActions`、工具注册表及画布执行器执行操作，再 POST `/result` 返回结果。本机服务将结果回给 MCP，MCP 再交给 Harness SDK，SDK 据此决定下一步或生成最终回答。

DSH 使用 Harness 专用提示词，不使用网页模式完整的自动创作阶段提示词和模型请求循环。用户显式选择的 Skill 可随本轮输入；模型也能经 MCP 查询 Skill 目录并按需读取。工具 Schema 来自网页共享注册表；当前连接时注册全部 DSH 工具，网页 Agent 模式则按本轮意图裁剪工具组。画布读写工具仍需当前网页连接在线。

## 对照

| 维度 | 网页内置 Agent | DeepSeek Harness |
| --- | --- | --- |
| 模式 | `api` / `web` | `dsh` |
| 模型会话与循环 | 浏览器内 `runCanvasAgent` | 本机 Node 中的 DeepSeek Agent SDK |
| 模型配置 | 网页当前渠道与模型；可能直连服务商或走账号代理 | 本机 Agent 的 Provider、模型和密钥配置，可选兼容 API |
| 提示词 | 网页 Agent 的阶段路由、上下文预算、创作 Skill 和请求分类 | `buildCanvasAgentHarnessPrompt` 加当前上下文与 Skill 目录；不运行网页自动创作路由 |
| 工具定义 | 按本轮意图选取最小工具组 | 网页注册的共享工具定义通过 MCP 提供给 SDK |
| 工具调用传输 | 模型返回工具调用，浏览器直接处理 | SDK → MCP 子进程 → 本机 Agent HTTP 服务 → 网页轮询 → 浏览器执行 → 原路返回 |
| 用户审批 | 网页模式处理对应操作确认 | Harness/RPC 事件由同一画布面板显示和回传 |
| 会话状态 | 网页画布会话保留协议消息、Agent 阶段和归档引用 | Harness SDK 在本机维护 thread/session；网页保存 thread ID 并显示事件与回复 |
| 关键依赖 | 网页标签、模型配置和模型服务可用 | 本机 Agent 在线、MCP 可启动、网页连接未断开、Harness Provider 可用 |

## 关键代码位置

| 责任 | 文件与入口 |
| --- | --- |
| 页面模式分流、用户输入、运行状态 | [`CanvasAssistantPanel`](../src/app/%28user%29/canvas/components/canvas-assistant-panel.tsx)，包括 `executeCanvasTool`、`useLocalAgent` 接线和 `mode === "api"` / 本地运行分支 |
| 网页模型与工具循环 | [`canvas-agent-runtime.ts`](../src/app/%28user%29/canvas/agent/canvas-agent-runtime.ts) 的 `runCanvasAgent`、`executeActions` |
| 网页模型协议适配 | [`canvas-agent.ts`](../src/services/api/canvas-agent.ts) 的 `requestCanvasAgentTurn`、`requestCompletion` |
| 意图识别和本轮工具裁剪 | [`canvas-agent-request-routing.ts`](../src/app/%28user%29/canvas/agent/canvas-agent-request-routing.ts) |
| 共享工具 Schema 与 runtime 注册表 | [`canvas-agent-tools.ts`](../src/app/%28user%29/canvas/agent/canvas-agent-tools.ts) 的 `CANVAS_AGENT_TOOL_REGISTRY` |
| Skill / 画布处理器分流 | [`canvas-agent-tool-dispatcher.ts`](../src/app/%28user%29/canvas/agent/canvas-agent-tool-dispatcher.ts) 的 `dispatchCanvasAgentTool` |
| 真实画布状态、节点操作和任务提交 | [`canvas-client-page.tsx`](../src/app/%28user%29/canvas/%5Bid%5D/canvas-client-page.tsx) 的 `executeCanvasAgentAction` |
| 浏览器连接本地 Agent、RPC 和轮询 | [`local-agent.ts`](../src/services/api/local-agent.ts) 的 `createLocalAgentClient`；[`use-local-agent.ts`](../src/app/%28user%29/canvas/agent/use-local-agent.ts) |
| 本机 Agent HTTP、会话、工具等待队列 | [`local-server.mjs`](../../agent/src/local-server.mjs) 的 `runRpc`、`callTool`、`/connect`、`/events/poll`、`/tools/call` |
| Harness/Runtime 选择 | [`runtime-registry.mjs`](../../agent/src/runtime-registry.mjs) |
| DSH SDK 初始化和 turn 生命周期 | [`deepseek-harness.mjs`](../../agent/src/runtimes/deepseek-harness.mjs) 的 `DeepSeekHarnessClient`、`initialize`、`runTurn` |
| Harness MCP 子进程入口 | [`mcp-server.mjs`](../../agent/src/mcp-server.mjs) 的 `tools/list`、`tools/call` 处理器 |

## 调试时先看哪里

- **网页模式没有模型回复**：先看 `canvas-assistant-panel.tsx` 的模式与渠道配置，再看 `canvas-agent-runtime.ts` 的请求循环；模型 HTTP 请求和工具兼容错误看 `services/api/canvas-agent.ts`。
- **Harness 显示未连接或初始化失败**：先看本机 Agent `/health`、`/config`、运行日志和 `.env`，再看 `local-server.mjs` 的 session 状态及 `deepseek-harness.mjs` 的 SDK 初始化错误。
- **模型说要调用工具但画布没变化**：网页模式看 `requestCanvasAgentTurn` 返回的 `toolCalls` 和 `executeActions`；Harness 模式检查 MCP `tools/list` 是否已加载、`/tools/call` 是否进入 `callTool`、网页是否收到 `tool` 事件，以及 `/result` 是否返回。
- **工具结果已回传但后端状态不符**：跟进 `canvas-client-page.tsx` 的具体 action handler、Go API 端点和后续任务/Bridge 状态；不要把模型回答当作任务成功回执。
