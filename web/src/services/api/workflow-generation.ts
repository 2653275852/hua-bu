/**
 * 文件职责：实现前端服务与 API 客户端中的工作流、生成职责。
 */

import { readFileAsDataUrl } from "@/lib/image-utils";
import type { WorkflowCapability, WorkflowRef } from "@/lib/workflow-channel";
import { normalizeH3Quality, h3WorkflowNumber, type H3WorkflowInput } from "@/lib/h3-workflow";
import { archiveMediaSource, type RegisteredStorageObject } from "./storage";
import { useUserStore } from "@/stores/use-user-store";

export type WorkflowRunInput = {
    videoDialogue?: import("@/lib/video-dialogue").VideoDialogue;
    referenceBindings?: VideoPromptReference[];
    videoPrompt?: VideoPromptPreparation;
    spokenText?: string;
    h3?: H3WorkflowInput;
    sourceVideo?: string;
    ref: WorkflowRef;
    expectedCapability: WorkflowCapability;
    prompt: string;
    systemPrompt?: string;
    fieldValues?: Record<string, unknown>;
    referenceImages?: string[];
    referenceVideos?: string[];
    referenceAudios?: string[];
    mask?: string;
    size?: string;
    quality?: string;
    transparentBackground?: boolean;
    count?: number;
    videoSeconds?: string;
    videoQuality?: string;
    videoGenerateAudio?: boolean;
    videoWatermark?: boolean;
    audioVoice?: string;
    audioFormat?: string;
    audioSpeed?: number;
    audioInstructions?: string;
    source?: string;
    sourceId?: string;
    nodeId?: string;
    clientTaskId?: string;
};

export type WorkflowGenerationTask = {
    videoPrompt?: VideoPromptPreparation;
    queueCount?: number;
    id: string;
    status: "queued" | "running" | "succeeded" | "failed";
    progress: number;
    urls?: string[];
    error?: string;
    media?: Array<RegisteredStorageObject & { width?: number; height?: number }>;
};

export type VideoPromptReference = { nodeId: string; kind: "image" | "video" | "audio"; index: number; label?: string; title?: string };
export type VideoPromptPreparation = { visualPrompt?: string; preparationMode?: "faithful" | "ai"; credits?: number; adapter: string; sourceHash: string; originalPrompt: string; prompt: string; segments?: Array<{prompt: string; seconds: number; seed?: number}>; spokenText: string; references?: VideoPromptReference[]; warnings?: string[]; textModel?: string; signature: string };

// MP is the only quality control in new H3 requests. P is display-only.
export function canonicalWorkflowQuality(input: WorkflowRunInput): WorkflowRunInput {
    if (!input.h3 || !h3WorkflowNumber(input.ref)) return input;
    const normalized = normalizeH3Quality(input.h3);
    const { resolution: _displayOnly, ...h3 } = normalized;
    const { videoQuality: _legacyDisplayOnly, ...rest } = input;
    return { ...rest, h3: h3 as H3WorkflowInput };
}
export function prepareWorkflowVideoPrompt(token: string, input: WorkflowRunInput, signal?: AbortSignal) {
    return workflowRequest<VideoPromptPreparation | null>("/huabu/api/v1/video-prompts/prepare", token, signal, canonicalWorkflowQuality(input));
}

export async function optimizeWorkflowVideoPrompt(token: string, input: WorkflowRunInput, signal?: AbortSignal) {
    try {
        return await workflowRequest<VideoPromptPreparation | null>("/huabu/api/v1/video-prompts/optimize", token, signal, canonicalWorkflowQuality(input));
    } finally {
        void useUserStore.getState().hydrateUser();
    }
}

export class WorkflowRequestError extends Error {
    validationCode?: string;
    status?: number;
    retryable: boolean;

    constructor(message: string, status?: number, retryable = false) {
        super(message);
        this.name = "WorkflowRequestError";
        this.status = status;
        this.retryable = retryable;
    }
}

function isRetryableWorkflowStatus(status?: number) {
    return status === undefined || status === 408 || status === 429 || status >= 500;
}

export function isRetryableWorkflowError(error: unknown) {
    if (error instanceof WorkflowRequestError) return error.retryable;
    if (error instanceof TypeError) return true;
    return error instanceof Error && /(?:失败|status)[：:\s]*(408|429|5\d\d)\b/i.test(error.message);
}

async function workflowRequest<T>(path: string, token: string, signal?: AbortSignal, body?: unknown): Promise<T> {
    let response: Response;
    try {
        response = await fetch(path, {
            method: body === undefined ? "GET" : "POST",
            headers: { Authorization: `Bearer ${token}`, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
            body: body === undefined ? undefined : JSON.stringify(body),
            signal,
        });
    } catch (error) {
        if (error instanceof Error && error.name === "AbortError") throw error;
        throw new WorkflowRequestError("工作流网络请求失败", undefined, true);
    }
    let result: { code: number; data: T; msg: string };
    try {
        const payload: unknown = await response.json();
        if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new Error("invalid response");
        result = payload as typeof result;
    } catch {
        throw new WorkflowRequestError("工作流响应格式无效", response.status, isRetryableWorkflowStatus(response.status));
    }
    if (!response.ok || result.code !== 0) {
        const validationCode = result.data && typeof result.data === "object" && "validationCode" in result.data ? String(result.data.validationCode) : undefined;
        if (response.status === 401 && typeof window !== "undefined") window.dispatchEvent(new CustomEvent("canvas-session-rejected", { detail: { authorization: "Bearer " + token, validationCode } }));
        if (response.status === 422 && (result.data as {validationCode?: string} | null)?.validationCode === "VIDEO_DIALOGUE_VALIDATION") {
            const error = new WorkflowRequestError(result.msg || "请检查角色与对白配置", response.status, false);
            error.validationCode = "VIDEO_DIALOGUE_VALIDATION";
            throw error;
        }
        throw new WorkflowRequestError(result.msg || "工作流请求失败", response.status, !response.ok && isRetryableWorkflowStatus(response.status));
    }
    return result.data;
}

function requireArchivedWorkflowResult(task: WorkflowGenerationTask) {
    if (task.status === "succeeded" && (!task.urls?.length || task.urls.some((url) => !task.media?.some((item) => item.url === url && item.storageKey?.startsWith("server:"))))) {
        throw new WorkflowRequestError("工作流结果尚未保存对象存储，无法使用，请检查任务归档状态");
    }
    return task;
}

export async function submitWorkflowTask(token: string, input: WorkflowRunInput, signal?: AbortSignal) {
    const task = requireArchivedWorkflowResult(await workflowRequest<WorkflowGenerationTask>("/huabu/api/v1/workflow-tasks", token, signal, canonicalWorkflowQuality(input)));
    void useUserStore.getState().hydrateUser();
    return task;
}

export async function getWorkflowTask(token: string, id: string, signal?: AbortSignal) {
    return requireArchivedWorkflowResult(await workflowRequest<WorkflowGenerationTask>(`/huabu/api/v1/workflow-tasks/${encodeURIComponent(id)}`, token, signal));
}

export function comfyOutputStorageKey(url: string) {
    try {
        const parsed = new URL(url, typeof window === "undefined" ? "http://localhost" : window.location.origin);
        const deployed = parsed.pathname.match(/^\/api\/comfy-outputs\/([a-f\d]{32})$/i);
        if (deployed && (typeof window === "undefined" || parsed.origin === window.location.origin)) return `comfy:${deployed[1]}`;
        const match = parsed.pathname.match(/^\/outputs\/([a-f\d]{16,64})$/i);
        if (parsed.protocol !== "http:" || parsed.hostname !== "127.0.0.1" || parsed.port !== "8189" || !match) return "";
        return `comfy:${match[1]}`;
    } catch {
        return "";
    }
}

export async function runWorkflowTask(token: string, input: WorkflowRunInput, signal?: AbortSignal, onUpdate?: (task: WorkflowGenerationTask) => void) {
    try {
        let task = await submitWorkflowTask(token, input, signal);
        onUpdate?.(task);
        while (task.status === "queued" || task.status === "running") {
            await new Promise<void>((resolve, reject) => {
                let timer: ReturnType<typeof setTimeout>;
                const onAbort = () => { clearTimeout(timer); reject(new DOMException("已停止等待", "AbortError")); };
                timer = setTimeout(() => { signal?.removeEventListener("abort", onAbort); resolve(); }, 5000);
                if (signal?.aborted) onAbort();
                else signal?.addEventListener("abort", onAbort, { once: true });
            });
            task = await getWorkflowTask(token, task.id, signal);
            onUpdate?.(task);
        }
        if (task.status === "failed") throw new WorkflowRequestError(task.error || "工作流运行失败");
        return task;
    } finally {
        void useUserStore.getState().hydrateUser();
    }
}

export async function workflowMediaSource(url: string): Promise<string> {
    if (!url) throw new Error("工作流素材地址为空");
    const token = useUserStore.getState().token;
    if (!token) throw new Error("请先登录，参考素材保存对象存储后才能使用");
    if (/^https?:\/\//i.test(url) || url.startsWith("data:")) return (await archiveMediaSource(url, "", token)).url;
    const response = await fetch(url);
    if (!response.ok) throw new Error(`读取工作流素材失败：${response.status}`);
    const blob = await response.blob();
    const source = await readFileAsDataUrl(new File([blob], "workflow-media", { type: blob.type }), "读取素材失败：workflow-media");
    return (await archiveMediaSource(source, "", token)).url;
}
