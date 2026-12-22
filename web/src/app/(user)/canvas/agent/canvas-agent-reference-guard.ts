/** 为 Agent 工具补齐缺省节点/素材引用，并在单节点操作缺少目标时返回可恢复错误。 */

import type { CanvasAgentAction, CanvasAgentToolResult } from "./canvas-agent-tools";

const SINGLE_NODE_ACTIONS = new Set<CanvasAgentAction["name"]>([
    "get_node",
    "capture_video_frame",
    "get_upstream_nodes",
    "get_downstream_nodes",
    "get_connected_nodes",
    "get_generation_task",
    "get_media_task_status",
    "align_audio_lyrics",
    "get_audio_lyrics",
    "update_text_node",
    "update_node",
    "delete_node",
    "arrange_composition_clips",
    "submit_composition",
    "get_composition_progress",
    "cancel_composition",
]);

const SOURCE_NODE_ACTIONS = new Set<CanvasAgentAction["name"]>([
    "create_primary_script_node",
    "create_text_node",
    "generate_image",
    "edit_image",
    "generate_video",
    "generate_audio",
]);

const NODE_LIST_ACTIONS = new Set<CanvasAgentAction["name"]>(["create_group", "arrange_nodes"]);

export function seedCanvasAgentReferenceArguments(name: unknown, args: unknown, referenceNodeIds: string[]): unknown {
    const references = [...new Set(referenceNodeIds.map((nodeId) => nodeId.trim()).filter(Boolean))];
    if (!references.length || typeof name !== "string" || (args !== undefined && (!args || typeof args !== "object" || Array.isArray(args)))) return args;
    const input = { ...((args || {}) as Record<string, unknown>) };
    if (SOURCE_NODE_ACTIONS.has(name as CanvasAgentAction["name"]) && input.sourceNodeIds === undefined) input.sourceNodeIds = references;
    // 删除或提交操作会产生实际副作用，不能根据选中/引用节点猜测目标。
    if (references.length === 1 && SINGLE_NODE_ACTIONS.has(name as CanvasAgentAction["name"]) && input.nodeId === undefined && !["delete_node", "submit_composition", "cancel_composition"].includes(name)) input.nodeId = references[0];
    if (NODE_LIST_ACTIONS.has(name as CanvasAgentAction["name"]) && input.nodeIds === undefined) input.nodeIds = references;
    return input;
}

export type CanvasAgentReferenceGuardResult =
    | { ok: true; action: CanvasAgentAction }
    | { ok: false; result: CanvasAgentToolResult };

export function bindCanvasAgentActionToReferences(action: CanvasAgentAction, referenceNodeIds: string[]): CanvasAgentReferenceGuardResult {
    const references = [...new Set(referenceNodeIds.map((nodeId) => nodeId.trim()).filter(Boolean))];
    if (!references.length) return { ok: true, action };

    // 引用只补缺省参数，不限制显式目标；Agent 可继续操作前序工具新建的节点。
    const args = seedCanvasAgentReferenceArguments(action.name, action.arguments, references) as CanvasAgentAction["arguments"];
    if (SINGLE_NODE_ACTIONS.has(action.name) && !args.nodeId) return mismatch(action.name, "", references);
    return { ok: true, action: { ...action, arguments: args } };
}

function mismatch(actionName: CanvasAgentAction["name"], requestedNodeId: string, references: string[]): CanvasAgentReferenceGuardResult {
    return {
        ok: false,
        result: {
            ok: false,
            code: "referenced_node_mismatch",
            message:
                "工具 " + actionName + " 请求的节点" +
                (requestedNodeId ? " " + requestedNodeId : "") +
                " 缺少明确的目标节点。用户本轮引用的节点 ID：" + references.join("、") + "。请确定操作目标并传入真实节点 ID，不得按显示序号猜测。",
            referenceNodeIds: references,
            requestedNodeId,
        },
    };
}
