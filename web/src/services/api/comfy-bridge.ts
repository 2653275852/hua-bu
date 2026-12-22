/**
 * 文件职责：实现前端服务与 API 客户端中的ComfyUI、Bridge职责。
 */

import type { WorkflowCapability, WorkflowFieldMapping, WorkflowGraphPreview } from "@/lib/workflow-channel";
import { apiDelete, apiGet, apiPost, apiPut } from "@/services/api/request";
import type { AdminSettings } from "@/services/api/admin";

export type ComfyBridgeSummary = {
    id: string;
    name: string;
    enabled: boolean;
    online: boolean;
    lastSeenAt?: string;
    workers: ComfyWorkerConfig[];
    capabilities?: {
        comfyOnline?: boolean;
        comfyUrl?: string;
        workflowDir?: string;
        workflows?: Array<{ workflowId: string; title?: string }>;
        workers?: ComfyWorkerStatus[];
    };
};

export type ComfyWorkerConfig = { id: string; name: string; url: string; enabled: boolean; workflowIds?: string[] };
export type ComfyWorkerStatus = ComfyWorkerConfig & { online?: boolean };

export type ComfyBridgeRegistration = { bridge: ComfyBridgeSummary; token: string };
export type ComfyBridgeInspectInput = { bridgeId: string; workflowId: string; workflowJson?: Record<string, unknown>; capability: WorkflowCapability };
export type ComfyBridgeInspectResult = { workflowJson: Record<string, unknown>; workflowGraph?: WorkflowGraphPreview; fields: WorkflowFieldMapping[] };

const bridgePath = (admin: boolean) => admin ? "/huabu/api/admin/comfy-bridges" : "/huabu/api/v1/comfy-bridges";

export function installH3Workflows(token: string, bridgeId: string) {
    return apiPost<AdminSettings>(`${bridgePath(true)}/h3-workflows`, { bridgeId }, token);
}

export function listComfyBridges(token: string, admin = false) {
    return apiGet<ComfyBridgeSummary[]>(bridgePath(admin), undefined, token);
}

export function createComfyBridge(token: string, name: string, admin = false) {
    return apiPost<ComfyBridgeRegistration>(bridgePath(admin), { name }, token);
}

export function deleteComfyBridge(token: string, id: string, admin = false) {
    return apiDelete<{ deleted: boolean }>(`${bridgePath(admin)}/${encodeURIComponent(id)}`, token);
}

export function saveComfyBridgeWorkers(token: string, id: string, workers: ComfyWorkerConfig[]) {
    return apiPut<ComfyBridgeSummary>(`${bridgePath(true)}/${encodeURIComponent(id)}/workers`, { workers }, token);
}

export function inspectComfyBridge(token: string, input: ComfyBridgeInspectInput, admin = false) {
    return apiPost<ComfyBridgeInspectResult>(`${bridgePath(admin)}/inspect`, input, token);
}
