/**
 * 文件职责：实现前端服务与 API 客户端中的本地、Agent职责。
 */

import { nanoid } from "nanoid";

export type LocalAgentRuntime = "codex" | "dsh";
type LocalAgentRpcOptions = { timeoutMs?: number };
export type LocalAgentConnection = { endpoint: string; token: string };
export type LocalAgentRpcEvent = {
    id?: string | number;
    runtime?: LocalAgentRuntime;
    generation: number;
    method: string;
    params: Record<string, unknown> & {
        threadId?: string; turnId?: string; itemId?: string; delta?: string;
        item?: { id: string; type: string; text?: string };
        turn?: { id: string; status: string; error?: { message: string } };
    };
};
export type LocalAgentToolEvent = { requestId: string; source: LocalAgentRuntime | "external"; generation: number; name: string; arguments: Record<string, unknown> };
export type LocalAgentModel = {
    model: string; displayName: string; defaultReasoningEffort: string; isDefault: boolean;
    supportedReasoningEfforts: Array<{ reasoningEffort: string; description: string }>;
};
export function normalizeLocalAgentEndpoint(endpoint: string) {
    try {
        const url = new URL(endpoint);
        if (url.protocol !== "http:" || !["127.0.0.1", "localhost"].includes(url.hostname) || url.username || url.password || url.pathname !== "/" || url.search || url.hash) throw new Error();
        return url.origin;
    } catch { throw new Error("本地 Agent 地址必须为 http://127.0.0.1:端口"); }
}
function localAgentRequestEndpoint(endpoint: string) {
    const localEndpoint = normalizeLocalAgentEndpoint(endpoint);
    return localEndpoint;
}
export async function readLocalAgentConfig(endpoint: string): Promise<{ url: string; hasToken: boolean; runtimes?: Array<{ id: LocalAgentRuntime; name: string; available: boolean }> }> {
    const url = localAgentRequestEndpoint(endpoint);
    let response: Response;
    try { response = await fetch(url + "/config", { signal: AbortSignal.timeout(5_000) }); }
    catch { throw new Error("未连接到本地 Agent，请先启动服务，再使用插件自动连接"); }
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "无法读取本地 Agent 状态");
    return result;
}
export function createLocalAgentClient(
    connection: LocalAgentConnection,
    runtime: LocalAgentRuntime,
    canvasId: string,
    tools: unknown[],
    handlers: { rpc: (event: LocalAgentRpcEvent) => void; tool: (event: LocalAgentToolEvent) => void; cancelTool: (requestId: string) => void; ready: () => Promise<void>; error: (error: Error) => void; status: (message: string) => void },
) {
    const clientId = nanoid();
    const endpoint = localAgentRequestEndpoint(connection.endpoint);
    const lifetime = new AbortController();
    let currentGeneration = 0;
    let serviceId = "";
    const syncGeneration = (generation: number, message: string) => {
        if (!(generation > currentGeneration)) return;
        const previous = currentGeneration;
        currentGeneration = generation;
        handlers.rpc({ generation: previous, method: "bridge/disconnected", params: { message } });
    };
    const request = async <T>(path: string, body: Record<string, unknown>, options?: LocalAgentRpcOptions): Promise<T> => {
        // Startup reads need a deadline; generation RPCs keep their full task lifetime.
        const timeoutMs = options?.timeoutMs ?? (path === "/rpc" ? undefined : 30_000);
        const response = await fetch(endpoint + path, {
            method: "POST",
            headers: { "content-type": "application/json", "x-canvas-agent-token": connection.token },
            body: JSON.stringify({ clientId, runtime, ...body }),
            signal: timeoutMs === undefined ? lifetime.signal : AbortSignal.any([lifetime.signal, AbortSignal.timeout(timeoutMs)]),
        });
        const result = await response.json();
        if (path === "/rpc") syncGeneration(Number(response.headers.get("x-canvas-agent-generation")), result?.error || "本地 Agent 连接已断开");
        if (!response.ok && !(path === "/result" && response.status === 409)) throw new Error(result.error || result.msg || "本地 Agent 请求失败");
        return result as T;
    };
    const rpc = async <T>(method: string, params: Record<string, unknown> = {}, options?: LocalAgentRpcOptions): Promise<T> => {
        const requestGeneration = currentGeneration;
        let result: T | undefined;
        try { result = await request<T>("/rpc", { method, params, generation: requestGeneration }, options); }
        catch (error) { if (requestGeneration === currentGeneration) throw error; }
        if (requestGeneration !== currentGeneration) throw new DOMException("本地 Agent 请求已停止", "AbortError");
        return result as T;
    };
    let streamOpen = false;
    const fail = (error: unknown) => {
        if (!lifetime.signal.aborted) handlers.error(error instanceof Error ? error : new Error("本地 Agent 连接已断开"));
    };
    const listeners = new Map<string, (value: never) => void>();
    const listen = <T>(name: string, listener: (value: T) => void) => listeners.set(name, listener as (value: never) => void);
    listen<LocalAgentRpcEvent>("rpc", (event) => {
        if (event.runtime && event.runtime !== runtime) return;
        if (event.generation !== currentGeneration) return;
        if (event.method === "bridge/disconnected") syncGeneration(event.generation + 1, String(event.params?.message || "本地 Agent 连接已断开"));
        else handlers.rpc({ ...event, params: event.params || {} });
    });
    listen<LocalAgentToolEvent>("tool", (event) => { if (event.source === "external" || (event.source === runtime && event.generation === currentGeneration)) handlers.tool(event); });
    listen<{ requestId: string }>("tool-cancel", ({ requestId }) => handlers.cancelTool(requestId));
    void (async () => {
        try {
            handlers.status("正在建立 Agent 轮询通道…");
            const initial = await fetch(endpoint + "/events/poll?" + new URLSearchParams({ clientId, wait: "0" }), {
                headers: { "x-canvas-agent-token": connection.token }, signal: lifetime.signal, cache: "no-store",
            });
            if (!initial.ok) throw new Error((await initial.json()).error || "本地 Agent 轮询通道连接失败");
            streamOpen = true;
            handlers.status("轮询通道已连接，正在注册当前画布…");
            const result = await request<{ serviceId: string }>("/connect", { canvasId, tools });
            serviceId = result.serviceId;
            handlers.status("画布注册成功，正在启动运行时并读取模型…");
            await handlers.ready();
            if (lifetime.signal.aborted) return;
            handlers.status("连接完成");
            while (!lifetime.signal.aborted) {
                const response = await fetch(endpoint + "/events/poll?" + new URLSearchParams({ clientId, wait: "15000" }), {
                    headers: { "x-canvas-agent-token": connection.token }, signal: lifetime.signal, cache: "no-store",
                });
                const result = await response.json();
                if (!response.ok) throw new Error(result.error || "本地 Agent 事件轮询失败");
                for (const item of result.events || []) listeners.get(item.event)?.(item.data);
            }
        } catch (error) {
            if (!lifetime.signal.aborted) fail(error);
        } finally { streamOpen = false; }
    })();
    return {
        rpc,
        stop: () => { currentGeneration += 1; return rpc("bridge/stop"); },
        get serviceId() { return serviceId; },
        reply: (event: LocalAgentRpcEvent, result?: unknown, error?: { code: number; message: string }) => request("/reply", { id: event.id, generation: event.generation, result, error }),
        result: (requestId: string, result?: unknown, error?: string) => request("/result", { requestId, result, error }),
        connected: () => streamOpen,
        signal: lifetime.signal,
        close: () => { void request("/disconnect", {}).catch(() => {}); lifetime.abort(); },
    };
}

export async function pairLocalAgent(endpoint: string): Promise<LocalAgentConnection> {
 const response = await fetch(normalizeLocalAgentEndpoint(endpoint) + '/pair', { method: 'POST', signal: AbortSignal.timeout(5000), cache: 'no-store' });
 const result = await response.json();
 if (!response.ok || !result.token) throw new Error(result.error || 'Start the updated Windows Agent to connect.');
 return { endpoint: normalizeLocalAgentEndpoint(result.url), token: result.token };
}
