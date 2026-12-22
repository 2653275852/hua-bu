/**
 * 文件职责：提交、轮询和取消成片合成任务，并将结果安全地回写到对应节点。
 */

import { canEditCanvas, ensureCanvasTaskSaved, useCanvasStore } from "../stores/use-canvas-store";
import { generationErrorMessage } from "@/lib/generation-error";
import { useCallback, useEffect, useMemo, useRef, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import { nanoid } from "nanoid";
import { normalizeSpokenText } from "@/lib/spoken-text";
import { useUserStore } from "@/stores/use-user-store";
import { cancelCompositionTask, createCompositionTask, getCompositionTask, type CompositionTask } from "@/services/api/composition";
import { CanvasNodeType, type CanvasConnection, type CanvasNodeData } from "../types";
import { compositionSourceIds, normalizeComposition, prepareSingingComposition, validateCompositionSources } from "./canvas-composition";

export function useCanvasComposition(projectId: string, nodesRef: MutableRefObject<CanvasNodeData[]>, setNodes: Dispatch<SetStateAction<CanvasNodeData[]>>, connectionsRef: MutableRefObject<CanvasConnection[]>, setConnections: Dispatch<SetStateAction<CanvasConnection[]>>) {
    const token = useUserStore((s) => s.token);
    // Async responses are ignored after account or project navigation changes.
    const sessionRef = useRef({ token, projectId }); sessionRef.current = { token, projectId };
    const patch = useCallback((nodeId: string, run: string, update: Partial<NonNullable<CanvasNodeData["metadata"]>>) => {
        // Polling and submission can finish after retry; only the node's current run may update its metadata.
        const apply = (nodes: CanvasNodeData[]) => nodes.map((n) => n.id === nodeId && n.metadata?.clientTaskId === run ? { ...n, metadata: { ...n.metadata, ...update } } : n);
        nodesRef.current = apply(nodesRef.current); setNodes(apply);
    }, [nodesRef, setNodes]);
    const applyTask = useCallback((nodeId: string, run: string, task: CompositionTask) => {
        const node = nodesRef.current.find((n) => n.id === nodeId);
        if (!node || node.metadata?.clientTaskId !== run || node.metadata?.compositionTaskId !== task.id || node.metadata?.status === "stopped") return;
        const result = { compositionStage: task.stage, progress: task.progress, durationMs: Date.now() - (node.metadata?.startedAt || Date.now()) };
        if (task.status === "completed") {
            if (!/^https?:\/\//i.test(task.url || "") || !task.storageKey?.startsWith("server:")) { patch(nodeId, run, { ...result, status: "error", errorDetails: "成片未成功归档对象存储" }); return; }
            patch(nodeId, run, { ...result, status: "success", progress: 100, content: task.url, storageKey: task.storageKey, mimeType: task.mimeType, bytes: task.bytes, compositionDurationSeconds: task.durationSeconds, mediaDurationMs: task.durationSeconds ? Math.round(task.durationSeconds * 1000) : undefined, errorDetails: undefined });
        } else if (task.status === "failed" || task.status === "cancelled") patch(nodeId, run, { ...result, status: task.status === "cancelled" ? "stopped" : "error", errorDetails: task.error });
        else patch(nodeId, run, { ...result, status: "loading" });
    }, [nodesRef, patch]);
    const submit = useCallback(async (nodeId: string) => {
        const current = sessionRef.current;
        if (!current.token) throw new Error("请先登录再合成");
        if (!canEditCanvas(projectId)) throw new Error("当前画布只读，未提交合成任务");
        const node = nodesRef.current.find((n) => n.id === nodeId && n.type === CanvasNodeType.Composition);
        if (!node) throw new Error("找不到成片合成节点");
        if (node.metadata?.status === "loading" || node.metadata?.status === "stopping") throw new Error("此节点正在合成，请查询进度或先取消");
        const config = prepareSingingComposition(normalizeComposition(node.metadata?.composition), nodesRef.current);
        if (!config.clips.length) throw new Error("请先添加镜头");
        validateCompositionSources(config, nodesRef.current, nodeId, true);
        const preparedNodes = nodesRef.current.map((item) => item.id === nodeId ? { ...item, metadata: { ...item.metadata, composition: config } } : item);
        const preparedConnections = [...connectionsRef.current.filter((connection) => connection.toNodeId !== nodeId), ...compositionSourceIds(config).map((id) => ({ id: nanoid(), fromNodeId: id, toNodeId: nodeId }))];
        nodesRef.current = preparedNodes;
        setNodes(preparedNodes);
        connectionsRef.current = preparedConnections;
        setConnections(preparedConnections);
        const source = (id: string) => nodesRef.current.find((n) => n.id === id)!;
        const { includeSingingAudio: _includeSingingAudio, ...renderConfig } = config;
        const plan = { ...renderConfig, clips: config.clips.map((c) => {
            const node = source(c.nodeId);
            return { ...c, url: node.metadata!.content!, text: config.burnSubtitles ? normalizeSpokenText(node.metadata?.spokenText) : "", subtitle: config.burnSubtitles && node.type === CanvasNodeType.Video };
        }), audio: config.audio.map((a) => {
            const node = source(a.nodeId);
            return { ...a, url: node.metadata!.content!, text: config.burnSubtitles ? (a.text || node.metadata?.audioText || "").trim() : "" };
        }) };
        const run = nanoid();
        const start = (nodes: CanvasNodeData[]) => nodes.map((n) => n.id === nodeId ? { ...n, metadata: { ...n.metadata, composition: config, clientTaskId: run, compositionTaskId: undefined, status: "loading" as const, progress: 0, compositionStage: "提交合成", startedAt: Date.now(), errorDetails: undefined } } : n);
        nodesRef.current = start(nodesRef.current); setNodes(start);
        try {
            const store = useCanvasStore.getState();
            store.updateProject(projectId, { nodes: nodesRef.current, connections: connectionsRef.current });
            await ensureCanvasTaskSaved(projectId, nodeId, run);
            if (!canEditCanvas(projectId)) throw new Error("编辑权限已变化，未提交合成任务");
            const task = await createCompositionTask(current.token, current.projectId, nodeId, plan);
            if (sessionRef.current.token !== current.token || sessionRef.current.projectId !== current.projectId) return task;
            patch(nodeId, run, { compositionTaskId: task.id }); applyTask(nodeId, run, task);
            store.updateProject(projectId, { nodes: nodesRef.current });
            void store.saveProject(projectId, true).catch(() => {});
            return task;
        } catch (error) {
            if (sessionRef.current.token === current.token && sessionRef.current.projectId === current.projectId) patch(nodeId, run, { status: "error", errorDetails: error instanceof Error ? error.message : "提交合成失败" });
            throw error;
        }
    }, [applyTask, connectionsRef, nodesRef, patch, setConnections, setNodes, projectId]);
    const query = useCallback(async (nodeId: string) => {
        const current = sessionRef.current, node = nodesRef.current.find((n) => n.id === nodeId);
        if (!node || node.type !== CanvasNodeType.Composition) throw new Error("找不到成片合成节点");
        if (!node.metadata?.compositionTaskId || !current.token) return { nodeId, status: node.metadata?.status || "idle", progress: node.metadata?.progress || 0, stage: node.metadata?.compositionStage, error: node.metadata?.errorDetails ? generationErrorMessage(node.metadata.errorDetails) : undefined };
        const task = await getCompositionTask(current.token, node.metadata.compositionTaskId);
        if (sessionRef.current.token === current.token && sessionRef.current.projectId === current.projectId) applyTask(nodeId, node.metadata.clientTaskId || "", task);
        return task;
    }, [applyTask, nodesRef]);
    const cancel = useCallback(async (nodeId: string) => {
        const current = sessionRef.current, node = nodesRef.current.find((n) => n.id === nodeId);
        if (!current.token || !node?.metadata?.compositionTaskId) throw new Error("任务尚在提交，请稍后取消");
        const task = await cancelCompositionTask(current.token, node.metadata.compositionTaskId);
        if (sessionRef.current.token === current.token && sessionRef.current.projectId === current.projectId) applyTask(nodeId, node.metadata.clientTaskId || "", task);
        return task;
    }, [applyTask, nodesRef]);
    useEffect(() => {
        let disposed = false, timer: ReturnType<typeof setTimeout>;
        const tick = async () => {
            if (token) for (const node of [...nodesRef.current]) {
                if (disposed) return;
                if (node.type !== CanvasNodeType.Composition || !["loading", "stopping"].includes(node.metadata?.status || "") || !node.metadata?.compositionTaskId) continue;
                try { await query(node.id); } catch (error) {
                    if (!disposed) patch(node.id, node.metadata.clientTaskId || "", { compositionStage: "进度查询暂时失败，将自动重试", errorDetails: error instanceof Error ? error.message : "网络异常" });
                }
            }
            if (!disposed) timer = setTimeout(tick, 3000);
        };
        void tick(); return () => { disposed = true; clearTimeout(timer); };
    }, [nodesRef, patch, projectId, query, token]);
    return useMemo(() => ({ submit, cancel, query }), [submit, cancel, query]);
}
