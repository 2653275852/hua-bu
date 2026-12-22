/** 定义画布 Agent 工具协议，并统一归一化、校验原生调用与 JSON 回退参数。 */

import { nanoid } from "nanoid";
import { H3_DURATION_DESCRIPTION } from "@/lib/h3-workflow";

import { videoDialogueIssues, type VideoDialogue } from "@/lib/video-dialogue";
import { normalizeSpokenText } from "@/lib/spoken-text";
import type { CanvasAgentPhase } from "../types";
import { normalizeComposition } from "../utils/canvas-composition";
import { H3_AGENT_SCHEMA, H3_VIDEO_BACKENDS, normalizeCanvasAgentH3 } from "./canvas-agent-h3";
import { seedCanvasAgentReferenceArguments } from "./canvas-agent-reference-guard";

export const CANVAS_AGENT_ACTION_NAMES = [
    "get_canvas_summary",
    "get_selected_nodes",
    "query_canvas_nodes",
    "resolve_agent_media_assets",
    "get_node",
    "get_upstream_nodes",
    "get_downstream_nodes",
    "get_connected_nodes",
    "get_generation_config",
    "list_generation_capabilities",
    "get_generation_task",
    "list_skills",
    "read_skill",
    "read_skill_file",
    "set_agent_state",
    "load_canvas_agent_tools",
    "get_production_index",
    "create_production_index",
    "update_production_index",
    "record_production_review",
    "create_primary_script_node",
    "create_text_node",
    "update_text_node",
    "update_node",
    "delete_node",
    "create_connection",
    "delete_connection",
    "create_group",
    "arrange_nodes",
    "create_continuation_canvas",
    "generate_image",
    "edit_image",
    "generate_video",
    "capture_video_frame",
    "generate_audio",
    "convert_singing_voice",
    "get_media_task_status",
    "align_audio_lyrics",
    "get_audio_lyrics",
    "create_composition_node",
    "arrange_composition_clips",
    "submit_composition",
    "get_composition_progress",
    "cancel_composition",
] as const;

export type CanvasAgentActionName = (typeof CANVAS_AGENT_ACTION_NAMES)[number];

export type CanvasAgentAction = {
    id: string;
    name: CanvasAgentActionName;
    arguments: Record<string, unknown>;
};

export type CanvasAgentToolResult = {
    ok: boolean;
    code?: string;
    message?: string;
    [key: string]: unknown;
};

export type CanvasAgentToolDefinition = {
    type: "function";
    function: {
        name: CanvasAgentActionName;
        description: string;
        parameters: {
            type: "object";
            properties: Record<string, unknown>;
            required?: string[];
            additionalProperties: false;
        };
    };
};

export type ParsedCanvasAgentJson = {
    parsed: boolean;
    actions: CanvasAgentAction[];
    reply: string;
    error?: string;
};

const STRING = { type: "string" };
const STRING_ARRAY = { type: "array", items: { type: "string" }, maxItems: 50 };
const PHASES: CanvasAgentPhase[] = ["intake", "concept", "script", "breakdown", "references", "storyboard", "video", "audio", "review", "complete"];
const NODE_TYPES = ["image", "panorama", "text", "config", "video", "audio", "composition", "director", "group"];
const ACTION_NAME_SET = new Set<string>(CANVAS_AGENT_ACTION_NAMES);
// 只有会写入或修改节点的工具才注入统一的可选简介字段。
const SUMMARY_ACTIONS = new Set<string>(["create_primary_script_node", "create_text_node", "update_text_node", "update_node", "generate_image", "edit_image", "generate_video", "capture_video_frame", "generate_audio", "convert_singing_voice", "create_composition_node", "arrange_composition_clips", "create_group"]);

function defineTool(name: CanvasAgentActionName, description: string, properties: Record<string, unknown> = {}, required?: string[]): CanvasAgentToolDefinition {
    return {
        type: "function",
        function: {
            name,
            description,
            parameters: {
                type: "object",
                properties: SUMMARY_ACTIONS.has(name) ? {
                    ...properties,
                    summary: { type: "string", maxLength: 200, description: "节点简介，供目录优先读取。Agent创建节点时请在本次调用填好：用1—2句说明用途、内容范围和A/B版本等关键区别，约40—120字，不复制正文，不宣称尚未完成的生成结果。修改节点内容时同步更新简介。用户创建默认留空；为空时目录自动用标题/状态/原文摘录兜底。" },
                    productionScopeId: { type: "string", description: "当前制作索引中真实存在的 scopeId；仅当项目已有索引且节点确属该范围时填写。" },
                    productionRole: { type: "string", maxLength: 80, description: "该节点在制作范围中的职责，例如 script、storyboard、video、reference、composition。" },
                } : properties,
                required,
                additionalProperties: false,
            },
        },
    };
}

export const CANVAS_AGENT_SKILL_FILE_TOOL = defineTool("read_skill_file", "按相对路径读取已加载系统 Skill 的附属 Markdown 或文本文件。先通过 read_skill 加载正文，或使用本轮已手选并提供正文的 Skill；仅按正文引用读取。", { skillId: STRING, path: STRING }, ["skillId", "path"]);
export const CANVAS_AGENT_SKILL_DISCOVERY_TOOLS = [
    defineTool("list_skills", "查询当前账号可用的画布业务 Skill，包括后台系统技能、用户技能及当前运行模式可访问的代码内置技能。返回 ID、来源、名称、适用说明和加载状态，不返回正文；由你按用户需求自主选择。"),
    defineTool("read_skill", "读取指定画布业务 Skill 的完整正文。使用 list_skills 返回的真实 skillId 和 source 自主选择，不要求用户手选；是否需要及何时读取由你判断。", { skillId: STRING, source: { type: "string", enum: ["system", "user", "builtin"] } }, ["skillId"]),
];
export const CANVAS_AGENT_REQUEST_TOOLS = [
    defineTool("load_canvas_agent_tools", "当前请求未加载你需要的画布工具组时，单独调用此工具扩展本轮能力；它只加载工具定义，不执行画布操作。groups可选text、image、video、audio、composition、management、continuation、generation、index。每轮最多扩展两次，不要重复请求已加载组。", {
        groups: { type: "array", minItems: 1, maxItems: 4, uniqueItems: true, items: { type: "string", enum: ["text", "image", "video", "audio", "composition", "management", "continuation", "generation", "index"] } },
    }, ["groups"]),
];

const COMPOSITION_ITEM = {
    nodeId: { type: "string", description: "真实来源节点 ID" },
    start: { type: "number", minimum: 0, maximum: 1800 },
    end: { type: "number", minimum: 0, maximum: 1800, description: "0 表示素材结尾" },
    volume: { type: "number", minimum: 0, maximum: 2, description: "默认 1，0 静音" },
};
const COMPOSITION_PROPERTIES = {
    clips: { type: "array", minItems: 1, maxItems: 60, description: "按播放顺序排列，可重复同一素材", items: { type: "object", properties: COMPOSITION_ITEM, required: ["nodeId"], additionalProperties: false } },
    audio: { type: "array", maxItems: 12, items: { type: "object", properties: { ...COMPOSITION_ITEM, offset: { type: "number", minimum: 0, maximum: 1800, description: "成片中的起始秒" }, text: { type: "string", maxLength: 5000, description: "朗读/演唱原文；唱歌音轨由系统从绑定视频的唱词自动填写" } }, required: ["nodeId"], additionalProperties: false } },
    includeSingingAudio: { type: "boolean", description: "默认true：自动加入视频绑定的唱歌音频并静音对应video。false会移除与speaker.audioNodeId相同的音轨，保留不同ID的显式音轨和clip音量。MV可false、audio加入与驱动裁片不同ID的完整混合歌曲，所有video clip.volume=0；配置后get_node核对主歌曲确实保留。" },
    aspectRatio: { type: "string", enum: ["16:9", "9:16", "1:1", "4:3", "3:4"] },
    resolution: { type: "string", enum: ["720P", "1080P"] },
    burnSubtitles: { type: "boolean", description: "默认 true；视频有台词原文时强制对齐，缺少原文时识别视频原声；独立配音按 audioText 对齐" },
    subtitleSize: { type: "string", enum: ["small", "standard", "large"], description: "字幕大小，默认 standard；按画面短边缩放" },
};

export const CANVAS_AGENT_INDEX_TOOLS = [
    defineTool("get_production_index", "读取当前画布唯一制作索引及其版本/scope映射；会核对被引用节点是否存在。索引未创建时明确返回none，不得伪称存在。", { scopeId: STRING }),
    defineTool("create_production_index", "仅在用户明确规划多集/多阶段项目且首次实际创作已开始，或用户明确要求创建索引时，创建唯一制作索引文本节点。先用get_production_index查重；nodeId必须是真实文本节点，候选剧本不可标为采用。", { index: { type: "object", additionalProperties: true } }, ["index"]),
    defineTool("update_production_index", "按expectedRevision乐观并发更新当前唯一索引。若invalid_current_index仅包含MISSING_NODE_REFERENCE，可删除或替换candidate中的失效nodeId，并用同一当前revision重新提交完整索引；新索引必须通过全部结构/引用校验。其他旧索引结构错误不能走此修复路径。用户审核状态只能通过record_production_review更新；不得擅自切换活动剧本。", { nodeId: STRING, expectedRevision: { type: "integer", minimum: 0 }, index: { type: "object", additionalProperties: true } }, ["nodeId", "expectedRevision", "index"]),
    defineTool("record_production_review", "只记录用户本轮明确给出的审核结论，区分已生成和已通过。不得根据Agent判断或旧消息代替用户审核；revision必须匹配当前索引。", { nodeId: STRING, scopeId: STRING, workItemId: STRING, expectedRevision: { type: "integer", minimum: 0 }, reviewStatus: { type: "string", enum: ["approved", "revision_requested"] } }, ["nodeId", "scopeId", "workItemId", "expectedRevision", "reviewStatus"]),
];

export const CANVAS_AGENT_TOOLS: CanvasAgentToolDefinition[] = [
    defineTool("capture_video_frame", "截取现有视频节点的首帧、尾帧或当前播放帧，复用右键菜单截帧能力。position=last截尾帧，first截首帧，current截当前帧（需要打开视频播放器）。浏览器解码并保存真实图片节点、建立视频→图片来源连线，返回imageNodeId；无需调用生图模型，不占视频生成队列。仅要衔接末尾姿态/构图时可先截尾帧，再把返回图片ID传给generate_video的sourceNodeIds；截图是普通图片参考，不等于模型首尾帧锁定。不需要参考原视频运动/声音时不要再自动附带原视频。", { nodeId: STRING, position: { type: "string", enum: ["first", "last", "current"] }, title: STRING }, ["nodeId", "position"]),
    defineTool("create_continuation_canvas", "创建并保存新的续做画布，继承指定素材、文档和引用依赖；原画布保留。适用于已授权创作任务的下一阶段或上下文过长。成功返回后结束当前轮次，系统自动切换新画布，用新会话接着执行goal；同批后续操作不执行。必须单独调用。仍有媒体任务运行时先等待，不迁移运行中的任务。不得仅为回答咨询而创建画布，不得无进展反复迁移。", {
        goal: { type: "string", minLength: 1, maxLength: 4000, description: "明确接下来要完成的事项，包含本次授权范围和不能重复的任务" },
        title: { type: "string", maxLength: 100, description: "新画布名称，省略时使用原名称加续做" },
        nodeIds: { type: "array", items: STRING, maxItems: 200, description: "要继承的真实节点ID；显式选择不是排除规则，已登记的正式图片/场景/声音参考始终保留，已完成媒体上明确绑定的参考图也会一并继承。省略时自动选用正式参考、剧本、当前镜头与已上传文档。" },
        scopeId: { type: "string", description: "画布存在制作索引时必填，指定目标分集/阶段/分镜的真实 scopeId。系统按该范围裁剪版本和 work item，并校验迁移后的每个节点引用。" },
        handoff: { type: "string", maxLength: 10000, description: "交接说明：已完成、待完成、已确认的人物/场景约束、下一步。只记录真实事实，不替代节点正文。" },
    }, ["goal"]),
    defineTool(
        "create_composition_node",
        "创建画布中的 composition（成片合成）节点及来源连线。已有多个视频片段需要交付一条完整视频时必须调用；clips 明确规定最终播放顺序与裁剪，audio 是对白/旁白/音乐。普通唱歌片段可默认自动加入绑定音频；MV若使用裁切片段驱动逐镜演唱，应设includeSingingAudio=false，audio只加入完整混合歌曲一次，并将所有MV video clip.volume设0，防止自动加入裁片或视频模型原声造成重复。false会保留显式音轨及clip音量。只配置，不提交渲染。",
        { title: STRING, ...COMPOSITION_PROPERTIES },
        ["clips"],
    ),
    defineTool("arrange_composition_clips", "替换完整镜头顺序和裁剪音量。普通演唱默认加入绑定音频；MV可includeSingingAudio=false、audio加入与speaker裁片不同ID的完整混合歌曲、所有video clip.volume=0。false移除speaker同ID音轨，保留不同ID音轨及显式音量，配置后get_node核对。未提供audio/includeSingingAudio/aspectRatio/resolution时保留原值；不是画布布局工具。", { nodeId: STRING, ...COMPOSITION_PROPERTIES }, ["nodeId", "clips"]),
    defineTool("submit_composition", "提交服务器 FFmpeg 合成队列。来源须已就绪且归档对象存储。异步返回任务 ID，再用 get_composition_progress 查询。不会保存画布。", { nodeId: STRING }, ["nodeId"]),
    defineTool("get_composition_progress", "向服务器查询合成阶段、进度、错误、最终对象存储 HTTPS 链接和成片真实 durationSeconds。不得凭等待时间宣称完成。", { nodeId: STRING }, ["nodeId"]),
    defineTool("cancel_composition", "取消排队或运行中的合成，保留原成片、配置和来源素材。", { nodeId: STRING }, ["nodeId"]),
    defineTool(
        "get_canvas_summary",
        "读取当前画布的轻量节点目录：ID、标题、原文简介摘录、长度、内容版本、状态和连线，不返回全文/完整提示词/对白/媒体地址。按需get_node读取详情；超出目录的节点用query_canvas_nodes搜索。mediaDurationSeconds是真实播放时长，未提供表示未探测，不能用生成耗时代替。",
    ),
    defineTool("get_selected_nodes", "读取用户当前选中节点的轻量简介目录，详情按需get_node读取。"),
    defineTool("resolve_agent_media_assets", "一次性由代码完整扫描当前画布中 Agent 创建的图片/音频节点，并按人物、场景或声音名称及别名匹配。返回 scanComplete=true 和每项 found/missing/ambiguous；missing 是完整盘点后的确定结果，不要再改关键词搜索。先读取本集剧本/索引并整理本集所需参考名称，再一次提交全部待查项。用户上传节点不纳入本工具。", {
        assets: { type: "array", minItems: 1, maxItems: 40, items: { type: "object", properties: {
            kind: { type: "string", enum: ["image", "audio"] },
            name: { type: "string", minLength: 1, maxLength: 120 },
            aliases: { type: "array", maxItems: 8, items: { type: "string", maxLength: 120 } },
        }, required: ["kind", "name"], additionalProperties: false } },
    }, ["assets"]),
    defineTool("query_canvas_nodes", "按ID、标题/正文/提示词关键词或类型搜索当前画布全部节点。一次需要定位多个人物/地点/道具/音频等时，将最多12个关键词放入keywords数组批量搜索；返回并集去重后的节点及每个节点命中的关键词。只在批量结果不足或需看具体正文时再单独查词/get_node，避免逐个查询同类资产。返回简介、匹配摘录和matchOffset，不返回全文。长文从matchOffset附近读取，不必先读前文。", {
        nodeId: STRING,
        keyword: STRING,
        keywords: { type: "array", items: { type: "string", maxLength: 120 }, maxItems: 12 },
        type: { type: "string", enum: NODE_TYPES },
        page: { type: "integer", minimum: 1 },
        pageSize: { type: "integer", minimum: 1, maximum: 50 },
    }),
    defineTool("get_node", "按真实节点 ID 读取节点。长文本默认返回前4000字；传textOffset从指定字符位置续读，textLimit最多12000字。上传文档附件也支持同样分页。nextTextOffset不为null表示仍有正文，不能将片段当成全文。音视频返回真实播放时长mediaDurationSeconds，null表示尚未探测。", { nodeId: STRING, textOffset: { type: "integer", minimum: 0 }, textLimit: { type: "integer", minimum: 1, maximum: 12000 } }, [
        "nodeId",
    ]),
    defineTool("get_upstream_nodes", "读取指定节点直接上游的简介目录，正文/提示词按需get_node读取。", { nodeId: STRING }, ["nodeId"]),
    defineTool("get_downstream_nodes", "读取指定节点直接下游的简介目录，正文/提示词按需get_node读取。", { nodeId: STRING }, ["nodeId"]),
    defineTool("get_connected_nodes", "读取指定节点直接连接的上下游简介目录，正文/提示词按需get_node读取。", { nodeId: STRING }, ["nodeId"]),
    defineTool(
        "get_generation_config",
        "读取当前已选模型的用途说明、结构化能力、当前视频后端及可用 H3 工作流，以及 Agent 图片/视频参数和声音配置。更多模型与工作流用 list_generation_capabilities 查询。多个视频片段交付完整视频时使用 create_composition_node 和 FFmpeg 合成任务。",
    ),
    defineTool("list_generation_capabilities", "只读查询当前账号可见的模型和工作流能力目录，包括后台备注用途说明、显示名、真实 ID、音频结构化能力、当前选择和真实工具调用路径。可按类型/关键词筛选及分页。available 代表有调用路径，不代表已探测服务健康；requires_selection 项不能通过随意传 model 或 workflowId 切换。", {
        capability: { type: "string", enum: ["text", "image", "video", "audio"] },
        keyword: STRING,
        page: { type: "integer", minimum: 1 },
        pageSize: { type: "integer", minimum: 1, maximum: 100 },
    }),
    defineTool(
        "get_generation_task",
        "读取指定媒体节点的真实生成任务状态及播放时长。generationDurationMs 是生成耗时，mediaDurationMs/mediaDurationSeconds 才是音视频真实播放时长；mediaDurationStatus=unavailable 或时长为 null 时不得声称已完成时长比对。",
        { nodeId: STRING },
        ["nodeId"],
    ),
    defineTool(
        "set_agent_state",
        "保存当前创作阶段、已确认方案和正式参考，供刷新后继续。",
        {
            phase: { type: "string", enum: PHASES },
            brief: STRING,
            targetDurationSeconds: { type: "number", minimum: 1 },
            approvedPlan: STRING,
            approvedNodeIds: STRING_ARRAY,
            referenceNodeIds: STRING_ARRAY,
        },
        ["phase"],
    ),
    defineTool("create_primary_script_node", "仅用于新创作流程首次创建正式主剧本或总制作稿，固定使用主剧本节点尺寸。", { title: STRING, content: STRING, sourceNodeIds: STRING_ARRAY, projectTitle: STRING }, ["title", "content", "projectTitle"]),
    defineTool("create_text_node", "创建镜头、角色、产品、场景、声音说明和其他普通文本节点；不得用于首次正式主剧本。", { title: STRING, content: STRING, sourceNodeIds: STRING_ARRAY }, ["title", "content"]),
    defineTool("update_text_node", "更新现有文本节点标题、正文或简介。", { nodeId: STRING, title: STRING, content: STRING }, ["nodeId"]),
    defineTool("update_node", "更新现有节点标题或简介；不允许任意字段覆盖。", { nodeId: STRING, title: STRING }, ["nodeId"]),
    defineTool("delete_node", "使用画布现有删除链路删除节点及关联连线。", { nodeId: STRING }, ["nodeId"]),
    defineTool("create_connection", "在两个真实节点之间创建来源连线。", { fromNodeId: STRING, toNodeId: STRING }, ["fromNodeId", "toNodeId"]),
    defineTool("delete_connection", "删除指定真实连线。", { connectionId: STRING }, ["connectionId"]),
    defineTool("create_group", "创建或补齐一个顶层语义分组，不传group节点。分集标题含‘第N集’时，代码只收标题明确属于同集的专用节点并跳过共用/跨集素材；允许将对应原文从‘未制作剧本原文节点组’移到本集组。若本集已有顶层组，将符合条件的新节点并入该组，不创建第二组；其他组成员不自动迁移。回执返回真实groupId、成员及排除ID。", { title: STRING, nodeIds: STRING_ARRAY }, ["nodeIds"]),
    defineTool("arrange_nodes", "按给定nodeIds顺序紧凑整理节点，位置对齐48单位网格，使用节点真实尺寸，避开范围外节点；组/批次及其成员整体移动。grid 默认随节点数使用最多6列，可指定columns=1~8；组内排列会贴近摆放，网格取整只产生最小必要留白。不传nodeIds时整理当前顶层节点。分集组创建后，用相同专用节点ID调用一次整理；不重排共用参考或全画布。", { nodeIds: STRING_ARRAY, layout: { type: "string", enum: ["grid", "row", "column"] }, columns: { type: "integer", minimum: 1, maximum: 8 } }),
    defineTool("align_audio_lyrics", "将已上传的原唱转写或与用户提供的准确唱词对齐，返回后台taskId。唱词时间用于视频演唱同步；成片默认保留原唱/转换音频及其原伴奏，并静音对应视频音轨避免重复人声。不分析调号。lyrics有原文就传原文，没有则识别。可指定原音频区间，结果时间从片段0秒开始，并提供对应已裁剪参考；不要平均分配唱词时间。完成后用get_audio_lyrics读取，禁止重复提交相同任务。", { nodeId: STRING, lyrics: {type:"string",maxLength:5000}, startSeconds: {type:"number",minimum:0,maximum:1800}, endSeconds: {type:"number",minimum:0,maximum:1800,description:"0或省略表示原音频末尾"} }, ["nodeId"]),
    defineTool("get_audio_lyrics", "查询唱词对齐后台任务。queued/processing时稍后继续查询，不重新提交、不声称已完成；completed返回片段参考audioNodeId、真实局部时间及唱词，供generate_video的singing模式填写。最终合成默认将原唱/转换音频（含伴奏）加入成片，并静音视频生成音轨，避免人声重复。", { nodeId: STRING, taskId: STRING }, ["nodeId","taskId"]),
    defineTool(
        "generate_image",
        "创建图片节点和来源连线，并按 Agent 自动生成设置决定是否提交现有图片任务链路。sourceNodeIds 只放真实直接来源，独立生成必须传空数组；其中图片按数组顺序编号为图片1、图片2。",
        {
            prompt: STRING,
            title: { ...STRING, description: "使用稳定名称：人物图写‘角色名｜人物参考图’，场景图写‘场景名｜场景母图’，同一角色的不同年龄/造型须在后缀区分；不要只写集数或生成顺序。" },
            sourceNodeIds: STRING_ARRAY,
            size: STRING,
            count: { type: "integer", minimum: 1, maximum: 15 },
        },
        ["prompt", "sourceNodeIds"],
    ),
    defineTool(
        "edit_image",
        "创建图片编辑节点和来源连线，并按 Agent 自动生成设置决定是否提交现有图片编辑链路；必须提供至少一个真实图片来源节点，图片按 sourceNodeIds 顺序编号。",
        { prompt: STRING, title: STRING, sourceNodeIds: STRING_ARRAY, size: STRING, count: { type: "integer", minimum: 1, maximum: 15 } },
        ["prompt", "sourceNodeIds"],
    ),
    defineTool(
        "generate_video",
        "创建视频节点和来源连线，并按 Agent 自动生成设置决定是否提交现有视频任务链路。sourceNodeIds 只放真实直接来源，独立生成必须传空数组；其中图片、视频、音频分别按各自顺序编号。",
        {
            prompt: {
                type: "string",
                description:
                    "完整视频提示词，可包含多个内部镜头。有已确认定稿且用户未要求修改时，完整保留镜头顺序、时间区间、对白/旁白全文和资产引用说明。H3 使用结构化 videoDialogue 控制角色发声：prompt 只写画面动作机位；台词逐句放 videoDialogue.lines，角色放 speakers。后端固定编译，不会从模糊“低声应答”推断对白。引用对应真实 sourceNodeIds；spokenText 只写台词原文，不带角色名、情绪或动作说明。各镜头时长之和须等于视频总时长；不因有分镜就强制拆成多个生成任务。",
            },
            model: { type: "string", description: "兼容字段，不能切换模型或后端；使用videoBackend在当前API、current或已开放h3-1间选择。" },
            videoBackend: {
                type: "string",
                enum: H3_VIDEO_BACKENDS,
                description:
                    "部署版统一选择 h3-1 优化版多参考生成，多镜头写在一条 prompt 中。current 仅沿用当前选择，api 使用当前 API 视频模型。只能选择 get_generation_config 返回的可用项。",
            },
            sourceVideoNodeId: { type: "string", description: "旧版兼容字段，优化版禁止传入；请直接把视频加入 sourceNodeIds 作为参考。" },
            h3: { ...H3_AGENT_SCHEMA, description: "优化版参数：mode=reference，画质只传megapixels=0.2/0.5/0.8/1；未设置默认0.2，不传resolution。修改已有节点时未传MP则保留节点当前值。seconds与aspectRatio按需要设置。" },
            nodeId: { type: "string", description: "已有视频节点ID。修改、重试或继续使用现有节点时传入，直接更新该节点；省略才创建视频节点。角色、对白或预览无需额外节点。" },
            title: STRING,
            sourceNodeIds: STRING_ARRAY,
            size: STRING,
            seconds: { type: "number", minimum: -1, maximum: 900, description: "总时长。API按自身时长选项；H3优化版：" + H3_DURATION_DESCRIPTION },
            generateAudio: { type: "boolean" },
            videoDialogue: {
                type: "object", description: "新 H3 视频必填。画面 prompt 只写场景动作机位，不重复台词。有对白 mode=dialogue，speakers 用稳定业务id及角色名，关联真实 imageNodeId/audioNodeId（必须同时传sourceNodeIds）；lines逐句选择speakerId/text/delivery，程序编译S编号和d标签。电话/旁白不要求人物图。无对白 mode=silent、lines=[]。不要手写内部标签。",
                properties: {
                    version: {type:"integer",enum:[1]}, mode: {type:"string",enum:["dialogue","silent","singing"],description:"singing=参考音频演唱，角色关联audioNodeId，lines每句必须有真实startSeconds/endSeconds；音色转换结果是一条含转换人声与原伴奏的混合音频，作为唯一演唱主音轨进入成片。"},
                    speakers:{type:"array",maxItems:20,items:{type:"object",properties:{id:{type:"string"},name:{type:"string"},imageNodeId:{type:"string"},audioNodeId:{type:"string"},voiceDescription:{type:"string"}},required:["id","name"],additionalProperties:false}},
                    lines:{type:"array",maxItems:80,items:{type:"object",properties:{id:{type:"string"},speakerId:{type:"string"},text:{type:"string"},delivery:{type:"string",enum:["on_screen","off_screen","telephone","voiceover"]},startSeconds:{type:"number"},endSeconds:{type:"number"}},required:["id","speakerId","text","delivery"],additionalProperties:false}},
                    ambience:{type:"string"},music:{type:"string"}
                }, required:["version","mode","speakers","lines"],additionalProperties:false
            },
            spokenText: { type: "string", description: "视频中实际说出的对白/旁白原文，只填朗读文字，不要放镜头、声音或表演说明；没有确定原文时省略，合成将识别视频原声" },
        },
        ["prompt", "sourceNodeIds"],
    ),
    defineTool(
        "generate_audio",
        "创建音频节点和来源连线，并按 Agent 自动生成设置决定是否提交现有音频任务链路。prompt 是实际朗读文本，instructions 是音色/演绎说明；sourceNodeIds 只放真实直接来源，独立生成必须传空数组。",
        { prompt: STRING, title: { ...STRING, description: "可复用音色按‘角色名｜音色参考’命名；最终对白/旁白写清角色名与用途，不能只写音频1或生成顺序。" }, sourceNodeIds: STRING_ARRAY, voice: STRING, instructions: STRING },
        ["prompt", "sourceNodeIds"],
    ),
    defineTool(
        "convert_singing_voice",
        "使用已部署的 SoulX-Singer-SVC，将带伴奏的原唱转换成指定目标音色，并创建唯一一个混合音频结果节点。sourceAudioNodeId 是保留旋律、歌词和原伴奏的原唱；voiceReferenceNodeId 是目标歌手音色参考。两者必须是已完成上传的真实 audio 节点。系统固定分离原唱人声并将转换后人声与原伴奏混回一个文件；不要拆出或另加原伴奏音频。voiceReferenceHasAccompaniment 仅用于判断目标音色样本是否需要人声分离。转换结果用于singing视频参考，也必须作为成片唯一演唱音轨；静音视频生成音轨避免重复。只有用户明确要求把原唱变成指定音色时调用。",
        {
            sourceAudioNodeId: { ...STRING, description: "待转换的原唱/音乐音频节点 ID" },
            voiceReferenceNodeId: { ...STRING, description: "目标歌手音色参考音频节点 ID，建议清晰、单人、少伴奏" },
            title: STRING,
            sourceHasAccompaniment: { type: "boolean", description: "兼容字段；转换服务固定按带伴奏原唱处理并混回伴奏" },
            voiceReferenceHasAccompaniment: { type: "boolean", description: "音色参考含伴奏时设 true；默认 false" },
            summary: STRING,
        },
        ["sourceAudioNodeId", "voiceReferenceNodeId"],
    ),
    defineTool(
        "get_media_task_status",
        "读取图片、视频或音频节点的生成状态及播放时长。generationDurationMs 是生成耗时，mediaDurationMs/mediaDurationSeconds 才是音视频真实播放时长；mediaDurationStatus=unavailable 或时长为 null 时不得声称已完成时长比对。",
        { nodeId: STRING },
        ["nodeId"],
    ),
];

// Schema 只负责引导模型；原生调用和 JSON 回退都必须经过此处统一校验。
export function normalizeCanvasAgentAction(name: unknown, args: unknown, id = nanoid()): CanvasAgentAction {
    if (typeof name !== "string" || !ACTION_NAME_SET.has(name)) throw new Error("模型返回了不允许的工具");
    if (args !== undefined && !isRecord(args)) throw new Error(name + " 的 arguments 必须是对象");
    const input = isRecord(args) ? args : {};
    const definition = canvasAgentToolDefinition(name);
    const { properties, required = [] } = definition.function.parameters;
    const unknownKeys = Object.keys(input).filter((key) => !Object.prototype.hasOwnProperty.call(properties, key));
    if (unknownKeys.length) throw new Error(name + " 不支持参数：" + unknownKeys.join("、"));
    const missingKeys = required.filter((key) => input[key] === undefined);
    if (missingKeys.length) throw new Error(name + " 的 arguments 缺少必填参数：" + missingKeys.join("、"));
    const actionName = name as CanvasAgentActionName;
    let normalized: Record<string, unknown> = {};

    switch (actionName) {
        case "capture_video_frame": {
            if (typeof input.position !== "string" || !["first", "last", "current"].includes(input.position)) throw new Error("截帧position必须是first、last或current");
            normalized = { nodeId: requiredString(input.nodeId, "nodeId"), position: input.position, ...(optionalString(input.title) ? { title: optionalString(input.title) } : {}) };
            break;
        }
        case "align_audio_lyrics":
        case "get_audio_lyrics": {
            normalized={nodeId:requiredString(input.nodeId,"nodeId")};
            if(actionName==="get_audio_lyrics") normalized.taskId=requiredString(input.taskId,"taskId");
            else {
                if(input.lyrics!==undefined){if(typeof input.lyrics!=="string"||input.lyrics.length>5000)throw new Error("唱词最多5000字");normalized.lyrics=input.lyrics;}
                for(const key of ["startSeconds","endSeconds"])if(input[key]!==undefined){if(typeof input[key]!=="number"||!Number.isFinite(input[key])||input[key]<0||input[key]>1800)throw new Error("音频区间无效");normalized[key]=input[key];}
                if(Number(normalized.endSeconds)>0&&Number(normalized.endSeconds)<=Number(normalized.startSeconds||0))throw new Error("音频结束时间须大于开始时间");
            }
            break;
        }
        case "create_composition_node":
        case "arrange_composition_clips": {
            const config = normalizeComposition({ clips: input.clips, audio: input.audio, includeSingingAudio: input.includeSingingAudio, aspectRatio: input.aspectRatio, resolution: input.resolution, burnSubtitles: input.burnSubtitles, subtitleSize: input.subtitleSize });
            if (!config.clips.length) throw new Error("至少需要一个镜头");
            normalized = {
                clips: config.clips,
                ...(input.audio !== undefined ? { audio: config.audio } : {}),
                ...(input.includeSingingAudio !== undefined ? { includeSingingAudio: config.includeSingingAudio } : {}),
                ...(input.aspectRatio !== undefined ? { aspectRatio: config.aspectRatio } : {}),
                ...(input.resolution !== undefined ? { resolution: config.resolution } : {}),
                ...(input.burnSubtitles !== undefined ? { burnSubtitles: config.burnSubtitles } : {}),
                ...(input.subtitleSize !== undefined ? { subtitleSize: config.subtitleSize } : {}),
                ...(actionName === "arrange_composition_clips" ? { nodeId: requiredString(input.nodeId, "nodeId") } : optionalString(input.title) ? { title: optionalString(input.title) } : {}),
            };
            break;
        }
        case "submit_composition":
        case "get_composition_progress":
        case "cancel_composition":
            normalized = { nodeId: requiredString(input.nodeId, "nodeId") };
            break;
        case "get_canvas_summary":
        case "get_selected_nodes":
        case "get_generation_config":
        case "list_skills":
            break;
        case "list_generation_capabilities": {
            const capability = optionalString(input.capability);
            if (capability && !["text", "image", "video", "audio"].includes(capability)) throw new Error("无效的能力类型");
            normalized = {
                ...(capability ? { capability } : {}),
                ...(optionalString(input.keyword) ? { keyword: optionalString(input.keyword) } : {}),
                page: boundedInteger(input.page, 1, Number.MAX_SAFE_INTEGER) || 1,
                pageSize: boundedInteger(input.pageSize, 1, 100) || 30,
            };
            break;
        }
        case "query_canvas_nodes": {
            const nodeType = optionalString(input.type);
            if (nodeType && !NODE_TYPES.includes(nodeType)) throw new Error("无效的节点类型");
            const keywords = Array.isArray(input.keywords)
                ? [...new Set(input.keywords.filter((value): value is string => typeof value === "string").map(value => value.trim()).filter(Boolean))].slice(0, 12).map(value => value.slice(0, 120))
                : [];
            normalized = {
                ...(optionalString(input.nodeId) ? { nodeId: optionalString(input.nodeId) } : {}),
                ...(optionalString(input.keyword) ? { keyword: optionalString(input.keyword) } : {}),
                ...(keywords.length ? { keywords } : {}),
                ...(nodeType ? { type: nodeType } : {}),
                page: boundedInteger(input.page, 1, Number.MAX_SAFE_INTEGER) || 1,
                pageSize: boundedInteger(input.pageSize, 1, 50) || 20,
            };
            break;
        }
        case "resolve_agent_media_assets": {
            if (!Array.isArray(input.assets) || input.assets.length < 1 || input.assets.length > 40) throw new Error("assets 必须包含1到40项待查素材");
            const assets = input.assets.map((value) => {
                if (!isRecord(value)) throw new Error("待查素材必须是对象");
                const kind = requiredString(value.kind, "assets.kind");
                if (kind !== "image" && kind !== "audio") throw new Error("待查素材类型只能是 image 或 audio");
                const name = requiredString(value.name, "assets.name").trim().slice(0, 120);
                const aliases = Array.isArray(value.aliases)
                    ? [...new Set(value.aliases.filter((alias): alias is string => typeof alias === "string").map(alias => alias.trim()).filter(Boolean))].slice(0, 8).map(alias => alias.slice(0, 120))
                    : [];
                if (!name) throw new Error("待查素材名称不能为空");
                return { kind, name, ...(aliases.length ? { aliases } : {}) };
            });
            normalized = { assets };
            break;
        }
        case "get_node":
            normalized = { nodeId: requiredString(input.nodeId, "nodeId"),
                ...(input.textOffset !== undefined ? { textOffset: Math.max(0, boundedInteger(input.textOffset, 0, Number.MAX_SAFE_INTEGER) || 0) } : {}),
                ...(input.textLimit !== undefined ? { textLimit: boundedInteger(input.textLimit, 1, 12000) || 4000 } : {}),
            };
            break;
        case "create_continuation_canvas": {
            const goal = requiredString(input.goal, "goal").trim();
            if (!goal || goal.length > 4000) throw new Error("续做目标需要为1–4000个字符");
            if (input.title !== undefined && (typeof input.title !== "string" || input.title.length > 100)) throw new Error("续做画布名称最多100个字符");
            if (input.handoff !== undefined && (typeof input.handoff !== "string" || input.handoff.length > 10000)) throw new Error("交接说明最多10000个字符");
            if (input.nodeIds !== undefined && (!Array.isArray(input.nodeIds) || input.nodeIds.length > 200 || input.nodeIds.some(id => typeof id !== "string" || !id.trim()))) throw new Error("继承素材必须是最多200个真实节点ID");
            if (input.scopeId !== undefined && (typeof input.scopeId !== "string" || !input.scopeId.trim() || input.scopeId.length > 160)) throw new Error("scopeId 必须是有效的制作范围 ID");
            normalized = { goal, ...(input.title !== undefined ? { title: input.title } : {}), ...(input.handoff !== undefined ? { handoff: input.handoff } : {}),
                ...(input.nodeIds !== undefined ? { nodeIds: [...new Set((input.nodeIds as string[]).map(id => id.trim()))] } : {}),
                ...(typeof input.scopeId === "string" ? { scopeId: input.scopeId.trim() } : {}) };
            break;
        }
        case "get_upstream_nodes":
        case "get_downstream_nodes":
        case "get_connected_nodes":
        case "get_generation_task":
        case "get_media_task_status":
        case "delete_node":
            normalized = { nodeId: requiredString(input.nodeId, "nodeId") };
            break;
        case "read_skill":
            if (input.source !== undefined && !["system", "user", "builtin"].includes(String(input.source))) throw new Error("无效的 Skill 来源");
            normalized = { skillId: requiredString(input.skillId, "skillId"), ...(input.source !== undefined ? { source: input.source } : {}) };
            break;
        case "read_skill_file":
            normalized = { skillId: requiredString(input.skillId, "skillId"), path: requiredString(input.path, "path") };
            break;
        case "delete_connection":
            normalized = { connectionId: requiredString(input.connectionId, "connectionId") };
            break;
        case "create_connection":
            normalized = {
                fromNodeId: requiredString(input.fromNodeId, "fromNodeId"),
                toNodeId: requiredString(input.toNodeId, "toNodeId"),
            };
            break;
        case "create_primary_script_node":
            normalized = {
                title: requiredString(input.title, "title"),
                content: requiredString(input.content, "content"),
                sourceNodeIds: stringArray(input.sourceNodeIds),
                projectTitle: requiredString(input.projectTitle, "projectTitle"),
            };
            break;
        case "create_text_node":
            normalized = {
                title: requiredString(input.title, "title"),
                content: requiredString(input.content, "content"),
                sourceNodeIds: stringArray(input.sourceNodeIds),
            };
            break;
        case "update_text_node":
            normalized = {
                nodeId: requiredString(input.nodeId, "nodeId"),
                ...(optionalString(input.title) ? { title: optionalString(input.title) } : {}),
                ...(optionalString(input.content) ? { content: optionalString(input.content) } : {}),
            };
            if (!normalized.title && !normalized.content && input.summary === undefined) throw new Error("update_text_node 缺少 title、content 或 summary");
            break;
        case "update_node":
            normalized = { nodeId: requiredString(input.nodeId, "nodeId"), ...(optionalString(input.title) ? { title: optionalString(input.title) } : {}) };
            if (!normalized.title && input.summary === undefined) throw new Error("update_node 缺少 title 或 summary");
            break;
        case "set_agent_state": {
            const phase = requiredString(input.phase, "phase") as CanvasAgentPhase;
            if (!PHASES.includes(phase)) throw new Error("无效的 Agent 创作阶段");
            const targetDurationSeconds = positiveNumber(input.targetDurationSeconds);
            normalized = {
                phase,
                ...(optionalString(input.brief) ? { brief: optionalString(input.brief) } : {}),
                ...(targetDurationSeconds !== undefined ? { targetDurationSeconds } : {}),
                ...(optionalString(input.approvedPlan) ? { approvedPlan: optionalString(input.approvedPlan) } : {}),
                ...(input.approvedNodeIds !== undefined ? { approvedNodeIds: stringArray(input.approvedNodeIds) } : {}),
                ...(input.referenceNodeIds !== undefined ? { referenceNodeIds: stringArray(input.referenceNodeIds) } : {}),
            };
            break;
        }
        case "load_canvas_agent_tools": {
            const groups = stringArray(input.groups, "groups");
            const allowed = new Set(["text", "image", "video", "audio", "composition", "management", "continuation", "generation", "index"]);
            if (!groups.length || groups.some((group) => !allowed.has(group))) throw new Error("groups 只能包含有效的画布工具组");
            if (groups.length > 4) throw new Error("每次最多扩展4个工具组");
            normalized = { groups };
            break;
        }
        case "get_production_index":
            normalized = { ...(optionalString(input.scopeId) ? { scopeId: optionalString(input.scopeId) } : {}) };
            break;
        case "create_production_index":
            if (!isRecord(input.index)) throw new Error("index 必须是制作索引对象");
            normalized = { index: input.index };
            break;
        case "update_production_index":
            if (!isRecord(input.index)) throw new Error("index 必须是制作索引对象");
            normalized = { nodeId: requiredString(input.nodeId, "nodeId"), expectedRevision: boundedInteger(input.expectedRevision, 0, Number.MAX_SAFE_INTEGER), index: input.index };
            if (normalized.expectedRevision === undefined) throw new Error("expectedRevision 必须是非负整数");
            break;
        case "record_production_review": {
            const reviewStatus = requiredString(input.reviewStatus, "reviewStatus");
            if (reviewStatus !== "approved" && reviewStatus !== "revision_requested") throw new Error("reviewStatus 必须为 approved 或 revision_requested");
            normalized = {
                nodeId: requiredString(input.nodeId, "nodeId"),
                scopeId: requiredString(input.scopeId, "scopeId"),
                workItemId: requiredString(input.workItemId, "workItemId"),
                expectedRevision: boundedInteger(input.expectedRevision, 0, Number.MAX_SAFE_INTEGER),
                reviewStatus,
            };
            if (normalized.expectedRevision === undefined) throw new Error("expectedRevision 必须是非负整数");
            break;
        }
        case "create_group": {
            const nodeIds = stringArray(input.nodeIds);
            if (nodeIds.length < 2) throw new Error("create_group 至少需要两个节点");
            normalized = { nodeIds, ...(optionalString(input.title) ? { title: optionalString(input.title) } : {}) };
            break;
        }
        case "arrange_nodes":
            if (input.layout !== undefined && !["grid", "row", "column"].includes(input.layout as string)) throw new Error("layout须为grid、row或column");
            if (input.columns !== undefined && (typeof input.columns !== "number" || !Number.isInteger(input.columns) || input.columns < 1 || input.columns > 8)) throw new Error("columns须为1到8的整数");
            normalized = { nodeIds: stringArray(input.nodeIds), ...(input.layout !== undefined ? { layout: input.layout } : {}), ...(input.columns !== undefined ? { columns: input.columns } : {}) };
            break;
        case "generate_image":
        case "edit_image": {
            const sourceNodeIds = optionalStringArray(input.sourceNodeIds, "sourceNodeIds");
            normalized = {
                prompt: requiredString(input.prompt, "prompt"),
                ...(sourceNodeIds ? { sourceNodeIds } : {}),
                ...(optionalString(input.title) ? { title: optionalString(input.title) } : {}),
                ...(optionalString(input.size) ? { size: optionalString(input.size) } : {}),
                ...(boundedInteger(input.count, 1, 15) ? { count: boundedInteger(input.count, 1, 15) } : {}),
            };
            if (actionName === "edit_image" && sourceNodeIds && !sourceNodeIds.length) throw new Error("edit_image 缺少图片来源节点");
            break;
        }
        case "generate_video": {
            const sourceNodeIds = optionalStringArray(input.sourceNodeIds, "sourceNodeIds");
            const seconds = boundedNumber(input.seconds, -1, 900);
            const videoBackend = optionalString(input.videoBackend);
            if (videoBackend && !H3_VIDEO_BACKENDS.includes(videoBackend)) throw new Error("videoBackend 不在支持列表中");
            const sourceVideoNodeId = optionalString(input.sourceVideoNodeId);
            const h3 = normalizeCanvasAgentH3(input.h3);
            const spokenText = normalizeSpokenText(optionalString(input.spokenText));
            const videoDialogue = input.videoDialogue as VideoDialogue | undefined;
            if (input.videoDialogue !== undefined && (!videoDialogue || typeof videoDialogue !== "object")) throw new Error("videoDialogue 需为角色对白对象");
            if (videoDialogue) {
                // 角色绑定不能只提供身份字段；引用的人物图或音频还必须作为真实来源节点一并提交。
                const issues = videoDialogueIssues(videoDialogue, seconds);
                if (issues.length) throw new Error(issues.map(i=>i.message).join("；"));
                for (const speaker of videoDialogue.speakers) for (const id of [speaker.imageNodeId,speaker.audioNodeId]) if (id && !sourceNodeIds?.includes(id)) throw new Error("角色参考必须包含在 sourceNodeIds 中："+id);
            }
            if (input.model !== undefined) optionalString(input.model);
            if (input.generateAudio !== undefined && typeof input.generateAudio !== "boolean") throw new Error("generateAudio 必须是布尔值");
            normalized = {
                prompt: requiredString(input.prompt, "prompt"),
                ...(optionalString(input.nodeId) ? { nodeId: optionalString(input.nodeId) } : {}),
                ...(videoBackend ? { videoBackend } : {}),
                ...(sourceVideoNodeId ? { sourceVideoNodeId } : {}),
                ...(h3 ? { h3 } : {}),
                ...(sourceNodeIds ? { sourceNodeIds } : {}),
                ...(optionalString(input.title) ? { title: optionalString(input.title) } : {}),
                ...(optionalString(input.size) ? { size: optionalString(input.size) } : {}),
                ...(seconds !== undefined ? { seconds } : {}),
                ...(typeof input.generateAudio === "boolean" ? { generateAudio: input.generateAudio } : {}),
                ...(spokenText ? { spokenText } : {}),
                ...(videoDialogue ? { videoDialogue } : {}),
            };
            break;
        }
        case "generate_audio": {
            const sourceNodeIds = optionalStringArray(input.sourceNodeIds, "sourceNodeIds");
            normalized = {
                prompt: requiredString(input.prompt, "prompt"),
                ...(sourceNodeIds ? { sourceNodeIds } : {}),
                ...(optionalString(input.title) ? { title: optionalString(input.title) } : {}),
                ...(optionalString(input.voice) ? { voice: optionalString(input.voice) } : {}),
                ...(optionalString(input.instructions) ? { instructions: optionalString(input.instructions) } : {}),
            };
            break;
        }
        case "convert_singing_voice": {
            const sourceAudioNodeId = requiredString(input.sourceAudioNodeId, "sourceAudioNodeId");
            const voiceReferenceNodeId = requiredString(input.voiceReferenceNodeId, "voiceReferenceNodeId");
            if (sourceAudioNodeId === voiceReferenceNodeId) throw new Error("原唱和目标音色参考必须是两个不同音频节点");
            for (const key of ["sourceHasAccompaniment", "voiceReferenceHasAccompaniment"]) {
                if (input[key] !== undefined && typeof input[key] !== "boolean") throw new Error(key + " 必须是布尔值");
            }
            normalized = {
                sourceAudioNodeId,
                voiceReferenceNodeId,
                ...(optionalString(input.title) ? { title: optionalString(input.title) } : {}),
                sourceHasAccompaniment: true,
                voiceReferenceHasAccompaniment: input.voiceReferenceHasAccompaniment === true,
                ...(input.summary !== undefined ? { summary: input.summary } : {}),
            };
            break;
        }
    }

    if (SUMMARY_ACTIONS.has(actionName) && input.summary !== undefined) {
        if (typeof input.summary !== "string") throw new Error("summary 必须是字符串");
        normalized.summary = input.summary.trim().replace(/\s+/g, " ").slice(0, 200);
    }
    if (SUMMARY_ACTIONS.has(actionName)) {
        if (optionalString(input.productionScopeId)) normalized.productionScopeId = optionalString(input.productionScopeId)!.slice(0, 160);
        if (optionalString(input.productionRole)) normalized.productionRole = optionalString(input.productionRole)!.slice(0, 80);
    }
    return { id, name: actionName, arguments: normalized };
}

export async function parseCanvasAgentJson(content: string, { allowRepair = false, referenceNodeIds = [] }: { allowRepair?: boolean; referenceNodeIds?: string[] } = {}): Promise<ParsedCanvasAgentJson> {
    const json = extractJsonObject(content);
    let actionPayload = /[{,]\s*["']?actions["']?\s*:/.test(content);
    if (!json && !actionPayload) return { parsed: false, actions: [], reply: content.trim() };
    try {
        let payload: unknown;
        try {
            payload = JSON.parse(json);
        } catch {
            if (!allowRepair) throw new Error("工具 JSON 不是合法 JSON");
            const repairSource = json || stripJsonFence(content);
            const sourceStructure = inspectJsonStructure(repairSource);
            if (!sourceStructure.complete) throw new Error("JSON 输出被截断，本批操作未执行");
            const { jsonrepair } = await import("jsonrepair");
            const repaired = jsonrepair(repairSource);
            // 修复只能补正标点格式，不能增删结构符号或改变模型请求的工具批次。
            if (inspectJsonStructure(repaired).tokens !== sourceStructure.tokens) throw new Error("JSON 修复改变了操作结构，本批操作未执行");
            payload = JSON.parse(repaired);
        }
        if (!isRecord(payload) || !Object.prototype.hasOwnProperty.call(payload, "actions")) return { parsed: false, actions: [], reply: content.trim() };
        actionPayload = true;
        if (!Array.isArray(payload.actions)) throw new Error("actions 必须是数组");
        if (payload.actions.length > 12) throw new Error("单次最多执行 12 个画布操作，请拆分调用");
        const outerKeys = Object.keys(payload).filter((key) => key !== "actions" && key !== "reply");
        if (outerKeys.length) throw new Error("JSON 外层不支持字段：" + outerKeys.join("、") + "；工具参数必须放在对应 action 的 arguments 中");
        const actions = payload.actions.map((item) => {
            if (!isRecord(item)) throw new Error("actions 中的每项必须是工具调用对象");
            const name = item.tool || item.name;
            const misplacedKeys = Object.keys(item).filter((key) => !["id", "tool", "name", "arguments"].includes(key));
            let args = item.arguments;
            if (misplacedKeys.length) {
                if (typeof name !== "string" || !ACTION_NAME_SET.has(name)) throw new Error("模型返回了不允许的工具");
                if (args !== undefined && !isRecord(args)) throw new Error(name + " 的 arguments 必须是对象");
                const supported = canvasAgentToolDefinition(name).function.parameters.properties;
                const unsupported = misplacedKeys.filter((key) => !Object.prototype.hasOwnProperty.call(supported, key));
                if (unsupported.length) throw new Error(name + " 不支持参数：" + unsupported.join("、"));
                const normalizedArgs = { ...(isRecord(args) ? args : {}) };
                const conflicts = misplacedKeys.filter((key) => Object.prototype.hasOwnProperty.call(normalizedArgs, key));
                if (conflicts.length) throw new Error(conflicts.join("、") + " 同时出现在 arguments 内外层");
                misplacedKeys.forEach((key) => {
                    normalizedArgs[key] = item[key];
                });
                args = normalizedArgs;
            }
            return normalizeCanvasAgentAction(name, seedCanvasAgentReferenceArguments(name, args, referenceNodeIds), typeof item.id === "string" && item.id ? item.id : nanoid());
        });
        return { parsed: true, actions, reply: typeof payload.reply === "string" ? payload.reply.trim() : "" };
    } catch (error) {
        if (actionPayload) return { parsed: false, actions: [], reply: "", error: error instanceof Error ? error.message : "工具 JSON 格式错误" };
        return { parsed: false, actions: [], reply: content.trim() };
    }
}

function canvasAgentToolDefinition(name: string) {
    return [CANVAS_AGENT_SKILL_FILE_TOOL, ...CANVAS_AGENT_SKILL_DISCOVERY_TOOLS, ...CANVAS_AGENT_REQUEST_TOOLS, ...CANVAS_AGENT_INDEX_TOOLS, ...CANVAS_AGENT_TOOLS].find((tool) => tool.function.name === name)!;
}

export type CanvasAgentRuntimeName = "web" | "dsh" | "codex";
export type CanvasAgentToolHandler = "skill" | "canvas";

// Each allowed action has one schema and one dispatcher owner across Agent runtimes.
export const CANVAS_AGENT_TOOL_REGISTRY = CANVAS_AGENT_ACTION_NAMES.map((name) => ({
    name,
    definition: canvasAgentToolDefinition(name),
    handler: (["list_skills", "read_skill", "read_skill_file"].includes(name) ? "skill" : "canvas") as CanvasAgentToolHandler,
    runtimes: ["web", "dsh", "codex"] as const,
}));

export function canvasAgentToolDefinitionsForRuntime(runtime: CanvasAgentRuntimeName) {
    return CANVAS_AGENT_TOOL_REGISTRY.filter((entry) => entry.runtimes.includes(runtime)).map((entry) => entry.definition);
}

export function canvasAgentToolRegistryEntry(name: string) {
    return CANVAS_AGENT_TOOL_REGISTRY.find((entry) => entry.name === name);
}

export function canvasAgentActionLabel(action: CanvasAgentAction) {
    const labels: Record<CanvasAgentActionName, string> = {
        load_canvas_agent_tools: "正在加载本轮所需工具",
        get_production_index: "正在读取制作索引",
        create_production_index: "正在建立制作索引",
        update_production_index: "正在更新制作索引",
        record_production_review: "正在记录用户审核结果",
        get_canvas_summary: "正在读取画布",
        get_selected_nodes: "正在读取选中节点",
        query_canvas_nodes: "正在查找画布节点",
        resolve_agent_media_assets: "正在代码盘点 Agent 参考素材",
        get_node: "正在读取节点",
        get_upstream_nodes: "正在读取上游节点",
        get_downstream_nodes: "正在读取下游节点",
        get_connected_nodes: "正在读取关联节点",
        get_generation_config: "正在读取生成配置",
        list_generation_capabilities: "正在查看模型与工作流能力",
        get_generation_task: "正在读取任务状态",
        list_skills: "正在查看可用 Skill",
        read_skill: "正在加载 Skill 正文",
        read_skill_file: "正在读取 Skill 文件",
        set_agent_state: "正在保存创作进度",
        create_primary_script_node: "正在创建主剧本节点",
        create_text_node: "正在创建文本节点",
        update_text_node: "正在更新文本节点",
        update_node: "正在更新节点",
        delete_node: "正在删除节点",
        create_connection: "正在创建连线",
        delete_connection: "正在删除连线",
        create_group: "正在创建分组",
        arrange_nodes: "正在整理画布",
        create_continuation_canvas: "正在保存进度并创建续做画布",
        generate_image: "正在创建图片节点",
        edit_image: "正在创建图片编辑节点",
        generate_video: "正在创建视频节点",
        capture_video_frame: "正在截取视频画面",
        generate_audio: "正在创建音频节点",
        convert_singing_voice: "正在转换歌声音色",
        align_audio_lyrics: "正在提交唱词时间对齐",
        get_audio_lyrics: "正在读取唱词时间",
        get_media_task_status: "正在读取媒体任务",
        create_composition_node: "正在创建成片合成",
        arrange_composition_clips: "正在调整成片顺序",
        submit_composition: "正在提交成片合成",
        get_composition_progress: "正在读取成片进度",
        cancel_composition: "正在取消成片合成",
    };
    return labels[action.name];
}

export function canvasAgentToolTraceEntry(action: CanvasAgentAction, result: CanvasAgentToolResult) {
    const args = action.arguments;
    const text = (value: unknown, max = 96) => typeof value === "string" ? value.replace(/\s+/g, " ").slice(0, max) : "";
    const target = action.name === "query_canvas_nodes"
        ? [text(args.nodeId), text(args.keyword), ...(Array.isArray(args.keywords) ? args.keywords.slice(0, 12).map(value => text(value, 36)) : []), text(args.type)].filter(Boolean).join(" / ") || "节点目录"
        : action.name === "resolve_agent_media_assets" ? `${Array.isArray(args.assets) ? args.assets.length : 0}项素材`
        : action.name === "get_node" ? text(args.nodeId)
        : action.name === "read_skill" || action.name === "read_skill_file" ? text(args.skillId)
        : text(args.title) || text(args.nodeId) || text(args.scopeId) || "";
    const prefix = canvasAgentActionLabel(action).replace(/^正在/, "");
    if (!result.ok) {
        const reason = text(result.message, 180).replace(/((?:api[_ -]?key|token|password|authorization)\s*[:=]\s*)\S+/gi, "$1[已隐藏]");
        return `${prefix}${target ? ` ${target}` : ""} → 失败${result.code ? `（${text(result.code, 48)}）` : ""}${reason ? `：${reason}` : ""}`.slice(0, 240);
    }
    if (action.name === "query_canvas_nodes") {
        const items = Array.isArray(result.items) ? result.items as Array<Record<string, unknown>> : [];
        const examples = items.slice(0, 3).map(item => [text(item.title, 48), text(item.id, 36)].filter(Boolean).join(" ")).filter(Boolean).join("；");
        return `${prefix} ${target} → 命中${Number(result.total) || items.length}项${examples ? `：${examples}` : ""}`.slice(0, 240);
    }
    if (action.name === "resolve_agent_media_assets") {
        const results = Array.isArray(result.results) ? result.results as Array<Record<string, unknown>> : [];
        const found = results.filter(item => item.status === "found").length;
        const missing = results.filter(item => item.status === "missing").length;
        const ambiguous = results.filter(item => item.status === "ambiguous").length;
        return `${prefix} ${target} → 完整扫描${Number(result.scannedNodeCount) || 0}个节点：匹配${found}、缺失${missing}、歧义${ambiguous}`.slice(0, 240);
    }
    if (action.name === "get_canvas_summary") return `读取画布目录 → ${Number(result.nodes && Array.isArray(result.nodes) ? result.nodes.length : 0)}/${Number(result.totalNodes) || 0}项${result.truncated ? "（已分页截取）" : ""}`;
    if (action.name === "read_skill" || action.name === "read_skill_file") return `${prefix} ${text(result.name || result.path || target)} → 成功${typeof result.content === "string" ? `，${result.content.length}字符` : ""}`.slice(0, 240);
    const ids = Array.isArray(result.createdNodeIds) ? result.createdNodeIds.map(id => text(id, 36)).slice(0, 4).join("、") : "";
    const nodeId = text(result.nodeId, 48);
    const taskId = text(result.taskId, 48);
    const state = text(result.status, 32);
    const details = [nodeId && `nodeId=${nodeId}`, ids && `created=${ids}`, taskId && `taskId=${taskId}`, state && `status=${state}`].filter(Boolean).join("；");
    return `${prefix}${target ? ` ${target}` : ""} → 成功${details ? `：${details}` : ""}`.slice(0, 240);
}

export function isCanvasAgentMediaAction(action: CanvasAgentAction) {
    return action.name === "generate_image" || action.name === "edit_image" || action.name === "generate_video" || action.name === "generate_audio" || action.name === "convert_singing_voice";
}

export function userLikelyRequestedCanvasAction(text: string) {
    return /(?:创建|新增|插入|修改|更新|删除|连接|连线|分组|整理|生成|生图|截帧|截取.{0,8}(?:首帧|尾帧|当前帧)|执行|拆成|拆分|放到画布|开始做|(?:做|制作|添加|补充|移除|去掉).{0,8}(?:视频|音频|配音|旁白|唱歌|音色)|(?:原唱|歌曲|歌声).{0,12}(?:换|转换|变成|改成).{0,12}(?:音色|声音))/i.test(text);
}

function extractJsonObject(content: string) {
    const trimmed = stripJsonFence(content);
    const start = trimmed.indexOf("{");
    const end = trimmed.lastIndexOf("}");
    return start >= 0 && end > start ? trimmed.slice(start, end + 1) : "";
}

function stripJsonFence(content: string) {
    return content
        .trim()
        .replace(/^\x60\x60\x60(?:json)?\s*/i, "")
        .replace(/\s*\x60\x60\x60$/, "");
}

function inspectJsonStructure(value: string) {
    const start = value.indexOf("{");
    if (start < 0) return { complete: false, tokens: "" };
    const stack: string[] = [];
    let quote = "";
    let escaped = false;
    let tokens = "";
    let rootEnd = -1;

    for (let index = start; index < value.length; index++) {
        const char = value[index];
        if (rootEnd >= 0) continue;
        if (quote) {
            if (escaped) escaped = false;
            else if (char === "\\") escaped = true;
            else if (char === quote) quote = "";
            continue;
        }
        if (char === '"' || char === "'") {
            quote = char;
            continue;
        }
        if (char === "{" || char === "[") {
            stack.push(char);
            tokens += char;
            continue;
        }
        if (char !== "}" && char !== "]") continue;
        tokens += char;
        const open = stack.pop();
        if ((char === "}" && open !== "{") || (char === "]" && open !== "[")) return { complete: false, tokens };
        if (!stack.length) rootEnd = index;
    }
    return { complete: rootEnd >= 0 && !value.slice(rootEnd + 1).trim(), tokens };
}

function requiredString(value: unknown, key: string) {
    if (typeof value !== "string") throw new Error(key + " 必须是字符串");
    const text = value.trim();
    if (!text) throw new Error(key + " 不能为空");
    return text;
}

function optionalString(value: unknown) {
    if (value === undefined) return "";
    if (typeof value !== "string") throw new Error("可选文本参数必须是字符串");
    return value.trim();
}

function stringArray(value: unknown, key = "节点 ID") {
    if (value === undefined) return [];
    if (!Array.isArray(value)) throw new Error(key + " 必须是字符串数组");
    if (value.length > 50) throw new Error("节点 ID 数组最多允许 50 项，请拆分调用");
    return [
        ...new Set(
            value.map((item) => {
                if (typeof item !== "string" || !item.trim()) throw new Error(key + " 必须是字符串数组");
                return item.trim();
            }),
        ),
    ];
}

function optionalStringArray(value: unknown, key: string) {
    if (value === undefined) return undefined;
    return stringArray(value, key);
}

function positiveNumber(value: unknown) {
    if (value === undefined) return undefined;
    if (typeof value !== "number" || !Number.isFinite(value) || value < 1) throw new Error("数值必须是大于等于 1 的数字");
    return value;
}

function boundedInteger(value: unknown, min: number, max: number) {
    const number = boundedNumber(value, min, max);
    if (number !== undefined && !Number.isInteger(number)) throw new Error("数值必须是整数");
    return number;
}

function boundedNumber(value: unknown, min: number, max: number) {
    if (value === undefined) return undefined;
    if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) throw new Error("数值必须在 " + min + " 到 " + max + " 之间");
    return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
