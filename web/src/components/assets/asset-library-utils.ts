/**
 * 文件职责：统一资产来源与项目归属判断，并转换为画布插入和下载所需的数据。
 */

import type { Asset } from "@/stores/use-asset-store";
import type { CanvasNodeData, InsertAssetPayload } from "@/app/(user)/canvas/types";

export type AssetSection = "history" | "saved" | "uploaded";
export type AssetProject = { id: string; title: string; nodes: CanvasNodeData[] };
export const assetKindLabels: Record<string, string> = { image: "图片", panorama: "全景图", video: "视频", audio: "音频", text: "文本", composition: "合成视频", preparation: "整理失败" };
export const generationStatusLabels: Record<string, string> = { queued: "排队中", pending: "等待中", running: "生成中", processing: "生成中", succeeded: "成功", success: "成功", completed: "成功", failed: "失败", cancelled: "已取消" };
export const generationIsRunning = (status: string) => ["queued", "pending", "running", "processing"].includes(status);
export const assetUrl = (asset: Asset) => asset.kind === "text" ? "" : asset.kind === "image" ? asset.data.dataUrl || asset.coverUrl : asset.data.url;
export const assetSection = (asset: Asset): Exclude<AssetSection, "history"> =>
    asset.metadata?.assetOrigin === "uploaded" || asset.metadata?.source === "upload" || asset.metadata?.source === "uploaded" || (asset.source === "素材选择器" && asset.kind !== "text") ? "uploaded" : "saved";

export function assetInProject(asset: Asset, projectId: string, projects: AssetProject[]) {
    if (!projectId) return false;
    const metadata = asset.metadata || {};
    if ([metadata.projectId, metadata.sourceProjectId, metadata.sourceId].includes(projectId)) return true;
    if (Array.isArray(metadata.projectIds) && metadata.projectIds.includes(projectId)) return true;
    const url = assetUrl(asset);
    const key = asset.kind === "text" ? undefined : asset.data.storageKey;
    return projects.find((project) => project.id === projectId)?.nodes.some((node) =>
        node.id === metadata.nodeId || node.metadata?.assetId === asset.id ||
        Boolean(key && node.metadata?.storageKey === key) ||
        Boolean(url && node.metadata?.content === url),
    ) || false;
}

/** Only infer old uploads with a file name and no generation provenance. */
export function isUploadedNode(node: CanvasNodeData) {
    const metadata = node.metadata;
    if (!["image", "panorama", "video", "audio"].includes(node.type) || !metadata?.content || metadata.status !== "success") return false;
    if (metadata.assetOrigin === "uploaded") return metadata.assetUploadKey
        ? metadata.assetUploadKey === (metadata.storageKey || metadata.content)
        : !metadata.imageTaskId && !metadata.videoTaskId && !metadata.audioTaskId && !metadata.compositionTaskId;
    if (metadata.assetOrigin || metadata.assetId || metadata.creationSource === "agent" || metadata.prompt || metadata.imageTaskId || metadata.videoTaskId || metadata.audioTaskId || metadata.compositionTaskId || metadata.clientTaskId) return false;
    return Boolean(metadata.storageKey && /\.(png|jpe?g|webp|gif|avif|heic|mp4|mov|webm|mkv|mp3|wav|m4a|ogg|flac)$/i.test(node.title));
}

export function uploadedNodeAsset(node: CanvasNodeData, projectId: string, createdAt: string): Asset | null {
    if (!isUploadedNode(node)) return null;
    const m = node.metadata!;
    const kind = node.type === "panorama" ? "image" : node.type as "image" | "video" | "audio";
    const base = { id: "upload:" + projectId + ":" + node.id, kind, title: node.title, coverUrl: kind === "image" ? m.content || "" : "", tags: [], source: "画布上传", createdAt, updatedAt: createdAt,
        metadata: { assetOrigin: "uploaded", projectId, nodeId: node.id, durationMs: m.mediaDurationMs } };
    const data = { storageKey: m.storageKey, bytes: m.bytes || 0, mimeType: m.mimeType || kind + (kind === "image" ? "/png" : kind === "video" ? "/mp4" : "/mpeg"), width: m.naturalWidth || node.width, height: m.naturalHeight || node.height };
    return (kind === "image" ? { ...base, data: { ...data, dataUrl: m.content || "" } } : { ...base, data: { ...data, url: m.content || "", durationMs: m.mediaDurationMs } }) as Asset;
}

export function mergeUploadedAssets(stored: Asset[], projects: AssetProject[]) {
    // Backfill uploads from older canvases that have not yet been saved as asset records, deduplicating by node and media key.
    const result = stored.filter((asset) => assetSection(asset) === "uploaded");
    const seen = new Set(result.map((asset) => String(asset.metadata?.projectId || "") + ":" + String(asset.metadata?.nodeId || "") + ":" + (asset.kind === "text" ? "" : asset.data.storageKey || assetUrl(asset))));
    for (const project of projects) for (const node of project.nodes) {
        const asset = uploadedNodeAsset(node, project.id, "1970-01-01T00:00:00Z");
        if (!asset) continue;
        const identity = project.id + ":" + node.id + ":" + (asset.kind === "text" ? "" : asset.data.storageKey || assetUrl(asset));
        if (seen.has(identity)) continue;
        seen.add(identity); result.push(asset);
    }
    return result;
}

export function assetPayload(asset: Asset): InsertAssetPayload {
    const base = { title: asset.title, assetId: asset.id, source: "asset" as const };
    if (asset.kind === "text") return { ...base, kind: "text", content: asset.data.content };
    if (asset.kind === "image") return { ...base, ...asset.data, kind: "image", dataUrl: assetUrl(asset) };
    if (asset.kind === "video") return { ...base, ...asset.data, kind: "video" };
    return { ...base, ...asset.data, kind: "audio" };
}

export function assetDate(value: string) {
    const date = new Date(value);
    if (!Number.isFinite(date.getTime()) || date.getFullYear() < 2000) return "日期未记录";
    return new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Shanghai" }).format(date);
}

export function assetDownloadName(title: string, kind: string, mimeType?: string) {
    const name = (title.trim() || "素材").replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_");
    if (/\.[a-z0-9]{2,5}$/i.test(name)) return name;
    const extension = mimeType?.split("/")[1]?.split(";")[0]?.replace("jpeg", "jpg") || ({ image: "png", video: "mp4", composition: "mp4", audio: "mp3", text: "txt" }[kind] || "bin");
    return name + "." + extension;
}
