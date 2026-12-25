/**
 * 文件职责：集中管理画布项目状态、本机草稿恢复和服务器自动保存。
 */

import { create } from "zustand";
import { nanoid } from "nanoid";
import { localForageStorage, localDraftKeys } from "@/lib/localforage-storage";
import { deleteCanvasProjects, getCanvasProject, listCanvasProjects, saveCanvasProject } from "@/services/api/canvas-tasks";
import { useUserStore } from "@/stores/use-user-store";
import { ApiRequestError } from "@/services/api/request";
import { normalizeCanvasAgentSessions } from "../agent/canvas-agent-session-compat";
import type { CanvasBackgroundMode } from "@/lib/canvas-theme";
import type { CanvasAgentConfig, CanvasAssistantSession, CanvasConnection, CanvasNodeData, CanvasPendingAgentRequest, ViewportTransform } from "../types";
import { canvasValueEqual } from "../utils/canvas-sync";
import { canvasDraftFingerprint, canvasSaveIssue, sameCanvasDraft, uniqueCanvasDrafts, type CanvasSaveIssue } from "../utils/canvas-save-feedback";

export type CanvasSidePanelState = {
    open: boolean;
    width: number;
};

export const DEFAULT_CANVAS_SIDE_PANEL: CanvasSidePanelState = { open: true, width: 280 };
export const DEFAULT_CANVAS_AGENT_PANEL: CanvasSidePanelState = { open: false, width: 464 };

export type CanvasProject = {
    id: string;
    title: string;
    createdAt: string;
    updatedAt: string;
    serverRevision?: number;
    recoveryOf?: string;
    recoveryDraftKey?: string;
    nodes: CanvasNodeData[];
    connections: CanvasConnection[];
    chatSessions: CanvasAssistantSession[];
    activeChatId: string | null;
    agentConfig: CanvasAgentConfig | null;
    autoTitlePending: boolean;
    pendingAgentRequest?: CanvasPendingAgentRequest;
    backgroundMode: CanvasBackgroundMode;
    showImageInfo: boolean;
    viewport: ViewportTransform;
    sidePanel: CanvasSidePanelState;
    agentPanel: CanvasSidePanelState;
    isSummary?: boolean;
    nodeCount?: number;
    connectionCount?: number;
};

export type CanvasLeaseState = { status: "checking" | "editable" | "readonly" | "offline" | "session_lost"; generation: number; expiresAt: number; error?: string };
type CanvasStore = {
    leases: Record<string, CanvasLeaseState>;
    recoveryDrafts: CanvasProject[];
    beginEditing: (id: string) => void;
    endEditing: (id: string) => void;
    claimEditor: (id: string, takeover?: boolean) => Promise<void>;
    recoverDraft: (draftId: string) => Promise<string>;
    preserveDraft: (id: string) => void;
    discardRecoveryDrafts: (drafts: CanvasProject[]) => Promise<void>;
    hydrated: boolean;
    projectListLoaded: boolean;
    ownerId: string;
    projects: CanvasProject[];
    dirtyProjectIds: Record<string, boolean>;
    savingProjectIds: Record<string, boolean>;
    savedAt: Record<string, string>;
    syncErrors: Record<string, string>;
    saveIssues: Record<string, CanvasSaveIssue>;
    copyProject: (id: string) => Promise<string>;
    loadError: string;
    localSaveError: string;
    editorVersions: Record<string, number>;
    createProject: (title?: string, options?: { agentConfig?: CanvasAgentConfig; pendingAgentRequest?: CanvasPendingAgentRequest }) => string;
    importProject: (project: Partial<CanvasProject>) => string;
    openProject: (id: string) => CanvasProject | null;
    renameProject: (id: string, title: string) => Promise<void>;
    deleteProjects: (ids: string[]) => Promise<void>;
    updateProject: (id: string, patch: Partial<Pick<CanvasProject, "nodes" | "connections" | "chatSessions" | "activeChatId" | "agentConfig" | "autoTitlePending" | "backgroundMode" | "showImageInfo" | "viewport" | "sidePanel" | "agentPanel" | "pendingAgentRequest">>) => void;
    loadAccount: (token: string, userId?: string, focusedProjectId?: string) => Promise<void>;
    saveProject: (id: string, automatic?: boolean) => Promise<void>;
    readServerProject: (id: string) => Promise<CanvasProject>;
    restoreServerProject: (project: CanvasProject) => Promise<void>;
};

const initialViewport: ViewportTransform = { x: 0, y: 0, k: 1 };
const CANVAS_STORE_KEY = "infinite-canvas:canvas_store";
type DraftState = Pick<CanvasStore, "projects" | "dirtyProjectIds" | "savedAt">;
let activeAccount = "";
let activeSession = 0;
let loadPromise: Promise<void> | null = null;
let recoveryRestoreComplete = true;
let localTimer: ReturnType<typeof setTimeout> | undefined;
let localWriteQueue = Promise.resolve();
let localPendingOwner = "";
const localDirtyProjectIds = new Set<string>();
let localRecoveryDirty = false;
const saves = new Map<string, Promise<void>>();
const editing = new Set<string>();
const documentEditorId = nanoid();
const autoTimers = new Map<string, ReturnType<typeof setTimeout>>();
const dirtySince = new Map<string, number>();
const pending = new Map<string, { snapshot: CanvasProject; operationId: string }>();
const suspended = new Set<string>();
const confirmedSnapshots = new Map<string, CanvasProject>();
const copies = new Map<string, { snapshot: CanvasProject; id: string; promise?: Promise<string> }>();
export async function ensureCanvasTaskSaved(projectId: string, nodeId: string, clientTaskId: string) {
    // Generation uses local committed state; autosave runs independently.
    const project = useCanvasStore.getState().openProject(projectId);
    if (!project?.nodes.some(node => node.id === nodeId && node.metadata?.clientTaskId === clientTaskId)) throw new Error("任务节点尚未准备完成");
    void flushCanvasLocalDrafts();
    void useCanvasStore.getState().saveProject(projectId, true).catch(() => {});
}
export async function ensureCanvasEditorReady(_id: string): Promise<void> {
    if (useUserStore.getState().sessionInvalid) throw new Error("登录已失效，请重新登录");
}
const journalPrefix = (owner: string) => CANVAS_STORE_KEY + ":project:" + owner + ":";
const journalKey = (owner: string, id: string) => journalPrefix(owner) + id + ":" + documentEditorId;
const emergencyKeySuffix = ":emergency";
const deletedKey = (owner: string, id: string) => CANVAS_STORE_KEY + ":deleted:" + owner + ":" + id;
const recoveryKey = (owner: string) => CANVAS_STORE_KEY + ":recovery:" + owner + ":" + documentEditorId;
const discardedPrefix = (owner: string) => CANVAS_STORE_KEY + ":discarded-draft:" + owner + ":";
let discardedDrafts = new Set<string>();
export function canEditCanvas(_id: string): boolean {
    return !useUserStore.getState().sessionInvalid;
}
function scheduleSave(id: string, delay = 1500) {
    if (suspended.has(id) || !useUserStore.getState().token) return;
    const old = autoTimers.get(id); if (old) clearTimeout(old);
    if (!dirtySince.has(id)) dirtySince.set(id, Date.now());
    const wait = Math.max(0, Math.min(delay, 10000 - (Date.now() - dirtySince.get(id)!)));
    autoTimers.set(id, setTimeout(() => {
        autoTimers.delete(id);
        if (suspended.has(id) || !useCanvasStore.getState().dirtyProjectIds[id] || useUserStore.getState().sessionInvalid) return;
        const savingToken = useUserStore.getState().token;
        void useCanvasStore.getState().saveProject(id, true).catch((error: unknown) => {
            if (useUserStore.getState().token !== savingToken) { scheduleSave(id, 0); return; }
            if (!canvasSaveIssue(error).retryable) { suspended.add(id); return; }
            dirtySince.set(id, Date.now());scheduleSave(id, 5000);
        });
    }, wait));
}
const draftKey = (owner: string) => CANVAS_STORE_KEY + ":account:" + owner;
const detail = (error: unknown) => error instanceof Error ? error.message : "未知错误";
async function readLocalDraftEntries(keys: string[]) {
    const entries: Array<{ key: string; raw: string | null }> = [];
    for (let index = 0; index < keys.length; index += 16) {
        entries.push(...await Promise.all(keys.slice(index, index + 16).map(async (key) => ({ key, raw: await localForageStorage.getItem(key) }))));
    }
    return entries;
}
const accountReady = (state: CanvasStore) => {
    const { token, user, isReady } = useUserStore.getState();
    const owner = token && user?.id ? user.id : "guest";
    return !useUserStore.getState().sessionInvalid && isReady && !(token && !user?.id) && state.hydrated && state.ownerId === owner && activeAccount === owner + ":" + token;
};
const isFullCanvasProject = (project: CanvasProject | undefined) => Boolean(project && !project.isSummary);
const sameSnapshot = (a: CanvasProject, b: CanvasProject) => {
    const content = (p: CanvasProject) => Object.fromEntries(Object.entries(p).filter(([key]) => key !== "serverRevision" && key !== "updatedAt" && key !== "recoveryDraftKey"));
    return canvasValueEqual(content(a), content(b));
};

export function flushCanvasLocalDrafts(): Promise<void> {
    if (localTimer) clearTimeout(localTimer);
    localTimer = undefined;
    const state = useCanvasStore.getState();
    if (!state.hydrated || !state.ownerId) return localWriteQueue;
    const owner = state.ownerId;
    if (localPendingOwner !== owner) {
        localPendingOwner = owner;
        localDirtyProjectIds.clear();
        localRecoveryDirty = false;
    }
    const projects = state.projects.filter((project) => localDirtyProjectIds.has(project.id));
    const records = projects.map((project) => ({ project, key: journalKey(owner, project.id), value: JSON.stringify({ project, dirty: state.dirtyProjectIds[project.id] === true, savedAt: state.savedAt[project.id] }) }));
    const recoverySnapshot = recoveryRestoreComplete && localRecoveryDirty ? state.recoveryDrafts : null;
    const recovered = recoverySnapshot ? JSON.stringify(recoverySnapshot) : null;
    if (!records.length && recovered === null) return localWriteQueue;
    localWriteQueue = localWriteQueue.then(async () => {
        try {
            for (const record of records) {
                await localForageStorage.setItem(record.key, record.value);
                try { await localForageStorage.removeItem(record.key + emergencyKeySuffix); } catch { /* The regular journal already holds the recoverable snapshot. */ }
            }
            if (recovered !== null) await localForageStorage.setItem(recoveryKey(owner), recovered);
            const latest = useCanvasStore.getState();
            if (localPendingOwner === owner && latest.ownerId === owner) {
                for (const record of records) {
                    const current = latest.projects.find((project) => project.id === record.project.id);
                    if (!current || current === record.project) localDirtyProjectIds.delete(record.project.id);
                }
                if (recoverySnapshot && latest.recoveryDrafts === recoverySnapshot) localRecoveryDirty = false;
                useCanvasStore.setState({ localSaveError: "" });
            }
        } catch (error) {
            if (useCanvasStore.getState().ownerId === owner) useCanvasStore.setState({ localSaveError: "本机草稿写入失败：" + detail(error) });
        }
    });
    return localWriteQueue;
}

function preserveClosingDrafts() {
    const state = useCanvasStore.getState();
    if (!state.hydrated || !state.ownerId) return;
    // Synchronous storage is only a small marker; full snapshots belong in IndexedDB.
    for (const project of state.projects) if (state.dirtyProjectIds[project.id]) {
        try {
            window.localStorage.setItem(journalKey(state.ownerId, project.id) + emergencyKeySuffix, JSON.stringify({ projectId: project.id, dirty: true, updatedAt: project.updatedAt }));
        } catch { /* Keep the page responsive; the IndexedDB journal remains the full recovery path. */ }
    }
    void flushCanvasLocalDrafts();
}

function markDirty(id: string) {
    scheduleSave(id);
    useCanvasStore.setState((state) => ({ dirtyProjectIds: { ...state.dirtyProjectIds, [id]: true } }));
}

export const useCanvasStore = create<CanvasStore>((set, get) => ({
    leases: {},
    recoveryDrafts: [],
    preserveDraft: (id) => {
        const project = get().openProject(id);
        if (!project || !get().dirtyProjectIds[id] || discardedDrafts.has(canvasDraftFingerprint(project))) return;
        const recoveryDraftKey = documentEditorId + ":" + id;
        if (!get().recoveryDrafts.some((draft) => sameSnapshot(draft, project))) {
            set((state) => ({ recoveryDrafts: [...state.recoveryDrafts.filter((draft) => draft.recoveryDraftKey !== recoveryDraftKey), { ...structuredClone(project), recoveryDraftKey }] }));
        }
    },
    discardRecoveryDrafts: async (drafts) => {
        const state = get();
        if (!state.hydrated || !state.ownerId) throw new Error("本机草稿尚未加载完成");
        const selected = drafts.filter(draft => state.recoveryDrafts.some(item => sameCanvasDraft(item, draft)));
        if (!selected.length) return;
        const owner = state.ownerId, session = activeSession;
        const fingerprints = new Set(selected.map(canvasDraftFingerprint));
        const matches = (project: CanvasProject) => fingerprints.has(canvasDraftFingerprint(project));
        // Queue after pending snapshots. Separate keys prevent simultaneous tabs
        // discarding different versions from overwriting each other's decisions.
        const deletion = localWriteQueue.then(async () => {
            for (const fingerprint of fingerprints) await localForageStorage.setItem(discardedPrefix(owner) + fingerprint, "1");
            for (const key of await localDraftKeys()) {
                const isRecovery = key.startsWith(CANVAS_STORE_KEY + ":recovery:" + owner + ":");
                const isJournal = key.startsWith(journalPrefix(owner));
                const isLegacy = key === draftKey(owner) || (key === CANVAS_STORE_KEY && await localForageStorage.getItem(CANVAS_STORE_KEY + ":legacy-owner") === owner);
                if (!isRecovery && !isJournal && !isLegacy) continue;
                const raw = await localForageStorage.getItem(key);
                if (!raw) continue;
                let record;
                try { record = JSON.parse(raw); } catch { continue; }
                if (isRecovery && Array.isArray(record)) {
                    const remaining = record.filter((draft: CanvasProject) => !matches(draft));
                    if (remaining.length !== record.length) await localForageStorage.setItem(key, JSON.stringify(remaining));
                } else if (isJournal && record.project?.id && matches(record.project)) {
                    // Keep the active page's working backup and all live canvases.
                    if (key !== journalKey(owner, record.project.id)) await localForageStorage.removeItem(key);
                } else if (isLegacy && record.state?.projects) {
                    const remaining = record.state.projects.filter((draft: CanvasProject) => !matches(draft));
                    if (remaining.length !== record.state.projects.length) await localForageStorage.setItem(key, JSON.stringify({ ...record, state: { ...record.state, projects: remaining } }));
                }
            }
            if (activeSession === session) {
                fingerprints.forEach(fingerprint => discardedDrafts.add(fingerprint));
                set(current => ({ recoveryDrafts: current.recoveryDrafts.filter(draft => !matches(draft)) }));
            }
        });
        localWriteQueue = deletion.catch(() => {});
        try { await deletion; }
        catch (error) { throw new Error("本机草稿清理未完成，请重试：" + detail(error)); }
        if (activeSession === session) await flushCanvasLocalDrafts();
    },
    beginEditing: (id) => { editing.add(id); },
    endEditing: (id) => { editing.delete(id); void flushCanvasLocalDrafts(); },
    // Compatibility only; no remote lock is acquired.
    claimEditor: async (_id, _takeover = false) => {},
    recoverDraft: async (draftId) => {
        const draft = get().recoveryDrafts.find((p) => p.recoveryOf === draftId || p.id === draftId);
        if (!draft) throw new Error("恢复草稿不存在");
        // Recovery always creates an independent canvas; it never overwrites cloud.
        return get().importProject({ ...draft, title: draft.title + "（恢复草稿）" });
    },
    hydrated: false,
    projectListLoaded: false,
    ownerId: "",
    projects: [],
    dirtyProjectIds: {},
    savingProjectIds: {},
    savedAt: {},
    syncErrors: {},
    saveIssues: {},
    copyProject: async (id) => {
        const project = get().openProject(id);
        if (!project) throw new Error("画布不存在");
        const key = activeSession + ":" + id;
        let copy = copies.get(key);
        if (!copy || !sameCanvasDraft(copy.snapshot, project)) {
            copy = { snapshot: structuredClone(project), id: get().importProject({ ...project, title: project.title + "（另存副本）" }) };
            copies.set(key, copy);
        }
        if (copy.promise) return copy.promise;
        const current = copy;
        current.promise = get().saveProject(current.id).then(() => { copies.delete(key); return current.id; }).finally(() => { current.promise = undefined; });
        return current.promise;
    },
    loadError: "",
    localSaveError: "",
    editorVersions: {},
    createProject: (title = "未命名画布", options) => {
        if (!accountReady(get())) throw new Error("当前账号画布尚未加载，请稍后重试");
        const now = new Date().toISOString();
        const id = nanoid();
        const project: CanvasProject = {
            id,
            title,
            createdAt: now,
            updatedAt: now,
            nodes: [],
            connections: [],
            chatSessions: [],
            activeChatId: null,
            agentConfig: options?.agentConfig || null,
            autoTitlePending: true,
            pendingAgentRequest: options?.pendingAgentRequest,
            backgroundMode: "lines",
            showImageInfo: false,
            viewport: initialViewport,
            sidePanel: DEFAULT_CANVAS_SIDE_PANEL,
            agentPanel: options?.pendingAgentRequest ? { ...DEFAULT_CANVAS_AGENT_PANEL, open: true } : DEFAULT_CANVAS_AGENT_PANEL,
        };
        set((state) => ({
            projects: [project, ...state.projects],
        }));
        markDirty(project.id);
        return id;
    },
    importProject: (source) => {
        if (!accountReady(get())) throw new Error("当前账号画布尚未加载，请稍后重试");
        const now = new Date().toISOString();
        const project: CanvasProject = {
            id: nanoid(),
            title: source.title || "导入画布",
            createdAt: source.createdAt || now,
            updatedAt: now,
            nodes: source.nodes || [],
            connections: source.connections || [],
            chatSessions: normalizeCanvasAgentSessions(source.chatSessions, true),
            activeChatId: source.activeChatId || null,
            agentConfig: source.agentConfig || null,
            autoTitlePending: false,
            backgroundMode: source.backgroundMode || "lines",
            showImageInfo: source.showImageInfo || false,
            viewport: source.viewport || initialViewport,
            sidePanel: source.sidePanel || DEFAULT_CANVAS_SIDE_PANEL,
            agentPanel: source.agentPanel || DEFAULT_CANVAS_AGENT_PANEL,
        };
        set((state) => ({
            projects: [project, ...state.projects],
        }));
        markDirty(project.id);
        return project.id;
    },
    openProject: (id) =>
        get().projects.find((item) => item.id === id) || null,
    renameProject: async (id, title) => {
        if (!accountReady(get()) || (get().leases[id] && !canEditCanvas(id))) return;
        let project = get().projects.find(
            (item) => item.id === id,
        );
        if (!project) return;
        if (project.isSummary) {
            const token = useUserStore.getState().token;
            const session = activeSession;
            project = await getCanvasProject(token, id);
            if (session !== activeSession || token !== useUserStore.getState().token || !accountReady(get())) return;
        }
        const nextProject = {
            ...project,
            title: title.trim() || project.title,
            autoTitlePending: false,
            updatedAt: new Date().toISOString(),
        };
        set((state) => ({
            projects: state.projects.map((item) =>
                item.id === id ? nextProject : item,
            ),
        }));
        markDirty(nextProject.id);
    },
    deleteProjects: async (ids) => {
        if (!accountReady(get())) throw new Error("当前账号画布尚未加载");
        if (ids.some((id) => get().savingProjectIds[id])) throw new Error("请等待画布保存结束后再删除");
        const session = activeSession;
        if (useUserStore.getState().token) {
 for (const id of [...ids].sort()) await get().claimEditor(id);
 await deleteCanvasProjects(ids, documentEditorId, Object.fromEntries(ids.map((id) => [id, get().leases[id]?.generation || 0])));
 }
        if (session !== activeSession || !accountReady(get())) throw new Error("账号已变化，请重新打开画布");
        set((state) => ({
            projects: state.projects.filter(
                (project) => !ids.includes(project.id),
            ),
            dirtyProjectIds: Object.fromEntries(Object.entries(state.dirtyProjectIds).filter(([id]) => !ids.includes(id))),
        }));
        for (const id of ids) {
            await localForageStorage.setItem(deletedKey(get().ownerId, id), new Date().toISOString());
            suspended.add(id);
            const timer = autoTimers.get(id); if (timer) clearTimeout(timer);
        }
        await flushCanvasLocalDrafts();
    },
    updateProject: (id, patch) => {
        // In-flight generation callbacks may still return after a page loses editing rights.
        // Keep their latest local state, but never upload from that stale editor.
        if (!get().hydrated || !get().ownerId || (useUserStore.getState().user?.id && useUserStore.getState().user?.id !== get().ownerId)) return;
        const project = get().projects.find(
            (item) => item.id === id,
        );
        if (!project) return;
        if (Object.entries(patch).every(([key, value]) => canvasValueEqual(project[key as keyof CanvasProject], value))) return;
        const nextProject = {
            ...project,
            ...patch,
            updatedAt: new Date().toISOString(),
        };
        set((state) => ({
            projects: state.projects.map((item) =>
                item.id === id ? nextProject : item,
            ),
        }));
        markDirty(nextProject.id);
        if (!accountReady(get()) || (get().leases[id] && !canEditCanvas(id))) {
            suspended.add(id); get().preserveDraft(id); void flushCanvasLocalDrafts();
        }
    },

    loadAccount: (token, userId, focusedProjectId) => {
        const owner = token && userId ? userId : "guest";
        const account = owner + ":" + token;
        const hasRequestedProject = focusedProjectId
            ? get().projects.some((project) => project.id === focusedProjectId && isFullCanvasProject(project))
            : get().projectListLoaded;
        if (activeAccount === account && hasRequestedProject) return loadPromise || Promise.resolve();
        // A newer login in this browser refreshes credentials, not canvas data.
        // Do not reload DB snapshots over unsaved nodes or interrupt the Agent.
        if (get().hydrated && get().ownerId === owner && owner !== "guest" && hasRequestedProject) {
            const previousSession = activeSession;
            activeAccount = account;
            ++activeSession;
            for (const id of Object.keys(get().dirtyProjectIds)) {
                pending.delete(previousSession + ":" + id);
                if (get().saveIssues[id]?.kind === "session") suspended.delete(id);
            }
            set(state => ({
                saveIssues: Object.fromEntries(Object.entries(state.saveIssues).filter(([, issue]) => issue.kind !== "session")),
                syncErrors: Object.fromEntries(Object.entries(state.syncErrors).filter(([id]) => state.saveIssues[id]?.kind !== "session")),
                savingProjectIds: {},
            }));
            for (const [id, dirty] of Object.entries(get().dirtyProjectIds)) if (dirty) scheduleSave(id, 0);
            loadPromise = null;
            return flushCanvasLocalDrafts();
        }
        for (const timer of autoTimers.values()) clearTimeout(timer);
        autoTimers.clear();dirtySince.clear();suspended.clear();editing.clear();
        const previousWrite = flushCanvasLocalDrafts();
        discardedDrafts = new Set();
        const keepLoadedProjectList = Boolean(focusedProjectId && get().hydrated && get().projectListLoaded && get().ownerId === owner);
        const preservedProjects = keepLoadedProjectList ? get().projects : [];
        const preservedDirtyProjectIds = keepLoadedProjectList ? get().dirtyProjectIds : {};
        const preservedSavedAt = keepLoadedProjectList ? get().savedAt : {};
        const preservedRecoveryDrafts = keepLoadedProjectList ? get().recoveryDrafts : [];
        const preservedDirtyProjects = get().projects.filter((project) => get().dirtyProjectIds[project.id]);
        recoveryRestoreComplete = !focusedProjectId;
        const session = ++activeSession;
        activeAccount = account;
        set({ leases: {}, recoveryDrafts: preservedRecoveryDrafts, hydrated: keepLoadedProjectList, projectListLoaded: keepLoadedProjectList, ownerId: owner, projects: preservedProjects, dirtyProjectIds: preservedDirtyProjectIds, savingProjectIds: {}, savedAt: preservedSavedAt, syncErrors: {}, saveIssues: {}, loadError: "", localSaveError: "", editorVersions: {} });
        loadPromise = (async () => {
            await previousWrite;
            let focusedLoadError = "";
            if (focusedProjectId && token && userId) {
                const focusedCandidates: Array<{ project: CanvasProject; dirty: boolean }> = [];
                const focusedDiscarded = new Set<string>();
                const focusedRemoteRequest = getCanvasProject(token, focusedProjectId)
                    .then((project) => ({ project, notFound: false, error: "" }))
                    .catch((error: unknown) => ({
                        project: null,
                        notFound: error instanceof ApiRequestError && error.status === 404,
                        error: error instanceof ApiRequestError && error.status === 404 ? "" : "服务器画布读取失败：" + detail(error),
                    }));
                try {
                    const prefix = journalPrefix(owner) + focusedProjectId + ":";
                    for (const key of await localDraftKeys()) {
                        if (key.startsWith(discardedPrefix(owner))) focusedDiscarded.add(key.slice(discardedPrefix(owner).length));
                        if (!key.startsWith(prefix)) continue;
                        const raw = await localForageStorage.getItem(key);
                        if (raw) {
                            const record = JSON.parse(raw);
                            if (record.project?.id === focusedProjectId) focusedCandidates.push(record);
                        }
                    }
                } catch (error) {
                    focusedLoadError = "本机画布草稿读取失败：" + detail(error);
                }

                const focusedResult = await focusedRemoteRequest;
                const focusedRemote = focusedResult.project;
                const focusedNotFound = focusedResult.notFound;
                focusedLoadError ||= focusedResult.error;
                if (activeSession !== session || useUserStore.getState().token !== token) return;

                const focusedLocal = focusedCandidates
                    .filter(({ project }) => !focusedDiscarded.has(canvasDraftFingerprint(project)))
                    .sort((a, b) => Date.parse(b.project.updatedAt) - Date.parse(a.project.updatedAt))[0];
                const focusedDeleted = !focusedRemote && Boolean(await localForageStorage.getItem(deletedKey(owner, focusedProjectId)));
                const focusedProject = focusedRemote || (!focusedDeleted ? focusedLocal?.project : undefined);
                const focusedRecovery = focusedRemote && focusedLocal?.dirty && !sameSnapshot(focusedLocal.project, focusedRemote)
                    ? [focusedLocal.project]
                    : [];
                let savedRecoveryDrafts: CanvasProject[] = [];
                try {
                    const rawRecovery = await localForageStorage.getItem(recoveryKey(owner));
                    if (rawRecovery) savedRecoveryDrafts = JSON.parse(rawRecovery);
                } catch (error) {
                    focusedLoadError ||= "本机恢复草稿读取失败：" + detail(error);
                }
                discardedDrafts = focusedDiscarded;
                recoveryRestoreComplete = true;
                const liveProjects = get().projects;
                const liveFocused = liveProjects.find((project) => project.id === focusedProjectId);
                const useLiveFocused = Boolean(liveFocused && get().dirtyProjectIds[focusedProjectId]);
                const resolvedFocused = useLiveFocused ? liveFocused : focusedProject;
                const nextProjects = get().projectListLoaded
                    ? [
                        ...liveProjects.filter((project) => project.id !== focusedProjectId),
                        ...(resolvedFocused ? [resolvedFocused] : []),
                    ].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
                    : resolvedFocused ? [resolvedFocused] : [];
                const nextDirtyProjectIds = { ...get().dirtyProjectIds };
                if (resolvedFocused && !focusedRemote) nextDirtyProjectIds[resolvedFocused.id] = true;
                else if (!useLiveFocused) delete nextDirtyProjectIds[focusedProjectId];
                const nextSavedAt = { ...get().savedAt };
                if (focusedRemote) nextSavedAt[focusedRemote.id] = focusedRemote.updatedAt;
                set({
                    projects: nextProjects,
                    dirtyProjectIds: nextDirtyProjectIds,
                    savedAt: nextSavedAt,
                    recoveryDrafts: uniqueCanvasDrafts([...get().recoveryDrafts, ...savedRecoveryDrafts, ...focusedRecovery], focusedRemote ? [focusedRemote] : []),
                    loadError: focusedLoadError,
                    hydrated: Boolean(focusedProject || focusedNotFound || get().projectListLoaded),
                });
                if (focusedProject && !focusedRemote) suspended.add(focusedProject.id);
                void flushCanvasLocalDrafts();
                // A direct canvas URL needs one project snapshot, not every canvas and its full JSON payload.
                if (focusedProject || focusedNotFound) return;
            }
            let local: Partial<DraftState> = {};
            const candidates: Array<{ project: CanvasProject; dirty: boolean }> = [];
            const recovered: CanvasProject[] = [];
            const discarded = new Set<string>();
            let localError = "";
            const remoteRequest = token && userId
                ? listCanvasProjects(token)
                    .then((projects) => ({ projects, error: "", loaded: true }))
                    .catch((error: unknown) => ({ projects: [] as CanvasProject[], error: "服务器画布读取失败，当前仅显示本机草稿：" + detail(error), loaded: false }))
                : Promise.resolve({ projects: [] as CanvasProject[], error: "", loaded: true });
            let earlyRemoteResult: Awaited<typeof remoteRequest> | undefined;
            // The library endpoint returns summaries. Show those immediately and defer local full-canvas recovery
            // until a canvas is opened, so a large local journal cannot block or exhaust the list page.
            if (!focusedProjectId && token && userId) {
                earlyRemoteResult = await remoteRequest;
                if (earlyRemoteResult.loaded && earlyRemoteResult.projects.every((project) => project.isSummary)) {
                    if (activeSession !== session || useUserStore.getState().token !== token) return;
                    const savedAt = Object.fromEntries(earlyRemoteResult.projects.map((project) => [project.id, project.updatedAt]));
                    const remoteIds = new Set(earlyRemoteResult.projects.map((project) => project.id));
                    const localOnlySummaries = preservedDirtyProjects
                        .filter((project) => !remoteIds.has(project.id))
                        .map((project) => ({
                            ...project,
                            nodes: [],
                            connections: [],
                            chatSessions: [],
                            activeChatId: null,
                            agentConfig: null,
                            isSummary: true,
                            nodeCount: project.nodes.length,
                            connectionCount: project.connections.length,
                        }));
                    const dirtyProjectIds = Object.fromEntries(localOnlySummaries.map((project) => [project.id, true]));
                    recoveryRestoreComplete = true;
                    set({
                        recoveryDrafts: preservedRecoveryDrafts,
                        projects: [...earlyRemoteResult.projects, ...localOnlySummaries],
                        dirtyProjectIds,
                        savedAt,
                        loadError: "",
                        localSaveError: "",
                        hydrated: true,
                        projectListLoaded: true,
                    });
                    return;
                }
            }
            try {
                let raw = await localForageStorage.getItem(draftKey(owner));
                if (activeSession !== session) return;
                if (!raw) {
                    // Preserve the previous browser store; claim it once, locally only.
                    const legacyOwner = await localForageStorage.getItem(CANVAS_STORE_KEY + ":legacy-owner");
                    if (!legacyOwner || legacyOwner === owner) {
                        raw = await localForageStorage.getItem(CANVAS_STORE_KEY);
                        if (raw && activeSession === session) await localForageStorage.setItem(CANVAS_STORE_KEY + ":legacy-owner", owner);
                    }
                }
                if (raw) local = JSON.parse(raw).state || {};
                for (const project of local.projects || []) candidates.push({ project, dirty: local.dirtyProjectIds?.[project.id] !== false });
                const allKeys = await localDraftKeys();
                const ownerJournalKeys = allKeys.filter((key) => key.startsWith(journalPrefix(owner)) || key.startsWith(CANVAS_STORE_KEY + ":recovery:" + owner + ":"));
                const ownerDiscardedKeys = allKeys.filter((key) => key.startsWith(discardedPrefix(owner)));
                ownerDiscardedKeys.forEach((key) => discarded.add(key.slice(discardedPrefix(owner).length)));
                for (const { key, raw } of await readLocalDraftEntries(ownerJournalKeys)) {
                    if (!raw) continue;
                    if (key.startsWith(discardedPrefix(owner))) {
                        discarded.add(key.slice(discardedPrefix(owner).length));
                    } else if (key.startsWith(journalPrefix(owner))) {
                        const record = JSON.parse(raw);
                        if (record.project?.id) {
                            candidates.push(record);
                            if (key.endsWith(emergencyKeySuffix)) {
                                const regularKey = key.slice(0, -emergencyKeySuffix.length);
                                try {
                                    const currentRaw = await localForageStorage.getItem(regularKey);
                                    const current = currentRaw ? JSON.parse(currentRaw) : null;
                                    const emergencyIsNewer = !current?.project?.id || Date.parse(record.project.updatedAt || "") > Date.parse(current.project.updatedAt || "");
                                    if (emergencyIsNewer) await localForageStorage.setItem(regularKey, JSON.stringify(record));
                                    await localForageStorage.removeItem(key);
                                } catch { /* Keep the old full emergency copy if migration cannot be confirmed. */ }
                            }
                        } else if (key.endsWith(emergencyKeySuffix)) {
                            try { await localForageStorage.removeItem(key); } catch { /* A pointer is expendable; it contains no project data. */ }
                        }
                    } else if (key.startsWith(CANVAS_STORE_KEY + ":recovery:" + owner + ":")) {
                        recovered.push(...JSON.parse(raw));
                    }
                }
            } catch (error) { localError = "本机草稿读取失败：" + detail(error); }
            const remoteResult = earlyRemoteResult || await remoteRequest;
            const remote = remoteResult.projects;
            const loadError = remoteResult.error;
            const projectListLoaded = remoteResult.loaded;
            if (activeSession !== session || useUserStore.getState().token !== token) return;
            const remoteProjects = new Map(remote.map((project) => [project.id, project]));
            const projects = new Map(remoteProjects);
            const dirty: Record<string, boolean> = {};
            const savedAt: Record<string, string> = {};
            remote.forEach((project) => { savedAt[project.id] = project.updatedAt; });
            // Server snapshots remain authoritative; divergent dirty local versions become recoverable drafts instead of overwriting them.
            for (const { project, dirty: wasDirty } of candidates) {
                if (!remoteProjects.has(project.id) && await localForageStorage.getItem(deletedKey(owner, project.id))) continue;
                const server = remoteProjects.get(project.id);
                if (server?.isSummary) {
                    const matchesServer = project.serverRevision === server.serverRevision && project.updatedAt === server.updatedAt;
                    if (matchesServer) projects.set(project.id, project);
                    else if (wasDirty && !discarded.has(canvasDraftFingerprint(project))) recovered.push(project);
                    continue;
                }
                if (server && !sameSnapshot(project, server) && wasDirty && !discarded.has(canvasDraftFingerprint(project))) recovered.push(project);
                if (!server) {
                    // Local-only canvases remain visible, but never upload silently.
                    const previous = projects.get(project.id);
                    if (!previous || Date.parse(project.updatedAt) > Date.parse(previous.updatedAt)) projects.set(project.id, project);
                    dirty[project.id] = true;suspended.add(project.id);
                    if (wasDirty && !discarded.has(canvasDraftFingerprint(project))) recovered.push(project);
                }
            }
            const unique = uniqueCanvasDrafts(recovered.filter(draft => !discarded.has(canvasDraftFingerprint(draft))), remote);
            if (activeSession !== session || useUserStore.getState().token !== token) return;
            const liveProjects = get().projects;
            for (const live of liveProjects) {
                if (!get().dirtyProjectIds[live.id]) continue;
                projects.set(live.id, live);
                dirty[live.id] = true;
            }
            discardedDrafts = discarded;
            recoveryRestoreComplete = true;
            set({ recoveryDrafts: unique, projects: Array.from(projects.values()).sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt)), dirtyProjectIds: dirty, savedAt, loadError, localSaveError: localError, hydrated: true, projectListLoaded });
            await flushCanvasLocalDrafts();
        })();
        return loadPromise;
    },
    saveProject: (id, automatic = false) => {
        const token = useUserStore.getState().token;
        const userId = useUserStore.getState().user?.id;
        if (!token || !userId || !accountReady(get())) return Promise.reject(new Error("请登录当前账号并等待画布加载后再保存"));
        const issue = get().saveIssues[id];
        if (issue?.kind === "session") return Promise.reject(new ApiRequestError(issue.message, 401));
        const key = activeSession + ":" + id;
        if (saves.has(key)) return saves.get(key)!;
        const session = activeSession;
        const promise = (async () => {
            try {
                if (!automatic) suspended.delete(id);
                await flushCanvasLocalDrafts();
                await ensureCanvasEditorReady(id);
                if (!canEditCanvas(id)) throw new Error("当前画布只读，本机草稿已保留");
                set((s) => ({ savingProjectIds: { ...s.savingProjectIds, [id]: true } }));
                // A lost response retries the exact same operation and snapshot.
                let operation = pending.get(key);
                if (!operation) {
                    const project = get().openProject(id);
                    if (!project) throw new Error("画布不存在");
                    operation = { snapshot: structuredClone(project), operationId: nanoid() };pending.set(key, operation);
                }
                const lease = get().leases[id];
                const saved = await saveCanvasProject(token, operation.snapshot, { editorId: documentEditorId, generation: lease?.generation || 0, operationId: operation.operationId, saveIntent: automatic ? "auto" : "manual" });
                if (activeSession !== session || useUserStore.getState().token !== token) return;
                const snapshot = operation.snapshot;pending.delete(key);
                confirmedSnapshots.set(key, saved);
                set((s) => {
                    const current = s.projects.find((project) => project.id === id) || snapshot;
                    const unchangedSinceSave = sameSnapshot(current, snapshot);
                    return {
                    projects: s.projects.map((item) => item.id === id ? (unchangedSinceSave ? saved : { ...item, serverRevision: saved.serverRevision }) : item),
                    dirtyProjectIds: { ...s.dirtyProjectIds, [id]: !unchangedSinceSave },
                    savedAt: { ...s.savedAt, [id]: saved.updatedAt }, syncErrors: { ...s.syncErrors, [id]: "" },
                    saveIssues: Object.fromEntries(Object.entries(s.saveIssues).filter(([key]) => key !== id)),
                    recoveryDrafts: uniqueCanvasDrafts(s.recoveryDrafts, [saved]),
                    };
                });
                dirtySince.delete(id);
            } catch (error) {
                if (canvasSaveIssue(error).kind === "session" && useUserStore.getState().token === token) {
                    await useUserStore.getState().syncBrowserSession?.();
                }
                if (activeSession === session && useUserStore.getState().token === token) {
                    const issue = canvasSaveIssue(error);
                    if (!issue.retryable) {
                        suspended.add(id);pending.delete(key);get().preserveDraft(id);
                        if (issue.kind === "session") useUserStore.getState().invalidateSession(useUserStore.getState().sessionInvalidReason === "account_changed" ? "account_changed" : error instanceof ApiRequestError && error.validationCode === "SESSION_REPLACED" ? "replaced" : "expired");
                    }
                    set((s) => ({ saveIssues: { ...s.saveIssues, [id]: issue }, syncErrors: { ...s.syncErrors, [id]: issue.message } }));
                }
                throw error;
            } finally {
                saves.delete(key);
                if (activeSession === session) {
                    set((s) => ({ savingProjectIds: { ...s.savingProjectIds, [id]: false } }));
                    await flushCanvasLocalDrafts();
                    if (get().dirtyProjectIds[id] && !suspended.has(id)) scheduleSave(id, 1500);
                }
            }
        })();
        saves.set(key, promise);return promise;
    },
    readServerProject: async (id) => {
        const token = useUserStore.getState().token;
        const session = activeSession;
        if (!token || !accountReady(get())) throw new Error("请先登录并等待当前账号画布加载");
        const project = await getCanvasProject(token, id);
        if (session !== activeSession || token !== useUserStore.getState().token) throw new Error("账号已变化");
        return project;
    },
    restoreServerProject: async (server) => {
        if (!useUserStore.getState().token || !accountReady(get())) throw new Error("账号已变化，请重新打开画布");
        suspended.delete(server.id);pending.delete(activeSession + ":" + server.id);
        const local = get().openProject(server.id);
        if (local && get().dirtyProjectIds[server.id] && !sameSnapshot(local, server)) get().preserveDraft(server.id);
        set((s) => ({
            projects: s.projects.map((p) => p.id === server.id ? server : p),
            dirtyProjectIds: { ...s.dirtyProjectIds, [server.id]: false },
            savedAt: { ...s.savedAt, [server.id]: server.updatedAt },
            syncErrors: { ...s.syncErrors, [server.id]: "" },
            saveIssues: Object.fromEntries(Object.entries(s.saveIssues).filter(([key]) => key !== server.id)),
            editorVersions: { ...s.editorVersions, [server.id]: (s.editorVersions[server.id] || 0) + 1 },
        }));
        await flushCanvasLocalDrafts();
    },
}));

useCanvasStore.subscribe((state, previous) => {
    if (state.ownerId !== localPendingOwner) {
        localPendingOwner = state.ownerId;
        localDirtyProjectIds.clear();
        localRecoveryDirty = false;
    }
    if (!state.hydrated) return;
    let changed = false;
    if (state.projects !== previous.projects) {
        const previousProjects = new Map(previous.projects.map((project) => [project.id, project]));
        for (const project of state.projects) {
            if (previousProjects.get(project.id) !== project) {
                localDirtyProjectIds.add(project.id);
                changed = true;
            }
        }
    }
    if (state.dirtyProjectIds !== previous.dirtyProjectIds || state.savedAt !== previous.savedAt) {
        const ids = new Set([...Object.keys(state.dirtyProjectIds), ...Object.keys(previous.dirtyProjectIds), ...Object.keys(state.savedAt), ...Object.keys(previous.savedAt)]);
        for (const id of ids) {
            if (state.dirtyProjectIds[id] !== previous.dirtyProjectIds[id] || state.savedAt[id] !== previous.savedAt[id]) {
                localDirtyProjectIds.add(id);
                changed = true;
            }
        }
    }
    if (state.recoveryDrafts !== previous.recoveryDrafts) {
        localRecoveryDirty = true;
        changed = true;
    }
    if (!changed) return;
    if (localTimer) clearTimeout(localTimer);
    localTimer = setTimeout(() => { void flushCanvasLocalDrafts(); }, 400);
});
if (typeof window !== "undefined") {
    const resume = () => {
        for (const [id, dirty] of Object.entries(useCanvasStore.getState().dirtyProjectIds)) if (dirty && !suspended.has(id)) scheduleSave(id, 0);
    };
    window.addEventListener("online", resume);
    window.addEventListener("focus", resume);
    window.addEventListener("canvas-session-rejected", async (event) => {
        const { authorization, validationCode } = (event as CustomEvent<{authorization?:string; validationCode?:string}>).detail || {};
        if (authorization === "Bearer " + useUserStore.getState().token) {
            const rejectedToken = useUserStore.getState().token;
            if (await useUserStore.getState().syncBrowserSession?.() || useUserStore.getState().token !== rejectedToken) return;
            for (const id of Object.keys(useCanvasStore.getState().dirtyProjectIds)) useCanvasStore.getState().preserveDraft(id);
            void flushCanvasLocalDrafts();
            // 身份由全局用户仓库复核；后端管理员接口也用401表示权限不足，不能在这里直接判定过期。
            if (validationCode === "SESSION_REPLACED") useUserStore.getState().invalidateSession("replaced");
        }
    });
    window.addEventListener("pagehide", preserveClosingDrafts);
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") preserveClosingDrafts(); else resume(); });
}
