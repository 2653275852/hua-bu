---
name: open-canvas-workbuddy
description: 在 WorkBuddy 中连接并操作 Infinite Canvas；复用 canvas-agent 的 stdio MCP Server，不把 WorkBuddy 当作网页内 Agent Runtime。
---

# WorkBuddy 连接 Infinite Canvas

WorkBuddy 通过 MCP 使用 Infinite Canvas。先确保本机已启动统一 Canvas Agent，网页已连接到目标画布，再让 WorkBuddy 启动同一 npm 包的 MCP 子命令。

## MCP 配置

- transport: `stdio`
- command: `npx`
- args: `-y`, `@tigerowo/canvas-agent@latest`, `mcp`

`canvas-agent mcp` 会读取当前桌面用户的 `~/.infinite-canvas/local-agent.json`（兼容旧版 `codex-agent.json`），连接已运行的本地服务。不要把连接 Token 写入 WorkBuddy Skill、项目文件或聊天内容。

## 工作规则

1. 工具列表为空时，先确认统一 Canvas Agent 正在运行、网页已连接实际 `/canvas/[id]` 画布；不要猜测节点 ID。
2. 首次操作或目标不明确时调用 `get_canvas_summary`，确认当前画布后再继续。
3. 只使用 MCP 暴露的当前画布工具；工具列表变化后刷新 MCP 工具，不另写脚本绕过桥接。
4. 创建、修改、删除节点时以工具返回的节点 ID 和结果为准。删除、批量整理和付费媒体生成仍遵循用户确认与画布安全边界。
5. `read_skill_file` 与内部 Agent 状态工具只提供给 Canvas 管理的本地 Runtime；WorkBuddy 作为外部 MCP 客户端使用公开画布工具和自己的 Skill。

## 与其他 Runtime 的关系

- Codex：网页内可选的本地 Agent Runtime，也可通过 Codex 插件打开画布。
- DeepSeek Harness：网页内可选的本地 Agent Runtime，Canvas Agent 自动注入同一个 MCP Server。
- WorkBuddy：外部 MCP 客户端，不占用网页内 Runtime 选项；它与 Codex、DeepSeek Harness 共用同一画布服务和工具协议。
