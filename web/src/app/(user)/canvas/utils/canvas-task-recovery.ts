/**
 * 文件职责：判断异步任务恢复结果是否仍属于当前节点，并整理音视频任务缺失与过期状态。
 */

import type { CanvasNodeMetadata } from "../types";

// Ignore stale poll responses after a node has been retried or assigned a newer task.
export function isCurrentVideoRecovery(current?: CanvasNodeMetadata, requested?: CanvasNodeMetadata) {
    return Boolean(current && requested && current.status === "loading" && !current.content
        && current.clientTaskId === requested.clientTaskId
        && current.startedAt === requested.startedAt
        && (current.videoTaskVideoId || current.videoTaskId) === (requested.videoTaskVideoId || requested.videoTaskId));
}

export function isCurrentAudioRecovery(current?: CanvasNodeMetadata, requested?: CanvasNodeMetadata) {
    return Boolean(current && requested && current.status === "loading" && !current.content
        && current.clientTaskId === requested.clientTaskId
        && current.startedAt === requested.startedAt
        && current.audioTaskId === requested.audioTaskId);
}

export function isCanvasTaskSubmissionPending(run?: { id?: string; submission?: unknown; backend?: string }, clientTaskId?: string) {
    return Boolean(clientTaskId && run?.submission && run.id === clientTaskId && !run.backend);
}

export function soulXSingerRetryInput(metadata?: CanvasNodeMetadata) {
    if (metadata?.audioConversion !== "singing-voice-conversion") return null;
    if (!metadata.sourceAudioNodeId || !metadata.voiceReferenceNodeId) return null;
    return {
        sourceAudioNodeId: metadata.sourceAudioNodeId,
        voiceReferenceNodeId: metadata.voiceReferenceNodeId,
        sourceHasAccompaniment: metadata.sourceHasAccompaniment !== false,
        voiceReferenceHasAccompaniment: metadata.voiceReferenceHasAccompaniment === true,
    };
}

export function videoRecoveryFailure(error: { status?: number; message?: string }, submitting: boolean, missingSince: number | undefined, now: number) {
    if (submitting) return { missing: false, missingSince: undefined, message: "正在提交任务，等待服务确认" };
    if (error.status === 404 && error.message?.includes("工作流任务不存在")) {
        const first = missingSince ?? now;
        return { missing: now - first >= 5000, missingSince: first, message: "正在确认任务记录" };
    }
    return { missing: false, missingSince: undefined, message: error.status === 401 || error.status === 403
        ? "登录或权限验证失败，请重新登录后查询"
        : "状态查询暂时失败，正在重试" };
}

export const CANVAS_AUDIO_TASK_MAX_AGE_MS = 30 * 60 * 1000;

export function audioRecoveryFailure(error: { status?: number; message?: string }, submitting: boolean, missingSince: number | undefined, now: number) {
    if (submitting) return { failed: false, missingSince: undefined, message: "正在提交任务，等待服务确认" };
    if (error.status === 401 || error.status === 403) {
        return { failed: true, missingSince: undefined, message: "登录或权限验证失败，请重新登录后重试" };
    }
    if (error.status === 404 && error.message?.includes("音频任务不存在")) {
        const first = missingSince ?? now;
        const failed = now - first >= 5000;
        return { failed, missingSince: failed ? undefined : first, message: failed ? "服务器未找到该音频任务，请重新生成" : "正在确认任务记录" };
    }
    return { failed: false, missingSince: undefined, message: "状态查询暂时失败，正在重试" };
}

export function canvasAudioTaskExpired(startedAt: number | undefined, now: number) {
    return typeof startedAt === "number" && startedAt > 0 && now - startedAt >= CANVAS_AUDIO_TASK_MAX_AGE_MS;
}
