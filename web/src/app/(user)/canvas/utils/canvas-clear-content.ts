/**
 * 文件职责：判断节点能否清空，并清除媒体结果及其生成任务状态。
 */

import { CanvasNodeType, type CanvasNodeData, type CanvasNodeMetadata } from "../types";
import { isCanvasImageNodeType } from "./canvas-panorama";

export function canClearNodeContent(node?: CanvasNodeData | null) {
    return Boolean(node && (isCanvasImageNodeType(node.type) || node.type === CanvasNodeType.Video || node.type === CanvasNodeType.Composition || node.type === CanvasNodeType.Audio)
        && node.metadata?.status !== "loading" && node.metadata?.status !== "stopping"
        && (node.metadata?.content || node.metadata?.imageTaskId || node.metadata?.videoTaskId || node.metadata?.audioTaskId || node.metadata?.errorDetails));
}

export function nodeContentIds(nodes: CanvasNodeData[], node: CanvasNodeData) {
    const ids = new Set([node.id]);
    // Clearing a batch root also clears its outputs; clearing a source image includes batch roots that depend on it.
    if (node.metadata?.isBatchRoot) node.metadata.batchChildIds?.forEach((id) => ids.add(id));
    nodes.forEach((item) => {
        if (item.metadata?.isBatchRoot && ids.has(item.metadata.primaryImageId || "")) ids.add(item.id);
    });
    return ids;
}

export function clearNodeContent(node: CanvasNodeData): CanvasNodeData {
    const metadata: CanvasNodeMetadata = { ...node.metadata, status: "idle" };
    const resultKeys: Array<keyof CanvasNodeMetadata> = [
        "content", "unavailableSourceUrl", "errorDetails", "storageKey", "mimeType", "bytes", "naturalWidth", "naturalHeight",
        "durationMs", "mediaDurationMs", "timingTaskId", "taskPhase", "taskQueuedAt", "taskExecutionStartedAt", "queueDurationMs", "generationDurationMs", "startedAt", "progress", "clientTaskId", "taskBackend", "imageTaskId", "imageTaskResultId",
        "videoTaskId", "videoTaskVideoId", "videoTaskTranslation", "audioTaskId", "audioTaskResultId",
        "compositionTaskId", "compositionStage", "compositionDurationSeconds",
    ];
    resultKeys.forEach((key) => { delete metadata[key]; });
    return { ...node, metadata };
}
