# 短剧与营销广告 Agent 架构重构设计书

> 实施要求：后续使用 executing-plans 按任务执行、验证并留存版本。本文件是设计方案，所有未勾选项均尚未实施。

**目标**：共用现有 Agent 执行底座，提供“短剧”和“营销广告”两种可持久续做的创作场景，使流程、默认技能、项目约束和交付物具有明确边界。

**架构**：场景配置决定默认行为；工作流状态机管理阶段、产物和确认；统一 Agent 在当前授权范围内选择工具。模型、任务提交、画布、归档和续做沿用现有实现，逐步抽出页面中的编排职责。

**技术基础**：现有 Next.js / React / TypeScript、Zustand、Go API、MySQL。第一期使用代码内可校验的类型化配置，不增加通用 DAG 引擎、配置脚本执行器或第三方编排依赖。

编写日期：2026-12-25。审阅基线：源码 2026.12.25.6，提交 ef11c2c16b404bf12011d6292e9bd75d680e3d98。仅根据本地源码审阅，不代表真实模型或新流程已验收。本次不部署、不改变业务行为。

## 1. 产品边界和关键决定

- 新增短剧、营销广告两个专门入口，仍保留现有“创作首页”和通用画布能力。
- 创作场景 scene 与模型运行方式 provider 分开。现有 api / codex / dsh 继续表示执行方式，不用于表示短剧或营销。
- “作品展示／继续创作”只是首页布局，与场景选择独立保存，不能切换布局就改变场景。
- 一个画布先对应一个项目工作区，不在本次引入跨画布项目管理、独立向量记忆库或团队系统。
- 同一画布可有短剧、营销两个工作流实例，节点和资产可共享；每个会话绑定一个流程实例。已有会话不原地偷偷换场景。
- Skill 是方法和操作说明，工具负责执行，模型负责生成。视频供应商和模型名称不写死到某个场景。
- 默认分阶段交付；用户明确授权整集或全流程时记住授权范围，不在每个阶段重复询问。
- 固定依赖与确认由代码校验，创意、镜头和局部制作由 Agent 自主完成。

## 2. 当前代码事实及重构缺口

下表路径均相对 source/web/src，API 路径单独注明。

| 现有位置 | 已有能力 | 需要改变的地方 |
| --- | --- | --- |
| app/(user)/page.tsx | 新建画布，交接 pendingAgentRequest、素材、选中 Skill、agentConfig；商品短片等快捷任务 | 快捷文字不等于场景；增加持久 sceneId 和流程绑定 |
| components/layout/studio-workspace.tsx | 双布局、最近画布摘要和侧栏偏好 | 加独立场景入口，不能借用布局字段 |
| app/(user)/canvas/components/canvas-script-generator-modal.tsx | story / advertising 两套题材各8种；品牌、卖点、目标、人群、CTA、集数等设定；编译任务指令 | 设定目前主要编译进提示词；抽出设定 schema、题材目录和编译器，保存结构化 brief |
| app/(user)/canvas/agent/canvas-agent-stage-flow.ts | 默认阶段、按需读 Skill、整集授权与阶段停顿规则 | 主要是提示词约定及请求识别，需要代码层阶段转移校验 |
| app/(user)/canvas/agent/canvas-agent-method-routing.ts | 通过当前请求、阶段和选中节点选择方法，包含 ad 判断 | 场景是持久上下文；显式请求优先，避免“继续”时丢失广告身份 |
| app/(user)/canvas/agent/canvas-agent-builtin-skills.ts | 内置 script、image、audio、video、workflow 等；method-ad 已注册 | 复用内置ID；增加场景推荐与阶段读取清单，避免再造技能仓库 |
| app/(user)/canvas/agent/canvas-agent-runtime.ts | 统一模型请求、动态上下文、工具循环、预算、压缩、归档、checkpoint | 注入场景契约及流程读写接口，避免复制两份 runtime |
| app/(user)/canvas/components/canvas-assistant-panel.tsx | API模型选择、执行方式、Skill、执行回执与会话checkpoint | 抽取场景适配和运行协调层，分阶段减小组件职责 |
| app/(user)/canvas/agent/canvas-agent-production-index.ts | scope、剧本版本、节点引用、审核状态及revision | 作为产物索引复用；工作流引用它，不再另存一份权威节点审核状态 |
| app/(user)/canvas/types.ts | CanvasAgentState、productionProgress、CanvasAssistantSession、activeSkills、contextCheckpoint | 增加场景/工作流绑定；不把新状态塞进 brief 字符串或聊天摘要 |
| app/(user)/canvas/agent/canvas-agent-capabilities.ts | 当前账号可见模型/媒体工作流目录与可调用性 | 场景只给能力偏好，不绕过账号可见性与现有渠道校验 |
| app/(user)/canvas/stores/use-canvas-store.ts | 账号隔离、摘要/完整数据、乐观保存、本机恢复、编辑权 | 完整项目增量保存流程；摘要不执行、不迁移、不挂载编辑器 |
| source/api/model/canvas_project.go | ProjectData longtext、服务端revision与历史快照 | 可承载增量JSON，但必须核查API反序列化、规范化、导入导出是否保留新字段 |

现状结论：已有统一底座、方法库和部分创作流程，适合渐进重构。当前没有在上述类型中发现统一的 sceneId + workflowInstanceId 持久契约；不能把现有 phase 当成完整工作流引擎。

## 3. 分层设计

```mermaid
flowchart TD
  UI[短剧 / 营销广告入口与编辑器] --> Session[会话绑定与场景配置]
  Session --> Flow[流程状态机 / 授权 / 产物验证]
  Flow --> Runtime[统一 Agent Runtime]
  Runtime --> Skills[阶段相关 Skill 按需读取]
  Runtime --> Tools[现有工具分发与执行适配]
  Tools --> Canvas[画布节点 / 制作索引 / 任务回执]
  Tools --> Models[现有模型渠道与能力目录]
  Canvas --> Store[画布持久化 / revision / 本机恢复]
  Flow --> Store
```

场景配置是可版本化数据，只有允许的枚举和工具组引用，不执行任意JSON代码。第一期固定两种模板，代码评审后发布；后台编辑模板和任意DAG设计器属于后续独立需求。

## 4. 两个场景的实际流程

| 环节 | 短剧 | 营销广告 |
| --- | --- | --- |
| 需求 | 题材、故事/原文来源、角色、集数、本集范围、风格 | 品牌/商品、受众、目标、渠道、已确认卖点、时长、画幅、CTA |
| 创意 | 梗概、人物关系、分集方向 | 创意方向、开场钩子、卖点证据和品牌落点 |
| 剧本 | 分集剧本及采用版本 | 广告脚本，旁白/字幕/品牌信息与时间分配 |
| 分镜 | 镜头表、空间轴线、角色与剧情连续性 | 钩子、痛点/场景、商品演示、证据、CTA镜头及产品露出 |
| 参考资产 | 角色/场景/道具参考 | 商品实拍/包装/Logo、品牌视觉、角色/场景；用户标识优先复用 |
| 媒体 | 镜头视频、对白、配音 | 视频、旁白、产品图和必要字幕；不编造产品参数与效果证据 |
| 合成检查 | 连续性、对白、时长、画幅、镜头缺口 | 商品一致性、卖点与素材对应、价格/活动有效信息、CTA、时长、画幅 |

标准阶段键：brief → concept → script → storyboard → references → media → composition → review。音频与视频作为media阶段工作项，不要求串行互等。纯剧本任务在script交付即完成本次任务，不强行跑完整流程。

营销第一期只做广告创作和交付检查；广告投放、真实转化率预测、自动爬取竞品、营销报表不在范围内。短剧第一期复用分集索引；不增加互动分支剧情。

## 5. 数据契约（新增字段均为设计）

建议新增 agent/scenes/types.ts，不立即大改通用 types.ts：

```ts
type SceneId = "drama" | "marketing";
type WorkflowStage = "brief" | "concept" | "script" | "storyboard"
  | "references" | "media" | "composition" | "review";
type WorkflowStatus = "draft" | "running" | "awaiting_review"
  | "blocked" | "paused" | "completed" | "failed";

type SceneBinding = {
  sceneId: SceneId;
  templateId: string;
  templateVersion: number;
  workflowInstanceId: string;
};
```

完整CanvasProject新增可选 creativeWorkspace：schemaVersion、defaultSceneId、workflows映射。工作流保存binding、结构化brief、stage、status、workflowRevision、产物索引引用、授权、待确认决策、模型偏好与技能覆盖。流程的事实信息与用户聊天压缩摘要分开。

CanvasAssistantSession新增可选 sceneBinding；CanvasPendingAgentRequest新增可选sceneId/结构化brief及模板版本。会话的provider仍是api/codex/dsh。runtime的CanvasAgentState.phase保留适配映射，逐步迁移，不能一次重命名所有阶段。

### 权威来源

- 工作流保存当前阶段、目标范围、决策与引用，不复制正文。
- 制作索引保存采用剧本版本、scope和审核，节点保存正文，任务API保存真实媒体状态。
- productionProgress继续承担现有按集台账。第一期用适配器读取它；营销使用campaign/variant等scope，不虚构“第1集”作为长期schema。
- taskId/operationKey仅建立引用；媒体是否成功必须依据工具/任务回执，不能根据对话文字推断。
- 默认一条会话控制一个工作流，允许多个会话阅读；写入争用受当前画布编辑权和revision约束。

### 决策和授权

Decision保存decisionId、instanceId、stage、选项稳定ID及完整含义、sourceMessageId、status、selectedOptionId和产物revision。用户答“1”时只能绑定最近仍有效且属于当前流程的待答选项；有多个候选时询问，不能猜。

Authorization保存来源消息、适用scope/阶段/节点、是否包含媒体提交、允许的完成范围和撤销状态。默认“继续”推进一个阶段；“做完第3集”按已有语义完成该集，不重复确认。生成结果审核与用户事先授权不同，不能把预授权当作结果已批准。

产物修改导致旧审核失效：以nodeId + 内容指纹/索引版本校验，下游标为stale并说明影响。禁止因为标题相同就复用过期视频。

## 6. 状态机和执行门禁

1. resolveScene：从会话绑定、显式入口、已有项目默认值解析，旧项目无值时维持通用行为。
2. resolveScope：识别本次是问答、局部修改、阶段制作还是已授权全流程；先复用现有请求路由。
3. buildStageContract：提供当前目标、输入引用、可交付物、允许工具、推荐技能和授权范围。
4. beforeAction：所有写节点、生成媒体和更新审核动作进入统一守卫；校验当前实例、阶段依赖、节点引用、权限和授权。
5. 执行现有工具，保留原始结构化回执；工作流只接受已验证事件。
6. reduceWorkflow：纯函数归并产物、确认、任务状态事件，产生下一状态和待保存变更。
7. 通过现有完整画布保存路径持久化；关键写入失败时不宣称阶段完成，不继续依赖该写入的媒体提交。

Agent可以提出进入下一阶段，不能自行写“用户已确认”。新增提案动作与用户确认事件分别处理；状态机拒绝无来源确认及越阶段调用。前端守卫是执行约束，不能替代后端任务API已有的身份与权限校验。

## 7. Skill 编排

| 场景/阶段 | 默认方法候选 |
| --- | --- |
| 短剧剧本 | canvas-builtin-script、canvas-builtin-method-script |
| 营销创意/脚本 | canvas-builtin-method-ad、canvas-builtin-script |
| 两场景分镜 | canvas-builtin-method-storyboard、canvas-builtin-method-camera；有图像分镜需求时再读image-storyboard |
| 参考资产 | image-character-sheet / image-scene-design / image按实际需要读取 |
| 媒体 | video-single-shot / video-multi-shot / audio等按具体任务读取 |

以上ID按现有内置注册规则列出；实施时增加目录存在性校验。平台后台system和用户user技能继续走现有provider，不通过中文名称猜ID。

配置区分推荐、用户选中、已读取三种状态。默认只发简短目录，正文按需读取。用户可以增删推荐技能，删除偏好按流程实例保存；安全边界、协议说明和授权约束属于底座规则，不能作为可删除Skill。默认合并按source+id去重，沿用现有数量/预算限制，超限提示取舍而非静默截掉用户选项。

## 8. 上下文与模型路由

- 构建顺序：底座协议 → 场景简述 → 当前阶段契约 → 项目事实和有效决策 → 当前相关节点投影 → 历史摘要及近期原文 → 本轮输入与工具结果。实际消息顺序继续服从工具协议配对约束。
- 保留现有最多6轮、token预算、工具结果压缩、选择关系保护及归档规则；场景切换不清空历史、不重新塞入所有节点。
- brief、阶段、批准版本和待答选项作为结构化锚点独立读取；“1/2”关系同时受已有历史保护与新决策ID绑定约束。
- 模型优先级：用户本轮显式选择 → 当前画布/流程覆盖 → 用户或管理员现有全局默认。场景仅筛选能力匹配和可见候选，不能私自覆盖用户选择。
- 文本/图像/视频/音频各走现有调用适配，不把文本模型自动当视频模型。不可用时返回具体阶段、节点、错误码和原因。
- submitted=false表示未提交；submitted=null先查原任务；任何场景不得把未知提交状态压成未提交后重发。

## 9. UI和会话行为

- 左侧新增短剧、营销广告入口；首页输入区显示场景切换，布局切换继续独立存在。
- 场景切换保留每场景输入草稿、附件和手选技能；不发请求、不生成画布、不启动模型。发送时才创建或绑定流程。
- 已有会话运行中切换场景，只切界面或等待停止，不能修改正在执行的工作流；同画布换场景开启新会话并引用共享资源。
- 编辑器显示阶段条、当前交付物、修改/确认/继续；局部修改不强制从第一步重跑。
- 一份短剧做宣传片：新建营销流程，显式选择引用哪些短剧人物、镜头或成片，商品/品牌约束另填，旧剧集进度保留。
- 模板演示必须标为示例，不能以静态卡片冒充真实项目或正在执行的任务。

## 10. 模块重构清单

以下新增文件均相对app/(user)/canvas/agent；文件名是建议实施目标。

| 文件 | 职责 |
| --- | --- |
| scenes/types.ts | 场景、brief、binding、事件和阶段契约 |
| scenes/registry.ts | 两场景注册、模板版本和校验 |
| scenes/drama.ts / marketing.ts | 阶段配置、字段要求、技能推荐、交付校验声明 |
| workflow/state-machine.ts | 纯状态转移及失效传播 |
| workflow/action-guard.ts | 统一动作门禁与结构化失败 |
| workflow/artifact-adapter.ts | 制作索引、节点、媒体台账的引用映射 |
| workflow/session-binding.ts | 旧会话兼容、实例绑定及场景切换 |
| workflow/stage-context.ts | 有预算的阶段锚点与Skill候选 |
| workflow/persistence.ts | 对接已有画布保存，拒绝摘要写回及版本冲突 |

修改page.tsx和studio-workspace.tsx负责入口；script-generator-modal.tsx抽离目录和设定编译器；canvas-assistant-panel.tsx抽出运行协调hook；runtime.ts只接收契约并调用统一guard。canvas-client-page.tsx只保留画布执行适配，先提取流程相关职责，不同时重写几千行媒体逻辑。

API第一期原则上无需新表；实施前必须验证handler/service对新字段的往返保留。若有字段白名单则显式增加，不能直接认定longtext自动兼容。摘要如需显示sceneId，只增加小字段投影，不能返回workflows全文。服务端独立调度、浏览器关闭后持续执行、跨设备严格幂等属于后续工程，不能把前端状态机包装成已支持无人值守。

## 11. 兼容、恢复和发布

- schema字段全部可选，旧画布、旧导出包、旧会话仍打开通用Agent；不按标题或关键词批量迁移用户项目。
- 用户首次显式选择场景时才创建流程；绑定前展示将复用的节点，未批准内容保持候选。
- 新实例固定templateId/version，发布新版不改变运行中的实例。模板迁移由显式版本迁移函数处理，保留旧实例可读性。
- 第一阶段先验证旧API是否完整保留未知字段；不兼容的降级客户端禁止写回带新schema的完整项目，避免悄悄丢流程状态。
- 用现有revision与编辑权处理并发。相同动作operationKey包含instance、stage、产物版本、节点和操作类型；重试查找既有任务，仍复用后端原有幂等能力。
- 本地离线只记录草稿和待保存状态；授权、阶段依赖、关键产物未确认保存时不继续提交依赖任务。恢复后先核对服务器revision和任务，再继续。
- 开发开关控制场景入口；关闭入口仍保留已有场景数据的读取与恢复能力。回滚代码前确认字段保留与运行中任务，不回滚或清空用户画布数据。
- 先部署7400/7401所需组件，API是否更新由实际差异决定；7200必须另获明确发布指令，按累计差异发布。不备份测试库，不重启共享GPU服务。

## 12. 实施计划与验收

每个任务按“补失败用例 → 最小实现 → 定向验证 → 留存版本”的顺序执行。

- [ ] P0 基线与数据契约。新增scenes/types、registry及schema校验；先验证项目保存、导出导入、复制、离线恢复、旧API往返。验收旧项目行为不变，新字段不丢，摘要永不成为可执行项目。
- [ ] P1 两场景入口。新建场景页面/输入切换与草稿隔离，pending请求、会话、项目绑定贯通。验收刷新/返回/换布局/换账号均不串场景，切换不触发生成。
- [ ] P2 配置化方法。抽出剧情和广告目录、brief编译器及Skill合并器；广告追问不依赖每轮关键词。验收“营销→选1→继续”仍使用正确品牌与创意，用户删除默认技能后不会下轮重新加回。
- [ ] P3 阶段状态机。新增state-machine、guard与产物适配，接现有审核工具。验收未批准脚本不能越阶段提交媒体；明确整集授权可连续执行；局部修订正确使下游失效。
- [ ] P4 执行协调。API runtime接入统一契约；codex/dsh分别接适配并测试。若任一provider尚不能执行相同门禁，其专用场景入口明确禁用，不静默退回无约束执行。
- [ ] P5 持久恢复。流程checkpoint与画布保存协调；覆盖刷新、双标签、编辑权丢失、401、断网、已提交但回执丢失。验收不会重复生成或误报完成。
- [ ] P6 7400灰度。跑现有runtime/memory/session/production-index/capabilities/Store测试，再做两场景端到端验收。真实调用按任务授权执行并单独记录成本和提交状态，不把模拟结果称作真实出片。

核心场景验收：

1. 短剧：导入剧本→确认采用版本→制作指定一集→完成镜头/参考/视频→刷新续做；不重复建节点和任务。
2. 营销：输入商品卖点→生成两方向→答1→只写对应脚本→修改后确认→分镜/参考/媒体；CTA与商品保持一致。
3. 跨场景：同画布为短剧做宣传广告，新流程复用已选人物，短剧会话、批准版本和任务不被改写。
4. 失败：缺模型、缺素材、引用删除、额度不足、网络中断、提交状态未知时返回具体原因和实际状态；恢复后先查询。
5. 性能：画布列表和最近项目仅读摘要，初次进入编辑器等完整数据，首页不新增完整资产或日志扫描；首屏不依赖Skill全文或工作流全集请求。

## 13. 本次交付与后续界限

本次仅交付代码事实分析、架构决定和实施计划，没有新增场景运行能力。建议按P0至P6递进实现，每步可单独复核。第一期完成两场景后，再评估后台模板管理、复杂DAG、多广告版本批量实验、跨画布项目空间与服务端调度。
