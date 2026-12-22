/** 将网页 Agent 请求映射为初始上下文视图和最小可用工具组。 */

import type { CanvasAgentPhase } from "../types";
import type { CanvasAgentContext } from "./canvas-agent-context";
import { routeCanvasAgentMethods } from "./canvas-agent-method-routing";
import { isExplicitFullEpisodeProductionRequest } from "./canvas-agent-stage-flow";
import {
    CANVAS_AGENT_REQUEST_TOOLS,
    CANVAS_AGENT_SKILL_DISCOVERY_TOOLS,
    CANVAS_AGENT_SKILL_FILE_TOOL,
    CANVAS_AGENT_INDEX_TOOLS,
    canvasAgentToolRegistryEntry,
    type CanvasAgentToolDefinition,
} from "./canvas-agent-tools";

export type CanvasAgentRequestKind = "conversation" | "node_inspection" | "creation" | "continuation" | "audit";

export const CANVAS_AGENT_TOOL_GROUPS = ["text", "image", "video", "audio", "composition", "management", "continuation", "generation", "index"] as const;
export type CanvasAgentToolGroup = (typeof CANVAS_AGENT_TOOL_GROUPS)[number] | "index_read";

const CORE_READ_TOOLS = [
    "get_canvas_summary", "get_selected_nodes", "query_canvas_nodes", "resolve_agent_media_assets", "get_node",
    "get_upstream_nodes", "get_downstream_nodes", "get_connected_nodes",
    "get_generation_task", "get_media_task_status",
];

const TOOL_GROUPS: Record<CanvasAgentToolGroup, string[]> = {
    text: ["create_primary_script_node", "create_text_node", "update_text_node", "update_node", "create_connection"],
    image: ["generate_image", "edit_image"],
    video: ["generate_video", "capture_video_frame"],
    audio: ["generate_audio", "convert_singing_voice", "align_audio_lyrics", "get_audio_lyrics"],
    composition: ["create_composition_node", "arrange_composition_clips", "submit_composition", "get_composition_progress", "cancel_composition"],
    management: ["delete_node", "delete_connection", "create_group", "arrange_nodes"],
    continuation: ["create_continuation_canvas", "set_agent_state"],
    generation: ["get_generation_config", "list_generation_capabilities"],
    index: [],
    index_read: ["get_production_index"],
};

export function requestNeedsProductionIndex(kind: CanvasAgentRequestKind, userText: string, context: CanvasAgentContext) {
    const mentionsIndex = /(?:制作索引|制作进度|项目进度|剧本版本|版本采用|activeScript|productionIndex)/i.test(userText);
    const hasIndex = context.nodes.some((node) => node.continuationIndex && typeof node.continuationIndex === "object");
    const longProjectCreation = kind === "creation" && /(?:\d+\s*(?:到|至|[-—~])\s*\d+\s*集|\d+\s*集(?:短剧|系列)|\d+\s*(?:期|阶段|批)|多集|系列短剧|长项目|全剧|跨集)/.test(userText);
    const firstFullEpisodeProduction = kind === "creation" && isExplicitFullEpisodeProductionRequest(userText);
    return mentionsIndex || kind === "continuation" && hasIndex || kind === "creation" && (hasIndex || longProjectCreation || firstFullEpisodeProduction);
}

export function classifyCanvasAgentRequest(phase: CanvasAgentPhase, userText: string, context: CanvasAgentContext): CanvasAgentRequestKind {
    const text = userText.trim();
    if (/(?:全画布|整个画布|全部节点|盘点|逐个检查|全面检查|完整审查)/.test(text)) return "audit";
    if (isExplicitFullEpisodeProductionRequest(text)) return "creation";
    if (/(?:迁移|续做画布|新画布继续|继承到新画布|下一集|下一阶段|下一批分镜|跨集续做|长项目续做|继续(?:制作|做|完成|拍摄|推进).{0,12}(?:集|阶段|批|分镜|镜头|项目))/i.test(text)
        || /^(?:继续|继续吧|下一步|接着做|开始吧|按计划继续)[。！!\s]*$/.test(text) && context.agentState.phase !== "intake") return "continuation";

    const inquiry = /^(?:为什么|怎么回事|是什么|是否|有没有|我发现|看看|查看|读取|分析|解释|说明|查询|帮我看|你看)/.test(text);
    const explicitAction = /(?:请你|帮我|给我|现在(?:开始|直接)?|开始|直接|我要|需要你|修复下|改一下|更新下|创建一个|新增一个|建立|创建|删除|生成一个|制作一个|继续制作|写入画布)/.test(text);
    if (inquiry && !explicitAction) {
        if (context.selectedNodeIds.length || /(?:节点|提示词|剧本|台词|镜头|模型|工作流|任务|连线|画布)/.test(text)) return "node_inspection";
        return "conversation";
    }
    const methods = routeCanvasAgentMethods(phase, text, context);
    if (methods.script || methods.assets || methods.storyboard || methods.image || methods.video || methods.audio || methods.composition || methods.organize
        || /(?:创建|新增|建立|修改|更新|删除|整理|排列|生成|生图|截取|截帧|合成|继续制作|写入画布)/.test(text)) return "creation";
    if (context.selectedNodeIds.length || /(?:这个节点|选中节点|提示词|剧本原文|台词原文|上下游|连线|任务状态|为什么.*失败|报错|读取.*节点|查看.*节点)/.test(text)) return "node_inspection";
    return "conversation";
}

export function canvasAgentRequestCapabilities(phase: CanvasAgentPhase, userText: string, context: CanvasAgentContext) {
    const route = routeCanvasAgentMethods(phase, userText, context);
    const groups = new Set<CanvasAgentToolGroup>();
    if (route.script || route.assets || route.storyboard || /(?:文本节点|剧本|分镜|镜头|写入)/.test(userText)) groups.add("text");
    if (route.image) groups.add("image");
    if (route.video) groups.add("video");
    if (route.audio) groups.add("audio");
    if (route.composition) groups.add("composition");
    if (route.organize || /(?:删除节点|删除连线|分组|排列节点|整理画布)/.test(userText)) groups.add("management");
    if (/(?:模型能力|模型配置|工作流|当前参数)/.test(userText)) groups.add("generation");
    return { route, groups: [...groups] };
}

export function canvasAgentInitialToolGroups(kind: CanvasAgentRequestKind, phase: CanvasAgentPhase, userText: string, context: CanvasAgentContext): Set<CanvasAgentToolGroup> {
    const groups = new Set<CanvasAgentToolGroup>();
    if (requestNeedsProductionIndex(kind, userText, context)) {
        const explicitIndexWrite = /(?:创建|建立|更新|记录|标记).{0,12}(?:制作索引|剧本版本|审核状态)/.test(userText);
        groups.add(kind === "creation" || kind === "continuation" || explicitIndexWrite ? "index" : "index_read");
    }
    if (kind === "continuation") {
        groups.add("continuation");
        groups.add("text");
        canvasAgentRequestCapabilities(phase, userText, context).groups.forEach((group) => groups.add(group));
        return groups;
    }
    if (kind !== "creation") {
        if (/(?:模型能力|模型配置|工作流|当前参数)/.test(userText)) groups.add("generation");
        return groups;
    }
    for (const group of canvasAgentRequestCapabilities(phase, userText, context).groups) groups.add(group);
    if (requestNeedsProductionIndex(kind, userText, context)) groups.add("generation");
    return groups;
}

export function canvasAgentToolsForRequest(
    groups: Set<CanvasAgentToolGroup>,
    options: { skillFileToolAvailable?: boolean; includeRequestTools?: boolean } = {},
): CanvasAgentToolDefinition[] {
    const names = new Set<string>(CORE_READ_TOOLS);
    if (groups.has("generation")) TOOL_GROUPS.generation.forEach((name) => names.add(name));
    for (const group of groups) TOOL_GROUPS[group].forEach((name) => names.add(name));
    const selected = [...names].map((name) => canvasAgentToolRegistryEntry(name)?.definition).filter((tool): tool is CanvasAgentToolDefinition => Boolean(tool));
    const result = [...selected, ...CANVAS_AGENT_SKILL_DISCOVERY_TOOLS];
    if (groups.has("index")) result.push(...CANVAS_AGENT_INDEX_TOOLS);
    if (groups.has("index_read") && !groups.has("index")) result.push(...CANVAS_AGENT_INDEX_TOOLS.filter((tool) => tool.function.name === "get_production_index"));
    if (options.skillFileToolAvailable) result.push(CANVAS_AGENT_SKILL_FILE_TOOL);
    if (options.includeRequestTools !== false) result.push(...CANVAS_AGENT_REQUEST_TOOLS);
    return result;
}

