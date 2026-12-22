import { useEffect, useMemo, useRef } from "react";
import type {
    CanvasAgentConfig,
    CanvasAgentSkillSelection,
    CanvasAssistantSession,
} from "../types";

export type CanvasAgentMode = Exclude<NonNullable<CanvasAgentConfig["mode"]>, "codex">;

export type CanvasAgentComposerDraft = {
    prompt: string;
    references: string[];
    skills: CanvasAgentSkillSelection[];
};

export function normalizeCanvasAgentMode(mode: CanvasAgentConfig["mode"]): CanvasAgentMode {
    return mode === "codex" ? "dsh" : mode || "api";
}

export function selectCanvasAgentSessions(
    sessions: CanvasAssistantSession[],
    mode: CanvasAgentMode,
    rememberedSessionId: string | null,
    activeSessionId: string | null,
) {
    const visibleSessions = sessions.filter((session) => (session.provider || "api") === mode);
    const preferredId = rememberedSessionId || activeSessionId;
    const resolvedActiveSessionId = visibleSessions.find((session) => session.id === preferredId)?.id
        || visibleSessions[0]?.id
        || null;
    return { visibleSessions, resolvedActiveSessionId };
}

export function createCanvasAgentSessionMemory() {
    const lastSessionIds: Partial<Record<CanvasAgentMode, string>> = {};
    const drafts: Partial<Record<CanvasAgentMode, CanvasAgentComposerDraft>> = {};
    return {
        resolve(sessions: CanvasAssistantSession[], mode: CanvasAgentMode, activeSessionId: string | null) {
            return selectCanvasAgentSessions(sessions, mode, lastSessionIds[mode] || null, activeSessionId);
        },
        remember(mode: CanvasAgentMode, sessionId: string) {
            lastSessionIds[mode] = sessionId;
        },
        saveDraft(mode: CanvasAgentMode, draft: CanvasAgentComposerDraft) {
            drafts[mode] = draft;
        },
        readDraft(mode: CanvasAgentMode) {
            return drafts[mode];
        },
    };
}

export function useCanvasAgentSessionState(input: {
    mode: CanvasAgentMode;
    sessions: CanvasAssistantSession[];
    activeSessionId: string | null;
    initialSession: CanvasAssistantSession;
}) {
    const memory = useRef(createCanvasAgentSessionMemory()).current;
    const safeSessions = useMemo(
        () => input.sessions.length ? input.sessions : [input.initialSession],
        [input.initialSession, input.sessions],
    );
    const selection = memory.resolve(safeSessions, input.mode, input.activeSessionId);
    const sessionsRef = useRef<CanvasAssistantSession[]>(safeSessions);
    const activeSessionIdRef = useRef<string | null>(selection.resolvedActiveSessionId);

    useEffect(() => {
        sessionsRef.current = safeSessions;
        activeSessionIdRef.current = selection.resolvedActiveSessionId;
    }, [selection.resolvedActiveSessionId, safeSessions]);

    const rememberSession = (mode: CanvasAgentMode, sessionId: string) => {
        memory.remember(mode, sessionId);
    };
    const saveDraft = (mode: CanvasAgentMode, draft: CanvasAgentComposerDraft) => {
        memory.saveDraft(mode, draft);
    };
    const readDraft = (mode: CanvasAgentMode) => memory.readDraft(mode);
    const updateSnapshot = (sessions: CanvasAssistantSession[], activeSessionId: string | null) => {
        sessionsRef.current = sessions;
        activeSessionIdRef.current = activeSessionId;
        const selected = sessions.find((session) => session.id === activeSessionId);
        if (selected) rememberSession(normalizeCanvasAgentMode(selected.provider), selected.id);
    };

    return {
        ...selection,
        safeSessions,
        sessionsRef,
        activeSessionIdRef,
        rememberSession,
        saveDraft,
        readDraft,
        updateSnapshot,
    };
}
