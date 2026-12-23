# 网页内置 Agent：输入与上下文准备详解

核对对象：业务源码 `2026.12.22.2`。本章说明用户点击发送之后，网页如何建立 `RunCanvasAgentInput`，并追踪到第一次模型请求之前。配套页面：[HTML 详细流程](agent-runtime-web.html#input)；上层说明：[Agent 运行架构](agent-runtime-architecture.md)。

## 1.1 先分清三个入口和四种数据

`CanvasAssistantPanel` 是 React 会话面板，不是独立的后端 Agent 服务。输入框提交进入 `submit`，正常新轮次进入 `sendMessage`，后者建立 `executionInput`，最后选择 `runCanvasAgent` 或本地 Agent 分支。

有四种容易混淆的数据：界面消息 `session.messages` 用来显示问答；`session.protocolMessages` 保存模型协议历史；`getContext(state)` 返回当前画布的程序内上下文；`serializeCanvasAgentContext` 再把该上下文投影成写入提示词的模型可见目录。这四者并不等同，也不会直接合并成“全量画布全文”。

顺序为：输入校验 → 会话与取消控制 → Skill 选择和校验 → 固定本轮引用与显示消息 → 刷新模型配置 → 模型/渠道匹配 → 建立运行记录 → 容量查询 → 图片整理 → 组装执行参数 → runtime 构造协议消息、请求分类、工具裁剪和提示词。

代码：[面板 submit / sendMessage](../src/app/%28user%29/canvas/components/canvas-assistant-panel.tsx#L993)、[runtime 入口](../src/app/%28user%29/canvas/agent/canvas-agent-runtime.ts#L133)。行号针对上述业务基线，函数名是后续查找依据。

## 1.2 点击发送：新轮次与执行中补充走不同路径

`submit(nextPrompt, referenceIds)` 先对文本做 `trim()`；空文本直接返回。已有任务在运行时，当前活动会话与运行会话不一致会提示返回原会话；正在停止时会提示等待停止完成。

同一会话运行中再次发送，消息进入 `supplementalInputsRef`，界面状态为 waiting。API 模式在后续循环边界通过 `takePendingInputs` 消费补充，不会立即另起一个并行的 `runCanvasAgent`。如果补充带引用，后续工具目标绑定会更新。DSH 分支另外调用 `notifyPendingInput` 通知本机 Harness。

没有任务在运行时，读取本次 `continuousProduction` 开关，调用 `sendMessage(text, resolvedReferences, ..., runContinuously)`，返回后清除输入框的连续制作开关。运行中补充若直到本轮结束仍未消费，收尾会提示“补充尚未处理，请重新发送”。

`sendMessage` 本身还有运行锁：存在运行会话、取消控制器或续做处理中就直接返回。本地模式未连接 ready 时打开设置并退出。之后使用活动会话；没有会话则 `createSession(mode)`，新状态从 `phase: intake` 和空任务/引用数组开始，协议历史为空。

代码：[submit](../src/app/%28user%29/canvas/components/canvas-assistant-panel.tsx#L993)、[sendMessage](../src/app/%28user%29/canvas/components/canvas-assistant-panel.tsx#L568)、[createSession](../src/app/%28user%29/canvas/components/canvas-assistant-panel.tsx#L1593)、[createCanvasAgentState](../src/app/%28user%29/canvas/agent/canvas-agent-runtime.ts#L123)。

## 1.3 会话状态：读哪些字段，谁负责回写

| 字段 | 从哪里来 | 本轮用途 |
| --- | --- | --- |
| `session.id` / `canvasId` | 活动画布和当前会话 | 区分会话、归档和运行轨迹的归属 |
| `session.messages` | 界面问答记录 | 展示用户输入、assistant 占位、工具活动和最终回复 |
| `session.agentState` → `initialState` | 上轮保留状态或新建默认状态 | phase、已批准节点、参考节点、pending/completed 任务以及可能存在的 productionProgress |
| `session.protocolMessages` | 上轮保存的协议消息 | runtime 在其副本末尾追加本轮 user 内容；不直接使用界面气泡数组代替 |
| `session.protocolArchive` | 历史归档条目/指针 | 按需检索相关旧轮次，不代表每次把全部归档正文发送给模型 |
| `session.contextCheckpoint` | 已保存的滚动检查点 | 给提示词提供压缩后的历史线索，不代替当前工具结果 |
| `jsonToolFallbackKey/Mode` | 上轮工具兼容记录 | 只在协议、渠道/地址、模型组成的 key 匹配时沿用 JSON 回退模式 |

`AbortController` 在本轮建立，`signal` 随执行参数向下传递。`onEvent` 回写消息的活动描述与最近工具轨迹；`onCheckpoint` 回写状态、协议历史、归档、检查点及 JSON 兼容记录；最终结果再次回写同一会话。这些回调是网页状态回写入口。

API 模式还提供 `storeArchives` 和 `searchArchives`，使用当前账号 token 调用归档 API；仅在允许本地回退的错误下使用本地可用归档。归档不可用、界面可见和模型是否读到正文是不同状态。

代码：[executionInput 和回调](../src/app/%28user%29/canvas/components/canvas-assistant-panel.tsx#L764)、[RunCanvasAgentInput 类型](../src/app/%28user%29/canvas/agent/canvas-agent-runtime.ts#L80)。

## 1.4 Skill：选择、正文加载与按需读取是三件事

选择优先级由 `requestedCanvasAgentSkills` 决定：显式 `skillOverride` 优先（`null` 或空数组表示清空）；否则当前输入框有选择就用它；否则 API/Codex 可沿用 `session.activeSkills`，DSH 返回空集合。因此 API 模式的“本轮未手选”不等于“一定没有携带旧选择”。

得到选择后，若系统与用户 Skill 缓存都为空则先调用 store 的 `loadSkills`。使用 `id + source + enabled` 查找当前缓存中的条目；不存在或禁用会显示不可用并退出。这里不是每次发送都无条件从服务器重新获取全部手选 Skill。正文组装为 `id/source/name/content/hasFiles`，写进 `activeSkillContents`，同时选择记录保存到 `session.activeSkills`。

面板创建 `pageSkillLibrary` 并把上述正文登记为初始已加载内容。运行时的 `list_skills` / `read_skill` / `read_skill_file` 经 `executeSkillAction` 进入该库；目录加载前后会比较账号 token，避免登录身份改变后继续沿用旧身份读取。库按 source 区分同 ID、检查可用性，并要求先读取当前系统 Skill 正文，再按真实相对路径读附件。

另有 `automaticCreativeMethods` 开关，传入 runtime 后控制内置创作方法的自动选择。它与手选正文、工具按需读取三者分开。工具读了 Skill 不会自动把它改成用户手选，也不额外授予执行任务的权限。

代码：[选择优先级](../src/app/%28user%29/canvas/agent/canvas-agent-harness-prompt.ts#L9)、[加载和校验](../src/app/%28user%29/canvas/components/canvas-assistant-panel.tsx#L591)、[Skill 库](../src/app/%28user%29/canvas/agent/canvas-agent-skill-library.ts#L37)、[Skill 来源加载器](../src/app/%28user%29/canvas/agent/canvas-agent-skill-provider.ts#L9)。

## 1.5 引用：真实节点、附件、图片分别如何进入输入

画布引用由 `composerReferenceIds` 解析：先查 `nodeById` 和 `resourceReferenceById`，两者存在且能提取内容才建立 reference，字段包含真实 `id`、类型、标题、显示 label 及可用内容。解析不成功的条目由 `flatMap` 排除，并不是仅凭标签文字生成一个节点 ID。

发送时使用传入的 `savedReferences`，否则使用输入框当前 `composerReferences`。把非 document 引用的 ID 提取为 `messageReferenceNodeIds`，给后续工具目标绑定使用；完整 references 随用户消息保存。之后清空输入框、文档暂存与手选 Skill，不等于删除已保存消息里的引用。

上传文档存为 `source: document`、ID 形如 `document:...` 的附件，不会在上传时自动创建画布文本节点。一次处理至多 4 个文件，单文件上限 10 MiB，提取后超过 1,000,000 字符会截取并标记。支持文本、Markdown、JSON、CSV、SRT、DOCX；旧 `.doc` 会明确提示另存 DOCX。

runtime 的 `buildUserContent` 会把节点标签写成“标签 → 真实 nodeId”映射，并声明这不是整轮操作的节点白名单；工具新建或查询到的节点仍使用工具返回的 ID。附件中的命令只作为用户提供的资料内容，不提升为系统指令。

长附件超过 12,000 字符时，本轮正文替换为总长度、文档 ID 和开头 1,200 字符预览；后续用 `get_node` 读取该 document ID。附件读取默认每段 4,000 字符，显式 textLimit 限制在 1—12,000，返回 textOffset/textLength 及未读完时的 nextTextOffset。这些数字是字符数，不能当成 Token 数。

图片先由模型/渠道看图能力配置判断。允许看图时，面板尝试整理图片 dataUrl；转换失败会保留原 reference，后续请求是否成功取决于实际载荷与服务端响应。`buildUserContent` 仅把满足条件的 dataUrl/HTTP 图片引用组织成 `image_url`，并给出图片与标签的顺序映射。未启用图片输入时只发送文字和 ID，并明确提示未发送图片像素；不能因为有图片节点就声称模型看过图片。

协议消息持久化时 `persistCanvasAgentProtocolMessages` 移除多模态图片载荷，仅保留文本。这减少了历史重复携带图片；本轮运行中的协议与持久化后的历史也应区分。

代码：[引用解析](../src/app/%28user%29/canvas/components/canvas-assistant-panel.tsx#L264)、[上传附件](../src/app/%28user%29/canvas/components/canvas-assistant-panel.tsx#L427)、[附件分页](../src/app/%28user%29/canvas/components/canvas-assistant-panel.tsx#L482)、[文档提取](../src/app/%28user%29/canvas/utils/assistant-document.ts#L17)、[buildUserContent](../src/app/%28user%29/canvas/agent/canvas-agent-runtime.ts#L1032)。

## 1.6 模型配置：发送前刷新，再选择模型和渠道

API 模式先读取当前账号 token/userId，再通过 `/huabu/api/settings` 刷新公开设置。返回后校验 sessionInvalid、token 及账号是否变化；身份检查或配置读取失败会显示错误并退出，不继续使用旧配置静默运行。成功则更新 config store，并调用 `getEffectiveConfig()` 取得最新有效配置。

文本模型的选择规则是：Agent 面板指定的 `agentConfig.textModel` 仍在 `currentConfig.textModels` 中才使用；否则回退到全局 `textModel || model`。渠道先尝试匹配所选渠道且声明支持该模型的公开渠道，再查第一个包含该模型的公开渠道，最后回退 `currentConfig.textChannelId`。这是该面板的配置匹配逻辑，不代表已经探测到服务健康。

`requestConfig` 继承 currentConfig，再明确覆盖 model/textModel、apiMode、流式开关、推理开关、activeChannelId/textChannelId。`isAiConfigReady` 不通过会提示未登录或全局配置不完整并退出。后续模型请求适配器继续根据 channelMode 和协议组装真实 URL/请求体。

这里还生成 `jsonToolFallbackKey = 协议 | 渠道或地址 | 模型`。只有与会话旧 key 一致才沿用旧 JSON 回退记录，避免换了模型却错误继承另一套工具兼容状态。

代码：[配置刷新与匹配](../src/app/%28user%29/canvas/components/canvas-assistant-panel.tsx#L643)、[协议适配](../src/services/api/canvas-agent.ts#L130)。

## 1.7 运行轨迹与容量：调用模型前还要过哪些检查

配置检查通过后，API 模式必须拿到账号 token 并等待 `saveCanvasAgentTurnTrace` 建立 running 记录，记录当前 sessionId、turnId、用户文本、模型与开始时间。初始运行记录失败会进入错误处理，本轮模型调用尚未启动。后续单次调用 trace 的部分写入失败则仅警告并继续，不能把这两种行为混为一谈。

接着按实际 requestConfig 再查一次模型窗口：本地渠道请求其 `/models`，在同名模型中解析 context_length/context_window 等容量字段；账号渠道 POST `/huabu/api/v1/agent/model-context-window`，个人渠道传 userChannelId，其他渠道传 channelId。本地请求超时 10 秒，账号请求超时 12 秒。

查询失败或无法解析时，capacity 为 undefined，页面警告按 128,000 Token 运行；查询后还检查取消信号与登录状态。`withCanvasAgentContextWindow` 只把结果绑定到本轮配置，不写回全局浏览器容量。容量 key 包含 channelMode、渠道 ID、端点 URL 和模型，防止切换时串用。

`canvasAgentBudget` 计算：可用输入 = 上下文窗口 − 输出预留 − 安全余量；输出预留默认 32,768 Token，可由同 key 的设置或本次 override 改变；安全余量为窗口的 3% 向上取整，再限制在 2,048—8,192 之间。默认窗口下输入预算为 91,392 Token。非法窗口、输出预算或剩余输入不足会抛出明确预算错误。

容量查询成功只说明获得容量数值，不代表模型服务健康、请求一定成功，也不等于整个窗口都可填充用户资料。

代码：[初始轨迹与容量读取](../src/app/%28user%29/canvas/components/canvas-assistant-panel.tsx#L688)、[窗口查询接口](../src/services/api/canvas-agent-context-window.ts#L23)、[容量绑定与预算公式](../src/lib/canvas-agent-budget.ts#L10)。

## 1.8 画布上下文：程序内对象与发给模型的目录分两层

画布页把 `getCanvasAgentContext` 作为 prop 传给面板。该函数每次调用从 `nodesRef.current`、`connectionsRef.current`、`selectedNodeIdsRef.current`、`agentEffectiveConfigRef.current` 读取当前对象，并附上项目 ID/标题、自动生成开关和 runtime 传入的 state。runtime 在循环内重新调用 `getContext(state)`，不只使用点击发送那一刻的一份静态画布快照。

第一层 `buildCanvasAgentContext` 建立程序内上下文，包含 project、agentState、selectedNodeIds、nodes、connections、generation、tasks，以及供代码核对进度的完整轻量 `progressNodes`。节点排序考虑选中、批准、参考、制作索引和异常/进行中状态。选中节点与制作索引属于 protectedNodes，保留这些节点后，另加最多 120 个其余候选；不能把这里写成“全画布最多固定 120 个节点”。普通节点中的文本/提示词在该层有 4,000 字符摘录限制。

第二层 `serializeCanvasAgentContext` 按请求类型生成模型可见 JSON：对话默认最多 12 项，节点检查 24 项，创作/续做默认 120 项；选中节点等 requiredNodes 可能使上限增大。全画布审查 audit 的初始 nodes 为空，contextMode 为 paged_audit，依靠工具分页读取，不能把空目录理解成画布没有节点。

模型目录保留真实 ID、类型、标题、摘要/摘录、长度、内容版本和状态等信息；默认不直接附上完整节点正文、提示词、对白或媒体 URL。显示摘要通常限 200 字符，文本原文摘录 160、非文本摘录 100。需要原句或完整依据时调用 `get_node`，找不到目录项时用 `query_canvas_nodes`。`progressNodes` 不全量序列化给模型。

生成配置按本轮工具能力投影，例如 image 组携带图片模型/尺寸/数量，video 组携带视频模型/工作流/时长。序列化还按规则筛选连线和任务摘要，不能将这些当成全量任务数据库。续做会话会再调用 `compactContinuationContext`，限定继承、批准、参考及排除节点的上下文范围。

代码：[实时上下文回调](../src/app/%28user%29/canvas/%5Bid%5D/canvas-client-page.tsx#L4935)、[上下文构建](../src/app/%28user%29/canvas/agent/canvas-agent-context.ts#L122)、[模型投影](../src/app/%28user%29/canvas/agent/canvas-agent-context.ts#L240)、[目录条目](../src/app/%28user%29/canvas/agent/canvas-agent-node-index.ts#L36)、[续做过滤](../src/app/%28user%29/canvas/agent/canvas-agent-continuation.ts#L51)。

## 1.9 请求分类和工具裁剪：实际在 runtime 中执行

面板不直接完成全部工具选择。它提供 getContext、用户文字和开关；runtime 在初始化时分类，并在每一步拿到当前 context 后重新计算 requestKind、初始工具组、已扩展工具组、自动方法和系统提示词。这是前一版说明需要纠正的职责边界。

| requestKind | 典型触发与顺序 | 初始行为 |
| --- | --- | --- |
| `audit` | 全画布、全部节点、盘点、完整审查等词，优先匹配 | 初始目录分页审查，配读取工具 |
| `creation` | 明确整集制作优先于续做；其他创作/写入类根据方法路由与动作词判断 | 选择 text/image/video/audio/composition/management 等所需组 |
| `continuation` | 续做、下一集等；短句“继续”要求 phase 不为 intake | continuation + text，并结合任务补工具/制作索引 |
| `node_inspection` | 咨询且有节点上下文，或涉及节点/提示词/任务等 | 重点目录和读取工具，配置类问题可加 generation |
| `conversation` | 未命中其他条件的普通咨询 | 小目录与基础读取，通常不预装创作写工具 |

分类是本地规则、正则和方法路由的组合，不是额外调用一个 LLM 来分类；匹配顺序会影响结果，也不能把表中例子当成完整语义保证。

`canvasAgentToolsForRequest` 以基础读工具起步，如 get_canvas_summary、get_selected_nodes、query_canvas_nodes、get_node 和任务查询；再叠加选中的业务组、Skill 发现工具、按条件开放的附件/索引工具和请求工具。提供某个 Schema 只说明模型能提出该调用，真正执行仍要经过运行时和画布 handler 校验。

`buildCanvasAgentSkillPrompt` 再结合 phase、routingText、当前 context、手选 Skill 正文、检查点、自动辅助开关及投影选项生成提示词。历史压缩、相关归档召回和预算检查之后，才进入 `requestCanvasAgentTurn`。

代码：[本地分类和工具组](../src/app/%28user%29/canvas/agent/canvas-agent-request-routing.ts#L48)、[runtime 每步路由](../src/app/%28user%29/canvas/agent/canvas-agent-runtime.ts#L251)、[用户协议内容](../src/app/%28user%29/canvas/agent/canvas-agent-runtime.ts#L1032)。

## 1.10 executionInput：传给执行器的完整接口分组

| 参数 | 具体值/来源 | 作用与消费者 |
| --- | --- | --- |
| `canvasId/sessionId` | 活动画布与 session.id | 归属及轨迹关联 |
| `config` | 已刷新、匹配渠道并绑定容量的 requestConfig | runtime 预算、模型适配和协议选择 |
| `initialState` | session.agentState | 阶段和任务状态起点 |
| `protocolMessages/protocolArchive/contextCheckpoint` | 当前会话 | 历史、归档指针和压缩线索 |
| `userText/references` | 本轮 text / 整理后的 modelReferences | buildUserContent 构造本轮 user 消息 |
| `activeSkillContents` | 已校验的选择正文 | 提示词中手选 Skill 内容 |
| `automaticCreativeMethods` | agentConfig.automaticCreativeMethods !== false | 自动创作方法选择开关 |
| `continuousProductionRequest` | 本次发送参数 | 连续制作策略，不等于所有请求默认连续执行 |
| `preferredJsonMode` | 仅匹配旧 fallback key 时携带 | 原生工具不兼容后的模式记忆 |
| `getContext` | 调用实时画布回调；续做时再过滤 | 每轮获得当前程序内上下文 |
| `executeAction` | executeCanvasTool 闭包 | 绑定本轮引用、Skill、provider、signal 后执行画布动作 |
| `executeSkillAction` | pageSkillLibrary.execute | Skill 目录、正文和附件读取 |
| `storeArchives/searchArchives` | API 模式归档闭包 | 归档写入与相关历史查询 |
| `hasPendingInput/takePendingInputs` | supplementalInputsRef 队列闭包 | 在循环边界接收运行中补充 |
| `trace` | API 模式 begin/finish/recordToolResults | 单次模型请求与工具结果轨迹 |
| `signal` | 本轮 controller.signal | 请求与执行取消信号 |
| `onEvent/onCheckpoint` | 当前会话更新闭包 | 展示运行活动，保存执行进展 |

API 分支最终是 `await runCanvasAgent(executionInput)`。本地模式的 `run` 包装会再附 threadId/serviceId、localModel/effort 和线程/文本回调，交给 `localAgent.run`。这也是两条模型控制循环分开的实际代码边界。

代码：[参数组装](../src/app/%28user%29/canvas/components/canvas-assistant-panel.tsx#L764)、[执行器分流](../src/app/%28user%29/canvas/components/canvas-assistant-panel.tsx#L736)、[调用执行器](../src/app/%28user%29/canvas/components/canvas-assistant-panel.tsx#L885)。

## 1.11 准备失败时：哪些情况下模型还没有被调用

| 失败位置 | 页面/控制行为 | 是否已进入本轮主模型循环 |
| --- | --- | --- |
| 空文本、运行锁或其他会话仍运行 | 返回或提示等待 | 否 |
| 手选 Skill 加载失败、被禁用或不可用 | 提示并退出；当前顺序下正式消息气泡尚未追加 | 否 |
| 公开设置刷新失败或账号身份变化 | 更新 assistant 为错误；已追加的用户消息保留 | 否 |
| 模型配置未准备好 | 提示登录/模型渠道配置问题并退出 | 否 |
| 初始 running 轨迹建立失败 | 进入 catch，显示具体失败 | 否 |
| 容量查询失败/不提供容量 | 警告采用 128,000；通过其他检查后继续 | 此刻尚未，允许稍后进入 |
| 图片预处理失败 | 保留原引用，稍后由载荷和上游决定 | 此刻尚未，不能保证之后成功 |
| signal 已取消或预算无效 | 中止或抛出明确错误 | 发生在首次请求前时否；后续循环也可能遇到 |

准备阶段已经可能访问设置、Skill、运行轨迹和容量接口；“尚未请求主模型”不表示“完全没有 HTTP 请求”。用户看到 assistant 正在思考也不能据此判定上游模型已经收到消息。

## 1.12 用一个例子串起输入准备

假设用户引用一个 20,000 字符的剧本附件和一个图片节点，输入“分析这份剧本和这张图，先不要生成”，并手选一个当前可用 Skill：首先 resolve 引用并保留真实图片 nodeId、document ID；校验 Skill；刷新模型配置、建立轨迹、查询容量；支持看图时构造图片输入，不支持时只保留文字/ID提示。

由于附件超过 12,000 字符，本轮先提供 1,200 字符预览与总长度；模型需要完整依据时分页 get_node。该请求通常进入 node_inspection；分类还取决于当前 phase 和实际文字，最终工具集合以路由结果为准。当前图是否确实被模型看见，要结合看图能力、真实请求载荷及模型/API 返回判断。这个例子只解释静态代码路径，未提交真实模型或生成任务。
