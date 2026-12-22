/**
 * 文件职责：根据任务状态分别累计排队时长和实际生成时长，并在重试时重置执行阶段。
 */

import type { CanvasNodeMetadata } from "../types";

const waiting = new Set(["queued", "pending", "waiting", "submitted", "created"]);
const active = new Set(["running", "processing", "generating", "in_progress", "executing", "rendering"]);
function timestamp(value: unknown): number | undefined {
    const n = typeof value === "number" ? value : typeof value === "string" ? Date.parse(value) : NaN;
    return Number.isFinite(n) && n > 0 ? n : undefined;
}

export function taskTimingUpdate(previous: CanvasNodeMetadata | undefined, task: { status?: string; created_at?: unknown; createdAt?: unknown; started_at?: unknown; startedAt?: unknown; completed_at?: unknown; completedAt?: unknown }, taskId: string, submittedAt: number, now = Date.now()) {
    const state = (task.status || "").toLowerCase();
    const same = previous?.timingTaskId === taskId;
    const queuedAt = timestamp(task.created_at ?? task.createdAt) ?? (same ? previous?.taskQueuedAt : undefined) ?? submittedAt;
    const wasRunning = same && previous?.taskExecutionStartedAt;
    // A queued task may already expose a submission timestamp as startedAt; do not count it as execution.
    const executionAt = waiting.has(state) ? undefined : wasRunning || (active.has(state) ? (same && previous?.taskPhase === "queued" ? now : timestamp(task.started_at ?? task.startedAt) ?? now) : undefined);
    const end = timestamp(task.completed_at ?? task.completedAt) ?? now;
    return {
        timingTaskId: taskId,
        taskPhase: waiting.has(state) ? "queued" as const : executionAt ? "generating" as const : "queued" as const,
        taskQueuedAt: queuedAt,
        taskExecutionStartedAt: executionAt,
        queueDurationMs: Math.max(0, (executionAt ?? end) - queuedAt),
        generationDurationMs: executionAt ? Math.max(0, end - executionAt) : 0,
    };
}
