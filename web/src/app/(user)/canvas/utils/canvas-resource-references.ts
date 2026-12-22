/**
 * 文件职责：解析画布节点的素材引用、编号标签和按生成模式过滤的输入。
 */

import { imageReferenceLabel } from "@/lib/image-reference-prompt";
import { seedanceReferenceLabel } from "@/lib/seedance-video";
import { CanvasNodeType, type CanvasAssistantReference, type CanvasConnection, type CanvasGenerationMode, type CanvasNodeData } from "../types";
import { isCanvasImageNodeType } from "./canvas-panorama";

export type CanvasResourceKind = "image" | "video" | "audio" | "text";

export type CanvasResourceReference = {
    id: string;
    nodeId: string;
    kind: CanvasResourceKind;
    label: string;
    title: string;
    previewUrl?: string;
    text?: string;
    active: boolean;
    source?: "canvas" | "document";
};

export function assistantReferenceContentFromNode(node: CanvasNodeData): Partial<CanvasAssistantReference> | null {
    const content = node.metadata?.content;
    if (node.type === CanvasNodeType.Text) {
        const text = content || node.metadata?.prompt;
        return text ? { text } : null;
    }
    if (!content) return null;
    if (isCanvasImageNodeType(node.type)) return { dataUrl: content, url: undefined, storageKey: node.metadata!.storageKey, mimeType: node.metadata!.mimeType };
    if (node.type === CanvasNodeType.Video || node.type === CanvasNodeType.Composition || node.type === CanvasNodeType.Audio) return { dataUrl: undefined, url: content, storageKey: node.metadata!.storageKey, mimeType: node.metadata!.mimeType };
    return null;
}

export function buildCanvasResourceReferences(nodes: CanvasNodeData[], connections: CanvasConnection[], contextNodeId?: string | null) {
    const contextNodes = contextNodeId ? getMentionResourceNodes(contextNodeId, nodes, connections) : [];
    const globalReferences = labelResourceNodes(nodes.filter(isCanvasReferenceNode), false);
    const activeByNodeId = new Map(labelResourceNodes(contextNodes, true).map((reference) => [reference.nodeId, reference]));
    return globalReferences.map((reference) => activeByNodeId.get(reference.nodeId) || reference);
}

export function buildAllCanvasResourceReferences(nodes: CanvasNodeData[]) {
    return labelResourceNodes(nodes.filter(isCanvasReferenceNode), true);
}

export function buildNodeMentionReferences(node: CanvasNodeData, nodes: CanvasNodeData[], connections: CanvasConnection[]) {
    return labelResourceNodes(getMentionResourceNodes(node.id, nodes, connections).filter((source) => source.id !== node.metadata?.h3SourceVideoNodeId && (!isVideoInputNode(node) || source.type !== CanvasNodeType.Text) && (!isAudioInputNode(node) || source.type === CanvasNodeType.Audio)), true);
}

export function buildNodeMentionReferencesById(nodes: CanvasNodeData[], connections: CanvasConnection[]) {
    const nodeById = new Map(nodes.map((node) => [node.id, node]));
    const incomingResourcesById = new Map<string, CanvasNodeData[]>();
    const firstConnectedConfigBySourceId = new Map<string, string>();

    for (const connection of connections) {
        const source = nodeById.get(connection.fromNodeId);
        const target = nodeById.get(connection.toNodeId);
        if (target?.type === CanvasNodeType.Config && !firstConnectedConfigBySourceId.has(connection.fromNodeId)) {
            firstConnectedConfigBySourceId.set(connection.fromNodeId, target.id);
        }
        if (!source || !isCanvasReferenceNode(source)) continue;
        const incoming = incomingResourcesById.get(connection.toNodeId);
        if (incoming) incoming.push(source);
        else incomingResourcesById.set(connection.toNodeId, [source]);
    }

    const result = new Map<string, CanvasResourceReference[]>();
    for (const node of nodes) {
        const configId = firstConnectedConfigBySourceId.get(node.id);
        const configInputs = configId ? (incomingResourcesById.get(configId) || []).filter((source) => source.id !== node.id) : [];
        let sources = configInputs.length ? configInputs : incomingResourcesById.get(node.id) || [];
        if (!sources.length && isCanvasReferenceNode(node)) sources = [node];
        sources = sources.filter((source) => source.id !== node.metadata?.h3SourceVideoNodeId
            && (!isVideoInputNode(node) || source.type !== CanvasNodeType.Text)
            && (!isAudioInputNode(node) || source.type === CanvasNodeType.Audio));
        result.set(node.id, labelResourceNodes(sources, true));
    }
    return result;
}

export function getMentionResourceNodes(nodeId: string, nodes: CanvasNodeData[], connections: CanvasConnection[]) {
    // A connected config node acts as an input router; use its resources before falling back to direct edges.
    const configInputs = getConnectedConfigResourceNodes(nodeId, nodes, connections);
    if (configInputs.length) return configInputs;
    const ownInputs = getContextResourceNodes(nodeId, nodes, connections);
    if (ownInputs.length) return ownInputs;
    const node = nodes.find((item) => item.id === nodeId);
    return node && isCanvasReferenceNode(node) ? [node] : [];
}

export function getGenerationResourceNodes(nodeId: string, nodes: CanvasNodeData[], connections: CanvasConnection[], mode?: CanvasGenerationMode) {
    const configInputs = getConnectedConfigResourceNodes(nodeId, nodes, connections);
    const inputs = configInputs.length ? configInputs : getContextResourceNodes(nodeId, nodes, connections);
    const node = nodes.find((item) => item.id === nodeId);
    if (mode === "audio" || (!mode && isAudioInputNode(node))) return inputs.filter((item) => item.type === CanvasNodeType.Audio);
    return isVideoInputNode(node) ? inputs.filter((item) => item.type !== CanvasNodeType.Text) : inputs;
}

function isAudioInputNode(node?: CanvasNodeData) {
    return node?.type === CanvasNodeType.Audio || (node?.type === CanvasNodeType.Config && node.metadata?.generationMode === "audio");
}

function isVideoInputNode(node?: CanvasNodeData) {
    return node?.type === CanvasNodeType.Video || (node?.type === CanvasNodeType.Config && node.metadata?.generationMode === "video");
}

function getContextResourceNodes(nodeId: string, nodes: CanvasNodeData[], connections: CanvasConnection[]) {
    return connections
        .filter((connection) => connection.toNodeId === nodeId)
        .map((connection) => nodes.find((node) => node.id === connection.fromNodeId))
        .filter((node): node is CanvasNodeData => Boolean(node && isCanvasReferenceNode(node)));
}

function getConnectedConfigResourceNodes(nodeId: string, nodes: CanvasNodeData[], connections: CanvasConnection[]) {
    const configConnection = connections.find((connection) => connection.fromNodeId === nodeId && nodes.find((node) => node.id === connection.toNodeId)?.type === CanvasNodeType.Config);
    if (!configConnection) return [];
    return getContextResourceNodes(configConnection.toNodeId, nodes, connections).filter((node) => node.id !== nodeId);
}

function labelResourceNodes(nodes: CanvasNodeData[], active: boolean) {
    const counts: Record<CanvasResourceKind, number> = { image: 0, video: 0, audio: 0, text: 0 };
    return nodes.flatMap((node): CanvasResourceReference[] => {
        const kind = resourceKind(node);
        if (!kind) return [];
        const index = counts[kind]++;
        const label = canvasResourceLabel(kind, index);
        return [
            {
                id: node.id,
                nodeId: node.id,
                kind,
                label,
                title: node.title || label,
                previewUrl: node.metadata?.content,
                text: node.type === CanvasNodeType.Text ? node.metadata?.content || node.metadata?.prompt : undefined,
                active,
            },
        ];
    });
}

export function canvasResourceLabel(kind: CanvasResourceKind, index: number) {
    if (kind === "image") return imageReferenceLabel(index);
    if (kind === "video") return seedanceReferenceLabel("video", index);
    if (kind === "audio") return seedanceReferenceLabel("audio", index);
    return `文本${index + 1}`;
}

export function isCanvasReferenceNode(node: CanvasNodeData) {
    return Boolean(resourceKind(node));
}

function resourceKind(node: CanvasNodeData): CanvasResourceKind | null {
    if (isCanvasImageNodeType(node.type) && node.metadata?.content) return "image";
    if ((node.type === CanvasNodeType.Video || node.type === CanvasNodeType.Composition) && node.metadata?.content) return "video";
    if (node.type === CanvasNodeType.Audio && node.metadata?.content) return "audio";
    if (node.type === CanvasNodeType.Text && (node.metadata?.content || node.metadata?.prompt)) return "text";
    return null;
}
