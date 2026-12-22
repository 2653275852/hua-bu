/** 为画布 Agent 生成轻量节点目录项、内容版本标记和按关键词定位的原文摘录。 */

import type { CanvasNodeData } from "../types";

type IndexSource = {
    id: string; type: string; title: string; text?: string; prompt?: string; summary?: string;
    summaryKind?: "provided" | "source_excerpt";
    status?: string; groupId?: string; hasMedia?: boolean; taskId?: string;
    audioPurpose?: string; lyricAlignmentTaskId?: string; hasTimedLyrics?: boolean;
    textLength?: number; promptLength?: number; contentVersion?: string;
    mediaDurationSeconds?: number | null; requestedDurationSeconds?: number | null;
};

function excerpt(value: string, limit: number) {
    const text = value.replace(/\s+/g, " ").trim();
    return text.length > limit ? text.slice(0, limit) + "…" : text;
}
function version(text: string, prompt: string, semantics = "") {
    // 该摘要用于详情缓存失效提示，不承担身份或安全校验。
    const mask = BigInt("0xffffffffffffffff");
    let first = BigInt("0xcbf29ce484222325");
    let second = BigInt("0x84222325cbf29ce4");
    for (const value of [text, "\0", prompt, "\0", semantics]) {
        for (let i = 0; i < value.length; i++) {
            const code = BigInt(value.charCodeAt(i));
            first = ((first ^ code) * BigInt("0x100000001b3")) & mask;
            second = ((second ^ (code + BigInt(0x9e37))) * BigInt("0x100000001c9")) & mask;
        }
    }
    return first.toString(16).padStart(16, "0") + second.toString(16).padStart(16, "0");
}

// Prefer the saved introduction; absent introductions use a source excerpt.
export function canvasAgentIndexEntry(node: IndexSource) {
    const text = node.text || "", prompt = node.prompt || "";
    const summary = node.summary?.trim();
    return {
        id: node.id, type: node.type, title: excerpt(node.title, 120),
        summary: excerpt(summary || text || prompt, summary && node.summaryKind !== "source_excerpt" ? 200 : node.type === "text" ? 160 : 100),
        summaryKind: node.summary?.trim() ? node.summaryKind || "provided" : "source_excerpt",
        textLength: node.textLength ?? text.length, promptLength: node.promptLength ?? prompt.length,
        contentVersion: node.contentVersion || version(text, prompt),
        status: node.status || "idle", groupId: node.groupId,
        hasMedia: node.hasMedia, taskId: node.taskId,
        mediaDurationSeconds: node.mediaDurationSeconds,
        requestedDurationSeconds: node.requestedDurationSeconds,
        detailsAvailable: true,
        ...(node.audioPurpose ? {audioPurpose:node.audioPurpose} : {}),
        ...(node.lyricAlignmentTaskId ? {lyricAlignmentTaskId:node.lyricAlignmentTaskId,hasTimedLyrics:node.hasTimedLyrics} : {}),
    };
}

export function canvasAgentNodeIndex(node: CanvasNodeData) {
    const metadata = node.metadata;
    const text = node.type === "text" ? metadata?.content || "" : "";
    const duration = Number(metadata?.mediaDurationMs), seconds = Number(metadata?.seconds);
    return canvasAgentIndexEntry({
        id: node.id, type: node.type, title: node.title, text, prompt: metadata?.prompt, summary: metadata?.summary?.trim(),
        status: metadata?.status, groupId: metadata?.groupId,
        audioPurpose:metadata?.audioPurpose,lyricAlignmentTaskId:metadata?.lyricAlignmentTaskId,hasTimedLyrics:Boolean(metadata?.lyricAlignment?.captions.length),
        contentVersion: version(metadata?.content || "", JSON.stringify({ summary: metadata?.summary, prompt: metadata?.prompt, videoDialogue: metadata?.videoDialogue, h3Workflow: metadata?.h3Workflow, composition: metadata?.composition, spokenText: metadata?.spokenText, audioPurpose:metadata?.audioPurpose,lyricAlignmentTaskId:metadata?.lyricAlignmentTaskId,lyricAlignment:metadata?.lyricAlignment }), JSON.stringify({ continuationIndex: metadata?.continuationIndex, productionScopeId: metadata?.productionScopeId, productionRole: metadata?.productionRole })),
        hasMedia: node.type !== "text" ? Boolean(metadata?.content) : undefined,
        taskId: metadata?.videoTaskId || metadata?.imageTaskId || metadata?.audioTaskId || metadata?.compositionTaskId,
        mediaDurationSeconds: duration > 0 ? duration / 1000 : undefined,
        requestedDurationSeconds: seconds > 0 ? seconds : undefined,
    });
}

export function canvasAgentSearchIndex(node: CanvasNodeData, keyword: string) {
    const entry = canvasAgentNodeIndex(node);
    if (!keyword) return entry;
    const text = [(node.type === "text" ? node.metadata?.content || "" : ""), node.metadata?.prompt || ""].find(value => value.toLowerCase().includes(keyword.toLowerCase())) || "";
    const at = text.toLowerCase().indexOf(keyword.toLowerCase());
    return at < 0 ? entry : { ...entry, matchedExcerpt: excerpt(text.slice(Math.max(0, at - 50)), 160), matchOffset: at };
}

type AgentMediaLookupRequest = { kind: "image" | "audio"; name: string; aliases?: string[] };

function normalizeAssetLookupTerm(value: string) {
    return value.normalize("NFKC").toLocaleLowerCase().replace(/[\s\p{P}\p{S}]+/gu, "");
}

function primaryAssetTitleParts(title: string, kind: "image" | "audio", requestName: string) {
    const isSceneLookup = kind === "image" && /场景|场母图/.test(requestName);
    const titleSections = title.split(/[|｜]/);
    const mainSection = isSceneLookup && titleSections.length > 1 ? titleSections.slice(1).join("｜") : titleSections[0];
    const parts = mainSection.split(/[·]/).map((part) => normalizeAssetLookupTerm(
        part.replace(/^第[0-9一二三四五六七八九十百零〇]+集/, "").replace(/^p\d+/, ""),
    )).filter(Boolean);
    return isSceneLookup ? parts : parts.slice(0, 1);
}

export function resolveAgentMediaAssets(nodes: CanvasNodeData[], requests: AgentMediaLookupRequest[]) {
    const inventory = nodes.filter((node) => {
        if (node.type !== "image" && node.type !== "panorama" && node.type !== "audio") return false;
        const metadata = node.metadata;
        if (metadata?.creationSource === "manual") return false;
        if (metadata?.creationSource === "agent") return true;
        return Boolean(node.type === "audio" ? metadata?.audioTaskId || metadata?.clientTaskId : metadata?.imageTaskId || metadata?.clientTaskId);
    });
    const counts = {
        image: inventory.filter((node) => node.type === "image" || node.type === "panorama").length,
        audio: inventory.filter((node) => node.type === "audio").length,
    };
    const results = requests.map((request) => {
        const terms = [...new Set([request.name, ...(request.aliases || [])]
            .map(normalizeAssetLookupTerm).filter((term) => term.length > 0))];
        const matches = inventory.filter((node) => {
            const isRequestedKind = request.kind === "audio"
                ? node.type === "audio"
                : node.type === "image" || node.type === "panorama";
            if (!isRequestedKind) return false;
            const metadata = node.metadata as (typeof node.metadata & { assetName?: string; assetAliases?: string[] }) | undefined;
            const explicitLabels = [metadata?.assetName, ...(metadata?.assetAliases || [])]
                .filter((value): value is string => typeof value === "string")
                .map(normalizeAssetLookupTerm);
            const titleParts = primaryAssetTitleParts(node.title, request.kind, request.name);
            return terms.some((term) => explicitLabels.includes(term) || titleParts.some((part) => part === term || part.startsWith(term)));
        }).map((node) => {
            const entry = canvasAgentNodeIndex(node);
            return {
                id: entry.id,
                type: entry.type,
                title: entry.title,
                summary: entry.summary,
                status: entry.status,
                hasMedia: entry.hasMedia,
                taskId: entry.taskId,
            };
        });
        return {
            kind: request.kind,
            name: request.name,
            ...(request.aliases?.length ? { aliases: request.aliases } : {}),
            status: matches.length === 0 ? "missing" : matches.length === 1 ? "found" : "ambiguous",
            matches,
        };
    });
    return { scanComplete: true, scannedNodeCount: nodes.length, inventoryCounts: counts, results };
}
