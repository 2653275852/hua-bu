/**
 * 文件职责：分类保存失败、比较画布内容并去重本机恢复草稿。
 */

import type { CanvasProject } from "../stores/use-canvas-store";
import { canvasValueEqual } from "./canvas-sync";

export type CanvasSaveIssue = { kind: "network" | "conflict" | "session" | "locked" | "permission" | "invalid"; message: string; retryable: boolean };

export function canvasSaveIssue(error: unknown): CanvasSaveIssue {
    const status = error && typeof error === "object" && "status" in error ? Number(error.status) : 0;
    const code = error && typeof error === "object" && "validationCode" in error ? String(error.validationCode) : "";
    const detail = error instanceof Error ? error.message : "保存请求失败";
    if (status === 401) return { kind: "session", retryable: false, message: "登录已失效，已暂停同步。本机草稿保留，请重新登录。" };
    if (status === 409 && (!code || code === "CANVAS_REVISION_CONFLICT")) return { kind: "conflict", retryable: false, message: "数据库中已有更新，本次没有覆盖。请先比较两份内容。" };
    if (status === 423 || code === "CANVAS_EDITOR_LOCKED") return { kind: "locked", retryable: false, message: "另一页面拥有编辑权，已暂停同步。本机草稿保留。" };
    if (status === 403) return { kind: "permission", retryable: false, message: "当前账号没有保存权限。本机草稿保留，请核对账号权限。" };
    if (status >= 400 && status < 500 && ![408, 429].includes(status)) return { kind: "invalid", retryable: false, message: "保存内容需要检查：" + detail };
    return { kind: "network", retryable: true, message: "暂未收到服务器保存确认，正在重试。本机草稿保留，无需另存。" };
}

// Content identity deliberately ignores timestamps, server acknowledgements and local recovery bookkeeping.
export function canvasDraftContent(project: CanvasProject) {
    return Object.fromEntries(Object.entries(project).filter(([key]) => !["serverRevision", "updatedAt", "recoveryDraftKey", "recoveryOf"].includes(key)));
}
export function sameCanvasDraft(a: CanvasProject, b: CanvasProject) {
    return canvasValueEqual(canvasDraftContent(a), canvasDraftContent(b));
}
// Local content identity, not a security hash. Timestamps and recovery metadata
// cannot turn a discarded version into a new recovery draft in another tab.
export function canvasDraftFingerprint(project: CanvasProject) {
    const text = JSON.stringify(canvasDraftContent(project), (_key, value) =>
        value && typeof value === "object" && !Array.isArray(value)
            ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b))) : value);
    const hashes = [0x811c9dc5, 0x9e3779b9, 0x85ebca6b, 0xc2b2ae35];
    const primes = [16777619, 2246822519, 3266489917, 668265263];
    for (let i = 0; i < text.length; i++) {
        const code = text.charCodeAt(i);
        for (let n = 0; n < hashes.length; n++) hashes[n] = Math.imul(hashes[n] ^ code, primes[n]);
    }
    return "v1-" + text.length + "-" + hashes.map(value => (value >>> 0).toString(16).padStart(8, "0")).join("");
}
export function uniqueCanvasDrafts(drafts: CanvasProject[], confirmed: CanvasProject[] = []) {
    const result: CanvasProject[] = [];
    for (const draft of drafts) {
        if (confirmed.some((saved) => sameCanvasDraft(draft, saved)) || result.some((saved) => sameCanvasDraft(draft, saved))) continue;
        result.push(draft);
    }
    return result;
}

export function canvasNodeChanges(local: CanvasProject, server: CanvasProject) {
    const ours = new Map(local.nodes.map((node) => [node.id, node]));
    const theirs = new Map(server.nodes.map((node) => [node.id, node]));
    return {
        onlyLocal: local.nodes.filter((node) => !theirs.has(node.id)).length,
        onlyServer: server.nodes.filter((node) => !ours.has(node.id)).length,
        changed: local.nodes.filter((node) => theirs.has(node.id) && !canvasValueEqual(node, theirs.get(node.id))).length,
    };
}
