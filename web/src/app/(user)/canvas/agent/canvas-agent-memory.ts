/** 估算画布 Agent 输入 Token，并将较早的完整对话轮次压缩成有上限的检查点。 */

import type { CanvasAgentArchivedRound, CanvasAgentProtocolMessage } from "../types";
import type { CanvasAgentToolDefinition } from "./canvas-agent-tools";

const MAX_RECENT_PROTOCOL_TOKENS = 64_000;
const MAX_COMPACTED_CONTEXT_TOKENS = 16_000;
const MAX_ARCHIVE_EVIDENCE_CHARS = 5_000;
// 归档属于画布项目数据的一部分，必须有界，否则每次自动保存都会携带越来越大的 chatSessions。
// 保留近期归档的完整证据，更早内容合并为一个可检索滚动摘要。
const MAX_HOT_ARCHIVE_ROUNDS = 20;
const MAX_ARCHIVE_TOTAL_CHARS = 120_000;
const MAX_COLD_ARCHIVE_SUMMARY_CHARS = 8_000;
const MAX_ARCHIVE_RECALL_QUERY_CHARS = 6_000;

type CanvasAgentInput = {
    systemPrompt: string;
    messages: CanvasAgentProtocolMessage[];
    tools: CanvasAgentToolDefinition[];
};

type CompactCanvasAgentHistoryInput = {
    recentTokenBudget?: number;
    checkpointTokenBudget?: number;
    currentRoundSummaryTokenBudget?: number;
    forceCurrentRound?: boolean;
    force?: boolean;
    protocolMessages: CanvasAgentProtocolMessage[];
    protocolArchive?: CanvasAgentArchivedRound[];
    contextCheckpoint?: string;
    createCheckpoint: (previousCheckpoint: string | undefined, messages: CanvasAgentProtocolMessage[]) => Promise<string>;
};

const calibrationFactors = new Map<string, number>();
const encoder = new TextEncoder();
let archiveSequence = 0;

export function estimateCanvasAgentInputTokens(input: CanvasAgentInput, calibrationKey?: string) {
    const base = estimateCanvasAgentInputTokensBase(input);
    return Math.ceil(base * (calibrationKey ? calibrationFactors.get(calibrationKey) || 1.25 : 1.25));
}

export function estimateCanvasAgentInputBreakdown(input: CanvasAgentInput) {
    const systemPromptTokens = estimateTextTokens(input.systemPrompt);
    const toolSchemaTokens = estimateTextTokens(JSON.stringify(input.tools)) + input.tools.length * 10;
    const messageHistoryTokens = estimateCanvasAgentProtocolTokens(input.messages) + input.messages.length * 6;
    return { systemPromptTokens, toolSchemaTokens, messageHistoryTokens, totalTokens: systemPromptTokens + toolSchemaTokens + messageHistoryTokens };
}

export function buildCanvasAgentArchiveEntry(messages: CanvasAgentProtocolMessage[], id: string): CanvasAgentArchivedRound {
    const userText = messages
        .filter(message => message.role === "user")
        .map(message => message.role === "user" ? textContent(message.content) : "")
        .join("\n")
        .trim();
    const toolNames = [...new Set(messages.flatMap(message => message.role === "tool" ? [message.name] : message.role === "assistant" ? (message.toolCalls || []).map(call => call.name) : []))];
    const searchable = messages.map(archiveMessageText).filter(Boolean).join("\n");
    const nodeIds = [...new Set(searchable.match(/(?:text|video|image|audio|group)-[A-Za-z0-9_-]{8,}|[A-Za-z0-9_-]{20,}/g) || [])].slice(0, 80);
    const compactMessages = compactArchiveEvidence(messages);
    const summary = [
        userText ? "用户：" + excerpt(userText, 320) : "",
        ...messages.filter(message => message.role === "assistant" && message.content).slice(-2).map(message => {
            const content = message.role === "assistant" ? typeof message.content === "string" ? message.content : JSON.stringify(message.content) : "";
            return "Agent：" + excerpt(content, 260);
        }),
        toolNames.length ? "工具：" + toolNames.join("、") : "",
    ].filter(Boolean).join("\n");
    return {
        id,
        archivedAt: new Date().toISOString(),
        messages: compactMessages,
        userText: excerpt(userText, 1200),
        summary: excerpt(summary, 900),
        searchText: excerptPreservingEdges(searchable, MAX_ARCHIVE_EVIDENCE_CHARS),
        nodeIds,
        toolNames,
        estimatedTokens: estimateCanvasAgentProtocolTokens(compactMessages) + compactMessages.length * 6,
    };
}

export function selectRelevantCanvasAgentArchive(archive: CanvasAgentArchivedRound[], query: string, tokenBudget: number, maxRounds = 4) {
    const terms = archiveQueryTerms(query);
    if (!archive.length || !terms.length || tokenBudget <= 0) return [] as CanvasAgentProtocolMessage[];
    const queryIds = query.match(/(?:text|video|image|audio|group)-[A-Za-z0-9_-]{8,}|[A-Za-z0-9_-]{20,}/g) || [];
    const ranked = archive.map(entry => {
        const archivedText = entry.messages.map(archiveMessageText).filter(Boolean).join("\n");
        const searchable = normalizeArchiveText(entry.userText + "\n" + entry.summary + "\n" + entry.searchText + "\n" + archivedText);
        const idMatches = queryIds.filter(id => entry.nodeIds.includes(id)).length;
        const termMatches = terms.filter(term => searchable.includes(term)).length;
        const score = idMatches * 100 + termMatches * 10 + (normalizeArchiveText(query).length >= 4 && normalizeArchiveText(entry.userText).includes(normalizeArchiveText(query)) ? 40 : 0);
        return { entry, score };
    }).filter(item => item.score > 0).sort((left, right) => right.score - left.score || right.entry.archivedAt.localeCompare(left.entry.archivedAt));
    const selected: CanvasAgentProtocolMessage[] = [];
    let usedTokens = 0;
    for (const item of ranked) {
        if (selected.length >= maxRounds) break;
        const evidence = archiveEvidence(item.entry, terms, query);
        if (!evidence) continue;
        const message: CanvasAgentProtocolMessage = {
            role: "user",
            content: "【与本轮问题相关的历史归档 " + item.entry.id + "】\n" + evidence + "\n历史归档只作定位线索；涉及当前节点或任务状态时，复核当前画布和任务工具。当前工具成功结果与结构化制作索引优先复用，不因这条历史提示重复搜索。",
        };
        const cost = estimateProtocolMessageTokens(message) + 6;
        if (usedTokens + cost > tokenBudget) continue;
        selected.push(message);
        usedTokens += cost;
    }
    return selected;
}

export function canvasAgentArchiveRecallQuery(query: string) {
    return excerptPreservingEdges(query.trim(), MAX_ARCHIVE_RECALL_QUERY_CHARS);
}

export async function loadRelevantCanvasAgentArchive(
    query: string,
    tokenBudget: number,
    maxRounds: number,
    searchArchives?: (query: string, maxRounds: number) => Promise<CanvasAgentArchivedRound[]>,
    localArchives: CanvasAgentArchivedRound[] = [],
) {
    if (searchArchives) {
        try {
            const archives = await searchArchives(canvasAgentArchiveRecallQuery(query), maxRounds);
            return { messages: selectRelevantCanvasAgentArchive(archives, query, tokenBudget, maxRounds), searchFailed: false };
        } catch {
            return { messages: selectRelevantCanvasAgentArchive(localArchives, query, tokenBudget, maxRounds), searchFailed: true };
        }
    }
    return { messages: selectRelevantCanvasAgentArchive(localArchives, query, tokenBudget, maxRounds), searchFailed: false };
}

export function buildCanvasAgentBackgroundCheckpointInput(previous: string | undefined, messages: CanvasAgentProtocolMessage[], archive: CanvasAgentArchivedRound[]) {
    let remaining = 12_000;
    const excerptForCheckpoint = (value: string, limit: number) => {
        const text = value.replace(/\s+/g, " ").trim();
        if (text.length <= limit) return text;
        const marker = " …[中段省略]… ";
        const available = Math.max(0, limit - marker.length);
        const head = Math.floor(available * 0.7);
        return text.slice(0, head) + marker + text.slice(-(available - head));
    };
    const entries: Array<{ role: string; content: string }> = [];
    if (previous) {
        const content = "上一版长期检查点：\n" + excerptForCheckpoint(previous, 2400);
        entries.push({ role: "user", content });
        remaining -= content.length;
    }
    for (const message of messages.slice(-12)) {
        if (remaining < 300) break;
        const raw = archiveMessageText(message);
        if (!raw) continue;
        const content = `${message.role}: ${excerptForCheckpoint(raw, Math.min(900, remaining - 24))}`;
        entries.push({ role: "user", content });
        remaining -= content.length;
    }
    for (const item of archive.slice(-2)) {
        if (remaining < 300) break;
        const content = `历史归档 ${item.id}：${excerptForCheckpoint(item.summary + " " + item.messages.map(archiveMessageText).join(" "), Math.min(900, remaining - 24))}`;
        entries.push({ role: "user", content });
        remaining -= content.length;
    }
    entries.push({ role: "user", content: "请把以上历史整理成供后续对话使用的长期检查点，保留用户目标、明确偏好、确认/否决、当前进度和未完成事项。以新事实修正旧检查点，不要臆造任务成功；更早的完整聊天仍保存在可检索归档中。" });
    return entries;
}

export function calibrateCanvasAgentTokenEstimate(calibrationKey: string, input: CanvasAgentInput, actualInputTokens?: number) {
    if (!actualInputTokens || actualInputTokens <= 0) return;
    const base = estimateCanvasAgentInputTokensBase(input);
    if (!base) return;
    const nextFactor = Math.min(4, Math.max(1.08, (actualInputTokens / base) * 1.08));
    calibrationFactors.set(calibrationKey, Math.max(calibrationFactors.get(calibrationKey) || 0, nextFactor));
}

function estimateCanvasAgentProtocolTokens(messages: CanvasAgentProtocolMessage[]) {
    return messages.reduce((total, message) => total + estimateProtocolMessageTokens(message), 0);
}

export async function compactCanvasAgentHistory(input: CompactCanvasAgentHistoryInput) {
    // 只压缩超出近期预算的已完成轮次；最新轮次和其中的工具调用/结果必须原样保留。
    const { fixedMessages, completedRounds, unfinishedRound } = groupProtocolMessages(input.protocolMessages);
    const keptRounds: CanvasAgentProtocolMessage[][] = [];
    const compactedRounds: CanvasAgentProtocolMessage[][] = [];
    let recentTokens = 0;

    for (let index = completedRounds.length - 1; index >= 0; index -= 1) {
        const round = completedRounds[index];
        const roundTokens = estimateCanvasAgentProtocolTokens(round);
        if (!compactedRounds.length && recentTokens + roundTokens <= (input.recentTokenBudget ?? MAX_RECENT_PROTOCOL_TOKENS)) {
            keptRounds.unshift(round);
            recentTokens += roundTokens;
        } else {
            compactedRounds.unshift(round);
        }
    }

    if (input.force && !compactedRounds.length && keptRounds.length) compactedRounds.push(keptRounds.shift()!);
    const compactCurrentRound = input.force
        && !compactedRounds.length
        && unfinishedRound.length > 0
        && (input.forceCurrentRound || estimateCanvasAgentProtocolTokens(unfinishedRound) > (input.recentTokenBudget ?? MAX_RECENT_PROTOCOL_TOKENS))
        && hasOnlySettledToolCalls(unfinishedRound);
    const messagesToCompact = [...compactedRounds.flat(), ...(compactCurrentRound ? unfinishedRound : [])];
    if (!messagesToCompact.length) {
        const boundedArchive = boundCanvasAgentArchive(input.protocolArchive || []);
        return {
            compacted: false,
            contextCheckpoint: input.contextCheckpoint,
            protocolMessages: input.protocolMessages,
            protocolArchive: boundedArchive.length ? boundedArchive : undefined,
        };
    }

    let checkpoint = await input.createCheckpoint(input.contextCheckpoint, messagesToCompact);
    if (!checkpoint.trim()) checkpoint = await input.createCheckpoint(input.contextCheckpoint, messagesToCompact);
    if (!checkpoint.trim()) {
        const boundedArchive = boundCanvasAgentArchive(input.protocolArchive || []);
        return {
            compacted: false,
            contextCheckpoint: input.contextCheckpoint,
            protocolMessages: input.protocolMessages,
            protocolArchive: boundedArchive.length ? boundedArchive : undefined,
        };
    }
    const archiveMessages = messagesToCompact.map(sanitizeArchivedMessage);
    const archiveEntriesToStore = splitArchivedRounds(compactedRounds, compactCurrentRound ? unfinishedRound : [], archiveMessages);
    const compactedCurrentRound = compactCurrentRound
        ? [{ role: "user" as const, content: "【本轮原始内容已保存在会话历史归档】\n以下为本轮自动整理摘要，请按用户原始目标继续；需要精确细节时依据当前画布或相关历史归档重新读取。\n" + truncateToEstimatedTokens(checkpoint.trim(), Math.min(6000, input.currentRoundSummaryTokenBudget ?? input.recentTokenBudget ?? MAX_RECENT_PROTOCOL_TOKENS)) }]
        : [];
    return {
        compacted: true,
        contextCheckpoint: truncateToEstimatedTokens(checkpoint.trim(), Math.min(MAX_COMPACTED_CONTEXT_TOKENS, input.checkpointTokenBudget ?? MAX_COMPACTED_CONTEXT_TOKENS)),
        protocolMessages: [...fixedMessages, ...keptRounds.flat(), ...(compactCurrentRound ? compactedCurrentRound : unfinishedRound)],
        archiveEntriesToStore,
        protocolArchive: boundCanvasAgentArchive([...(input.protocolArchive || []), ...archiveEntriesToStore]),
    };
}

/**
 * 将旧归档折叠成一条滚动摘要，避免历史会话把整个画布 JSON 越存越大。
 * 这不是删除历史：摘要仍保留用户线索、节点 ID、工具名和可检索文本，近期归档继续保留原有证据。
 */
export function boundCanvasAgentArchive(archive: CanvasAgentArchivedRound[]) {
    if (!archive.length) return [] as CanvasAgentArchivedRound[];
    const chronological = [...archive].sort((left, right) => left.archivedAt.localeCompare(right.archivedAt));
    // MySQL 已保留所有证据；画布仅需近期指针，不再本地合并/复制历史内容。
    if (chronological.some((entry) => entry.storage === "mysql")) return chronological.slice(-MAX_HOT_ARCHIVE_ROUNDS);
    const hot: CanvasAgentArchivedRound[] = [];
    let hotChars = 0;
    for (let index = chronological.length - 1; index >= 0; index -= 1) {
        const entry = chronological[index];
        const chars = archiveEntryChars(entry);
        if (hot.length >= MAX_HOT_ARCHIVE_ROUNDS || hotChars + chars > MAX_ARCHIVE_TOTAL_CHARS) break;
        hot.unshift(entry);
        hotChars += chars;
    }
    const cold = chronological.slice(0, Math.max(0, chronological.length - hot.length));
    if (!cold.length) return hot;
    const coldEntry = mergeColdArchiveEntries(cold);
    return [coldEntry, ...hot.filter((entry) => entry.id !== coldEntry.id)];
}

function archiveEntryChars(entry: CanvasAgentArchivedRound) {
    return entry.userText.length + entry.summary.length + entry.searchText.length + entry.messages.reduce((total, message) => total + archiveMessageText(message).length, 0);
}

function mergeColdArchiveEntries(entries: CanvasAgentArchivedRound[]): CanvasAgentArchivedRound {
    const summaries = entries.map((entry) => `${entry.archivedAt} ${entry.summary || entry.userText}`).filter(Boolean).join("\n");
    const searchText = entries.flatMap((entry) => [entry.userText, entry.summary, entry.searchText]).filter(Boolean).join("\n");
    const nodeIds = [...new Set(entries.flatMap((entry) => entry.nodeIds))].slice(-80);
    const toolNames = [...new Set(entries.flatMap((entry) => entry.toolNames))].slice(-40);
    const summary = excerptPreservingEdges(summaries, MAX_COLD_ARCHIVE_SUMMARY_CHARS);
    return {
        id: "archive-cold-rollup",
        archivedAt: entries.at(-1)?.archivedAt || new Date().toISOString(),
        messages: [{ role: "user", content: "【更早历史滚动摘要】\n" + summary }],
        userText: excerptPreservingEdges(entries.map((entry) => entry.userText).filter(Boolean).join("\n"), 4_000),
        summary,
        searchText: excerptPreservingEdges(searchText, MAX_COLD_ARCHIVE_SUMMARY_CHARS),
        nodeIds,
        toolNames,
        estimatedTokens: Math.ceil((summary.length + nodeIds.join(" ").length + toolNames.join(" ").length) / 3),
    };
}

function splitArchivedRounds(compactedRounds: CanvasAgentProtocolMessage[][], currentRound: CanvasAgentProtocolMessage[], allMessages: CanvasAgentProtocolMessage[]) {
    const rounds = [...compactedRounds];
    if (currentRound.length) rounds.push(currentRound);
    let offset = 0;
    return rounds.map(round => {
        const sanitized = allMessages.slice(offset, offset + round.length);
        offset += round.length;
        return buildCanvasAgentArchiveEntry(sanitized, "archive-" + Date.now() + "-" + (++archiveSequence));
    });
}

function sanitizeArchivedMessage(message: CanvasAgentProtocolMessage): CanvasAgentProtocolMessage {
    if ((message.role === "user" || message.role === "system") && Array.isArray(message.content)) {
        const text = message.content.filter(part => part.type === "text").map(part => part.text).join("\n").trim();
        const imageCount = message.content.filter(part => part.type === "image_url").length;
        return { role: message.role, content: [text, imageCount ? `[历史图片像素未归档，共 ${imageCount} 张]` : ""].filter(Boolean).join("\n") };
    }
    return message;
}

function hasOnlySettledToolCalls(round: CanvasAgentProtocolMessage[]) {
    const resolvedIds = new Set(round.flatMap(message => message.role === "tool" ? [message.toolCallId] : []));
    return round.every(message => message.role !== "assistant" || (message.toolCalls || []).every(call => resolvedIds.has(call.id)));
}

export function serializeCanvasAgentMessagesForCheckpoint(messages: CanvasAgentProtocolMessage[]) {
    return messages.map((message) => {
        if (message.role === "assistant") {
            return {
                role: message.role,
                content: message.content || "",
                toolCalls: message.toolCalls?.map((call) => ({ name: call.name, arguments: call.arguments })),
            };
        }
        if (message.role === "tool") return { role: message.role, name: message.name, content: message.content };
        return { role: message.role, content: textContent(message.content) };
    });
}

function estimateCanvasAgentInputTokensBase(input: CanvasAgentInput) {
    return estimateTextTokens(input.systemPrompt)
        + estimateTextTokens(JSON.stringify(input.tools))
        + estimateCanvasAgentProtocolTokens(input.messages)
        + input.messages.length * 6
        + input.tools.length * 10;
}

function estimateProtocolMessageTokens(message: CanvasAgentProtocolMessage) {
    if (message.role === "assistant") {
        if (message.responseItems?.length) return estimateTextTokens(JSON.stringify(message.responseItems)) + 8;
        return estimateTextTokens(message.content || "")
            + estimateTextTokens(message.reasoningContent || "")
            + estimateTextTokens(JSON.stringify(message.toolCalls || []))
            + 8;
    }
    if (message.role === "tool") return estimateTextTokens(message.name) + estimateTextTokens(message.content) + 8;
    return estimateTextTokens(textContent(message.content)) + (typeof message.content === "string" ? 8 : message.content.filter((part) => part.type === "image_url").length * 1024 + 8);
}

function estimateTextTokens(value: string) {
    return value ? Math.ceil(encoder.encode(value).length / 3) : 0;
}

function archiveMessageText(message: CanvasAgentProtocolMessage) {
    if (message.role === "tool") return message.name + "\n" + message.content;
    if (message.role === "assistant") return [message.content, message.reasoningContent, JSON.stringify(message.toolCalls || []), JSON.stringify(message.responseItems || [])].filter(Boolean).join("\n");
    return textContent(message.content);
}

function compactArchiveEvidence(messages: CanvasAgentProtocolMessage[]): CanvasAgentProtocolMessage[] {
    let remaining = MAX_ARCHIVE_EVIDENCE_CHARS;
    const lines: string[] = [];
    for (const message of messages) {
        if (remaining < 100) break;
        const raw = archiveMessageText(message).trim();
        if (!raw) continue;
        const prefix = message.role === "user" ? "用户：" : message.role === "tool" ? `工具 ${message.name}：` : "Agent：";
        const allowance = Math.min(message.role === "user" ? 1500 : 900, remaining - prefix.length);
        if (allowance < 80) break;
        const line = prefix + excerptPreservingEdges(raw, allowance);
        lines.push(line);
        remaining -= line.length;
    }
    return lines.length ? [{ role: "user", content: lines.join("\n") }] : [];
}

function excerptPreservingEdges(value: string, max: number) {
    if (value.length <= max) return value;
    const marker = " …[中间内容省略]… ";
    const available = Math.max(0, max - marker.length);
    const head = Math.ceil(available * 0.72);
    return value.slice(0, head) + marker + value.slice(-Math.max(0, available - head));
}

function archiveQueryTerms(value: string) {
    const normalized = normalizeArchiveText(value);
    const terms = normalized.match(/[\p{Script=Han}]{2,}|[a-z0-9_-]{3,}/gu) || [];
    const expanded = new Set<string>();
    for (const term of terms) {
        expanded.add(term);
        if (/^[\p{Script=Han}]+$/u.test(term) && term.length <= 10) {
            for (let index = 0; index < term.length - 1; index += 1) expanded.add(term.slice(index, index + 2));
        }
    }
    return [...expanded].filter(term => term.length >= 2 && !ARCHIVE_STOP_WORDS.has(term)).slice(0, 24);
}

function normalizeArchiveText(value: string) {
    return value.toLocaleLowerCase().replace(/[\s\p{P}\p{S}]+/gu, "");
}

function archiveEvidence(entry: CanvasAgentArchivedRound, terms: string[], query: string) {
    const chunks = entry.messages.map(archiveMessageText).filter(Boolean);
    const matches: string[] = [];
    const seen = new Set<string>();
    const normalizedQuery = normalizeArchiveText(query);
    const priorityTerms = [...terms].sort((left, right) => right.length - left.length).slice(0, 8);
    for (const chunk of chunks) {
        const normalized = normalizeArchiveText(chunk);
        if (normalizedQuery.length >= 4 && normalized.includes(normalizedQuery)) {
            const line = excerpt(chunk, 520);
            if (!seen.has(line)) { matches.push(line); seen.add(line); }
        }
        for (const term of priorityTerms) {
            const index = normalized.indexOf(term);
            if (index < 0) continue;
            const line = excerpt(chunk.slice(Math.max(0, index - 180), Math.min(chunk.length, index + 420)), 620);
            if (!seen.has(line)) { matches.push(line); seen.add(line); }
            if (matches.length >= 4) break;
        }
        if (matches.length >= 4) break;
    }
    return excerpt([entry.summary, ...matches].filter(Boolean).join("\n"), 2200);
}

function excerpt(value: string, max: number) {
    const normalized = value.replace(/\s+/g, " ").trim();
    return normalized.length <= max ? normalized : normalized.slice(0, max) + "…";
}

const ARCHIVE_STOP_WORDS = new Set(["这个", "那个", "怎么", "如何", "现在", "继续", "处理", "上次", "历史", "内容", "看看", "帮我", "可以"]);

function textContent(content: Extract<CanvasAgentProtocolMessage, { role: "user" | "system" }>["content"]) {
    if (typeof content === "string") return content;
    return content.map((part) => part.type === "text" ? part.text : "[媒体引用]").join("\n");
}

function groupProtocolMessages(messages: CanvasAgentProtocolMessage[]) {
    const fixedMessages: CanvasAgentProtocolMessage[] = [];
    const rounds: CanvasAgentProtocolMessage[][] = [];
    let current: CanvasAgentProtocolMessage[] = [];

    messages.forEach((message) => {
        if (isRealUserMessage(message)) {
            if (current.length) rounds.push(current);
            current = [message];
        } else if (current.length) {
            current.push(message);
        } else {
            fixedMessages.push(message);
        }
    });
    if (current.length) rounds.push(current);

    const completedRounds: CanvasAgentProtocolMessage[][] = [];
    let unfinishedRound: CanvasAgentProtocolMessage[] = [];
    rounds.forEach((round, index) => {
        const completed = round.some((message, messageIndex) => message.role === "assistant" && !message.toolCalls?.length && !isFollowedByToolFallback(round, messageIndex));
        if (completed || index < rounds.length - 1) completedRounds.push(round);
        else unfinishedRound = round;
    });
    return { fixedMessages, completedRounds, unfinishedRound };
}

function isRealUserMessage(message: CanvasAgentProtocolMessage) {
    // 工具失败后的用户角色回退消息仍属于原工具轮次，不能误切成新的用户任务。
    return message.role === "user" && !textContent(message.content).startsWith("工具执行结果（只可依据这些真实结果继续）：");
}

function isFollowedByToolFallback(round: CanvasAgentProtocolMessage[], index: number) {
    const next = round[index + 1];
    return next?.role === "user" && textContent(next.content).startsWith("工具执行结果（只可依据这些真实结果继续）：");
}

function truncateToEstimatedTokens(value: string, maxTokens: number) {
    if (estimateTextTokens(value) <= maxTokens) return value;
    let low = 0;
    let high = value.length;
    while (low < high) {
        const middle = Math.ceil((low + high) / 2);
        if (estimateTextTokens(value.slice(0, middle)) <= maxTokens) low = middle;
        else high = middle - 1;
    }
    return value.slice(0, low).replace(/[\uD800-\uDBFF]$/, "");
}
