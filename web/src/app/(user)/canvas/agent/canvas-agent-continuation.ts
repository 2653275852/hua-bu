/** 实现画布 Agent 的续作交接：筛选并继承素材依赖，建立新会话并生成可回查的交接节点。 */

import { CanvasNodeType, type CanvasAssistantSession, type CanvasConnection, type CanvasNodeData } from "../types";
import type { CanvasAgentContext } from "./canvas-agent-context";
import {
    ProductionIndexProjectionError,
    projectProductionIndexForScope,
    remapProductionIndexNodeIds,
    validateProductionIndex,
    productionIndexReadableSummary,
    resolveActiveScriptForScope,
    type ProductionIndex,
} from "./canvas-agent-production-index";

export type CanvasContinuationRequest = {
    session: CanvasAssistantSession; goal: string; nodeIds: string[]; documentNodes: CanvasNodeData[]; newCanvas: boolean;
    title?: string; handoff?: string; scopeId?: string; agentRequestId?: string;
};
export type CanvasContinuationResult = { sessionId: string; prompt: string; canvasId?: string; inheritedCount: number; sourceCount?: number; leftBehindCount?: number };

export function agentContinuationRequest(action: { id: string; arguments: Record<string, unknown> }, session: CanvasAssistantSession, nodes: CanvasNodeData[], id: () => string): CanvasContinuationRequest {
    // 同一交接请求已覆盖当前全部节点时，不再创建空的新画布；先要求 Agent 在现有画布产生进展。
    if (session.continuation?.requestId && nodes.every(n => session.continuation!.nodeIds.includes(n.id)))
        throw new Error("本轮续做尚未产生新节点，不重复迁移；请先在当前画布完成下一批工作。");
    const docs = continuationDocuments(session, nodes, id);
    const goal = String(action.arguments.goal || "").trim();
    const supplied = action.arguments.nodeIds as string[] | undefined;
    if (supplied?.some(nodeId => !nodes.some(n => n.id === nodeId))) throw new Error("继承列表中包含不存在的节点，请先查询真实节点ID");
    const requiredReferences = explicitContinuationReferenceIds(nodes, session);
    const indexNodes = nodes.filter(node => node.metadata?.continuationIndex?.kind === "production_index");
    if (indexNodes.length > 1) throw new Error("画布存在多个制作索引节点，无法确定续做依据；请先处理重复索引");
    const scopeId = typeof action.arguments.scopeId === "string" ? action.arguments.scopeId.trim() : "";
    if (indexNodes.length && !scopeId) throw new Error("画布已有制作索引，迁移前必须读取索引并指定目标 scopeId");
    if (!indexNodes.length && scopeId) throw new Error("指定了 scopeId，但当前画布没有可用的制作索引");
    return { session: structuredClone(session), goal, documentNodes: docs, newCanvas: true,
        nodeIds: [...new Set([...(indexNodes.map(node => node.id)), ...(supplied || suggestedContinuationNodes(nodes, session, [])), ...requiredReferences, ...docs.map(n => n.id)])],
        title: typeof action.arguments.title === "string" ? action.arguments.title : undefined,
        handoff: typeof action.arguments.handoff === "string" ? action.arguments.handoff : undefined,
        ...(scopeId ? { scopeId } : {}),
        agentRequestId: action.id,
    };
}

export const AGENT_CONTINUATION_RULE = "已授权的持续创作任务可用 create_continuation_canvas 自动创建新画布、继承素材并接着做，不需要用户另点续做按钮。进入下一集/阶段或历史过长时，先用 set_agent_state 保存真实计划和正式参考ID，再单独调用该工具：goal 写明授权范围和未完成事项，nodeIds 选择后续所需人物、场景、剧本、当前镜头；用户选择只决定续做起点，不会排除正式登记或素材中明确绑定的参考图/声音，handoff 写明已完成/待做和连续性约束。必须使用真实节点ID；上传文档会保留为文本。素材任务仍在运行时先等任务结束并保存进度，不迁移也不重复提交。不等到输出额度耗尽才交接。工具成功后由系统回传结果、正常结束旧轮次、打开新画布并启动全新会话；不得在旧画布继续生成，也不得无进展反复迁移。咨询或用户明确禁止新画布时不可调用。用户停止后不得自动续做。";

export function continuationAutoStartKey(session?: CanvasAssistantSession | null) {
    const c = session?.continuation;
    return c?.autoStart === "pending" && c.requestId ? c.requestId : null;
}

export function compactContinuationContext(context: CanvasAgentContext, includedIds: string[], excludedIds?: string[]) {
    const ids = new Set(includedIds);
    const excluded = new Set(excludedIds);
    const visible = context.nodes.filter(n => ids.has(n.id) || n.status === "loading" || (excludedIds !== undefined && !excluded.has(n.id)));
    const visibleIds = new Set(visible.map(n => n.id));
    return { ...context,
        selectedNodeIds: context.selectedNodeIds?.filter(id => visibleIds.has(id)) || [],
        tasks: context.tasks?.filter(task => visibleIds.has(task.nodeId)) || [],
        nodes: visible.map(n => ({
            id: n.id, type: n.type, title: n.title, status: n.status, hasMedia: n.hasMedia, taskId: n.taskId, groupId: n.groupId,
            ...(n.continuationIndex ? { continuationIndex: n.continuationIndex } : {}),
        })),
        connections: [],
        agentState: { ...context.agentState, brief: context.agentState.brief?.slice(0, 1500), approvedPlan: context.agentState.approvedPlan?.slice(0, 3000) },
    };
}

export function continuationDocuments(session: CanvasAssistantSession, nodes: CanvasNodeData[], id: () => string) {
    const seen = new Set<string>();
    return session.messages.flatMap(message => (message.references || []).flatMap(ref => {
        if (ref.source !== "document" || !ref.text || seen.has(ref.id)) return [];
        seen.add(ref.id);
        if (nodes.some(n => n.type === CanvasNodeType.Text && n.title === ref.title && n.metadata?.content === ref.text)) return [];
        return [{ id: id(), type: CanvasNodeType.Text, title: ref.title, position: { x: 0, y: 0 }, width: 320, height: 240, metadata: { content: ref.text, status: "success" as const } }];
    }));
}

export function suggestedContinuationNodes(nodes: CanvasNodeData[], session: CanvasAssistantSession, selected: string[]) {
    const byId = new Map(nodes.map(n => [n.id, n]));
    const usable = (n: CanvasNodeData) => !n.title.startsWith("续做交接｜") && n.type !== CanvasNodeType.Group;
    const requiredReferences = explicitContinuationReferenceIds(nodes, session);
    if (selected.length) return [...new Set([...selected, ...requiredReferences])].filter(id => byId.has(id));
    const anchors = new Set([...session.agentState.referenceNodeIds, ...session.agentState.approvedNodeIds]);
    const lastUser = [...session.messages].reverse().find(m => m.role === "user");
    const recentRefs = new Set((lastUser?.references || []).map(r => r.id));
    const chosen = new Set<string>();
    // These are recommendations, not a destructive truncation: explicit selection
    // is never capped. All other nodes remain available in the source canvas.
    const take = (candidates: CanvasNodeData[], max: number) => candidates.filter(usable).slice(-max).forEach(n => chosen.add(n.id));
    explicitContinuationReferenceIds(nodes, session).forEach(id => chosen.add(id));
    nodes
        .filter(node => node.type === CanvasNodeType.Video && finishedContinuationMedia(node))
        .flatMap(node => continuationMediaReferenceIds(node, nodes))
        .filter(id => {
            const reference = byId.get(id);
            return reference && [CanvasNodeType.Image, CanvasNodeType.Panorama, CanvasNodeType.Audio].includes(reference.type) && finishedContinuationMedia(reference);
        })
        .forEach(id => chosen.add(id));
    take(nodes.filter(n => recentRefs.has(n.id)), 6);
    take(nodes.filter(n => anchors.has(n.id) && [CanvasNodeType.Image, CanvasNodeType.Panorama, CanvasNodeType.Audio, CanvasNodeType.Config].includes(n.type)), 8);
    const texts = nodes.filter(n => usable(n) && n.type === CanvasNodeType.Text);
    const scripts = texts.filter(n => !/\.(?:docx?|pdf|txt|md)$/i.test(n.title) && /剧本|脚本|分镜|镜头表|制作稿|storyboard|script/i.test(n.title));
    take(scripts.length ? scripts : texts.filter(n => anchors.has(n.id)), 1);
    take(texts.filter(n => /设定|连续性|总纲|世界观|人物表|场景表/.test(n.title)), 2);
    take(nodes.filter(n => n.type === CanvasNodeType.Config), 1);
    const latestScript = scripts.at(-1);
    const currentStage = latestScript ? nodes.slice(nodes.indexOf(latestScript)) : nodes;
    take(currentStage.filter(n => [CanvasNodeType.Image, CanvasNodeType.Panorama].includes(n.type) && finishedContinuationMedia(n)), 4);
    const unfinished = currentStage.filter(n => usable(n) && [CanvasNodeType.Video, CanvasNodeType.Composition, CanvasNodeType.Image, CanvasNodeType.Audio].includes(n.type) && n.metadata?.status !== "success" && (!n.metadata?.content || ["error", "stopped", "loading", "stopping"].includes(n.metadata?.status || "")));
    take(unfinished, 4);
    const stageClipIds = new Set(currentStage.filter(n => n.type === CanvasNodeType.Video).map(n => n.id));
    const currentStageUncomposed = !!latestScript && !currentStage.some(n => n.type === CanvasNodeType.Composition && finishedContinuationMedia(n) && n.metadata?.composition?.clips.some(clip => stageClipIds.has(clip.nodeId)));
    if (["composition", "review"].includes(session.agentState.phase) || currentStageUncomposed) {
        // Keep the actual current-stage clips for the pending edit. A minimal
        // handoff must not force the agent to regenerate already completed work.
        currentStage.filter(n => [CanvasNodeType.Video, CanvasNodeType.Audio].includes(n.type) && finishedContinuationMedia(n)).forEach(n => chosen.add(n.id));
    }
    if (!chosen.size) take(nodes.filter(n => usable(n) && !!n.metadata?.content), 3);
    return [...chosen];
}

function explicitContinuationReferenceIds(nodes: CanvasNodeData[], session: CanvasAssistantSession) {
    const referenceTypes = new Set([CanvasNodeType.Image, CanvasNodeType.Panorama, CanvasNodeType.Audio, CanvasNodeType.Config]);
    const byId = new Map(nodes.map(node => [node.id, node]));
    return [...new Set([...session.agentState.referenceNodeIds, ...session.agentState.approvedNodeIds])]
        .filter(id => referenceTypes.has(byId.get(id)?.type as CanvasNodeType));
}

const finishedContinuationMedia = (node?: CanvasNodeData) => !!node && [CanvasNodeType.Image, CanvasNodeType.Panorama, CanvasNodeType.Video, CanvasNodeType.Audio, CanvasNodeType.Composition].includes(node.type) && !!node.metadata?.content && !["loading", "stopping", "error", "stopped"].includes(node.metadata?.status || "");

function continuationMediaReferenceIds(node: CanvasNodeData, nodes: CanvasNodeData[]) {
    const byId = new Map(nodes.map(item => [item.id, item]));
    const ids = (node.metadata?.videoPrompt?.references || [])
        .filter(reference => reference.kind === "image" || reference.kind === "audio")
        .map(reference => reference.nodeId);
    for (const id of [node.metadata?.firstFrameNodeId, node.metadata?.lastFrameNodeId]) {
        if (id && [CanvasNodeType.Image, CanvasNodeType.Panorama].includes(byId.get(id)?.type as CanvasNodeType)) ids.push(id);
    }
    for (const field of [node.metadata?.prompt, node.metadata?.content]) for (const match of field?.matchAll(/@\[node:([^\]]+)\]/g) || []) {
        if ([CanvasNodeType.Image, CanvasNodeType.Panorama, CanvasNodeType.Audio].includes(byId.get(match[1])?.type as CanvasNodeType)) ids.push(match[1]);
    }
    return [...new Set(ids)].filter(id => byId.has(id));
}

export function continuationNodeClosure(nodes: CanvasNodeData[], connections: CanvasConnection[], roots: string[]) {
    const byId = new Map(nodes.map(n => [n.id, n]));
    const included = new Set(roots.filter(id => byId.has(id)));
    const selectedGroups = new Set(roots.filter(id => byId.get(id)?.type === CanvasNodeType.Group));
    let changed = true;
    while (changed) {
        changed = false;
        const add = (id: unknown) => { if (typeof id === "string" && byId.has(id) && !included.has(id)) { included.add(id); changed = true; } };
        // A completed media file is independently reusable; its old generation
        // inputs must not recursively import entire previous episodes/batches.
        for (const edge of connections) if (included.has(edge.toNodeId) && !finishedContinuationMedia(byId.get(edge.toNodeId))) add(edge.fromNodeId);
        for (const node of nodes) if (node.metadata?.groupId && selectedGroups.has(node.metadata.groupId)) {
            add(node.id);
            if (node.type === CanvasNodeType.Group && !selectedGroups.has(node.id)) { selectedGroups.add(node.id); changed = true; }
        }
        for (const id of [...included]) {
            const node = byId.get(id);
            const m = node?.metadata;
            if (!m) continue;
            if (finishedContinuationMedia(node)) {
                add(m.groupId);
                // Reuse the finished file without importing its old generation chain, but keep assets explicitly bound to its visual/audio references.
                continuationMediaReferenceIds(node, nodes).forEach(add);
                continue;
            }
            add(m.groupId); add(m.batchRootId); add(m.primaryImageId); add(m.h3SourceVideoNodeId); add(m.firstFrameNodeId); add(m.lastFrameNodeId); add(m.referenceAudioNodeId); add(m.mimoVoiceCloneAudioNodeId);
            if (roots.includes(id)) m.batchChildIds?.forEach(add);
            m.composition?.clips.forEach(c => add(c.nodeId));
            m.composition?.audio.forEach(c => add(c.nodeId));
            m.videoPrompt?.references?.forEach(r => add(r.nodeId));
            for (const field of [m.content, m.prompt, m.composerContent]) for (const match of field?.matchAll(/@\[node:([^\]]+)\]/g) || []) add(match[1]);
        }
    }
    return nodes.filter(n => included.has(n.id));
}

export function buildCanvasContinuation(input: {
    session: CanvasAssistantSession; nodes: CanvasNodeData[]; connections: CanvasConnection[]; rootNodeIds: string[];
    sourceCanvasId: string; sourceTitle: string; goal: string; newCanvas: boolean; id: () => string; handoff?: string; scopeId?: string; agentRequestId?: string;
}) {
    if (!input.goal.trim()) throw new Error("请填写接下来要完成的任务");
    // 新画布不能接管仍在运行的异步任务，否则结果回写仍属于原画布且可能丢失。
    if (input.newCanvas && input.nodes.some(n => n.metadata?.status === "loading" || n.metadata?.status === "stopping"))
        throw new Error("原画布还有运行中的素材任务。请先在当前画布续做，或等任务结束后再创建续做画布。");
    const indexNodes = input.nodes.filter(node => node.metadata?.continuationIndex?.kind === "production_index");
    if (indexNodes.length > 1) throw new Error("画布存在多个制作索引节点，无法安全迁移");
    let sourceIndexNode: CanvasNodeData | undefined;
    let sourceIndex: ProductionIndex | undefined;
    const rootNodeIds = [...input.rootNodeIds];
    if (indexNodes.length) {
        sourceIndexNode = indexNodes[0];
        sourceIndex = sourceIndexNode.metadata?.continuationIndex as ProductionIndex;
        if (!input.scopeId) throw new Error("制作索引迁移缺少目标 scopeId，请先读取索引并明确续做范围");
        const issues = validateProductionIndex(sourceIndex, { existingNodeIds: input.nodes.map(node => node.id) });
        if (issues.length) throw new Error("制作索引校验失败：" + issues.map(issue => `${issue.path}（${issue.message}）`).join("；"));
        const resolution = resolveActiveScriptForScope(sourceIndex, input.scopeId);
        if (resolution.status === "missing_scope") throw new Error(`制作索引不存在目标范围 ${input.scopeId}`);
        if (resolution.status === "conflict") throw new Error(`目标范围剧本版本冲突：${resolution.versionIds.join("、")}`);
        const scope = sourceIndex.scopes.find(item => item.scopeId === input.scopeId)!;
        const requiredNodeIds = [
            sourceIndexNode.id,
            ...(resolution.status === "resolved" ? [resolution.version.nodeId] : []),
            ...scope.workItems.flatMap(item => item.nodeIds),
            ...(scope.nextStep?.nodeIds || []),
        ];
        rootNodeIds.push(...requiredNodeIds);
    } else if (input.scopeId) {
        throw new Error("指定了制作范围，但源画布没有制作索引节点");
    }
    const chosen = continuationNodeClosure(input.nodes, input.connections, [...new Set(rootNodeIds)]);
    if (!chosen.length) throw new Error("请至少选择一个要继承的节点或文档");
    const remap = new Map(chosen.map(n => [n.id, input.newCanvas ? input.id() : n.id]));
    const inheritedReferenceIds = new Set([
        ...explicitContinuationReferenceIds(input.nodes, input.session),
        ...chosen.filter(node => [CanvasNodeType.Image, CanvasNodeType.Panorama, CanvasNodeType.Audio].includes(node.type)).map(node => node.id),
        ...chosen.flatMap(node => continuationMediaReferenceIds(node, input.nodes)),
    ]);
    // 节点 ID 不只出现在连线上，也嵌在分组、合成、参考和提示词引用字段中，统一重写才能保持新画布关系有效。
    const idFields = new Set(["id", "nodeId", "nodeIds", "fromNodeId", "toNodeId", "groupId", "batchRootId", "primaryImageId", "batchChildIds", "h3SourceVideoNodeId", "firstFrameNodeId", "lastFrameNodeId", "referenceAudioNodeId", "mimoVoiceCloneAudioNodeId"]);
    const rewrite = (value: unknown, key = ""): unknown => {
        if (typeof value === "string") {
            if (idFields.has(key) && remap.has(value)) return remap.get(value)!;
            if (value.includes("@[node:")) return value.replace(/@\[node:([^\]]+)\]/g, (all, id) => remap.has(id) ? "@[node:" + remap.get(id) + "]" : all);
            return value;
        }
        if (Array.isArray(value)) return value.map(item => rewrite(item, key));
        if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, rewrite(v, k)]));
        return value;
    };
    const projectedIndex = sourceIndex && input.scopeId
        ? projectProductionIndexForScope(sourceIndex, input.scopeId, chosen.map(node => node.id))
        : undefined;
    const inherited = chosen.map(source => {
        const node = rewrite(structuredClone(source)) as CanvasNodeData;
        if (projectedIndex && sourceIndexNode?.id === source.id) {
            const mappedIndex = remapProductionIndexNodeIds(projectedIndex, remap);
            mappedIndex.revision = sourceIndex!.revision + 1;
            mappedIndex.updatedAt = new Date().toISOString();
            node.metadata = {
                ...node.metadata,
                continuationIndex: mappedIndex,
                content: productionIndexReadableSummary(mappedIndex),
                summary: `续做索引：${input.scopeId}；保留该范围有效剧本、节点关系和下一步。`,
            };
        }
        if (input.newCanvas && node.metadata) {
            const m = node.metadata;
            // Reuse finished media by storage URL; a new canvas never owns the old task.
            for (const key of ["clientTaskId", "taskBackend", "taskRecovery", "imageTaskId", "imageTaskResultId", "audioTaskId", "audioTaskResultId", "videoTaskId", "videoTaskVideoId", "videoTaskTranslation", "compositionTaskId", "compositionStage", "videoTaskState", "videoQueueCount", "videoQueueUpdatedAt", "videoGenerationSnapshot", "videoPrompt"] as const) delete m[key];
            if (finishedContinuationMedia(source)) {
                for (const key of ["batchRootId", "batchChildIds", "primaryImageId", "h3SourceVideoNodeId", "h3SourceVideo", "referenceAudioNodeId", "mimoVoiceCloneAudioNodeId", "firstFrameNodeId", "lastFrameNodeId"] as const) delete m[key];
                if (m.composition && ![...m.composition.clips, ...m.composition.audio].every(c => [...remap.values()].includes(c.nodeId))) delete m.composition;
                for (const key of ["prompt", "composerContent"] as const) {
                    const text = m[key];
                    if (typeof text === "string") m[key] = text.replace(/@\[node:([^\]]+)\]/g, (all, oldId) => [...remap.values()].includes(oldId) ? all : input.nodes.find(n => n.id === oldId)?.title || "原画布参考素材");
                }
            }
            if (m.status !== "error") m.status = m.content ? "success" : "idle";
        }
        return node;
    });
    const connections = input.connections.filter(e => remap.has(e.fromNodeId) && remap.has(e.toNodeId)).map(e => ({
        ...e, id: input.newCanvas ? input.id() : e.id, fromNodeId: remap.get(e.fromNodeId)!, toNodeId: remap.get(e.toNodeId)!,
    }));
    const lines = inherited.map(n => {
        const m = n.metadata;
        const task = m?.videoTaskId || m?.imageTaskId || m?.audioTaskId || m?.compositionTaskId;
        return JSON.stringify({ id: n.id, type: n.type, title: n.title, status: m?.status || "idle", hasContent: !!m?.content, ...(task ? { taskId: task } : {}) });
    });
    const recent = input.session.messages.slice(-2).filter(m => m.text).map(m => ({ role: m.role, status: m.status, text: m.text.slice(0, 600) }));
    const short = (text: string | undefined, max: number) => !text ? "无" : text.length <= max ? text : text.slice(0, max) + "（其余内容留在原画布，按需回查）";
    const handoff = ["【续做交接清单｜依据画布真实快照生成，不推测完成情况】", "来源画布：" + input.sourceTitle + "（" + input.sourceCanvasId + "）",
        "接下来要完成：\n" + input.goal.trim(), "原计划：\n" + short(input.session.agentState.approvedPlan, 2400),
        "现有简报：\n" + short(input.session.agentState.brief, 1200),
        "Agent交接说明（历史资料，必须依据真实节点核实）：\n" + short(input.handoff, 2400),
        "先读取本轮所需剧本、人物和场景依据，核对已有任务状态，只做未完成部分；不得重复提交已有任务。按小批次执行，汇报完成、等待和下一步。异步任务未完成时保留 ID，不逐个高频轮询。success 仅表示生成成功，不代表用户审核通过。正文和媒体保存在节点，本目录不能替代全文。长文本get_node返回nextTextOffset时，可按位置继续读取；先定位本次所需章节，不要一次读完所有素材。",
        "最近交流摘录（仅历史说明，可能截取，不替代实际任务状态；节点ID以本目录为准）：", JSON.stringify(rewrite(recent)),
        "本轮正式参考素材（必须按这些当前节点ID复用，生视频时绑定为实际参考输入）：", [...inheritedReferenceIds].filter(id => remap.has(id)).map(id => remap.get(id)!).join("、") || "无已登记参考",
        "继承节点目录（按需 get_node 查询）：", ...lines,
        ...(input.newCanvas ? ["旧ID到当前ID对照（历史说明可能仍含旧ID，执行时必须用当前ID）：", JSON.stringify(Object.fromEntries(remap))] : [])].join("\n");
    const maxX = Math.max(0, ...inherited.map(n => n.position.x + n.width));
    const handoffNode: CanvasNodeData = { id: input.id(), type: CanvasNodeType.Text, title: "续做交接｜" + input.sourceTitle,
        position: { x: maxX + 100, y: 0 }, width: 420, height: 320, metadata: { content: handoff, status: "success" } };
    const state = structuredClone(input.session.agentState);
    state.approvedNodeIds = state.approvedNodeIds.filter(id => remap.has(id)).map(id => remap.get(id)!);
    state.referenceNodeIds = [...new Set([handoffNode.id, ...state.referenceNodeIds.filter(id => remap.has(id)), ...inheritedReferenceIds].filter(id => remap.has(id)).map(id => remap.get(id)!))];
    const relevantTasks = new Set(chosen.flatMap(n => [n.metadata?.videoTaskId, n.metadata?.imageTaskId, n.metadata?.audioTaskId, n.metadata?.compositionTaskId, n.metadata?.clientTaskId]).filter((id): id is string => !!id));
    state.brief = state.brief?.slice(0, 1200);
    state.approvedPlan = state.approvedPlan?.slice(0, 2400);
    // 新画布只继承已完成媒体，不继承原任务句柄；原画布内新会话则保留仍相关的任务。
    state.pendingTaskIds = input.newCanvas ? [] : state.pendingTaskIds.filter(id => relevantTasks.has(id));
    state.completedTaskIds = [];
    const leftBehindCount = input.nodes.length - chosen.length;
    const reduction = input.newCanvas
        ? "已创建精简续做画布：原 " + input.nodes.length + " 个节点，带入 " + inherited.length + " 个，另加 1 个交接节点；其余 " + leftBehindCount + " 个留在原画布。"
        : "已新建续做会话：原画布 " + input.nodes.length + " 个节点保持不变；新会话按需查看 " + inherited.length + " 个节点，另加 1 个交接节点。这是会话减负，不是画布精简。";
    const now = new Date().toISOString();
    const session: CanvasAssistantSession = {
        id: input.id(), title: "续做｜" + input.goal.trim().slice(0, 18), provider: input.session.provider,
        messages: [{ id: input.id(), role: "assistant", status: "waiting", text: reduction + (input.agentRequestId ? "Agent 将自动接着执行已授权目标。" : "核对下方续做目标后发送。") }],
        agentState: state, protocolMessages: [], activeSkills: input.session.activeSkills,
        continuation: { sourceCanvasId: input.sourceCanvasId, handoffNodeId: handoffNode.id, nodeIds: [...inherited.map(n => n.id), handoffNode.id], goal: input.goal.trim(),
            sourceNodeCount: input.nodes.length, leftBehindCount, newCanvas: input.newCanvas, excludedNodeIds: input.newCanvas ? [] : input.nodes.filter(n => !remap.has(n.id)).map(n => n.id),
            sourceSessionId: input.session.id, ...(input.agentRequestId ? { requestId: input.agentRequestId, autoStart: "pending" as const } : {}) },
        contextCheckpoint: ["续做交接节点：" + handoffNode.id, "用户目标：" + input.goal.trim(), "先 get_node 读取交接清单，再按需查询节点。不要重读整段旧聊天，不要重复生成。"].join("\n"),
        createdAt: now, updatedAt: now,
    };
    return { nodes: [...inherited, handoffNode], connections, session, handoffNode, inheritedCount: inherited.length, sourceCount: input.nodes.length, leftBehindCount,
        prompt: "请按续做交接节点 " + handoffNode.id + " 接着完成：\n" + input.goal.trim() };
}
