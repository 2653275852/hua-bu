/**
 * 文件职责：实现共享领域逻辑中的视频、任务、生命周期职责。
 */

export const VIDEO_TASK_MAX_AGE_MS = 24 * 60 * 60 * 1000;

const EXPIRED_VIDEO_TASK_MESSAGE = "任务超过24小时仍未完成，当前状态已过期，可重新生成。";

export function videoTaskStartedAt(task, fallback = 0) {
    const values = [task?.startedAt, task?.started_at, fallback];
    for (const value of values) {
        if (typeof value === "number" && Number.isFinite(value) && value > 0) return value > 1e12 ? value : value * 1000;
        if (typeof value === "string" && value.trim()) {
            const numeric = Number(value);
            if (Number.isFinite(numeric)) return numeric > 1e12 ? numeric : numeric * 1000;
            const parsed = Date.parse(value);
            if (Number.isFinite(parsed)) return parsed;
        }
    }
    return 0;
}

export function expireStaleVideoLog(log, now = Date.now(), activeTaskIds = undefined) {
    if (!log || log.status !== "生成中") return log;
    const taskIds = [log.task?.id, log.task?.task_id, log.task?.video_id].filter(Boolean);
    if (activeTaskIds && taskIds.some((id) => activeTaskIds.has(id))) return log;
    const startedAt = videoTaskStartedAt(log.task, log.startedAt || log.createdAt);
    const elapsed = startedAt > 0 ? Math.max(0, now - startedAt) : 0;
    if (elapsed < VIDEO_TASK_MAX_AGE_MS) return log;
    return {
        ...log,
        status: "失败",
        durationMs: log.durationMs || 0,
        error: EXPIRED_VIDEO_TASK_MESSAGE,
        errorDetail: log.errorDetail || EXPIRED_VIDEO_TASK_MESSAGE,
    };
}

export function expireStaleVideoLogs(logs, now = Date.now(), activeTaskIds = undefined) {
    return logs.map((log) => expireStaleVideoLog(log, now, activeTaskIds));
}
