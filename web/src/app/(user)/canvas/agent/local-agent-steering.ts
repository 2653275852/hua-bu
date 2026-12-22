/** 协调本地 Agent 执行期间收到的用户补充消息，处理投递、自动续轮和状态回报。 */

import type { CanvasAssistantReference } from "../types";

export type SteeringInput = { id: string; text: string; references: CanvasAssistantReference[] };
export type SteeringStatus = "sending" | "accepted" | "applied" | "discarded" | "failed";

// 在一处处理轮次结束与消息接收之间的竞态；轮次已结束时自动续轮，网络错误不重试以免重复接收。
export function createLocalAgentSteering(options: {
    peek: () => SteeringInput[];
    send: (item: SteeringInput) => Promise<{ accepted: boolean; reason?: string; status?: string }>;
    start: (item: SteeringInput) => Promise<void>;
    status: (id: string, status: SteeringStatus, message?: string) => void;
    settled: () => void;
    fatal: (error: Error) => void;
}) {
    let ready = false, ended = false, closed = false, pumping = false;
    const states = new Map<string, SteeringStatus>();
    const handled = new Set<string>();
    const update = (id: string, status: SteeringStatus, message?: string) => {
        // 已确认应用或丢弃的补充是终态，迟到的传输回执不能把它改回发送中/失败。
        if (closed || states.get(id) === "applied" || states.get(id) === "discarded") return;
        if (!states.has(id) && !options.peek().some(item => item.id === id)) return;
        if (status === "sending" && states.has(id)) return;
        states.set(id, status);
        options.status(id, status, message);
    };
    const notify = () => {
        if (!ready || closed || pumping) return;
        pumping = true;
        void (async () => {
            while (!closed) {
                const item = options.peek().find((item) => !handled.has(item.id));
                if (!item) break;
                const continuing = ended;
                update(item.id, "sending");
                try {
                    if (ended) {
                        ended = false;
                        await options.start(item);
                        if (closed) break;
                        handled.add(item.id);
                        update(item.id, "accepted", "已接收，正在接续处理");
                    } else {
                        const receipt = await options.send(item);
                        if (closed) break;
                        if (!receipt.accepted) {
                            if (receipt.reason !== "turn_completed") throw new Error("Harness 未接收这条补充要求");
                            ended = true;
                            continue;
                        }
                        handled.add(item.id);
                        update(item.id, receipt.status === "applied" ? "applied" : receipt.status === "discarded" ? "discarded" : "accepted");
                    }
                } catch (reason) {
                    if (closed) break;
                    handled.add(item.id);
                    const error = reason instanceof Error ? reason : new Error("补充发送失败");
                    update(item.id, "failed", error.message);
                    // A failed continuation has no live turn left to finish it.
                    if (continuing) { options.fatal(error); break; }
                }
            }
        })().finally(() => {
            pumping = false;
            if (closed) return;
            if (options.peek().some((item) => !handled.has(item.id))) notify();
            else if (ended) options.settled();
        });
    };
    return {
        notify,
        ready: () => { ready = true; notify(); },
        completed: () => { ended = true; notify(); },
        update,
        close: () => {
            for (const [id, status] of states) {
                if (status === "accepted" || status === "sending") update(id, "failed", status === "accepted" ? "任务已结束，未确认读取这条补充" : "发送未确认，请查看工作日志后再决定是否重发");
            }
            closed = true;
        },
    };
}
