import { randomUUID } from "node:crypto";
import express from "express";
import { LOCAL_AGENT_RUNTIME_INFO, LOCAL_AGENT_RUNTIMES, createLocalAgentRuntime } from "./runtime-registry.mjs";
import { createWorkJournal } from "./work-log.mjs";

const methods = new Set(["model/list", "thread/start", "thread/resume", "thread/archive", "turn/start", "turn/steer", "turn/interrupt", "bridge/stop"]);

export function startLocalAgentServer({ entry, settings, workspace, runtimeFactory = createLocalAgentRuntime, journal = createWorkJournal(workspace) }) {
    const { endpoint, origins, port, serviceId, token } = settings;
    const sessions = new Map();
    const logContext = (session, runtime, threadId) => ({ clientId: session.clientId, canvasId: session.canvasId, runtime, threadId: threadId || session.workThreads?.[runtime] || "" });

    function findSession(clientId) {
        if (!clientId) {
            const connected = [...sessions.values()].filter((session) => session.events && session.canvasId);
            if (connected.length !== 1) throw new Error("请只连接一个画布，或为 MCP 设置 CANVAS_AGENT_CLIENT_ID");
            return connected[0];
        }
        const session = sessions.get(clientId);
        if (!session) throw new Error("画布尚未连接");
        return session;
    }

    function emit(session, event, data) {
        if (session.events) session.events.write("event: " + event + "\ndata: " + JSON.stringify(data) + "\n\n");
        else {
            session.queue ||= [];
            session.queue.push({ event, data });
            if (session.queue.length > 500) session.queue.splice(0, session.queue.length - 500);
        }
    }

    function closeSession(session) {
        if (sessions.get(session.clientId) === session) sessions.delete(session.clientId);
        for (const pending of session.toolsPending.values()) {
            clearTimeout(pending.timer);
            pending.reject(new Error("画布已断开，工具未完成"));
        }
        session.toolsPending.clear();
        const events = session.events;
        session.events = undefined;
        session.codex?.close();
        session.dsh?.close();
        events?.end();
    }

    function callTool(session, name, args, source, generation, res) {
        if (!session.canvasId || !session.tools.some((tool) => tool.name === name)) throw new Error("画布未连接或工具不存在");
        if (LOCAL_AGENT_RUNTIMES.has(source) && (generation !== session[source + "Generation"] || !session[source] || session[source].stopped)) throw new Error("本地 Agent 请求已停止");
        if (res.destroyed) throw new Error("画布工具请求已取消");
        const requestId = randomUUID();
        const context = logContext(session, source);
        const started = Date.now();
        journal.record(context, { phase: "request", kind: "tool", name, requestId, request: args });
        const cancel = (message) => {
            const pending = session.toolsPending.get(requestId);
            if (!pending) return;
            clearTimeout(pending.timer);
            session.toolsPending.delete(requestId);
            emit(session, "tool-cancel", { requestId });
            pending.reject(new Error(message));
        };
        const onClose = () => { if (!res.writableEnded) cancel("画布工具请求已取消"); };
        res.once("close", onClose);
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => cancel("画布工具执行超时"), 90000);
            session.toolsPending.set(requestId, { resolve, reject, timer, source, cancel });
            emit(session, "tool", { requestId, name, arguments: args, source, generation });
        }).then((result) => {
            journal.record(context, { phase: "result", kind: "tool", name, requestId, response: result, durationMs: Date.now() - started });
            return result;
        }, (error) => {
            journal.record(context, { phase: "result", kind: "tool", name, requestId, error: error.message, durationMs: Date.now() - started });
            error.workLogRecorded = true;
            throw error;
        }).finally(() => res.off("close", onClose));
    }

    async function runRpc(session, runtime, method, params = {}, generation) {
        if (!LOCAL_AGENT_RUNTIMES.has(runtime)) throw new Error("不支持的本地 Agent Runtime");
        if (!methods.has(method)) throw new Error("不支持的本地 Agent 方法");
        if (!session.canvasId) throw new Error("请先连接画布并注册工具");
        const generationKey = runtime + "Generation";
        if (!Number.isSafeInteger(generation) || generation < session[generationKey]) throw new Error("本地 Agent 请求已停止");
        if (generation > session[generationKey]) {
            session[generationKey] = generation;
            session[runtime]?.close();
            session[runtime] = undefined;
        }
        if (method === "bridge/stop") return { ok: true };
        if (!session[runtime] || session[runtime].stopped) {
            const emitRuntime = (event, data) => {
                const params = data.params || {};
                const context = logContext(session, runtime, params.threadId);
                if (data.method === "item/completed" && params.item?.type === "agentMessage" && params.item.text) journal.record(context, { kind: "response", name: runtime === "dsh" ? "Harness 回复" : "Codex 回复", status: "success", response: params.item.text });
                if (data.method === "turn/completed") journal.record(context, { kind: "lifecycle", name: "对话结束", status: params.turn?.status === "failed" ? "error" : "success", response: params.turn, error: params.turn?.error?.message });
                if (data.method === "turn/input") journal.record(context, { kind: "lifecycle", name: "执行中补充：" + params.status, status: params.status === "discarded" ? "error" : "success", requestId: params.inputId, response: params });
                if (data.method === 'context/status') journal.record(context, { kind: 'context', name: ({ checking: '上下文预算检查', compacting: '正在压缩上下文', compacted: '上下文压缩完成', compaction_failed: '历史压缩失败', blocked: '上下文预算不足', usage: '本次实际输入' })[params.status] || '上下文状态', status: ['blocked', 'compaction_failed'].includes(params.status) ? 'error' : 'info', response: params });
                if (data.method === "bridge/disconnected") {
                    if (generation === session[generationKey]) session[generationKey] += 1;
                    for (const pending of session.toolsPending.values()) if (pending.source === runtime) pending.cancel("本地 Agent 请求已停止");
                }
                emit(session, event, { ...data, runtime, generation });
            };
            session[runtime] = runtimeFactory(runtime, {
                emit: emitRuntime, entry, token, port, clientId: session.clientId, workspace, generation, runtimeConfig: session.runtimeConfig || {},
            });
        }
        const agent = session[runtime];
        await agent.ready;
        if (method === "thread/start" || method === "thread/resume") {
            params = {
                ...params,
                cwd: workspace,
                approvalPolicy: "on-request",
                sandbox: "workspace-write",
                config: { mcp_servers: { "infinite-canvas": {
                    command: process.execPath,
                    args: [entry, "mcp"],
                    default_tools_approval_mode: "approve",
                    env: { CANVAS_AGENT_TOKEN: token, CANVAS_AGENT_PORT: String(port), CANVAS_AGENT_CLIENT_ID: session.clientId, CANVAS_AGENT_SOURCE: runtime, CANVAS_AGENT_GENERATION: String(generation) },
                    startup_timeout_sec: 20,
                    tool_timeout_sec: 90,
                } } },
            };
        }
        if (method === "turn/start") params = { ...params, approvalPolicy: "on-request", sandboxPolicy: { type: "workspaceWrite", networkAccess: false } };
        const context = logContext(session, runtime, params.threadId);
        const requestId = randomUUID(), started = Date.now();
        const tracked = method !== "model/list" && method !== "bridge/stop";
        const deferred = method === "thread/start";
        if (tracked && !deferred) journal.record(context, { phase: "request", kind: "rpc", name: method, requestId, request: params });
        try {
            const result = await agent.request(method, params);
            if (method === "thread/start" || method === "thread/resume") {
                session.workThreads ||= {};
                session.workThreads[runtime] = result?.thread?.id || params.threadId || "";
                context.threadId = session.workThreads[runtime];
            }
            if (tracked) {
                if (deferred) journal.record(context, { phase: "request", kind: "rpc", name: method, requestId, request: params, time: started });
                journal.record(context, { phase: "result", kind: "rpc", name: method, requestId, response: result, durationMs: Date.now() - started });
            }
            return result;
        } catch (error) {
            if (tracked) {
                if (deferred) journal.record(context, { phase: "request", kind: "rpc", name: method, requestId, request: params, time: started });
                journal.record(context, { phase: "result", kind: "rpc", name: method, requestId, error: error.message, durationMs: Date.now() - started });
                error.workLogRecorded = true;
            }
            throw error;
        }
    }

    const app = express();
    app.use((req, res, next) => {
        const listenPort = port || server.address()?.port;
        if (!["127.0.0.1:" + listenPort, "localhost:" + listenPort].includes(req.headers.host)) return res.status(403).json({ error: "无效的本地地址" });
        const origin = req.headers.origin;
        if (origin && origins.size > 0 && !origins.has(origin)) return res.status(403).json({ error: "该网站未获准连接本地 Agent，请在 Agent 配置中设置服务器网站地址" });
        if (origin) {
            res.setHeader("Access-Control-Allow-Origin", origin);
            res.setHeader("Vary", "Origin");
            res.setHeader("Access-Control-Allow-Headers", "Content-Type, x-canvas-agent-token");
            res.setHeader("Access-Control-Expose-Headers", "x-canvas-agent-generation");
            res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
            res.setHeader("Access-Control-Allow-Private-Network", "true");
        }
        if (req.method === "OPTIONS") return res.sendStatus(204);
        if (req.method === "GET" && req.path === "/config") return res.json({ url: endpoint, hasToken: Boolean(token), runtimes: LOCAL_AGENT_RUNTIME_INFO });
        if (req.method === 'POST' && req.path === '/pair') {
            if (!origin || !origins.has(origin)) return res.status(403).json({ error: 'Website not authorized' });
            res.setHeader('Cache-Control', 'no-store');
            return res.json({ url: endpoint, token });
        }
        const credential = req.path === "/events" ? req.query.token : req.headers["x-canvas-agent-token"];
        if (credential !== token) return res.status(401).json({ error: "Token 不正确" });
        if (origin && !origins.has(origin)) {
            origins.add(origin);
        }
        next();
    });
    app.use(express.json({ limit: "20mb" }));
    app.get("/health", (req, res) => {
        res.json({ service: "infinite-canvas-agent", serviceId, pid: process.pid, workspace, uptime: Math.floor(process.uptime()), sessions: [...sessions.values()].filter((session) => session.canvasId).length });
    });
    app.post("/connect", (req, res) => {
        const { clientId, canvasId, tools, runtimeConfig } = req.body;
        if (typeof clientId !== "string" || !clientId || typeof canvasId !== "string" || !canvasId || !Array.isArray(tools)) return res.status(400).json({ error: "连接参数不完整" });
        const session = findSession(clientId);
        if ((session.canvasId && session.canvasId !== canvasId) || session.origin !== req.headers.origin) return res.status(409).json({ error: "连接标识已被其他画布使用" });
        session.canvasId = canvasId;
        session.tools = tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema }));
        session.runtimeConfig = runtimeConfig && typeof runtimeConfig === "object" ? runtimeConfig : {};
        journal.register(session.runtimeConfig);
        res.json({ serviceId });
    });
    app.get("/events", (req, res) => {
        const clientId = req.query.clientId;
        if (typeof clientId !== "string" || !clientId) return res.status(400).json({ error: "缺少连接标识" });
        let session = sessions.get(clientId);
        if (!session) {
            session = { clientId, origin: req.headers.origin, tools: [], toolsPending: new Map(), queue: [], codexGeneration: 0, dshGeneration: 0 };
            sessions.set(clientId, session);
        }
        if (session.origin !== req.headers.origin) return res.status(403).json({ error: "连接来源不匹配" });
        const previous = session.events;
        session.events = res;
        previous?.end();
        res.setHeader("Content-Type", "text/event-stream");
        res.setHeader("Cache-Control", "no-cache");
        res.setHeader("Connection", "keep-alive");
        res.flushHeaders();
        res.write(": connected\n\n");
        const heartbeat = setInterval(() => res.write(": ping\n\n"), 15000);
        res.on("close", () => {
            clearInterval(heartbeat);
            if (session.events === res) closeSession(session);
        });
    });
    app.get("/events/poll", async (req, res) => {
        const clientId = req.query.clientId;
        if (typeof clientId !== "string" || !clientId) return res.status(400).json({ error: "缺少连接标识" });
        let session = sessions.get(clientId);
        if (!session) {
            session = { clientId, origin: req.headers.origin, tools: [], toolsPending: new Map(), queue: [], codexGeneration: 0, dshGeneration: 0 };
            sessions.set(clientId, session);
        }
        if (session.origin !== req.headers.origin) return res.status(403).json({ error: "连接来源不匹配" });
        const deadline = Date.now() + Math.min(Math.max(Number(req.query.wait) || 0, 0), 15000);
        while (!session.queue.length && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 100));
        res.json({ events: session.queue.splice(0) });
    });
    app.post("/disconnect", (req, res) => {
        const session = sessions.get(req.body.clientId);
        if (session) closeSession(session);
        res.json({ ok: true });
    });
    app.post("/rpc", async (req, res) => {
        const { clientId, runtime = "codex", method, params, generation } = req.body;
        const session = findSession(clientId);
        res.json(await runRpc(session, runtime, method, params, generation).finally(() => res.setHeader("x-canvas-agent-generation", String(session[runtime + "Generation"] || 0))));
    });
    app.post("/reply", (req, res) => {
        const { clientId, runtime = "codex", id, result, error, generation } = req.body;
        const session = findSession(clientId);
        if (generation === session[runtime + "Generation"]) session[runtime]?.reply(id, result, error);
        res.json({ ok: true });
    });
    app.post("/result", (req, res) => {
        const { clientId, requestId, result, error } = req.body;
        const session = findSession(clientId);
        const pending = session.toolsPending.get(requestId);
        if (!pending) return res.status(409).json({ error: "工具请求已结束" });
        clearTimeout(pending.timer);
        session.toolsPending.delete(requestId);
        if (error) pending.reject(new Error(error));
        else pending.resolve(result);
        res.json({ ok: true });
    });
    app.get("/tools", (req, res) => {
        const session = findSession(req.query.clientId);
        if (!session.canvasId) throw new Error("请先在网页连接画布");
        res.json(session.tools);
    });
    app.post("/tools/call", async (req, res) => {
        const { clientId, name, arguments: args, source, generation } = req.body;
        res.json(await callTool(findSession(clientId), name, args, LOCAL_AGENT_RUNTIMES.has(source) ? source : "external", generation, res));
    });
    app.use((error, req, res, next) => {
        if (!error.workLogRecorded && ["/rpc", "/tools/call"].includes(req.path)) {
            const session = sessions.get(req.body?.clientId);
            if (session) journal.record(logContext(session, req.body.runtime || req.body.source || "external", req.body.params?.threadId), { kind: req.path === "/rpc" ? "rpc" : "tool", name: req.body.method || req.body.name || req.path, status: "error", request: req.body.params || req.body.arguments, error: error.message });
        }
        if (res.destroyed) return;
        if (res.headersSent) return next(error);
        res.status(400).json({ error: error.message });
    });
    const server = app.listen(port, "127.0.0.1", () => {
        console.log("Local URL: " + endpoint);
        console.log("Connect token: " + token);
    });
    server.on("error", (error) => {
        console.error("Canvas Agent 启动失败：" + error.message);
        process.exitCode = 1;
    });
    function shutdown() {
        for (const session of sessions.values()) closeSession(session);
        server.close();
    }
    process.on("SIGINT", shutdown);
    process.on("SIGTERM", shutdown);
    server.on("close", () => { process.off("SIGINT", shutdown); process.off("SIGTERM", shutdown); });
    return server;
}
