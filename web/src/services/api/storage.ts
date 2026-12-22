/**
 * 文件职责：实现前端服务与 API 客户端中的存储职责。
 */

import { apiDelete, apiGet, apiPost } from "@/services/api/request";
import type { UserWebDAVStorageProvider } from "@/services/image-storage";

export type RegisteredStorageObject = {
    url: string;
    storageKey: string;
    bytes: number;
    mimeType: string;
    mediaDurationMs?: number;
};

export type StoredMediaSource = RegisteredStorageObject & { sourceUrl: string };

export function requireStoredMedia<T extends { url: string; storageKey: string }>(media: T): T {
    if (!media.storageKey?.startsWith("server:") || !/^https?:\/\//i.test(media.url)) throw new Error("素材尚未保存到公开 HTTP/HTTPS 对象存储，不能作为生成结果使用");
    return media;
}

export async function archiveMediaSource(url: string, kind = "", token?: string) {
    return requireStoredMedia(await apiPost<RegisteredStorageObject & { width?: number; height?: number }>("/huabu/api/v1/files/archive", { url, kind }, token));
}

export function getStoredMediaSources(token: string) {
    return apiGet<StoredMediaSource[]>("/huabu/api/v1/files/sources", undefined, token);
}

export type StorageObjectInfo = {
    id: string;
    objectKey: string;
    publicUrl: string;
    mimeType: string;
    bytes: number;
    mediaDurationMs?: number;
    direct: boolean;
};

export function getStorageObjectInfo(id: string) {
    return apiGet<StorageObjectInfo>(`/huabu/api/files/${encodeURIComponent(id)}`);
}

export function registerDirectStorageObject(
    token: string,
    payload: { provider: UserWebDAVStorageProvider; objectKey: string; mimeType: string; bytes: number; mediaDurationMs?: number },
) {
    return apiPost<RegisteredStorageObject>("/huabu/api/v1/files/direct", payload, token);
}

export function deleteDirectStorageObjectRecord(token: string, id: string) {
    return apiDelete<boolean>(`/huabu/api/v1/files/${encodeURIComponent(id)}/record`, token);
}
