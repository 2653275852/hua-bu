# 独立创作服务

入口：`cmd/studio`。该入口不调用旧 `config.Load`、`repository.DB` 或旧渠道初始化。

只接受 `STUDIO_DATABASE_DSN` 且库名必须为 `canvas_studio_20261225`。配置示例位于 `api/studio.env.example`，真实配置不进入源码。

## 运行边界

- 独立账号、会话、项目、消息、成果版本、事件、运行队列、媒体任务和画布布局。
- Go worker 在服务端驱动模型、执行注册工具、保存协议上下文及推进业务阶段。页面只发送命令并轮询事件。
- 短剧和营销分别定义需求结构、阶段顺序、产物类型和创作约束。
- 默认阶段确认；连续授权有明确终点。真实媒体未完成时不能交付媒体阶段。
- 模型工具请求先保存，工具结果与业务修改在事务中提交；进程租约过期后可恢复。
- 模型调用中断可能重复推理；已持久化工具不会因此重复写入或提交。
- 媒体提交先落地稳定任务ID，未知状态只查原任务，绝不自动重新提交。
- 新版前端 `/huabu/studio` 及 `/huabu/studio-api/*` 不加载旧系统初始化器。

## 渠道

文本渠道为兼容 Chat Completions 工具调用的接口。`STUDIO_MODEL_BASE_URL` 包含接口根路径，服务端追加 `/chat/completions`。密钥只放服务环境。

媒体网关需实现：

- `POST /tasks`：接收 `clientTaskId, projectId, kind, prompt, context`；context 包含当前业务需求和项目资产。必须按 clientTaskId 幂等。
- `GET /tasks/{clientTaskId}`：查询原任务，返回 `status, submitted, upstreamId, url, error`。
- status 为 running/succeeded/failed；submitted 为 true/false/null。未知时后端继续查询，不会重复POST。
- audio 仅承接用户要求的对白或音效。音乐生成不属于当前工具能力。

用户已选择全新渠道，尚未提供配置。未执行真实模型/媒体生成；网关是待接入协议，不代表已接通任何厂商。

## 验证与限制

`GOARCH=amd64 go test ./internal/studio ./cmd/studio`。单元测试使用一次性的内存测试夹具，不作为运行数据库。

运行服务只能使用新建MySQL。生产部署请在新目录启动，不能替换7200/7400的旧API进程。

当前画布支持成果卡片、拖动、缩放和打开成果，尚无旧版自由节点连线、时间线剪辑器或参考媒体上传。修改通过Agent产生新成果版本。缺少渠道时项目运行明确失败，不能声称成片功能已验收。
