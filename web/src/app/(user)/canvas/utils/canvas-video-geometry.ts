/**
 * 文件职责：解析服务端视频尺寸，并依据已生成媒体像素校正节点显示框。
 */

import { CanvasNodeType, type CanvasNodeData } from "../types";
import { fitVideoDisplaySize, nodeSizeFromRatio } from "./canvas-node-size";

export function videoTaskDimensions(value: unknown, fallback: { width: number; height: number }) {
    const raw = typeof value === "string" ? value.trim() : "";
    const pixels = raw.match(/^(\d+)\s*[x×]\s*(\d+)$/i);
    if (pixels && Number(pixels[1]) > 0 && Number(pixels[2]) > 0) return { width: Number(pixels[1]), height: Number(pixels[2]) };
    return nodeSizeFromRatio(raw, 420, 420) || fallback;
}

/** Actual media dimensions correct the existing frame only; they do not overwrite settings for the next generation. */
export function applyVideoMediaMetadata(node: CanvasNodeData, durationMs: number, media?: { url: string; width: number; height: number }): CanvasNodeData {
    if (media && node.metadata?.content !== media.url) return node;
    const durationChanged = durationMs > 0 && Math.abs((node.metadata?.mediaDurationMs || 0) - durationMs) > 5;
    const hasSize = node.type === CanvasNodeType.Video && node.metadata?.status === "success" && media && Number.isFinite(media.width) && Number.isFinite(media.height) && media.width > 0 && media.height > 0;
    const size = hasSize ? Math.abs(node.width / node.height - media.width / media.height) < .0001
        ? { width: node.width, height: node.height }
        : fitVideoDisplaySize(media.width, media.height, node) : null;
    const sizeChanged = size && (Math.abs(node.width - size.width) > .5 || Math.abs(node.height - size.height) > .5 || node.metadata?.naturalWidth !== media!.width || node.metadata?.naturalHeight !== media!.height || node.metadata?.videoDimensionsSource !== media!.url);
    if (!durationChanged && !sizeChanged) return node;
    return {
        ...node,
        ...(sizeChanged ? { ...size, position: node.metadata?.creationSource === "agent" ? node.position : { x: node.position.x + (node.width - size.width) / 2, y: node.position.y + (node.height - size.height) / 2 } } : {}),
        metadata: { ...node.metadata, ...(durationChanged ? { mediaDurationMs: durationMs } : {}), ...(sizeChanged ? { naturalWidth: media!.width, naturalHeight: media!.height, videoDimensionsSource: media!.url } : {}) },
    };
}
