"use client";

/** 连接本地 DSH/Codex Agent，管理会话、Skill 发现、RPC 工具执行及用户补充消息。 */

import { useEffect, useRef, useState } from "react";
import {
    pairLocalAgent, createLocalAgentClient, normalizeLocalAgentEndpoint, type LocalAgentConnection, type LocalAgentModel, type LocalAgentRpcEvent, type LocalAgentRuntime, type LocalAgentToolEvent,
} from "@/services/api/local-agent";
import { canvasAgentSystemPrompt } from "@/services/api/canvas-agent";
import { fetchSystemAgentSkillFile } from "@/services/api/agent-skills";
import { useUserStore } from "@/stores/use-user-store";
import type { CanvasAgentState } from "../types";
import { canvasAgentAllowsArrangement, executeActions, type RunCanvasAgentInput, type RunCanvasAgentResult } from "./canvas-agent-runtime";
import { buildCanvasAgentSkillPrompt } from "./canvas-agent-skills";
import { buildCanvasAgentHarnessPrompt } from "./canvas-agent-harness-prompt";
import { canvasAgentRequestCapabilities, classifyCanvasAgentRequest } from "./canvas-agent-request-routing";
import { createLocalAgentSteering, type SteeringInput, type SteeringStatus } from "./local-agent-steering";
import { buildCanvasAgentSkillCatalogPrompt, createCanvasAgentSkillLibrary, isCanvasAgentAvailableSkill } from "./canvas-agent-skill-library";
import { loadCanvasAgentSkills } from "./canvas-agent-skill-provider";
import { dispatchCanvasAgentTool } from "./canvas-agent-tool-dispatcher";
import {
    canvasAgentToolDefinitionsForRuntime, normalizeCanvasAgentAction,
    type CanvasAgentAction, type CanvasAgentToolResult,
} from "./canvas-agent-tools";

type Client = ReturnType<typeof createLocalAgentClient>;
type RunInput = RunCanvasAgentInput & {
    threadId?: string; serviceId?: string; model?: string; effort?: string;
    onThread: (threadId: string, serviceId: string) => void; onText: (text: string) => void;
    pendingInputs?: () => SteeringInput[];
    onInputStatus?: (id: string, status: SteeringStatus, message?: string) => void;
};
type ActiveRun = {
    input: RunInput; state: CanvasAgentState; threadId?: string; turnId?: string;
    skills: ReturnType<typeof createCanvasAgentSkillLibrary>;
    buffer: LocalAgentRpcEvent[]; messages: Map<string, string>; finished: boolean; controller: AbortController;
    finish: (error?: Error) => void;
    steering?: ReturnType<typeof createLocalAgentSteering>;
    handingOff?: boolean;
};
const CONNECTION_KEY = "canvas-local-agent-connection";
const LEGACY_CONNECTION_KEY = "canvas-codex-connection";
const defaultConnection = { endpoint: "http://127.0.0.1:3210", token: "" };
const agentTools = canvasAgentToolDefinitionsForRuntime("dsh").map(({ function: tool }) => ({ name: tool.name, description: tool.description, inputSchema: tool.parameters }));
const stopped = () => new DOMException("Agent 已停止", "AbortError");

export function useLocalAgent(options: {
    enabled?: boolean;
    runtime: LocalAgentRuntime;
    canvasId: string;
    executeTool: (action: CanvasAgentAction, signal: AbortSignal) => Promise<CanvasAgentToolResult>;
    onApproval: (request: LocalAgentRpcEvent, signal: AbortSignal) => Promise<unknown>;
    onBootstrap: () => void;
}) {
    const runtimeName = options.runtime === "dsh" ? "DeepSeek Harness" : "Codex";
    const [connection, setConnectionState] = useState<LocalAgentConnection>(defaultConnection);
    const [models, setModels] = useState<LocalAgentModel[]>([]);
    const [status, setStatus] = useState<"idle" | "connecting" | "ready" | "error">("idle");
    const [error, setError] = useState("");
    const [statusDetail, setStatusDetail] = useState("等待连接");
    const [retry, setRetry] = useState(0);
    const [enabled, setEnabled] = useState(options.enabled !== false);
    const connectionAttempt = useRef(0);
    const client = useRef<Client | null>(null);
    const active = useRef<ActiveRun | null>(null);
    const dispatch = useRef<((event: LocalAgentRpcEvent) => void) | null>(null);
    const latest = useRef(options);
    latest.current = options;
    const disconnect = () => {
        connectionAttempt.current += 1;
        active.current?.finish(stopped());
        client.current?.close();
        client.current = null;
        dispatch.current = null;
        setEnabled(false);
        setStatus("idle");
        setError("");
    };
    const connect = async (next: LocalAgentConnection) => {
        if (options.enabled === false) return false;
        disconnect();
        const attempt = connectionAttempt.current;
        setStatus("connecting");
        setStatusDetail("正在校验连接地址和 Token…");
        try {
            const value = { ...next, endpoint: normalizeLocalAgentEndpoint(next.endpoint), token: next.token.trim() };
            Object.assign(value, await pairLocalAgent(value.endpoint));
            try { localStorage.setItem(CONNECTION_KEY, JSON.stringify(value)); } catch { /* 仍允许当前页面连接 */ }
            setConnectionState(value);
            setEnabled(true);
            setRetry((value) => value + 1);
            return true;
        } catch (reason) {
            if (connectionAttempt.current === attempt) {
                setError(reason instanceof Error ? reason.message : "连接本地 Agent 失败");
                setStatus("error");
            }
            return false;
        }
    };
    useEffect(() => {
        if (options.enabled === false) return;
        try {
            const stored = JSON.parse(localStorage.getItem(CONNECTION_KEY) || localStorage.getItem(LEGACY_CONNECTION_KEY) || "null");
            if (stored && typeof stored.endpoint === "string" && typeof stored.token === "string") setConnectionState({ ...defaultConnection, ...stored });
        } catch { /* 本地配置不可用时使用默认值 */ }
        const bootstrap = () => {
            const hash = window.location.hash.slice(1);
            const params = new URLSearchParams(hash);
            if (!params.has("agentUrl") && !params.has("agentToken")) return;
            // 插件一次性连接凭据不能留在地址栏或浏览器历史中，先移除再发起连接。
            const remaining = hash.split("&").filter((part) => !["agentUrl", "agentToken"].includes(new URLSearchParams(part).keys().next().value || "")).join("&");
            window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search + (remaining ? "#" + remaining : ""));
            if (!params.get("agentUrl") || !params.get("agentToken")?.trim()) {
                disconnect();
                setError("自动连接链接缺少地址或 Token，请重新通过插件连接");
                setStatus("error");
                return;
            }
            void connect({ endpoint: params.get("agentUrl")!, token: params.get("agentToken")! }).then((connected) => {
                if (connected) latest.current.onBootstrap();
            });
        };
        bootstrap();
        window.addEventListener("hashchange", bootstrap);
        return () => { connectionAttempt.current += 1; window.removeEventListener("hashchange", bootstrap); };
    }, [options.enabled]);

    useEffect(() => {
        if (!enabled || !connection.token || !options.canvasId) return;
        try { normalizeLocalAgentEndpoint(connection.endpoint); }
        catch (reason) { setError((reason as Error).message); setStatus("error"); return; }
        setStatus("connecting");
        setError("");
        // MCP 工具写入串行排队，保证后续操作读取前序返回的真实节点和画布状态。
        let toolQueue = Promise.resolve();
        let approvalQueue = Promise.resolve();
        const approvals = new Map<string, AbortController>();
        const toolControllers = new Map<string, AbortController>();
        const failRun = (reason: unknown, pending: ActiveRun | null) => {
            if (client.current !== link || pending?.finished) return;
            const error = reason instanceof Error ? reason : new Error(runtimeName + " 请求失败");
            setError(error.message);
            pending?.finish(error);
        };
        const fail = (reason: Error) => {
            if (client.current !== link) return;
            setError(reason.message);
            setStatus("error");
            active.current?.finish(reason);
            approvals.forEach((controller) => controller.abort());
            client.current = null;
            dispatch.current = null;
            link.close();
        };
        const handleRpc = (event: LocalAgentRpcEvent) => {
            const pending = active.current;
            const params = event.params;
            if (event.method === "serverRequest/resolved") {
                approvals.get(String(params.requestId))?.abort();
                if (pending) pending.buffer = pending.buffer.filter((item) => String(item.id) !== String(params.requestId));
                return;
            }
            // Input receipts may arrive before the turn/start HTTP response.
            // Apply reference bindings before a following tool event can execute.
            if (pending && !pending.finished && pending.threadId === params.threadId && event.method === "turn/input" && typeof params.inputId === "string") {
                const status = params.status;
                if (status === "accepted" || status === "applied" || status === "discarded") pending.steering?.update(params.inputId, status);
                return;
            }
            if (pending && pending.threadId && pending.threadId === params.threadId && !pending.turnId) { pending.buffer.push(event); return; }
            const belongs = pending && !pending.finished && pending.threadId === params.threadId && pending.turnId === (params.turnId || params.turn?.id);
            if (event.method === "bridge/disconnected") {
                if (pending?.handingOff) return;
                failRun(new Error(String(params.message || runtimeName + " 连接已断开")), pending);
                approvals.forEach((controller) => controller.abort());
                return;
            }
            if (event.id !== undefined) {
                const supported = ["item/commandExecution/requestApproval", "item/fileChange/requestApproval", "item/permissions/requestApproval", "item/tool/requestUserInput", "mcpServer/elicitation/request"].includes(event.method);
                if (!supported) { void link.reply(event, undefined, { code: -32601, message: "当前画布未支持此本地 Agent 请求" }).catch((reason) => failRun(reason, pending)); return; }
                const controller = new AbortController();
                approvals.set(String(event.id), controller);
                approvalQueue = approvalQueue.then(async () => {
                    const denied = event.method === "item/permissions/requestApproval" ? { permissions: {}, scope: "turn" }
                        : event.method === "item/tool/requestUserInput" ? { answers: {} }
                        : event.method === "mcpServer/elicitation/request" ? { action: "decline", content: null } : { decision: "decline" };
                    try {
                        if (controller.signal.aborted) return;
                        const result = belongs && !pending.finished
                            ? await latest.current.onApproval(event, AbortSignal.any([pending.controller.signal, controller.signal])) : denied;
                        if (!controller.signal.aborted) await link.reply(event, pending?.finished ? denied : result);
                    } finally { if (approvals.get(String(event.id)) === controller) approvals.delete(String(event.id)); }
                }).catch((reason) => failRun(reason, pending));
                return;
            }
            if (!belongs) return;
            if (pending.handingOff) return;
            if (event.method === "item/agentMessage/delta" && params.itemId) {
                pending.messages.set(params.itemId, (pending.messages.get(params.itemId) || "") + (params.delta || ""));
                pending.input.onText([...pending.messages.values()].join("\n\n"));
            } else if (event.method === "item/completed" && params.item?.type === "agentMessage") {
                pending.messages.set(params.item.id, params.item.text || "");
                pending.input.onText([...pending.messages.values()].join("\n\n"));
            } else if (event.method === "turn/completed") {
                const turn = params.turn!;
                const reason = turn.status === "failed" ? new Error(turn.error?.message || runtimeName + " 执行失败")
                    : turn.status === "interrupted" ? stopped() : undefined;
                if (!reason && pending.steering) pending.steering.completed();
                else pending.finish(reason);
            } else if (event.method === "item/started") {
                pending.input.onEvent?.({ status: "running", label: runtimeName + " 正在处理" });
            }
        };
        dispatch.current = handleRpc;
        const handleTool = (event: LocalAgentToolEvent) => {
            const pending = event.source === options.runtime ? active.current : null;
            const controller = new AbortController();
            const signal = AbortSignal.any([link.signal, controller.signal, ...(pending ? [pending.controller.signal] : [])]);
            toolControllers.set(event.requestId, controller);
            toolQueue = toolQueue.then(async () => {
                try {
                    signal.throwIfAborted();
                    if (client.current !== link || (event.source === options.runtime && !pending)) throw stopped();
                    if (pending?.handingOff) {
                        await link.result(event.requestId, { ok: false, code: "canvas_handoff_completed", message: "已交接到新画布，旧画布不再执行后续操作" });
                        return;
                    }
                    const action = normalizeCanvasAgentAction(event.name, event.arguments, event.requestId);
                    let result: CanvasAgentToolResult;
                    if (pending && action.name === "arrange_nodes" && !canvasAgentAllowsArrangement(pending.input.userText)) {
                        result = { ok: false, code: "action_not_requested", message: "用户没有要求整理画布，未执行节点排列" };
                    } else if (pending) {
                        const execution = await executeActions([action], pending.state, (current) => dispatchCanvasAgentTool(current, {
                            skill: (skillAction) => pending.skills.execute(skillAction, signal),
                            canvas: (canvasAction) => pending.input.executeAction(canvasAction, signal),
                        }), signal, pending.input.onEvent);
                        signal.throwIfAborted();
                        pending.state = execution.state;
                        pending.input.onCheckpoint?.({ state: pending.state, protocolMessages: [], contextCheckpoint: pending.input.contextCheckpoint });
                        result = execution.items[0].result;
                    } else result = await latest.current.executeTool(action, signal);
                    signal.throwIfAborted();
                    if (result.ok && result.code === "continuation_created" && pending) pending.handingOff = true;
                    await link.result(event.requestId, result);
                    if (pending?.handingOff) {
                        // Deliver the real saved-canvas receipt before closing this runtime.
                        // No abort/error is surfaced: the UI continues in a fresh workspace.
                        await link.stop().catch(() => {});
                        const text = "已保存进度并创建续做画布，正在切换新会话继续。";
                        pending.messages.set("canvas-handoff", text);
                        pending.input.onText([...pending.messages.values()].join("\n\n"));
                        pending.finish();
                    }
                } catch (reason) {
                    if (!signal.aborted) await link.result(event.requestId, undefined, reason instanceof Error ? reason.message : "画布工具执行失败");
                } finally { toolControllers.delete(event.requestId); }
            }).catch(fail);
        };
        const link = createLocalAgentClient(connection, options.runtime, options.canvasId, agentTools, {
            rpc: handleRpc, tool: handleTool, error: fail,
            cancelTool: (requestId) => toolControllers.get(requestId)?.abort(new Error("画布工具执行超时")),
            ready: async () => {
                setModels([]);
                setStatusDetail(runtimeName + " 正在初始化，首次启动可能需要 10–60 秒…");
                try {
                    let cursor: string | null = null;
                    const available: LocalAgentModel[] = [];
                    do {
                        const page: { data: LocalAgentModel[]; nextCursor: string | null } = await link.rpc("model/list", { limit: 100, cursor, includeHidden: false }, { timeoutMs: 60_000 });
                        available.push(...page.data);
                        cursor = page.nextCursor;
                    } while (cursor);
                    if (client.current !== link || !link.connected()) return;
                    setModels(available);
                    setError("");
                    setStatusDetail("已获取模型：" + (available.map((item) => item.displayName).join("、") || "默认模型"));
                    setStatus("ready");
                } catch (reason) {
                    if (reason instanceof Error && reason.name === "TimeoutError") {
                        fail(new Error(runtimeName + " 初始化超过60秒，请在本地 Agent 查看运行日志，或断开后重新连接。"));
                    } else if (!(reason instanceof Error && reason.name === "AbortError")) {
                        fail(reason instanceof Error ? reason : new Error(runtimeName + " 初始化失败"));
                    }
                }
            },
            status: setStatusDetail,
        });
        client.current = link;
        return () => {
            active.current?.finish(stopped());
            approvals.forEach((controller) => controller.abort());
            if (client.current === link) { client.current = null; dispatch.current = null; }
            link.close();
        };
    }, [options.canvasId, options.runtime, connection.endpoint, connection.token, retry, enabled]);

    const getClient = () => {
        if (!client.current?.connected() || status !== "ready") throw new Error(error || "请先连接本地 Agent");
        return client.current;
    };
    const run = async (input: RunInput): Promise<RunCanvasAgentResult> => {
        const link = getClient();
        // 服务端不同的 thread ID 空间不能互相恢复，切换本地服务时必须新建会话。
        const threadId = input.serviceId === link.serviceId ? input.threadId : undefined;
        if (active.current) throw new Error("当前本地 Agent 对话仍在运行");
        input.signal?.throwIfAborted();
        const accountToken = useUserStore.getState().token;
        const accountUserId = useUserStore.getState().user?.id;
        const checkAccount = () => {
            const current = useUserStore.getState();
            if (current.sessionInvalid || (accountUserId ? !current.token || current.user?.id !== accountUserId : current.token !== accountToken)) throw new Error("登录状态已变化，请重新发送消息");
        };
        const activeSkillContents = input.activeSkillContents?.filter(isCanvasAgentAvailableSkill);
        // 每次运行创建独立 Skill 库，已读取状态不会泄漏到后续对话或其他来源的同 ID Skill。
        const skillLibrary = createCanvasAgentSkillLibrary({
            initialSkills: activeSkillContents,
            loadSkills: async () => {
                checkAccount();
                const skills = await loadCanvasAgentSkills();
                checkAccount();
                return skills;
            },
            readFile: async (skillId, path) => {
                checkAccount();
                const file = await fetchSystemAgentSkillFile(skillId, path);
                checkAccount();
                return file;
            },
        });
        return new Promise((resolve, reject) => {
            const abort = () => {
                pending.finish(stopped());
                void link.stop().catch((reason) => { if (client.current === link && reason.name !== "AbortError") setError(reason.message); });
            };
            const pending: ActiveRun = {
                input, state: input.initialState, threadId, skills: skillLibrary,
                buffer: [], messages: new Map(), finished: false, controller: new AbortController(),
                finish: (reason) => {
                    if (pending.finished) return;
                    pending.finished = true;
                    pending.steering?.close();
                    pending.controller.abort();
                    input.signal?.removeEventListener("abort", abort);
                    if (active.current === pending) active.current = null;
                    if (reason) reject(reason);
                    else resolve({ reply: [...pending.messages.values()].join("\n\n"), state: pending.state, protocolMessages: [], contextCheckpoint: input.contextCheckpoint });
                },
            };
            active.current = pending;
            const formatInput = (item: { text: string; references: RunInput["references"] }) => {
                const references = item.references.filter(ref => ref.source !== "document").map((ref) => (ref.label || ref.title) + " → 节点 " + ref.id + "（" + ref.title + "）").join("；");
                const documents = item.references.filter(ref => ref.source === "document").map(ref => "【用户附件：" + ref.title + "】\n" + (ref.text || "附件没有可读取的文本")).join("\n\n");
                const text = item.references.filter(ref => ref.source === "document").reduce((text, ref) => text.split(`@[node:${ref.id}]`).join(`[${ref.title}]`), item.text);
                return text + (references ? "\n本次引用：" + references : "") + (documents ? "\n\n" + documents : "");
            };
            const admittedInputs = new Set<string>();
            if (options.runtime === "dsh") pending.steering = createLocalAgentSteering({
                peek: () => input.pendingInputs?.() || [],
                send: async (item) => {
                    checkAccount();
                    pending.controller.signal.throwIfAborted();
                    return link.rpc("turn/steer", { threadId: pending.threadId, turnId: pending.turnId, inputId: item.id,
                        input: [{ type: "text", text: formatInput(item) }] });
                },
                start: async (item) => {
                    checkAccount();
                    pending.controller.signal.throwIfAborted();
                    pending.turnId = undefined;
                    const { turn } = await link.rpc<{ turn: { id: string } }>("turn/start", {
                        threadId: pending.threadId, inputId: item.id, input: [{ type: "text", text: formatInput(item) }],
                    });
                    if (pending.finished) return;
                    pending.turnId = turn.id;
                    for (const event of pending.buffer.splice(0)) dispatch.current?.(event);
                },
                status: (id, status, message) => {
                    const item = input.pendingInputs?.().find(item => item.id === id);
                    if (item && (status === "accepted" || status === "applied") && !admittedInputs.has(id)) {
                        admittedInputs.add(id);
                        pending.input = { ...pending.input, userText: pending.input.userText + "\n\n用户执行中补充：\n" + item.text };
                    }
                    input.onInputStatus?.(id, status, message);
                },
                settled: () => pending.finish(),
                fatal: (error) => pending.finish(error),
            });
            input.signal?.addEventListener("abort", abort, { once: true });
            void (async () => {
                input.onEvent?.({ status: "thinking", label: "正在读取可用 Skill 目录", skillNames: activeSkillContents?.map((skill) => skill.name) || [] });
                const catalog = await skillLibrary.catalog(pending.controller.signal);
                if (pending.finished) return;
                let developerInstructions: string;
                const initialContext = input.getContext(input.initialState);
                if (options.runtime === "dsh") {
                    const requestKind = classifyCanvasAgentRequest(input.initialState.phase, input.userText, initialContext);
                    const capabilities = canvasAgentRequestCapabilities(input.initialState.phase, input.userText, initialContext).groups;
                    developerInstructions = buildCanvasAgentHarnessPrompt(initialContext, activeSkillContents, { requestKind, userText: input.userText, capabilities })
                        + (input.contextCheckpoint ? "\n\n【续做交接；依据真实节点核实】\n" + input.contextCheckpoint : "")
                        + "\n\n" + buildCanvasAgentSkillCatalogPrompt(catalog);
                } else {
                    const skills = activeSkillContents?.map((skill) => "【完整 Skill：" + skill.name + "，ID：" + skill.id + "】\n" + skill.content).join("\n\n");
                    const hasFiles = Boolean(activeSkillContents?.some((skill) => skill.source === "system" && skill.hasFiles));
                    developerInstructions = canvasAgentSystemPrompt(input.config, buildCanvasAgentSkillPrompt(input.initialState.phase, input.userText, initialContext, skills, input.contextCheckpoint, hasFiles)
                        + "\n\n" + buildCanvasAgentSkillCatalogPrompt(catalog));
                }
                checkAccount();
                if (pending.finished) return;
                const { thread } = await link.rpc<{ thread: { id: string } }>(threadId ? "thread/resume" : "thread/start", {
                    ...(threadId ? { threadId } : {}), developerInstructions, ...(input.model ? { model: input.model } : {}),
                });
                if (pending.finished) return;
                pending.threadId = thread.id;
                input.onThread(thread.id, link.serviceId);
                input.onEvent?.({ status: "thinking", label: runtimeName + " 正在理解画布和创作目标" });
                const images = input.references.filter((item) => item.dataUrl && /^(data:image\/|https?:\/\/)/.test(item.dataUrl));
                const imageOrder = images.map((item, index) => "第 " + (index + 1) + " 张 = " + (item.label || item.title)).join("；");
                const text = formatInput({ text: input.userText, references: input.references }) + (imageOrder ? String.fromCharCode(10) + "Image order: " + imageOrder : "");
                const { turn } = await link.rpc<{ turn: { id: string } }>("turn/start", {
                    threadId: thread.id,
                    input: [{ type: "text", text }, ...images.map((item) => ({ type: "image", url: item.dataUrl }))],
                    ...(input.model ? { model: input.model } : {}), ...(input.effort ? { effort: input.effort } : {}),
                });
                pending.turnId = turn.id;
                if (pending.finished) {
                    await link.rpc("turn/interrupt", { threadId: thread.id, turnId: turn.id });
                    return;
                }
                for (const event of pending.buffer.splice(0)) dispatch.current?.(event);
                pending.steering?.ready();
            })().catch((reason) => pending.finish(reason instanceof Error ? reason : new Error(runtimeName + " 请求失败")));
        });
    };
    return {
        connection, connect, disconnect, models, status, statusDetail, error, run,
        notifyPendingInput: () => active.current?.steering?.notify(),
        archive: (threadId: string, serviceId?: string) => {
            const link = getClient();
            return serviceId === link.serviceId ? link.rpc("thread/archive", { threadId }) : Promise.resolve();
        },
    };
}
