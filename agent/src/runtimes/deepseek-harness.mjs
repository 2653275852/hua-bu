import { randomUUID } from "node:crypto";
import { delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { DeepSeekHarness } from "@deepseek-ai/dsh-sdk-client";
import { contextBudget, resolveContextBudget } from "./context-budget.mjs";
import { isLeakedToolResponse } from "./tool-response.mjs";

const patchFile = join(dirname(fileURLToPath(import.meta.url)), "deepseek-harness.patch.yml");

function inputText(input = []) {
    return input.flatMap((item) => item?.type === "text" && typeof item.text === "string" ? [item.text] : []).join("\n");
}

export class DeepSeekHarnessClient {
    stopped = false;
    threads = new Map();
    sessions = new Map();
    turns = new Map();
    questions = new Map();

    constructor({ emit, entry, token, port, clientId, workspace, generation, runtimeConfig = {}, harnessFactory = (options) => new DeepSeekHarness(options) }) {
        this.emit = emit;
        this.generation = generation;
        this.runtimeConfig = runtimeConfig;
        const customBase = process.env.CANVAS_MODEL_BASE_URL || runtimeConfig.baseUrl || "";
        const protocol = process.env.CANVAS_MODEL_PROTOCOL || runtimeConfig.protocol || "deepseek-official";
        const customRoute = Boolean(customBase) && protocol !== "deepseek-official" && protocol !== "anthropic-messages";
        const provider = customRoute ? "canvas-custom" : (runtimeConfig.provider || process.env.DEEPSEEK_HARNESS_PROVIDER || "deepseek-official");
        const model = (customBase ? process.env.DEEPSEEK_HARNESS_MODEL : "") || runtimeConfig.model || process.env.DEEPSEEK_HARNESS_MODEL || "deepseek-flash";
        const apiKey = (customBase ? process.env.DEEPSEEK_API_KEY : "") || runtimeConfig.apiKey || process.env.DEEPSEEK_API_KEY || "";
        if (!["deepseek-official", "canvas-custom"].includes(provider)) throw new Error("接口类型无效，请在 Agent 配置中选择协议");
        if (customBase) {
            const url = new URL(customBase);
            if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new Error("API URL 必须是有效的 HTTP(S) 地址");
        }
        if (customRoute && !["openai-completions", "openai-responses"].includes(protocol)) throw new Error("不支持的接口协议");
        const maxTokens = Number(process.env.CANVAS_MODEL_MAX_TOKENS || runtimeConfig.maxTokens || 32768);
        if (!Number.isSafeInteger(maxTokens) || maxTokens < 1024 || maxTokens > 131072) throw new Error('单次输出上限必须是 1024–131072 的整数。');
        this.model = model;
        if (!apiKey) throw new Error("请在 Agent 服务商配置中填写 API Key");
        // A bundled Node can start this service without being on PATH. Harness
        // plugins also need to discover Node when they initialize subprocesses.
        const environment = { ...process.env };
        const pathKeys = Object.keys(environment).filter((name) => name.toLowerCase() === "path");
        const inheritedPath = pathKeys.map((name) => environment[name]).find(Boolean) || "";
        for (const name of pathKeys) delete environment[name];
        environment.PATH = [dirname(process.execPath), inheritedPath].filter(Boolean).join(delimiter);
        const capacity = process.env.CANVAS_MODEL_CONTEXT_WINDOW ?? runtimeConfig.contextWindow ?? 0;
        this.resolveBudget = () => customRoute
            ? resolveContextBudget({ baseUrl: customBase, apiKey, model, contextWindow: capacity, maxTokens })
            : Promise.resolve({ ...contextBudget(Number(capacity) || 128000, maxTokens), source: 'sdk' });
        this.createHarness = (budget) => harnessFactory({
            cwd: workspace,
            processCwd: workspace,
            initializeTimeoutMs: 60000,
            provider,
            model,
            reasoningEffort: process.env.DEEPSEEK_HARNESS_REASONING_EFFORT || undefined,
            patches: [patchFile],
            dshHome: resolve(workspace, process.env.DEEPSEEK_HARNESS_HOME || "data/harness"),
            onUserQuestion: (request, options) => this.askUserQuestion(request, options),
            env: {
                ...environment,
                DSH_TELEMETRY_DISABLED: environment.DSH_TELEMETRY_DISABLED || "1",
                CANVAS_CUSTOM_PROVIDER: customRoute ? "1" : "",
                CANVAS_MODEL_MAX_TOKENS: String(maxTokens),
                CANVAS_MODEL_CONTEXT_WINDOW: String(budget.contextWindow),
                CANVAS_MODEL_SAFETY_TOKENS: String(budget.safetyTokens),
                CANVAS_MODEL_COMPACTION_THRESHOLD_RATIO: String(Math.min(0.8, budget.inputBudget / budget.contextWindow * 0.85)),
                CANVAS_MODEL_COMPACTION_MAX_TOKENS: String(Math.min(maxTokens, 8192)),
                CANVAS_MODEL_PROTOCOL: protocol,
                CANVAS_MODEL_BASE_URL: customBase,
                CANVAS_MODEL_ID: model,
                ...(!customRoute && customBase ? { DEEPSEEK_BASE_URL: customBase } : {}),
                DEEPSEEK_API_KEY: apiKey,
                CANVAS_AGENT_NODE: process.execPath,
                CANVAS_AGENT_MCP_ARGS: JSON.stringify([entry, "mcp"]),
                CANVAS_AGENT_TOKEN: token,
                CANVAS_AGENT_PORT: String(port),
                CANVAS_AGENT_CLIENT_ID: clientId,
                CANVAS_AGENT_SOURCE: "dsh",
                CANVAS_AGENT_GENERATION: String(generation),
            },
        });
        this.ready = this.initialize();
    }

    async initialize() {
        try {
            this.budget = await this.resolveBudget();
            if (this.stopped) return;
            this.harness = this.createHarness(this.budget);
            await this.harness.start();
        } catch (error) {
            // Do not keep a rejected ready promise as a reusable runtime.
            // Wait for SDK cleanup before allowing a fresh connection to start.
            try {
                await this.harness?.close();
            } catch (cleanupError) {
                throw new AggregateError([error, cleanupError], "DeepSeek Harness 初始化失败，清理运行时失败");
            } finally {
                this.stopped = true;
            }
            throw error;
        }
    }

    async request(method, params = {}) {
        if (this.stopped) throw new Error("DeepSeek Harness 已断开");
        if (method === "model/list") {
            await this.ready;
            const model = this.model;
            return { data: [{ model, displayName: "Agent · " + model, defaultReasoningEffort: "high", isDefault: true, supportedReasoningEfforts: [], ...this.budget }], nextCursor: null };
        }
        if (method === "thread/start") {
            const id = randomUUID();
            this.threads.set(id, { instructions: String(params.developerInstructions || params.instructions || ""), resumed: false });
            return { thread: { id } };
        }
        if (method === "thread/resume") {
            const id = String(params.threadId || "");
            if (!id) throw new Error("缺少 DeepSeek Harness 会话标识");
            this.threads.set(id, { instructions: String(params.developerInstructions || params.instructions || ""), resumed: true });
            return { thread: { id } };
        }
        if (method === "thread/archive") return { ok: true };
        if (method === "turn/interrupt") {
            await this.close(new Error("DeepSeek Harness 请求已停止"));
            return { ok: true };
        }
        if (method === "bridge/stop") {
            await this.close(new Error("DeepSeek Harness 请求已停止"));
            return { ok: true };
        }
        if (method === "turn/steer") {
            const threadId = String(params.threadId || ""), turnId = String(params.turnId || ""), inputId = String(params.inputId || "");
            const text = inputText(params.input);
            if (!inputId || inputId.length > 160 || !text.trim() || text.length > 262144) throw new Error("补充要求为空或过长");
            const turn = this.turns.get(turnId);
            if (!turn) return { accepted: false, reason: "turn_completed", inputId };
            if (turn.threadId !== threadId) throw new Error("补充要求不属于当前会话");
            const previous = turn.inputs.get(inputId);
            if (previous) {
                if (previous.text !== text) throw new Error("补充消息标识重复，内容不一致");
                return previous.promise;
            }
            const promise = (async () => {
                await turn.ready;
                if (this.stopped) throw new Error("DeepSeek Harness 已停止，补充未发送");
                if (turn.phase !== "running") return { accepted: false, reason: "turn_completed", inputId };
                return this.harness.client.request("canvas/steer", { sessionId: threadId, inputId, text });
            })();
            turn.inputs.set(inputId, { text, promise });
            return promise;
        }
        if (method !== "turn/start") throw new Error("不支持的 DeepSeek Harness 方法：" + method);
        const threadId = String(params.threadId || "");
        const thread = this.threads.get(threadId);
        if (!thread) throw new Error("DeepSeek Harness 会话不存在");
        if ([...this.turns.values()].some((turn) => turn.threadId === threadId)) throw new Error("当前会话仍在执行，请使用补充要求");
        const turnId = randomUUID();
        const prompt = [thread.instructions, inputText(params.input)].filter(Boolean).join("\n\n");
        const { promise: ready, resolve: activate } = Promise.withResolvers();
        this.turns.set(turnId, { threadId, ready, activate, inputs: new Map(), initialInputId: params.inputId, phase: "starting" });
        void this.runTurn(threadId, turnId, prompt, thread.resumed);
        thread.resumed = false;
        return { turn: { id: turnId } };
    }

    async runTurn(threadId, turnId, prompt, resume) {
        const turn = this.turns.get(turnId);
        try {
            let session = this.sessions.get(threadId);
            if (!session) {
                if (resume) {
                    try { session = await this.harness.resumeSession(threadId); }
                    catch (error) {
                        if (!(error instanceof Error ? error.message : String(error)).includes("already exists")) throw error;
                        session = this.harness.session(threadId);
                    }
                } else session = this.harness.session(threadId);
                this.sessions.set(threadId, session);
            }
            this.emit("rpc", { method: "item/started", params: { threadId, turnId, item: { id: turnId, type: "agentMessage" } } });
            let toolCalls = 0;
            const runOptions = { onNotification: (notification) => {
                if (this.stopped || notification.params?.sessionId !== threadId) return;
                const event = notification.method === "session.event" ? notification.params.event : undefined;
                if (notification.method === "canvas.context") {
                    if (notification.params.status === "blocked") turn.contextError = notification.params.message;
                    else if (notification.params.status === "compacted") turn.contextError = undefined;
                    this.emit("rpc", { method: "context/status", params: { ...this.budget, ...notification.params, threadId, turnId } });
                }
                if (event?.type === "tool/call") toolCalls++;
                if (turn.phase === "starting" && event?.type === "agent/inbox/spliced" && event.data.inserted?.some((item) => item.source.kind === "user")) {
                    turn.initialMessageId = event.data.inserted.find((item) => item.source.kind === "user").id;
                    turn.phase = "running";
                    turn.activate();
                }
                if (event?.type === "user/message" && event.data.id === turn.initialMessageId && turn.initialInputId) {
                    this.emit("rpc", { method: "turn/input", params: { threadId, turnId, inputId: turn.initialInputId, status: "applied" } });
                    turn.initialInputId = undefined;
                }
                if (notification.method === "canvas.steer" && turn.inputs.has(notification.params.inputId)) {
                    this.emit("rpc", { method: "turn/input", params: { ...notification.params, threadId, turnId } });
                }
            } };
            let result = await session.run(prompt, runOptions);
            if (isLeakedToolResponse(result.finalResponse) && result.finishReason !== "error" && !this.stopped && this.turns.has(turnId) && toolCalls === 0) {
                // One corrective continuation, only when nothing has executed.
                // Retrying a whole task after side effects could duplicate media.
                result = await session.run("上一条回复只输出了工具调用标记，没有实际执行。请使用当前接口原生的工具调用通道继续刚才已授权的任务，不要在正文中输出 DSML、invoke 或 parameter 标记，不要重复用户请求。若接口无法调用工具，请明确说明，不能宣称已经完成。", runOptions);
            }
            turn.phase = "finishing";
            turn.activate();
            // Do not close the UI turn before an in-flight admission has a receipt.
            await Promise.allSettled([...turn.inputs.values()].map((item) => item.promise));
            if (!this.turns.has(turnId) || this.stopped) return;
            if (isLeakedToolResponse(result.finalResponse)) throw new Error("模型接口把工具调用返回成了普通文字，本轮未完成。请检查服务商的工具调用兼容性；已执行的操作保留，系统未自动重放生成任务。");
            if (result.finishReason === 'error') throw new Error(turn.contextError || result.finalResponse?.trim() || 'DeepSeek Harness 请求失败，请查看工作日志中的失败记录。');
            if (!result.finalResponse?.trim()) throw new Error(turn.contextError || '模型未返回正式回答，可能已耗尽输出或思考额度。请调整单次输出上限，或分批分析文档。');
            const itemId = randomUUID();
            this.emit("rpc", { method: "item/completed", params: { threadId, turnId, item: { id: itemId, type: "agentMessage", text: result.finalResponse || "" } } });
            this.emit("rpc", { method: "turn/completed", params: { threadId, turnId, turn: { id: turnId, status: result.finishReason === "error" ? "failed" : "completed", error: result.finishReason === "error" ? { message: result.finalResponse || "DeepSeek Harness 执行失败" } : undefined } } });
        } catch (error) {
            if (!this.stopped) this.emit("rpc", { method: "turn/completed", params: { threadId, turnId, turn: { id: turnId, status: "failed", error: { message: error instanceof Error ? error.message : "DeepSeek Harness 执行失败" } } } });
        } finally {
            for (const pending of [...this.questions.values()]) if (pending.turnId === turnId) pending.finish({ cancelled: true });
            turn.phase = "finished";
            turn.activate();
            this.turns.delete(turnId);
        }
    }

    askUserQuestion(request, { signal } = {}) {
        const turnEntry = [...this.turns].find(([, turn]) => turn.threadId === request.sessionId && turn.phase !== "finished");
        if (this.stopped || !turnEntry) return Promise.resolve({ cancelled: true });
        signal?.throwIfAborted();
        const [turnId] = turnEntry, id = "question:" + randomUUID();
        return new Promise((resolve, reject) => {
            const finish = (result, error) => {
                if (!this.questions.delete(id)) return;
                signal?.removeEventListener("abort", cancel);
                this.emit("rpc", { method: "serverRequest/resolved", params: { requestId: id, threadId: request.sessionId, turnId } });
                error ? reject(error) : resolve(result);
            };
            const cancel = () => finish(undefined, signal.reason || new Error("问题已取消"));
            this.questions.set(id, { finish, questions: request.questions, turnId });
            signal?.addEventListener("abort", cancel, { once: true });
            try {
                // Reuse the canvas question card; the SDK retains its own native
                // request identity and receives selected labels/custom text back.
                this.emit("rpc", { id, method: "item/tool/requestUserInput", params: { threadId: request.sessionId, turnId, questions: request.questions } });
            } catch (error) { finish(undefined, error); }
        });
    }

    reply(id, result, error) {
        const pending = this.questions.get(id);
        if (!pending) return;
        if (error) return pending.finish(undefined, new Error(error.message || "问题回复失败"));
        const answers = result?.answers;
        if (!answers || Object.keys(answers).length === 0) return pending.finish({ cancelled: true });
        try {
            const expected = new Set(pending.questions.map(question => question.id));
            if (Object.keys(answers).some(key => !expected.has(key))) throw new Error("问题回复包含未知问题");
            const nativeAnswers = pending.questions.map(question => {
                const values = answers[question.id]?.answers;
                if (!Array.isArray(values) || !values.length || values.some(value => typeof value !== "string" || !value.trim())) throw new Error("请回答问题：" + question.question);
                if (!question.multiSelect && values.length !== 1) throw new Error("此问题只接受一个答案：" + question.question);
                const labels = new Set((question.options || []).map(option => option.label));
                const selected = [...new Set(values.filter(value => labels.has(value)))];
                const custom = values.filter(value => !labels.has(value)).join("\n");
                return { id: question.id, selected, ...(custom ? { custom } : {}) };
            });
            pending.finish({ answers: nativeAnswers });
        } catch (failure) { pending.finish(undefined, failure); }
    }

    async close(error = new Error("画布连接已关闭")) {
        if (this.stopped) return;
        this.stopped = true;
        for (const pending of [...this.questions.values()]) pending.finish({ cancelled: true });
        for (const turn of this.turns.values()) { turn.phase = "finished"; turn.activate(); }
        this.turns.clear();
        try { await this.harness?.close(); } catch { /* 子进程已经退出时无需重复报错 */ }
        this.emit("rpc", { method: "bridge/disconnected", params: { message: error.message } });
    }
}
