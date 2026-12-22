/**
 * 文件职责：实现前端服务与 API 客户端中的生成、logs职责。
 */

import { apiDelete, apiGet, apiPost } from "@/services/api/request";

export async function fetchVideoGenerationLogs<T>(token: string) {
    return apiGet<T[]>("/huabu/api/v1/generation-logs/videos", undefined, token);
}

export async function saveVideoGenerationLogs<T>(token: string, logs: T[]) {
    return apiPost<T[]>("/huabu/api/v1/generation-logs/videos", { logs }, token);
}

export async function deleteVideoGenerationLog(token: string, id: string) {
    return apiDelete<{ deleted: boolean }>(`/huabu/api/v1/generation-logs/videos/${encodeURIComponent(id)}`, token);
}

export async function deleteVideoGenerationLogs(token: string, ids: string[]) {
    return apiPost<{ deleted: boolean }>("/huabu/api/v1/generation-logs/videos/delete", { ids }, token);
}

export async function fetchImageGenerationLogs<T>(token: string) {
    return apiGet<T[]>("/huabu/api/v1/generation-logs/images", undefined, token);
}

export async function saveImageGenerationLogs<T>(token: string, logs: T[]) {
    return apiPost<T[]>("/huabu/api/v1/generation-logs/images", { logs }, token);
}

export async function deleteImageGenerationLogs(token: string, ids: string[]) {
    return apiPost<{ deleted: boolean }>("/huabu/api/v1/generation-logs/images/delete", { ids }, token);
}


