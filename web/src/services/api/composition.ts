/**
 * 文件职责：实现前端服务与 API 客户端中的合成职责。
 */

import { apiGet, apiPost } from "./request";
import type { CompositionConfig } from "@/app/(user)/canvas/utils/canvas-composition";

export type CompositionTask = {
    id: string; sourceId: string; nodeId: string;
    status: "queued" | "processing" | "completed" | "failed" | "cancelled";
    progress: number; stage: string; error?: string; url?: string; storageKey?: string; mimeType?: string; bytes?: number; durationSeconds?: number;
};
export type CompositionPlan = Omit<CompositionConfig, "clips" | "audio" | "includeSingingAudio"> & { clips: (CompositionConfig["clips"][number] & { url: string; text: string; subtitle: boolean })[]; audio: (CompositionConfig["audio"][number] & { url: string; text: string })[] };
export const createCompositionTask = (token: string, sourceId: string, nodeId: string, plan: CompositionPlan) => apiPost<CompositionTask>("/huabu/api/v1/canvas/composition-tasks", { sourceId, nodeId, plan }, token);
export const getCompositionTask = (token: string, id: string) => apiGet<CompositionTask>("/huabu/api/v1/canvas/composition-tasks/" + encodeURIComponent(id), undefined, token);
export const cancelCompositionTask = (token: string, id: string) => apiPost<CompositionTask>("/huabu/api/v1/canvas/composition-tasks/" + encodeURIComponent(id) + "/cancel", {}, token);
