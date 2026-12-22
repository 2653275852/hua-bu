import { apiPost } from "@/services/api/request";

export type CanvasAgentModelCallTrace = {
    sessionId: string;
    turnId: string;
    callNo: number;
    phase: string;
    purpose: string;
    model: string;
    channelId: string;
    status: "running" | "completed" | "failed";
    estimatedInputTokens: number;
    actualInputTokens?: number;
    outputTokens?: number;
    requestSnapshot: string;
    responseText?: string;
    toolCalls?: string;
    toolResults?: string;
    errorText?: string;
    startedAt: string;
};

export async function saveCanvasAgentTurnTrace(token: string, projectId: string, turn: {
    sessionId: string;
    turnId: string;
    userText: string;
    assistantText: string;
    status: "running" | "completed" | "failed" | "stopped";
    model: string;
    startedAt: string;
}) {
    return apiPost<{ saved: boolean }>(`/huabu/api/v1/canvas/projects/${encodeURIComponent(projectId)}/agent-turns`, turn, token, { timeoutMs: 15000 });
}

export async function saveCanvasAgentModelCallTrace(token: string, projectId: string, call: CanvasAgentModelCallTrace) {
    const { turnId, ...body } = call;
    const boundedBody = {
        ...body,
        requestSnapshot: boundCanvasAgentJson(body.requestSnapshot, 48 * 1024),
        responseText: body.responseText === undefined ? undefined : truncateCanvasAgentLogText(body.responseText, 48 * 1024),
        toolCalls: body.toolCalls === undefined ? undefined : boundCanvasAgentJson(body.toolCalls, 48 * 1024),
        toolResults: body.toolResults === undefined ? undefined : boundCanvasAgentJson(body.toolResults, 48 * 1024),
        errorText: body.errorText === undefined ? undefined : truncateCanvasAgentLogText(body.errorText, 1_800),
    };
    return apiPost<{ saved: boolean }>(`/huabu/api/v1/canvas/projects/${encodeURIComponent(projectId)}/agent-turns/${encodeURIComponent(turnId)}/model-calls`, boundedBody, token, { timeoutMs: 20000 });
}

export function serializeCanvasAgentRequestSnapshot(value: unknown) {
    return serializeCanvasAgentLogField(value, 3 * 1024 * 1024);
}

export function boundCanvasAgentJson(value: string, maxBytes = 48 * 1024) {
    const originalBytes = new TextEncoder().encode(value).byteLength;
    if (originalBytes <= maxBytes) return value;

    const compact = JSON.stringify({
        truncated: true,
        originalBytes,
        excerpt: value.slice(0, Math.max(0, Math.floor((maxBytes - 128) / 4))),
    });
    return new TextEncoder().encode(compact).byteLength <= maxBytes ? compact : JSON.stringify({ truncated: true, originalBytes });
}

export function serializeCanvasAgentLogField(value: unknown, maxBytes = 48 * 1024) {
    const redact = (item: unknown): unknown => {
        if (typeof item === "string") {
            if (/^data:(?:image|audio|video)\//i.test(item)) return `[媒体内容已省略，${item.length}字符]`;
            return item
                .replace(/(https?:\/\/[^\s"'<>?]+)\?[^\s"'<>]*/gi, "$1?[签名参数已省略]")
                .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [已脱敏]")
                .replace(/\bsk-[A-Za-z0-9_-]{16,}\b/g, "[API Key 已脱敏]");
        }
        if (Array.isArray(item)) return item.map(redact);
        if (!item || typeof item !== "object") return item;
        return Object.fromEntries(Object.entries(item).map(([key, entry]) => [
            key,
            /^(?:authorization|api[_-]?key|access[_-]?token|refresh[_-]?token|cookie)$/i.test(key) ? "[已脱敏]" : redact(entry),
        ]));
    };
    return boundCanvasAgentJson(JSON.stringify(redact(value)), maxBytes);
}

export function canvasAgentTraceErrorMessage(error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    return truncateCanvasAgentLogText(message, 1_800);
}

export function truncateCanvasAgentLogText(value: string, maxBytes: number) {
    const bytes = new TextEncoder().encode(value);
    if (bytes.byteLength <= maxBytes) return value;
    const excerpt = new TextDecoder().decode(bytes.slice(0, Math.max(0, maxBytes - 32)));
    return excerpt + "…[已截断]";
}
