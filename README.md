# hua-bu

当前主线版本 `fengniao1.0.1`（源码快照 `2026.12.25.17`），基于 `fengniao1.0` 修复视频已完成但历史仍在等待的问题。企业定制开发位于 `enterprise-custom` 分支。

7400 Web已部署此基准，Build ID `9GOL8OqfPwfTc61QC04mm`。API与7200保持原部署；本仓库推送不触发自动部署。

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

企业定制分支增加独立管理员企业素材库，包含企业上传图片/视频、AI 描述与标签建议、人工确认。素材来源固定为 `enterprise_upload`，个人生成素材不写入企业库。

## Agent 运行架构

网页内置 Agent 和本机 DeepSeek Harness 不共用模型会话与控制循环，但共用画布工具定义和浏览器执行面。详见 [网页模式详细流程](web/docs/agent-runtime-web.html)、[DeepSeek Harness 详解](web/docs/agent-runtime-harness.html)、[输入准备专题](web/docs/agent-input-context.md)、[完整运行流程与代码入口](web/docs/agent-runtime-architecture.md) 和 [架构图](web/docs/agent-runtime-architecture.svg)。

## 说明

本仓库只保留当前基线源码，不包含历史版本、用户数据、数据库、运行日志、构建产物、依赖目录、测试代码或环境密钥。项目本地的规范工作源码仍在上级项目 `source/`；本仓库是经过筛选的上传副本，不作为服务器部署目录。

