// Owned extension of the SDK transport. Normal SDK routing/lifecycle stays upstream;
// only canvas/steer uses the native next-step inbox instead of session/prompt.
import { Config, HarnessSdkJsonRpcServer } from "@deepseek-ai/dsh-sdk-jsonrpc-server";
import { JsonRpcLineTransport } from "@deepseek-ai/dsh-sdk-protocol";
import { createUserMessage, LlmError, CONTEXT_WINDOW_EXCEEDED_CODE } from "@deepseek-ai/dsh-llm";
import { installContextBudget } from './context-budget-plugin.mjs';
import { GoalActivityTransport } from './goal-activity-transport.mjs';

export { Config };
export const name = "canvas-sdk-steering";
export const inject = ["agents", "workingDirectory", "llm", "tokenMeter"];

export class CanvasSteeringServer {
    initialized = false;
    closed = false;
    sessions = new Map();
    inputs = new Map();
    positions = new Map();
    disposers = [];

    constructor(ctx, transport, server) {
        this.ctx = ctx;
        this.transport = transport;
        this.server = server;
        this.disposers.push(ctx.on("session/event", (session, event) => {
            if (event.type === "step/start") this.positions.set(String(session.id), event.data);
            if (event.type !== "user/message") return;
            const messageId = event.data.id;
            for (const record of this.inputs.values()) {
                if (record.agent.session === session && record.messageId === messageId) {
                    const position = this.positions.get(record.sessionId);
                    this.update(record, "applied", { step: position?.step, nativeTurn: position?.turn });
                    break;
                }
            }
        }));
        this.disposers.push(ctx.on("agent/inbox/discarded", ({ agent, message }) => {
            for (const record of this.inputs.values()) {
                if (record.agent === agent && record.messageId === message.id) this.update(record, "discarded");
            }
        }));
        this.disposers.push(ctx.on("agent/disposed", ({ agent }) => {
            if (this.sessions.get(String(agent.session.id)) === agent) this.sessions.delete(String(agent.session.id));
            for (const record of this.inputs.values()) {
                if (record.agent === agent && record.status === "accepted") this.update(record, "discarded");
            }
        }));
    }

    update(record, status, extra = {}) {
        if (["applied", "discarded"].includes(record.status)) return;
        record.status = status;
        this.transport.notify("canvas.steer", { sessionId: record.sessionId, inputId: record.inputId, messageId: record.messageId, status, ...extra });
    }

    async handleRequest(method, params) {
        if (method === "canvas/steer") return this.steer(params);
        const result = await this.server.handleRequest(method, params);
        if (method === "initialize") this.initialized = true;
        if (method === "shutdown") this.closed = true;
        // Only a session admitted by this exact SDK server can be steered.
        if (["session/query", "session/prompt", "session/resume"].includes(method)) {
            const agent = this.ctx.agents.get(params.sessionId);
            if (agent) this.sessions.set(String(params.sessionId), agent);
        }
        return result;
    }

    steer({ sessionId, inputId, text }) {
        if (!this.initialized || this.closed) throw new Error("Canvas steering runtime is not ready");
        if (typeof sessionId !== "string" || typeof inputId !== "string" || !inputId || inputId.length > 160
            || typeof text !== "string" || !text.trim() || text.length > 262144) throw new Error("Invalid steering input");
        const key = JSON.stringify([sessionId, inputId]);
        const previous = this.inputs.get(key);
        if (previous) {
            if (previous.text !== text) throw new Error("Steering inputId already belongs to different content");
            return { accepted: true, inputId, messageId: previous.messageId, status: previous.status };
        }
        const agent = this.sessions.get(sessionId);
        if (!agent || this.ctx.agents.get(sessionId) !== agent) throw new Error("Steering session is not owned by this SDK connection");
        // No await between liveness/status validation and insertion. Idle is an
        // explicit handoff to a normal continuation, never a hidden queue-only steer.
        if (agent.status !== "running") return { accepted: false, reason: "turn_completed", inputId };
        if (this.inputs.size >= 2048) {
            throw new Error("Steering receipt limit reached; reconnect after the current task");
        }
        const message = createUserMessage({ content: [{ type: "text", text }], source: { kind: "user" } });
        const record = { agent, sessionId, inputId, text, messageId: message.id, status: "pending" };
        this.inputs.set(key, record);
        try {
            this.ctx.agents.withInitiator(agent, () => agent.steer(message));
        } catch (error) {
            // Keep a durable insertion deduplicated if a wake-up listener failed.
            if (record.status !== "applied" && !agent.inbox.nextStep.some((item) => item.id === message.id) && !agent.inbox.nextTurn.some((item) => item.id === message.id)) {
                this.inputs.delete(key);
                throw error;
            }
        }
        this.update(record, "accepted");
        return { accepted: true, inputId, messageId: message.id, status: record.status };
    }

    async shutdown() {
        this.closed = true;
        await this.server.shutdown();
        for (const dispose of this.disposers.splice(0)) dispose();
        this.inputs.clear();
        this.sessions.clear();
        this.positions.clear();
    }
}

export function apply(ctx, config) {
    const rootFiber = ctx.root.fiber;
    const transport = new JsonRpcLineTransport(config.input ?? process.stdin, config.output ?? process.stdout);
    installContextBudget(ctx, transport, message => new LlmError(message, CONTEXT_WINDOW_EXCEEDED_CODE));
    const activityTransport = new GoalActivityTransport(ctx, transport);
    const server = new CanvasSteeringServer(ctx, transport, new HarnessSdkJsonRpcServer(ctx, activityTransport, { maxTokensAsSuccess: config.maxTokensAsSuccess }));
    const exit = config.exit ?? ((code) => process.exit(code));
    ctx.provide("sdkSessionActivation", { ready: true });
    let exitTask;
    const disposeAndExit = () => exitTask ??= (async () => {
        await Promise.allSettled([Promise.resolve().then(() => transport.flush())]);
        await Promise.allSettled([Promise.resolve().then(() => rootFiber.dispose())]);
        exit(0);
    })();
    transport.onRequest(async (method, params) => {
        if (method === "initialize") await ctx.get("loader")?.await();
        const result = await server.handleRequest(method, params);
        if (method === "shutdown") setImmediate(disposeAndExit);
        return result;
    });
    ctx.effect(() => {
        transport.start();
        return async () => { await server.shutdown(); activityTransport.close(); transport.close(); };
    }, "jsonrpc.serve");
}
