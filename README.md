# hua-bu

当前源码基线 `2026.12.25.13`：新增独立后端创作工作台、新MySQL数据库与服务器端Agent执行器。

## 目录

- `agent`：本地 Agent、Codex/DeepSeek Harness 和 MCP 连接服务
- `api`：Go API 服务
- `bridge`：ComfyUI 节点池 Bridge
- `web`：Next.js 画布前端
- `whisperx`：音频与字幕对齐服务

## 当前运行边界

- 开发与测试：7400 Web、7401 API、7403 Bridge
- 正式环境：7200 Web、7201 API、7203 Bridge
- WhisperX 共用 7204

默认后续改动面向开发环境。正式环境不会随本仓库自动发布。

## 新版独立创作系统

新版入口 `/huabu/studio`，同一项目支持仅对话/画布。短剧与营销业务独立，推理、工具调用、阶段推进与任务恢复由 `api/cmd/studio` 驱动。仅连接新库 `canvas_studio_20261225`，不使用旧DATABASE_DSN或旧渠道。服务器独立API监听127.0.0.1:7413；Web当前仅本地预览，未部署7400/7200。全新模型/媒体渠道待配置，未执行真实生成。见[新版状态](web/docs/server-studio-status.md)及[后端说明](api/internal/studio/README.md)。

## 旧版 Agent 运行架构

网页内置 Agent 和本机 DeepSeek Harness 不共用模型会话与控制循环，但共用画布工具定义和浏览器执行面。详见 [网页模式详细流程](web/docs/agent-runtime-web.html)、[DeepSeek Harness 详解](web/docs/agent-runtime-harness.html)、[输入准备专题](web/docs/agent-input-context.md)、[完整运行流程与代码入口](web/docs/agent-runtime-architecture.md) 和 [架构图](web/docs/agent-runtime-architecture.svg)。

## 说明

本仓库只保留当前基线源码，不包含历史版本、用户数据、数据库、运行日志、构建产物、依赖目录、测试代码或环境密钥。项目本地的规范工作源码仍在上级项目 `source/`；本仓库是经过筛选的上传副本，不作为服务器部署目录。

