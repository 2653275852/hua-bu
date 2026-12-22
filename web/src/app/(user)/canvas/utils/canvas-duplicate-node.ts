/**
 * 文件职责：复制画布节点和输入连接，同时重置原节点的任务归属信息。
 */

import type { CanvasConnection, CanvasNodeData, CanvasNodeMetadata } from "../types";

// Copy incoming references in their original order; outgoing consumers keep their source.
export function duplicateNodeWithReferences(source: CanvasNodeData, connections: CanvasConnection[], id: string, edgeId: () => string) {
    const node: CanvasNodeData = structuredClone(source);
    node.id = id;
    node.position = { x: source.position.x + source.width + 48, y: source.position.y };
    if (node.metadata) {
        const metadata = node.metadata;
        // Task IDs, snapshots, and batch ownership identify the original run; retaining them would make the copy share its lifecycle.
        const transient: Array<keyof CanvasNodeMetadata> = [
            "clientTaskId", "taskBackend", "imageTaskId", "imageTaskResultId", "audioTaskId", "audioTaskResultId",
            "videoTaskId", "videoTaskVideoId", "videoTaskTranslation", "compositionTaskId", "compositionStage",
            "videoTaskState", "videoQueueCount", "videoQueueUpdatedAt", "timingTaskId", "taskPhase", "taskQueuedAt", "taskExecutionStartedAt", "queueDurationMs", "generationDurationMs", "startedAt", "durationMs", "progress", "errorDetails",
            "videoGenerationSnapshot", "videoPrompt", "isBatchRoot", "batchRootId", "batchChildIds", "primaryImageId", "imageBatchExpanded",
        ];
        transient.forEach((key) => { delete metadata[key]; });
        metadata.status = metadata.content ? "success" : "idle";
    }
    return {
        node,
        connections: connections.filter((edge) => edge.toNodeId === source.id && edge.fromNodeId !== source.id)
            .map((edge) => ({ ...edge, id: edgeId(), toNodeId: id })),
    };
}
