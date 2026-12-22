/**
 * 文件职责：实现前端服务与 API 客户端中的画布、tasks职责。
 */

import type { CanvasProject } from "@/app/(user)/canvas/stores/use-canvas-store";
import { apiGet, apiPost } from "@/services/api/request";
import { useUserStore } from "@/stores/use-user-store";

export async function listCanvasProjects(token: string) {
    return apiGet<CanvasProject[]>("/huabu/api/v1/canvas/projects", { summary: "1" }, token);
}

export function getCanvasProject(token: string, id: string) {
    return apiGet<CanvasProject>("/huabu/api/v1/canvas/projects/" + encodeURIComponent(id), undefined, token, { timeoutMs: 15000 });
}

export async function saveCanvasProject(
    token: string,
    project: CanvasProject,
    guard: { editorId: string; generation: number; operationId: string; saveIntent: "manual" | "auto" },
) {
    const payload = { data: project, ...guard, agentArchiveStorageVersion: 1 };
    let lastError: unknown;
    // operationId 让 API 对重复提交幂等；网络被代理重置时可安全重试，避免自动保存留下失败状态。
    for (let attempt = 0; attempt < 3; attempt += 1) {
        try {
            return await apiPost<CanvasProject>("/huabu/api/v1/canvas/projects", payload, token);
        } catch (error) {
            lastError = error;
            if (!isRetryableCanvasSaveError(error) || attempt === 2) throw error;
            await new Promise((resolve) => globalThis.setTimeout(resolve, 450 * (attempt + 1)));
        }
    }
    throw lastError instanceof Error ? lastError : new Error("画布保存失败");
}

function isRetryableCanvasSaveError(error: unknown) {
    if (!(error instanceof Error)) return false;
    const message = error.message.toLowerCase();
    return message.includes("接口连接失败") || message.includes("timeout") || message.includes("network") || message.includes("econnreset");
}

export type CanvasEditorLease = { generation: number; expiresAt: number; serverNow?: number };
export async function updateCanvasEditorLease(token: string, projectId: string, editorId: string, action: "claim" | "renew" | "takeover" | "release", generation = 0) {
    const startedAt = Date.now();
    const lease = await apiPost<CanvasEditorLease>("/huabu/api/v1/canvas/editor-lease", { projectId, editorId, action, generation }, token, { timeoutMs: 15000 });
    // Use the server's remaining lifetime rather than comparing two wall clocks.
    return typeof lease.serverNow === "number" ? { ...lease, expiresAt: startedAt + Math.max(0, lease.expiresAt - lease.serverNow) } : lease;
}

export async function stopCanvasTask(kind: "image" | "video" | "audio", id: string, workflow: boolean, source: "canvas" | "video-workbench" = "canvas") {
    const token = useUserStore.getState().token;
    if (!token) throw new Error("请先登录后再停止云端任务");
    return apiPost<{ stopped: boolean }>("/huabu/api/v1/canvas/tasks/stop", { kind, id, workflow, source }, token);
}

export async function deleteCanvasProjects(ids: string[], editorId: string, generations: Record<string, number>) {
    const token = useUserStore.getState().token;
    const projectIds = Array.from(
        new Set(ids.map((id) => id.trim()).filter(Boolean)),
    );
    if (!token || !projectIds.length) return;
    return apiPost<{ deleted: boolean }>(
        "/huabu/api/v1/canvas/projects/delete",
        { ids: projectIds, editorId, generations },
        token,
    );
}
