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
        toolCalls: body.toolCalls === undefined ? undefined : boundCanvasAgentToolCalls(body.toolCalls, 48 * 1024),
        toolResults: body.toolResults === undefined ? undefined : boundCanvasAgentToolResults(body.toolResults, 48 * 1024),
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

export function boundCanvasAgentToolResults(value: string, maxBytes = 48 * 1024) {
    let parsed: unknown;
    try {
        parsed = JSON.parse(value);
    } catch {
        return boundCanvasAgentJson(value, maxBytes);
    }
    if (!Array.isArray(parsed)) return boundCanvasAgentJson(value, maxBytes);
    const entries: Record<string, unknown>[] = parsed.map((item): Record<string, unknown> => item && typeof item === "object" ? item as Record<string, unknown> : { result: item });
    const receipts = entries.map((item) => ({
        tool: boundedLabel(item.tool, 96),
        id: boundedLabel(item.id, 128),
        result: traceResultReceipt(item.result),
    }));
    let compact = JSON.stringify(receipts);
    if (new TextEncoder().encode(compact).byteLength <= maxBytes) return compact;

    const minimal = receipts.map((item) => ({
        tool: item.tool,
        id: item.id,
        result: Object.fromEntries(Object.entries(item.result).filter(([key]) => ["ok", "code", "errorCode", "stage", "status", "submitted", "nodeId", "taskId"].includes(key))),
    }));
    compact = JSON.stringify(minimal);
    if (new TextEncoder().encode(compact).byteLength > maxBytes) {
        const identifiers = entries.map((item) => ({ tool: boundedLabel(item.tool, 48), id: boundedLabel(item.id, 64) }));
        compact = JSON.stringify({ truncated: true, originalBytes: new TextEncoder().encode(value).byteLength, toolCount: entries.length, receipts: identifiers });
        return new TextEncoder().encode(compact).byteLength <= maxBytes ? compact : JSON.stringify({ truncated: true, originalBytes: new TextEncoder().encode(value).byteLength, toolCount: entries.length });
    }

    const remaining = Math.max(0, maxBytes - new TextEncoder().encode(compact).byteLength - 64);
    const perEntryBytes = Math.floor(remaining / Math.max(1, entries.length));
    if (perEntryBytes < 96) return compact;
    const detailed = minimal.map((item, index) => {
        const detail = truncateCanvasAgentLogText(JSON.stringify(entries[index].result ?? null), Math.min(4_000, perEntryBytes));
        return { ...item, detail };
    });
    compact = JSON.stringify(detailed);
    return new TextEncoder().encode(compact).byteLength <= maxBytes ? compact : JSON.stringify(minimal);
}

export function boundCanvasAgentToolCalls(value: string, maxBytes = 48 * 1024) {
    let parsed: unknown;
    try {
        parsed = JSON.parse(value);
    } catch {
        return boundCanvasAgentJson(value, maxBytes);
    }
    if (!Array.isArray(parsed)) return boundCanvasAgentJson(value, maxBytes);
    const calls: Record<string, unknown>[] = parsed.map((item): Record<string, unknown> => item && typeof item === "object" ? item as Record<string, unknown> : { arguments: item });
    const receipts = calls.map((item) => ({ id: boundedLabel(item.id, 128), name: boundedLabel(item.name, 96) }));
    const minimal = JSON.stringify(receipts);
    if (new TextEncoder().encode(minimal).byteLength > maxBytes) {
        return JSON.stringify({ truncated: true, originalBytes: new TextEncoder().encode(value).byteLength, callCount: calls.length });
    }
    const perCallBytes = Math.floor((maxBytes - new TextEncoder().encode(minimal).byteLength - 64) / Math.max(1, calls.length));
    if (perCallBytes < 96) return minimal;
    const detailed = calls.map((item, index) => ({
        ...receipts[index],
        arguments: truncateCanvasAgentLogText(typeof item.arguments === "string" ? item.arguments : JSON.stringify(item.arguments ?? {}), Math.min(4_000, perCallBytes)),
        ...(typeof item.argumentsError === "string" ? { argumentsError: truncateCanvasAgentLogText(item.argumentsError, 400) } : {}),
    }));
    const compact = JSON.stringify(detailed);
    return new TextEncoder().encode(compact).byteLength <= maxBytes ? compact : minimal;
}

export function enqueueCanvasAgentTraceWrite<T>(queues: Map<number, Promise<unknown>>, callNo: number, write: () => Promise<T>) {
    const previous = queues.get(callNo) || Promise.resolve();
    const queued = previous.catch(() => undefined).then(write);
    queues.set(callNo, queued);
    void queued.then(
        () => { if (queues.get(callNo) === queued) queues.delete(callNo); },
        () => { if (queues.get(callNo) === queued) queues.delete(callNo); },
    );
    return queued;
}

function traceResultReceipt(value: unknown) {
    if (!value || typeof value !== "object" || Array.isArray(value)) return { detail: boundedLabel(value, 240) };
    const result = value as Record<string, unknown>;
    const receipt: Record<string, unknown> = {};
    for (const key of ["ok", "code", "errorCode", "stage", "status", "submitted", "nodeId", "taskId", "projectId", "sessionId", "textOffset", "nextTextOffset", "textLength", "contentVersion", "revision", "total", "count", "scanComplete"]) {
        if (key in result) receipt[key] = result[key];
    }
    for (const key of ["message", "error"]) {
        if (typeof result[key] === "string") receipt[key] = truncateCanvasAgentLogText(result[key] as string, 500);
    }
    if (result.node && typeof result.node === "object") {
        const node = result.node as Record<string, unknown>;
        receipt.node = Object.fromEntries(["id", "title", "type", "status", "textOffset", "nextTextOffset", "textLength", "contentVersion", "revision"].filter(key => key in node).map(key => [key, boundedValue(node[key], 160)]));
        if (typeof node.text === "string") receipt.nodeTextExcerpt = truncateCanvasAgentLogText(node.text, 600);
        if (typeof node.prompt === "string") receipt.nodePromptExcerpt = truncateCanvasAgentLogText(node.prompt, 400);
    }
    for (const key of ["items", "nodes", "results"]) {
        if (!Array.isArray(result[key])) continue;
        receipt[key] = (result[key] as unknown[]).slice(0, 16).map((item) => {
            if (!item || typeof item !== "object" || Array.isArray(item)) return boundedLabel(item, 160);
            const row = item as Record<string, unknown>;
            const summary: Record<string, unknown> = Object.fromEntries(["id", "nodeId", "taskId", "title", "type", "kind", "name", "status", "hasMedia", "summary", "matchOffset", "found", "missing", "ambiguous"].filter(field => field in row).map(field => [field, boundedValue(row[field], field === "summary" ? 220 : 140)]));
            if (Array.isArray(row.matches)) summary.matches = row.matches.slice(0, 8).map((match) => match && typeof match === "object" ? traceResultReceipt(match) : boundedLabel(match, 80));
            if (Array.isArray(row.nodeIds)) summary.nodeIds = row.nodeIds.slice(0, 12).map(id => boundedLabel(id, 128));
            return summary;
        });
        if ((result[key] as unknown[]).length > 16) receipt[`${key}Omitted`] = (result[key] as unknown[]).length - 16;
    }
    return receipt;
}

function boundedLabel(value: unknown, maxChars: number) {
    const text = typeof value === "string" ? value : value === undefined || value === null ? "" : String(value);
    return text.length <= maxChars ? text : text.slice(0, maxChars - 1) + "…";
}

function boundedValue(value: unknown, maxChars: number) {
    return typeof value === "string" ? boundedLabel(value, maxChars) : value;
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
