import type { CanvasAgentArchivedRound } from "@/app/(user)/canvas/types";
import { ApiRequestError, apiPost } from "@/services/api/request";

type CanvasAgentArchiveIndex = Pick<CanvasAgentArchivedRound, "id" | "archivedAt"> & { storage: "mysql" };

export async function saveCanvasAgentArchives(token: string, canvasId: string, sessionId: string, archives: CanvasAgentArchivedRound[]) {
    const pending = archives.filter((archive) => archive.storage !== "mysql" && archive.messages.length > 0);
    if (!pending.length) return archives.map(toIndex);
    const indexes: CanvasAgentArchiveIndex[] = [];
    for (let offset = 0; offset < pending.length; offset += 50) {
        indexes.push(...await apiPost<CanvasAgentArchiveIndex[]>(
            `/huabu/api/v1/canvas/projects/${encodeURIComponent(canvasId)}/agent-archives`,
            { sessionId, archives: pending.slice(offset, offset + 50) },
            token,
        ));
    }
    const byId = new Map(archives.map((archive) => [archive.id, archive]));
    for (const index of indexes) {
        const original = byId.get(index.id);
        if (original) byId.set(index.id, toIndex(original));
    }
    return archives.map((archive) => byId.get(archive.id) || archive);
}

export function isCanvasAgentArchiveAPIUnavailable(error: unknown) {
    return error instanceof ApiRequestError && error.status === 404;
}

export function canFallbackToLocalCanvasAgentArchive(error: unknown) {
    if (error instanceof ApiRequestError) return error.status === 404 || error.status >= 500;
    if (!(error instanceof Error)) return false;
    const message = error.message.toLowerCase();
    return message.includes("接口连接失败") || message.includes("timeout") || message.includes("network");
}

export async function searchCanvasAgentArchives(token: string, canvasId: string, sessionId: string, query: string, maxRounds: number) {
    return apiPost<CanvasAgentArchivedRound[]>(
        `/huabu/api/v1/canvas/projects/${encodeURIComponent(canvasId)}/agent-archives/search`,
        { sessionId, query, maxRounds },
        token,
    );
}

function toIndex(archive: CanvasAgentArchivedRound): CanvasAgentArchivedRound {
    return { id: archive.id, archivedAt: archive.archivedAt, messages: [], userText: "", summary: "", searchText: "", nodeIds: [], toolNames: [], estimatedTokens: archive.estimatedTokens, storage: "mysql" };
}
