/**
 * 文件职责：实现前端服务与 API 客户端中的画布、Agent职责。
 */

import { mimoTextModels } from "@/lib/mimo-tts";
import { dataUrlToGeminiInlineData, geminiActionUrl, geminiDirectHeaders, geminiErrorMessage, isGeminiConfig } from "@/lib/gemini";
import { aiApiUrl, aiHeaders, ImageRequestError, isEventStreamResponse, readJsonServerSentEvents, refreshRemoteUser } from "@/services/api/image";
import { imageToDataUrl } from "@/services/image-storage";
import { channelProtocolForConfig, localChannelForActiveModel, type AiConfig } from "@/stores/use-config-store";
import { tokenDanceRecoveryMessage } from "./protocols/tokendance";
import type { CanvasAgentProtocolMessage, CanvasAgentToolCall, CanvasAgentToolMode } from "@/app/(user)/canvas/types";
import type { CanvasAgentToolDefinition } from "@/app/(user)/canvas/agent/canvas-agent-tools";
import { CanvasAgentBudgetError, assertCanvasAgentBudget, canvasAgentBudget, canvasAgentBudgetKey } from "@/lib/canvas-agent-budget";
import { estimateCanvasAgentInputTokens, calibrateCanvasAgentTokenEstimate } from "@/app/(user)/canvas/agent/canvas-agent-memory";
import { serializeCanvasAgentLogField, serializeCanvasAgentRequestSnapshot, canvasAgentTraceErrorMessage } from "./canvas-agent-traces";

export type CanvasAgentModelTurn = {
    content: string;
    reasoningContent?: string;
    responseItems?: unknown[];
    toolCalls: CanvasAgentToolCall[];
    toolError?: string;
    toolMode: CanvasAgentToolMode;
    traceCallNo?: number;
    usage?: { inputTokens?: number; outputTokens?: number; totalTokens?: number };
};

export const CANVAS_AGENT_JSON_FALLBACK_SIGNAL = "__CANVAS_AGENT_JSON_FALLBACK__";
const MISSING_TOOL_NAME_ERROR = "工具调用缺少名称";

function incompleteModelMessage(reason: string) {
    return /\b(length|max_tokens|max_output_tokens)\b/i.test(reason)
        ? `文本模型达到输出上限（${reason}），本轮回复被截断，未执行本轮工具调用。请缩短本轮内容或提高输出上限。`
        : "文本模型输出未完成：" + reason;
}

type RequestCanvasAgentTurnInput = {
    config: AiConfig;
    systemPrompt: string;
    messages: CanvasAgentProtocolMessage[];
    tools: CanvasAgentToolDefinition[];
    toolMode: CanvasAgentToolMode;
    outputBudget?: number;
    signal?: AbortSignal;
    trace?: {
        phase: string;
        purpose: string;
        begin: (record: { model: string; channelId: string; phase: string; purpose: string; estimatedInputTokens: number; requestSnapshot: string; startedAt: string }) => Promise<number>;
        finish: (callNo: number, record: { status: "completed" | "failed"; actualInputTokens?: number; outputTokens?: number; responseText?: string; toolCalls?: string; errorText?: string }) => Promise<void>;
    };
};

type AiErrorPayload = {
    code?: number | string;
    msg?: string;
    error?: { code?: string; type?: string; message?: string };
};

type ChatCompletionPayload = AiErrorPayload & {
    usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
    choices?: Array<{
        finish_reason?: string | null;
        message?: {
            content?: string | null;
            reasoning_content?: string | null;
            tool_calls?: Array<{
                id?: string;
                function?: { name?: string; arguments?: unknown };
            }>;
        };
    }>;
    data?: {
        usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
        choices?: Array<{
            finish_reason?: string | null;
            message?: {
                content?: string | null;
                reasoning_content?: string | null;
                tool_calls?: Array<{
                    id?: string;
                    function?: { name?: string; arguments?: unknown };
                }>;
            };
        }>;
    };
};

type ResponsesOutputItem = Record<string, unknown> & {
    type?: string;
    id?: string;
    call_id?: string;
    name?: string;
    arguments?: unknown;
    content?: Array<{ type?: string; text?: string }>;
};

type ResponsesResult = {
    id?: string;
    status?: string;
    incomplete_details?: { reason?: string } | null;
    output_text?: string;
    output?: ResponsesOutputItem[];
    usage?: { input_tokens?: number; output_tokens?: number; total_tokens?: number };
};

type ResponsesPayload = AiErrorPayload & ResponsesResult & { data?: ResponsesResult };

class CanvasAgentRequestError extends Error {
    status: number;
    code?: string;

    constructor(message: string, status: number, code?: string) {
        super(message);
        this.name = "CanvasAgentRequestError";
        this.status = status;
        this.code = code;
    }
}

type CanvasAgentAiConfig = AiConfig & { textReasoningEnabled?: boolean; textStreaming?: boolean; agentOutputBudget?: number };

function applyCanvasAgentReasoning(body: Record<string, unknown>, config: CanvasAgentAiConfig, mode: "chat" | "responses" | "gemini") {
    if (!config.textReasoningEnabled) return;
    if (mode === "responses") body.reasoning = { effort: "high" };
    else if (mode === "gemini") body.generationConfig = { ...((body.generationConfig as Record<string, unknown> | undefined) || {}), thinkingConfig: config.model.toLowerCase().includes("2.5") ? { thinkingBudget: -1 } : { thinkingLevel: "high" } };
    else if (channelProtocolForConfig(config) === "mimo") body.thinking = { type: "enabled" };
    else body.reasoning_effort = "high";
}

export async function requestCanvasAgentTurn(input: RequestCanvasAgentTurnInput): Promise<CanvasAgentModelTurn> {
    const requestConfig = {
        ...input.config,
        agentOutputBudget: input.outputBudget,
        model: input.config.textModel || input.config.model,
        activeChannelId: input.config.textChannelId || input.config.activeChannelId,
        textChannelId: input.config.textChannelId,
    };
    let messages = input.messages;
    let toolMode = input.toolMode;
    let requestError: unknown;
    let networkRetries = 0;

    // Tool-format fallback and transient network recovery share this loop. A
    // failed fetch never replays a completed canvas action; it only retries the
    // model response that has not arrived yet.
    for (let attempt = 0; attempt < 12; attempt++) {
        let callNo: number | undefined;
        let responseReceived = false;
        try {
            const tools = toolMode === "native" ? input.tools : [];
            const jsonTools = toolMode === "native" ? [] : input.tools;
            const systemPrompt = canvasAgentSystemPrompt(requestConfig, input.systemPrompt, jsonTools, toolMode === "native");
            const jsonSchema = toolMode === "structured-json" && jsonTools.length ? canvasAgentJsonSchema(jsonTools) : undefined;
            const budget = canvasAgentBudget(requestConfig, input.outputBudget);
            assertCanvasAgentBudget(estimateCanvasAgentInputTokens({ systemPrompt: jsonSchema ? systemPrompt + JSON.stringify(jsonSchema) : systemPrompt, messages, tools }, canvasAgentTokenCalibrationKey(requestConfig)), budget);
            const startedAt = new Date().toISOString();
            if (input.trace) {
                const requestSnapshot = serializeCanvasAgentRequestSnapshot({
                    // Keep the active task visible even when the long prompt snapshot is truncated.
                    taskFocus: (() => {
                        const latest = messages.at(-1);
                        if (latest?.role !== "user" || typeof latest.content !== "string" || !latest.content.startsWith("【本轮任务锚点")) return undefined;
                        return latest.content.split("\n")[1]?.slice(0, 6000);
                    })(),
                    protocol: requestConfig.apiMode === "responses" ? "responses" : isGeminiConfig(requestConfig) ? "gemini" : "chat_completions",
                    model: requestConfig.model,
                    systemPrompt: jsonSchema ? systemPrompt + JSON.stringify(jsonSchema) : systemPrompt,
                    messages,
                    tools: toolMode === "native" ? input.tools : [],
                    jsonTools: toolMode === "native" ? [] : input.tools,
                    toolMode,
                    outputBudget: budget.maxTokens,
                });
                try {
                    callNo = await input.trace.begin({
                        model: requestConfig.model,
                        channelId: requestConfig.textChannelId || requestConfig.activeChannelId || "",
                        phase: input.trace.phase,
                        purpose: input.trace.purpose,
                        estimatedInputTokens: estimateCanvasAgentInputTokens({ systemPrompt: jsonSchema ? systemPrompt + JSON.stringify(jsonSchema) : systemPrompt, messages, tools }, canvasAgentTokenCalibrationKey(requestConfig)),
                        requestSnapshot,
                        startedAt,
                    });
                } catch (error) {
                    console.warn("画布 Agent 模型调用记录初始化失败，继续请求模型", error);
                }
            }
            const message = await requestCompletion(requestConfig, systemPrompt, messages, tools, jsonSchema, input.signal);
            responseReceived = true;
            if (input.trace && callNo !== undefined) {
                void input.trace.finish(callNo, {
                        status: "completed",
                        actualInputTokens: message.usage?.inputTokens,
                        outputTokens: message.usage?.outputTokens,
                        responseText: message.content,
                        toolCalls: serializeCanvasAgentLogField(message.toolCalls || []),
                    }).catch((error) => console.warn("画布 Agent 模型调用结果记录写入失败，继续执行模型返回", canvasAgentTraceErrorMessage(error)));
            }
            return { ...message, toolMode, ...(callNo !== undefined ? { traceCallNo: callNo } : {}) };
        } catch (error) {
            if (input.trace && callNo !== undefined && !responseReceived) {
                void input.trace.finish(callNo, { status: "failed", errorText: canvasAgentTraceErrorMessage(error) })
                    .catch((traceError) => console.warn("画布 Agent 模型失败状态记录写入失败", canvasAgentTraceErrorMessage(traceError)));
            }
            if (error instanceof CanvasAgentTraceWriteError) throw error;
            requestError = error;
            if (isCanvasAgentContextLimitError(error)) throw error;
            if (hasImageContent(messages) && isImageCompatibilityError(error)) {
                throw new Error("当前模型或渠道拒绝图片输入，未移除图片后重试。请检查 Admin 的看图能力设置和上游接口。原始错误：" + (error instanceof Error ? error.message : String(error)));
            }
            if (toolMode === "native" && isToolCompatibilityError(error, "tools")) {
                toolMode = "structured-json";
                continue;
            }
            if (toolMode === "structured-json" && isToolCompatibilityError(error, "structured-json")) {
                toolMode = "prompt-json";
                continue;
            }
            if (isTransientCanvasAgentRequestError(error) && networkRetries < 3) {
                const delayMs = [1000, 3000, 7000][networkRetries];
                networkRetries += 1;
                await waitForCanvasAgentRetry(delayMs, input.signal);
                continue;
            }
            if (isTransientCanvasAgentRequestError(error)) {
                const channel = requestConfig.textChannelId || requestConfig.activeChannelId || "当前文本渠道";
                throw new Error(`文本模型暂时无法连接（渠道 ${channel}）。已自动重连 3 次仍失败；请检查模型服务是否运行、接口地址是否可达。原始原因：${error instanceof Error ? error.message : String(error)}`);
            }
            throw error;
        }
    }
    throw requestError;
}

export class CanvasAgentTraceWriteError extends Error {
    constructor(message: string) {
        super(message);
        this.name = "CanvasAgentTraceWriteError";
    }
}

function isTransientCanvasAgentRequestError(error: unknown) {
    if (error instanceof Error && error.name === "AbortError") return false;
    if (error instanceof CanvasAgentRequestError) return [408, 425, 429, 500, 502, 503, 504].includes(error.status);
    const message = error instanceof Error ? error.message : String(error);
    return /failed to fetch|fetch failed|networkerror|network error|connection reset|connection refused|econnreset|econnrefused|etimedout|timed out|网络错误|连接.*失败|连接.*拒绝/i.test(message);
}

function waitForCanvasAgentRetry(delayMs: number, signal?: AbortSignal) {
    return new Promise<void>((resolve, reject) => {
        if (signal?.aborted) return reject(new DOMException("Agent 已停止", "AbortError"));
        const abort = () => {
            clearTimeout(timer);
            reject(new DOMException("Agent 已停止", "AbortError"));
        };
        const timer = setTimeout(() => {
            signal?.removeEventListener("abort", abort);
            resolve();
        }, delayMs);
        signal?.addEventListener("abort", abort, { once: true });
    });
}

export function canvasAgentSystemPrompt(config: AiConfig, prompt: string, jsonTools: CanvasAgentToolDefinition[] = [], nativeTools = false) {
    const configured = (config.systemPrompts.text || config.systemPrompt).trim();
    if (nativeTools) prompt += "\n\n【原生工具回退信号】\n需要执行任何画布操作时必须返回原生工具调用；若本轮无法返回任何原生工具调用，只输出 " + CANVAS_AGENT_JSON_FALLBACK_SIGNAL + "，不得附加文字、Markdown 或声称已完成。仅咨询、解释、分析且无需执行画布操作时正常文字回答，禁止输出此信号。";
    if (jsonTools.length) prompt += "\n\n【JSON 工具定义】\n当前画布执行器会解析并执行回复中的 actions。需要操作画布时必须直接返回合法的 actions JSON；接口没有原生 Tool Calling 不代表没有画布执行能力，不得因此拒绝执行或要求用户手动提交。所有工具参数都放在对应 action 的 arguments 中。\n" + JSON.stringify(jsonTools.map(({ function: tool }) => tool));
    return configured ? configured + "\n\n" + prompt : prompt;
}

export async function requestCanvasAgentCheckpoint(input: {
    config: AiConfig;
    previousCheckpoint?: string;
    messages: unknown;
    signal?: AbortSignal;
}) {
    const outputBudget = Math.min(canvasAgentBudget(input.config).maxTokens, 8192);
    const budget = canvasAgentBudget(input.config, outputBudget);
    const systemPrompt = "你负责分段归档画布 Agent 的旧历史。整合旧检查点和本段资料，保留用户目标、偏好、已确认方案、否决方向、未完成事项、节点ID职责、Skill线索。后续真实画布和工具结果优先。不得编造执行成功，不保存Base64。直接输出检查点正文，控制在6000 Token以内。";
    let checkpoint = input.previousCheckpoint || "";
    const serialized = JSON.stringify(input.messages) || "[]";
    let offset = 0;
    while (offset < serialized.length) {
        const content = (chunk: string) => "【旧检查点】" + checkpoint + "【待归档历史片段】" + chunk;
        let low = 0, high = serialized.length - offset;
        while (low < high) {
            const middle = Math.ceil((low + high) / 2);
            const estimate = estimateCanvasAgentInputTokens({ systemPrompt: canvasAgentSystemPrompt(input.config, systemPrompt), messages: [{ role: "user", content: content(serialized.slice(offset, offset + middle)) }], tools: [] }, canvasAgentTokenCalibrationKey(input.config));
            if (estimate <= budget.inputBudget) low = middle; else high = middle - 1;
        }
        if (!low) throw new CanvasAgentBudgetError("检查点和系统说明已超出所选模型输入预算，未丢弃历史。请调整容量或减少系统说明。");
        const turn = await requestCanvasAgentTurn({
            config: { ...input.config, textReasoningEnabled: false } as CanvasAgentAiConfig,
            systemPrompt, messages: [{ role: "user", content: content(serialized.slice(offset, offset + low)) }],
            tools: [], toolMode: "prompt-json", outputBudget, signal: input.signal,
        });
        if (!turn.content.trim()) throw new Error("历史压缩未返回检查点，原始历史已保留。");
        checkpoint = turn.content.trim();
        offset += low;
    }
    return checkpoint;
}

async function requestCompletion(config: CanvasAgentAiConfig, systemPrompt: string, messages: CanvasAgentProtocolMessage[], tools: CanvasAgentToolDefinition[], jsonSchema?: Record<string, unknown>, signal?: AbortSignal) {
    if (config.apiMode === "responses") return requestResponsesCompletion(config, systemPrompt, messages, tools, jsonSchema, signal);
    if (isGeminiConfig(config)) return requestGeminiCompletion(config, systemPrompt, messages, tools, jsonSchema, signal);
    const body: Record<string, unknown> = {
        model: config.model,
        max_tokens: canvasAgentBudget(config, config.agentOutputBudget).maxTokens,
        messages: [{ role: "system", content: systemPrompt }, ...messages.map(toRequestMessage)],
        stream: config.textStreaming === true,
    };
    if (config.textStreaming) body.stream_options = { include_usage: true };
    if (tools.length) {
        body.tools = tools;
        body.tool_choice = "auto";
    }
    if (jsonSchema) body.response_format = { type: "json_schema", json_schema: { name: "canvas_agent_actions", schema: jsonSchema } };
    applyCanvasAgentReasoning(body, config, "chat");

    const response = await fetch(aiApiUrl(config, "/chat/completions"), {
        method: "POST",
        headers: aiHeaders(config, "application/json"),
        body: JSON.stringify(body),
        signal,
    });
    let payload: ChatCompletionPayload;
    let rawText = "";
    if (config.textStreaming && response.ok && isEventStreamResponse(response)) {
        let content = "";
        let reasoningContent = "";
        let finishReason = "";
        let usage: ChatCompletionPayload["usage"];
        const toolCalls: Array<{ id?: string; function: { name: string; arguments: string } }> = [];
        await readCanvasAgentStream(response, (event) => {
            if (event.usage) usage = event.usage as ChatCompletionPayload["usage"];
            const choice = (event.choices as Array<{
                delta?: {
                    content?: string;
                    reasoning_content?: string;
                    tool_calls?: Array<{ index?: number; id?: string; function?: { name?: string; arguments?: string } }>;
                };
                finish_reason?: string | null;
            }> | undefined)?.[0];
            if (!choice) return;
            if (typeof choice.delta?.content === "string") content += choice.delta.content;
            if (typeof choice.delta?.reasoning_content === "string") reasoningContent += choice.delta.reasoning_content;
            if (typeof choice.finish_reason === "string") finishReason = choice.finish_reason;
            for (const fragment of choice.delta?.tool_calls || []) {
                const index = typeof fragment.index === "number" ? fragment.index : toolCalls.length;
                const call: (typeof toolCalls)[number] = toolCalls[index] || { function: { name: "", arguments: "" } };
                if (fragment.id) call.id = fragment.id;
                if (fragment.function?.name) call.function.name += fragment.function.name;
                if (fragment.function?.arguments) call.function.arguments += fragment.function.arguments;
                toolCalls[index] = call;
            }
        });
        if (!finishReason) throw new CanvasAgentRequestError("文本模型流式响应未完成", response.status);
        payload = {
            usage,
            choices: [{
                finish_reason: finishReason,
                message: { content, reasoning_content: reasoningContent || undefined, tool_calls: toolCalls },
            }],
        };
    } else {
        ({ payload, rawText } = await readResponsePayload<ChatCompletionPayload>(response));
    }
    const choice = payload.choices?.[0] || payload.data?.choices?.[0];
    const message = choice?.message;
    if (!response.ok || (typeof payload.code === "number" && payload.code !== 0) || (typeof payload.code === "string" && payload.code !== "0" && !message)) {
        throw new CanvasAgentRequestError(
            tokenDanceRecoveryMessage(channelProtocolForConfig(config) === "tokendance" ? response.headers.get("TokenDance-Recovery-Action") : null)
                || readError(payload, response.status, rawText),
            response.status,
            readErrorCode(payload),
        );
    }
    if (!message) throw new CanvasAgentRequestError(readError(payload, response.status) || "文本模型没有返回内容", response.status);
    if (choice?.finish_reason && /^(?:length|content_filter|max_tokens)$/i.test(choice.finish_reason)) {
        throw new CanvasAgentRequestError(incompleteModelMessage(choice.finish_reason), response.status);
    }
    const normalizedModel = config.model.trim().toLowerCase();
    const preservesReasoningContent = normalizedModel.startsWith("glm-") || mimoTextModels.some((model) => model === normalizedModel);
    const reasoningContent = preservesReasoningContent && typeof message.reasoning_content === "string" ? message.reasoning_content : undefined;

    const inputTokens = payload.usage?.prompt_tokens || payload.data?.usage?.prompt_tokens;
    const outputTokens = payload.usage?.completion_tokens || payload.data?.usage?.completion_tokens;
    const totalTokens = payload.usage?.total_tokens || payload.data?.usage?.total_tokens;
    calibrateCanvasAgentTokenEstimate(canvasAgentTokenCalibrationKey(config), { systemPrompt, messages, tools }, inputTokens);
    refreshRemoteUser(config);
    let toolError: string | undefined;
    const toolCalls = (message.tool_calls || []).flatMap((toolCall, index) => {
        const name = toolCall.function?.name?.trim();
        if (!name) {
            toolError = MISSING_TOOL_NAME_ERROR;
            return [];
        }
        return [
            {
                id: toolCall.id || "tool-call-" + index,
                name,
                ...parseToolArguments(toolCall.function?.arguments),
            },
        ];
    });
    return {
        content: typeof message.content === "string" ? message.content : "",
        ...(reasoningContent !== undefined ? { reasoningContent } : {}),
        ...(toolError ? { toolError } : {}),
        toolCalls,
        ...(inputTokens || outputTokens || totalTokens ? { usage: { ...(inputTokens ? { inputTokens } : {}), ...(outputTokens ? { outputTokens } : {}), ...(totalTokens ? { totalTokens } : {}) } } : {}),
    };
}

async function requestResponsesCompletion(config: CanvasAgentAiConfig, systemPrompt: string, messages: CanvasAgentProtocolMessage[], tools: CanvasAgentToolDefinition[], jsonSchema?: Record<string, unknown>, signal?: AbortSignal) {
    const body: Record<string, unknown> = {
        model: config.model,
        max_output_tokens: canvasAgentBudget(config, config.agentOutputBudget).maxTokens,
        instructions: systemPrompt,
        input: messages.flatMap(toResponsesInput),
        store: false,
        include: ["reasoning.encrypted_content"],
    };
    if (config.textStreaming) body.stream = true;
    if (tools.length) {
        body.tools = tools.map((tool) => ({ type: "function", ...tool.function }));
        body.tool_choice = "auto";
    }
    if (jsonSchema) body.text = { format: { type: "json_schema", name: "canvas_agent_actions", schema: jsonSchema } };
    applyCanvasAgentReasoning(body, config, "responses");

    const response = await fetch(aiApiUrl(config, "/responses"), {
        method: "POST",
        headers: aiHeaders(config, "application/json"),
        body: JSON.stringify(body),
        signal,
    });
    let payload: ResponsesPayload;
    let rawText = "";
    if (config.textStreaming && response.ok && isEventStreamResponse(response)) {
        let terminal: ResponsesPayload | undefined;
        await readCanvasAgentStream(response, (event) => {
            if (
                ["response.completed", "response.incomplete", "response.failed"].includes(String(event.type))
                && event.response && typeof event.response === "object"
            ) terminal = event.response as ResponsesPayload;
        });
        if (!terminal) throw new CanvasAgentRequestError("文本模型流式响应未完成", response.status);
        payload = terminal;
    } else {
        ({ payload, rawText } = await readResponsePayload<ResponsesPayload>(response));
    }
    const result = payload.output ? payload : payload.data;
    if (!response.ok || (typeof payload.code === "number" && payload.code !== 0) || (typeof payload.code === "string" && payload.code !== "0" && !result)) {
        throw new CanvasAgentRequestError(
            tokenDanceRecoveryMessage(channelProtocolForConfig(config) === "tokendance" ? response.headers.get("TokenDance-Recovery-Action") : null)
                || readError(payload, response.status, rawText),
            response.status,
            readErrorCode(payload),
        );
    }
    if (!result) throw new CanvasAgentRequestError(readError(payload, response.status) || "文本模型没有返回内容", response.status);
    const responseStatus = result.status?.toLowerCase();
    const incompleteReason = result.incomplete_details?.reason;
    if (incompleteReason || (responseStatus && ["incomplete", "failed", "cancelled", "in_progress", "queued"].includes(responseStatus))) {
        throw new CanvasAgentRequestError(incompleteModelMessage((responseStatus || incompleteReason) + (responseStatus && incompleteReason ? "（" + incompleteReason + "）" : "")), response.status);
    }
    const output = result.output || [];
    const toolCalls: CanvasAgentToolCall[] = [];
    let toolError: string | undefined;
    const responseItems = output.flatMap((item, index) => {
        if (item.type !== "function_call") return [item];
        const name = typeof item.name === "string" ? item.name.trim() : "";
        if (!name) {
            toolError = MISSING_TOOL_NAME_ERROR;
            return [];
        }
        const parsedArguments = parseToolArguments(item.arguments);
        toolCalls.push({ id: item.call_id || item.id || `response-tool-${index}`, name, ...parsedArguments });
        return [parsedArguments.argumentsError || typeof item.arguments !== "string"
            ? { ...item, arguments: JSON.stringify(parsedArguments.arguments) }
            : item];
    });
    const inputTokens = result.usage?.input_tokens;
    const outputTokens = result.usage?.output_tokens;
    const totalTokens = result.usage?.total_tokens;
    calibrateCanvasAgentTokenEstimate(canvasAgentTokenCalibrationKey(config), { systemPrompt, messages, tools }, inputTokens);
    refreshRemoteUser(config);
    return {
        content: typeof result.output_text === "string" ? result.output_text : output.flatMap((item) => item.type === "message" ? item.content || [] : []).map((item) => item.type === "output_text" && typeof item.text === "string" ? item.text : "").join(""),
        responseItems,
        toolCalls,
        ...(toolError ? { toolError } : {}),
        ...(inputTokens || outputTokens || totalTokens ? { usage: { ...(inputTokens ? { inputTokens } : {}), ...(outputTokens ? { outputTokens } : {}), ...(totalTokens ? { totalTokens } : {}) } } : {}),
    };
}

async function requestGeminiCompletion(config: CanvasAgentAiConfig, systemPrompt: string, messages: CanvasAgentProtocolMessage[], tools: CanvasAgentToolDefinition[], jsonSchema?: Record<string, unknown>, signal?: AbortSignal) {
    const contents = await Promise.all(messages.filter((message) => message.role !== "system").map(async (message) => {
        if (message.role === "assistant") {
            return {
                role: "model",
                parts: [
                    ...(message.content ? [{ text: message.content }] : []),
                    ...(message.toolCalls || []).map((call) => ({ functionCall: { name: call.name, args: call.arguments } })),
                ],
            };
        }
        if (message.role === "tool") {
            return { role: "user", parts: [{ functionResponse: { name: message.name, response: parseGeminiToolResponse(message.content) } }] };
        }
        const parts = await Promise.all((typeof message.content === "string" ? [{ type: "text" as const, text: message.content }] : message.content).map(async (part) => {
            if (part.type === "text") return { text: part.text };
            return dataUrlToGeminiInlineData(await imageToDataUrl({ dataUrl: part.image_url.url, url: part.image_url.url }));
        }));
        return { role: "user", parts };
    }));
    const extraSystemParts = messages.flatMap((message) => message.role !== "system" ? [] : typeof message.content === "string" ? [{ text: message.content }] : message.content.flatMap((part) => part.type === "text" ? [{ text: part.text }] : []));
    const body = {
        model: config.model,
        stream: config.textStreaming === true,
        systemInstruction: { parts: [{ text: systemPrompt }, ...extraSystemParts] },
        contents,
        ...(tools.length ? { tools: [{ functionDeclarations: tools.map((tool) => tool.function) }] } : {}),
        generationConfig: { maxOutputTokens: canvasAgentBudget(config, config.agentOutputBudget).maxTokens, ...(jsonSchema ? { responseFormat: { text: { mimeType: "application/json", schema: jsonSchema } } } : {}) },
    };
    applyCanvasAgentReasoning(body, config, "gemini");
    const proxy = Boolean(aiApiUrl(config, "/chat/completions").startsWith("/huabu/api/"));
    const channel = localChannelForActiveModel(config);
    const { model: _model, stream: _stream, ...nativeBody } = body;
    const response = await fetch(proxy ? aiApiUrl(config, "/chat/completions") : geminiActionUrl(channel?.baseUrl || config.baseUrl, config.model, config.textStreaming ? "streamGenerateContent" : "generateContent"), {
        method: "POST",
        headers: proxy ? aiHeaders(config, "application/json") : geminiDirectHeaders(config),
        body: JSON.stringify(proxy ? body : nativeBody),
        signal,
    });
    let payload: Record<string, unknown>;
    let rawText = "";
    if (config.textStreaming && response.ok && isEventStreamResponse(response)) {
        const parts: Array<Record<string, unknown>> = [];
        let finishReason: string | undefined;
        let usageMetadata: unknown;
        await readCanvasAgentStream(response, (event) => {
            const blockReason = (event.promptFeedback as { blockReason?: string } | undefined)?.blockReason;
            if (blockReason) throw new CanvasAgentRequestError(blockReason, response.status);
            const candidates = Array.isArray(event.candidates) ? event.candidates as Array<Record<string, unknown>> : [];
            for (const candidate of candidates) {
                const content = candidate.content as { parts?: unknown } | undefined;
                if (Array.isArray(content?.parts)) parts.push(...(content.parts as Array<Record<string, unknown>>));
                if (typeof candidate.finishReason === "string") finishReason = candidate.finishReason;
            }
            if (event.usageMetadata) usageMetadata = event.usageMetadata;
        });
        if (!finishReason) throw new CanvasAgentRequestError("文本模型流式响应未完成", response.status);
        payload = { candidates: [{ content: { parts }, finishReason }], usageMetadata };
    } else {
        ({ payload, rawText } = await readResponsePayload<Record<string, unknown>>(response));
    }
    if (!response.ok) throw new CanvasAgentRequestError(geminiErrorMessage(payload, rawText || "文本模型请求失败"), response.status, geminiErrorCode(payload));
    const candidates = Array.isArray(payload.candidates) ? payload.candidates as Array<Record<string, unknown>> : [];
    const incompleteReason = candidates.map((candidate) => candidate.finishReason).find((reason) => typeof reason === "string" && /^(?:MAX_TOKENS|SAFETY|RECITATION|BLOCKLIST|PROHIBITED_CONTENT|SPII|MALFORMED_FUNCTION_CALL|UNEXPECTED_TOOL_CALL|TOO_MANY_TOOL_CALLS)$/i.test(reason));
    if (typeof incompleteReason === "string") {
        throw new CanvasAgentRequestError(incompleteModelMessage(incompleteReason), response.status);
    }
    const parts = candidates.flatMap((candidate) => {
        const content = candidate.content && typeof candidate.content === "object" ? candidate.content as Record<string, unknown> : {};
        return Array.isArray(content.parts) ? content.parts as Array<Record<string, unknown>> : [];
    });
    if (!parts.length) throw new CanvasAgentRequestError(geminiErrorMessage(payload, "文本模型没有返回内容"), response.status);
    const usageMetadata = payload.usageMetadata && typeof payload.usageMetadata === "object" ? payload.usageMetadata as Record<string, unknown> : {};
    const inputTokens = typeof usageMetadata.promptTokenCount === "number" ? usageMetadata.promptTokenCount : undefined;
    const outputTokens = typeof usageMetadata.candidatesTokenCount === "number" ? usageMetadata.candidatesTokenCount : undefined;
    const totalTokens = typeof usageMetadata.totalTokenCount === "number" ? usageMetadata.totalTokenCount : undefined;
    calibrateCanvasAgentTokenEstimate(canvasAgentTokenCalibrationKey(config), { systemPrompt, messages, tools }, inputTokens);
    refreshRemoteUser(config);
    let toolError: string | undefined;
    const toolCalls = parts.flatMap((part, index) => {
        const call = part.functionCall && typeof part.functionCall === "object" ? part.functionCall as Record<string, unknown> : null;
        if (!call) return [];
        const name = typeof call.name === "string" ? call.name.trim() : "";
        if (!name) {
            toolError = MISSING_TOOL_NAME_ERROR;
            return [];
        }
        return [{ id: `gemini-tool-${index}`, name, ...parseToolArguments(call.args) }];
    });
    return {
        content: parts.map((part) => typeof part.text === "string" ? part.text : "").join(""),
        ...(toolError ? { toolError } : {}),
        toolCalls,
        ...(inputTokens || outputTokens || totalTokens ? { usage: { ...(inputTokens ? { inputTokens } : {}), ...(outputTokens ? { outputTokens } : {}), ...(totalTokens ? { totalTokens } : {}) } } : {}),
    };
}

function canvasAgentJsonSchema(tools: CanvasAgentToolDefinition[]): Record<string, unknown> {
    return {
        type: "object",
        properties: {
            actions: {
                type: "array",
                maxItems: 12,
                items: {
                    type: "object",
                    properties: {
                        tool: { type: "string", enum: tools.map(({ function: tool }) => tool.name) },
                        arguments: { type: "object", additionalProperties: true },
                    },
                    required: ["tool", "arguments"],
                    additionalProperties: false,
                },
            },
            reply: { type: "string" },
        },
        required: ["actions", "reply"],
        additionalProperties: false,
    };
}

function parseGeminiToolResponse(value: string) {
    try {
        const parsed = JSON.parse(value);
        return parsed && typeof parsed === "object" ? parsed : { result: parsed };
    } catch {
        return { result: value };
    }
}

function toRequestMessage(message: CanvasAgentProtocolMessage) {
    if (message.role === "assistant") {
        return {
            role: "assistant",
            content: message.content || null,
            ...(message.reasoningContent !== undefined ? { reasoning_content: message.reasoningContent } : {}),
            ...(message.toolCalls?.length
                ? {
                      tool_calls: message.toolCalls.map((toolCall) => ({
                          id: toolCall.id,
                          type: "function",
                          function: { name: toolCall.name, arguments: JSON.stringify(toolCall.arguments) },
                      })),
                  }
                : {}),
        };
    }
    if (message.role === "tool") {
        return {
            role: "tool",
            content: message.content,
            tool_call_id: message.toolCallId,
            name: message.name,
        };
    }
    return { role: message.role, content: message.content };
}

function toResponsesInput(message: CanvasAgentProtocolMessage): unknown[] {
    if (message.role === "assistant") {
        if (message.responseItems?.length) return message.responseItems;
        return [
            ...(message.content ? [{ role: "assistant", content: message.content }] : []),
            ...(message.toolCalls || []).map((toolCall) => ({ type: "function_call", call_id: toolCall.id, name: toolCall.name, arguments: JSON.stringify(toolCall.arguments) })),
        ];
    }
    if (message.role === "tool") return [{ type: "function_call_output", call_id: message.toolCallId, output: message.content }];
    return [{
        role: message.role,
        content: typeof message.content === "string" ? message.content : message.content.map((part) => part.type === "text" ? { type: "input_text", text: part.text } : { type: "input_image", image_url: part.image_url.url }),
    }];
}

function parseToolArguments(value: unknown): Pick<CanvasAgentToolCall, "arguments" | "argumentsError"> {
    if (value === undefined) return { arguments: {} };
    try {
        const parsed = typeof value === "string" ? JSON.parse(value) : value;
        return parsed && typeof parsed === "object" && !Array.isArray(parsed)
            ? { arguments: parsed as Record<string, unknown> }
            : { arguments: {}, argumentsError: "工具 arguments 必须是 JSON 对象" };
    } catch {
        return { arguments: {}, argumentsError: "工具 arguments 不是合法 JSON" };
    }
}

function readError(payload: AiErrorPayload, status: number, rawText = "") {
    return payload.error?.message || payload.msg || rawText || (status ? "文本模型请求失败：" + status : "文本模型请求失败");
}

function readErrorCode(payload: AiErrorPayload) {
    return payload.error?.code || payload.error?.type || (typeof payload.code === "string" ? payload.code : undefined);
}

function geminiErrorCode(payload: Record<string, unknown>) {
    const error = payload.error && typeof payload.error === "object" ? payload.error as Record<string, unknown> : {};
    return typeof error.code === "string" ? error.code : typeof error.status === "string" ? error.status : undefined;
}

async function readCanvasAgentStream(response: Response, onEvent: (event: Record<string, unknown>) => void) {
    try {
        await readJsonServerSentEvents(response, onEvent);
    } catch (error) {
        if (error instanceof Error && error.name === "AbortError") throw error;
        if (error instanceof CanvasAgentRequestError) throw error;
        let code: string | undefined;
        if (error instanceof ImageRequestError && error.detail) {
            try {
                const detail = JSON.parse(error.detail) as AiErrorPayload & Record<string, unknown>;
                code = readErrorCode(detail) || geminiErrorCode(detail);
            } catch { /* 保留原始错误信息 */ }
        }
        throw new CanvasAgentRequestError(error instanceof Error ? error.message : "流式响应读取失败", response.status, code);
    }
}

async function readResponsePayload<T extends object>(response: Response) {
    const rawText = await response.text();
    try {
        return { payload: (rawText ? JSON.parse(rawText) : {}) as T, rawText };
    } catch {
        return { payload: {} as T, rawText };
    }
}

export function canvasAgentTokenCalibrationKey(config: AiConfig) {
    return [config.apiMode, isGeminiConfig(config) ? "gemini" : "openai", canvasAgentBudgetKey(config)].join(":");
}

function hasImageContent(messages: CanvasAgentProtocolMessage[]) {
    return messages.some((message) => (message.role === "user" || message.role === "system") && Array.isArray(message.content) && message.content.some((item) => item.type === "image_url"));
}

function isImageCompatibilityError(error: unknown) {
    return error instanceof CanvasAgentRequestError && /image_url|image input|vision|multimodal|content.*array|unsupported.*image|不支持.*图片|图像输入/i.test(error.message);
}

function isToolCompatibilityError(error: unknown, mode: "tools" | "structured-json") {
    if (!(error instanceof CanvasAgentRequestError)) return false;
    if ([401, 403, 408, 409, 429].includes(error.status) || error.status >= 500) return false;

    const detail = `${error.code || ""} ${error.message}`.replace(/[_-]+/g, " ").replace(/\s+/g, " ");
    const target = mode === "tools"
        ? String.raw`\btools?\b|\btool[\s.]*(?:choice|calls?|calling)\b|\bfunction[\s.]*(?:calls?|calling|declarations?)\b|工具调用|函数调用`
        : String.raw`\bresponse[\s.]*format\b|\bjson[\s.]*schema\b|\btext[\s.]*format\b|\bresponse[\s.]*mime[\s.]*type\b|\bstructured output\b|结构化输出`;
    if (!new RegExp(target, "i").test(detail)) return false;
    if (mode === "tools" && /\btools?\s*\[\s*\d+\s*\].*\b(?:parameters?|properties|required|additional\s*properties|schema)\b|\binvalid schema for function\b/i.test(detail)) return false;
    if (mode === "structured-json" && /\binvalid (?:json )?schema\b|\bschema (?:validation|violation)\b|\b(?:properties|required|additional\s*properties)\b/i.test(detail)) return false;

    const issue = String.raw`\bunsupported\b|\b(?:does\s+not|doesn't|do\s+not|don't|not)\s+support(?:ed|s|ing)?\b|\b(?:not allowed|not permitted|must be none|unavailable|disabled|not\s+(?:available|enabled|implemented))\b|\b(?:unknown|unrecognized|invalid)\s+(?:(?:request|input)\s+)?(?:field|parameter|argument)\b|不支持|不允许|不可用|未启用|未实现|未知(?:字段|参数)`;
    return new RegExp(`(?:${target}).{0,80}(?:${issue})|(?:${issue}).{0,80}(?:${target})`, "i").test(detail);
}

export function isCanvasAgentContextLimitError(error: unknown) {
    if (error instanceof CanvasAgentBudgetError) return true;
    if (!(error instanceof CanvasAgentRequestError)) return false;
    return /context_length_exceeded|maximum context|context window|prompt too long|token limit|上下文长度|上下文超限|输入过长/i.test(`${error.code || ""} ${error.message}`);
}
