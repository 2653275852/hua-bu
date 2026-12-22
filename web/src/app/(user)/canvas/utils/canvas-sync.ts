/**
 * 文件职责：比较与三方合并多个标签页共同编辑的画布，并识别同一生成任务的同步结果。
 */

import type { CanvasProject } from "../stores/use-canvas-store";

const localFields = new Set(["viewport", "sidePanel", "agentPanel"]);
const versionFields = new Set(["serverRevision", "updatedAt"]);
const mediaTypes = new Set(["image", "panorama", "video", "audio"]);
const resultFields = new Set([
    "content", "storageKey", "mimeType", "bytes", "naturalWidth", "naturalHeight", "status", "progress",
    "timingTaskId", "taskPhase", "taskQueuedAt", "taskExecutionStartedAt", "queueDurationMs", "generationDurationMs", "startedAt", "durationMs", "clientTaskId", "taskBackend", "imageTaskId", "imageTaskResultId",
    "videoTaskId", "videoTaskVideoId", "videoTaskTranslation", "audioTaskId", "audioTaskResultId",
    "errorDetails", "unavailableSourceUrl", "references", "generationType", "batchUsesReferenceImages",
]);

type RecordValue = Record<string, unknown>;
const isRecord = (value: unknown): value is RecordValue => Boolean(value && typeof value === "object" && !Array.isArray(value));
const stable = (_key: string, value: unknown) => isRecord(value) ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b))) : value;
export const canvasValueEqual = (a: unknown, b: unknown) => a === b || JSON.stringify(a, stable) === JSON.stringify(b, stable);

function sameTaskResult(ours: RecordValue, theirs: RecordValue): RecordValue | undefined {
    const taskId = (v: RecordValue) => v.clientTaskId || v.imageTaskId || v.videoTaskId || v.audioTaskId;
    if (!taskId(ours) || taskId(ours) !== taskId(theirs)) return;
    const significant = (v: RecordValue) => Object.fromEntries(Object.entries(v).filter(([key]) => key !== "durationMs" && key !== "progress"));
    if (canvasValueEqual(significant(ours), significant(theirs))) return { ...theirs, progress: Math.max(Number(ours.progress) || 0, Number(theirs.progress) || 0), durationMs: Math.max(Number(ours.durationMs) || 0, Number(theirs.durationMs) || 0) };
    // Two browsers may poll the same task. Progress/completion is a single run,
    // while explicit clears, retries and different outputs remain conflicts.
    const running = (v: RecordValue) => v.status === "loading" && !v.content;
    if (running(ours) && running(theirs)) return Number(ours.progress) > Number(theirs.progress) ? ours : theirs;
    if (running(ours) && !running(theirs)) return theirs;
    if (running(theirs) && !running(ours)) return ours;
}

export function sameSharedCanvas(a: CanvasProject, b: CanvasProject) {
    const shared = (p: CanvasProject) => Object.fromEntries(Object.entries(p).filter(([key]) => !localFields.has(key) && !versionFields.has(key)));
    return canvasValueEqual(shared(a), shared(b));
}

// Only changes relative to the last server acknowledgement are applied. Missing
// properties and removed IDs are real deletions, never an unconditional union.
export function mergeCanvasProject(base: CanvasProject, local: CanvasProject, remote: CanvasProject) {
    const conflicts: string[] = [];
    function merge(before: unknown, ours: unknown, theirs: unknown, path: string, atomic = false): unknown {
        if (canvasValueEqual(ours, before)) return theirs;
        if (canvasValueEqual(theirs, before) || canvasValueEqual(ours, theirs)) return ours;
        if (!atomic && Array.isArray(ours) && Array.isArray(theirs) && (before === undefined || Array.isArray(before))) {
            const previous = (before || []) as unknown[];
            if ([...previous, ...ours, ...theirs].every((v) => isRecord(v) && typeof v.id === "string")) {
                const index = (items: unknown[]) => new Map(items.map((v) => [(v as RecordValue).id as string, v]));
                const b = index(previous), l = index(ours), r = index(theirs);
                return [...new Set([...r.keys(), ...l.keys(), ...b.keys()])].flatMap((id) => {
                    const value = merge(b.get(id), l.get(id), r.get(id), path + "." + id);
                    return value === undefined ? [] : [value];
                });
            }
        }
        if (!atomic && isRecord(ours) && isRecord(theirs) && (before === undefined || isRecord(before))) {
            const previous = (before || {}) as RecordValue;
            const output: RecordValue = {};
            for (const key of new Set([...Object.keys(previous), ...Object.keys(ours), ...Object.keys(theirs)])) {
                const mediaMetadata = key === "metadata" && mediaTypes.has(String(ours.type || theirs.type));
                let value: unknown;
                if (mediaMetadata) {
                    // User-edited metadata can merge field by field; task output is atomic except when both tabs observe the same task.
                    const pick = (v: unknown, results: boolean) => Object.fromEntries(Object.entries(isRecord(v) ? v : {}).filter(([k]) => resultFields.has(k) === results));
                    value = { ...(merge(pick(previous[key], false), pick(ours[key], false), pick(theirs[key], false), path + ".metadata") as RecordValue),
                        ...(sameTaskResult(pick(ours[key], true), pick(theirs[key], true)) || merge(pick(previous[key], true), pick(ours[key], true), pick(theirs[key], true), path + ".result", true) as RecordValue) };
                } else {
                    value = merge(previous[key], ours[key], theirs[key], path + "." + key);
                }
                if (value !== undefined) output[key] = value;
            }
            return output;
        }
        // The server copy wins only a genuine same-field conflict. The caller
        // preserves the complete local version as an accessible recovery draft.
        conflicts.push(path);
        return theirs;
    }
    const project = { ...remote };
    for (const key of Object.keys(local) as Array<keyof CanvasProject>) {
        if (versionFields.has(key)) continue;
        const value = localFields.has(key) ? local[key] : merge(base[key], local[key], remote[key], key);
        if (value === undefined) delete (project as unknown as RecordValue)[key];
        else (project as unknown as RecordValue)[key] = value;
    }
    return { project, conflicts };
}
