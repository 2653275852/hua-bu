import type { CanvasAssistantMessage, CanvasAssistantSession, CanvasAgentProtocolMessage } from "../types";

/** Repairs legacy chat sessions before they are reused by the current Agent protocol. */
export function normalizeCanvasAgentSessions(value: unknown, imported = false): CanvasAssistantSession[] {
    if (!Array.isArray(value)) return [];
    return value.filter(isRecord).map((raw) => {
        const messages = Array.isArray(raw.messages) ? raw.messages.filter(isRecord) as unknown as CanvasAssistantMessage[] : [];
        const protocolIsValid = Array.isArray(raw.protocolMessages) && raw.protocolMessages.length > 0 && hasSettledProtocol(raw.protocolMessages);
        const protocolMessages = protocolIsValid
            ? raw.protocolMessages as CanvasAgentProtocolMessage[]
            : visibleMessagesToProtocol(messages);
        const protocolArchive = Array.isArray(raw.protocolArchive)
            ? raw.protocolArchive.filter((entry) => isRecord(entry) && Array.isArray(entry.messages)
                && entry.storage !== "mysql" && entry.messages.length > 0)
            : [];
        return {
            ...raw,
            id: typeof raw.id === "string" && raw.id ? raw.id : createLegacySessionId(),
            title: typeof raw.title === "string" && raw.title ? raw.title : "导入的旧会话",
            provider: raw.provider === "dsh" || raw.provider === "codex" || raw.provider === "api" ? raw.provider : "api",
            messages,
            protocolMessages,
            protocolArchive: imported ? protocolArchive : Array.isArray(raw.protocolArchive) ? raw.protocolArchive : undefined,
            contextCheckpoint: protocolIsValid && typeof raw.contextCheckpoint === "string" ? raw.contextCheckpoint : undefined,
            agentState: isRecord(raw.agentState) ? raw.agentState : { phase: "intake", approvedNodeIds: [], referenceNodeIds: [], pendingTaskIds: [], completedTaskIds: [] },
            createdAt: typeof raw.createdAt === "string" ? raw.createdAt : new Date().toISOString(),
            updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : new Date().toISOString(),
            localAgentThreadId: imported ? undefined : raw.localAgentThreadId,
            localAgentServiceId: imported ? undefined : raw.localAgentServiceId,
        } as CanvasAssistantSession;
    });
}

function hasSettledProtocol(messages: unknown[]): messages is CanvasAgentProtocolMessage[] {
    const calls = new Map<string, string>();
    const results = new Set<string>();
    for (const item of messages) {
        if (!isRecord(item) || !["user", "assistant", "tool", "system"].includes(String(item.role))) return false;
        if (item.role === "assistant" && item.toolCalls !== undefined) {
            if (!Array.isArray(item.toolCalls)) return false;
            for (const call of item.toolCalls) {
                if (!isRecord(call) || typeof call.id !== "string" || !call.id || typeof call.name !== "string" || !call.name
                    || !isRecord(call.arguments) || calls.has(call.id)) return false;
                calls.set(call.id, call.name);
            }
        }
        if (item.role === "tool") {
            if (typeof item.toolCallId !== "string" || !item.toolCallId || typeof item.name !== "string" || !item.name
                || typeof item.content !== "string" || calls.get(item.toolCallId) !== item.name || results.has(item.toolCallId)) return false;
            results.add(item.toolCallId);
        }
    }
    return [...calls.keys()].every((id) => results.has(id));
}

function visibleMessagesToProtocol(messages: CanvasAssistantMessage[]): CanvasAgentProtocolMessage[] {
    return messages
        .filter((message) => (message.role === "user" || message.role === "assistant") && message.status !== "error" && typeof message.text === "string" && message.text.trim())
        .slice(-12)
        .map((message) => ({ role: message.role, content: message.text }));
}

function isRecord(value: unknown): value is Record<string, any> {
    return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function createLegacySessionId() {
    return "legacy-session-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8);
}
