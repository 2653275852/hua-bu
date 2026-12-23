# Infinite Canvas Web

Infinite Canvas 的独立 Next.js 前端。本项目不编译 Go API、Canvas Agent 或 Comfy Bridge。

## 运行环境

- Bun 1.3.14
- Node.js 24+

## 开发

1. 复制 `.env.example` 为 `.env.local`。
2. 设置 `API_BASE_URL` 和 `AGENT_BASE_URL`。
3. 执行：

```sh
bun install --frozen-lockfile
bun run dev
```

## 生产构建

```sh
bun run build
HOSTNAME=0.0.0.0 PORT=3000 bun run start
```

项目使用 Next.js standalone 输出，生产环境不要使用 `next start`。

Comfy Bridge 由独立 Agent 项目构建和发布。需要展示下载按钮时，将 `NEXT_PUBLIC_BRIDGE_DOWNLOAD_BASE_URL` 指向 Bridge 发布目录。

## 本地 Agent 的 Skill

普通页面/API Agent 保持现有创作流程和自动创作辅助。Codex 保留现有目录预载方式。

DeepSeek Harness 使用独立请求路径：不经关键词路由预装创作 Skill，不自动附加目录、渠道系统提示词或历史手选 Skill。仅本轮明确携带的 Skill 附正文；用户文字和真实画布上下文照常传递。Harness 可自主调用 `list_skills` 查询后台系统、当前用户及代码内置技能，再用 `read_skill` 读取正文、`read_skill_file` 读取系统附件。代码内置目录复用 `agent/skills` 原文，不复制维护第二份，不按任务绑定技能。自动创作辅助开关只在普通页面/API 和 Codex 模式显示。

Harness 执行中补充直接通过 `turn/steer` 进入原生下一步决策，不使用 SDK 普通消息排队路径。输入框保持可发送；消息显示发送中、已接收和已进入决策上下文，引用随已接收消息更新。启动中的补充会等真实会话就绪后发送；补充恰逢本轮结束则自动在同一会话接续。停止、断线或发送未确认均显示明确状态，不自动重发可能已送达的请求。普通页面/API 的执行流程保持原样。

用户主动手选的 Skill 正文继续提供；工具读取不会改成用户手选或自动提交媒体任务。禁用或无权访问的技能不提供给模型。切换到新规则后建议新建 Harness 对话，旧对话历史中已读过的内容不会被删除。

## Agent 的模型与工作流能力目录

画布操作工具的名称、说明和参数通过 MCP 提供。模型和工作流的业务用途由只读工具 `list_generation_capabilities` 按需查询，支持 `capability`（text/image/video/audio）、`keyword`、`page` 和 `pageSize`；返回 `nextPage` 时可继续读取。`get_generation_config` 同时返回当前已选项的用途与能力，沿用现有图片、视频和音频配置。

后台「设置 → 模型渠道 → 编辑 → 备注 / 模型用途说明」维护适用任务、输入要求和限制；同渠道多个模型共享这份说明。音色设计/参考音频/预设音色、格式等结构化能力继续在「管理模型」维护。未填写说明或未配置语音能力时，目录明确返回缺失信息，不把模型名称当成功能保证。

目录按当前账号可见渠道生成，省略禁用项和凭据。`invocation.status=available` 表示现有工具有调用路径，不代表服务健康或任务成功；`requires_selection` 表示需要用户先切换模型/工作流。除已支持的 H3 后端选择外，不能通过随意传入模型 ID 或工作流 ID 切换后端。查询不创建节点、不提交媒体任务，也不预装 Skill 正文。

## Agent 运行架构

网页内置 `api/web` 与本机 `dsh` 使用不同的模型会话和控制循环，但共用画布工具定义及浏览器画布执行面。见[网页模式详细 HTML 页面](docs/agent-runtime-web.html)、[输入与上下文准备专题](docs/agent-input-context.md)、[完整 Agent 运行架构](docs/agent-runtime-architecture.md)和[架构图](docs/agent-runtime-architecture.svg)。
