# hua-bu

当前基线源码仓库，基于 `2026.12.22.2` 整理。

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

## 说明

本仓库只保留当前基线源码，不包含历史版本、用户数据、数据库、运行日志、构建产物、依赖目录、测试代码或环境密钥。

