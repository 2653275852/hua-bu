/** Keep native goal rounds inside the same canvas run and tool authorization. */
export class GoalActivityTransport {
    heldIdle = new Set();
    disposers = [];

    constructor(ctx, transport) {
        this.ctx = ctx;
        this.transport = transport;
        // A goal can finish or be paused while the agent is already idle. Wait
        // for that event's handlers before exposing the terminal idle to the SDK.
        const recheck = sessionId => queueMicrotask(() => this.releaseIdle(String(sessionId)));
        this.disposers.push(ctx.on("goal/changed", ({ agent }) => recheck(agent.session.id)));
        this.disposers.push(ctx.on("goal/activation-changed", ({ sessionId }) => recheck(sessionId)));
        this.disposers.push(ctx.on("agent/disposed", ({ agent }) => { this.heldIdle.delete(String(agent.session.id)); }));
    }

    continuing(sessionId) {
        const agent = this.ctx.agents.get(sessionId);
        const goal = agent && this.ctx.get("goals")?.get(agent);
        return goal?.phase === "active" && goal.activation === "armed";
    }

    notify(method, params) {
        if (method === "session.status") {
            if (params.status === "idle" && this.continuing(params.sessionId)) {
                // SDK session.run otherwise resolves at this inter-round idle,
                // making the next automatic round lose the canvas tool channel.
                this.heldIdle.add(String(params.sessionId));
                return;
            }
            this.heldIdle.delete(String(params.sessionId));
        }
        return this.transport.notify(method, params);
    }

    releaseIdle(sessionId) {
        if (!this.heldIdle.has(sessionId) || this.continuing(sessionId)) return;
        const agent = this.ctx.agents.get(sessionId);
        if (agent?.status !== "idle") return;
        this.heldIdle.delete(sessionId);
        this.transport.notify("session.status", { sessionId, status: "idle" });
    }

    request(...args) { return this.transport.request(...args); }
    close() {
        for (const dispose of this.disposers.splice(0)) dispose();
        this.heldIdle.clear();
    }
}
