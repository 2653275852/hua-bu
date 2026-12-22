/**
 * 文件职责：统一手动节点的画布显示比例与实际生成参数，保留 Agent 节点的显式比例。
 */

import type { AiConfig } from "@/stores/use-config-store";
import { defaultH3Workflow, h3WorkflowNumber } from "@/lib/h3-workflow";
import { NODE_DEFAULT_SIZE } from "../constants";
import { CanvasNodeType, type CanvasGenerationMode, type CanvasNodeData } from "../types";
import { nodeSizeFromRatio, videoNodeSizeFromRatio } from "./canvas-node-size";
import { isPanoramaNodeType } from "./canvas-panorama";

// The canvas ratio is a manual creation setting; Agent nodes keep their own size.
export function applyCanvasNodeRatio(node: CanvasNodeData, ratio: string): CanvasNodeData {
    // Workflow 2 owns its own geometry contract, so the generic canvas ratio must not rewrite it.
    if (!ratio || node.metadata?.creationSource === "agent" || ![CanvasNodeType.Image, CanvasNodeType.Video].includes(node.type) || h3WorkflowNumber(node.metadata?.workflowRef) === 2) return node;
    const spec = node.type === CanvasNodeType.Video ? videoNodeSizeFromRatio(ratio) : nodeSizeFromRatio(ratio, NODE_DEFAULT_SIZE[node.type].width, NODE_DEFAULT_SIZE[node.type].height);
    return { ...node, ...(spec || {}), metadata: { ...node.metadata, size: ratio, ...(node.type === CanvasNodeType.Video ? { h3Workflow: { ...defaultH3Workflow, ...node.metadata?.h3Workflow, aspectRatio: ratio } } : {}) } };
}

export function applyCanvasGenerationRatio(config: AiConfig, ratio: string, mode: CanvasGenerationMode, node?: CanvasNodeData) {
    if (!ratio || node?.metadata?.creationSource === "agent" || !["image", "video"].includes(mode) || isPanoramaNodeType(node?.type) || (mode === "video" && h3WorkflowNumber(node?.metadata?.workflowRef || config.videoWorkflowRef) === 2)) return config;
    config.size = ratio;
    if (mode === "video") {
        config.videoSize = ratio;
        config.h3Workflow = { ...defaultH3Workflow, ...config.h3Workflow, aspectRatio: ratio, refineWidth: 0, refineHeight: 0 };
    }
    return config;
}
