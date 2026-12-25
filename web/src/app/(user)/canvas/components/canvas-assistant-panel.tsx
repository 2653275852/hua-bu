"use client";

/** 管理画布 Agent 的会话、引用、消息发送/补充、续作交接、本地授权和面板界面。 */

import { type CSSProperties, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { History, Bot, Check, ChevronDown, Clapperboard, Cloud, Copy, Cpu, Group, Image as ImageIcon, Music2, PanelRightClose, Pencil, Plus, RotateCcw, Settings2, Sparkles, Trash2, Type, Video, X } from "lucide-react";
import { App, AutoComplete, Button, Dropdown, InputNumber, Modal, Segmented, Select, Switch, Tooltip, type MenuProps } from "antd";
import { motion } from "motion/react";
import { nanoid } from "nanoid";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";

import { CanvasAgentActivityCard } from "./canvas-agent-activity-card";
import { ModelPicker } from "@/components/model-picker";
import { useCopyText } from "@/hooks/use-copy-text";
import { canvasAgentBudget, canvasAgentBudgetKey, withCanvasAgentContextWindow } from "@/lib/canvas-agent-budget";
import { fetchCanvasAgentModelContextWindow } from "@/services/api/canvas-agent-context-window";
import { canFallbackToLocalCanvasAgentArchive, saveCanvasAgentArchives, searchCanvasAgentArchives } from "@/services/api/canvas-agent-archives";
import { boundCanvasAgentToolResults, enqueueCanvasAgentTraceWrite, saveCanvasAgentModelCallTrace, saveCanvasAgentTurnTrace, type CanvasAgentModelCallTrace } from "@/services/api/canvas-agent-traces";
import { requestCanvasAgentCheckpoint } from "@/services/api/canvas-agent";
import { canvasThemes } from "@/lib/canvas-theme";
import { cn } from "@/lib/utils";
import { fetchSystemAgentSkillFile } from "@/services/api/agent-skills";
import type { AdminPublicSettings } from "@/services/api/admin";
import { boundCanvasAgentLocalArchiveStaging, buildCanvasAgentBackgroundCheckpointInput } from "../agent/canvas-agent-memory";
import { apiGet } from "@/services/api/request";
import { imageToDataUrl } from "@/services/image-storage";
import { useAssetStore } from "@/stores/use-asset-store";
import { useAgentSkillStore } from "@/stores/use-agent-skill-store";
import { getEffectiveConfig, useConfigStore, useEffectiveConfig } from "@/stores/use-config-store";
import { useUserStore } from "@/stores/use-user-store";
import { useThemeStore } from "@/stores/use-theme-store";
import { newWorkflow, type SceneId } from "../agent/scenes/workflow";
import { CanvasSceneWorkflow } from "./canvas-scene-workflow";
import { createCanvasAgentState, runCanvasAgent, supportsCanvasAgentImageInput } from "../agent/canvas-agent-runtime";
import { bindCanvasAgentActionToReferences } from "../agent/canvas-agent-reference-guard";
import { useLocalAgent } from "../agent/use-local-agent";
import { requestedCanvasAgentSkills } from "../agent/canvas-agent-harness-prompt";
import { createCanvasAgentSkillLibrary } from "../agent/canvas-agent-skill-library";
import { loadCanvasAgentSkills } from "../agent/canvas-agent-skill-provider";
import { normalizeCanvasAgentMode, useCanvasAgentSessionState } from "../agent/use-canvas-agent-session";
import { useCanvasAgentApproval } from "../agent/use-canvas-agent-approval";
import { agentContinuationRequest, compactContinuationContext, continuationAutoStartKey, continuationDocuments, continuationNodeClosure, suggestedContinuationNodes, type CanvasContinuationRequest, type CanvasContinuationResult } from "../agent/canvas-agent-continuation";
import type { CanvasAgentContext } from "../agent/canvas-agent-context";
import type { CanvasAgentAction, CanvasAgentToolResult } from "../agent/canvas-agent-tools";
import {
    MAX_CANVAS_AGENT_SKILLS,
    CanvasNodeType,
    type CanvasAgentConfig,
    type CanvasAgentSkillSelection,
    type CanvasAgentState,
    type CanvasAssistantMessage,
    type CanvasAssistantReference,
    type CanvasAssistantSession,
    type CanvasNodeData,
} from "../types";
import { isCanvasImageNodeType } from "../utils/canvas-panorama";
import { AGENT_PANEL_MIN_WIDTH } from "../utils/canvas-panel-layout";
import { useCanvasPanelResize } from "../utils/use-canvas-panel-resize";
import { assistantReferenceContentFromNode, buildAllCanvasResourceReferences, type CanvasResourceReference } from "../utils/canvas-resource-references";
import { ASSISTANT_DOCUMENT_ACCEPT, readAssistantDocument } from "../utils/assistant-document";
import { assistantToPromptReference, CanvasAssistantComposer } from "./canvas-assistant-composer";
import { CanvasLocalAgentConnectView } from "./canvas-local-agent-connect-view";
import { CanvasPromptChipInput } from "./canvas-prompt-chip-input";

const PANEL_MOTION_MS = 500;
const PANEL_MOTION_SECONDS = PANEL_MOTION_MS / 1000;
const ASSISTANT_NODE_TYPE_META = {
    [CanvasNodeType.Image]: { Icon: ImageIcon, label: "图片" },
    [CanvasNodeType.Panorama]: { Icon: ImageIcon, label: "全景图" },
    [CanvasNodeType.Video]: { Icon: Video, label: "视频" },
    [CanvasNodeType.Audio]: { Icon: Music2, label: "音频" },
    [CanvasNodeType.Text]: { Icon: Type, label: "文本" },
    [CanvasNodeType.Config]: { Icon: Settings2, label: "生成配置" },
    [CanvasNodeType.Director]: { Icon: Clapperboard, label: "导演台" },
    [CanvasNodeType.Composition]: { Icon: Clapperboard, label: "成片合成" },
    [CanvasNodeType.Group]: { Icon: Group, label: "组" },
};
const UNKNOWN_ASSISTANT_NODE_TYPE_META = { Icon: Type, label: "画布" };
const ASSISTANT_NODE_STATUS_COLOR: Record<string, string> = {
    success: "#22c55e",
    loading: "#f59e0b",
    error: "#ef4444",
};

type CanvasAssistantPanelProps = {
    canvasId: string;
    nodes: CanvasNodeData[];
    selectedNodeIds: Set<string>;
    referenceNodeClick: { nodeId: string | null; version: number };
    sessions: CanvasAssistantSession[];
    activeSessionId: string | null;
    agentConfig: CanvasAgentConfig;
    width: number;
    maxWidth: number;
    onWidthChange: (width: number) => void;
    onFocusNode: (nodeId: string) => void;
    onSessionsChange: (sessions: CanvasAssistantSession[], activeSessionId: string | null) => void;
    onAgentConfigChange: (patch: Partial<CanvasAgentConfig>) => void;
    onPasteImage: (file: File) => void;
    onOpenUpload: () => void;
    onOpenAssets: () => void;
    getAgentContext: (state: CanvasAgentState) => CanvasAgentContext;
    onExecuteAction: (action: CanvasAgentAction, messageReferenceNodeIds: string[]) => Promise<CanvasAgentToolResult>;
    onCollapseStart: () => void;
    onCollapse: () => void;
    onContinueWork: (input: CanvasContinuationRequest) => Promise<CanvasContinuationResult | void>;
    onOpenContinuation: (canvasId: string, sessions: CanvasAssistantSession[]) => Promise<void>;
    onClaimContinuation: (sessionId: string, requestId: string) => Promise<boolean>;
    onCancelContinuation: (canvasId: string) => Promise<void>;
    initialRequest?: { prompt: string; references: CanvasAssistantReference[]; skills: CanvasAgentSkillSelection[] } | null;
    onInitialRequestConsumed?: () => void;
};

type PendingDeleteConfirmation = {
    title: string;
    resolve: (confirmed: boolean) => void;
};

type PanelCardAction = { label: string; onClick: () => void | Promise<void>; danger?: boolean };

export function CanvasAssistantPanel({
    canvasId,
    nodes,
    selectedNodeIds,
    referenceNodeClick,
    sessions,
    activeSessionId,
    agentConfig,
    width,
    onWidthChange,
    maxWidth,
    onFocusNode,
    onSessionsChange,
    onAgentConfigChange,
    onPasteImage,
    onOpenUpload,
    onOpenAssets,
    getAgentContext,
    onExecuteAction,
    onCollapseStart,
    onCollapse,
    onContinueWork,
    onOpenContinuation,
    onClaimContinuation,
    onCancelContinuation,
    initialRequest,
    onInitialRequestConsumed,
}: CanvasAssistantPanelProps) {
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const effectiveConfig = useEffectiveConfig();
    const isAiConfigReady = useConfigStore((state) => state.isAiConfigReady);
    // 旧的 codex 配置继续映射到 DSH Runtime，网页版容量探测仅在 api 模式执行。
    const mode = normalizeCanvasAgentMode(agentConfig.mode);
    const budgetModel = agentConfig.textModel && effectiveConfig.textModels.includes(agentConfig.textModel) ? agentConfig.textModel : effectiveConfig.textModel || effectiveConfig.model;
    const preferredBudgetChannel = agentConfig.textModel === budgetModel ? agentConfig.textChannelId : effectiveConfig.textChannelId;
    const budgetChannel = effectiveConfig.publicChannels.find((channel) => channel.id === preferredBudgetChannel && channel.models?.includes(budgetModel))?.id || effectiveConfig.publicChannels.find((channel) => channel.models?.includes(budgetModel))?.id || effectiveConfig.textChannelId;
    const budgetConfig = { ...effectiveConfig, model: budgetModel, textModel: budgetModel, textChannelId: budgetChannel, activeChannelId: budgetChannel || effectiveConfig.activeChannelId };
    const budgetKey = canvasAgentBudgetKey(budgetConfig);
    const selectedBudget = { maxTokens: effectiveConfig.agentModelBudgets?.[budgetKey]?.maxTokens ?? 32768 };
    const [detectedBudget, setDetectedBudget] = useState<{ key: string; contextWindow?: number; loading: boolean }>({ key: "", loading: false });
    const [budgetDraft, setBudgetDraft] = useState<{ key: string; maxTokens: number | null } | null>(null);
    const displayedBudget = budgetDraft?.key === budgetKey ? budgetDraft : selectedBudget;
    const detectedContextWindow = detectedBudget.key === budgetKey ? detectedBudget.contextWindow : undefined;
    const serviceContextLoading = detectedBudget.key === budgetKey && detectedBudget.loading;
    const serviceContextAvailable = detectedBudget.key === budgetKey && detectedBudget.contextWindow !== undefined;
    let appliedBudget: ReturnType<typeof canvasAgentBudget> | undefined;
    try {
        appliedBudget = canvasAgentBudget(budgetConfig, undefined, detectedContextWindow);
    } catch {
        appliedBudget = undefined;
    }
    useEffect(() => {
        if (mode !== "api") return;
        let active = true;
        setDetectedBudget({ key: budgetKey, loading: true });
        void fetchCanvasAgentModelContextWindow(budgetConfig)
            .then((contextWindow) => {
                if (!active) return;
                setDetectedBudget({ key: budgetKey, contextWindow, loading: false });
            })
            .catch(() => { if (active) setDetectedBudget({ key: budgetKey, loading: false }); });
        return () => { active = false; };
    }, [budgetKey, mode]);
    const draftBudget = (field: "maxTokens", value: number | null) => setBudgetDraft({ key: budgetKey, maxTokens: field === "maxTokens" ? value : displayedBudget.maxTokens ?? 32768 });
    const changeBudget = (field: "maxTokens", value: number | null) => {
        if (value === null) { setBudgetDraft(null); return; }
        const map = useConfigStore.getState().config.agentModelBudgets || {};
        const next = { ...map, [budgetKey]: { ...selectedBudget, [field]: value } };
        try { canvasAgentBudget({ ...budgetConfig, agentModelBudgets: next }, undefined, detectedContextWindow); useConfigStore.getState().updateConfig("agentModelBudgets", next); }
        catch (error) { void appMessage.error(error instanceof Error ? error.message : "预算配置无效"); }
        finally { setBudgetDraft(null); }
    };

    const cleanupImages = useAssetStore((state) => state.cleanupImages);
    const { message: appMessage } = App.useApp();
    const localRuntime = mode === "dsh" ? "dsh" : "codex";
    const localRuntimeName = localRuntime === "dsh" ? "DeepSeek Harness" : "Codex";
    const abortRef = useRef<AbortController | null>(null);
    const runningSessionRef = useRef<string | null>(null);
    const supplementalInputsRef = useRef<Array<{ id: string; text: string; references: CanvasAssistantReference[] }>>([]);
    const consumedInitialRequestRef = useRef<typeof initialRequest>(null);
    const pendingCanvasHandoffRef = useRef<CanvasContinuationResult | null>(null);
    const continuationToolRef = useRef<Promise<CanvasAgentToolResult> | null>(null);
    const autoContinuationAttemptRef = useRef<string | null>(null);
    const continuationActionsRef = useRef({ nodes, onContinueWork, onOpenContinuation, onClaimContinuation, onCancelContinuation });
    continuationActionsRef.current = { nodes, onContinueWork, onOpenContinuation, onClaimContinuation, onCancelContinuation };
    const pendingDeleteRef = useRef<PendingDeleteConfirmation | null>(null);
    const messageListRef = useRef<HTMLDivElement>(null);
    const documentInputRef = useRef<HTMLInputElement>(null);
    const consumedReferenceNodeClickVersionRef = useRef(0);
    const [view, setView] = useState<"chat" | "history" | "connect">("chat");
    const [prompt, setPrompt] = useState("");
    const [continuousProduction, setContinuousProduction] = useState(false);
    const [isRunning, setIsRunning] = useState(false);
    const [continuationOpen, setContinuationOpen] = useState(false);
    const [continuationBusy, setContinuationBusy] = useState(false);
    const [continuationGoal, setContinuationGoal] = useState("");
    const [continuationNewCanvas, setContinuationNewCanvas] = useState(false);
    const [continuationIds, setContinuationIds] = useState<string[]>([]);
    const [continuationDocs, setContinuationDocs] = useState<CanvasNodeData[]>([]);
    const [checkedChatIds, setCheckedChatIds] = useState<string[]>([]);
    const [deleteChatIds, setDeleteChatIds] = useState<string[]>([]);
    const [settingsOpen, setSettingsOpen] = useState(false);
    const [closing, setClosing] = useState(false);
    const [composerReferenceIds, setComposerReferenceIds] = useState<string[]>([]);
    const [composerDocuments, setComposerDocuments] = useState<CanvasAssistantReference[]>([]);
    const [selectedSkills, setSelectedSkills] = useState<CanvasAgentSkillSelection[]>([]);
    const [removedReferenceIds, setRemovedReferenceIds] = useState<Set<string>>(new Set());
    const [pendingDelete, setPendingDelete] = useState<PendingDeleteConfirmation | null>(null);
    const [initialSession] = useState(() => createSession(mode, agentConfig.sceneId));
    const localAgentApproval = useCanvasAgentApproval({
        runtimeName: localRuntimeName,
        notify: (type, text) => type === "info" ? appMessage.info(text) : appMessage.warning(text),
    });
    // 会话 ID 与输入草稿按 Runtime 隔离，SDK thread 不会因切换模式而串用。
    const agentSession = useCanvasAgentSessionState({ mode, sessions, activeSessionId, initialSession });
    const { visibleSessions, resolvedActiveSessionId, sessionsRef, activeSessionIdRef } = agentSession;

    useEffect(
        () => () => {
            abortRef.current?.abort();
            pendingDeleteRef.current?.resolve(false);
            pendingDeleteRef.current = null;
        },
        [],
    );

    const activeSession = visibleSessions.find((session) => session.id === resolvedActiveSessionId) || visibleSessions[0] || null;
    useEffect(() => {
        if (activeSession?.continuation && activeSession.messages.length === 1) {
            setPrompt("请按续做交接节点 " + activeSession.continuation.handoffNodeId + " 接着完成：\n" + activeSession.continuation.goal);
            setSelectedSkills(activeSession.activeSkills || []);
        }
    }, [resolvedActiveSessionId]);
    const historySessions = visibleSessions.filter((session) => session.messages.length > 0);
    const messages = activeSession?.messages || [];
    const hasMessages = messages.length > 0;
    const continuationTotal = nodes.length + continuationDocs.length;
    const continuationCarried = continuationOpen ? continuationNodeClosure([...nodes, ...continuationDocs], getAgentContext(activeSession?.agentState || createCanvasAgentState()).connections, continuationIds) : [];
    const selectedNodeKey = useMemo(() => Array.from(selectedNodeIds).sort().join(","), [selectedNodeIds]);

    const resourceReferences = useMemo(() => buildAllCanvasResourceReferences(nodes), [nodes]);
    const resourceReferenceById = useMemo(() => new Map(resourceReferences.map((reference) => [reference.nodeId, reference])), [resourceReferences]);
    const nodeById = useMemo(() => new Map(nodes.map((node) => [node.id, node])), [nodes]);
    const resolveReferences = useCallback(
        (ids: string[]) =>
            ids.flatMap((id) => {
                const node = nodeById.get(id);
                const resource = resourceReferenceById.get(id);
                const reference = node && resource ? nodeToReference(node, resource) : null;
                return reference ? [reference] : [];
            }),
        [nodeById, resourceReferenceById],
    );
    const composerReferences = useMemo(() => [...resolveReferences(composerReferenceIds), ...composerDocuments], [composerDocuments, composerReferenceIds, resolveReferences]);
    const pendingReferences = useMemo(() => {
        const pendingClickNodeId = referenceNodeClick.version > consumedReferenceNodeClickVersionRef.current ? referenceNodeClick.nodeId : null;
        return resourceReferences.filter((reference) => selectedNodeIds.has(reference.nodeId) && ((!composerReferenceIds.includes(reference.nodeId) && !removedReferenceIds.has(reference.nodeId)) || reference.nodeId === pendingClickNodeId));
    }, [composerReferenceIds, referenceNodeClick, removedReferenceIds, resourceReferences, selectedNodeIds]);
    const iconButtonStyle = { color: theme.node.muted };
    const settleDeleteConfirmation = (confirmed: boolean) => {
        const pending = pendingDeleteRef.current;
        if (!pending) return;
        pendingDeleteRef.current = null;
        setPendingDelete(null);
        pending.resolve(confirmed);
    };

    useEffect(() => {
        setRemovedReferenceIds(new Set());
    }, [selectedNodeKey]);

    const commitSessions = (nextSessions: CanvasAssistantSession[], nextActiveSessionId = activeSessionIdRef.current) => {
        sessionsRef.current = nextSessions;
        activeSessionIdRef.current = nextActiveSessionId;
        const selected = nextSessions.find((session) => session.id === nextActiveSessionId);
        if (selected) agentSession.rememberSession(normalizeCanvasAgentMode(selected.provider), selected.id);
        agentSession.updateSnapshot(nextSessions, nextActiveSessionId);
        onSessionsChange(nextSessions, nextActiveSessionId);
    };

    const updateSession = (sessionId: string, updater: (session: CanvasAssistantSession) => CanvasAssistantSession) => {
        commitSessions(sessionsRef.current.map((session) => (session.id === sessionId ? updater(session) : session)));
    };

    const appendMessage = (sessionId: string, message: CanvasAssistantMessage) => {
        updateSession(sessionId, (session) => ({
            ...session,
            title: session.messages.length ? session.title : message.text.slice(0, 18) || "新对话",
            messages: [...session.messages, message],
            updatedAt: new Date().toISOString(),
        }));
    };

    const updateMessage = (sessionId: string, messageId: string, patch: Partial<CanvasAssistantMessage>) => {
        updateSession(sessionId, (session) => ({
            ...session,
            messages: session.messages.map((message) => (message.id === messageId ? { ...message, ...patch } : message)),
            updatedAt: new Date().toISOString(),
        }));
    };

    const openContinuation = () => {
        if (!activeSession || isRunning || continuationBusy) return;
        const docs = continuationDocuments(activeSession, nodes, nanoid);
        const lastGoal = [...activeSession.messages].reverse().find(m => m.role === "user")?.text || activeSession.agentState.brief || "继续完成尚未完成的任务";
        setContinuationGoal(lastGoal);
        setContinuationDocs(docs);
        setContinuationIds([...suggestedContinuationNodes(nodes, activeSession, [...selectedNodeIds]), ...docs.map(n => n.id)]);
        setContinuationNewCanvas(!nodes.some(n => n.metadata?.status === "loading" || n.metadata?.status === "stopping"));
        setContinuationOpen(true);
    };
    const continueWork = async () => {
        if (!activeSession || continuationBusy || isRunning) return;
        setContinuationBusy(true);
        try {
            const result = await onContinueWork({ session: activeSession, goal: continuationGoal, nodeIds: continuationIds, documentNodes: continuationDocs, newCanvas: continuationNewCanvas });
            if (result) {
                agentSession.rememberSession(mode, result.sessionId);
                setComposerReferenceIds([]); setComposerDocuments([]); setSelectedSkills(activeSession.activeSkills || []);
                setPrompt(result.prompt); setView("chat");
            }
            setContinuationOpen(false);
            appMessage.success(continuationNewCanvas ? "精简续做画布已保存，原画布完整保留" : "新会话已建立；当前画布节点数量不变");
        } catch (error) { appMessage.error(error instanceof Error ? error.message : "创建续做失败，原画布和会话保留"); }
        finally { setContinuationBusy(false); }
    };
    const startChatSession = () => {
        setSelectedSkills([]);
        if (activeSession && activeSession.messages.length === 0) {
            commitSessions(sessionsRef.current, activeSession.id);
            return;
        }
        const session = createSession(mode, agentConfig.sceneId);
        commitSessions([session, ...sessionsRef.current], session.id);
    };

    const switchAgentMode = (nextMode: NonNullable<CanvasAgentConfig["mode"]>) => {
        const targetMode = normalizeCanvasAgentMode(nextMode);
        if (isRunning || runningSessionRef.current) {
            appMessage.info("当前任务运行中，请停止或等待完成后再切换 Agent");
            return;
        }
        if (targetMode === mode) {
            setView("chat");
            if (targetMode === "dsh" && localAgent.status !== "ready") setSettingsOpen(true);
            return;
        }
        agentSession.saveDraft(mode, { prompt, references: composerReferenceIds, skills: selectedSkills });
        const nextDraft = agentSession.readDraft(targetMode);
        setPrompt(nextDraft?.prompt || "");
        setComposerReferenceIds(nextDraft?.references || []);
        setComposerDocuments([]);
        setSelectedSkills(nextDraft?.skills || []);
        setRemovedReferenceIds(new Set());
        onAgentConfigChange({ mode: targetMode });
        setView("chat");
        if (targetMode === "dsh" && localAgent.status !== "ready") setSettingsOpen(true);
    };

    const removeSessions = async (ids: string[]) => {
        const removing = sessionsRef.current.filter((session) => (session.provider || "api") === mode && ids.includes(session.id));
        await Promise.all(removing.filter((session) => session.localAgentThreadId).map((session) => localAgent.archive(session.localAgentThreadId!, session.localAgentServiceId)));
        const next = sessionsRef.current.filter((session) => !removing.some((item) => item.id === session.id));
        let selected = next.find((session) => session.id === activeSessionIdRef.current) || next.find((session) => (session.provider || "api") === mode);
        if (!selected) {
            selected = createSession(mode, agentConfig.sceneId);
            next.unshift(selected);
        }
        commitSessions(next, selected.id);
        if (!next.some((session) => (session.provider || "api") === mode && session.messages.length)) {
            const draft = agentSession.readDraft(mode);
            if (draft?.skills === selectedSkills) draft.skills = [];
            setSelectedSkills((current) => (current === selectedSkills ? [] : current));
        }
        cleanupImages({ sessions: next });
        setCheckedChatIds((previous) => previous.filter((id) => !ids.includes(id)));
    };

    const selectComposerSkill = (skill: CanvasAgentSkillSelection) => {
        const existingIndex = selectedSkills.findIndex((selected) => selected.id === skill.id && selected.source === skill.source);
        if (existingIndex >= 0) {
            setSelectedSkills(selectedSkills.map((selected, index) => (index === existingIndex ? skill : selected)));
            return;
        }
        if (selectedSkills.length >= MAX_CANVAS_AGENT_SKILLS) {
            appMessage.warning(`最多选择 ${MAX_CANVAS_AGENT_SKILLS} 个 Skill`);
            return;
        }
        setSelectedSkills([...selectedSkills, skill]);
    };

    const removeComposerSkill = (id: string, source: CanvasAgentSkillSelection["source"]) => {
        setSelectedSkills((current) => current.filter((skill) => skill.id !== id || skill.source !== source));
    };

    const updateComposerReferenceIds = (ids: string[]) => {
        const documentIds = new Set(composerDocuments.map((document) => document.id));
        setComposerReferenceIds(ids.filter((id) => !documentIds.has(id)));
        setComposerDocuments((current) => current.filter((document) => ids.includes(document.id)));
    };

    const resolveComposerReferences = (ids: string[]) => {
        const documentById = new Map(composerDocuments.map((document) => [document.id, document]));
        return [...resolveReferences(ids), ...ids.flatMap((id) => documentById.has(id) ? [documentById.get(id)!] : [])];
    };

    const uploadDocuments = async (files: FileList | File[] | null) => {
        if (!files?.length) return;
        // 上传文档作为会话附件保留原文引用，不在上传时自动创建画布文本节点。
        const selected = Array.from(files).slice(0, 4);
        const settled = await Promise.allSettled(selected.map((file) => readAssistantDocument(file, `document:${nanoid()}`)));
        const added = settled.flatMap((result) => result.status === "fulfilled" ? [result.value] : []);
        const errors = settled.flatMap((result) => result.status === "rejected" ? [result.reason instanceof Error ? result.reason.message : "文档读取失败"] : []);
        if (added.length) {
            setComposerDocuments((current) => [...current, ...added]);
            const documentTokens = added.map((document) => `@[node:${document.id}]`).join(" ");
            setPrompt((current) => current.trim() ? `${current.trimEnd()} ${documentTokens}` : `请读取并分析上传的文档 ${documentTokens}`);
            appMessage.success(`已读取 ${added.length} 个文档`);
        }
        errors.forEach((error) => appMessage.error(error));
        if (files.length > 4) appMessage.warning("一次最多上传 4 个文档");
        if (documentInputRef.current) documentInputRef.current.value = "";
    };

    const executeCanvasTool = async (action: CanvasAgentAction, messageReferenceNodeIds: string[], activeSkills: CanvasAgentSkillSelection[], provider: "api" | "codex" | "dsh", signal: AbortSignal): Promise<CanvasAgentToolResult> => {
        signal.throwIfAborted();
        if (action.name === "create_continuation_canvas") {
            const session = sessionsRef.current.find(item => item.id === runningSessionRef.current);
            if (!session) return { ok: false, code: "active_session_required", message: "请在当前创作会话中调用续做工具" };
            // 同一轮可能重复发出续做调用；复用正在创建的结果，避免生成多个新画布。
            if (continuationToolRef.current) return continuationToolRef.current;
            const request = agentContinuationRequest(action, session, continuationActionsRef.current.nodes, nanoid);
            const work = (async () => {
                try {
                    const result = await continuationActionsRef.current.onContinueWork(request);
                    if (!result?.canvasId) { continuationToolRef.current = null; return { ok: false, code: "continuation_not_saved", message: "续做画布尚未保存，原会话保留" }; }
                    if (signal.aborted) {
                        await continuationActionsRef.current.onCancelContinuation(result.canvasId);
                        return { ok: false, code: "continuation_cancelled", message: "用户已停止，续做画布保留但不会自动执行" };
                    }
                    pendingCanvasHandoffRef.current = result;
                    return { ok: true, code: "continuation_created", canvasId: result.canvasId, sessionId: result.sessionId,
                        inheritedCount: result.inheritedCount, message: "续做画布已保存。当前轮次正常交接结束，系统自动切换并在新会话接着执行。不要在旧画布继续提交任务。" };
                } catch (error) {
                    continuationToolRef.current = null;
                    return { ok: false, code: "continuation_failed", message: error instanceof Error ? error.message : "创建续做画布失败，原画布保留" };
                }
            })();
            continuationToolRef.current = work;
            return work;
        }
        if (action.name === "read_skill_file") {
            const skillId = typeof action.arguments.skillId === "string" ? action.arguments.skillId : "";
            const filePath = typeof action.arguments.path === "string" ? action.arguments.path : "";
            const activeSkill = activeSkills.find((skill) => skill.id === skillId && skill.source === "system");
            if (!activeSkill) return { ok: false, code: "skill_not_active", message: "只能读取当前激活的系统 Skill 文件" };
            try {
                const file = await fetchSystemAgentSkillFile(skillId, filePath);
                return { ok: true, skillId, name: activeSkill.name, path: file.path, content: file.content };
            } catch (error) {
                return { ok: false, code: "skill_file_not_found", message: error instanceof Error ? error.message : "Skill 文件读取失败" };
            }
        }
        // Uploaded documents are attachments, not canvas nodes. Support legacy get_node calls without mutating the canvas.
        const requestedId = typeof action.arguments.nodeId === "string" ? action.arguments.nodeId : typeof action.arguments.id === "string" ? action.arguments.id : "";
        if (requestedId.startsWith("document:")) {
            const documents = [...composerDocuments, ...sessionsRef.current.flatMap(session => session.messages.flatMap(message => message.references || []))];
            const document = documents.find(ref => ref.id === requestedId && ref.source === "document");
            if (action.name === "get_node" && document) {
                const content = document.text || "";
                const offset = Math.min(content.length, Math.max(0, Number(action.arguments.textOffset) || 0));
                const requestedLimit = Number(action.arguments.textLimit);
                const limit = Number.isFinite(requestedLimit) ? Math.min(12000, Math.max(1, Math.floor(requestedLimit))) : 4000;
                const text = content.slice(offset, offset + limit);
                const nextTextOffset = offset + text.length < content.length ? offset + text.length : undefined;
                return { ok: true, source: "document", node: { id: document.id, type: "text", title: document.title, metadata: { content: text } }, text, textOffset: offset, textLength: content.length, ...(nextTextOffset !== undefined ? { nextTextOffset } : {}), message: "Uploaded attachment text segment; this is not a canvas node. Read other offsets only when relevant to the current request. Canvas node queries may return no results on an empty canvas." };
            }
            return { ok: false, code: "document_attachment", message: document ? "This ID is an uploaded document attachment, not a canvas node. Use its provided text as source material; create real canvas nodes before editing or connecting them." : "This document attachment is not available in the current conversation. Ask the user to attach it again; do not treat it as a missing canvas node." };
        }
        const continuation = sessionsRef.current.find(session => session.id === runningSessionRef.current)?.continuation;
        if (continuation && action.name === "get_canvas_summary") {
            const context = getAgentContext(sessionsRef.current.find(session => session.id === runningSessionRef.current)!.agentState);
            const compact = compactContinuationContext(context, continuation.nodeIds, continuation.excludedNodeIds);
            return { ok: true, project: context.project, selectedNodeIds: [...selectedNodeIds],
                nodes: compact.nodes.map(n => ({
                    id: n.id, type: n.type, title: n.title, status: n.status || "idle", hasMedia: n.hasMedia, taskId: n.taskId,
                })),
                connections: [], message: "续做模式只返回节点目录；用 query_canvas_nodes 定位当前章节，再 get_node 按需分页读取正文。" };
        }
        const guarded = bindCanvasAgentActionToReferences(action, messageReferenceNodeIds);
        if (!guarded.ok) return guarded.result;
        const guardedAction = guarded.action;
        if (guardedAction.name !== "delete_node") return onExecuteAction(guardedAction, messageReferenceNodeIds);
        const nodeId = typeof guardedAction.arguments.nodeId === "string" ? guardedAction.arguments.nodeId : "";
        const node = nodes.find((item) => item.id === nodeId);
        let confirmed: boolean;
        if (provider !== "api") {
            confirmed = await localAgentApproval.confirm(`删除「${node?.title || "未命名节点"}」？`, <div className="text-xs opacity-55">相关连线和任务记录将按现有逻辑清理</div>, signal, "确认删除", "取消", true);
        } else {
            const cancel = () => settleDeleteConfirmation(false);
            signal.addEventListener("abort", cancel, { once: true });
            confirmed = await new Promise<boolean>((resolve) => {
                pendingDeleteRef.current?.resolve(false);
                const pending = { title: node?.title || "未命名节点", resolve };
                pendingDeleteRef.current = pending;
                setPendingDelete(pending);
            });
            signal.removeEventListener("abort", cancel);
        }
        signal.throwIfAborted();
        return confirmed ? onExecuteAction(guardedAction, messageReferenceNodeIds) : { ok: false, code: "delete_cancelled", message: "用户取消删除，原节点已保留" };
    };

    const localAgent = useLocalAgent({
        enabled: mode !== "api",
        runtime: localRuntime,
        canvasId,
        onBootstrap: () => setView("chat"),
        executeTool: async (action, signal) => {
            return executeCanvasTool(action, [], [], mode === "dsh" ? "dsh" : "codex", signal);
        },
        onApproval: localAgentApproval.onApproval,
    });
    const localModel = localAgent.models.find((item) => item.model === agentConfig.localAgentModel) || localAgent.models.find((item) => item.isDefault) || localAgent.models[0];
    const selectedTextModel = agentConfig.textModel && effectiveConfig.textModels.includes(agentConfig.textModel) ? agentConfig.textModel : effectiveConfig.textModel || effectiveConfig.model;
    const selectedTextChannelId = agentConfig.textModel === selectedTextModel && agentConfig.textChannelId ? agentConfig.textChannelId : effectiveConfig.textChannelId;
    const localEffort = agentConfig.localAgentEffort || localModel?.defaultReasoningEffort;
    useEffect(() => {
        if (view !== "chat") return;
        const frame = window.requestAnimationFrame(() => {
            const element = messageListRef.current;
            if (element) element.scrollTop = element.scrollHeight;
        });
        return () => window.cancelAnimationFrame(frame);
    }, [messages, view]);
    const apiModelControls =
        mode === "api" ? (
            <ModelPicker
                config={effectiveConfig}
                value={selectedTextModel}
                channelId={selectedTextChannelId}
                capability="text"
                className="!h-8 !min-w-[7rem] !max-w-[11rem] !flex-[1_1_7rem] !rounded-full [&>span]:min-w-0 [&>span]:truncate"
                onChange={(textModel, textChannelId) => onAgentConfigChange({ textModel, textChannelId })}
            />
        ) : undefined;

    const sendMessage = async (text: string, savedReferences?: CanvasAssistantReference[], skillOverride?: CanvasAgentSkillSelection[] | null, showSelectedSkills = skillOverride === undefined && selectedSkills.length > 0, continuousProductionRequest = false) => {
        if (runningSessionRef.current || abortRef.current || continuationBusy) return;
        if (mode !== "api" && localAgent.status !== "ready") {
            setSettingsOpen(true);
            appMessage.info(`请先连接本地 ${localRuntimeName} 服务`);
            return;
        }
        const session = activeSession || createSession(mode, agentConfig.sceneId);
        if (session.agentState.workflow && mode !== "api") {
            appMessage.info("场景工作流目前请使用 API 模式，本地执行适配尚未开放");
            return;
        }
        const assistantId = nanoid();
        const controller = new AbortController();
        abortRef.current = controller;
        runningSessionRef.current = session.id;
        pendingCanvasHandoffRef.current = null;
        continuationToolRef.current = null;
        supplementalInputsRef.current = [];
        setIsRunning(true);
        let traceTurnId: string | undefined;
        let traceTurnCreated = false;
        let traceCallNo = 0;
        const traceStartedAt = new Date().toISOString();
        const traceCalls = new Map<number, CanvasAgentModelCallTrace>();
        const traceWriteQueues = new Map<number, Promise<unknown>>();
        try {
            if (!activeSession) commitSessions([session, ...sessionsRef.current], session.id);
            const requestedSkills = requestedCanvasAgentSkills(mode, selectedSkills, session.activeSkills || [], skillOverride);
            const activeSkills = requestedSkills;
            let activeSkillContents: Array<{ id: string; source: CanvasAgentSkillSelection["source"]; name: string; content: string; hasFiles?: boolean }> = [];

            if (activeSkills.length) {
                const skillStore = useAgentSkillStore.getState();
                if (!skillStore.systemSkills.length && !skillStore.userSkills.length) {
                    try {
                        await skillStore.loadSkills();
                    } catch (error) {
                        appMessage.error(error instanceof Error ? error.message : "Skill 加载失败");
                        return;
                    }
                }
                const availableSkills = [...useAgentSkillStore.getState().systemSkills, ...useAgentSkillStore.getState().userSkills];
                const latestSkills = activeSkills.map((selected) => availableSkills.find((skill) => skill.id === selected.id && skill.source === selected.source && skill.enabled));
                const unavailableSkill = activeSkills.find((_, index) => !latestSkills[index]);
                if (unavailableSkill) {
                    appMessage.error(`Skill「${unavailableSkill.name}」已不可用，请重新选择`);
                    return;
                }
                activeSkillContents = latestSkills.map((skill) => ({ id: skill!.id, source: skill!.source, name: skill!.name, content: skill!.content, hasFiles: skill!.hasFiles }));
            }
            const skillAccessToken = useUserStore.getState().token;
            const pageSkillLibrary = createCanvasAgentSkillLibrary({
                initialSkills: activeSkillContents,
                loadSkills: async () => {
                    if (useUserStore.getState().token !== skillAccessToken) throw new Error("登录状态已变化，请重新发送消息");
                    const skills = await loadCanvasAgentSkills();
                    if (useUserStore.getState().token !== skillAccessToken) throw new Error("登录状态已变化，请重新发送消息");
                    return skills;
                },
                readFile: fetchSystemAgentSkillFile,
            });

            updateSession(session.id, (current) => ({
                ...current,
                activeSkills,
                updatedAt: new Date().toISOString(),
            }));

            const references = savedReferences || composerReferences;
            const messageReferenceNodeIds = references.filter((reference) => reference.source !== "document").map((reference) => reference.id);
            const userMessage: CanvasAssistantMessage = { id: nanoid(), role: "user", text, references, skills: activeSkills, skillsSelected: showSelectedSkills, status: "success" };
            appendMessage(session.id, userMessage);
            appendMessage(session.id, { id: assistantId, role: "assistant", text: "", status: "thinking", activity: "正在理解画布和创作目标" });
            setPrompt("");
            setComposerReferenceIds([]);
            setComposerDocuments([]);
            setSelectedSkills([]);
            setRemovedReferenceIds(new Set(selectedNodeIds));

            let currentConfig = effectiveConfig;
            if (mode === "api") {
                const accountToken = useUserStore.getState().token;
                const accountUserId = useUserStore.getState().user?.id;
                try {
                    const settings = await apiGet<AdminPublicSettings>("/huabu/api/settings", { _t: Date.now() });
                    const currentAccount = useUserStore.getState();
                    if (currentAccount.sessionInvalid || !currentAccount.token || (accountUserId ? currentAccount.user?.id !== accountUserId : currentAccount.token !== accountToken)) throw new Error("登录状态已失效，请重新登录后再发送");
                    useConfigStore.setState({ publicSettings: settings });
                    currentConfig = getEffectiveConfig();
                } catch (error) {
                    updateMessage(session.id, assistantId, {
                        text: error instanceof Error ? error.message : "模型配置读取失败，请稍后重试",
                        status: "error",
                        activity: undefined,
                    });
                    return;
                }
            }
            const requestTextModel = agentConfig.textModel && currentConfig.textModels.includes(agentConfig.textModel) ? agentConfig.textModel : currentConfig.textModel || currentConfig.model;
            const requestedChannelId = agentConfig.textModel === requestTextModel ? agentConfig.textChannelId : currentConfig.textChannelId;
            const requestTextChannelId =
                currentConfig.publicChannels.find((channel) => channel.id === requestedChannelId && channel.models?.includes(requestTextModel))?.id ||
                currentConfig.publicChannels.find((channel) => channel.models?.includes(requestTextModel))?.id ||
                currentConfig.textChannelId;
            let requestConfig = {
                ...currentConfig,
                model: requestTextModel,
                textModel: requestTextModel,
                apiMode: agentConfig.textApiMode,
                textStreaming: agentConfig.textStreaming === true,
                textReasoningEnabled: agentConfig.textReasoningEnabled === true,
                activeChannelId: requestTextChannelId || currentConfig.activeChannelId,
                textChannelId: requestTextChannelId,
            };
            const jsonToolFallbackKey = [requestConfig.apiMode || "chat", requestConfig.textChannelId || requestConfig.activeChannelId || requestConfig.baseUrl, requestConfig.model].join("|");
            if (mode === "api" && !isAiConfigReady(requestConfig, requestConfig.model)) {
                updateMessage(session.id, assistantId, {
                    text: !useUserStore.getState().token ? "当前未登录或登录状态已失效，请先重新登录，再使用默认云端文本模型。" : "全局文本模型尚未配置完成。请先从应用原有的全局配置入口选择文本模型和渠道，然后再继续。",
                    status: "error",
                    activity: undefined,
                });
                return;
            }

            if (mode === "api") {
                const token = useUserStore.getState().token;
                if (!token) throw new Error("登录状态已失效，无法建立 Agent 运行记录；本轮未启动");
                traceTurnId = nanoid();
                await saveCanvasAgentTurnTrace(token, canvasId, {
                    sessionId: session.id,
                    turnId: traceTurnId,
                    userText: text.slice(0, 1 << 20),
                    assistantText: "",
                    status: "running",
                    model: requestConfig.model,
                    startedAt: traceStartedAt,
                });
                traceTurnCreated = true;
            }

            if (mode === "api") {
                // 按刷新后实际选择的渠道重新读取并等待，避免页面探测未完成或模型已切换时回落到旧容量。
                const key = canvasAgentBudgetKey(requestConfig);
                setDetectedBudget({ key, loading: true });
                updateMessage(session.id, assistantId, { activity: "正在读取本次模型上下文容量" });
                let capacity: number | undefined;
                try {
                    capacity = await fetchCanvasAgentModelContextWindow(requestConfig);
                } catch {
                    // 容量查询失败仍可运行，但必须明示实际采用的保守预算，不冒充检测成功。
                }
                if (controller.signal.aborted) throw new DOMException("Agent 已停止", "AbortError");
                const account = useUserStore.getState();
                if (account.sessionInvalid || !account.token) throw new Error("登录状态已失效，请重新登录");
                requestConfig = withCanvasAgentContextWindow(requestConfig, capacity);
                setDetectedBudget({ key, contextWindow: capacity, loading: false });
                if (capacity === undefined) void appMessage.warning("未能读取本次模型容量，按 128,000 Token 预算运行；请检查管理员渠道配置或容量查询接口。");
            }

            if (controller.signal.aborted) throw new DOMException("Agent 已停止", "AbortError");
            const modelReferences = supportsCanvasAgentImageInput(requestConfig.model, requestConfig)
                ? await Promise.all(
                      references.map(async (reference) => {
                          if (!reference.dataUrl) return reference;
                          try {
                              return { ...reference, dataUrl: await imageToDataUrl(reference) };
                          } catch {
                              return reference;
                          }
                      }),
                  )
                : references;
            const run =
                mode !== "api"
                    ? (input: Parameters<typeof runCanvasAgent>[0]) =>
                          localAgent.run({
                              ...input,
                              threadId: session.localAgentThreadId,
                              serviceId: session.localAgentServiceId,
                              model: localModel?.model,
                              effort: localEffort,
                              pendingInputs: () => supplementalInputsRef.current,
                              onInputStatus: (id, status, message) => {
                                  const item = supplementalInputsRef.current.find((item) => item.id === id)
                                      || sessionsRef.current.find((item) => item.id === session.id)?.messages.find((item) => item.id === id);
                                  if (["accepted", "applied", "discarded", "failed"].includes(status)) {
                                      supplementalInputsRef.current = supplementalInputsRef.current.filter((item) => item.id !== id);
                                  }
                                  if (item?.references?.length && (status === "accepted" || status === "applied")) {
                                      // 新补充一旦被接受，其引用成为后续工具目标绑定的当前消息引用。
                                      messageReferenceNodeIds.splice(0, messageReferenceNodeIds.length, ...item.references.filter((reference) => reference.source !== "document").map((reference) => reference.id));
                                  }
                                  const activity = message || ({ sending: "正在发送补充要求…", accepted: "Harness 已接收，将在下一步决策读取", applied: "已进入当前任务的决策上下文", discarded: "任务已停止，这条补充未读取", failed: "补充发送未确认，请查看工作日志" }[status]);
                                  updateMessage(session.id, id, { status: status === "applied" ? "success" : status === "failed" || status === "discarded" ? "error" : "waiting", activity });
                              },
                              onThread: (localAgentThreadId, localAgentServiceId) => updateSession(session.id, (current) => ({ ...current, localAgentThreadId, localAgentServiceId })),
                              onText: (text) => updateMessage(session.id, assistantId, { text }),
                          })
                    : runCanvasAgent;
            const archiveFallbackById = new Map((session.protocolArchive || []).filter((archive) => archive.storage !== "mysql" && archive.messages.length > 0).map((archive) => [archive.id, archive]));
            let archiveStagingOverflowWarningShown = false;
            const pruneArchiveFallback = () => {
                const before = archiveFallbackById.size;
                const retained = boundCanvasAgentLocalArchiveStaging([...archiveFallbackById.values()], 20);
                archiveFallbackById.clear();
                retained.forEach((archive) => archiveFallbackById.set(archive.id, archive));
                return Math.max(0, before - retained.length);
            };
            let executionInput: Parameters<typeof runCanvasAgent>[0] = {
                canvasId,
                sessionId: session.id,
                ...(mode === "api" && traceTurnId ? {
                    trace: {
                        begin: async (record) => {
                            const token = useUserStore.getState().token;
                            const callNo = ++traceCallNo;
                            const entry: CanvasAgentModelCallTrace = {
                                ...record,
                                sessionId: session.id,
                                turnId: traceTurnId!,
                                callNo,
                                status: "running",
                                toolCalls: "[]",
                                toolResults: "[]",
                            };
                            traceCalls.set(callNo, entry);
                            if (!token) console.warn("画布 Agent 模型请求记录未保存：登录凭证不可用");
                            else void enqueueCanvasAgentTraceWrite(traceWriteQueues, callNo, () => saveCanvasAgentModelCallTrace(token, canvasId, entry))
                                .catch((error) => console.warn("画布 Agent 模型请求记录写入失败，继续请求模型", error));
                            return callNo;
                        },
                        finish: async (callNo, patch) => {
                            const previous = traceCalls.get(callNo);
                            const token = useUserStore.getState().token;
                            if (!previous || !token) return;
                            const next = { ...previous, ...patch };
                            traceCalls.set(callNo, next);
                            void enqueueCanvasAgentTraceWrite(traceWriteQueues, callNo, () => saveCanvasAgentModelCallTrace(token, canvasId, next))
                                .catch((error) => console.warn("画布 Agent 模型响应记录写入失败", error));
                        },
                        recordToolResults: async (callNo, results) => {
                            const previous = traceCalls.get(callNo);
                            const token = useUserStore.getState().token;
                            if (!previous || !token) return;
                            const toolResults = boundCanvasAgentToolResults(results, 48 * 1024);
                            const next = { ...previous, toolResults };
                            traceCalls.set(callNo, next);
                            void enqueueCanvasAgentTraceWrite(traceWriteQueues, callNo, () => saveCanvasAgentModelCallTrace(token, canvasId, next))
                                .catch((error) => console.warn("画布 Agent 工具结果记录写入失败，继续执行", error));
                        },
                    },
                } : {}),
                config: requestConfig,
                initialState: session.agentState,
                protocolMessages: session.protocolMessages,
                protocolArchive: session.protocolArchive,
                ...(mode === "api" ? {
                    storeArchives: async (archives: import("../types").CanvasAgentArchivedRound[]) => {
                        const token = useUserStore.getState().token;
                        if (!token) throw new Error("登录状态已失效，Agent历史归档未写入，请重新登录后重试");
                        archives.forEach((archive) => { if (archive.storage !== "mysql" && archive.messages.length > 0) archiveFallbackById.set(archive.id, archive); });
                        try {
                            const stored = await saveCanvasAgentArchives(token, canvasId, session.id, [...archiveFallbackById.values()]);
                            for (const archive of stored) if (archive.storage === "mysql") archiveFallbackById.delete(archive.id);
                            pruneArchiveFallback();
                            return stored;
                        } catch (error) {
                            if (!canFallbackToLocalCanvasAgentArchive(error)) throw error;
                            const evicted = pruneArchiveFallback();
                            if (evicted > 0 && !archiveStagingOverflowWarningShown) {
                                archiveStagingOverflowWarningShown = true;
                                void appMessage.warning("历史归档接口不可用，本地暂存最多保留最近 20 轮，超出的较早记录无法补传。");
                            }
                            return [...archiveFallbackById.values()];
                        }
                    },
                    searchArchives: async (query: string, maxRounds: number) => {
                        const token = useUserStore.getState().token;
                        if (!token) throw new Error("登录状态已失效，无法读取Agent历史归档，请重新登录");
                        try {
                            const results = await searchCanvasAgentArchives(token, canvasId, session.id, query, maxRounds);
                            results.forEach((archive) => { if (archive.storage !== "mysql" && archive.messages.length > 0) archiveFallbackById.set(archive.id, archive); });
                            pruneArchiveFallback();
                            return results;
                        } catch (error) {
                            if (!canFallbackToLocalCanvasAgentArchive(error)) throw error;
                            return [...archiveFallbackById.values()];
                        }
                    },
                } : {}),
                userText: text,
                continuousProductionRequest,
                references: modelReferences,
                activeSkillContents,
                automaticCreativeMethods: agentConfig.automaticCreativeMethods !== false,
                contextCheckpoint: session.contextCheckpoint,
                preferredJsonMode: session.jsonToolFallbackKey === jsonToolFallbackKey ? session.jsonToolFallbackMode || "structured-json" : undefined,
                getContext: state => {
                    const context = getAgentContext(state);
                    return session.continuation ? compactContinuationContext(context, [...session.continuation.nodeIds, ...state.approvedNodeIds, ...state.referenceNodeIds], session.continuation.excludedNodeIds) : context;
                },
                executeAction: (action, signal = controller.signal) => executeCanvasTool(action, messageReferenceNodeIds, activeSkills, mode, signal),
                executeSkillAction: (action, signal) => pageSkillLibrary.execute(action, signal),
                hasPendingInput: () => supplementalInputsRef.current.length > 0,
                takePendingInputs: () => {
                    const pending = supplementalInputsRef.current.splice(0);
                    for (const item of pending) {
                        if (item.references.length) messageReferenceNodeIds.splice(0, messageReferenceNodeIds.length, ...item.references.filter((reference) => reference.source !== "document").map((reference) => reference.id));
                        updateMessage(session.id, item.id, { status: "success", activity: "已接入本轮上下文" });
                    }
                    return pending;
                },
                signal: controller.signal,
                onEvent: (event) => {
                    const patch = { status: event.status, activity: event.label, ...(event.skillNames !== undefined ? { activitySkills: event.skillNames } : {}), ...(event.methodSummary ? { methodSummary: event.methodSummary } : {}) };
                    if (!event.toolTraceEntry) {
                        updateMessage(session.id, assistantId, patch);
                        return;
                    }
                    updateSession(session.id, (current) => ({
                        ...current,
                        messages: current.messages.map((message) => message.id === assistantId
                            ? { ...message, ...patch, toolTrace: [...(message.toolTrace || []), event.toolTraceEntry!].slice(-20) }
                            : message),
                        updatedAt: new Date().toISOString(),
                    }));
                },
                onCheckpoint: (checkpoint) =>
                    updateSession(session.id, (current) => ({
                        ...current,
                        agentState: checkpoint.state,
                        protocolMessages: checkpoint.protocolMessages,
                        protocolArchive: checkpoint.protocolArchive,
                        contextCheckpoint: checkpoint.contextCheckpoint,
                        jsonToolFallbackKey: checkpoint.jsonFallbackMode ? jsonToolFallbackKey : undefined,
                        jsonToolFallbackMode: checkpoint.jsonFallbackMode,
                        updatedAt: new Date().toISOString(),
                    })),
            };
            let result = await run(executionInput);
            while (result.continueAutomatically && !controller.signal.aborted) {
                executionInput = {
                    ...executionInput,
                    initialState: result.state,
                    protocolMessages: result.protocolMessages,
                    protocolArchive: result.protocolArchive,
                    contextCheckpoint: result.contextCheckpoint,
                    userText: result.state.productionProgress?.goal || text,
                    continuousProductionRequest: true,
                };
                result = await run(executionInput);
            }
            if (traceTurnCreated && traceTurnId) {
                const token = useUserStore.getState().token;
                if (!token) throw new Error("Agent 已完成，但最终运行记录未能保存；请检查登录状态后查看运行轨迹");
                await saveCanvasAgentTurnTrace(token, canvasId, {
                    sessionId: session.id, turnId: traceTurnId, userText: text.slice(0, 1 << 20),
                    assistantText: result.reply.slice(0, 1 << 20), status: "completed", model: requestConfig.model, startedAt: traceStartedAt,
                });
            }
            updateSession(session.id, (current) => ({
                ...current,
                agentState: result.state,
                protocolMessages: result.protocolMessages,
                protocolArchive: result.protocolArchive,
                contextCheckpoint: result.contextCheckpoint,
                jsonToolFallbackKey: result.jsonFallbackMode ? jsonToolFallbackKey : undefined,
                jsonToolFallbackMode: result.jsonFallbackMode,
                messages: current.messages.map((message) => (message.id === assistantId ? { ...message, text: result.reply, status: "success", activity: undefined } : message)),
                updatedAt: new Date().toISOString(),
            }));
            if (mode === "api") {
                const checkpointInput = buildCanvasAgentBackgroundCheckpointInput(result.contextCheckpoint, result.protocolMessages, result.protocolArchive || []);
                void requestCanvasAgentCheckpoint({ config: requestConfig, previousCheckpoint: undefined, messages: checkpointInput })
                    .then((summary) => {
                        if (!summary.trim()) return;
                        const rollingSummary = summary.trim().slice(0, 18_000);
                        updateSession(session.id, (current) => {
                            const last = current.messages.at(-1);
                            if (last?.id !== assistantId || last.status !== "success") return current;
                            return { ...current, contextCheckpoint: rollingSummary, updatedAt: new Date().toISOString() };
                        });
                    })
                    .catch(() => {});
            }
        } catch (error) {
            const stopped = error instanceof Error && error.name === "AbortError";
            const failureText = error instanceof Error ? error.message : "Agent 执行失败";
            if (traceTurnCreated && traceTurnId) {
                const token = useUserStore.getState().token;
                if (token) await saveCanvasAgentTurnTrace(token, canvasId, {
                    sessionId: session.id, turnId: traceTurnId, userText: text.slice(0, 1 << 20),
                    assistantText: failureText.slice(0, 1 << 20), status: stopped ? "stopped" : "failed", model: effectiveConfig.textModel || effectiveConfig.model, startedAt: traceStartedAt,
                }).catch(() => {});
            }
            updateMessage(session.id, assistantId, {
                text: stopped ? "已停止继续执行。已经创建的节点和已经提交的媒体任务会保留。" : failureText + (/额度|上限|max.?tokens|context.?length|未返回正式回答/i.test(failureText) ? "\n\n可点击顶部「梳理并续做」，保留素材和进度，用全新会话继续，避免再次背上过长历史。" : ""),
                status: stopped ? "waiting" : "error",
                activity: undefined,
            });
        } finally {
            for (const item of supplementalInputsRef.current.splice(0)) updateMessage(session.id, item.id, { status: "waiting", activity: "本轮已结束，补充尚未处理，请重新发送" });
            runningSessionRef.current = null;
            if (abortRef.current === controller) abortRef.current = null;
            setIsRunning(false);
        }
        const handoff = pendingCanvasHandoffRef.current as CanvasContinuationResult | null;
        if (handoff?.canvasId) {
            pendingCanvasHandoffRef.current = null;
            // 等旧运行和状态回写收尾后再切新画布，避免旧会话继续提交工具操作。
            if (controller.signal.aborted) {
                await continuationActionsRef.current.onCancelContinuation(handoff.canvasId);
                appMessage.info("已停止自动续做；创建的续做画布保留，可从画布列表打开。");
                return;
            }
            try { await continuationActionsRef.current.onOpenContinuation(handoff.canvasId, sessionsRef.current); }
            catch (error) { appMessage.error(error instanceof Error ? error.message : "续做画布已保存，请从画布列表打开"); }
        }
    };

    useEffect(() => {
        const requestId = continuationAutoStartKey(activeSession);
        if (!requestId || !activeSession?.continuation || isRunning || continuationBusy || runningSessionRef.current || autoContinuationAttemptRef.current === requestId) return;
        if (mode !== "api" && localAgent.status !== "ready") return;
        autoContinuationAttemptRef.current = requestId;
        const sessionId = activeSession.id;
        void (async () => {
            try {
                // 先认领自动启动请求，避免 React 重渲染或面板重挂载重复执行同一交接。
                const claimed = await continuationActionsRef.current.onClaimContinuation(sessionId, requestId);
                if (!claimed) return;
                const current = sessionsRef.current.find(item => item.id === sessionId);
                if (current?.id !== activeSessionIdRef.current) return;
                commitSessions(sessionsRef.current.map(item => item.id === sessionId ? { ...item, continuation: { ...item.continuation!, autoStart: "started" as const } } : item), sessionId);
                const continuation = current.continuation!;
                await sendMessage("请按续做交接节点 " + continuation.handoffNodeId + " 接着完成：\n" + continuation.goal, [], current.activeSkills || [], false);
            } catch (error) { appMessage.error(error instanceof Error ? error.message : "自动续做未启动，请手动发送续做目标"); }
        })();
    }, [resolvedActiveSessionId, localAgent.status, isRunning, continuationBusy]);

    useEffect(() => {
        if (!initialRequest || consumedInitialRequestRef.current === initialRequest) return;
        consumedInitialRequestRef.current = initialRequest;
        onInitialRequestConsumed?.();
        void sendMessage(initialRequest.prompt, initialRequest.references, initialRequest.skills, initialRequest.skills.length > 0);
    }, [initialRequest, onInitialRequestConsumed]);

    const submit = async (nextPrompt = prompt, referenceIds = composerReferences.map((reference) => reference.id)) => {
        const text = nextPrompt.trim();
        if (!text) return;
        if (runningSessionRef.current) {
            if (runningSessionRef.current !== resolvedActiveSessionId) {
                appMessage.info("另一个会话正在执行，请返回该会话补充，或等待执行结束");
                return;
            }
            if (abortRef.current?.signal.aborted) {
                appMessage.info("正在停止，请等停止完成后发送");
                return;
            }
            const item = { id: nanoid(), text, references: resolveComposerReferences(referenceIds) };
            supplementalInputsRef.current.push(item);
            appendMessage(runningSessionRef.current, { ...item, role: "user", status: "waiting", activity: "待接收：当前请求或工具完成后读取" });
            if (mode === "dsh") localAgent.notifyPendingInput();
            setPrompt("");
            setComposerReferenceIds([]);
            setComposerDocuments([]);
            setRemovedReferenceIds(new Set(selectedNodeIds));
            return;
        }
        const runContinuously = continuousProduction;
        await sendMessage(text, resolveComposerReferences(referenceIds), undefined, undefined, runContinuously);
        setContinuousProduction(false);
    };

    const retryMessage = (message: CanvasAssistantMessage) => {
        const index = messages.findIndex((item) => item.id === message.id);
        const user = messages.slice(0, index).findLast((item) => item.role === "user");
        if (user) void sendMessage(user.text, user.references, user.skills || []);
    };

    const { resizing, handleProps } = useCanvasPanelResize({ width, minWidth: AGENT_PANEL_MIN_WIDTH, maxWidth, direction: -1, defaultWidth: 464, onWidthChange });

    const collapse = () => {
        setClosing(true);
        onCollapseStart();
        window.setTimeout(onCollapse, PANEL_MOTION_MS);
    };
    const runtimeMeta = {
        api: { label: "普通 Agent", shortLabel: "普通", description: "网页模型与画布工具", Icon: Cloud },
        dsh: { label: "DeepSeek Harness", shortLabel: "DeepSeek", description: "本地 DSH Runtime", Icon: Cpu },
    } as const;
    const currentRuntime = runtimeMeta[mode];
    const localStatus = mode === "api" ? "网页运行" : localAgent.status === "ready" ? "已连接" : localAgent.status === "connecting" ? "连接中" : "未连接";
    const runtimeMenuItems: MenuProps["items"] = (Object.keys(runtimeMeta) as Array<keyof typeof runtimeMeta>).map((value) => {
        const item = runtimeMeta[value];
        return {
            key: value,
            icon: <item.Icon className="size-4" />,
            label: (
                <div className="flex min-w-48 items-center justify-between gap-4 py-0.5">
                    <div>
                        <div className="text-sm">{item.label}</div>
                        <div className="text-[11px] opacity-55">{item.description}</div>
                    </div>
                    {value === mode ? <Check className="size-3.5" /> : null}
                </div>
            ),
        };
    });

    if (mode !== "api") {
        runtimeMenuItems.push({ type: "divider" }, { key: "connection", icon: <Settings2 className="size-4" />, label: "在 Agent 设置中管理连接" });
    }

    return (
        <motion.div
            className="flex shrink-0"
            initial={{ width: 0, opacity: 0 }}
            animate={{ width: closing ? 0 : width + 1, opacity: closing ? 0 : 1 }}
            transition={{ duration: resizing ? 0 : PANEL_MOTION_SECONDS, ease: [0.22, 1, 0.36, 1] }}
            style={{ overflow: "clip", pointerEvents: closing ? "none" : undefined }}
        >
            <motion.aside
                data-canvas-agent-panel
                className="relative flex shrink-0 flex-col border-l"
                initial={{ x: 48 }}
                animate={{ x: closing ? 28 : 0 }}
                transition={{ duration: resizing ? 0 : PANEL_MOTION_SECONDS, ease: [0.22, 1, 0.36, 1] }}
                style={{ width, background: theme.node.panel, borderColor: theme.node.stroke, color: theme.node.text }}
            >
                <button
                    type="button"
                    className="absolute inset-y-0 left-0 z-40 w-2 touch-none cursor-col-resize transition-colors hover:bg-blue-400/25 focus-visible:bg-blue-400/25 focus-visible:outline-none"
                    {...handleProps}
                    aria-label="调整右侧面板宽度"
                />
                <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3" style={{ borderColor: theme.node.stroke }}>
                    {view === "history" ? (
                        <div className="flex items-center gap-2 text-sm font-medium"><Bot className="size-4" />历史记录</div>
                    ) : (
                        <Dropdown trigger={["click"]} menu={{ items: runtimeMenuItems, selectedKeys: [mode], onClick: ({ key }) => key === "connection" ? setSettingsOpen(true) : switchAgentMode(key as NonNullable<CanvasAgentConfig["mode"]>) }}>
                            <button type="button" title="切换运行模式" className="group flex min-w-0 items-center gap-2 rounded px-0.5 py-0.5 text-left transition-opacity hover:opacity-75" aria-label={`切换 Agent，当前为${currentRuntime.label}`}>
                                <Bot className="size-4 shrink-0" />
                                <span className="min-w-0">
                                    <span className="block text-sm font-medium leading-4">创作 Agent</span>
                                    <span className="mt-0.5 flex items-center gap-1.5 text-[10px] leading-3" style={{ color: theme.node.muted }}>
                                        <span className="size-1.5 rounded-full bg-current" />
                                        {currentRuntime.shortLabel} · {localStatus}
                                    </span>
                                </span>
                                <ChevronDown className="size-3.5 shrink-0 transition-transform group-aria-expanded:rotate-180" style={{ color: theme.node.muted }} />
                            </button>
                        </Dropdown>
                    )}
                    <div className="flex items-center gap-1">
                        <Button type="text" size="small" disabled={!hasMessages || isRunning || continuationBusy} onClick={openContinuation} title="保留素材和进度，用全新会话继续任务">梳理并续做</Button>
                        {view === "history" ? (
                            <>
                                <Tooltip title="删除选中">
                                    <Button type="text" shape="circle" className="!h-8 !w-8 !min-w-8" style={iconButtonStyle} icon={<Trash2 className="size-4" />} disabled={!checkedChatIds.length} onClick={() => setDeleteChatIds(checkedChatIds)} />
                                </Tooltip>
                                <Tooltip title="删除全部">
                                    <Button
                                        type="text"
                                        shape="circle"
                                        className="!h-8 !w-8 !min-w-8"
                                        style={iconButtonStyle}
                                        icon={<X className="size-4" />}
                                        disabled={!historySessions.length}
                                        onClick={() => setDeleteChatIds(historySessions.map((session) => session.id))}
                                    />
                                </Tooltip>
                            </>
                        ) : null}
                        <Tooltip title={view === "history" ? "返回对话" : "历史记录"}>
                            <Button type="text" shape="circle" className="!h-8 !w-8 !min-w-8" style={iconButtonStyle} icon={<History className="size-4" />} onClick={() => setView(view === "history" ? "chat" : "history")} />
                        </Tooltip>
                        <Tooltip title="新对话">
                            <Button
                                type="text"
                                shape="circle"
                                className="!h-8 !w-8 !min-w-8"
                                style={iconButtonStyle}
                                icon={<Plus className="size-4" />}
                                disabled={!hasMessages}
                                onClick={() => {
                                    startChatSession();
                                    setView("chat");
                                }}
                            />
                        </Tooltip>
                        <Tooltip title="Agent 设置">
                            <Button type="text" shape="circle" className="!h-8 !w-8 !min-w-8" style={iconButtonStyle} icon={<Settings2 className="size-4" />} onClick={() => setSettingsOpen(true)} />
                        </Tooltip>
                        <Tooltip title="收起对话">
                            <Button type="text" shape="circle" aria-label="收起对话" className="!h-8 !w-8 !min-w-8" style={iconButtonStyle} icon={<PanelRightClose className="size-4" />} onClick={collapse} />
                        </Tooltip>
                    </div>
                </div>

                <div ref={messageListRef} className="thin-scrollbar min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4">
                    {view === "history" ? (
                        <AssistantHistory
                            sessions={historySessions}
                            activeSession={activeSession}
                            checkedIds={checkedChatIds.filter((id) => historySessions.some((session) => session.id === id))}
                            onToggleChecked={(id, checked) => setCheckedChatIds((previous) => (checked ? [...new Set([...previous, id])] : previous.filter((item) => item !== id)))}
                            onOpen={(id) => {
                                commitSessions(sessionsRef.current, id);
                                setSelectedSkills([]);
                                setView("chat");
                            }}
                            onRename={(id, title) => updateSession(id, (session) => ({ ...session, title, updatedAt: new Date().toISOString() }))}
                            onDelete={(id) => setDeleteChatIds([id])}
                        />
                    ) : messages.length ? (
                        <AssistantMessages messages={messages} nodeById={nodeById} onFocusNode={onFocusNode} onRetry={retryMessage} agentLabel={mode === "dsh" ? "DeepSeek" : "Agent"} />
                    ) : (
                        <div className="flex h-full flex-col items-center justify-center px-8 text-center">
                            <div className="grid size-12 place-items-center rounded-2xl" style={{ background: theme.node.fill }}>
                                <Sparkles className="size-5" />
                            </div>
                            <div className="mt-4 text-base font-medium">从一个想法开始</div>
                            <div className="mt-2 max-w-[260px] text-sm leading-6 opacity-55">描述故事、宣传片或现有素材，Agent 会与你沟通并直接操作当前画布</div>
                        </div>
                    )}
                </div>

                {(mode === "api" ? pendingDelete : localAgentApproval.confirmations.length) ? (
                    <div className="thin-scrollbar max-h-[50%] shrink-0 space-y-2 overflow-y-auto pb-2">
                        {mode === "api" && pendingDelete ? (
                            <AssistantPanelCard
                                title={`删除「${pendingDelete.title}」？`}
                                actions={[
                                    { label: "取消", onClick: () => settleDeleteConfirmation(false) },
                                    { label: "确认删除", danger: true, onClick: () => settleDeleteConfirmation(true) },
                                ]}
                            >
                                <div className="text-xs opacity-55">相关连线和任务记录将按现有逻辑清理</div>
                            </AssistantPanelCard>
                        ) : null}
                        {mode !== "api"
                            ? localAgentApproval.confirmations.map((confirmation) => (
                                  <AssistantPanelCard key={confirmation.id} title={confirmation.title} actions={confirmation.actions}>
                                      {confirmation.content}
                                  </AssistantPanelCard>
                              ))
                            : null}
                    </div>
                ) : null}
                {view === "chat" && mode !== "dsh" ? <label className="flex items-center gap-2 px-3 py-1 text-xs" style={{ color: theme.node.muted }} title="按本轮任务加载剧本、资产、分镜等精炼资料；关闭不影响手选Skill与工具执行规则">
                    <input type="checkbox" checked={agentConfig.automaticCreativeMethods !== false} disabled={isRunning} onChange={(event) => onAgentConfigChange({ automaticCreativeMethods: event.target.checked })} />
                    自动创作辅助
                </label> : null}
                {view === "chat" ? (<>
                    {activeSession?.agentState.workflow && <CanvasSceneWorkflow flow={activeSession.agentState.workflow} busy={isRunning || continuationBusy} onChange={workflow => updateSession(activeSession.id, current => ({...current, agentState:{...current.agentState,workflow}}))}/>}
                    <CanvasAssistantComposer
                        prompt={prompt}
                        isRunning={isRunning}
                        continuousProduction={continuousProduction}
                        onContinuousProductionChange={setContinuousProduction}
                        modelControls={apiModelControls}
                        references={composerReferences}
                        availableReferences={resourceReferences}
                        pendingReferences={pendingReferences}
                        selectedSkills={selectedSkills}
                        agentConfig={agentConfig}
                        onAgentConfigChange={onAgentConfigChange}
                        onPromptChange={setPrompt}
                        onSkillSelect={selectComposerSkill}
                        onSkillRemove={removeComposerSkill}
                        onReferenceIdsChange={(ids) => {
                            consumedReferenceNodeClickVersionRef.current = referenceNodeClick.version;
                            const removedSelectedIds = composerReferenceIds.filter((id) => selectedNodeIds.has(id) && !ids.includes(id));
                            if (removedSelectedIds.length) setRemovedReferenceIds((previous) => new Set([...previous, ...removedSelectedIds]));
                            updateComposerReferenceIds(ids);
                        }}
                        onSubmit={submit}
                        onStop={() => abortRef.current?.abort()}
                        onOpenUpload={onOpenUpload}
                        onOpenDocument={() => documentInputRef.current?.click()}
                        onDropDocuments={(files) => void uploadDocuments(files)}
                        onOpenAssets={onOpenAssets}
                        onPasteImage={onPasteImage}
                    />
                </>) : null}
                <input ref={documentInputRef} type="file" accept={ASSISTANT_DOCUMENT_ACCEPT} multiple className="hidden" onChange={(event) => void uploadDocuments(event.currentTarget.files)} />

                <Modal
                    title="Agent 设置"
                    open={settingsOpen}
                    centered
                    width={640}
                    onCancel={() => setSettingsOpen(false)}
                    styles={{ body: { maxHeight: "72vh", overflowY: "auto" } }}
                    footer={
                        <Button type="primary" onClick={() => setSettingsOpen(false)}>
                            完成
                        </Button>
                    }
                >
                    <div className="flex items-center justify-between gap-6 py-2">
                        <div className="min-w-0">
                            <div className="text-sm font-medium">Agent 运行模式</div>
                            <div className="mt-1 text-xs leading-5 opacity-55">普通模式由网页运行；本地模式由 DeepSeek Harness 运行</div>
                        </div>
                        <Segmented
                            value={mode}
                            options={[{ label: "普通", value: "api" }, { label: "DeepSeek", value: "dsh" }]}
                            onChange={(value) => switchAgentMode(value as NonNullable<CanvasAgentConfig["mode"]>)}
                        />
                    </div>
                    {mode === "dsh" ? (
                        <div className="mt-3 border-t border-black/5 pt-3">
                            <div className="mb-2 text-sm font-medium">DeepSeek Harness 连接</div>
                            <CanvasLocalAgentConnectView agent={localAgent} runtime={localRuntime} onChat={() => setSettingsOpen(false)} />
                        </div>
                    ) : null}
                    {mode === "api" ? (
                        <div className="flex items-center justify-between gap-6 py-2">
                            <div className="min-w-0">
                                <div className="text-sm font-medium">文本接口</div>
                                <div className="mt-1 text-xs leading-5 opacity-55">选择使用 Chat Completions 或 Responses 接口</div>
                            </div>
                            <Segmented
                                value={agentConfig.textApiMode}
                                options={[
                                    { label: "Chat", value: "chat" },
                                    { label: "Responses", value: "responses" },
                                ]}
                                onChange={(textApiMode) => onAgentConfigChange({ textApiMode: textApiMode as CanvasAgentConfig["textApiMode"] })}
                            />
                        </div>
                    ) : null}
                    {mode === "api" ? (
                        <div className="flex items-center justify-between gap-6 py-2">
                            <div className="min-w-0">
                                <div className="text-sm font-medium">流式响应</div>
                                <div className="mt-1 text-xs leading-5 opacity-55">开启后以流式读取文本模型回复</div>
                            </div>
                            <Switch checked={agentConfig.textStreaming === true} onChange={(textStreaming) => onAgentConfigChange({ textStreaming })} />
                        </div>
                    ) : null}
                    {mode === "api" ? (
                        <div className="space-y-3 border-t border-black/5 py-3">
                            <div className="text-sm font-medium">所选模型上下文预算</div>
                            <div className="text-xs opacity-70">图片输入：{supportsCanvasAgentImageInput(budgetModel, budgetConfig) ? "已启用；仅发送本轮引用的图片" : "未启用；可由管理员在管理模型中配置看图能力"}</div>
                            <div className="break-all text-xs opacity-55">{budgetModel} · {serviceContextLoading ? "正在读取管理员配置的模型容量" : serviceContextAvailable ? "上下文容量由管理员渠道配置" : "管理员未提供容量，当前按系统默认值估算"}</div>
                            <div className="text-xs leading-5 opacity-70">
                                预算窗口 {appliedBudget ? appliedBudget.contextWindow.toLocaleString("en-US") : "未确定"} Token · 可用输入 {appliedBudget ? appliedBudget.inputBudget.toLocaleString("en-US") : "未确定"} Token · 压缩摘要上限 16,000 Token
                            </div>
                            <label className="flex items-center justify-between gap-3 text-sm">输出预留（含思考）<InputNumber aria-label="输出预留（含思考）" min={1024} max={131072} precision={0} value={displayedBudget.maxTokens} onChange={(value) => draftBudget("maxTokens", value)} onBlur={() => changeBudget("maxTokens", budgetDraft?.key === budgetKey ? budgetDraft.maxTokens : displayedBudget.maxTokens ?? 32768)} /></label>
                            <div className="text-xs leading-5 opacity-55">16,000 是历史摘要的长度上限，不是模型上下文窗口。接近实际输入预算时才会压缩历史，接口读取失败时不会沿用旧的浏览器容量。</div>
                        </div>
                    ) : null}
                    <div className="flex items-center justify-between gap-6 py-2">
                        <div className="min-w-0">
                            <div className="text-sm font-medium">自动生成图片/视频/音频</div>
                            <div className="mt-1 text-xs leading-5 opacity-55">开启后，Agent 可直接提交图片/视频/音频生成，无需再次确认</div>
                        </div>
                        <Switch checked={agentConfig.autoGenerateMedia} onChange={(autoGenerateMedia) => onAgentConfigChange({ autoGenerateMedia })} />
                    </div>
                </Modal>

                <Modal title="梳理并续做" open={continuationOpen} onCancel={() => !continuationBusy && setContinuationOpen(false)}
                    onOk={continueWork} okText="创建续做" cancelText="取消" confirmLoading={continuationBusy}
                    okButtonProps={{ disabled: !continuationGoal.trim() || !continuationIds.length || (continuationNewCanvas && nodes.some(n => n.metadata?.status === "loading" || n.metadata?.status === "stopping")) }} width={640}>
                    <div className="space-y-4 py-3">
                        <p className="text-sm opacity-70">只带续做需要的节点到新画布，原画布保留完整内容。创建后核对续做目标并发送。选择“当前画布”仅重置会话上下文，不删除或减少画布节点。</p>
                        <label className="block text-sm">接下来要完成什么
                            <textarea aria-label="续做目标" value={continuationGoal} onChange={e => setContinuationGoal(e.target.value)} rows={4} className="mt-2 w-full rounded-lg border bg-transparent p-3" disabled={continuationBusy} />
                        </label>
                        <div><div className="mb-2 text-sm">续做位置</div><Segmented value={continuationNewCanvas ? "new" : "current"} onChange={value => setContinuationNewCanvas(value === "new")} disabled={continuationBusy} options={[{ label: "新画布 · 精简节点（推荐）", value: "new" }, { label: "当前画布 · 仅换会话", value: "current" }]} /></div>
                        <div><div className="mb-2 text-sm">继承素材与文档</div><Select mode="multiple" showSearch optionFilterProp="label" value={continuationIds} onChange={setContinuationIds} style={{ width: "100%" }} maxTagCount={4} disabled={continuationBusy}
                            options={[...nodes, ...continuationDocs].filter(n => n.type !== CanvasNodeType.Group).map(n => ({ value: n.id, label: n.title + " · " + ({ success: "已完成", loading: "生成中", stopping: "停止中", stopped: "已停止", error: "失败", idle: "未生成" }[n.metadata?.status || "idle"]) }))} /></div>
                        <Button size="small" disabled={continuationBusy} onClick={() => activeSession && setContinuationIds([...suggestedContinuationNodes(nodes, activeSession, []), ...continuationDocs.map(n => n.id)])}>使用精简推荐</Button>
                        <div role="status" className="rounded-lg border p-3 text-sm space-y-1">
                            {continuationNewCanvas ? <><p>原画布 {nodes.length} 个节点 → 新画布 {continuationCarried.length + 1} 个节点（含 1 个交接节点）。</p><p>带入 {continuationCarried.length} 个，其余 {Math.max(0, continuationTotal - continuationCarried.length)} 个留在原画布，原始素材不删除。</p></> : <><p>当前画布仍有 {nodes.length + 1} 个节点（新增 1 个交接节点）。</p><p>只将 {continuationCarried.length} 个节点放入续做目录；本操作不精简画布。</p></>}
                        </div>
                        {continuationNewCanvas && continuationCarried.length >= continuationTotal ? <p role="alert" className="text-sm">当前选中了全部节点，新画布不会减少节点。可点击“使用精简推荐”，或移除不再需要的素材。</p> : null}
                        <p className="text-xs opacity-65">默认推荐核心参考、最新剧本和当前未完成节点；已完成媒体作为独立文件复用，不再追溯整条历史生成链。需要重做或重新剪辑的素材请手动加入。</p>
                        {continuationNewCanvas && nodes.some(n => n.metadata?.status === "loading" || n.metadata?.status === "stopping") ? <p role="alert" className="text-sm text-amber-600">原画布还有生成任务运行中。请先在当前画布续做，以免丢失任务跟踪；生成完成后可再创建续做画布。</p> : null}
                    </div>
                </Modal>
                <Modal
                    title="删除对话记录？"
                    open={deleteChatIds.length > 0}
                    centered
                    onCancel={() => setDeleteChatIds([])}
                    footer={
                        <>
                            <Button onClick={() => setDeleteChatIds([])}>取消</Button>
                            <Button
                                danger
                                type="primary"
                                onClick={async () => {
                                    try {
                                        await removeSessions(deleteChatIds);
                                        setDeleteChatIds((current) => (current === deleteChatIds ? [] : current));
                                    } catch (error) {
                                        appMessage.error(error instanceof Error ? error.message : "删除会话失败");
                                    }
                                }}
                            >
                                删除
                            </Button>
                        </>
                    }
                >
                    <p className="text-sm opacity-60">将删除 {deleteChatIds.length} 条对话记录，此操作不可撤销</p>
                </Modal>
            </motion.aside>
        </motion.div>
    );
}

function AssistantPanelCard({ title, children, actions }: { title: string; children: ReactNode; actions: PanelCardAction[] }) {
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    return (
        <section className="mx-2 overflow-hidden rounded-xl border" style={{ background: theme.node.fill, borderColor: theme.node.stroke }} aria-label={title}>
            <div className="min-w-0 px-3 py-2.5">
                <div className="break-words text-sm font-medium">{title}</div>
                <div className="mt-1">{children}</div>
            </div>
            <div className="flex border-t" style={{ borderColor: theme.node.stroke }}>
                {actions.map((action, index) => (
                    <button
                        key={action.label}
                        type="button"
                        className={cn("h-9 min-w-0 flex-1 cursor-pointer bg-transparent text-sm", index > 0 && "border-l", action.danger && "font-medium")}
                        style={{ borderColor: theme.node.stroke, color: action.danger ? "#ef4444" : theme.node.text }}
                        onClick={action.onClick}
                    >
                        {action.label}
                    </button>
                ))}
            </div>
        </section>
    );
}

const ASSISTANT_MARKDOWN_COMPONENTS: Components = {
    a: ({ node: _node, ...props }) => <a {...props} target="_blank" rel="noreferrer" className="font-medium underline underline-offset-4" />,
};

function AssistantMarkdown({ children, components }: { children: string; components: Components }) {
    const theme = canvasThemes[useThemeStore((state) => state.theme)];

    return (
        <div
            className={cn(
                "min-w-0 whitespace-normal break-words",
                "[&_p]:my-2 [&_p:first-child]:mt-0 [&_p:last-child]:mb-0",
                "[&_h1]:mb-2 [&_h1]:mt-4 [&_h1]:text-lg [&_h1]:font-semibold [&_h1:first-child]:mt-0",
                "[&_h2]:mb-2 [&_h2]:mt-4 [&_h2]:text-base [&_h2]:font-semibold [&_h2:first-child]:mt-0",
                "[&_h3]:mb-1.5 [&_h3]:mt-3 [&_h3]:font-semibold [&_h3:first-child]:mt-0",
                "[&_h4]:my-2 [&_h4]:font-semibold",
                "[&_ul]:my-2 [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:my-2 [&_ol]:list-decimal [&_ol]:pl-5 [&_li]:my-1",
                "[&_blockquote]:my-2 [&_blockquote]:border-l-2 [&_blockquote]:border-[color:var(--agent-markdown-border)] [&_blockquote]:pl-3 [&_blockquote]:opacity-80",
                "[&_hr]:my-3 [&_hr]:border-0 [&_hr]:border-t [&_hr]:border-[color:var(--agent-markdown-border)]",
                "[&_code]:rounded [&_code]:bg-[var(--agent-markdown-surface)] [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-[0.85em]",
                "[&_pre]:my-2 [&_pre]:overflow-x-auto [&_pre]:rounded-lg [&_pre]:bg-[var(--agent-markdown-surface)] [&_pre]:p-3",
                "[&_pre_code]:bg-transparent [&_pre_code]:p-0",
                "[&_table]:my-2 [&_table]:w-full [&_table]:border-collapse [&_th]:border-b [&_th]:border-[color:var(--agent-markdown-border)] [&_th]:px-2 [&_th]:py-1.5 [&_th]:text-left [&_td]:border-b [&_td]:border-[color:var(--agent-markdown-border)] [&_td]:px-2 [&_td]:py-1.5",
            )}
            style={
                {
                    "--agent-markdown-surface": theme.toolbar.itemHover,
                    "--agent-markdown-border": theme.node.stroke,
                } as CSSProperties
            }
        >
            <ReactMarkdown remarkPlugins={[remarkGfm]} components={components} skipHtml>
                {children}
            </ReactMarkdown>
        </div>
    );
}

function AssistantMessages({
    messages,
    nodeById,
    onFocusNode,
    onRetry,
    agentLabel,
}: {
    messages: CanvasAssistantMessage[];
    nodeById: ReadonlyMap<string, CanvasNodeData>;
    onFocusNode: (nodeId: string) => void;
    onRetry: (message: CanvasAssistantMessage) => void;
    agentLabel: string;
}) {
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const copyText = useCopyText();
    const markdownComponents = useMemo<Components>(
        () => ({
            ...ASSISTANT_MARKDOWN_COMPONENTS,
            code: ({ node, className, children, ...props }) => {
                const canvasNode = nodeById.get(String(children).trim());
                if (node?.position?.start.line === node?.position?.end.line && canvasNode) {
                    const { Icon, label: typeLabel } = ASSISTANT_NODE_TYPE_META[canvasNode.type] || UNKNOWN_ASSISTANT_NODE_TYPE_META;
                    const hasImage = isCanvasImageNodeType(canvasNode.type) && canvasNode.metadata?.content;
                    return (
                        <span className="my-1 flex w-full min-w-0 items-center rounded-lg transition-opacity hover:opacity-80" style={{ background: theme.toolbar.itemHover }}>
                            <button type="button" onClick={() => onFocusNode(canvasNode.id)} className="flex min-w-0 flex-1 items-center gap-3 px-2 py-2 text-left outline-none" title={`定位到画布节点：${canvasNode.title || typeLabel}`}>
                                <span className="grid size-10 shrink-0 place-items-center overflow-hidden rounded-md">
                                    {hasImage ? <img src={canvasNode.metadata?.content} alt={canvasNode.title || typeLabel} className="size-full object-cover" /> : <Icon className="size-5 opacity-60" />}
                                </span>
                                <span className="min-w-0 flex-1 space-y-0.5">
                                    <span className="block truncate text-sm font-medium leading-snug">{canvasNode.title || `${typeLabel}节点`}</span>
                                    <span className="block truncate text-xs leading-snug opacity-50">{canvasNode.type === CanvasNodeType.Text ? canvasNode.metadata?.content || canvasNode.metadata?.prompt || "" : typeLabel}</span>
                                </span>
                                {canvasNode.metadata?.status && canvasNode.metadata.status !== "idle" ? (
                                    <span className="size-1.5 shrink-0 rounded-full" style={{ background: ASSISTANT_NODE_STATUS_COLOR[canvasNode.metadata.status] || "transparent" }} />
                                ) : null}
                            </button>
                        </span>
                    );
                }
                return (
                    <code {...props} className={className}>
                        {children}
                    </code>
                );
            },
        }),
        [nodeById, onFocusNode, theme],
    );
    let previousUserSkills: CanvasAgentSkillSelection[] = [];

    return (
        <>
            {messages.map((message) => {
                const running = message.status === "thinking" || message.status === "running";
                const showSkills = message.skillsSelected ?? Boolean(message.skills?.length && !sameSkillSelections(message.skills, previousUserSkills));
                if (message.role === "user") previousUserSkills = message.skills || [];
                return (
                    <div key={message.id} className={cn("flex flex-col gap-2", message.role === "user" ? "items-end" : "items-start")}>
                        {message.role === "assistant" && message.methodSummary ? <div className="max-w-full whitespace-normal break-words text-xs" style={{ color: theme.node.muted }}>{message.methodSummary}</div> : null}
                        {message.text ? (
                            <div
                                className="max-w-[88%] whitespace-pre-wrap rounded-2xl px-3 py-2 text-sm leading-6"
                                style={
                                    message.role === "user"
                                        ? { background: theme.toolbar.activeBg, color: theme.toolbar.activeText }
                                        : message.status === "error"
                                          ? { background: theme.node.fill, color: theme.node.text }
                                          : { background: theme.node.fill, color: theme.node.text }
                                }
                            >
                                {message.role === "assistant" ? (
                                    <div className="mb-1 flex items-center gap-1.5 text-xs opacity-60">
                                        <Bot className="size-3.5" />
                                        {agentLabel}
                                    </div>
                                ) : null}
                                {message.role === "assistant" ? <AssistantMarkdown components={markdownComponents}>{message.text}</AssistantMarkdown> : <UserMessageContent message={message} showSkills={showSkills} />}
                            </div>
                        ) : null}
                        {running ? <CanvasAgentActivityCard activity={message.activity} status={message.status} skillNames={message.activitySkills} toolTrace={message.toolTrace} runtimeLabel={agentLabel} /> : null}
                        {!running && message.role === "assistant" && message.toolTrace?.length ? <details className="max-w-[88%] text-xs leading-5" style={{ color: theme.node.muted }}>
                            <summary className="cursor-pointer select-none">本轮操作记录 · {message.toolTrace.length}项</summary>
                            <ol className="mt-1 list-decimal space-y-1 pl-5">{message.toolTrace.map((entry, index) => <li className="break-words" key={`${message.id}-trace-${index}`}>{entry}</li>)}</ol>
                        </details> : null}
                        {message.role === "user" && message.activity ? <div role="status" className="text-xs" style={{ color: theme.node.muted }}>{message.activity}</div> : null}
                        {!running && message.text ? (
                            <div className="flex gap-1">
                                <Button shape="circle" size="small" style={{ borderColor: theme.node.stroke }} icon={<Copy className="size-3.5" />} onClick={() => copyText(message.text, "消息已复制")} title="复制" />
                                {message.role === "assistant" ? <Button shape="circle" size="small" style={{ borderColor: theme.node.stroke }} icon={<RotateCcw className="size-3.5" />} onClick={() => onRetry(message)} title="重试" /> : null}
                            </div>
                        ) : null}
                    </div>
                );
            })}
        </>
    );
}

function AssistantHistory({
    sessions,
    activeSession,
    checkedIds,
    onToggleChecked,
    onOpen,
    onRename,
    onDelete,
}: {
    sessions: CanvasAssistantSession[];
    activeSession: CanvasAssistantSession | null;
    checkedIds: string[];
    onToggleChecked: (id: string, checked: boolean) => void;
    onOpen: (id: string) => void;
    onRename: (id: string, title: string) => void;
    onDelete: (id: string) => void;
}) {
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const [editingId, setEditingId] = useState<string | null>(null);

    return (
        <div className="space-y-1">
            {sessions.map((session) => (
                <div key={session.id} className="group flex items-center gap-2 rounded-lg px-2 py-1.5 transition" style={session.id === activeSession?.id ? { background: theme.node.fill } : undefined}>
                    <input type="checkbox" className="size-4" style={{ accentColor: theme.node.text }} checked={checkedIds.includes(session.id)} onChange={(event) => onToggleChecked(session.id, event.target.checked)} />
                    <div className="min-w-0 flex-1 text-sm">
                        {editingId === session.id ? (
                            <input
                                autoFocus
                                defaultValue={session.title}
                                onBlur={(event) => {
                                    const title = event.currentTarget.value.trim();
                                    if (title && title !== session.title) onRename(session.id, title);
                                    setEditingId(null);
                                }}
                                onKeyDown={(event) => event.key === "Enter" && event.currentTarget.blur()}
                                className="block w-full rounded-sm bg-transparent outline-none"
                                style={{ color: theme.node.text, boxShadow: `inset 0 0 0 1px ${theme.node.muted}` }}
                            />
                        ) : (
                            <button type="button" className="block w-full text-left" onClick={() => onOpen(session.id)}>
                                <span className="block truncate">{session.title}</span>
                            </button>
                        )}
                        <span className="block text-xs opacity-50">{session.messages.length} 条消息</span>
                    </div>
                    <Button type="text" shape="circle" size="small" className="opacity-0 transition group-hover:opacity-100" icon={<Pencil className="size-3.5" />} onClick={() => setEditingId(session.id)} title="重命名" />
                    <Button type="text" shape="circle" size="small" className="opacity-0 transition group-hover:opacity-100" icon={<Trash2 className="size-3.5" />} onClick={() => onDelete(session.id)} title="删除" />
                </div>
            ))}
        </div>
    );
}

function UserMessageContent({ message, showSkills }: { message: CanvasAssistantMessage; showSkills: boolean }) {
    const references = useMemo(() => message.references?.map(assistantToPromptReference) || [], [message.references]);
    return <CanvasPromptChipInput value={message.text} references={references} skills={showSkills ? message.skills : undefined} onChange={ignorePromptChange} readOnly />;
}

function ignorePromptChange() {}

function sameSkillSelections(left: CanvasAgentSkillSelection[] = [], right: CanvasAgentSkillSelection[] = []) {
    return left.length === right.length && left.every((skill, index) => skill.id === right[index]?.id && skill.source === right[index]?.source);
}

function nodeToReference(node: CanvasNodeData, resource: CanvasResourceReference): CanvasAssistantReference | null {
    const content = assistantReferenceContentFromNode(node);
    return content ? { id: node.id, type: node.type, title: node.title, label: resource.label, ...content } : null;
}

function createSession(provider: "api" | "codex" | "dsh", sceneId?: SceneId): CanvasAssistantSession {
    const now = new Date().toISOString();
    return {
        id: nanoid(),
        provider,
        title: "新对话",
        messages: [],
        agentState: { ...createCanvasAgentState(), ...(sceneId ? { workflow: newWorkflow(sceneId, nanoid()) } : {}) },
        protocolMessages: [],
        createdAt: now,
        updatedAt: now,
    };
}

