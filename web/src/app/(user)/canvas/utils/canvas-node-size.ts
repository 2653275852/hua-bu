"use client";

/**
 * 文件职责：计算节点比例尺寸，并把实际媒体适配到用户预留的画布框。
 */

export function fitNodeSize(width: number, height: number, maxWidth = 640, maxHeight = 640) {
    const w = Math.max(1, width);
    const h = Math.max(1, height);
    const scale = Math.min(1, maxWidth / w, maxHeight / h);
    return { width: w * scale, height: h * scale };
}

export function nodeSizeFromRatio(size: string, baseWidth: number, baseHeight: number) {
    const match = size?.match(/^(\d+)(?:x|:)(\d+)/);
    if (!match) return null;
    const width = Number(match[1]);
    const height = Number(match[2]);
    const ratio = width / Math.max(1, height);
    if (ratio < 0.25 || ratio > 4) return { width: baseWidth, height: baseHeight };
    return ratio >= baseWidth / baseHeight ? { width: baseWidth, height: baseWidth / ratio } : { width: baseHeight * ratio, height: baseHeight };
}

// Video drafts reserve the same 420px-long-edge footprint as generated media.
// Images retain their existing independent display defaults.
export function videoNodeSizeFromRatio(ratio: string) {
    return nodeSizeFromRatio(ratio, 420, 420) || { width: 420, height: 236 };
}

// Fit actual media inside the existing canvas frame, never expanding its bounds.
// Pixel resolution affects clarity, not the user's chosen node display size.
export function fitVideoDisplaySize(width: number, height: number, frame: { width: number; height: number }) {
    if (![width, height, frame.width, frame.height].every(value => Number.isFinite(value) && value > 0)) return { width: frame.width, height: frame.height };
    const scale = Math.min(frame.width / width, frame.height / height);
    return { width: width * scale, height: height * scale };
}
