/** 构建并序列化画布 Agent 上下文：按优先级保留节点摘要、生成配置和未完成任务。 */

import { generationErrorMessage } from "@/lib/generation-error";
import { speechModelForConfig, speechValues, type SpeechModelConfig } from "@/lib/speech-model";
import { isGlmTtsModel } from "@/lib/audio-generation";
import { isGrok2APITtsConfig } from "@/lib/grok-tts";
import { isGeminiConfig, isGeminiTtsModel } from "@/lib/gemini";
import { supportsVideoAudioGeneration } from "@/lib/video-model-capabilities";
import { h3DurationCapabilities, h3VideoSettings, h3WorkflowNumber } from "@/lib/h3-workflow";
import { workflowDisplayName } from "@/lib/workflow-display-name";
import { type AiConfig } from "@/stores/use-config-store";
import { CanvasNodeType, type CanvasAgentState, type CanvasConnection, type CanvasNodeData } from "../types";
import { canvasAgentH3Workflow, canvasAgentH3Workflows } from "./canvas-agent-h3";
import { canvasAgentIndexEntry, canvasAgentNodeIndex } from "./canvas-agent-node-index";

export type CanvasAgentContextNode = {
    id: string;
    type: CanvasNodeType;
    title: string;
    text?: string;
    mediaUrl?: string;
    hasMedia?: boolean;
    status?: string;
    prompt?: string;
    summary?: string;
    summaryKind?: "provided" | "source_excerpt";
    textLength?: number;
    promptLength?: number;
    contentVersion?: string;
    mediaDurationSeconds?: number | null;
    requestedDurationSeconds?: number | null;
    model?: string;
    size?: string;
    seconds?: string;
    generateAudio?: string;
    taskId?: string;
    error?: string;
    groupId?: string;
    workflowRef?: import("@/lib/workflow-channel").WorkflowRef;
    h3Workflow?: import("@/lib/h3-workflow").H3WorkflowInput;
    videoDialogue?: import("@/lib/video-dialogue").VideoDialogue;
    audioPurpose?: string;
    lyricAlignmentTaskId?: string;
    hasTimedLyrics?: boolean;
    h3SourceVideoNodeId?: string;
    composition?: import("../utils/canvas-composition").CompositionConfig;
    compositionStage?: string;
    continuationIndex?: unknown;
};

export type CanvasAgentContext = {
    /** 完整轻量目录只供运行时代码核对进度，serializeCanvasAgentContext不会将其全量发送给模型。 */
    progressNodes?: Array<Pick<CanvasAgentContextNode, "id" | "type" | "title" | "status" | "hasMedia" | "taskId"> & { productionScopeId?: string; productionRole?: string; sourceNodeIds?: string[]; scriptFingerprint?: string; error?: string; groupId?: string }>;
    project: {
        id: string;
        title: string;
        nodeCount: number;
        connectionCount: number;
    };
    agentState: CanvasAgentState;
    selectedNodeIds: string[];
    nodes: CanvasAgentContextNode[];
    connections: CanvasConnection[];
    generation: {
        autoGenerateMedia: boolean;
        textModel: string;
        imageModel: string;
        videoModel: string;
        videoWorkflowRef?: import("@/lib/workflow-channel").WorkflowRef;
        h3Workflow?: import("@/lib/h3-workflow").H3WorkflowInput;
        h3Workflows: ReturnType<typeof canvasAgentH3Workflows>;
        audioModel: string;
        imageQuality: string;
        imageSize: string;
        videoQuality: string;
        videoSize: string;
        imageCount: string;
        videoSeconds: string;
        videoDuration?: ReturnType<typeof h3DurationCapabilities>;
        videoGenerateAudio: string;
        videoSupportsAudio: boolean;
        compositionAvailable: boolean;
        audioCapabilities?: SpeechModelConfig;
        audioInstructions: string;
        audioVoice: string;
        audioLanguage: string;
        audioFormat: string;
        audioSpeed: string;
    };
    tasks: Array<{
        nodeId: string;
        type: CanvasNodeType;
        status: string;
        taskId: string;
        progress?: number;
        error?: string;
    }>;
};

type BuildCanvasAgentContextInput = {
    projectId: string;
    projectTitle: string;
    nodes: CanvasNodeData[];
    connections: CanvasConnection[];
    selectedNodeIds: Iterable<string>;
    config: AiConfig;
    autoGenerateMedia: boolean;
    agentState: CanvasAgentState;
};

const MAX_CONTEXT_NODES = 120;
const MAX_TEXT_LENGTH = 4000;

export type CanvasAgentContextRequestKind = "conversation" | "node_inspection" | "creation" | "continuation" | "audit";

export type CanvasAgentContextProjection = {
    requestKind?: CanvasAgentContextRequestKind;
    userText?: string;
    capabilities?: string[];
};

export function buildCanvasAgentContext(input: BuildCanvasAgentContextInput): CanvasAgentContext {
    const selectedNodeIds = Array.from(input.selectedNodeIds);
    // 先保留用户当前关注、已批准或指定为参考的节点及相关端点，再用其他节点补足上限，避免大画布挤掉当前任务上下文。
    const selectedIds = new Set(selectedNodeIds);
    const approvedIds = new Set(input.agentState.approvedNodeIds);
    const referenceIds = new Set(input.agentState.referenceNodeIds);
    const indexIds = new Set(input.nodes.filter((node) => node.metadata?.continuationIndex?.kind === "production_index").map((node) => node.id));
    const prioritizedIds = new Set<string>([...selectedNodeIds, ...input.agentState.approvedNodeIds, ...input.agentState.referenceNodeIds]);
    indexIds.forEach((id) => prioritizedIds.add(id));
    input.connections.forEach((connection) => {
        if (prioritizedIds.has(connection.fromNodeId) || prioritizedIds.has(connection.toNodeId)) {
            prioritizedIds.add(connection.fromNodeId);
            prioritizedIds.add(connection.toNodeId);
        }
    });
    input.nodes.forEach((node) => {
        if (node.metadata?.status === "loading" || node.metadata?.status === "error") prioritizedIds.add(node.id);
    });

    const allOrderedNodes = [
        ...input.nodes.filter((node) => selectedIds.has(node.id)),
        ...input.nodes.filter((node) => !selectedIds.has(node.id) && approvedIds.has(node.id)),
        ...input.nodes.filter((node) => !selectedIds.has(node.id) && !approvedIds.has(node.id) && referenceIds.has(node.id)),
        ...input.nodes.filter((node) => indexIds.has(node.id) && !selectedIds.has(node.id) && !approvedIds.has(node.id) && !referenceIds.has(node.id)),
        ...input.nodes.filter((node) => !prioritizedIds.has(node.id) && ["loading", "stopping", "error"].includes(node.metadata?.status || "")),
        ...input.nodes.filter((node) => !prioritizedIds.has(node.id) && !["loading", "stopping", "error"].includes(node.metadata?.status || "")),
    ];
    const protectedNodes = allOrderedNodes.filter((node) => selectedIds.has(node.id) || indexIds.has(node.id));
    const protectedIds = new Set(protectedNodes.map((node) => node.id));
    const orderedNodes = [...protectedNodes, ...allOrderedNodes.filter((node) => !protectedIds.has(node.id)).slice(0, MAX_CONTEXT_NODES)];
    const includedIds = new Set(orderedNodes.map((node) => node.id));
    const videoModel = input.config.videoModel || input.config.model;
    const h3Number = h3WorkflowNumber(input.config.videoWorkflowRef);
    const h3 = canvasAgentH3Workflow(input.config, h3Number);
    const h3Settings = h3Number ? h3VideoSettings(h3, h3Number) : undefined;
    const audioModel = input.config.audioModel;
    const audioConfig = { ...input.config, model: audioModel, activeChannelId: input.config.audioChannelId || input.config.activeChannelId };
    const speech = speechModelForConfig(audioConfig, audioModel);
    const speechDefaults = speech ? speechValues(audioConfig, speech) : undefined;
    const grokTts = isGrok2APITtsConfig(audioConfig, audioModel);
    const sourceIds = new Map<string, string[]>();
    for (const edge of input.connections) {
        const incoming = sourceIds.get(edge.toNodeId) || [];
        incoming.push(edge.fromNodeId);
        sourceIds.set(edge.toNodeId, incoming);
    }
    const scriptIds = new Set(input.nodes.flatMap(node => node.metadata?.continuationIndex?.scriptVersions?.map(version => version.nodeId) || []));
    // 只对索引登记的原文作轻量变更指纹，不保存原文到执行台账。此指纹不用于安全校验。
    const scriptFingerprint = (text: string) => {
        let value = 2166136261;
        for (let i = 0; i < text.length; i++) value = Math.imul(value ^ text.charCodeAt(i), 16777619);
        return text.length + ":" + (value >>> 0).toString(16);
    };

    return {
        progressNodes: input.nodes.map((node) => ({
            id: node.id, type: node.type, title: node.title, status: node.metadata?.status,
            hasMedia: node.type !== CanvasNodeType.Text ? Boolean(node.metadata?.content) : undefined,
            taskId: mediaTaskId(node) || undefined,
            productionScopeId: node.metadata?.productionScopeId, productionRole: node.metadata?.productionRole,
            groupId: node.metadata?.groupId,
            sourceNodeIds: sourceIds.get(node.id),
            scriptFingerprint: scriptIds.has(node.id) ? scriptFingerprint(node.metadata?.content || "") : undefined,
            error: node.metadata?.errorDetails?.slice(0, 300),
        })),
        project: {
            id: input.projectId,
            title: input.projectTitle,
            nodeCount: input.nodes.length,
            connectionCount: input.connections.length,
        },
        agentState: input.agentState,
        selectedNodeIds,
        nodes: orderedNodes.map(summarizeNode),
        connections: input.connections.filter((connection) => includedIds.has(connection.fromNodeId) && includedIds.has(connection.toNodeId)),
        generation: {
            autoGenerateMedia: input.autoGenerateMedia,
            textModel: input.config.textModel || input.config.model,
            imageModel: input.config.imageModel || input.config.model,
            videoModel: workflowDisplayName(input.config, input.config.videoWorkflowRef, videoModel),
            videoWorkflowRef: input.config.videoWorkflowRef,
            h3Workflow: h3Number ? h3 : undefined,
            h3Workflows: canvasAgentH3Workflows(input.config),
            audioModel,
            imageQuality: input.config.quality,
            imageSize: input.config.size,
            videoQuality: h3Settings?.vquality || input.config.vquality,
            videoSize: h3Settings?.videoSize || input.config.videoSize,
            imageCount: input.config.canvasImageCount || input.config.count,
            videoSeconds: h3Number === 2 ? "跟随独立源视频" : h3Settings?.videoSeconds || input.config.videoSeconds,
            videoDuration: h3Number ? h3DurationCapabilities(h3) : undefined,
            videoGenerateAudio: h3Number ? "true" : input.config.videoGenerateAudio,
            videoSupportsAudio: Boolean(h3Number) || supportsVideoAudioGeneration(videoModel),
            compositionAvailable: true,
            audioCapabilities: speech,
            audioInstructions: input.config.audioInstructions,
            audioVoice: speechDefaults ? speechDefaults.voice : isGeminiTtsModel(audioModel) && isGeminiConfig(audioConfig, audioModel) ? input.config.geminiTtsVoice : isGlmTtsModel(audioModel) ? input.config.glmTtsVoice : grokTts ? input.config.grokTtsVoice : input.config.audioVoice,
            audioLanguage: grokTts ? input.config.grokTtsLanguage : "",
            audioFormat: speechDefaults ? speechDefaults.format : isGlmTtsModel(audioModel) ? input.config.glmTtsFormat : grokTts ? input.config.grokTtsFormat : input.config.audioFormat,
            audioSpeed: speechDefaults ? String(speechDefaults.speed ?? "") : isGlmTtsModel(audioModel) ? input.config.glmTtsSpeed : grokTts ? input.config.grokTtsSpeed : input.config.audioSpeed,
        },
        tasks: orderedNodes.flatMap((node) => {
            const taskId = mediaTaskId(node);
            if (!taskId) return [];
            return [
                {
                    nodeId: node.id,
                    type: node.type,
                    status: node.metadata?.status || "idle",
                    taskId,
                    progress: node.metadata?.progress,
                    error: node.metadata?.errorDetails ? generationErrorMessage(node.metadata.errorDetails) : undefined,
                },
            ];
        }),
    };
}

export function serializeCanvasAgentContext(context: CanvasAgentContext, projection: CanvasAgentContextProjection = {}) {
    const requestKind = projection.requestKind || "creation";
    const selectedIds = new Set(context.selectedNodeIds || []);
    const focusIds = new Set<string>(selectedIds);
    const searchTerms = contextSearchTerms(projection.userText || "");
    const capabilities = new Set(projection.capabilities || []);
    const matches = (node: CanvasAgentContextNode) => searchTerms.some((term) => `${node.title} ${node.summary || ""}`.toLocaleLowerCase().includes(term));
    const ranked = [...(context.nodes || [])].sort((left, right) => {
        const score = (node: CanvasAgentContextNode) => (selectedIds.has(node.id) ? 1000 : 0) + (matches(node) ? 100 : 0) + (node.continuationIndex ? 80 : 0) + (["loading", "stopping", "error"].includes(node.status || "") ? 30 : 0);
        return score(right) - score(left);
    });

    let nodeLimit = 120;
    if (requestKind === "conversation") nodeLimit = 12;
    else if (requestKind === "node_inspection") nodeLimit = 24;
    else if (requestKind === "audit") nodeLimit = 0;

    const requiredNodes = ranked.filter((node) => selectedIds.has(node.id) || requestKind === "continuation" && Boolean(node.continuationIndex));
    if (requestKind !== "audit") nodeLimit = Math.max(nodeLimit, requiredNodes.length);

    if (requestKind === "node_inspection") {
        const edgeNodes = new Set<string>();
        for (const edge of context.connections || []) {
            if (focusIds.has(edge.fromNodeId) || focusIds.has(edge.toNodeId)) {
                edgeNodes.add(edge.fromNodeId);
                edgeNodes.add(edge.toNodeId);
            }
        }
        edgeNodes.forEach((id) => focusIds.add(id));
    }

    const selected = ranked.filter((node) => focusIds.has(node.id) || requestKind === "continuation" && Boolean(node.continuationIndex) || (requestKind !== "node_inspection" && matches(node)));
    const remainder = ranked.filter((node) => !selected.includes(node));
    const candidates = [...selected, ...remainder];
    const projectedNodes = candidates.slice(0, nodeLimit);
    const indexedIds = new Set(projectedNodes.map((node) => node.id));
    const exposesIndex = requestKind === "continuation" || capabilities.has("index");
    const nodes = projectedNodes.map((node) => {
        const entry = canvasAgentIndexEntry(node);
        const { taskId: _taskId, ...withoutHistoricalTaskId } = entry;
        return exposesIndex && node.continuationIndex
            ? { ...withoutHistoricalTaskId, continuationIndex: productionIndexContextSummary(node.continuationIndex) }
            : withoutHistoricalTaskId;
    });
    // Active tasks remain globally visible by ID even when their node is outside the first page. Settled history is omitted.
    const activeTasks = (context.tasks || []).filter((task) => !["success", "completed", "idle"].includes(task.status));
    const selectedOmitted = (context.selectedNodeIds || []).filter((id) => !indexedIds.has(id));
    const generation: Record<string, unknown> = {};
    if (capabilities.has("image")) Object.assign(generation, {
        autoGenerateMedia: context.generation?.autoGenerateMedia,
        imageModel: context.generation?.imageModel,
        imageQuality: context.generation?.imageQuality,
        imageSize: context.generation?.imageSize,
        imageCount: context.generation?.imageCount,
    });
    if (capabilities.has("video")) Object.assign(generation, {
        autoGenerateMedia: context.generation?.autoGenerateMedia,
        videoModel: context.generation?.videoModel,
        videoWorkflowRef: context.generation?.videoWorkflowRef,
        h3Workflow: context.generation?.h3Workflow,
        h3Workflows: context.generation?.h3Workflows,
        videoQuality: context.generation?.videoQuality,
        videoSize: context.generation?.videoSize,
        videoSeconds: context.generation?.videoSeconds,
        videoDuration: context.generation?.videoDuration,
        videoGenerateAudio: context.generation?.videoGenerateAudio,
        videoSupportsAudio: context.generation?.videoSupportsAudio,
    });
    if (capabilities.has("audio")) Object.assign(generation, {
        autoGenerateMedia: context.generation?.autoGenerateMedia,
        audioModel: context.generation?.audioModel,
        audioCapabilities: context.generation?.audioCapabilities,
        audioInstructions: context.generation?.audioInstructions,
        audioVoice: context.generation?.audioVoice,
        audioLanguage: context.generation?.audioLanguage,
        audioFormat: context.generation?.audioFormat,
        audioSpeed: context.generation?.audioSpeed,
    });
    if (capabilities.has("composition")) Object.assign(generation, { compositionAvailable: context.generation?.compositionAvailable });
    if (capabilities.has("text")) Object.assign(generation, { textModel: context.generation?.textModel });
    if (requestKind === "node_inspection" && /(?:模型|工作流|参数|配置)/.test(projection.userText || "")) Object.assign(generation, {
        textModel: context.generation?.textModel,
        imageModel: context.generation?.imageModel,
        videoModel: context.generation?.videoModel,
        audioModel: context.generation?.audioModel,
    });

    const state = context.agentState || ({} as CanvasAgentState);
    const includePlan = requestKind === "creation" || requestKind === "continuation";
    return JSON.stringify({
        project: context.project,
        requestKind,
        contextMode: projection.requestKind ? (requestKind === "audit" ? "paged_audit" : "request_projection") : "node_index",
        indexedNodeCount: nodes.length,
        omittedNodeCount: Math.max(0, (context.project?.nodeCount || context.nodes?.length || 0) - nodes.length),
        ...(selectedOmitted.length ? { selectedNodeIdsPendingRead: selectedOmitted } : {}),
        nodeDetails: "简介和摘录仅用于定位，不是全文。需要原句、对白或完整提示词时用get_node按真实ID读取，长文按offset继续；用query_canvas_nodes搜索未列出的节点。",
        nodes,
        selectedNodeIds: context.selectedNodeIds || [],
        connections: requestKind === "conversation" || requestKind === "audit" ? [] : (context.connections || []).filter((edge) => indexedIds.has(edge.fromNodeId) || indexedIds.has(edge.toNodeId)).slice(0, 120).map(({ fromNodeId, toNodeId }) => ({ fromNodeId, toNodeId })),
        agentState: {
            phase: state.phase,
            ...(includePlan && state.brief ? { brief: state.brief.slice(0, 800) } : {}),
            ...(includePlan && state.approvedPlan ? { approvedPlan: state.approvedPlan.slice(0, 1500) } : {}),
            approvedNodeIds: includePlan ? (state.approvedNodeIds || []).filter((id) => indexedIds.has(id)) : [],
            referenceNodeIds: includePlan ? (state.referenceNodeIds || []).filter((id) => indexedIds.has(id)) : [],
        },
        ...(Object.keys(generation).length ? { generation } : {}),
        tasks: activeTasks.slice(0, 20),
        omittedTaskCount: Math.max(0, (context.tasks || []).length - activeTasks.length) + Math.max(0, activeTasks.length - 20),
    });
}

function contextSearchTerms(value: string) {
    const text = value.toLocaleLowerCase();
    const terms = text.match(/[\p{Script=Han}]{2,}|[a-z0-9_-]{3,}/gu) || [];
    return [...new Set(terms)].slice(0, 12);
}

function productionIndexContextSummary(value: unknown) {
    if (!value || typeof value !== "object" || Array.isArray(value)) return { invalid: true };
    const index = value as Record<string, unknown>;
    const versions = Array.isArray(index.scriptVersions) ? index.scriptVersions : [];
    const scopes = Array.isArray(index.scopes) ? index.scopes : [];
    return {
        schemaVersion: index.schemaVersion,
        kind: index.kind,
        projectGoal: typeof index.projectGoal === "string" ? index.projectGoal.slice(0, 500) : "",
        revision: index.revision,
        scriptVersions: versions.slice(0, 40).flatMap((value) => {
            if (!value || typeof value !== "object" || Array.isArray(value)) return [];
            const version = value as Record<string, unknown>;
            return [{ versionId: boundedIndexString(version.versionId), label: boundedIndexString(version.label), scopeIds: Array.isArray(version.scopeIds) ? version.scopeIds.slice(0, 20) : [], status: version.status, changeSummary: typeof version.changeSummary === "string" ? version.changeSummary.slice(0, 200) : undefined }];
        }),
        scopes: scopes.slice(0, 80).flatMap((value) => {
            if (!value || typeof value !== "object" || Array.isArray(value)) return [];
            const scope = value as Record<string, unknown>;
            const workItems = Array.isArray(scope.workItems) ? scope.workItems : [];
            return [{
                scopeId: boundedIndexString(scope.scopeId),
                parentScopeId: boundedIndexString(scope.parentScopeId),
                label: boundedIndexString(scope.label),
                activeScriptVersionIds: Array.isArray(scope.activeScriptVersionIds) ? scope.activeScriptVersionIds.slice(0, 10) : [],
                workItems: workItems.slice(0, 20).flatMap((item) => item && typeof item === "object" && !Array.isArray(item)
                    ? [{ workItemId: (item as Record<string, unknown>).workItemId, label: (item as Record<string, unknown>).label, reviewStatus: (item as Record<string, unknown>).reviewStatus }]
                    : []),
                nextStep: scope.nextStep && typeof scope.nextStep === "object" && !Array.isArray(scope.nextStep)
                    ? { description: (scope.nextStep as Record<string, unknown>).description }
                    : undefined,
            }];
        }),
        omittedScriptVersionCount: Math.max(0, versions.length - 40),
        omittedScopeCount: Math.max(0, scopes.length - 80),
    };
}

function boundedIndexString(value: unknown) {
    return typeof value === "string" ? value.slice(0, 160) : undefined;
}

function summarizeNode(node: CanvasNodeData): CanvasAgentContextNode {
    const content = node.metadata?.content || "";
    const isText = node.type === CanvasNodeType.Text;
    const mediaUrl = !isText && content && !content.startsWith("data:") ? content : undefined;
    return {
        ...canvasAgentNodeIndex(node),
        id: node.id,
        type: node.type,
        title: node.title,
        text: isText && content ? content.slice(0, MAX_TEXT_LENGTH) : undefined,
        mediaUrl,
        hasMedia: !isText ? Boolean(content) : undefined,
        status: node.metadata?.status,
        prompt: node.metadata?.prompt === content && isText ? undefined : node.metadata?.prompt?.slice(0, MAX_TEXT_LENGTH),
        textLength: isText ? content.length : undefined,
        promptLength: node.metadata?.prompt?.length || 0,
        mediaDurationSeconds: Number(node.metadata?.mediaDurationMs) > 0 ? Number(node.metadata?.mediaDurationMs) / 1000 : undefined,
        model: node.metadata?.model,
        size: node.metadata?.size,
        seconds: node.metadata?.seconds,
        generateAudio: node.metadata?.generateAudio,
        taskId: mediaTaskId(node) || undefined,
        error: node.metadata?.errorDetails ? generationErrorMessage(node.metadata.errorDetails) : undefined,
        groupId: node.metadata?.groupId,
        workflowRef: node.metadata?.workflowRef,
        h3Workflow: node.metadata?.h3Workflow,
        videoDialogue: node.metadata?.videoDialogue,
        h3SourceVideoNodeId: node.metadata?.h3SourceVideoNodeId,
        composition: node.metadata?.composition,
        compositionStage: node.metadata?.compositionStage,
        continuationIndex: node.metadata?.continuationIndex,
    };
}

function mediaTaskId(node: CanvasNodeData) {
    if (node.type === CanvasNodeType.Composition) return node.metadata?.compositionTaskId || "";
    if (node.type === CanvasNodeType.Video) return node.metadata?.videoTaskId || "";
    if (node.type === CanvasNodeType.Audio) return node.metadata?.audioTaskId || "";
    if (node.type === CanvasNodeType.Image || node.type === CanvasNodeType.Panorama) return node.metadata?.imageTaskId || "";
    return "";
}
