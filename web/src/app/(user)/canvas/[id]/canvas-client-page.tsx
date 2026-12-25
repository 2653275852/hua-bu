"use client";
/**
 * 画布工作区页面：协调画布恢复与保存、节点交互、生成任务提交及任务结果回写。
 * 具体节点视图和局部编辑器拆分在同目录的 components 中。
 */

import { resolveAutoGeneratePreference, useAgentPreferencesStore } from "@/stores/use-agent-preferences-store";
import { taskTimingUpdate } from "../utils/canvas-task-timing";
import { collectCanvasMediaFiles, getCanvasDropGridPosition } from "../utils/canvas-file-drop";
import { createLyricAlignment, getLyricAlignment } from "@/services/api/lyric-alignment";
import { canvasNodeChanges } from "../utils/canvas-save-feedback";
import { canEditCanvas, ensureCanvasTaskSaved, ensureCanvasEditorReady } from "../stores/use-canvas-store";
import { canvasAgentNodeIndex, canvasAgentSearchIndex, resolveAgentMediaAssets } from "../agent/canvas-agent-node-index";
import { normalizeCanvasAgentSessions } from "../agent/canvas-agent-session-compat";
import { canRepairProductionIndexReferences, checkProductionIndexRevision, productionIndexActiveSelectionChanged, productionIndexNodeTextPatch, productionIndexReadableSummary, resolveActiveScriptForScope, validateProductionIndex, type ProductionIndex } from "../agent/canvas-agent-production-index";

import { GenerationBlocked, generationErrorMessage, generationFailure, presentGenerationError } from "@/lib/generation-error";

import { speechModelForConfig, speechValues } from "@/lib/speech-model";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ReactNode, ChangeEvent as ReactChangeEvent, DragEvent as ReactDragEvent, MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from "react";
import dynamic from "next/dynamic";
import { useParams, useRouter } from "next/navigation";
import {
    ChevronLeft,
    ChevronRight,
    Download,
    Globe2,
    Home,
    ImageIcon,
    Images,
    Layers3,
    List,
    Maximize,
    Menu,
    Bot,
    Music2,
    PanelLeftClose,
    PanelLeftOpen,
    Pause,
    Play,
    Plus,
    Redo2,
    Save,
    Settings2,
    Trash2,
    Undo2,
    Upload,
    Video,
    Volume2,
    VolumeX,
    X,
} from "lucide-react";
import { saveAs } from "file-saver";

import { stopCanvasTask } from "@/services/api/canvas-tasks";
import { getStorageObjectInfo } from "@/services/api/storage";
import { createCanvasImageTask, pollCanvasImageTaskStatus, recoverCanvasImageTask, requestImageQuestion, type CanvasImageTask } from "@/services/api/image";
import { createCanvasAudioTask, createCanvasSingingVoiceTask, pollCanvasAudioTaskStatus, type CanvasAudioTask } from "@/services/api/audio";
import { createVideoGenerationTask, pollVideoGenerationTaskStatus, VIDEO_POLL_INTERVAL_MS, type VideoResponse } from "@/services/api/video";
import {
    WorkflowRequestError,
    comfyOutputStorageKey,
    getWorkflowTask,
    prepareWorkflowVideoPrompt,
    optimizeWorkflowVideoPrompt,
    submitWorkflowTask,
    workflowMediaSource,
    type WorkflowRunInput,
    type VideoPromptPreparation,
    type VideoPromptReference,
    type WorkflowGenerationTask,
} from "@/services/api/workflow-generation";
import { h3DurationCapabilities, normalizeH3Quality, h3WorkflowNumber, h3InputError, h3MediaError, h3VideoSettings } from "@/lib/h3-workflow";
import { workflowDisplayName } from "@/lib/workflow-display-name";
import { listCanvasGenerationCapabilities } from "../agent/canvas-agent-capabilities";
import type { WorkflowRef } from "@/lib/workflow-channel";
import { channelProtocolForConfig, defaultConfig, modelConfigurationIssue, resolveModelForCapability, type AiConfig, useConfigStore, useEffectiveConfig } from "@/stores/use-config-store";
import { collectImageStorageKeys, deleteStoredImages, resolveImageUrl, uploadImage, uploadRemoteImageToServer, type UploadedImage } from "@/services/image-storage";
import { downloadRemoteMedia, resolveMediaUrl, uploadMediaFile, uploadRemoteMediaToServer, type UploadedFile } from "@/services/file-storage";
import { nanoid } from "nanoid";
import { getDataUrlByteSize, readImageMeta } from "@/lib/image-utils";
import { canvasThemes, type CanvasBackgroundMode } from "@/lib/canvas-theme";
import { UserStatusActions } from "@/components/layout/user-status-actions";
import { isKIEKlingV3Config, kieKlingOmniVariant } from "@/components/video-settings-panel";
import { useAssetStore } from "@/stores/use-asset-store";
import { useUserStore } from "@/stores/use-user-store";
import { useThemeStore } from "@/stores/use-theme-store";
import { cropDataUrl, splitDataUrl, upscaleDataUrl } from "../utils/canvas-image-data";
import { fitNodeSize, nodeSizeFromRatio, videoNodeSizeFromRatio, fitVideoDisplaySize } from "../utils/canvas-node-size";
import { applyCanvasNodeRatio, applyCanvasGenerationRatio } from "../utils/canvas-node-ratio";
import { applyVideoMediaMetadata, videoTaskDimensions } from "../utils/canvas-video-geometry";
import { duplicateNodeWithReferences } from "../utils/canvas-duplicate-node";
import { bindNumberedReferenceNames } from "../utils/canvas-prompt-reference-alias";
import { emptyVideoDialogue, repeatedVideoDialogueInPrompt, type VideoDialogue } from "@/lib/video-dialogue";
import { editVideoPrompt, preparedVideoPromptPatch, videoInputConfigPatch } from "../utils/canvas-video-prompt-state";
import { characterTitleFromPrompt, mediaNodeTitle } from "../utils/canvas-node-title";
import { canClearNodeContent, clearNodeContent, nodeContentIds } from "../utils/canvas-clear-content";
import { captureVideoFrame, type VideoFramePosition } from "../utils/canvas-video-frame";
import { PANORAMA_IMAGE_SIZE, PANORAMA_NODE_SIZE, buildPanoramaPrompt, isCanvasImageNodeType, isPanoramaNodeType } from "../utils/canvas-panorama";
import { applyCameraPrompt } from "../utils/canvas-camera";
import { GROUP_PADDING, findContainingGroupId, findGroupDropTarget, getNodeBounds, snapNodesIntoGroup } from "../utils/canvas-group";
import { App, Button, Dropdown, Modal, Popconfirm, Slider } from "antd";
import { isCogVideoX3Model, modelKey, supportsVideoAudioGeneration, supportsVideoFrameReferences } from "@/lib/video-model-capabilities";
import { isMimoVoiceCloneModel } from "@/lib/mimo-tts";
import { isIndexTTS2Config } from "@/lib/indextts2";
import { isAutoDLConfig } from "@/lib/autodl";
import { isGlmTtsModel } from "@/lib/audio-generation";
import { isGrok2APITtsConfig } from "@/lib/grok-tts";
import { isGeminiConfig, isGeminiTtsModel } from "@/lib/gemini";
import { isKIESeedreamLayerDecompositionModel } from "@/lib/kie-models";
import { normalizeSpokenText } from "@/lib/spoken-text";
import { NODE_DEFAULT_SIZE, getNodeSpec } from "../constants";
import { ActiveConnectionPath, ConnectionPath } from "../components/canvas-connections";
import { CanvasConfigComposer } from "../components/canvas-config-composer";
import { CanvasConfigNodePanel } from "../components/canvas-config-node-panel";
import { CanvasDirector } from "../components/canvas-director";
import { CanvasDirectorNodePanel } from "../components/canvas-director-node-panel";
import { CanvasCompositionNode } from "../components/canvas-composition-node";
import { compositionSourceIds, defaultComposition, normalizeComposition, prepareSingingComposition, validateCompositionSources, type CompositionConfig } from "../utils/canvas-composition";
import { useCanvasComposition } from "../utils/use-canvas-composition";
import { canvasPanelLayout } from "../utils/canvas-panel-layout";
import { assetSection, assetUrl, uploadedNodeAsset } from "@/components/assets/asset-library-utils";
import { CanvasAssistantPanel } from "../components/canvas-assistant-panel";
import { buildCanvasContinuation, type CanvasContinuationRequest } from "../agent/canvas-agent-continuation";
import { CanvasBackgroundContextMenu, CanvasNodeContextMenu } from "../components/canvas-context-menu";
import { CanvasNodeAngleDialog, type CanvasImageAngleParams } from "../components/canvas-node-angle-dialog";
import { CanvasNodeCropDialog, type CanvasImageCropRect } from "../components/canvas-node-crop-dialog";
import { CanvasNodeMaskEditDialog, type CanvasImageMaskEditPayload } from "../components/canvas-node-mask-edit-dialog";
import { CanvasNodeSplitDialog, type CanvasImageSplitParams } from "../components/canvas-node-split-dialog";
import { CanvasNodeUpscaleDialog, type CanvasImageUpscaleParams } from "../components/canvas-node-upscale-dialog";
import { buildH3NodeReferenceMedia, buildNodeChatMessages, buildNodeGenerationContext, buildNodeGenerationInputs, hydrateNodeGenerationContext, MissingCanvasReferenceError, type NodeGenerationContext, type NodeGenerationInput } from "../components/canvas-node-generation";
import { CanvasNodeHoverToolbar, CanvasNodeInfoModal } from "../components/canvas-node-hover-toolbar";
import { InfiniteCanvas } from "../components/infinite-canvas";
import { Minimap } from "../components/canvas-mini-map";
import { CanvasNode } from "../components/canvas-node";
import { CanvasNodePromptPanel, type CanvasNodeGenerationMode, type CanvasVideoFrameOption } from "../components/canvas-node-prompt-panel";
import { visibleCanvasConnections } from "../utils/canvas-visible-connections";
import type { CanvasVideoResourceOption } from "../components/canvas-video-settings-popover";
import { CanvasDefaultModels } from "../components/canvas-default-models";
import { audioRecoveryFailure, canvasAudioTaskExpired, isCanvasTaskSubmissionPending, isCurrentAudioRecovery, isCurrentVideoRecovery, soulXSingerRetryInput, videoRecoveryFailure } from "../utils/canvas-task-recovery";
import { manualNodeModelMetadata } from "../utils/canvas-manual-models";
import { CanvasToolbar } from "../components/canvas-toolbar";
import { buildCanvasScriptAgentPrompt, CanvasScriptGeneratorModal, type CanvasScriptSetup } from "../components/canvas-script-generator-modal";
import { CanvasEmptyLauncher } from "../components/canvas-empty-launcher";
import { CanvasSelectionTools } from "../components/canvas-selection-tools";
import { layoutSelection, selectionContents, selectionReferenceSources, type SelectionLayout } from "../utils/canvas-selection-actions";
import { AssetPickerModal, type AssetPickerTab } from "../components/asset-picker-modal";
import { CanvasZoomControls } from "../components/canvas-zoom-controls";
import { CANVAS_ASSET_DRAG_TYPE, CanvasSidePanel } from "../components/canvas-side-panel";
import { DEFAULT_CANVAS_AGENT_PANEL, DEFAULT_CANVAS_SIDE_PANEL, useCanvasStore, type CanvasProject } from "../stores/use-canvas-store";
import { assistantReferenceContentFromNode, buildNodeMentionReferences, buildNodeMentionReferencesById, getGenerationResourceNodes, isCanvasReferenceNode, type CanvasResourceReference } from "../utils/canvas-resource-references";
import { buildCanvasAgentContext } from "../agent/canvas-agent-context";
import { canvasAgentH3Workflow, canvasAgentH3Workflows, refreshCanvasAgentVideoConfig, resolveCanvasAgentH3 } from "../agent/canvas-agent-h3";
import { bindCanvasAgentActionToReferences } from "../agent/canvas-agent-reference-guard";
import { agentNodeCenter, arrangeAgentNodes } from "../agent/canvas-agent-layout";
import type { CanvasAgentAction, CanvasAgentToolResult } from "../agent/canvas-agent-tools";
import {
    CanvasNodeType,
    type CanvasAgentConfig,
    type CanvasAgentState,
    type CanvasAssistantImage,
    type CanvasAssistantReference,
    type CanvasAssistantSession,
    type CanvasConnection,
    type CanvasDirectorCapture,
    type CanvasDirectorPanorama,
    type CanvasDirectorVideo,
    type CanvasImageGenerationType,
    type CanvasNodeData,
    type CanvasNodeMetadata,
    type CanvasPendingAgentRequest,
    type ConnectionHandle,
    type ContextMenuState,
    type InsertAssetPayload,
    type Position,
    type SelectionBox,
    type ViewportTransform,
} from "../types";
import type { ReferenceImage } from "@/types/image";
import type { ReferenceAudio, ReferenceVideo } from "@/types/media";

const CanvasPanoramaViewer = dynamic(() => import("../components/canvas-panorama-viewer"), { ssr: false, loading: () => null });

type CanvasClipboard = {
    nodes: CanvasNodeData[];
    connections: CanvasConnection[];
};

type PendingConnectionCreate = {
    connection: ConnectionHandle;
    position: Position;
};

type ConnectionDropTarget = {
    nodeId: string | null;
    isNearNode: boolean;
};

type PendingPanoramaImport = {
    image: UploadedImage;
    title: string;
    position: Position;
};

type CanvasNodeTaskRun = {
    id: string;
    controller: AbortController;
    submission?: Promise<CanvasImageTask | CanvasAudioTask | VideoResponse>;
    task?: CanvasImageTask | CanvasAudioTask | VideoResponse;
    backend?: CanvasNodeMetadata["taskBackend"];
    stopping?: boolean;
};

type CanvasHistoryEntry = Pick<CanvasClipboard, "nodes" | "connections"> & {
    backgroundMode: CanvasBackgroundMode;
    showImageInfo: boolean;
};

const VIDEO_NODE_MAX_WIDTH = 420;
const VIDEO_NODE_MAX_HEIGHT = 420;
const CONNECTION_HANDLE_HIT_RADIUS = 40;
const CONNECTION_NODE_HIT_PADDING = 32;
const NODE_STATUS_LOADING = "loading" as const;
const NODE_STATUS_SUCCESS = "success" as const;
const NODE_STATUS_ERROR = "error" as const;
const AGENT_PRIMARY_SCRIPT_NODE_SIZE = { width: 550, height: 600 };
const VIDEO_PREVIEW_CONTROL_CLASS = "flex size-9 items-center justify-center rounded-lg text-white transition-colors hover:bg-white/10";
const IMAGE_PROMPT_REVERSE_PRESET = `请根据参考图片反推一段适合用于 AI 生图的提示词。

要求：
1. 只输出提示词正文，不要解释。
2. 覆盖主体、构图、风格、光线、色彩、材质、镜头和氛围。
3. 尽量写成可直接用于生图模型的完整提示词。`;

function formatPreviewTime(value: number) {
    if (!Number.isFinite(value)) return "0:00";
    const seconds = Math.floor(value);
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    const rest = String(seconds % 60).padStart(2, "0");
    return hours ? `${hours}:${String(minutes).padStart(2, "0")}:${rest}` : `${minutes}:${rest}`;
}

function createCanvasNode(type: CanvasNodeType, position: Position, metadata?: CanvasNodeMetadata, nodeId?: string): CanvasNodeData {
    const base = getNodeSpec(type);
    const spec = type === CanvasNodeType.Video && metadata?.size ? { ...base, ...videoNodeSizeFromRatio(metadata.size) } : base;
    const id = nodeId || `${type}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

    return {
        id,
        type,
        title: spec.title,
        position: {
            x: position.x - spec.width / 2,
            y: position.y - spec.height / 2,
        },
        width: spec.width,
        height: spec.height,
        metadata: { ...spec.metadata, ...metadata },
    };
}

export default function CanvasPage() {
    const params = useParams<{ id: string }>();
    const [mounted, setMounted] = useState(false);
    const ready = useUserStore((state) => state.isReady);
    const token = useUserStore((state) => state.token);
    const userId = useUserStore((state) => state.user?.id);
    const owner = useCanvasStore((state) => state.ownerId);
    const hydrated = useCanvasStore((state) => state.hydrated);
    // Account hydration also covers the library's lightweight summaries.
    // Never mount the editor until this project's full snapshot replaces its summary.
    const projectIsSummary = useCanvasStore((state) => state.projects.find((project) => project.id === params.id)?.isSummary === true);
    const editorVersion = useCanvasStore((state) => state.editorVersions[params.id] || 0);

    useEffect(() => {
        setMounted(true);
    }, []);

    if (!mounted || !ready || !token || !userId || !hydrated || owner !== userId || projectIsSummary) return <CanvasRefreshShell />;

    return <InfiniteCanvasPage key={owner + ":" + params.id + ":" + editorVersion} projectId={params.id} />;
}

function CanvasRefreshShell() {
    const router = useRouter();
    return (
        <main className="relative h-full min-h-0 overflow-hidden bg-background text-foreground">
            <button type="button" onClick={() => router.push("/")} aria-label="返回首页" title="返回首页" className="absolute left-4 top-3 z-50 inline-flex h-10 items-center gap-2 rounded-md px-3 text-sm hover:bg-muted">
                <Home className="size-4" />
                首页
            </button>
            <div
                className="absolute inset-0 opacity-60"
                style={{
                    backgroundImage: "radial-gradient(circle, var(--border) 1px, transparent 1px)",
                    backgroundSize: "28px 28px",
                }}
            />

            <div className="absolute bottom-5 left-1/2 z-50 flex h-14 -translate-x-1/2 items-center gap-1 rounded-xl border px-2 shadow-lg backdrop-blur" style={{ background: "var(--background)", borderColor: "var(--border)" }} aria-hidden="true">
                {Array.from({ length: 7 }).map((_, index) => (
                    <div key={index} className="size-8 rounded-md bg-current opacity-10" />
                ))}
            </div>

            <div className="absolute bottom-24 left-6 z-50 h-40 w-[240px] rounded-lg border shadow-2xl backdrop-blur-sm" style={{ background: "var(--background)", borderColor: "var(--border)" }} aria-hidden="true">
                <div className="absolute left-7 top-7 h-5 w-12 rounded-sm bg-current opacity-10" />
                <div className="absolute left-28 top-16 h-6 w-16 rounded-sm bg-current opacity-10" />
                <div className="absolute bottom-7 left-16 h-8 w-20 rounded-sm bg-current opacity-10" />
                <div className="absolute inset-5 rounded border border-current opacity-15" />
            </div>

            <div className="absolute bottom-5 left-5 z-50 flex h-14 w-[260px] items-center gap-2 rounded-xl border px-2 shadow-lg backdrop-blur" style={{ background: "var(--background)", borderColor: "var(--border)" }} aria-hidden="true">
                <div className="size-8 rounded-md bg-current opacity-10" />
                <div className="size-8 rounded-md bg-current opacity-10" />
                <div className="h-1 flex-1 rounded-full bg-current opacity-10" />
                <div className="h-4 w-10 rounded bg-current opacity-10" />
                <div className="size-8 rounded-md bg-current opacity-10" />
            </div>
        </main>
    );
}

function ConnectionCreateMenu({ pending, onCreate, onClose }: { pending: PendingConnectionCreate; onCreate: (type: CanvasNodeType) => void; onClose: () => void }) {
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    return (
        <div
            className="absolute z-[120] w-[300px] rounded-[18px] border p-3 shadow-2xl backdrop-blur"
            data-connection-create-menu
            style={{ left: pending.position.x, top: pending.position.y, background: theme.node.panel, borderColor: theme.node.stroke, color: theme.node.text }}
            onMouseDown={(event) => event.stopPropagation()}
            onPointerDown={(event) => event.stopPropagation()}
        >
            <div className="mb-2 flex items-center justify-between px-1">
                <span className="text-sm font-medium" style={{ color: theme.node.muted }}>
                    引用该节点生成
                </span>
                <button type="button" className="grid size-7 place-items-center rounded-lg text-base opacity-55 transition hover:bg-white/10 hover:opacity-100" onClick={onClose} aria-label="关闭">
                    ×
                </button>
            </div>
            <div className="grid gap-1">
                <ConnectionCreateOption theme={theme} icon={<List className="size-5" />} title="文本生成" description="脚本、广告词、品牌文案" onClick={() => onCreate(CanvasNodeType.Text)} />
                <ConnectionCreateOption theme={theme} icon={<ImageIcon className="size-5" />} title="图片生成" onClick={() => onCreate(CanvasNodeType.Image)} />
                <ConnectionCreateOption theme={theme} icon={<Video className="size-5" />} title="视频生成" onClick={() => onCreate(CanvasNodeType.Video)} />
                <ConnectionCreateOption theme={theme} icon={<Music2 className="size-5" />} title="音频参考" onClick={() => onCreate(CanvasNodeType.Audio)} />
                <ConnectionCreateOption theme={theme} icon={<Globe2 className="size-5" />} title="全景图" description="文生全景、图生全景" onClick={() => onCreate(CanvasNodeType.Panorama)} />
                <ConnectionCreateOption theme={theme} icon={<Layers3 className="size-5" />} title="3D 导演台" description="3D场景、角色、机位" onClick={() => onCreate(CanvasNodeType.Director)} />
                <ConnectionCreateOption theme={theme} icon={<Settings2 className="size-5" />} title="配置节点" description="模型、尺寸、数量和输入顺序" onClick={() => onCreate(CanvasNodeType.Config)} />
            </div>
        </div>
    );
}

function ConnectionCreateOption({ theme, icon, title, description, onClick }: { theme: (typeof canvasThemes)[keyof typeof canvasThemes]; icon: React.ReactNode; title: string; description?: string; onClick?: () => void }) {
    return (
        <button
            type="button"
            className="flex h-16 w-full cursor-pointer items-center gap-3 rounded-2xl px-3 text-left transition"
            style={{ color: theme.node.text }}
            onClick={onClick}
            onMouseEnter={(event) => (event.currentTarget.style.background = theme.node.fill)}
            onMouseLeave={(event) => (event.currentTarget.style.background = "transparent")}
        >
            <span className="grid size-11 shrink-0 place-items-center rounded-xl" style={{ background: theme.node.fill, color: theme.node.muted }}>
                {icon}
            </span>
            <span className="min-w-0 flex-1">
                <span className="flex items-center gap-2 text-base font-semibold leading-5">{title}</span>
                {description ? (
                    <span className="mt-1 block truncate text-sm" style={{ color: theme.node.muted }}>
                        {description}
                    </span>
                ) : null}
            </span>
        </button>
    );
}

function NodeCreateMenu({
    position,
    scale,
    onMove,
    onCreate,
    onUpload,
    onOpenAssetLibrary,
    onClose,
}: {
    position: Position;
    scale: number;
    onMove: (position: Position) => void;
    onCreate: (type: CanvasNodeType) => void;
    onUpload: () => void;
    onOpenAssetLibrary: () => void;
    onClose: () => void;
}) {
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const menuRef = useRef<HTMLDivElement>(null);
    const dragRef = useRef<{ pointerId: number; x: number; y: number; position: Position } | null>(null);

    useEffect(() => {
        const handlePointerDown = (event: PointerEvent) => {
            if (menuRef.current && !menuRef.current.contains(event.target as Node)) onClose();
        };
        document.addEventListener("pointerdown", handlePointerDown, true);
        return () => document.removeEventListener("pointerdown", handlePointerDown, true);
    }, [onClose]);

    return (
        <div
            ref={menuRef}
            className="absolute z-[120] w-[300px] rounded-[18px] border p-3 shadow-2xl backdrop-blur"
            data-canvas-no-zoom
            data-node-create-menu
            style={{ left: position.x, top: position.y, background: theme.node.panel, borderColor: theme.node.stroke, color: theme.node.text }}
            onPointerDown={(event) => event.stopPropagation()}
        >
            <div
                className="mb-2 flex touch-none cursor-grab items-center justify-between px-1 active:cursor-grabbing"
                title="拖动移动添加节点面板"
                onPointerDown={(event) => {
                    if (event.button !== 0 || (event.target as Element).closest("button")) return;
                    event.preventDefault();
                    event.stopPropagation();
                    dragRef.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, position };
                    event.currentTarget.setPointerCapture(event.pointerId);
                }}
                onPointerMove={(event) => {
                    const drag = dragRef.current;
                    if (!drag || drag.pointerId !== event.pointerId) return;
                    onMove({ x: drag.position.x + (event.clientX - drag.x) / scale, y: drag.position.y + (event.clientY - drag.y) / scale });
                }}
                onPointerUp={(event) => {
                    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
                    dragRef.current = null;
                }}
                onPointerCancel={() => {
                    dragRef.current = null;
                }}
                onLostPointerCapture={() => {
                    dragRef.current = null;
                }}
            >
                <span className="text-sm font-medium" style={{ color: theme.node.muted }}>
                    添加节点
                </span>
                <button type="button" className="grid size-7 place-items-center rounded-lg opacity-55 transition hover:opacity-100" onClick={onClose} aria-label="关闭">
                    ×
                </button>
            </div>
            <div className="grid gap-1">
                <ConnectionCreateOption theme={theme} icon={<List className="size-5" />} title="文本生成" description="脚本、广告词、品牌文案" onClick={() => onCreate(CanvasNodeType.Text)} />
                <ConnectionCreateOption theme={theme} icon={<ImageIcon className="size-5" />} title="图片生成" onClick={() => onCreate(CanvasNodeType.Image)} />
                <ConnectionCreateOption theme={theme} icon={<Video className="size-5" />} title="视频生成" onClick={() => onCreate(CanvasNodeType.Video)} />
                <ConnectionCreateOption theme={theme} icon={<Music2 className="size-5" />} title="音频参考" onClick={() => onCreate(CanvasNodeType.Audio)} />
                <ConnectionCreateOption theme={theme} icon={<Globe2 className="size-5" />} title="全景图" description="文生全景、图生全景" onClick={() => onCreate(CanvasNodeType.Panorama)} />
                <ConnectionCreateOption theme={theme} icon={<Layers3 className="size-5" />} title="3D 导演台" description="3D场景、角色、机位" onClick={() => onCreate(CanvasNodeType.Director)} />
                <ConnectionCreateOption theme={theme} icon={<Settings2 className="size-5" />} title="配置节点" description="模型、尺寸、数量和输入顺序" onClick={() => onCreate(CanvasNodeType.Config)} />
                <div className="mb-2 mt-3 flex items-center justify-between px-1">
                    <span className="text-sm font-medium" style={{ color: theme.node.muted }}>
                        添加资源
                    </span>
                </div>
                <ConnectionCreateOption theme={theme} icon={<Upload className="size-5" />} title="上传" description="图片、视频或音频" onClick={onUpload} />
                <ConnectionCreateOption theme={theme} icon={<Images className="size-5" />} title="从素材库选择" description="文本、图片或视频" onClick={onOpenAssetLibrary} />
            </div>
        </div>
    );
}

function InfiniteCanvasPage({ projectId }: { projectId: string }) {
    const { message } = App.useApp();
    const router = useRouter();
    const containerRef = useRef<HTMLDivElement>(null);
    const imageInputRef = useRef<HTMLInputElement>(null);
    const assetInsertPositionRef = useRef<Position | null>(null);
    const draggedAssetPayloadRef = useRef<InsertAssetPayload | null>(null);
    const uploadTargetRef = useRef<{ nodeId?: string; position?: Position } | null>(null);
    const clipboardRef = useRef<CanvasClipboard | null>(null);
    const historyRef = useRef<{ past: CanvasHistoryEntry[]; future: CanvasHistoryEntry[] }>({ past: [], future: [] });
    const lastHistoryRef = useRef<CanvasHistoryEntry | null>(null);
    const historyCommitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const historyCleanupTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const historyCleanupKeysRef = useRef(new Map<string, string>());
    const viewportSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const sidePanelSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const focusAnimationRef = useRef<number | null>(null);
    const focusNodeRef = useRef<(nodeId: string) => void>(() => undefined);
    const referenceIssueTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const applyingHistoryRef = useRef(false);
    const historyPausedRef = useRef(false);
    const didInitialCenterRef = useRef(false);
    const rafRef = useRef<number | null>(null);
    const uploadingMediaNodeIdsRef = useRef(new Set<string>());
    const capturingVideoNodeIdsRef = useRef(new Set<string>());
    const uploadingImageNodeIdsRef = useRef(new Set<string>());
    const nodeDraggingRef = useRef(false);
    const dragRef = useRef<{
        isDraggingNode: boolean;
        hasMoved: boolean;
        startX: number;
        startY: number;
        initialSelectedNodes: { id: string; x: number; y: number }[];
        clickedGroupId: string | null;
    }>({
        isDraggingNode: false,
        hasMoved: false,
        clickedGroupId: null,
        startX: 0,
        startY: 0,
        initialSelectedNodes: [],
    });

    const effectiveConfig = useEffectiveConfig();
    const isAiConfigReady = useConfigStore((state) => state.isAiConfigReady);
    const openConfigDialog = useConfigStore((state) => state.openConfigDialog);
    const addAsset = useAssetStore((state) => state.addAsset);
    const assetAccountReadyToken = useAssetStore((state) => state.accountReadyToken);
    const cleanupAssetImages = useAssetStore((state) => state.cleanupImages);
    const hydrated = useCanvasStore((state) => state.hydrated);
    const createProject = useCanvasStore((state) => state.createProject);
    const openProject = useCanvasStore((state) => state.openProject);
    const updateProject = useCanvasStore((state) => state.updateProject);
    const renameProject = useCanvasStore((state) => state.renameProject);
    const deleteProjects = useCanvasStore((state) => state.deleteProjects);
    const currentProject = useCanvasStore((state) => state.projects.find((project) => project.id === projectId));
    const syncError = useCanvasStore((state) => state.syncErrors[projectId]);
    const saveIssue = useCanvasStore((state) => state.saveIssues[projectId]);
    const revisionConflict = saveIssue?.kind === "conflict";
    const dirty = useCanvasStore((state) => state.dirtyProjectIds[projectId] === true);
    const saving = useCanvasStore((state) => state.savingProjectIds[projectId] === true);
    const savedAt = useCanvasStore((state) => state.savedAt[projectId]);
    const loadError = useCanvasStore((state) => state.loadError);
    const localSaveError = useCanvasStore((state) => state.localSaveError);
    const token = useUserStore((state) => state.token);
    const [serverSnapshot, setServerSnapshot] = useState<CanvasProject | null>(null);
    const [readingServer, setReadingServer] = useState(false);
    const [copyingCanvas, setCopyingCanvas] = useState(false);
    const allRecoveryDrafts = useCanvasStore((state) => state.recoveryDrafts);
    const recoveryDrafts = useMemo(() => allRecoveryDrafts.filter((draft) => draft.id === projectId), [allRecoveryDrafts, projectId]);
    const sessionInvalid = useUserStore((state) => state.sessionInvalid);
    const sessionInvalidReason = useUserStore((state) => state.sessionInvalidReason);
    const [recoveryOpen, setRecoveryOpen] = useState(false);
    const [deletingRecovery, setDeletingRecovery] = useState(false);
    const deleteRecoveryDrafts = async (drafts: typeof recoveryDrafts) => {
        if (deletingRecovery) return;
        setDeletingRecovery(true);
        try {
            await useCanvasStore.getState().discardRecoveryDrafts(drafts);
            message.success(drafts.length > 1 ? "当前画布的旧恢复草稿已清空" : "恢复草稿已删除");
        } catch (error) {
            message.error(error instanceof Error ? error.message : "删除失败，请重试");
        } finally { setDeletingRecovery(false); }
    };
    const editorWritable = !sessionInvalid;
    useEffect(() => {
        if (!hydrated || !token || sessionInvalid) return;
        useCanvasStore.getState().beginEditing(projectId);
        return () => useCanvasStore.getState().endEditing(projectId);
    }, [hydrated, token, sessionInvalid, projectId]);
    const editorAliveRef = useRef(true);
    useEffect(() => {
        editorAliveRef.current = true;
        return () => {
            editorAliveRef.current = false;
        };
    }, []);
    // Autosave failures live in the status area; retries must not spawn repeated blocking toasts.
    const colorTheme = useThemeStore((state) => state.theme);
    const theme = canvasThemes[colorTheme];
    const canvasRatioRef = useRef("");
    const [nodes, setNodesRaw] = useState<CanvasNodeData[]>([]);
    const [resolvedMediaUrls, setResolvedMediaUrls] = useState<Record<string, { storageKey?: string; sourceContent: string; url: string }>>({});
    const setNodes = useCallback((update: CanvasNodeData[] | ((previous: CanvasNodeData[]) => CanvasNodeData[])) => {
        setNodesRaw((previous) => {
            const next = typeof update === "function" ? update(previous) : update;
            const ids = new Set(previous.map((node) => node.id));
            return next.map((node) => (!ids.has(node.id) && !node.metadata?.content ? applyCanvasNodeRatio(node, canvasRatioRef.current) : node));
        });
    }, []);
    const [connections, setConnections] = useState<CanvasConnection[]>([]);
    const [chatSessions, setChatSessions] = useState<CanvasAssistantSession[]>([]);
    const [activeChatId, setActiveChatId] = useState<string | null>(null);
    const [agentConfig, setAgentConfig] = useState<CanvasAgentConfig | null>(null);
    const agentPreferenceUserId = useUserStore((state) => state.user?.id);
    const autoGenerateByUser = useAgentPreferencesStore((state) => state.autoGenerateByUser);
    const rememberedAutoGenerate = resolveAutoGeneratePreference(autoGenerateByUser, agentPreferenceUserId);
    canvasRatioRef.current = agentConfig?.canvasAspectRatio || "";
    const buildCanvasGenerationConfig = (config: AiConfig, node: CanvasNodeData | undefined, mode: CanvasNodeGenerationMode) => {
        const result = buildGenerationConfig(config, node, mode);
        return applyCanvasGenerationRatio(result, canvasRatioRef.current, mode, node);
    };
    const [initialAgentRequest, setInitialAgentRequest] = useState<{ prompt: CanvasPendingAgentRequest["prompt"]; references: CanvasAssistantReference[]; skills: CanvasPendingAgentRequest["skills"] } | null>(null);
    const [viewport, setViewport] = useState<ViewportTransform>({ x: 0, y: 0, k: 1 });
    const [canvasTool, setCanvasTool] = useState<"select" | "pan">("select");
    const [size, setSize] = useState({ width: 1200, height: 720 });
    const [selectedNodeIds, setSelectedNodeIds] = useState<Set<string>>(new Set());
    const [referenceIssueNodeId, setReferenceIssueNodeId] = useState<string | null>(null);
    const [agentReferenceNodeClick, setAgentReferenceNodeClick] = useState<{ nodeId: string | null; version: number }>({ nodeId: null, version: 0 });
    const [selectedConnectionId, setSelectedConnectionId] = useState<string | null>(null);
    const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
    const [connectingParams, setConnectingParams] = useState<ConnectionHandle | null>(null);
    const [connectionTargetNodeId, setConnectionTargetNodeId] = useState<string | null>(null);
    const [pendingConnectionCreate, setPendingConnectionCreate] = useState<PendingConnectionCreate | null>(null);
    const [mouseWorld, setMouseWorld] = useState<Position>({ x: 0, y: 0 });
    const [selectionBox, setSelectionBox] = useState<SelectionBox | null>(null);
    const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
    const [nodeCreatePosition, setNodeCreatePosition] = useState<Position | null>(null);
    const [runningNodeId, setRunningNodeId] = useState<string | null>(null);
    const [isMiniMapOpen, setIsMiniMapOpen] = useState(false);
    const [focusConnections, setFocusConnections] = useState(false);
    const [backgroundMode, setBackgroundMode] = useState<CanvasBackgroundMode>("lines");
    const [showImageInfo, setShowImageInfo] = useState(false);
    const [sidePanel, setSidePanel] = useState(() => DEFAULT_CANVAS_SIDE_PANEL);
    const [clearConfirmOpen, setClearConfirmOpen] = useState(false);
    const [scriptGeneratorOpen, setScriptGeneratorOpen] = useState(false);
    const [assetPickerOpen, setAssetPickerOpen] = useState(false);
    const [assetPickerTab, setAssetPickerTab] = useState<AssetPickerTab>("my-assets");
    const [pendingPanoramaImport, setPendingPanoramaImport] = useState<PendingPanoramaImport | null>(null);
    const [projectLoaded, setProjectLoaded] = useState(false);
    const [toolbarNodeId, setToolbarNodeId] = useState<string | null>(null);
    const [nodeImageSettingsOpen, setNodeImageSettingsOpen] = useState(false);
    const [dialogNodeId, setDialogNodeId] = useState<string | null>(null);
    const [openDirectorNodeId, setOpenDirectorNodeId] = useState<string | null>(null);
    const [infoNodeId, setInfoNodeId] = useState<string | null>(null);
    const [cropNodeId, setCropNodeId] = useState<string | null>(null);
    const [audioTrimNodeId, setAudioTrimNodeId] = useState<string | null>(null);
    const [audioTrimStart, setAudioTrimStart] = useState(0);
    const [audioTrimEnd, setAudioTrimEnd] = useState(0);
    const [audioTrimDuration, setAudioTrimDuration] = useState(0);
    const [audioTrimPlaying, setAudioTrimPlaying] = useState(false);
    const [trimmingAudio, setTrimmingAudio] = useState(false);
    const audioTrimRef = useRef<HTMLAudioElement | null>(null);
    const [maskEditNodeId, setMaskEditNodeId] = useState<string | null>(null);
    const [maskEditModel, setMaskEditModel] = useState("");
    const [maskEditChannelId, setMaskEditChannelId] = useState("");
    const [splitNodeId, setSplitNodeId] = useState<string | null>(null);
    const [upscaleNodeId, setUpscaleNodeId] = useState<string | null>(null);
    const [superResolveNodeId, setSuperResolveNodeId] = useState<string | null>(null);
    const [angleNodeId, setAngleNodeId] = useState<string | null>(null);
    const [previewNodeId, setPreviewNodeId] = useState<string | null>(null);
    const [agentPanel, setAgentPanel] = useState(DEFAULT_CANVAS_AGENT_PANEL);
    const [assistantMounted, setAssistantMounted] = useState(false);
    const [assetSectionRequest, setAssetSectionRequest] = useState(0);
    const [panelViewportWidth, setPanelViewportWidth] = useState(1440);
    useEffect(() => {
        const update = () => setPanelViewportWidth(document.documentElement.clientWidth);
        update();
        window.addEventListener("resize", update);
        return () => window.removeEventListener("resize", update);
    }, []);
    const panelLayout = canvasPanelLayout(panelViewportWidth, sidePanel, { ...agentPanel, open: assistantMounted });
    const [titleEditing, setTitleEditing] = useState(false);
    const [titleDraft, setTitleDraft] = useState("");
    const [historyState, setHistoryState] = useState({ canUndo: false, canRedo: false });
    const [collapsingBatchIds, setCollapsingBatchIds] = useState<Set<string>>(new Set());
    const [openingBatchIds, setOpeningBatchIds] = useState<Set<string>>(new Set());
    const [isNodeDragging, setIsNodeDragging] = useState(false);
    const [dropTargetGroupId, setDropTargetGroupId] = useState<string | null>(null);
    const [referencePickerNodeId, setReferencePickerNodeId] = useState<string | null>(null);
    const [canvasNow, setCanvasNow] = useState(Date.now());
    const resolvedAgentConfig = useMemo<CanvasAgentConfig>(() => {
        const defaults = { textApiMode: "chat" as const, autoGenerateMedia: false };
        return agentConfig
            ? { ...defaults, ...agentConfig, autoGenerateMedia: rememberedAutoGenerate }
            : {
                  textApiMode: "chat",
                  autoGenerateMedia: rememberedAutoGenerate,
                  imageQuality: effectiveConfig.quality,
                  imageSize: effectiveConfig.size,
                  videoQuality: effectiveConfig.vquality,
                  videoSize: effectiveConfig.videoSize,
              };
    }, [agentConfig, rememberedAutoGenerate, effectiveConfig.quality, effectiveConfig.size, effectiveConfig.videoSize, effectiveConfig.vquality]);
    const startScriptGeneration = useCallback((setup: CanvasScriptSetup) => {
        setScriptGeneratorOpen(false);
        setAssistantMounted(true);
        setAgentPanel((current) => ({ ...current, open: true }));
        setInitialAgentRequest({ prompt: buildCanvasScriptAgentPrompt(setup), references: [], skills: [] });
    }, []);
    const agentEffectiveConfig = useMemo(
        () => ({ ...effectiveConfig, quality: resolvedAgentConfig.imageQuality, size: resolvedAgentConfig.imageSize, vquality: resolvedAgentConfig.videoQuality, videoSize: resolvedAgentConfig.videoSize, count: "1", canvasImageCount: "1" }),
        [effectiveConfig, resolvedAgentConfig],
    );
    const agentEffectiveConfigRef = useRef(agentEffectiveConfig);
    agentEffectiveConfigRef.current = agentEffectiveConfig;

    const nodesRef = useRef(nodes);
    const connectionsRef = useRef(connections);
    const previousMentionReferencesRef = useRef<Map<string, CanvasResourceReference[]>>(new Map());
    const compositionTasks = useCanvasComposition(projectId, nodesRef, setNodes, connectionsRef, setConnections);
    const consumedAgentRequestProjectRef = useRef<string | null>(null);
    const selectedNodeIdsRef = useRef(selectedNodeIds);
    const viewportRef = useRef(viewport);
    const connectingParamsRef = useRef(connectingParams);
    const connectionTargetNodeIdRef = useRef(connectionTargetNodeId);
    const selectionBoxRef = useRef(selectionBox);
    const pendingConnectionCreateRef = useRef(pendingConnectionCreate);
    const runningRequestRef = useRef<symbol | null>(null);
    const nodeTaskRunsRef = useRef(new Map<string, CanvasNodeTaskRun>());
    const recoveryToken = useUserStore((state) => state.token);
    const missingVideoTasksRef = useRef(new Map<string, number>());
    const missingAudioTasksRef = useRef(new Map<string, number>());
    const pollingVideoNodeIdsRef = useRef(new Map<string, AbortController>());
    const pollingImageNodeIdsRef = useRef(new Map<string, AbortController>());
    const pollingAudioNodeIdsRef = useRef(new Map<string, AbortController>());
    const hasLoadingTimedNodes = nodes.some((node) => node.metadata?.status === NODE_STATUS_LOADING && !node.metadata.content && (node.type === CanvasNodeType.Video || isCanvasImageNodeType(node.type) || node.type === CanvasNodeType.Audio));

    const rememberNodeTask = useCallback((nodeId: string, id: string | undefined, task: CanvasImageTask | CanvasAudioTask | VideoResponse) => {
        const run = nodeTaskRunsRef.current.get(`${nodeId}:${id}`);
        if (!run || run.controller.signal.aborted || (run.task && canvasVideoTaskCompleted(run.task) && !canvasVideoTaskCompleted(task) && !canvasTaskFailed(task.status))) return;
        run.task = task;
    }, []);

    const submitNodeTask = useCallback(
        <T extends CanvasImageTask | CanvasAudioTask | VideoResponse>(nodeId: string, id: string, request: (signal: AbortSignal, onServerTask: (backend?: "account" | "workflow") => void) => Promise<T>) => {
            const controller = new AbortController();
            const run: CanvasNodeTaskRun = { id, controller };
            nodeTaskRunsRef.current.set(nodeId, run);
            nodeTaskRunsRef.current.set(`${nodeId}:${id}`, run);
            const submission = (async () => {
                if (useUserStore.getState().token) {
                    // A new video node is queued in React immediately before this call.
                    // Wait for its committed state instead of assuming one zero-delay
                    // timer is enough; otherwise we can reject a valid task before the
                    // request reaches the API.
                    let taskNode: CanvasNodeData | undefined;
                    for (let attempt = 0; attempt < 120; attempt++) {
                        if (!canEditCanvas(projectId)) throw new GenerationBlocked("canvas_access", "canvas_read_only", "编辑权限已变化，本机草稿保留");
                        taskNode = nodesRef.current.find((node) => node.id === nodeId);
                        if (taskNode?.metadata?.clientTaskId === id) break;
                        await new Promise<void>((resolve) => window.setTimeout(resolve, 16));
                    }
                    taskNode = nodesRef.current.find((node) => node.id === nodeId);
                    if (taskNode?.metadata?.clientTaskId !== id) throw new GenerationBlocked("node_sync", "task_node_timeout", "任务节点状态同步超时，请稍后重试");
                    const store = useCanvasStore.getState();
                    store.updateProject(projectId, { nodes: nodesRef.current, connections: connectionsRef.current });
                    try { await ensureCanvasTaskSaved(projectId, nodeId, id); }
                    catch { throw new GenerationBlocked("node_sync", "task_node_not_ready", "本地画布中找不到对应的任务节点或任务编号"); }
                    if (!canEditCanvas(projectId)) throw new GenerationBlocked("canvas_access", "canvas_read_only", "编辑权限已变化");
                }
                return request(controller.signal, (backend = "account") => {
                run.backend = backend;
                setNodes((prev) => prev.map((node) => (node.id === nodeId && node.metadata?.clientTaskId === id ? { ...node, metadata: { ...node.metadata, taskBackend: backend } } : node)));
                });
            })().then(
                (task) => {
                    rememberNodeTask(nodeId, id, task);
                    return task;
                },
                (error) => {
                    if (!nodeTaskRunsRef.current.get(`${nodeId}:${id}`)?.task)
                        rememberNodeTask(nodeId, id, { id, source: run.backend === "workflow" ? "workflow" : undefined, status: "failed", error: { message: error instanceof Error ? error.message : "生成失败" } });
                    throw error;
                },
            );
            run.submission = submission;
            void submission
                .finally(() => {
                    delete run.submission;
                })
                .catch(() => undefined);
            return submission;
        },
        [rememberNodeTask, projectId],
    );

    const isNodeTaskActive = useCallback((nodeId: string, id?: string) => {
        const run = nodeTaskRunsRef.current.get(nodeId);
        return !run || (run.id === id && !run.controller.signal.aborted);
    }, []);

    const handleStopNode = useCallback(
        async (nodeId: string) => {
            const node = nodesRef.current.find((item) => item.id === nodeId);
            if (node?.type === CanvasNodeType.Composition) {
                await compositionTasks.cancel(nodeId);
                return;
            }
            const id = node?.metadata?.clientTaskId;
            if (!node || !id || node.metadata?.isBatchRoot || (node.metadata?.status !== "loading" && node.metadata?.status !== "stopping")) return;
            const kind = isCanvasImageNodeType(node.type) ? "image" : node.type === CanvasNodeType.Video ? "video" : node.type === CanvasNodeType.Audio ? "audio" : null;
            if (!kind) return;
            const run: CanvasNodeTaskRun = nodeTaskRunsRef.current.get(nodeId) || { id, controller: new AbortController(), backend: node.metadata?.taskBackend };
            if (run.id !== id || run.stopping) return;
            nodeTaskRunsRef.current.set(nodeId, run);
            nodeTaskRunsRef.current.set(`${nodeId}:${id}`, run);
            run.stopping = true;
            const updateTaskNodes = (update: (items: CanvasNodeData[]) => CanvasNodeData[]) => {
                const apply = (items: CanvasNodeData[]) => (items.some((item) => item.id === nodeId && item.metadata?.clientTaskId === id) ? update(items) : items);
                setNodes(apply);
                for (const entry of [...historyRef.current.past, ...historyRef.current.future, ...(lastHistoryRef.current ? [lastHistoryRef.current] : [])]) entry.nodes = apply(entry.nodes);
            };
            const root = nodesRef.current.find((item) => item.id === node.metadata?.batchRootId && item.metadata?.isBatchRoot && item.metadata.primaryImageId === nodeId);
            updateTaskNodes((prev) =>
                prev.map((item) =>
                    (item.id === nodeId && item.metadata?.clientTaskId === id) || (item.id === root?.id && item.metadata?.primaryImageId === nodeId) ? { ...item, metadata: { ...item.metadata, status: "stopping", errorDetails: undefined } } : item,
                ),
            );
            try {
                if (run.backend) {
                    if (kind !== "video" || run.backend === "workflow") await run.submission?.catch(() => undefined);
                    const result = await stopCanvasTask(kind, id, run.backend === "workflow");
                    if (!result.stopped) {
                        updateTaskNodes((prev) =>
                            prev.map((item) =>
                                ((item.id === nodeId && item.metadata?.clientTaskId === id) || (item.id === root?.id && item.metadata?.primaryImageId === nodeId)) && item.metadata?.status === "stopping"
                                    ? { ...item, metadata: { ...item.metadata, status: NODE_STATUS_LOADING, ...(item.id === nodeId && run.backend === "workflow" && run.task?.id ? { [`${kind}TaskId`]: run.task.id } : {}) } }
                                    : item,
                            ),
                        );
                        return;
                    }
                }
                run.controller.abort();
                pollingImageNodeIdsRef.current.get(nodeId)?.abort();
                if (root) pollingImageNodeIdsRef.current.get(root.id)?.abort();
                pollingVideoNodeIdsRef.current.get(nodeId)?.abort();
                pollingAudioNodeIdsRef.current.get(nodeId)?.abort();
                updateTaskNodes((prev) =>
                    prev.map((item) =>
                        (item.id === nodeId && item.metadata?.clientTaskId === id && item.metadata?.status === "stopping") || (item.id === node.metadata?.batchRootId && item.metadata?.primaryImageId === nodeId && item.metadata.status === "stopping")
                            ? { ...item, metadata: { ...item.metadata, ...(item.metadata?.batchRootId ? { count: 1 } : {}), status: "stopped", durationMs: Date.now() - (item.metadata?.startedAt || Date.now()), errorDetails: undefined } }
                            : item,
                    ),
                );
            } catch (error) {
                const errorDetails = error instanceof Error ? error.message : "停止失败，请重试停止";
                message.error(generationErrorMessage(error));
                updateTaskNodes((prev) =>
                    prev.map((item) =>
                        (item.id === nodeId && item.metadata?.clientTaskId === id) || (item.id === root?.id && item.metadata?.primaryImageId === nodeId && item.metadata.status === "stopping")
                            ? { ...item, metadata: { ...item.metadata, errorDetails } }
                            : item,
                    ),
                );
            } finally {
                run.stopping = false;
            }
        },
        [message],
    );

    const createHistoryEntry = useCallback(
        (): CanvasHistoryEntry => ({
            nodes: nodesRef.current,
            connections: connectionsRef.current,
            backgroundMode,
            showImageInfo,
        }),
        [backgroundMode, showImageInfo],
    );

    const cleanupCanvasFiles = useCallback(
        (extra?: unknown, storageKeys?: ReadonlyMap<string, string>) => {
            cleanupAssetImages({ extra, history: historyRef.current, lastHistory: lastHistoryRef.current, tasks: Array.from(nodeTaskRunsRef.current.values()) }, storageKeys);
        },
        [cleanupAssetImages],
    );

    const getBatchGroupNodes = useCallback(
        (activeNode: CanvasNodeData | null) => {
            if (!activeNode) return [];
            const rootId = activeNode.metadata?.batchRootId || (activeNode.metadata?.isBatchRoot ? activeNode.id : null);
            if (!rootId) return [activeNode];
            return nodes.filter((n) => n.metadata?.batchRootId === rootId && isCanvasImageNodeType(n.type) && n.metadata?.content);
        },
        [nodes],
    );

    useEffect(() => {
        if (!previewNodeId) return;
        const handlePreviewKeyDown = (event: KeyboardEvent) => {
            const pn = previewNodeId ? nodesRef.current.find((n) => n.id === previewNodeId) : null;
            if (!pn) return;
            const group = getBatchGroupNodes(pn);
            if (group.length <= 1) {
                if (event.key === "Escape") {
                    event.preventDefault();
                    setPreviewNodeId(null);
                }
                return;
            }
            const idx = group.findIndex((n) => n.id === previewNodeId);
            if (event.key === "ArrowLeft") {
                event.preventDefault();
                if (idx > 0) setPreviewNodeId(group[idx - 1].id);
            } else if (event.key === "ArrowRight") {
                event.preventDefault();
                if (idx < group.length - 1) setPreviewNodeId(group[idx + 1].id);
            } else if (event.key === "Escape") {
                event.preventDefault();
                setPreviewNodeId(null);
            }
        };
        window.addEventListener("keydown", handlePreviewKeyDown);
        return () => window.removeEventListener("keydown", handlePreviewKeyDown);
    }, [previewNodeId, getBatchGroupNodes]);

    useEffect(
        () => () => {
            const storageKeys = historyCleanupKeysRef.current;
            collectImageStorageKeys([historyRef.current, lastHistoryRef.current, Array.from(nodeTaskRunsRef.current.values())], new Set(), undefined, storageKeys).forEach((key) => storageKeys.set(key, key));
            historyCleanupKeysRef.current = new Map<string, string>();
            if (historyCleanupTimerRef.current) {
                clearTimeout(historyCleanupTimerRef.current);
                historyCleanupTimerRef.current = null;
            }
            const usedKeys = collectImageStorageKeys(nodesRef.current, new Set(), storageKeys);
            if (Array.from(storageKeys.values()).some((key) => !usedKeys.has(key))) cleanupAssetImages({ nodes: nodesRef.current }, storageKeys, useUserStore.getState().token);
        },
        [cleanupAssetImages],
    );

    useEffect(() => {
        if (!hydrated) return;
        setProjectLoaded(false);
        setInitialAgentRequest(null);
        setReferencePickerNodeId(null);
        consumedAgentRequestProjectRef.current = null;
        const project = openProject(projectId);
        if (!project) {
            router.replace("/canvas");
            return;
        }

        let cancelled = false;
        const restoredNodes = resetInterruptedGeneration(project.nodes);
        setResolvedMediaUrls({});
        nodesRef.current = restoredNodes;
        const restore = () => {
            for (const node of restoredNodes) {
                const id = node.metadata?.clientTaskId;
                if (!id) continue;
                const run: CanvasNodeTaskRun = { id, controller: new AbortController(), backend: node.metadata?.taskBackend };
                nodeTaskRunsRef.current.set(node.id, run);
                nodeTaskRunsRef.current.set(`${node.id}:${id}`, run);
            }
            const restoredSessions = syncAssistantReferences(normalizeCanvasAgentSessions(project.chatSessions), restoredNodes, true);
            setNodes(restoredNodes);
            setConnections(project.connections);
            setChatSessions(restoredSessions);
            setActiveChatId(project.activeChatId || null);
            setAgentConfig(project.agentConfig || null);
            setBackgroundMode(project.backgroundMode);
            setShowImageInfo(project.showImageInfo || false);
            setViewport(project.viewport);
            setSidePanel(project.sidePanel || DEFAULT_CANVAS_SIDE_PANEL);
            const restoredAgentPanel = project.agentPanel || DEFAULT_CANVAS_AGENT_PANEL;
            setAgentPanel(restoredAgentPanel);
            setAssistantMounted(restoredAgentPanel.open);
            historyRef.current = { past: [], future: [] };
            if (historyCommitTimerRef.current) {
                clearTimeout(historyCommitTimerRef.current);
                historyCommitTimerRef.current = null;
            }
            lastHistoryRef.current = {
                nodes: restoredNodes,
                connections: project.connections,
                backgroundMode: project.backgroundMode,
                showImageInfo: project.showImageInfo || false,
            };
            setHistoryState({ canUndo: false, canRedo: false });
            setProjectLoaded(true);
            void hydrateCanvasImages(restoredNodes, (source, resolved) => {
                if (cancelled || !resolved.metadata?.content || resolved.metadata.content === source.metadata?.content) return;
                const current = nodesRef.current.find((node) => node.id === source.id);
                if (!current || current.metadata?.storageKey !== source.metadata?.storageKey || current.metadata?.content !== source.metadata?.content) return;
                setResolvedMediaUrls((urls) => ({
                    ...urls,
                    [source.id]: { storageKey: source.metadata?.storageKey, sourceContent: source.metadata?.content || "", url: resolved.metadata!.content! },
                }));
            });
        };
        restore();
        return () => {
            cancelled = true;
        };
    }, [hydrated, openProject, projectId, router]);

    useEffect(() => {
        if (!projectLoaded) return;
        const openFromLink = () => {
            const params = new URLSearchParams(window.location.hash.slice(1));
            if (!params.has("agentUrl") && !params.has("agentToken")) return;
            setAssistantMounted(true);
            setAgentPanel((current) => ({ ...current, open: true }));
        };
        openFromLink();
        window.addEventListener("hashchange", openFromLink);
        return () => window.removeEventListener("hashchange", openFromLink);
    }, [projectLoaded, projectId]);

    useEffect(() => {
        if (!projectLoaded || applyingHistoryRef.current || historyPausedRef.current) return;
        const next = createHistoryEntry();
        const previous = lastHistoryRef.current;
        if (previous?.nodes === next.nodes && previous.connections === next.connections && previous.backgroundMode === next.backgroundMode && previous.showImageInfo === next.showImageInfo) return;

        if (historyCommitTimerRef.current) clearTimeout(historyCommitTimerRef.current);
        historyCommitTimerRef.current = setTimeout(() => {
            const current = createHistoryEntry();
            const last = lastHistoryRef.current;
            if (!last) return;
            const historyDropped = historyRef.current.past.length >= 10 || historyRef.current.future.length > 0;
            if (historyDropped) {
                const dropped = [...historyRef.current.past.slice(0, -9), ...historyRef.current.future];
                collectImageStorageKeys([dropped, Array.from(nodeTaskRunsRef.current.values())], new Set(), undefined, historyCleanupKeysRef.current).forEach((key) => historyCleanupKeysRef.current.set(key, key));
                const retainedNodes = [...current.nodes, ...last.nodes, ...historyRef.current.past.slice(-9).flatMap((entry) => entry.nodes)];
                const retainedRuns = new Set(retainedNodes.map((node) => `${node.id}:${node.metadata?.clientTaskId || ""}`));
                nodeTaskRunsRef.current.forEach((run, key) => {
                    if (key.includes(":") && !retainedRuns.has(key)) {
                        delete run.task;
                        nodeTaskRunsRef.current.delete(key);
                    }
                });
            }
            historyRef.current.past = [...historyRef.current.past.slice(-9), last];
            historyRef.current.future = [];
            setHistoryState({ canUndo: true, canRedo: false });
            lastHistoryRef.current = current;
            historyCommitTimerRef.current = null;
            if (historyDropped) {
                if (historyCleanupTimerRef.current) clearTimeout(historyCleanupTimerRef.current);
                historyCleanupTimerRef.current = setTimeout(() => {
                    historyCleanupTimerRef.current = null;
                    const storageKeys = historyCleanupKeysRef.current;
                    historyCleanupKeysRef.current = new Map<string, string>();
                    cleanupCanvasFiles(undefined, storageKeys);
                }, 2000);
            }
        }, 180);

        return () => {
            if (historyCommitTimerRef.current) {
                clearTimeout(historyCommitTimerRef.current);
                historyCommitTimerRef.current = null;
            }
        };
    }, [backgroundMode, cleanupCanvasFiles, connections, createHistoryEntry, nodes, projectLoaded, showImageInfo]);

    useLayoutEffect(() => {
        if (!projectLoaded || historyPausedRef.current) return;
        updateProject(projectId, { nodes, connections, chatSessions, activeChatId, agentConfig, backgroundMode, showImageInfo });
    }, [activeChatId, agentConfig, backgroundMode, chatSessions, connections, nodes, projectId, projectLoaded, showImageInfo, updateProject]);

    useEffect(() => {
        if (!projectLoaded) return;
        let disposed = false;
        const session = useUserStore.getState();
        const sessionCurrent = () => !disposed && useUserStore.getState().token === session.token && useUserStore.getState().user?.id === session.user?.id;
        const videoControllers = new Set<AbortController>();
        const pollCanvasTasks = () => {
            if (!sessionCurrent()) return;
            nodesRef.current
                .filter((node) => node.metadata?.status === "stopping" && !node.metadata.errorDetails)
                .forEach((node) => {
                    void handleStopNode(node.id);
                });
            const videoTargets = nodesRef.current.filter((node) => node.type === CanvasNodeType.Video && node.metadata?.status === NODE_STATUS_LOADING && !node.metadata.content && canvasVideoTaskId(node.metadata));
            videoTargets.forEach((node) => {
                // prepare 期间只有客户端占位 ID，此时发起恢复查询会造成误导性的 404。
                if (isCanvasTaskSubmissionPending(nodeTaskRunsRef.current.get(node.id), node.metadata?.clientTaskId)) return;
                if (pollingVideoNodeIdsRef.current.has(node.id)) return;
                const taskId = canvasVideoTaskId(node.metadata);
                const workflowToken = node.metadata?.workflowRef ? useUserStore.getState().token : "";
                const generationConfig = buildCanvasGenerationConfig(effectiveConfig, node, "video");
                if (!taskId || (!node.metadata?.workflowRef && !isAiConfigReady(generationConfig, generationConfig.model))) return;
                const controller = new AbortController();
                pollingVideoNodeIdsRef.current.set(node.id, controller);
                videoControllers.add(controller);
                const recoveryKey = `${node.id}:${node.metadata?.clientTaskId || ""}:${taskId}`;
                const current = (items: CanvasNodeData[]) =>
                    sessionCurrent() && !controller.signal.aborted && isNodeTaskActive(node.id, node.metadata?.clientTaskId) && isCurrentVideoRecovery(items.find((item) => item.id === node.id)?.metadata, node.metadata);
                void (
                    node.metadata?.workflowRef
                        ? getWorkflowTask(workflowToken, taskId, controller.signal).then((task) => workflowVideoTask(task, workflowToken))
                        : pollVideoGenerationTaskStatus(generationConfig, canvasVideoTaskFromMetadata(node.metadata), controller.signal)
                )
                    .then((task) => {
                        if (!current(nodesRef.current)) return;
                        missingVideoTasksRef.current.delete(recoveryKey);
                        rememberNodeTask(node.id, node.metadata?.clientTaskId, task);
                        setNodes((prev) => (current(prev) ? applyCanvasVideoTaskUpdate(prev, node.id, task, generationConfig, node.metadata?.startedAt || Date.now(), { width: node.width, height: node.height }, node.metadata?.clientTaskId) : prev));
                    })
                    .catch((error: unknown) => {
                        if (!current(nodesRef.current) || !node.metadata?.workflowRef) return;
                        const failure = videoRecoveryFailure(error instanceof WorkflowRequestError ? error : {}, Boolean(nodeTaskRunsRef.current.get(node.id)?.submission), missingVideoTasksRef.current.get(recoveryKey), Date.now());
                        if (failure.missingSince === undefined) missingVideoTasksRef.current.delete(recoveryKey);
                        else missingVideoTasksRef.current.set(recoveryKey, failure.missingSince);
                        setNodes((prev) =>
                            !current(prev)
                                ? prev
                                : prev.map((item) =>
                                      item.id !== node.id
                                          ? item
                                          : {
                                                ...item,
                                                metadata: {
                                                    ...item.metadata,
                                                    taskRecovery: { taskId, message: failure.message },
                                                    ...(failure.missing
                                                        ? { status: NODE_STATUS_ERROR, errorDetails: "任务不存在或当前账号无权访问，请确认账号和任务记录。", videoTaskState: undefined, videoQueueCount: undefined, videoQueueUpdatedAt: undefined }
                                                        : {}),
                                                },
                                            },
                                  ),
                        );
                    })
                    .finally(() => {
                        videoControllers.delete(controller);
                        if (pollingVideoNodeIdsRef.current.get(node.id) === controller) pollingVideoNodeIdsRef.current.delete(node.id);
                    });
            });
            const imageTargets = nodesRef.current.filter((node) => isCanvasImageNodeType(node.type) && node.metadata?.status === NODE_STATUS_LOADING && !node.metadata.content && node.metadata.imageTaskId);
            imageTargets.forEach((node) => {
                if (pollingImageNodeIdsRef.current.has(node.id) || !node.metadata?.imageTaskId) return;
                const workflowToken = node.metadata.workflowRef ? useUserStore.getState().token : "";
                const controller = new AbortController();
                pollingImageNodeIdsRef.current.set(node.id, controller);
                void (
                    node.metadata.workflowRef ? getWorkflowTask(workflowToken, node.metadata.imageTaskId, controller.signal).then((task) => workflowImageTask(task, workflowToken)) : pollCanvasImageTaskStatus(node.metadata.imageTaskId, controller.signal)
                )
                    .then((task) => {
                        if (controller.signal.aborted) return;
                        rememberNodeTask(node.metadata?.clientTaskId ? node.id : node.metadata?.primaryImageId || node.id, node.metadata?.clientTaskId || node.metadata?.imageTaskId, task);
                        if (!node.metadata?.isBatchRoot && !isNodeTaskActive(node.id, node.metadata?.clientTaskId)) return;
                        setNodes((prev) => applyCanvasImageTaskUpdate(prev, node.id, task, node.metadata?.startedAt || Date.now(), { width: node.width, height: node.height }, node.metadata?.clientTaskId));
                        setConnections((prev) => (node.metadata?.isBatchRoot || isNodeTaskActive(node.id, node.metadata?.clientTaskId) ? applyCanvasImageTaskConnections(prev, node.id, task, node.metadata?.batchRootId) : prev));
                    })
                    .catch(() => undefined)
                    .finally(() => {
                        pollingImageNodeIdsRef.current.delete(node.id);
                    });
            });
            const audioTargets = nodesRef.current.filter((node) => node.type === CanvasNodeType.Audio && node.metadata?.status === NODE_STATUS_LOADING && !node.metadata.content && node.metadata.audioTaskId);
            audioTargets.forEach((node) => {
                if (pollingAudioNodeIdsRef.current.has(node.id) || !node.metadata?.audioTaskId) return;
                const taskId = node.metadata.audioTaskId;
                const recoveryKey = `${node.id}:${node.metadata.clientTaskId || ""}:${taskId}`;
                const startedAt = parseCanvasTaskTime(node.metadata.startedAt);
                if (canvasAudioTaskExpired(startedAt, Date.now())) {
                    missingAudioTasksRef.current.delete(recoveryKey);
                    setNodes((prev) => prev.map((item) => item.id === node.id && item.metadata?.clientTaskId === node.metadata?.clientTaskId && item.metadata?.status === NODE_STATUS_LOADING
                        ? { ...item, metadata: { ...item.metadata, status: NODE_STATUS_ERROR, durationMs: Date.now() - startedAt, errorDetails: "音频任务超过30分钟仍未完成，可能已中断；任务记录已保留，可重新生成。" } }
                        : item));
                    return;
                }
                const workflowToken = node.metadata.workflowRef ? useUserStore.getState().token : "";
                const controller = new AbortController();
                pollingAudioNodeIdsRef.current.set(node.id, controller);
                const current = (items: CanvasNodeData[]) => sessionCurrent() && !controller.signal.aborted && isCurrentAudioRecovery(items.find((item) => item.id === node.id)?.metadata, node.metadata);
                void (
                    node.metadata.workflowRef ? getWorkflowTask(workflowToken, taskId, controller.signal).then((task) => workflowAudioTask(task, workflowToken)) : pollCanvasAudioTaskStatus(taskId, controller.signal)
                )
                    .then((task) => {
                        if (!current(nodesRef.current)) return;
                        missingAudioTasksRef.current.delete(recoveryKey);
                        rememberNodeTask(node.id, node.metadata?.clientTaskId, task);
                        if (!isNodeTaskActive(node.id, node.metadata?.clientTaskId)) return;
                        setNodes((prev) => applyCanvasAudioTaskUpdate(prev, node.id, task, node.metadata?.startedAt || Date.now(), node.metadata?.clientTaskId));
                    })
                    .catch((error: unknown) => {
                        if (!current(nodesRef.current)) return;
                        const failure = audioRecoveryFailure(error instanceof Error ? error as Error & { status?: number } : {}, Boolean(nodeTaskRunsRef.current.get(node.id)?.submission), missingAudioTasksRef.current.get(recoveryKey), Date.now());
                        if (failure.missingSince === undefined) missingAudioTasksRef.current.delete(recoveryKey);
                        else missingAudioTasksRef.current.set(recoveryKey, failure.missingSince);
                        setNodes((prev) => prev.map((item) => {
                            if (item.id !== node.id || item.metadata?.clientTaskId !== node.metadata?.clientTaskId || item.metadata?.status !== NODE_STATUS_LOADING) return item;
                            return { ...item, metadata: { ...item.metadata, ...(failure.failed ? { status: NODE_STATUS_ERROR, durationMs: Date.now() - (startedAt || Date.now()), errorDetails: failure.message } : { taskRecovery: { taskId, message: failure.message } }) } };
                        }));
                    })
                    .finally(() => {
                        pollingAudioNodeIdsRef.current.delete(node.id);
                    });
            });
        };
        pollCanvasTasks();
        const timer = window.setInterval(pollCanvasTasks, VIDEO_POLL_INTERVAL_MS);
        return () => {
            disposed = true;
            window.clearInterval(timer);
            for (const controller of videoControllers) controller.abort();
            for (const [id, controller] of pollingVideoNodeIdsRef.current) if (videoControllers.has(controller)) pollingVideoNodeIdsRef.current.delete(id);
        };
    }, [effectiveConfig, handleStopNode, isAiConfigReady, isNodeTaskActive, projectLoaded, projectId, recoveryToken, rememberNodeTask]);

    useEffect(() => {
        if (!hasLoadingTimedNodes) return;
        setCanvasNow(Date.now());
        const timer = window.setInterval(() => setCanvasNow(Date.now()), 1000);
        return () => window.clearInterval(timer);
    }, [hasLoadingTimedNodes]);

    useEffect(() => {
        if (!dialogNodeId) setNodeImageSettingsOpen(false);
    }, [dialogNodeId]);

    useEffect(() => {
        if (!projectLoaded) return;
        if (viewportSaveTimerRef.current) clearTimeout(viewportSaveTimerRef.current);
        viewportSaveTimerRef.current = setTimeout(() => {
            updateProject(projectId, { viewport: viewportRef.current });
            viewportSaveTimerRef.current = null;
        }, 500);
        return () => {
            if (viewportSaveTimerRef.current) clearTimeout(viewportSaveTimerRef.current);
        };
    }, [projectId, projectLoaded, updateProject, viewport]);

    useEffect(() => {
        if (!projectLoaded) return;
        if (sidePanelSaveTimerRef.current) clearTimeout(sidePanelSaveTimerRef.current);
        sidePanelSaveTimerRef.current = setTimeout(() => {
            updateProject(projectId, { sidePanel, agentPanel });
            sidePanelSaveTimerRef.current = null;
        }, 500);
        return () => {
            if (sidePanelSaveTimerRef.current) clearTimeout(sidePanelSaveTimerRef.current);
        };
    }, [projectId, projectLoaded, sidePanel, agentPanel, updateProject]);

    useLayoutEffect(() => {
        nodesRef.current = nodes;
        connectionsRef.current = connections;
        selectedNodeIdsRef.current = selectedNodeIds;
        viewportRef.current = viewport;
        connectingParamsRef.current = connectingParams;
        connectionTargetNodeIdRef.current = connectionTargetNodeId;
        pendingConnectionCreateRef.current = pendingConnectionCreate;
    }, [nodes, connections, selectedNodeIds, viewport, connectingParams, connectionTargetNodeId, pendingConnectionCreate]);

    useLayoutEffect(() => {
        selectionBoxRef.current = selectionBox;
    }, [selectionBox]);

    useEffect(() => {
        const el = containerRef.current;
        if (!el) return;

        const updateSize = () => {
            const rect = el.getBoundingClientRect();
            setSize({ width: rect.width, height: rect.height });
            if (!didInitialCenterRef.current) {
                didInitialCenterRef.current = true;
                setViewport({ x: rect.width / 2, y: rect.height / 2, k: 1 });
            }
        };

        updateSize();
        const resizeObserver = new ResizeObserver(updateSize);
        resizeObserver.observe(el);
        return () => resizeObserver.disconnect();
    }, []);

    const screenToCanvas = useCallback((clientX: number, clientY: number) => {
        const rect = containerRef.current?.getBoundingClientRect();
        const currentViewport = viewportRef.current;
        const localX = clientX - (rect?.left || 0);
        const localY = clientY - (rect?.top || 0);

        return {
            x: (localX - currentViewport.x) / currentViewport.k,
            y: (localY - currentViewport.y) / currentViewport.k,
        };
    }, []);

    const getCanvasCenter = useCallback(() => {
        const rect = containerRef.current?.getBoundingClientRect();
        return screenToCanvas((rect?.left || 0) + (rect?.width || size.width) / 2 + Math.random() * 360 - 180, (rect?.top || 0) + (rect?.height || size.height) / 2 + Math.random() * 240 - 120);
    }, [screenToCanvas, size.height, size.width]);

    const setConnecting = useCallback((next: ConnectionHandle | null) => {
        connectingParamsRef.current = next;
        setConnectingParams(next);
        if (!next) {
            connectionTargetNodeIdRef.current = null;
            setConnectionTargetNodeId(null);
        }
    }, []);

    const keepNodeToolbar = useCallback(
        (nodeId: string) => {
            if (nodeDraggingRef.current || nodeImageSettingsOpen || !selectedNodeIdsRef.current.has(nodeId)) return;
            setToolbarNodeId(nodeId);
        },
        [nodeImageSettingsOpen],
    );

    const hideNodeToolbar = useCallback(() => {}, []);

    const connectNodes = useCallback(
        (current: ConnectionHandle, targetNodeId: string) => {
            if (current.nodeId === targetNodeId) return;

            const connection = normalizeConnection(current.nodeId, targetNodeId, nodesRef.current, current.handleType);
            if (!connection) {
                message.warning("配置节点之间不能连接");
                return;
            }
            const { fromNodeId, toNodeId } = connection;
            const exists = connectionsRef.current.some((conn) => conn.fromNodeId === fromNodeId && conn.toNodeId === toNodeId);
            if (!exists) {
                setConnections((prev) => [...prev, { id: `conn-${Date.now()}`, fromNodeId, toNodeId }]);
            }
            setContextMenu(null);
        },
        [message],
    );

    const createConnectedNode = useCallback(
        (type: CanvasNodeType, pending: PendingConnectionCreate) => {
            const workflowRef = isCanvasImageNodeType(type) ? effectiveConfig.imageWorkflowRef : type === CanvasNodeType.Video ? effectiveConfig.videoWorkflowRef : type === CanvasNodeType.Audio ? effectiveConfig.audioWorkflowRef : undefined;
            const metadata =
                type === CanvasNodeType.Config
                    ? { model: effectiveConfig.imageModel || effectiveConfig.model, size: effectiveConfig.size, count: getGenerationCount(effectiveConfig.canvasImageCount || effectiveConfig.count), workflowRef: effectiveConfig.imageWorkflowRef }
                    : workflowRef
                      ? { workflowRef }
                      : undefined;
            const newNode = createCanvasNode(type, pending.position, { ...metadata, ...manualNodeModelMetadata(type, agentConfig?.manualNodeModels) });
            const connection = normalizeConnection(pending.connection.nodeId, newNode.id, [...nodesRef.current, newNode], pending.connection.handleType);
            if (!connection) {
                message.warning("配置节点之间不能连接");
                return;
            }
            setNodes((prev) => [...prev, newNode]);
            setConnections((prev) => [...prev, { id: nanoid(), ...connection }]);
            setSelectedNodeIds(new Set([newNode.id]));
            setSelectedConnectionId(null);
            if (type !== CanvasNodeType.Text && type !== CanvasNodeType.Audio && type !== CanvasNodeType.Director && type !== CanvasNodeType.Composition) setDialogNodeId(newNode.id);
            setPendingConnectionCreate(null);
            setConnecting(null);
        },
        [
            agentConfig?.manualNodeModels,
            effectiveConfig.audioWorkflowRef,
            effectiveConfig.canvasImageCount,
            effectiveConfig.count,
            effectiveConfig.imageModel,
            effectiveConfig.imageWorkflowRef,
            effectiveConfig.model,
            effectiveConfig.size,
            effectiveConfig.videoWorkflowRef,
            message,
            setConnecting,
        ],
    );

    const cancelPendingConnectionCreate = useCallback(() => {
        setPendingConnectionCreate(null);
        setConnecting(null);
    }, [setConnecting]);

    const getConnectionDropTarget = useCallback(
        (clientX: number, clientY: number, current: ConnectionHandle): ConnectionDropTarget => {
            const world = screenToCanvas(clientX, clientY);
            const scale = Math.max(viewportRef.current.k, 0.05);
            const padding = CONNECTION_NODE_HIT_PADDING / scale;
            const handleRadius = CONNECTION_HANDLE_HIT_RADIUS / scale;
            let isNearNode = false;
            let bestNodeId: string | null = null;
            let bestPriority = Number.POSITIVE_INFINITY;

            [...nodesRef.current]
                .filter((node) => !isHiddenBatchChild(node, nodesRef.current))
                .reverse()
                .forEach((node) => {
                    const anchor = getConnectionTargetAnchor(node, current);
                    const dx = world.x - anchor.x;
                    const dy = world.y - anchor.y;
                    const hitsHandle = dx * dx + dy * dy <= handleRadius * handleRadius;
                    const hitsInside = world.x >= node.position.x && world.x <= node.position.x + node.width && world.y >= node.position.y && world.y <= node.position.y + node.height;
                    const hitsExpanded = world.x >= node.position.x - padding && world.x <= node.position.x + node.width + padding && world.y >= node.position.y - padding && world.y <= node.position.y + node.height + padding;

                    if (!hitsHandle && !hitsInside && !hitsExpanded) return;
                    isNearNode = true;
                    if (node.id === current.nodeId || !normalizeConnection(current.nodeId, node.id, nodesRef.current, current.handleType)) return;

                    const priority = hitsInside ? 0 : hitsHandle ? 1 : 2;
                    if (priority < bestPriority) {
                        bestNodeId = node.id;
                        bestPriority = priority;
                    }
                });

            return { nodeId: bestNodeId, isNearNode };
        },
        [screenToCanvas],
    );

    const nodeById = useMemo(() => new Map(nodes.map((node) => [node.id, node])), [nodes]);
    const renderNodeById = useMemo(() => {
        const map = new Map<string, CanvasNodeData>();
        nodes.forEach((node) => {
            const media = resolvedMediaUrls[node.id];
            map.set(node.id, media && media.storageKey === node.metadata?.storageKey && media.sourceContent === (node.metadata?.content || "")
                ? { ...node, metadata: { ...node.metadata, content: media.url } }
                : node);
        });
        return map;
    }, [nodes, resolvedMediaUrls]);
    const hiddenBatchRenderNodeIds = useMemo(() => {
        const hidden = new Set<string>();
        for (const node of nodes) {
            const rootId = node.metadata?.batchRootId;
            if (!rootId) continue;
            const root = nodeById.get(rootId);
            if (root && !root.metadata?.imageBatchExpanded && !collapsingBatchIds.has(rootId)) hidden.add(node.id);
        }
        return hidden;
    }, [collapsingBatchIds, nodeById, nodes]);
    const hiddenBatchConnectionNodeIds = useMemo(() => {
        const hidden = new Set<string>();
        for (const node of nodes) {
            const rootId = node.metadata?.batchRootId;
            const root = rootId ? nodeById.get(rootId) : undefined;
            if (root && !root.metadata?.imageBatchExpanded) hidden.add(node.id);
        }
        return hidden;
    }, [nodeById, nodes]);
    const visibleNodes = useMemo(() => {
        const padding = 280;
        const rect = containerRef.current?.getBoundingClientRect();
        const width = rect?.width || size.width;
        const height = rect?.height || size.height;
        const viewLeft = -viewport.x / viewport.k - padding;
        const viewTop = -viewport.y / viewport.k - padding;
        const viewRight = viewLeft + width / viewport.k + padding * 2;
        const viewBottom = viewTop + height / viewport.k + padding * 2;

        return nodes.filter((node) => !hiddenBatchRenderNodeIds.has(node.id) && node.position.x + node.width > viewLeft && node.position.x < viewRight && node.position.y + node.height > viewTop && node.position.y < viewBottom);
    }, [hiddenBatchRenderNodeIds, nodes, size.height, size.width, viewport.k, viewport.x, viewport.y]);
    const connectionsByTargetNodeId = useMemo(() => {
        const map = new Map<string, CanvasConnection[]>();
        for (const connection of connections) {
            const incoming = map.get(connection.toNodeId);
            if (incoming) incoming.push(connection);
            else map.set(connection.toNodeId, [connection]);
        }
        return map;
    }, [connections]);
    const toolbarNode = toolbarNodeId ? nodeById.get(toolbarNodeId) || null : null;
    const infoNode = infoNodeId ? nodeById.get(infoNodeId) || null : null;
    const cropNode = cropNodeId ? nodeById.get(cropNodeId) || null : null;
    const audioTrimNode = audioTrimNodeId ? nodeById.get(audioTrimNodeId) || null : null;
    const audioTrimTooShort = Math.round((audioTrimEnd - audioTrimStart) * 100) < 50;

    useEffect(() => {
        setAudioTrimPlaying(false);
        const src = audioTrimNode?.metadata?.content;
        if (!src) return;

        const audio = new Audio(src);
        audioTrimRef.current = audio;
        audio.preload = "metadata";
        setAudioTrimStart(0);
        setAudioTrimEnd(0);
        setAudioTrimDuration(0);

        audio.onloadedmetadata = () => {
            const duration = Number.isFinite(audio.duration) ? Math.floor(audio.duration * 100) / 100 : 0;
            setAudioTrimDuration(duration);
            setAudioTrimEnd(duration);
        };
        audio.onplay = () => setAudioTrimPlaying(true);
        audio.onpause = () => setAudioTrimPlaying(false);
        audio.onended = () => setAudioTrimPlaying(false);
        audio.onerror = () => message.error("音频加载失败");

        return () => {
            audio.pause();
            audio.removeAttribute("src");
            audio.load();
            audioTrimRef.current = null;
        };
    }, [audioTrimNode?.id, audioTrimNode?.metadata?.content, message]);

    useEffect(() => {
        if (!audioTrimPlaying) return;

        let frame = 0;
        const checkEnd = () => {
            const audio = audioTrimRef.current;
            if (!audio || audio.paused) return;

            if (audio.currentTime >= audioTrimEnd) {
                audio.pause();
            } else {
                frame = requestAnimationFrame(checkEnd);
            }
        };

        frame = requestAnimationFrame(checkEnd);
        return () => cancelAnimationFrame(frame);
    }, [audioTrimPlaying, audioTrimEnd]);

    const maskEditNode = maskEditNodeId ? nodeById.get(maskEditNodeId) || null : null;
    const maskEditConfig = maskEditNode ? buildCanvasGenerationConfig(effectiveConfig, maskEditNode, "image") : null;
    const currentMaskEditModel = maskEditModel || maskEditConfig?.model || "";
    const currentMaskEditChannelId = maskEditChannelId || maskEditConfig?.imageChannelId || "";
    const splitNode = splitNodeId ? nodeById.get(splitNodeId) || null : null;
    const upscaleNode = upscaleNodeId ? nodeById.get(upscaleNodeId) || null : null;
    const superResolveNode = superResolveNodeId ? nodeById.get(superResolveNodeId) || null : null;
    const angleNode = angleNodeId ? nodeById.get(angleNodeId) || null : null;
    const contextMenuNode = contextMenu?.type === "node" ? nodeById.get(contextMenu.nodeId) || null : contextMenu?.type === "canvas" && selectedNodeIds.size === 1 ? nodeById.get(Array.from(selectedNodeIds)[0]) || null : null;
    const previewNode = previewNodeId ? nodeById.get(previewNodeId) || null : null;
    const openDirectorNode = openDirectorNodeId ? nodeById.get(openDirectorNodeId) || null : null;
    const hasMultipleSelectedNodes = selectedNodeIds.size > 1;
    const activeNodeId = hasMultipleSelectedNodes ? null : (focusConnections ? null : hoveredNodeId) || (selectedNodeIds.size === 1 ? Array.from(selectedNodeIds)[0] : null);
    const batchChildCountById = useMemo(() => {
        const map = new Map<string, number>();
        nodes.forEach((node) => {
            if (node.metadata?.isBatchRoot) map.set(node.id, node.metadata.batchChildIds?.length || 0);
        });
        return map;
    }, [nodes]);
    const groupChildCountById = useMemo(() => {
        const map = new Map<string, number>();
        nodes.forEach((node) => {
            const groupId = node.metadata?.groupId;
            if (groupId) map.set(groupId, (map.get(groupId) || 0) + 1);
        });
        return map;
    }, [nodes]);
    const batchMotionById = useMemo(() => {
        const map = new Map<string, { x: number; y: number; index: number }>();
        nodes.forEach((node) => {
            const rootId = node.metadata?.batchRootId;
            if (!rootId) return;
            const root = nodeById.get(rootId);
            const index = root?.metadata?.batchChildIds?.indexOf(node.id) ?? 0;
            const stackX = root ? root.position.x + 34 + index * 14 : node.position.x;
            const stackY = root ? root.position.y + 14 + index * 8 : node.position.y;
            map.set(node.id, { x: stackX - node.position.x, y: stackY - node.position.y, index: Math.max(index, 0) });
        });
        return map;
    }, [nodeById, nodes]);
    const relatedHighlight = useMemo(() => {
        const nodeIds = new Set<string>();
        const connectionIds = new Set<string>();

        const focusNodeIds = focusConnections ? selectedNodeIds : new Set(activeNodeId ? [activeNodeId] : []);
        if (!focusNodeIds.size) return { nodeIds, connectionIds };

        focusNodeIds.forEach((id) => nodeIds.add(id));
        connections.forEach((connection) => {
            if (!focusNodeIds.has(connection.fromNodeId) && !focusNodeIds.has(connection.toNodeId)) return;
            connectionIds.add(connection.id);
            nodeIds.add(connection.fromNodeId);
            nodeIds.add(connection.toNodeId);
        });

        return { nodeIds, connectionIds };
    }, [activeNodeId, connections, focusConnections, selectedNodeIds]);
    const visibleConnections = useMemo(() => {
        const padding = 280;
        const rect = containerRef.current?.getBoundingClientRect();
        const width = rect?.width || size.width;
        const height = rect?.height || size.height;
        const bounds = {
            left: -viewport.x / viewport.k - padding,
            top: -viewport.y / viewport.k - padding,
            right: -viewport.x / viewport.k + width / viewport.k + padding,
            bottom: -viewport.y / viewport.k + height / viewport.k + padding,
        };
        const candidates = focusConnections
            ? connections.filter((connection) => relatedHighlight.connectionIds.has(connection.id) || selectedConnectionId === connection.id)
            : connections;
        return visibleCanvasConnections(
            candidates,
            nodeById,
            bounds,
            hiddenBatchConnectionNodeIds,
            selectedConnectionId ? new Set([selectedConnectionId]) : new Set(),
        );
    }, [connections, focusConnections, hiddenBatchConnectionNodeIds, nodeById, relatedHighlight.connectionIds, selectedConnectionId, size.height, size.width, viewport.k, viewport.x, viewport.y]);

    const configInputsById = useMemo(() => {
        const map = new Map<string, NodeGenerationInput[]>();
        nodes.forEach((node) => {
            if (node.type !== CanvasNodeType.Config) return;
            map.set(node.id, buildNodeGenerationInputs(node.id, nodes, connections));
        });
        return map;
    }, [connections, nodes]);
    const directorPanoramasByNodeId = useMemo(() => {
        const map = new Map<string, CanvasDirectorPanorama[]>();
        nodes.forEach((node) => {
            if (node.type === CanvasNodeType.Director) map.set(node.id, []);
        });
        connections.forEach((connection) => {
            const target = nodeById.get(connection.toNodeId);
            const source = nodeById.get(connection.fromNodeId);
            if (target?.type !== CanvasNodeType.Director || !isCanvasImageNodeType(source?.type) || !source?.metadata?.content) return;
            map.get(target.id)?.push({
                edgeId: connection.id,
                sourceNodeId: source.id,
                imageUrl: source.metadata.content,
                fileName: source.title || "画布图片.png",
                projectionMode: source.metadata.panoramaProjection === "equirectangular" ? "equirectangular" : "backdrop",
            });
        });
        return map;
    }, [connections, nodeById, nodes]);
    const mentionReferencesByNodeId = useMemo(() => {
        const previous = previousMentionReferencesRef.current;
        const map = buildNodeMentionReferencesById(nodes, connections);
        for (const [nodeId, references] of map) {
            const old = previous.get(nodeId);
            if (old && sameCanvasResourceReferences(old, references)) map.set(nodeId, old);
        }
        previousMentionReferencesRef.current = map;
        return map;
    }, [connections, nodes]);
    const h3ReferenceMediaByNodeId = useMemo(() => {
        const map = new Map<string, ReturnType<typeof buildH3NodeReferenceMedia>>();
        nodes.forEach((node) => {
            if (h3WorkflowNumber(node.metadata?.workflowRef) < 3) return;
            try {
                map.set(node.id, buildH3NodeReferenceMedia(node, nodes, connections));
            } catch {
                map.set(node.id, []);
            }
        });
        return map;
    }, [connections, nodes]);
    const connectedNodesByNodeId = useMemo(() => {
        const map = new Map<string, CanvasNodeData[]>();
        connections.forEach((connection) => {
            const source = nodeById.get(connection.fromNodeId);
            if (!source || !isCanvasReferenceNode(source)) return;
            const connected = map.get(connection.toNodeId);
            if (connected) connected.push(source);
            else map.set(connection.toNodeId, [source]);
        });
        return map;
    }, [connections, nodeById]);
    const referenceConnectedNodeIds = useMemo(
        () => new Set([referencePickerNodeId, ...(referencePickerNodeId ? connectedNodesByNodeId.get(referencePickerNodeId)?.map((node) => node.id) || [] : [])].filter((id): id is string => Boolean(id))),
        [connectedNodesByNodeId, referencePickerNodeId],
    );
    const videoFrameOptionsByNodeId = useMemo(() => {
        const map = new Map<string, CanvasVideoFrameOption[]>();
        nodes.forEach((node) => {
            if (node.type !== CanvasNodeType.Video && node.type !== CanvasNodeType.Config) return;
            const options = (connectionsByTargetNodeId.get(node.id) || []).flatMap((connection) => {
                const imageNode = nodeById.get(connection.fromNodeId);
                return isCanvasImageNodeType(imageNode?.type) && imageNode?.metadata?.content ? [{ nodeId: imageNode.id, label: imageNode.title || "图片节点", previewUrl: imageNode.metadata.content }] : [];
            });
            map.set(node.id, options);
        });
        return map;
    }, [connectionsByTargetNodeId, nodeById, nodes]);
    const videoResourceOptionsByNodeId = useMemo(() => {
        const map = new Map<string, CanvasVideoResourceOption[]>();
        nodes.forEach((node) => {
            if (node.type !== CanvasNodeType.Video && node.type !== CanvasNodeType.Config && node.type !== CanvasNodeType.Audio) return;
            const options: CanvasVideoResourceOption[] = (connectionsByTargetNodeId.get(node.id) || []).flatMap<CanvasVideoResourceOption>((connection) => {
                const source = nodeById.get(connection.fromNodeId);
                if (!source) return [];
                const label = source.title || source.id;
                if (source.type === CanvasNodeType.Text) {
                    const text = source.metadata?.content || source.metadata?.prompt || "";
                    return text.trim() ? [{ nodeId: source.id, kind: "text" as const, label, text }] : [];
                }
                if (isCanvasImageNodeType(source.type) && source.metadata?.content) return [{ nodeId: source.id, kind: "image" as const, label, previewUrl: source.metadata.content }];
                if (source.type === CanvasNodeType.Video && source.metadata?.content) return [{ nodeId: source.id, kind: "video" as const, label, previewUrl: source.metadata.content }];
                if (source.type === CanvasNodeType.Audio && source.metadata?.content) return [{ nodeId: source.id, kind: "audio" as const, label }];
                return [];
            });
            map.set(node.id, options);
        });
        return map;
    }, [connectionsByTargetNodeId, nodeById, nodes]);
    const createNode = useCallback(
        (type: CanvasNodeType, position?: Position, textContent?: string, nodeId?: string, groupId?: string) => {
            const targetPosition = position || getCanvasCenter();
            const workflowRef = isCanvasImageNodeType(type) ? effectiveConfig.imageWorkflowRef : type === CanvasNodeType.Video ? effectiveConfig.videoWorkflowRef : type === CanvasNodeType.Audio ? effectiveConfig.audioWorkflowRef : undefined;
            const configMetadata =
                type === CanvasNodeType.Config
                    ? {
                          model: effectiveConfig.imageModel || effectiveConfig.model,
                          size: effectiveConfig.size,
                          count: getGenerationCount(effectiveConfig.canvasImageCount || effectiveConfig.count),
                          workflowRef: effectiveConfig.imageWorkflowRef,
                      }
                    : workflowRef
                      ? { workflowRef }
                      : undefined;
            const newNode = createCanvasNode(
                type,
                targetPosition,
                type === CanvasNodeType.Text && textContent !== undefined ? { content: textContent, status: NODE_STATUS_SUCCESS } : { ...configMetadata, ...manualNodeModelMetadata(type, agentConfig?.manualNodeModels), groupId },
                nodeId,
            );
            if (type === CanvasNodeType.Video && h3WorkflowNumber(workflowRef)) newNode.metadata = { ...newNode.metadata, videoDialogue: emptyVideoDialogue() };
            if (type === CanvasNodeType.Text && textContent !== undefined) newNode.title = textContent.slice(0, 32) || "Assistant Text";
            const nextNodes = groupId
                ? nodesRef.current
                      .map((node) => {
                          if (node.id !== groupId || node.type !== CanvasNodeType.Group) return node;
                          const left = Math.min(node.position.x, newNode.position.x - GROUP_PADDING);
                          const top = Math.min(node.position.y, newNode.position.y - GROUP_PADDING);
                          const right = Math.max(node.position.x + node.width, newNode.position.x + newNode.width + GROUP_PADDING);
                          const bottom = Math.max(node.position.y + node.height, newNode.position.y + newNode.height + GROUP_PADDING);
                          return { ...node, position: { x: left, y: top }, width: right - left, height: bottom - top };
                      })
                      .concat(newNode)
                : [...nodesRef.current, newNode];
            const nextSelection = new Set([groupId || newNode.id]);
            nodesRef.current = nextNodes;
            selectedNodeIdsRef.current = nextSelection;
            setNodes(nextNodes);
            setSelectedNodeIds(nextSelection);
            setSelectedConnectionId(null);
            if (groupId) setDialogNodeId(null);
            else if (type !== CanvasNodeType.Text && type !== CanvasNodeType.Audio && type !== CanvasNodeType.Director && type !== CanvasNodeType.Composition) setDialogNodeId(newNode.id);
        },
        [
            agentConfig?.manualNodeModels,
            effectiveConfig.audioWorkflowRef,
            effectiveConfig.canvasImageCount,
            effectiveConfig.count,
            effectiveConfig.imageModel,
            effectiveConfig.imageWorkflowRef,
            effectiveConfig.model,
            effectiveConfig.size,
            effectiveConfig.videoWorkflowRef,
            getCanvasCenter,
        ],
    );

    const deleteNodes = useCallback(
        (ids: Set<string>) => {
            if (!ids.size) return;
            const allIds = new Set(ids);
            nodesRef.current.forEach((node) => {
                if (ids.has(node.id)) node.metadata?.batchChildIds?.forEach((childId) => allIds.add(childId));
            });
            nodesRef.current.forEach((node) => {
                if (node.metadata?.isBatchRoot && node.metadata?.batchChildIds) {
                    const allChildrenDeleted = node.metadata.batchChildIds.every((childId) => allIds.has(childId));
                    if (allChildrenDeleted) allIds.add(node.id);
                }
            });
            const removedNodes = nodesRef.current.filter((node) => allIds.has(node.id));
            const remainingNodes = nodesRef.current.filter((node) => !allIds.has(node.id));
            const removedKeys = collectImageStorageKeys(removedNodes);
            const usedKeys = collectImageStorageKeys({ nodes: remainingNodes, assets: useAssetStore.getState().assets, history: historyRef.current, lastHistory: lastHistoryRef.current });
            const disposableKeys = [...removedKeys].filter((key) => !usedKeys.has(key));
            setChatSessions((sessions) =>
                sessions.map((session) => ({
                    ...session,
                    messages: session.messages.map((message) => ({
                        ...message,
                        references: message.references?.map((reference) =>
                            allIds.has(reference.id)
                                ? {
                                      ...reference,
                                      dataUrl: undefined,
                                      url: undefined,
                                      storageKey: undefined,
                                  }
                                : reference,
                        ),
                    })),
                })),
            );
            if (disposableKeys.length) void deleteStoredImages(disposableKeys).catch((error) => message.error(error instanceof Error ? error.message : "图片文件删除失败"));
            const nextNodes = remainingNodes.map((node) => {
                const nextNode = node.metadata?.groupId && allIds.has(node.metadata.groupId) ? { ...node, metadata: { ...node.metadata, groupId: undefined } } : node;
                const childIds = nextNode.metadata?.batchChildIds?.filter((childId) => !allIds.has(childId));
                if (!nextNode.metadata?.isBatchRoot || childIds?.length === nextNode.metadata.batchChildIds?.length) return nextNode;
                const primaryImageId = childIds?.includes(nextNode.metadata.primaryImageId || "") ? nextNode.metadata.primaryImageId : childIds?.[0];
                const primaryNode = remainingNodes.find((item) => item.id === primaryImageId);
                return {
                    ...nextNode,
                    metadata: {
                        ...nextNode.metadata,
                        batchChildIds: childIds,
                        primaryImageId,
                        content: primaryNode?.metadata?.content || nextNode.metadata.content,
                        storageKey: primaryNode?.metadata?.content ? primaryNode.metadata.storageKey : nextNode.metadata.storageKey,
                        bytes: primaryNode?.metadata?.content ? primaryNode.metadata.bytes : nextNode.metadata.bytes,
                        mimeType: primaryNode?.metadata?.content ? primaryNode.metadata.mimeType : nextNode.metadata.mimeType,
                        naturalWidth: primaryNode?.metadata?.naturalWidth || nextNode.metadata.naturalWidth,
                        naturalHeight: primaryNode?.metadata?.naturalHeight || nextNode.metadata.naturalHeight,
                        panoramaProjection: primaryNode?.metadata?.panoramaProjection || nextNode.metadata.panoramaProjection,
                    },
                };
            });
            const nextConnections = connectionsRef.current.filter((connection) => !allIds.has(connection.fromNodeId) && !allIds.has(connection.toNodeId));
            nodesRef.current = nextNodes;
            connectionsRef.current = nextConnections;
            selectedNodeIdsRef.current = new Set();
            setNodes(nextNodes);
            setConnections(nextConnections);
            setSelectedNodeIds(new Set());
            setSelectedConnectionId(null);
            setHoveredNodeId((current) => (current && allIds.has(current) ? null : current));
            setToolbarNodeId((current) => (current && allIds.has(current) ? null : current));
            setDialogNodeId((current) => (current && allIds.has(current) ? null : current));
            setInfoNodeId((current) => (current && allIds.has(current) ? null : current));
            setCropNodeId((current) => (current && allIds.has(current) ? null : current));
            setMaskEditNodeId((current) => (current && allIds.has(current) ? null : current));
            setAngleNodeId((current) => (current && allIds.has(current) ? null : current));
            setPreviewNodeId((current) => (current && allIds.has(current) ? null : current));
            setRunningNodeId((current) => (current && allIds.has(current) ? null : current));
            setReferencePickerNodeId((current) => (current && allIds.has(current) ? null : current));
            setContextMenu((current) => (current?.type === "node" && allIds.has(current.nodeId) ? null : current));
            cleanupCanvasFiles({ projectId, nodes: nextNodes, chatSessions });
        },
        [chatSessions, cleanupCanvasFiles, projectId],
    );

    const clearNodeMedia = useCallback(
        (nodeId: string) => {
            const node = nodesRef.current.find((item) => item.id === nodeId);
            if (!canClearNodeContent(node) || !node) return;
            const ids = nodeContentIds(nodesRef.current, node);
            if (nodesRef.current.some((item) => ids.has(item.id) && (item.metadata?.status === "loading" || item.metadata?.status === "stopping"))) {
                message.warning("请先停止该批次的生成，再清空内容");
                return;
            }
            ids.forEach((id) => {
                nodeTaskRunsRef.current.get(id)?.controller.abort();
                [pollingImageNodeIdsRef, pollingVideoNodeIdsRef, pollingAudioNodeIdsRef].forEach((ref) => {
                    ref.current.get(id)?.abort();
                    ref.current.delete(id);
                });
            });
            const nextNodes = nodesRef.current.map((item) => (ids.has(item.id) ? clearNodeContent(item) : item));
            nodesRef.current = nextNodes;
            setNodes(nextNodes);
            setContextMenu(null);
            setInfoNodeId((id) => (id && ids.has(id) ? null : id));
            setPreviewNodeId((id) => (id && ids.has(id) ? null : id));
            message.success("内容已清空，节点、提示词、设置和连线已保留");
        },
        [message],
    );

    const deleteConnection = useCallback((connectionId: string) => {
        const nextConnections = connectionsRef.current.filter((connection) => connection.id !== connectionId);
        connectionsRef.current = nextConnections;
        setConnections(nextConnections);
        setSelectedConnectionId((current) => (current === connectionId ? null : current));
        setContextMenu((current) => (current?.type === "connection" && current.connectionId === connectionId ? null : current));
    }, []);

    const deselectCanvas = useCallback(() => {
        cancelPendingConnectionCreate();
        setSelectedNodeIds(new Set());
        setSelectedConnectionId(null);
        setContextMenu(null);
        setSelectionBox(null);
        setHoveredNodeId(null);
        setToolbarNodeId(null);
        setDialogNodeId(null);
    }, [cancelPendingConnectionCreate]);

    const clearCanvas = useCallback(() => {
        setNodes([]);
        setConnections([]);
        setInfoNodeId(null);
        setCropNodeId(null);
        setMaskEditNodeId(null);
        setAngleNodeId(null);
        setPreviewNodeId(null);
        setRunningNodeId(null);
        setReferencePickerNodeId(null);
        deselectCanvas();
        setClearConfirmOpen(false);
        cleanupCanvasFiles({ projectId, nodes: [], chatSessions: [] });
    }, [cleanupCanvasFiles, deselectCanvas, projectId]);

    const duplicateNode = useCallback((nodeId: string) => {
        const source = nodesRef.current.find((node) => node.id === nodeId);
        if (!source) return;

        const id = `${source.type}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        const next: CanvasNodeData = {
            ...source,
            id,
            title: `${source.title} Copy`,
            position: { x: source.position.x + 36, y: source.position.y + 36 },
            metadata: source.metadata
                ? {
                      ...source.metadata,
                      creationSource: "manual",
                      clientTaskId: undefined,
                      taskBackend: undefined,
                      ...(source.metadata.status === "stopping" || source.metadata.status === "stopped" ? { status: source.metadata.content ? NODE_STATUS_SUCCESS : ("idle" as const), errorDetails: undefined } : {}),
                  }
                : undefined,
        };

        setNodes((prev) => [...prev, next]);
        setSelectedNodeIds(new Set([id]));
        setSelectedConnectionId(null);
        setDialogNodeId(id);
    }, []);

    const duplicateReferencedNode = useCallback((nodeId: string) => {
        const source = nodesRef.current.find((node) => node.id === nodeId);
        if (!source || source.type === CanvasNodeType.Group) return;
        const copy = duplicateNodeWithReferences(source, connectionsRef.current, source.type + "-" + nanoid(), () => nanoid());
        copy.node.metadata = { ...copy.node.metadata, creationSource: "manual" };
        setNodes((prev) => [...prev, copy.node]);
        setConnections((prev) => [...prev, ...copy.connections]);
        setSelectedNodeIds(new Set([copy.node.id]));
        setSelectedConnectionId(null);
        setContextMenu(null);
    }, []);

    const createGroupFrame = useCallback(() => {
        const group = createCanvasNode(CanvasNodeType.Group, getCanvasCenter());
        group.title = "分组框";
        const nextNodes = [...nodesRef.current, group];
        nodesRef.current = nextNodes;
        selectedNodeIdsRef.current = new Set([group.id]);
        setNodes(nextNodes);
        setSelectedNodeIds(new Set([group.id]));
        setSelectedConnectionId(null);
        setDialogNodeId(null);
        setCanvasTool("select");
    }, [getCanvasCenter]);

    const createGroupFromSelection = useCallback((nodeIds?: string[], allowReparent = false) => {
        const selectedIds = new Set(nodeIds || Array.from(selectedNodeIdsRef.current));
        const selectedNodes = nodesRef.current.filter((node) => selectedIds.has(node.id));
        if (selectedNodes.length < 2 || selectedNodes.some((node) => node.type === CanvasNodeType.Group || node.metadata?.groupId && !allowReparent)) return null;

        const bounds = getNodeBounds(selectedNodes);
        const width = bounds.right - bounds.left + GROUP_PADDING * 2;
        const height = bounds.bottom - bounds.top + GROUP_PADDING * 2;
        const group = createCanvasNode(CanvasNodeType.Group, {
            x: bounds.left - GROUP_PADDING + width / 2,
            y: bounds.top - GROUP_PADDING + height / 2,
        });
        group.width = width;
        group.height = height;
        group.position = { x: bounds.left - GROUP_PADDING, y: bounds.top - GROUP_PADDING };

        const nextNodes = [...nodesRef.current.map((node) => (selectedIds.has(node.id) ? { ...node, metadata: { ...node.metadata, groupId: group.id } } : node)), group];
        nodesRef.current = nextNodes;
        selectedNodeIdsRef.current = new Set([group.id]);
        setNodes(nextNodes);
        setSelectedNodeIds(new Set([group.id]));
        setSelectedConnectionId(null);
        setDialogNodeId(null);
        return group.id;
    }, []);

    const copySelectedNodes = useCallback(() => {
        const selectedIds = selectedNodeIdsRef.current;
        if (!selectedIds.size) return;

        const copiedIds = new Set(selectedIds);
        nodesRef.current.forEach((node) => {
            if (node.type !== CanvasNodeType.Group || !selectedIds.has(node.id)) return;
            nodesRef.current.forEach((child) => {
                if (child.metadata?.groupId === node.id) copiedIds.add(child.id);
            });
        });

        const copiedNodes = nodesRef.current
            .filter((node) => copiedIds.has(node.id))
            .map((node) => ({
                ...node,
                position: { ...node.position },
                metadata: node.metadata ? { ...node.metadata } : undefined,
            }));

        if (!copiedNodes.length) return;

        clipboardRef.current = {
            nodes: copiedNodes,
            connections: connectionsRef.current.filter((connection) => copiedIds.has(connection.fromNodeId) && copiedIds.has(connection.toNodeId)).map((connection) => ({ ...connection })),
        };
    }, []);

    const layoutSelectedNodes = useCallback((layout: SelectionLayout) => {
        const next = layoutSelection(nodesRef.current, selectedNodeIdsRef.current, layout);
        nodesRef.current = next;
        setNodes(next);
        setToolbarNodeId(null);
        setDialogNodeId(null);
    }, []);

    const ungroupSelection = useCallback(() => {
        const group = nodesRef.current.find((node) => selectedNodeIdsRef.current.has(node.id) && node.type === CanvasNodeType.Group);
        if (!group) return;
        const children = nodesRef.current.filter((node) => node.metadata?.groupId === group.id);
        const next = nodesRef.current.filter((node) => node.id !== group.id).map((node) => node.metadata?.groupId === group.id ? { ...node, metadata: { ...node.metadata, groupId: group.metadata?.groupId } } : node);
        nodesRef.current = next;
        selectedNodeIdsRef.current = new Set(children.map((node) => node.id));
        setNodes(next);
        setSelectedNodeIds(new Set(children.map((node) => node.id)));
        const edges = connectionsRef.current.filter((connection) => connection.fromNodeId !== group.id && connection.toNodeId !== group.id);
        connectionsRef.current = edges;
        setConnections(edges);
        setDialogNodeId(null);
    }, []);

    const createSelectionNode = useCallback((type: CanvasNodeType, position: Position) => {
        const sources = selectionReferenceSources(selectionContents(nodesRef.current, selectedNodeIdsRef.current), type)
            .sort((a, b) => Math.abs(a.position.y - b.position.y) < 24 ? a.position.x - b.position.x : a.position.y - b.position.y);
        if (type === CanvasNodeType.Composition && !sources.some((node) => node.type === CanvasNodeType.Video || node.type === CanvasNodeType.Composition)) return;
        const id = type + "-" + nanoid();
        createNode(type, position, undefined, id);
        const text = sources.filter((node) => node.type === CanvasNodeType.Text).map((node) => node.metadata?.content || node.metadata?.prompt).filter(Boolean).join("\n\n");
        const next = nodesRef.current.map((node) => {
            if (node.id !== id) return node;
            if (type === CanvasNodeType.Composition) return { ...node, metadata: { ...node.metadata, composition: prepareSingingComposition({
                ...defaultComposition,
                clips: sources.filter((source) => source.type === CanvasNodeType.Video || source.type === CanvasNodeType.Composition).map((source) => ({ nodeId: source.id, start: 0, end: 0, volume: 1 })),
                audio: sources.filter((source) => source.type === CanvasNodeType.Audio).map((source) => ({ nodeId: source.id, start: 0, end: 0, volume: 1, offset: 0 })),
            }, nodesRef.current) } };
            return text && (type === CanvasNodeType.Video || type === CanvasNodeType.Audio) ? { ...node, metadata: { ...node.metadata, prompt: text } } : node;
        });
        const compositionSources = type === CanvasNodeType.Composition
            ? compositionSourceIds(next.find((node) => node.id === id)?.metadata?.composition || defaultComposition).map((sourceId) => nodesRef.current.find((node) => node.id === sourceId)).filter((node): node is CanvasNodeData => Boolean(node))
            : sources;
        const edges = compositionSources.map((source) => ({ id: nanoid(), fromNodeId: source.id, toNodeId: id }));
        nodesRef.current = next;
        connectionsRef.current = [...connectionsRef.current, ...edges];
        setNodes(next);
        setConnections(connectionsRef.current);
        setToolbarNodeId(null);
    }, [createNode]);

    const addSelectionToChat = useCallback(() => {
        const sources = selectionContents(nodesRef.current, selectedNodeIdsRef.current).filter(isCanvasReferenceNode);
        const ids = new Set(sources.map((node) => node.id));
        selectedNodeIdsRef.current = ids;
        setSelectedNodeIds(ids);
        setAssistantMounted(true);
        setAgentPanel((current) => ({ ...current, open: true }));
        setAgentReferenceNodeClick((current) => ({ nodeId: sources[0]?.id || null, version: current.version + 1 }));
        setDialogNodeId(null);
    }, []);

    const pasteCopiedNodes = useCallback(
        (position?: Position) => {
            const clipboard = clipboardRef.current;
            if (!clipboard?.nodes.length) return false;

            const center = position || getCanvasCenter();
            const bounds = clipboard.nodes.reduce(
                (acc, node) => ({
                    left: Math.min(acc.left, node.position.x),
                    top: Math.min(acc.top, node.position.y),
                    right: Math.max(acc.right, node.position.x + node.width),
                    bottom: Math.max(acc.bottom, node.position.y + node.height),
                }),
                { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity },
            );
            const dx = center.x - (bounds.left + bounds.right) / 2;
            const dy = center.y - (bounds.top + bounds.bottom) / 2;
            const idMap = new Map<string, string>();
            const nextNodes = clipboard.nodes.map((node, index) => {
                const id = `${node.type}-${Date.now()}-${index}-${Math.random().toString(36).slice(2, 7)}`;
                idMap.set(node.id, id);
                return {
                    ...node,
                    id,
                    title: node.title.endsWith(" Copy") ? node.title : `${node.title} Copy`,
                    position: {
                        x: node.position.x + dx,
                        y: node.position.y + dy,
                    },
                    metadata: node.metadata
                        ? {
                              ...node.metadata,
                              creationSource: "manual" as const,
                              clientTaskId: undefined,
                              taskBackend: undefined,
                              ...(node.metadata.status === "stopping" || node.metadata.status === "stopped" ? { status: node.metadata.content ? NODE_STATUS_SUCCESS : ("idle" as const), errorDetails: undefined } : {}),
                          }
                        : undefined,
                };
            });

            const pastedNodes = nextNodes.map((node) => {
                const groupId = node.metadata?.groupId;
                const nextGroupId = groupId ? idMap.get(groupId) : undefined;
                if (!groupId || nextGroupId) return nextGroupId ? { ...node, metadata: { ...node.metadata, groupId: nextGroupId } } : node;
                return { ...node, metadata: { ...node.metadata, groupId: undefined } };
            });

            const nextConnections = clipboard.connections.flatMap((connection, index) => {
                const fromNodeId = idMap.get(connection.fromNodeId);
                const toNodeId = idMap.get(connection.toNodeId);
                if (!fromNodeId || !toNodeId) return [];
                return [
                    {
                        ...connection,
                        id: `conn-${Date.now()}-${index}-${Math.random().toString(36).slice(2, 7)}`,
                        fromNodeId,
                        toNodeId,
                    },
                ];
            });

            setNodes((prev) => [...prev, ...pastedNodes]);
            setConnections((prev) => [...prev, ...nextConnections]);
            setSelectedNodeIds(new Set(pastedNodes.map((node) => node.id)));
            setSelectedConnectionId(null);
            setContextMenu(null);
            setDialogNodeId(pastedNodes[0]?.type === CanvasNodeType.Group ? null : pastedNodes[0]?.id || null);
            return true;
        },
        [getCanvasCenter],
    );

    const resetViewport = useCallback(() => {
        setViewport({ x: size.width / 2, y: size.height / 2, k: 1 });
        setContextMenu(null);
    }, [size.height, size.width]);

    const setZoomScale = useCallback(
        (scale: number) => {
            const nextScale = Math.min(Math.max(scale, 0.05), 5);
            setViewport((prev) => ({
                x: size.width / 2 - ((size.width / 2 - prev.x) / prev.k) * nextScale,
                y: size.height / 2 - ((size.height / 2 - prev.y) / prev.k) * nextScale,
                k: nextScale,
            }));
            setContextMenu(null);
        },
        [size.height, size.width],
    );

    const applyHistory = useCallback(
        (entry: CanvasHistoryEntry) => {
            if (historyCommitTimerRef.current) {
                clearTimeout(historyCommitTimerRef.current);
                historyCommitTimerRef.current = null;
            }
            applyingHistoryRef.current = true;
            let restoredNodes = entry.nodes;
            let restoredConnections = entry.connections;
            for (const node of entry.nodes) {
                const id = node.metadata?.clientTaskId;
                if (!id) {
                    if (nodeTaskRunsRef.current.has(node.id)) nodeTaskRunsRef.current.set(node.id, { id: "", controller: new AbortController() });
                    continue;
                }
                const run: CanvasNodeTaskRun = nodeTaskRunsRef.current.get(`${node.id}:${id}`) || { id, controller: new AbortController(), backend: node.metadata?.taskBackend };
                nodeTaskRunsRef.current.set(node.id, run);
                nodeTaskRunsRef.current.set(`${node.id}:${id}`, run);
                if (run.backend) restoredNodes = restoredNodes.map((item) => (item.id === node.id ? { ...item, metadata: { ...item.metadata, taskBackend: run.backend } } : item));
                if (!run.task || run.controller.signal.aborted || node.metadata?.status !== NODE_STATUS_LOADING || node.metadata.content) continue;
                const startedAt = node.metadata.startedAt || Date.now();
                const size = { width: node.width, height: node.height };
                if (node.type === CanvasNodeType.Video) {
                    restoredNodes = applyCanvasVideoTaskUpdate(restoredNodes, node.id, run.task as VideoResponse, buildCanvasGenerationConfig(effectiveConfig, node, "video"), startedAt, size, id);
                } else if (node.type === CanvasNodeType.Audio) {
                    restoredNodes = applyCanvasAudioTaskUpdate(restoredNodes, node.id, run.task as CanvasAudioTask, startedAt, id);
                } else if (isCanvasImageNodeType(node.type)) {
                    const task = run.task as CanvasImageTask;
                    restoredNodes = applyCanvasImageTaskUpdate(restoredNodes, node.id, task, startedAt, size, id);
                    restoredConnections = applyCanvasImageTaskConnections(restoredConnections, node.id, task, node.metadata.batchRootId);
                    const root = restoredNodes.find((item) => item.id === node.metadata?.batchRootId);
                    if (task.source !== "workflow" && root?.metadata?.primaryImageId === node.id) restoredNodes = applyCanvasImageTaskUpdate(restoredNodes, root.id, task, startedAt, size);
                }
            }
            const restoredEntry = { ...entry, nodes: restoredNodes, connections: restoredConnections };
            nodesRef.current = restoredNodes;
            connectionsRef.current = restoredConnections;
            setNodes(restoredNodes);
            setConnections(restoredConnections);
            setBackgroundMode(entry.backgroundMode);
            setShowImageInfo(entry.showImageInfo);
            setSelectedNodeIds(new Set());
            setSelectedConnectionId(null);
            setContextMenu(null);
            setReferencePickerNodeId(null);
            setTimeout(() => {
                lastHistoryRef.current = restoredEntry;
                applyingHistoryRef.current = false;
                setHistoryState({ canUndo: historyRef.current.past.length > 0, canRedo: historyRef.current.future.length > 0 });
            });
        },
        [effectiveConfig],
    );

    const undoCanvas = useCallback(() => {
        const previous = historyRef.current.past.pop();
        const current = lastHistoryRef.current;
        if (!previous || !current) return;
        historyRef.current.future.push(current);
        applyHistory(previous);
    }, [applyHistory]);

    const redoCanvas = useCallback(() => {
        const next = historyRef.current.future.pop();
        const current = lastHistoryRef.current;
        if (!next || !current) return;
        historyRef.current.past.push(current);
        applyHistory(next);
    }, [applyHistory]);

    const createAndOpenProject = useCallback(() => {
        const id = createProject(`无限画布 ${useCanvasStore.getState().projects.length + 1}`);
        router.push(`/canvas/${id}`);
    }, [createProject, router]);

    const deleteCurrentProject = useCallback(() => {
        void deleteProjects([projectId])
            .then(() => {
                if (!editorAliveRef.current) return;
                cleanupAssetImages();
                router.push("/canvas");
            })
            .catch((error: unknown) => {
                if (editorAliveRef.current) message.error(error instanceof Error ? error.message : "删除失败，本机画布保留");
            });
    }, [cleanupAssetImages, deleteProjects, message, projectId, router]);

    const handleCanvasMouseDown = useCallback(
        (event: ReactPointerEvent<HTMLDivElement>) => {
            setContextMenu(null);
            setNodeCreatePosition(null);
            setHoveredNodeId(null);
            setToolbarNodeId(null);
            setDialogNodeId(null);
            if (pendingConnectionCreateRef.current) cancelPendingConnectionCreate();
            if (event.button !== 0) return;
            setAgentReferenceNodeClick((current) => ({ ...current, nodeId: null }));

            const world = screenToCanvas(event.clientX, event.clientY);
            const nextSelectionBox = {
                startWorldX: world.x,
                startWorldY: world.y,
                currentWorldX: world.x,
                currentWorldY: world.y,
                additive: event.shiftKey,
                initialSelectedNodeIds: event.shiftKey ? Array.from(selectedNodeIdsRef.current) : [],
            };
            selectionBoxRef.current = nextSelectionBox;
            setSelectionBox(nextSelectionBox);
            if (!event.shiftKey) {
                setSelectedNodeIds(new Set());
            }

            setSelectedConnectionId(null);
        },
        [cancelPendingConnectionCreate, screenToCanvas],
    );

    const handleNodeMouseDown = useCallback((event: ReactMouseEvent, nodeId: string) => {
        event.stopPropagation();
        if (event.button === 0) setAgentReferenceNodeClick((current) => ({ nodeId, version: current.version + 1 }));
        setContextMenu(null);
        setHoveredNodeId(null);
        setToolbarNodeId(null);
        setSelectedConnectionId(null);
        if (nodesRef.current.find((node) => node.id === nodeId)?.type === CanvasNodeType.Group) setDialogNodeId(null);

        const currentSelected = selectedNodeIdsRef.current;
        const currentNodes = nodesRef.current;
        const nextSelected = new Set(currentSelected);

        if (event.shiftKey || event.metaKey || event.ctrlKey) {
            if (nextSelected.has(nodeId)) {
                nextSelected.delete(nodeId);
            } else {
                nextSelected.add(nodeId);
            }
        } else if (!nextSelected.has(nodeId)) {
            nextSelected.clear();
            nextSelected.add(nodeId);
        }

        setSelectedNodeIds(nextSelected);
        setToolbarNodeId(nextSelected.size === 1 && nextSelected.has(nodeId) ? nodeId : null);
        const dragIds = new Set(nextSelected);
        currentNodes.forEach((node) => {
            if (!nextSelected.has(node.id)) return;
            node.metadata?.batchChildIds?.forEach((childId) => dragIds.add(childId));
            if (node.type === CanvasNodeType.Group) {
                currentNodes.forEach((child) => {
                    if (child.metadata?.groupId === node.id) dragIds.add(child.id);
                });
            }
        });
        dragRef.current = {
            isDraggingNode: true,
            hasMoved: false,
            clickedGroupId: currentNodes.find((node) => node.id === nodeId)?.type === CanvasNodeType.Group ? nodeId : null,
            startX: event.clientX,
            startY: event.clientY,
            initialSelectedNodes: currentNodes.filter((node) => dragIds.has(node.id)).map((node) => ({ id: node.id, x: node.position.x, y: node.position.y })),
        };
        historyPausedRef.current = true;
        nodeDraggingRef.current = true;
        setIsNodeDragging(true);
    }, []);

    const finishNodeDrag = useCallback((clientX?: number, clientY?: number) => {
        if (rafRef.current) {
            cancelAnimationFrame(rafRef.current);
            rafRef.current = null;
        }
        if (!dragRef.current.isDraggingNode) {
            setDropTargetGroupId(null);
            return;
        }

        const wasClick = !dragRef.current.hasMoved && dragRef.current.initialSelectedNodes.length === 1;
        const clickedNodeId = dragRef.current.clickedGroupId || dragRef.current.initialSelectedNodes[0]?.id;
        const currentViewport = viewportRef.current;
        const dx = clientX == null ? 0 : (clientX - dragRef.current.startX) / currentViewport.k;
        const dy = clientY == null ? 0 : (clientY - dragRef.current.startY) / currentViewport.k;
        const initialPositions = dragRef.current.initialSelectedNodes;

        historyPausedRef.current = false;
        nodeDraggingRef.current = false;
        setIsNodeDragging(false);
        if (dragRef.current.hasMoved && clientX != null && clientY != null) {
            const movedIds = new Set(initialPositions.map((item) => item.id));
            setNodes((prev) => {
                const moved = prev.map((node) => {
                    const initial = initialPositions.find((item) => item.id === node.id);
                    return initial ? { ...node, position: { x: initial.x + dx, y: initial.y + dy } } : node;
                });
                const targetGroup = findGroupDropTarget(movedIds, moved);
                if (targetGroup) return snapNodesIntoGroup(movedIds, moved, targetGroup);
                return moved.map((node) => {
                    if (!movedIds.has(node.id) || node.type === CanvasNodeType.Group) return node;
                    const groupId = findContainingGroupId(node, moved);
                    return node.metadata?.groupId === groupId ? node : { ...node, metadata: { ...node.metadata, groupId } };
                });
            });
        }

        dragRef.current.isDraggingNode = false;
        dragRef.current.hasMoved = false;
        dragRef.current.clickedGroupId = null;
        dragRef.current.initialSelectedNodes = [];
        setDropTargetGroupId(null);
        if (wasClick && clickedNodeId) {
            const clickedNode = nodesRef.current.find((node) => node.id === clickedNodeId);
            if (clickedNode?.type === CanvasNodeType.Group) {
                setDialogNodeId(null);
            } else if (clickedNode?.type === CanvasNodeType.Text) {
                setDialogNodeId((current) => (current === clickedNodeId ? current : null));
            } else {
                setDialogNodeId(clickedNodeId);
            }
        }
    }, []);

    const handleGlobalMouseMove = useCallback(
        (event: MouseEvent) => {
            const currentViewport = viewportRef.current;

            if (dragRef.current.isDraggingNode) {
                const dx = (event.clientX - dragRef.current.startX) / currentViewport.k;
                const dy = (event.clientY - dragRef.current.startY) / currentViewport.k;
                const initialPositions = dragRef.current.initialSelectedNodes;
                if (Math.abs(event.clientX - dragRef.current.startX) > 3 || Math.abs(event.clientY - dragRef.current.startY) > 3) {
                    dragRef.current.hasMoved = true;
                }

                const movedIds = new Set(initialPositions.map((item) => item.id));
                const previewNodes = nodesRef.current.map((node) => {
                    const initial = initialPositions.find((item) => item.id === node.id);
                    return initial ? { ...node, position: { x: initial.x + dx, y: initial.y + dy } } : node;
                });
                setDropTargetGroupId(findGroupDropTarget(movedIds, previewNodes)?.id || null);

                if (rafRef.current) cancelAnimationFrame(rafRef.current);
                rafRef.current = requestAnimationFrame(() => {
                    setNodes((prev) =>
                        prev.map((node) => {
                            const initial = initialPositions.find((item) => item.id === node.id);
                            return initial ? { ...node, position: { x: initial.x + dx, y: initial.y + dy } } : node;
                        }),
                    );
                    rafRef.current = null;
                });
                return;
            }

            if (connectingParamsRef.current && !pendingConnectionCreateRef.current) {
                const dropTarget = getConnectionDropTarget(event.clientX, event.clientY, connectingParamsRef.current);
                connectionTargetNodeIdRef.current = dropTarget.nodeId;
                setConnectionTargetNodeId(dropTarget.nodeId);
                setMouseWorld(screenToCanvas(event.clientX, event.clientY));
            }
        },
        [finishNodeDrag, getConnectionDropTarget, screenToCanvas],
    );

    const handleGlobalPointerMove = useCallback(
        (event: PointerEvent) => {
            const currentSelection = selectionBoxRef.current;
            if (!currentSelection) return;

            if (event.buttons === 0) {
                selectionBoxRef.current = null;
                setSelectionBox(null);
                return;
            }

            const world = screenToCanvas(event.clientX, event.clientY);
            const rectX = Math.min(currentSelection.startWorldX, world.x);
            const rectY = Math.min(currentSelection.startWorldY, world.y);
            const rectW = Math.abs(world.x - currentSelection.startWorldX);
            const rectH = Math.abs(world.y - currentSelection.startWorldY);
            const nextSelected = new Set<string>(currentSelection.additive ? currentSelection.initialSelectedNodeIds : []);

            nodesRef.current
                .filter((node) => !isHiddenBatchChild(node, nodesRef.current))
                .forEach((node) => {
                    const intersects = rectX < node.position.x + node.width && rectX + rectW > node.position.x && rectY < node.position.y + node.height && rectY + rectH > node.position.y;

                    if (intersects) nextSelected.add(node.id);
                });

            const nextSelectionBox = { ...currentSelection, currentWorldX: world.x, currentWorldY: world.y };
            selectionBoxRef.current = nextSelectionBox;
            setSelectionBox(nextSelectionBox);
            setSelectedNodeIds(nextSelected);
        },
        [screenToCanvas],
    );

    const handleGlobalMouseUp = useCallback(
        (event: MouseEvent) => {
            finishNodeDrag(event.clientX, event.clientY);

            selectionBoxRef.current = null;
            setSelectionBox(null);

            if (pendingConnectionCreateRef.current) return;

            const currentConnection = connectingParamsRef.current;
            if (currentConnection) {
                const dropTarget = getConnectionDropTarget(event.clientX, event.clientY, currentConnection);
                if (dropTarget.nodeId) {
                    connectNodes(currentConnection, dropTarget.nodeId);
                    setConnecting(null);
                } else if (dropTarget.isNearNode) {
                    setConnecting(null);
                } else {
                    setMouseWorld(screenToCanvas(event.clientX, event.clientY));
                    setPendingConnectionCreate({ connection: currentConnection, position: screenToCanvas(event.clientX, event.clientY) });
                }
            }
        },
        [connectNodes, finishNodeDrag, getConnectionDropTarget, screenToCanvas, setConnecting],
    );

    useEffect(() => {
        const handlePointerUp = (event: PointerEvent) => finishNodeDrag(event.clientX, event.clientY);
        const cancelNodeDrag = () => finishNodeDrag();
        window.addEventListener("mousemove", handleGlobalMouseMove);
        window.addEventListener("mouseup", handleGlobalMouseUp);
        window.addEventListener("pointerup", handlePointerUp);
        window.addEventListener("pointercancel", cancelNodeDrag);
        window.addEventListener("blur", cancelNodeDrag);
        window.addEventListener("pointermove", handleGlobalPointerMove);
        return () => {
            window.removeEventListener("mousemove", handleGlobalMouseMove);
            window.removeEventListener("mouseup", handleGlobalMouseUp);
            window.removeEventListener("pointerup", handlePointerUp);
            window.removeEventListener("pointercancel", cancelNodeDrag);
            window.removeEventListener("blur", cancelNodeDrag);
            window.removeEventListener("pointermove", handleGlobalPointerMove);
        };
    }, [finishNodeDrag, handleGlobalMouseMove, handleGlobalMouseUp, handleGlobalPointerMove]);

    const appendImportedImageNode = useCallback((image: UploadedImage, title: string, position: Position, type: CanvasNodeType.Image | CanvasNodeType.Panorama) => {
        const isPanorama = type === CanvasNodeType.Panorama;
        const size = isPanorama ? PANORAMA_NODE_SIZE : fitNodeSize(image.width, image.height);
        const id = type + "-" + Date.now() + "-" + Math.random().toString(36).slice(2, 7);
        const newNode: CanvasNodeData = {
            id,
            type,
            title,
            position: { x: position.x - size.width / 2, y: position.y - size.height / 2 },
            width: size.width,
            height: size.height,
            metadata: { ...(isPanorama ? { ...imageMetadata(image), size: PANORAMA_IMAGE_SIZE, panoramaProjection: "equirectangular" as const } : imageMetadata(image)), assetOrigin: "uploaded", assetUploadKey: image.storageKey || image.url },
        };
        setNodes((prev) => [...prev, newNode]);
        setSelectedNodeIds(new Set([id]));
        setSelectedConnectionId(null);
        setDialogNodeId(id);
    }, []);

    const createImageFileNode = useCallback(
        async (file: File, position: Position, choosePanoramaImport = false) => {
            const hideLoading = message.loading("正在上传图片...", 0);
            try {
                const image = await uploadImage(file);
                if (choosePanoramaImport && image.width === image.height * 2) {
                    setPendingPanoramaImport({ image, title: file.name, position });
                    return;
                }
                appendImportedImageNode(image, file.name, position, CanvasNodeType.Image);
            } catch (error) {
                console.error("Upload image node failed:", error);
                message.error("图片上传失败");
            } finally {
                hideLoading();
            }
        },
        [appendImportedImageNode, message],
    );

    const finishPanoramaImport = useCallback(
        (type: CanvasNodeType.Image | CanvasNodeType.Panorama) => {
            if (!pendingPanoramaImport) return;
            setPendingPanoramaImport(null);
            appendImportedImageNode(pendingPanoramaImport.image, pendingPanoramaImport.title, pendingPanoramaImport.position, type);
        },
        [appendImportedImageNode, pendingPanoramaImport],
    );
    const createVideoFileNode = useCallback(
        async (file: File, position: Position) => {
            const hideLoading = message.loading("正在上传视频...", 0);
            try {
                const video = await uploadMediaFile(file, "video");
                const node = buildImportedVideoNode(video, file.name, position);
                node.metadata = { ...node.metadata, assetOrigin: "uploaded", assetUploadKey: video.storageKey || video.url };
                setNodes((prev) => [...prev, node]);
                setSelectedNodeIds(new Set([node.id]));
                setSelectedConnectionId(null);
                setDialogNodeId(node.id);
            } catch (error) {
                console.error("Upload video node failed:", error);
                message.error("视频上传失败");
            } finally {
                hideLoading();
            }
        },
        [message],
    );

    const createAudioFileNode = useCallback(
        async (file: File, position: Position) => {
            const hideLoading = message.loading("正在上传音频...", 0);
            try {
                const audio = await uploadMediaFile(file, "audio");
                const spec = NODE_DEFAULT_SIZE[CanvasNodeType.Audio];
                const id = `audio-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
                setNodes((prev) => [
                    ...prev,
                    {
                        id,
                        type: CanvasNodeType.Audio,
                        title: file.name,
                        position: { x: position.x - spec.width / 2, y: position.y - spec.height / 2 },
                        width: spec.width,
                        height: spec.height,
                        metadata: { ...audioMetadata(audio), assetOrigin: "uploaded", assetUploadKey: audio.storageKey || audio.url },
                    },
                ]);
                setSelectedNodeIds(new Set([id]));
                setSelectedConnectionId(null);
                return id;
            } catch (error) {
                console.error("Upload audio node failed:", error);
                message.error("音频上传失败");
            } finally {
                hideLoading();
            }
        },
        [message],
    );

    const createDroppedMediaNodes = useCallback(async (files: File[], origin: Position) => {
        const hideLoading = message.loading(`\u6b63\u5728\u9010\u4e2a\u4e0a\u4f20 ${files.length} \u4e2a\u6587\u4ef6...`, 0);
        const importedNodes: CanvasNodeData[] = [];
        const failures: string[] = [];

        for (const [index, file] of files.entries()) {
            const center = getCanvasDropGridPosition(index, files.length, origin);
            const importedCount = importedNodes.length;
            try {
                if (file.type.startsWith("image/")) {
                    const image = await uploadImage(file);
                    const size = fitNodeSize(image.width, image.height);
                    importedNodes.push({
                        id: `image-${nanoid()}`,
                        type: CanvasNodeType.Image,
                        title: file.name,
                        position: { x: center.x - size.width / 2, y: center.y - size.height / 2 },
                        width: size.width,
                        height: size.height,
                        metadata: { ...imageMetadata(image), assetOrigin: "uploaded", assetUploadKey: image.storageKey || image.url },
                    });
                } else if (file.type.startsWith("video/")) {
                    const video = await uploadMediaFile(file, "video");
                    const node = buildImportedVideoNode(video, file.name, center);
                    node.metadata = { ...node.metadata, assetOrigin: "uploaded", assetUploadKey: video.storageKey || video.url };
                    importedNodes.push(node);
                } else {
                    const audio = await uploadMediaFile(file, "audio");
                    const spec = NODE_DEFAULT_SIZE[CanvasNodeType.Audio];
                    importedNodes.push({
                        id: `audio-${nanoid()}`,
                        type: CanvasNodeType.Audio,
                        title: file.name,
                        position: { x: center.x - spec.width / 2, y: center.y - spec.height / 2 },
                        width: spec.width,
                        height: spec.height,
                        metadata: { ...audioMetadata(audio), assetOrigin: "uploaded", assetUploadKey: audio.storageKey || audio.url },
                    });
                }
            } catch (error) {
                console.error("Canvas dropped file upload failed:", file.name, error);
                failures.push(`${file.name}: ${error instanceof Error ? error.message : "上传失败"}`);
            }
            if (importedNodes.length > importedCount) {
                const node = importedNodes[importedNodes.length - 1];
                if (node) setNodes((previous) => [...previous, node]);
            }
        }

        hideLoading();
        if (importedNodes.length) {
            setSelectedNodeIds(new Set(importedNodes.map((node) => node.id)));
            setSelectedConnectionId(null);
            setDialogNodeId(null);
        }
        if (failures.length) {
            const failedNames = failures.slice(0, 3).join("；");
            message.warning(`\u5df2\u4e0a\u4f20 ${importedNodes.length} \u4e2a\uff0c\u5931\u8d25 ${failures.length} \u4e2a\uff1a${failedNames}${failures.length > 3 ? "\uff08\u5176\u4f59\u7701\u7565\uff09" : ""}`);
        } else if (importedNodes.length) {
            message.success(`\u5df2\u6dfb\u52a0 ${importedNodes.length} \u4e2a\u6587\u4ef6\u5230\u753b\u5e03`);
        }
    }, [message]);

    const extractingAudioRef = useRef(new Set<string>());

    const extractAudio = useCallback(
        async (node: CanvasNodeData, trim?: { start: number; end: number }) => {
            if ((node.type !== CanvasNodeType.Video && node.type !== CanvasNodeType.Audio) || !node.metadata?.content || extractingAudioRef.current.has(node.id)) return;
            extractingAudioRef.current.add(node.id);
            if (trim) setTrimmingAudio(true);
            const hideLoading = message.loading(trim ? "正在截取音频..." : "正在分离音频...", 0);
            let input: import("mediabunny").Input | undefined;
            let conversion: import("mediabunny").Conversion | undefined;

            try {
                if (trim && (!Number.isFinite(trim.start) || !Number.isFinite(trim.end) || trim.start < 0 || Math.round((trim.end - trim.start) * 100) < 50)) {
                    throw new Error("请填写有效的起止时间，至少保留 0.5 秒");
                }
                const [{ Input, ALL_FORMATS, BlobSource, Output, WavOutputFormat, BufferTarget, Conversion }, blob] = await Promise.all([import("mediabunny"), resolveMediaUrl(node.metadata.storageKey, node.metadata.content).then(downloadRemoteMedia)]);
                input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
                const audioTrack = await input.getPrimaryAudioTrack();
                if (!audioTrack) throw new Error("该文件没有音轨");
                if (trim && trim.end > (await audioTrack.computeDuration())) throw new Error("结束时间不能超过音频时长");

                const target = new BufferTarget();
                const output = new Output({ format: new WavOutputFormat(), target });
                conversion = await Conversion.init({
                    input,
                    output,
                    tracks: "primary",
                    trim,
                    audio: {
                        process: (sample) => {
                            if (sample.timestamp < 0 && sample.timestamp > -1e-9) sample.setTimestamp(0);
                            return sample;
                        },
                    },
                });
                if (!conversion.isValid) throw new Error("当前浏览器无法解码该文件的音频");
                await conversion.execute();

                const file = new File([target.buffer!], `${node.title || (trim ? "音频" : "视频")} ${trim ? "截取" : "音频"}.wav`, {
                    type: "audio/wav",
                });
                const width = NODE_DEFAULT_SIZE[CanvasNodeType.Audio].width;
                hideLoading();
                const audioNodeId = await createAudioFileNode(file, {
                    x: node.position.x + node.width + 96 + width / 2,
                    y: node.position.y + node.height / 2,
                });

                if (audioNodeId) {
                    setConnections((prev) => [...prev, { id: nanoid(), fromNodeId: node.id, toNodeId: audioNodeId }]);
                }
                return audioNodeId;
            } catch (error) {
                message.error(error instanceof Error ? error.message : "音频处理失败");
            } finally {
                await conversion?.cancel().catch(console.error);
                input?.dispose();
                extractingAudioRef.current.delete(node.id);
                hideLoading();
                if (trim) setTrimmingAudio(false);
            }
        },
        [createAudioFileNode, message],
    );

    const createTextNodeFromClipboard = useCallback(
        (text: string, position?: Position) => {
            const trimmed = text.trim();
            if (!trimmed) return false;

            const node = {
                ...createCanvasNode(CanvasNodeType.Text, position || getCanvasCenter(), { content: trimmed, status: NODE_STATUS_SUCCESS }),
                title: trimmed.slice(0, 32) || "剪切板文本",
            };

            setNodes((prev) => [...prev, node]);
            setSelectedNodeIds(new Set([node.id]));
            setSelectedConnectionId(null);
            setContextMenu(null);
            setDialogNodeId(node.id);
            return true;
        },
        [getCanvasCenter],
    );

    const pasteSystemClipboard = useCallback(
        async (position?: Position) => {
            if (!navigator.clipboard) {
                message.info("当前浏览器无法读取剪贴板，请使用 Ctrl+V 粘贴");
                return;
            }

            const items = await navigator.clipboard.read();
            const imageItem = items.find((item) => item.types.some((type) => type.startsWith("image/")));
            if (imageItem) {
                const imageType = imageItem.types.find((type) => type.startsWith("image/"));
                if (!imageType) return;
                const blob = await imageItem.getType(imageType);
                const file = new File([blob], "clipboard-image.png", { type: imageType });
                void createImageFileNode(file, position || getCanvasCenter());
                message.success("已从剪切板添加图片");
                return;
            }

            const text = await navigator.clipboard.readText();
            if (createTextNodeFromClipboard(text, position)) message.success("已从剪切板添加文本");
        },
        [createImageFileNode, createTextNodeFromClipboard, getCanvasCenter, message],
    );

    useEffect(() => {
        const handleKeyDown = (event: KeyboardEvent) => {
 if (!canEditCanvas(projectId)) return;
            const target = event.target instanceof Element ? event.target : null;
            const targetNodeId = target?.closest<HTMLElement>("[data-node-id]")?.dataset.nodeId;
            const isSelectedVideo = event.target instanceof HTMLVideoElement && Boolean(targetNodeId && selectedNodeIdsRef.current.has(targetNodeId));
            if (
                event.target instanceof HTMLInputElement ||
                event.target instanceof HTMLTextAreaElement ||
                event.target instanceof HTMLSelectElement ||
                target?.closest("[contenteditable='true']") ||
                (target?.closest("[data-canvas-no-zoom]") && !isSelectedVideo)
            )
                return;

            const key = event.key.toLowerCase();
            const isModifierShortcut = event.metaKey || event.ctrlKey;

            if (!event.isComposing && !isModifierShortcut && !event.altKey && !event.shiftKey && (key === "v" || key === "h") && !target?.closest("[role=dialog], .ant-modal, .ant-select")) {
                event.preventDefault();
                setCanvasTool(key === "v" ? "select" : "pan");
                return;
            }

            if (isModifierShortcut && !event.altKey && key === "z") {
                event.preventDefault();
                if (event.shiftKey) redoCanvas();
                else undoCanvas();
                return;
            }

            if (isModifierShortcut && !event.altKey && key === "y") {
                event.preventDefault();
                redoCanvas();
                return;
            }

            if (isModifierShortcut && !event.altKey && key === "a") {
                event.preventDefault();
                setSelectedNodeIds(new Set(nodesRef.current.map((node) => node.id)));
                setSelectedConnectionId(null);
                setContextMenu(null);
                setSelectionBox(null);
                return;
            }

            if (isModifierShortcut && !event.altKey && key === "g") {
                event.preventDefault();
                createGroupFromSelection();
                return;
            }

            if (isModifierShortcut && !event.altKey && key === "c") {
                const selection = window.getSelection();
                if (selection && !selection.isCollapsed && selection.toString()) return;

                event.preventDefault();
                copySelectedNodes();
                return;
            }

            if (isModifierShortcut && !event.altKey && key === "v") {
                event.preventDefault();
                if (!pasteCopiedNodes()) void pasteSystemClipboard();
                return;
            }

            if (event.key === "Delete" || event.key === "Backspace") {
                if (selectedNodeIdsRef.current.size) {
                    deleteNodes(new Set(selectedNodeIdsRef.current));
                } else if (selectedConnectionId) {
                    deleteConnection(selectedConnectionId);
                }
            }

            if (event.key === "Escape") {
                setSelectedNodeIds(new Set());
                setSelectedConnectionId(null);
                setContextMenu(null);
                setNodeCreatePosition(null);
                setSelectionBox(null);
                setConnecting(null);
                setHoveredNodeId(null);
                setToolbarNodeId(null);
                setDialogNodeId(null);
                setInfoNodeId(null);
                setCropNodeId(null);
                setMaskEditNodeId(null);
                setPendingConnectionCreate(null);
            }
        };

        window.addEventListener("keydown", handleKeyDown);
        return () => window.removeEventListener("keydown", handleKeyDown);
    }, [copySelectedNodes, createGroupFromSelection, deleteConnection, deleteNodes, pasteCopiedNodes, pasteSystemClipboard, redoCanvas, selectedConnectionId, setConnecting, undoCanvas]);

    const handleConnectStart = useCallback(
        (event: ReactMouseEvent, nodeId: string, handleType: "source" | "target") => {
            event.stopPropagation();
            setMouseWorld(screenToCanvas(event.clientX, event.clientY));
            setConnecting({ nodeId, handleType });
            connectionTargetNodeIdRef.current = null;
            setConnectionTargetNodeId(null);
            setSelectedConnectionId(null);
        },
        [screenToCanvas, setConnecting],
    );

    const handleNodeResize = useCallback((nodeId: string, width: number, height: number, position?: Position) => {
        setNodes((prev) => prev.map((node) => (node.id === nodeId ? { ...node, width, height, position: position || node.position } : node)));
    }, []);

    const toggleNodeFreeResize = useCallback((nodeId: string) => {
        setNodes((prev) =>
            prev.map((node) => {
                if (node.id !== nodeId) return node;
                const freeResize = !node.metadata?.freeResize;
                if (freeResize || !isCanvasImageNodeType(node.type)) return { ...node, metadata: { ...node.metadata, freeResize } };
                const ratio = (node.metadata?.naturalWidth || node.width) / (node.metadata?.naturalHeight || node.height || 1);
                const height = node.width / ratio;
                return { ...node, height, position: { x: node.position.x, y: node.position.y + node.height / 2 - height / 2 }, metadata: { ...node.metadata, freeResize } };
            }),
        );
    }, []);

    const handleNodeContentChange = useCallback((nodeId: string, content: string) => {
        setNodes((prev) => prev.map((node) => (node.id === nodeId ? { ...node, metadata: { ...node.metadata, content } } : node)));
    }, []);

    const handleMediaDurationChange = useCallback((nodeId: string, mediaDurationMs: number, media?: { url: string; width: number; height: number }) => {
        setNodes((prev) => prev.map((node) => {
            if (node.id !== nodeId) return node;
            const runtimeMedia = resolvedMediaUrls[nodeId];
            const usesRuntimeUrl = Boolean(media && runtimeMedia?.url === media.url && runtimeMedia.storageKey === node.metadata?.storageKey);
            const measurable = usesRuntimeUrl ? { ...node, metadata: { ...node.metadata, content: media!.url } } : node;
            const updated = applyVideoMediaMetadata(measurable, mediaDurationMs, media);
            return usesRuntimeUrl ? { ...updated, metadata: { ...updated.metadata, content: node.metadata?.content } } : updated;
        }));
    }, [resolvedMediaUrls]);

    const handleNodeTitleChange = useCallback((nodeId: string, title: string) => {
        setNodes((prev) => prev.map((node) => (node.id === nodeId ? { ...node, title, metadata: { ...node.metadata, titleCustomized: Boolean(title.trim()) } } : node)));
    }, []);

    const toggleBatchExpanded = useCallback((nodeId: string) => {
        const isExpanded = Boolean(nodesRef.current.find((node) => node.id === nodeId)?.metadata?.imageBatchExpanded);
        if (isExpanded) {
            setCollapsingBatchIds((prev) => new Set(prev).add(nodeId));
            window.setTimeout(() => {
                setCollapsingBatchIds((prev) => {
                    const next = new Set(prev);
                    next.delete(nodeId);
                    return next;
                });
            }, 320);
        } else {
            setOpeningBatchIds((prev) => new Set(prev).add(nodeId));
            window.setTimeout(() => {
                setOpeningBatchIds((prev) => {
                    const next = new Set(prev);
                    next.delete(nodeId);
                    return next;
                });
            }, 260);
        }
        setNodes((prev) =>
            prev.map((node) => {
                if (node.id !== nodeId) return node;
                return { ...node, metadata: { ...node.metadata, imageBatchExpanded: !node.metadata?.imageBatchExpanded } };
            }),
        );
    }, []);

    const reportMissingReference = useCallback((error: unknown) => {
        if (!(error instanceof MissingCanvasReferenceError)) return false;
        const node = error.nodeId ? nodesRef.current.find((item) => item.id === error.nodeId) : undefined;
        if (node) {
            focusNodeRef.current(node.id);
            setReferenceIssueNodeId(node.id);
            if (referenceIssueTimerRef.current) clearTimeout(referenceIssueTimerRef.current);
            referenceIssueTimerRef.current = setTimeout(() => {
                setReferenceIssueNodeId((current) => current === node.id ? null : current);
                referenceIssueTimerRef.current = null;
            }, 10000);
            message.error(`已定位并高亮“${node.title || node.id}”：${error.message}`);
        } else if (error.nodeId) {
            message.error(`参考素材节点 ${error.nodeId} 已不在当前画布，可能已被删除`);
        } else {
            message.error(error.message);
        }
        return true;
    }, [message]);

    const setBatchPrimary = useCallback((child: CanvasNodeData) => {
        const rootId = child.metadata?.batchRootId;
        if (!rootId || !child.metadata?.content) return;
        setNodes((prev) =>
            prev.map((node) =>
                node.id === rootId
                    ? {
                          ...node,
                          width: child.width,
                          height: child.height,
                          metadata: {
                              ...node.metadata,
                              content: child.metadata?.content,
                              storageKey: child.metadata?.storageKey,
                              bytes: child.metadata?.bytes,
                              mimeType: child.metadata?.mimeType,
                              primaryImageId: child.id,
                              status: node.metadata?.status === "stopping" || node.metadata?.status === "stopped" ? child.metadata?.status : node.metadata?.status,
                              naturalWidth: child.metadata?.naturalWidth,
                              naturalHeight: child.metadata?.naturalHeight,
                              freeResize: child.metadata?.freeResize,
                              panoramaProjection: child.metadata?.panoramaProjection,
                          },
                      }
                    : node,
            ),
        );
    }, []);

    const handleNodePromptChange = useCallback((nodeId: string, prompt: string) => {
        setNodes((prev) =>
            prev.map((node) =>
                node.id === nodeId
                    ? {
                          ...node,
                          title: node.type === CanvasNodeType.Image ? mediaNodeTitle(prompt, node.title, node.metadata?.prompt, node.metadata?.titleCustomized) : node.title,
                          metadata: node.type === CanvasNodeType.Video ? editVideoPrompt(node.metadata, prompt) : node.type === CanvasNodeType.Panorama ? { ...node.metadata, prompt, panoramaSourcePrompt: prompt } : { ...node.metadata, prompt },
                      }
                    : node,
            ),
        );
    }, []);

    const handleConfigNodeChange = useCallback((nodeId: string, patch: Partial<CanvasNodeData["metadata"]>) => {
        setNodes((prev) => prev.map((node) => (node.id === nodeId ? applyNodeConfigPatch(node, patch) : node)));
    }, []);

    const updateCompositionNode = useCallback(
        (nodeId: string, value: CompositionConfig) => {
            try {
                const node = nodesRef.current.find((n) => n.id === nodeId);
                if (!node || node.metadata?.status === "loading" || node.metadata?.status === "stopping") return;
                const config = prepareSingingComposition(normalizeComposition(value), nodesRef.current);
                validateCompositionSources(config, nodesRef.current, nodeId);
                const next = nodesRef.current.map((n) => (n.id === nodeId ? { ...n, metadata: { ...n.metadata, composition: config } } : n));
                const edges = [...connectionsRef.current.filter((c) => c.toNodeId !== nodeId), ...compositionSourceIds(config).map((id) => ({ id: nanoid(), fromNodeId: id, toNodeId: nodeId }))];
                nodesRef.current = next;
                setNodes(next);
                connectionsRef.current = edges;
                setConnections(edges);
            } catch (error) {
                message.error(error instanceof Error ? error.message : "合成配置无效");
            }
        },
        [message],
    );

    const handleUploadReferenceAudio = useCallback(
        async (nodeId: string, file: File) => {
            if (!file.type.startsWith("audio/") && !/\.(mp3|wav|m4a|flac|ogg|aac)$/i.test(file.name)) {
                message.error("请选择音频文件，例如 MP3 或 WAV");
                return;
            }
            const token = useUserStore.getState().token;
            const hideLoading = message.loading("正在上传音色参考音频...", 0);
            try {
                const audio = await uploadMediaFile(file, "audio-reference", undefined, token || "");
                if (useUserStore.getState().token !== token) return;
                const target = nodesRef.current.find((node) => node.id === nodeId);
                if (!target) return;
                const spec = NODE_DEFAULT_SIZE[CanvasNodeType.Audio];
                const id = "audio-reference-" + nanoid();
                const reference: CanvasNodeData = {
                    id,
                    type: CanvasNodeType.Audio,
                    title: "音色 · " + file.name,
                    position: { x: target.position.x - spec.width - 100, y: target.position.y },
                    width: spec.width,
                    height: spec.height,
                    metadata: { ...audioMetadata(audio), assetOrigin: "uploaded", assetUploadKey: audio.storageKey || audio.url },
                };
                const nextNodes = [...nodesRef.current.map((node) => (node.id === nodeId ? { ...node, metadata: { ...node.metadata, referenceAudioNodeId: id } } : node)), reference];
                const nextConnections = [...connectionsRef.current, { id: nanoid(), fromNodeId: id, toNodeId: nodeId }];
                nodesRef.current = nextNodes;
                connectionsRef.current = nextConnections;
                setNodes(nextNodes);
                setConnections(nextConnections);
                message.success("音色已上传并选中，可填写台词后生成");
            } catch (error) {
                message.error(error instanceof Error ? error.message : "音色上传失败");
            } finally {
                hideLoading();
            }
        },
        [message],
    );

    const handleDirectorProjectChange = useCallback(
        (project: unknown) => {
            if (!openDirectorNodeId) return;
            setNodes((prev) => prev.map((node) => (node.id === openDirectorNodeId && node.type === CanvasNodeType.Director ? { ...node, metadata: { ...node.metadata, directorProject: project } } : node)));
        },
        [openDirectorNodeId],
    );

    const handleDirectorPanoramaRemoved = useCallback(
        ({ edgeId, sourceNodeId }: Pick<CanvasDirectorPanorama, "edgeId" | "sourceNodeId">) => {
            if (!openDirectorNodeId) return;
            const connection = connectionsRef.current.find((item) => item.id === edgeId && item.fromNodeId === sourceNodeId && item.toNodeId === openDirectorNodeId);
            if (!connection) return;
            setConnections((prev) => prev.filter((item) => item.id !== connection.id));
        },
        [openDirectorNodeId],
    );

    const handleDirectorCapturesSent = useCallback(
        async (directorNodeId: string, captures: CanvasDirectorCapture[]) => {
            const director = nodesRef.current.find((node) => node.id === directorNodeId && node.type === CanvasNodeType.Director);
            if (!director || captures.length === 0) return;

            const hideLoading = message.loading(captures.length > 1 ? "正在发送 " + captures.length + " 张截图到画布..." : "正在发送截图到画布...", 0);
            try {
                const images = await Promise.all(
                    captures.map(async (capture) => {
                        const image = await uploadImage(capture.dataUrl, { localOnly: true });
                        return {
                            id: nanoid(),
                            title: capture.fileName,
                            size: fitNodeSize(image.width, image.height),
                            metadata: imageMetadata(image),
                        };
                    }),
                );
                let y = getNextDirectorOutputY(director, nodesRef.current, connectionsRef.current);
                const imageNodes = images.map((image) => {
                    const node = {
                        id: image.id,
                        type: CanvasNodeType.Image,
                        title: image.title,
                        position: { x: director.position.x + director.width + 96, y },
                        width: image.size.width,
                        height: image.size.height,
                        metadata: image.metadata,
                    } satisfies CanvasNodeData;
                    y += node.height + 36;
                    return node;
                });
                setNodes((prev) => [...prev, ...imageNodes]);
                setConnections((prev) => [...prev, ...imageNodes.map((node) => ({ id: nanoid(), fromNodeId: director.id, toNodeId: node.id }))]);
                setSelectedNodeIds(new Set(imageNodes.map((node) => node.id)));
                setSelectedConnectionId(null);
                message.success(captures.length > 1 ? "已发送 " + captures.length + " 张截图到画布" : "截图已发送到画布");
            } catch (error) {
                console.error("Send director captures to canvas failed:", error);
                message.error("截图发送到画布失败");
            } finally {
                hideLoading();
            }
        },
        [message],
    );

    const handleDirectorVideoSent = useCallback(
        async (directorNodeId: string, output: CanvasDirectorVideo) => {
            const director = nodesRef.current.find((node) => node.id === directorNodeId && node.type === CanvasNodeType.Director);
            if (!director) return;

            const hideLoading = message.loading("正在发送视频到画布...", 0);
            try {
                const uploaded = await uploadMediaFile(output.blob, "video");
                const video = {
                    ...uploaded,
                    width: uploaded.width || output.width,
                    height: uploaded.height || output.height,
                    durationMs: uploaded.durationMs || Math.round(output.durationSeconds * 1000),
                };
                const y = getNextDirectorOutputY(director, nodesRef.current, connectionsRef.current);
                const size = fitNodeSize(video.width, video.height, VIDEO_NODE_MAX_WIDTH, VIDEO_NODE_MAX_HEIGHT);
                const node = buildImportedVideoNode(video, output.fileName, {
                    x: director.position.x + director.width + 96 + size.width / 2,
                    y: y + size.height / 2,
                });
                setNodes((prev) => [...prev, node]);
                setConnections((prev) => [...prev, { id: nanoid(), fromNodeId: director.id, toNodeId: node.id }]);
                setSelectedNodeIds(new Set([node.id]));
                setSelectedConnectionId(null);
                setDialogNodeId(node.id);
                message.success("视频已发送到画布");
            } catch (error) {
                console.error("Send director video to canvas failed:", error);
                message.error("视频发送到画布失败");
            } finally {
                hideLoading();
            }
        },
        [message],
    );

    const [downloadingMedia, setDownloadingMedia] = useState(false);
    const mediaName = (node: CanvasNodeData, blob: Blob) => {
        const mime = blob.type || node.metadata?.mimeType || "";
        const ext = mime.includes("png") ? "png" : mime.includes("jpeg") ? "jpg" : mime.includes("webp") ? "webp" : mime.includes("gif") ? "gif" : mime.includes("webm") ? "webm" : node.type === CanvasNodeType.Video || node.type === CanvasNodeType.Composition ? "mp4" : node.type === CanvasNodeType.Audio ? audioExtension(mime) : imageExtension(node.metadata?.content || "");
        const title = Array.from(node.title || "media").map(c => c.charCodeAt(0) < 32 || ':/*?<>|'.includes(c) || c.charCodeAt(0) === 34 || c.charCodeAt(0) === 92 ? '_' : c).join('').replace(/[. ]+$/g, '').trim() || "media";
        return title.toLowerCase().endsWith('.' + ext) ? title : `${title}.${ext}`;
    };
    const readNodeDownload = async (node: CanvasNodeData) => {
        const md = node.metadata!;
        const url = isCanvasImageNodeType(node.type) ? await resolveImageUrl(md.storageKey, md.content) : await resolveMediaUrl(md.storageKey, md.content);
        return downloadRemoteMedia(url);
    };
    const downloadNodeImage = useCallback(async (node: CanvasNodeData) => {
        if (!node.metadata?.content) return;
        try { const blob = await readNodeDownload(node); saveAs(blob, mediaName(node, blob)); }
        catch (error) { message.error(error instanceof Error ? error.message : "Download failed"); }
    }, [message]);
    const downloadSelectedMedia = useCallback(async () => {
        if (downloadingMedia) return;
        const selected = selectedNodeIdsRef.current;
        const groups = new Set(nodesRef.current.filter(n => selected.has(n.id) && n.type === CanvasNodeType.Group).map(n => n.id));
        let changed = true;
        while (changed) { changed = false; for (const n of nodesRef.current) if (n.type === CanvasNodeType.Group && n.metadata?.groupId && groups.has(n.metadata.groupId) && !groups.has(n.id)) { groups.add(n.id); changed = true; } }
        const media = nodesRef.current.filter(n => (selected.has(n.id) || Boolean(n.metadata?.groupId && groups.has(n.metadata.groupId))) && (isCanvasImageNodeType(n.type) || n.type === CanvasNodeType.Video || n.type === CanvasNodeType.Composition || n.type === CanvasNodeType.Audio) && n.metadata?.content);
        if (!media.length) { message.info("选区内没有可下载的素材"); return; }
        setDownloadingMedia(true); const hide = message.loading("正在打包下载，请稍候", 0);
        try {
            const files: {name: string; data: BlobPart}[] = []; const used = new Set<string>();
            for (const node of media) {
                const blob = await readNodeDownload(node); const base = mediaName(node, blob); let name = base; let index = 2;
                while (used.has(name.toLowerCase())) { const dot = base.lastIndexOf('.'); name = `${base.slice(0, dot)} (${index++})${base.slice(dot)}`; }
                used.add(name.toLowerCase()); files.push({name, data: blob});
            }
            const {createZip} = await import("@/lib/zip");
            const group = nodesRef.current.find(n => selected.has(n.id) && n.type === CanvasNodeType.Group);
            const title = (group?.title || "批量下载").split('/').join('_').split(String.fromCharCode(92)).join('_');
            saveAs(await createZip(files), `${title}.zip`); message.success("打包完成");
        } catch (error) { message.error(error instanceof Error ? error.message : "Download failed"); }
        finally { hide(); setDownloadingMedia(false); }
    }, [downloadingMedia, message]);

    const disconnectNodeReference = useCallback((fromNodeId: string, toNodeId: string) => {
        setConnections((prev) => prev.filter((connection) => connection.fromNodeId !== fromNodeId || connection.toNodeId !== toNodeId));
    }, []);

    const startNodeReferenceSelection = useCallback((nodeId: string) => {
        setReferencePickerNodeId(nodeId);
        setSelectedNodeIds(new Set([nodeId]));
        setSelectedConnectionId(null);
        setContextMenu(null);
        setToolbarNodeId(null);
        setDialogNodeId(null);
    }, []);

    const exitNodeReferenceSelection = useCallback(() => {
        if (!referencePickerNodeId) return;
        setSelectedNodeIds(new Set([referencePickerNodeId]));
        setDialogNodeId(referencePickerNodeId);
        setReferencePickerNodeId(null);
    }, [referencePickerNodeId]);

    const selectNodeReference = useCallback(
        (fromNodeId: string) => {
            if (!referencePickerNodeId || referenceConnectedNodeIds.has(fromNodeId)) return;
            const source = nodesRef.current.find((node) => node.id === fromNodeId);
            if (!source || !isCanvasReferenceNode(source)) return;
            setConnections((prev) => [...prev, { id: nanoid(), fromNodeId, toNodeId: referencePickerNodeId }]);
        },
        [referenceConnectedNodeIds, referencePickerNodeId],
    );

    useEffect(() => {
        if (!referencePickerNodeId) return;
        const exit = (event: KeyboardEvent) => {
            if (event.key !== "Escape") return;
            event.preventDefault();
            event.stopImmediatePropagation();
            exitNodeReferenceSelection();
        };
        window.addEventListener("keydown", exit, true);
        return () => window.removeEventListener("keydown", exit, true);
    }, [exitNodeReferenceSelection, referencePickerNodeId]);

    const captureVideoNodeFrame = useCallback(
        async (nodeId: string, position: VideoFramePosition, options?: { fromAgent?: boolean; title?: string; summary?: string }) => {
            setContextMenu(null);
            const node = nodesRef.current.find((item) => item.id === nodeId);
            const video = containerRef.current?.querySelector<HTMLVideoElement>(`[data-node-id="${CSS.escape(nodeId)}"] video`);
            const unavailable = node?.type !== CanvasNodeType.Video || !node.metadata?.content || node.metadata.status === NODE_STATUS_LOADING || node.metadata.status === NODE_STATUS_ERROR
                ? "视频尚未就绪，无法截帧"
                : position === "current" && !video ? "请先打开视频，再截取当前帧"
                : capturingVideoNodeIdsRef.current.has(nodeId) ? "这个视频正在截帧，请等待当前操作完成" : "";
            if (unavailable) {
                if (options?.fromAgent) throw new Error(unavailable);
                message.info(unavailable);
                return;
            }
            if (!node) return;
            capturingVideoNodeIdsRef.current.add(nodeId);
            const frameName = position === "first" ? "首帧" : position === "last" ? "尾帧" : "当前帧";
            const key = "capture-frame:" + nodeId;
            const showStage = (content: string) => message.open({ key, type: "loading", content: frameName + " · " + content, duration: 0 });
            showStage("正在读取视频（浏览器执行，不占生成队列）");
            let uploadTimer: ReturnType<typeof setTimeout> | undefined;
            try {
                const blob = await captureVideoFrame(node.metadata.content, position, video?.currentTime || 0, (stage) =>
                    showStage(stage === "loading" ? "正在读取视频" : stage === "downloading" ? "正在下载视频后重试，最多等待 60 秒" : "正在定位并解码画面"),
                );
                showStage("画面已截取，正在保存图片");
                const image = await Promise.race([
                    uploadImage(blob),
                    new Promise<never>((_, reject) => {
                        uploadTimer = setTimeout(() => reject(new Error("图片保存超时，请检查网络后重试")), 60000);
                    }),
                ]);
                clearTimeout(uploadTimer);
                if (!nodesRef.current.some((item) => item.id === nodeId)) throw new Error("原视频节点已删除，已取消添加截图");
                const size = fitNodeSize(image.width, image.height, VIDEO_NODE_MAX_WIDTH, VIDEO_NODE_MAX_HEIGHT);
                const id = nanoid();
                const x = node.position.x + node.width + 96;
                let y = node.position.y + node.height / 2 - size.height / 2;
                while (nodesRef.current.some((item) => item.id !== node.id && item.position.x < x + size.width && item.position.x + item.width > x && item.position.y < y + size.height && item.position.y + item.height > y)) y += size.height + 24;
                const child: CanvasNodeData = {
                    id,
                    type: CanvasNodeType.Image,
                    title: `${node.title || "视频"} ${frameName}`,
                    position: { x, y },
                    ...size,
                    metadata: { ...imageMetadata(image), ...(options?.fromAgent ? { creationSource: "agent", summary: options.summary || (node.title || "视频") + "的" + frameName + "截图，可作后续镜头的画面参考。" } : {}) },
                };
                if (options?.fromAgent) {
                    const center = agentNodeCenter(nodesRef.current, connectionsRef.current, CanvasNodeType.Image, size, [node], { x, y });
                    child.position = { x: center.x - size.width / 2, y: center.y - size.height / 2 };
                }
                if (options?.title) child.title = options.title;
                // Agent下一次工具可能立即引用截图；同步引用后再触发渲染，避免拿到尚未可见的ID。
                const connection = { id: nanoid(), fromNodeId: node.id, toNodeId: id };
                nodesRef.current = [...nodesRef.current, child];
                connectionsRef.current = [...connectionsRef.current, connection];
                setNodes(nodesRef.current);
                setConnections(connectionsRef.current);
                setSelectedNodeIds(new Set([id]));
                setSelectedConnectionId(null);
                if (!options?.fromAgent) setDialogNodeId(id);
                message.open({ key, type: "success", content: frameName + "已保存，已生成图片节点", duration: 4 });
                return { imageNodeId: id, nodeId: id, sourceNodeId: node.id, position, createdNodeIds: [id], connectionIds: [connection.id], status: NODE_STATUS_SUCCESS };
            } catch (error) {
                message.open({ key, type: "error", content: error instanceof Error ? error.message : "截帧失败，请重试", duration: 8 });
                if (options?.fromAgent) throw error;
            } finally {
                clearTimeout(uploadTimer);
                capturingVideoNodeIdsRef.current.delete(nodeId);
            }
        },
        [message],
    );

    const uploadNodeMediaToCloud = useCallback(
        async (node: CanvasNodeData) => {
            if ((node.type !== CanvasNodeType.Video && node.type !== CanvasNodeType.Audio) || !node.metadata?.content || node.metadata.storageKey?.startsWith("server:") || uploadingMediaNodeIdsRef.current.has(node.id)) return;
            uploadingMediaNodeIdsRef.current.add(node.id);
            const isAudio = node.type === CanvasNodeType.Audio;
            const mediaName = isAudio ? "音频" : "视频";
            const hideLoading = message.loading(`正在上传${mediaName}至云存储...`, 0);
            try {
                const mediaUrl = await resolveMediaUrl(node.metadata.storageKey, node.metadata.content);
                const filename = `canvas-${node.type}-${node.id}.${isAudio ? audioExtension(node.metadata.mimeType) : "mp4"}`;
                const uploaded = await uploadRemoteMediaToServer(mediaUrl, filename);
                setNodes((nodes) =>
                    nodes.map((item) =>
                        item.id === node.id
                            ? {
                                  ...item,
                                  metadata: {
                                      ...item.metadata,
                                      content: uploaded.url,
                                      storageKey: uploaded.storageKey,
                                      bytes: uploaded.bytes,
                                      mimeType: uploaded.mimeType,
                                      naturalWidth: uploaded.width || item.metadata?.naturalWidth,
                                      naturalHeight: uploaded.height || item.metadata?.naturalHeight,
                                  },
                              }
                            : item,
                    ),
                );
                message.success(`${mediaName}已上传至云存储`);
            } catch (error) {
                const errorMessage = error instanceof Error ? error.message : "";
                if (errorMessage.includes("服务端对象存储未启用") || errorMessage.includes("用户对象存储配置不完整")) {
                    message.error("未添加云存储");
                } else {
                    message.error(errorMessage || `${mediaName}上传失败`);
                }
            } finally {
                hideLoading();
                uploadingMediaNodeIdsRef.current.delete(node.id);
            }
        },
        [message],
    );

    const uploadNodeImageToCloud = useCallback(
        async (node: CanvasNodeData) => {
            if (!isCanvasImageNodeType(node.type) || !node.metadata?.content || node.metadata.storageKey?.startsWith("server:") || uploadingImageNodeIdsRef.current.has(node.id)) return;
            uploadingImageNodeIdsRef.current.add(node.id);
            const hideLoading = message.loading("正在上传图片至云存储...", 0);
            try {
                const imageUrl = await resolveImageUrl(node.metadata.storageKey, node.metadata.content);
                const uploaded = await uploadRemoteImageToServer(imageUrl, "canvas-image-" + node.id + ".png");
                setNodes((nodes) =>
                    nodes.map((item) =>
                        item.id === node.id
                            ? {
                                  ...item,
                                  metadata: {
                                      ...item.metadata,
                                      content: uploaded.url,
                                      storageKey: uploaded.storageKey,
                                      bytes: uploaded.bytes,
                                      mimeType: uploaded.mimeType,
                                      naturalWidth: uploaded.width || item.metadata?.naturalWidth,
                                      naturalHeight: uploaded.height || item.metadata?.naturalHeight,
                                  },
                              }
                            : item,
                    ),
                );
                setChatSessions((sessions) =>
                    syncAssistantReferences(sessions, [
                        {
                            ...node,
                            metadata: {
                                ...node.metadata,
                                content: uploaded.url,
                                storageKey: uploaded.storageKey,
                                mimeType: uploaded.mimeType,
                            },
                        },
                    ]),
                );
                message.success("图片已上传至云存储");
            } catch (error) {
                const errorMessage = error instanceof Error ? error.message : "";
                if (errorMessage.includes("服务端对象存储未启用") || errorMessage.includes("用户对象存储配置不完整")) {
                    message.error("未添加云存储");
                } else {
                    message.error(errorMessage || "图片上传失败");
                }
            } finally {
                hideLoading();
                uploadingImageNodeIdsRef.current.delete(node.id);
            }
        },
        [message],
    );

    const saveNodeAsset = useCallback(
        async (node: CanvasNodeData) => {
            const title = node.title?.trim();
            if (!title) return message.warning("节点名称未设置，请先设置名称再保存素材");
            if (node.type === CanvasNodeType.Text) {
                const content = node.metadata?.content?.trim();
                if (!content) return message.error("没有可保存的文本");
                addAsset({ kind: "text", title, coverUrl: "", tags: [], source: "Canvas", data: { content }, metadata: { source: "canvas", assetOrigin: "saved", projectId, nodeId: node.id } });
                message.success("已加入资产库 · 我保存的");
                return;
            }
            if (node.type === CanvasNodeType.Video) {
                if (!node.metadata?.content) return message.error("没有可保存的视频");
                addAsset({
                    kind: "video",
                    title,
                    coverUrl: "",
                    tags: [],
                    source: "Canvas",
                    data: { url: node.metadata.content, storageKey: node.metadata.storageKey, width: node.width, height: node.height, bytes: node.metadata.bytes || 0, mimeType: node.metadata.mimeType || "video/mp4" },
                    metadata: { source: "canvas", assetOrigin: "saved", projectId, nodeId: node.id, prompt: node.metadata?.prompt },
                });
                message.success("已加入资产库 · 我保存的");
                return;
            }
            if (node.type === CanvasNodeType.Audio) {
                const url = node.metadata?.content?.trim();
                if (!url) return message.error("没有可保存的音频");
                addAsset({
                    kind: "audio",
                    title,
                    coverUrl: "",
                    tags: [],
                    source: "Canvas",
                    data: { url, storageKey: node.metadata.storageKey, bytes: node.metadata.bytes || 0, mimeType: node.metadata.mimeType || "audio/mpeg", durationMs: node.metadata.mediaDurationMs },
                    metadata: { source: "canvas", assetOrigin: "saved", projectId, nodeId: node.id, prompt: node.metadata?.prompt },
                });
                message.success("已加入资产库 · 我保存的");
                return;
            }
            if (!node.metadata?.content) return message.error("没有可保存的图片");
            try {
                const stored = !node.metadata.storageKey && node.metadata.content.startsWith("blob:") ? await uploadImage(node.metadata.content, { localOnly: true }) : null;
                const imageUrl = stored?.url || node.metadata.content;
                const storageKey = stored?.storageKey || node.metadata.storageKey;
                const dataUrl = storageKey ? "" : imageUrl;
                addAsset({
                    kind: "image",
                    title,
                    coverUrl: imageUrl,
                    tags: [],
                    source: "Canvas",
                    data: {
                        dataUrl,
                        storageKey,
                        width: stored?.width || node.metadata.naturalWidth || node.width,
                        height: stored?.height || node.metadata.naturalHeight || node.height,
                        bytes: stored?.bytes || node.metadata.bytes || getDataUrlByteSize(dataUrl),
                        mimeType: stored?.mimeType || node.metadata.mimeType || "image/png",
                    },
                    metadata: { source: "canvas", assetOrigin: "saved", projectId, nodeId: node.id, prompt: node.metadata?.prompt },
                });
                message.success("已加入资产库 · 我保存的");
            } catch (error) {
                message.error(error instanceof Error ? `图片加入素材失败：${error.message}` : "图片加入素材失败");
            }
        },
        [addAsset, message, projectId],
    );

    const createImageReversePromptNodes = useCallback(
        (node: CanvasNodeData) => {
            if (!isCanvasImageNodeType(node.type) || !node.metadata?.content) {
                message.warning("图片节点为空，无法反推提示词");
                return;
            }

            const gap = 96;
            const textSpec = NODE_DEFAULT_SIZE[CanvasNodeType.Text];
            const configSpec = NODE_DEFAULT_SIZE[CanvasNodeType.Config];
            const centerY = node.position.y + node.height / 2;
            const textNode = {
                ...createCanvasNode(CanvasNodeType.Text, { x: node.position.x + node.width + gap + textSpec.width / 2, y: centerY }, { content: IMAGE_PROMPT_REVERSE_PRESET, prompt: IMAGE_PROMPT_REVERSE_PRESET, status: NODE_STATUS_SUCCESS, fontSize: 14 }),
                title: "反推提示词",
            };
            const configNode = {
                ...createCanvasNode(
                    CanvasNodeType.Config,
                    { x: textNode.position.x + textNode.width + gap + configSpec.width / 2, y: centerY },
                    {
                        generationMode: "text",
                        model: effectiveConfig.textModel || effectiveConfig.model || defaultConfig.textModel,
                        count: 1,
                        composerContent: `参考图片：@[node:${node.id}]\n任务说明：@[node:${textNode.id}]`,
                    },
                ),
                title: "反推提示词配置",
            };

            setNodes((prev) => [...prev, textNode, configNode]);
            setConnections((prev) => [...prev, { id: nanoid(), fromNodeId: node.id, toNodeId: configNode.id }, { id: nanoid(), fromNodeId: textNode.id, toNodeId: configNode.id }]);
            setSelectedNodeIds(new Set([configNode.id]));
            setSelectedConnectionId(null);
            setDialogNodeId(configNode.id);
            setContextMenu(null);
        },
        [effectiveConfig.model, effectiveConfig.textModel, message],
    );

    const cropImageNode = useCallback(async (node: CanvasNodeData, crop: CanvasImageCropRect) => {
        if (!node.metadata?.content) return;
        const cropped = await cropDataUrl(node.metadata.content, crop);
        const image = await uploadImage(cropped);
        const width = Math.min(node.width, Math.max(220, image.width));
        const childId = nanoid();
        const child: CanvasNodeData = {
            id: childId,
            type: CanvasNodeType.Image,
            title: "Cropped Image",
            position: { x: node.position.x + node.width + 96, y: node.position.y },
            width,
            height: width * (image.height / image.width),
            metadata: {
                ...imageMetadata(image),
                prompt: node.metadata?.prompt,
            },
        };
        setNodes((prev) => [...prev, child]);
        setConnections((prev) => [...prev, { id: nanoid(), fromNodeId: node.id, toNodeId: childId }]);
        setSelectedNodeIds(new Set([childId]));
        setDialogNodeId(childId);
        setCropNodeId(null);
    }, []);

    const splitImageNode = useCallback(
        async (node: CanvasNodeData, params: CanvasImageSplitParams) => {
            if (!node.metadata?.content) return;
            setSplitNodeId(null);
            const hideSplitLoading = message.loading("正在处理切图...", 0);
            let uploadedImages: UploadedImage[] = [];

            try {
                const pieces = await splitDataUrl(node.metadata.content, params);
                const rows = params.horizontalLines.length + 1;
                const columns = params.verticalLines.length + 1;
                const gap = 16;
                const cellWidth = node.width / columns;
                const cellHeight = node.height / rows;
                const startX = node.position.x + node.width + 96;
                const startY = node.position.y;
                const uploadResults = await Promise.allSettled(
                    pieces.map(async (piece) => ({
                        piece,
                        image: await uploadImage(piece.dataUrl),
                    })),
                );
                const uploadedPieces = uploadResults.flatMap((result) => (result.status === "fulfilled" ? [result.value] : []));
                uploadedImages = uploadedPieces.map(({ image }) => image);
                const failedUpload = uploadResults.find((result) => result.status === "rejected");

                if (failedUpload?.status === "rejected") throw failedUpload.reason;

                const childNodes = uploadedPieces.map(({ piece, image }) => {
                    const id = nanoid();
                    return {
                        id,
                        type: CanvasNodeType.Image,
                        title: `${node.title || "图片"} ${piece.row + 1}-${piece.column + 1}`,
                        position: { x: startX + piece.column * (cellWidth + gap), y: startY + piece.row * (cellHeight + gap) },
                        width: cellWidth,
                        height: cellHeight,
                        metadata: {
                            ...imageMetadata(image),
                            prompt: node.metadata?.prompt,
                        },
                    } satisfies CanvasNodeData;
                });

                setNodes((prev) => [...prev, ...childNodes]);
                setConnections((prev) => [...prev, ...childNodes.map((child) => ({ id: nanoid(), fromNodeId: node.id, toNodeId: child.id }))]);
                setSelectedNodeIds(new Set(childNodes.map((child) => child.id)));
                setSelectedConnectionId(null);
                setDialogNodeId(null);
                uploadedImages = [];
                message.success(`已切分为 ${childNodes.length} 个子节点`);
            } catch (error) {
                let cleanupFailed = false;

                if (uploadedImages.length) {
                    try {
                        await deleteStoredImages(uploadedImages.map((image) => image.storageKey));
                    } catch {
                        cleanupFailed = true;
                    }
                }

                const errorMessage = error instanceof Error ? error.message : "切图失败";
                message.error(cleanupFailed ? `${errorMessage}；部分临时图片清理失败` : errorMessage);
            } finally {
                hideSplitLoading();
            }
        },
        [message],
    );

    const maskEditImageNode = useCallback(
        async (node: CanvasNodeData, payload: CanvasImageMaskEditPayload) => {
            if (!node.metadata?.content) return;
            const baseGenerationConfig = buildCanvasGenerationConfig(effectiveConfig, { ...node, metadata: { ...node.metadata, creationSource: "manual" } }, "image");
            const generationConfig = {
                ...baseGenerationConfig,
                model: payload.model || baseGenerationConfig.model,
                activeChannelId: payload.channelId || baseGenerationConfig.imageChannelId || baseGenerationConfig.activeChannelId,
                imageChannelId: payload.channelId || baseGenerationConfig.imageChannelId,
                count: "1",
            };
            if (!isAiConfigReady(generationConfig, generationConfig.model)) {
                openConfigDialog(true);
                return;
            }
            const userPrompt = payload.prompt.trim();
            const prompt = `参考图中蓝色高亮覆盖区域是需要修改的位置，蓝色只是编辑标记，不要保留在最终图像中。只修改蓝色高亮区域，其他区域的构图、人物、文字、光影和风格保持不变。修改要求：${userPrompt}`;
            const childId = nanoid();
            const clientTaskId = `client_image_task_${nanoid()}`;
            const markedReference = { id: `${node.id}-marked`, name: `image-${node.id}-marked.png`, type: "image/png", dataUrl: payload.markedDataUrl };
            const generationMetadata = buildImageGenerationMetadata("edit", generationConfig, 1, [markedReference]);
            const childNode: CanvasNodeData = {
                id: childId,
                type: CanvasNodeType.Image,
                title: userPrompt.slice(0, 32) || "局部编辑结果",
                position: { x: node.position.x + node.width + 96, y: node.position.y },
                width: node.width,
                height: node.height,
                metadata: { prompt, status: NODE_STATUS_LOADING, startedAt: Date.now(), progress: 0, clientTaskId, imageTaskId: clientTaskId, ...generationMetadata },
            };
            setMaskEditNodeId(null);
            const runningRequest = Symbol();
            runningRequestRef.current = runningRequest;
            setRunningNodeId(childId);
            setNodes((prev) => [...prev, childNode]);
            setConnections((prev) => [...prev, { id: nanoid(), fromNodeId: node.id, toNodeId: childId }]);
            setSelectedNodeIds(new Set([childId]));
            setSelectedConnectionId(null);
            setDialogNodeId(childId);
            try {
                const task = await submitNodeTask(childId, clientTaskId, (signal, onServerTask) => createCanvasImageTask(generationConfig, prompt, [markedReference], { signal, onServerTask, nodeId: childId, sourceId: projectId, clientTaskId }));
                if (!isNodeTaskActive(childId, clientTaskId)) return;
                setNodes((prev) => applyCanvasImageTaskUpdate(prev, childId, task, childNode.metadata?.startedAt || Date.now(), { width: node.width, height: node.height }, clientTaskId));
                setConnections((prev) => (isNodeTaskActive(childId, clientTaskId) ? applyCanvasImageTaskConnections(prev, childId, task) : prev));
            } catch (error) {
                if (!isNodeTaskActive(childId, clientTaskId)) return;
                const errorDetails = error instanceof Error ? error.message : "局部修改失败";
                message.error(generationErrorMessage(errorDetails));
                setNodes((prev) => prev.map((item) => (item.id === childId ? { ...item, metadata: { ...item.metadata, status: NODE_STATUS_ERROR, errorDetails } } : item)));
            } finally {
                if (runningRequestRef.current === runningRequest) setRunningNodeId(null);
            }
        },
        [effectiveConfig, isAiConfigReady, message, openConfigDialog, projectId, isNodeTaskActive, submitNodeTask],
    );

    const upscaleImageNode = useCallback(
        async (node: CanvasNodeData, params: CanvasImageUpscaleParams) => {
            if (!node.metadata?.content) return;
            setUpscaleNodeId(null);
            const hideLoading = message.loading("正在放大图片...", 0);
            try {
                const upscaled = await upscaleDataUrl(node.metadata.content, params);
                const image = await uploadImage(upscaled);
                const size = fitNodeSize(image.width, image.height);
                const childId = nanoid();
                const child: CanvasNodeData = {
                    id: childId,
                    type: CanvasNodeType.Image,
                    title: "Upscaled Image",
                    position: { x: node.position.x + node.width + 96, y: node.position.y },
                    width: size.width,
                    height: size.height,
                    metadata: {
                        ...imageMetadata(image),
                        prompt: node.metadata?.prompt,
                    },
                };
                setNodes((prev) => [...prev, child]);
                setConnections((prev) => [...prev, { id: nanoid(), fromNodeId: node.id, toNodeId: childId }]);
                setSelectedNodeIds(new Set([childId]));
                setDialogNodeId(childId);
            } catch (error) {
                message.error(error instanceof Error ? error.message : "图片放大失败");
            } finally {
                hideLoading();
            }
        },
        [message],
    );

    const generateAngleNode = useCallback(
        async (node: CanvasNodeData, params: CanvasImageAngleParams) => {
            if (!node.metadata?.content) return;
            const generationConfig = { ...buildCanvasGenerationConfig(effectiveConfig, { ...node, metadata: { ...node.metadata, creationSource: "manual" } }, "image"), count: "1" };
            if (!isAiConfigReady(generationConfig, generationConfig.model)) {
                openConfigDialog(true);
                return;
            }
            const childId = nanoid();
            const imageConfig = NODE_DEFAULT_SIZE[CanvasNodeType.Image];
            const title = buildAngleLabel(params);
            const prompt = buildAnglePrompt(params);
            const referenceImages = [{ id: node.id, name: `image-${node.id}.png`, type: node.metadata.mimeType || "image/png", dataUrl: node.metadata.content, storageKey: node.metadata.storageKey }];
            const generationMetadata = buildImageGenerationMetadata("edit", generationConfig, 1, referenceImages);
            const clientTaskId = `client_image_task_${nanoid()}`;
            const startedAt = Date.now();
            setAngleNodeId(null);
            const runningRequest = Symbol();
            runningRequestRef.current = runningRequest;
            setRunningNodeId(childId);
            setNodes((prev) => [
                ...prev,
                {
                    id: childId,
                    type: CanvasNodeType.Image,
                    title,
                    position: { x: node.position.x + node.width + 96, y: node.position.y },
                    width: imageConfig.width,
                    height: imageConfig.height,
                    metadata: { prompt, status: NODE_STATUS_LOADING, clientTaskId, imageTaskId: clientTaskId, startedAt, progress: 0, ...generationMetadata },
                },
            ]);
            setConnections((prev) => [...prev, { id: nanoid(), fromNodeId: node.id, toNodeId: childId }]);
            setSelectedNodeIds(new Set([childId]));
            setDialogNodeId(childId);
            try {
                const task = await submitNodeTask(childId, clientTaskId, (signal, onServerTask) => createCanvasImageTask(generationConfig, prompt, referenceImages, { signal, onServerTask, nodeId: childId, sourceId: projectId, clientTaskId }));
                if (!isNodeTaskActive(childId, clientTaskId)) return;
                setNodes((prev) => applyCanvasImageTaskUpdate(prev, childId, task, startedAt, { width: imageConfig.width, height: imageConfig.height }, clientTaskId));
                setConnections((prev) => (isNodeTaskActive(childId, clientTaskId) ? applyCanvasImageTaskConnections(prev, childId, task) : prev));
            } catch (error) {
                if (!isNodeTaskActive(childId, clientTaskId)) return;
                const errorDetails = error instanceof Error ? error.message : "生成失败";
                setNodes((prev) => prev.map((item) => (item.id === childId ? { ...item, metadata: { ...item.metadata, status: NODE_STATUS_ERROR, errorDetails } } : item)));
            } finally {
                if (runningRequestRef.current === runningRequest) setRunningNodeId(null);
            }
        },
        [effectiveConfig, message, openConfigDialog, projectId, isNodeTaskActive, submitNodeTask],
    );

    const handleFontSizeChange = useCallback((nodeId: string, fontSize: number) => {
        setNodes((prev) => prev.map((node) => (node.id === nodeId ? { ...node, metadata: { ...node.metadata, fontSize } } : node)));
    }, []);

    const handleUploadRequest = useCallback((nodeId?: string, position?: Position) => {
        uploadTargetRef.current = { nodeId, position };
        imageInputRef.current?.click();
    }, []);

    const handleImageInputChange = useCallback(
        async (event: ReactChangeEvent<HTMLInputElement>) => {
            const files = collectCanvasMediaFiles(Array.from(event.target.files || []));
            const file = files[0];
            const target = uploadTargetRef.current;
            if (!file || (!file.type.startsWith("image/") && !file.type.startsWith("video/") && !isAudioFile(file))) return;
            const targetNode = target?.nodeId ? nodesRef.current.find((node) => node.id === target.nodeId) : null;
            if (isPanoramaNodeType(targetNode?.type) && !file.type.startsWith("image/")) {
                message.warning("全景图节点仅支持上传图片作为参考");
                uploadTargetRef.current = null;
                event.target.value = "";
                return;
            }

            if (target?.nodeId) {
                const hideLoading = message.loading(isAudioFile(file) ? "正在上传音频..." : file.type.startsWith("video/") ? "正在上传视频..." : "正在上传图片...", 0);
                try {
                    if (isAudioFile(file)) {
                        const audio = await uploadMediaFile(file, "audio");
                        const spec = NODE_DEFAULT_SIZE[CanvasNodeType.Audio];
                        setNodes((prev) =>
                            prev.map((node) =>
                                node.id === target.nodeId
                                    ? {
                                          ...node,
                                          type: CanvasNodeType.Audio,
                                          title: file.name,
                                          position: { x: node.position.x + node.width / 2 - spec.width / 2, y: node.position.y + node.height / 2 - spec.height / 2 },
                                          width: spec.width,
                                          height: spec.height,
                                          metadata: { ...node.metadata, ...audioMetadata(audio), assetOrigin: "uploaded", assetUploadKey: audio.storageKey || audio.url, errorDetails: undefined },
                                      }
                                    : node,
                            ),
                        );
                        setSelectedNodeIds(new Set([target.nodeId]));
                        setSelectedConnectionId(null);
                    } else if (file.type.startsWith("video/")) {
                        const video = await uploadMediaFile(file, "video");
                        const nextSize = fitNodeSize(video.width || 1280, video.height || 720, VIDEO_NODE_MAX_WIDTH, VIDEO_NODE_MAX_HEIGHT);
                        setNodes((prev) =>
                            prev.map((node) =>
                                node.id === target.nodeId
                                    ? {
                                          ...node,
                                          type: CanvasNodeType.Video,
                                          title: file.name,
                                          position: { x: node.position.x + node.width / 2 - nextSize.width / 2, y: node.position.y + node.height / 2 - nextSize.height / 2 },
                                          width: nextSize.width,
                                          height: nextSize.height,
                                          metadata: { ...node.metadata, ...videoMetadata(video), assetOrigin: "uploaded", assetUploadKey: video.storageKey || video.url, errorDetails: undefined },
                                      }
                                    : node,
                            ),
                        );
                        setSelectedNodeIds(new Set([target.nodeId]));
                        setSelectedConnectionId(null);
                        setDialogNodeId(target.nodeId);
                    } else {
                        const image = await uploadImage(file);
                        const size = fitNodeSize(image.width, image.height);
                        setNodes((prev) =>
                            prev.map((node) => {
                                if (node.id !== target.nodeId) return node;
                                const isPanorama = isPanoramaNodeType(node.type);
                                const nextSize = isPanorama ? PANORAMA_NODE_SIZE : size;
                                return {
                                    ...node,
                                    type: isPanorama ? CanvasNodeType.Panorama : CanvasNodeType.Image,
                                    title: isPanorama ? node.title : file.name,
                                    position: isPanorama ? { x: node.position.x + node.width / 2 - nextSize.width / 2, y: node.position.y + node.height / 2 - nextSize.height / 2 } : node.position,
                                    width: nextSize.width,
                                    height: nextSize.height,
                                    metadata: {
                                        ...node.metadata,
                                        ...imageMetadata(image),
                                        assetOrigin: "uploaded",
                                        assetUploadKey: image.storageKey || image.url,
                                        errorDetails: undefined,
                                        freeResize: false,
                                        isBatchRoot: undefined,
                                        batchRootId: undefined,
                                        batchChildIds: undefined,
                                        batchUsesReferenceImages: undefined,
                                        generationType: undefined,
                                        model: isPanorama ? node.metadata?.model : undefined,
                                        size: isPanorama ? PANORAMA_IMAGE_SIZE : undefined,
                                        quality: isPanorama ? node.metadata?.quality : undefined,
                                        count: isPanorama ? node.metadata?.count : undefined,
                                        references: undefined,
                                        primaryImageId: undefined,
                                        imageBatchExpanded: undefined,
                                        imageTaskId: undefined,
                                        imageTaskResultId: undefined,
                                        panoramaSourcePrompt: isPanorama ? node.metadata?.panoramaSourcePrompt : undefined,
                                        panoramaFinalPrompt: undefined,
                                        panoramaProjection: undefined,
                                    },
                                };
                            }),
                        );
                        setSelectedNodeIds(new Set([target.nodeId]));
                        setSelectedConnectionId(null);
                        setDialogNodeId(target.nodeId);
                    }
                } catch (error) {
                    console.error("Upload node file failed:", error);
                    message.error("上传失败");
                } finally {
                    hideLoading();
                }
            } else {
                const position = target?.position || screenToCanvas((containerRef.current?.getBoundingClientRect().left || 0) + size.width / 2, (containerRef.current?.getBoundingClientRect().top || 0) + size.height / 2);
                if (files.length > 1) {
                    await createDroppedMediaNodes(files, position);
                } else {
                    void (isAudioFile(file) ? createAudioFileNode(file, position) : file.type.startsWith("video/") ? createVideoFileNode(file, position) : createImageFileNode(file, position, true));
                }
            }

            uploadTargetRef.current = null;
            event.target.value = "";
        },
        [createAudioFileNode, createDroppedMediaNodes, createImageFileNode, createVideoFileNode, screenToCanvas, size.height, size.width],
    );

    async function insertAssetAt(payload: InsertAssetPayload, position?: Position, nodeId?: string) {
        const center = position || screenToCanvas((containerRef.current?.getBoundingClientRect().left || 0) + size.width / 2, (containerRef.current?.getBoundingClientRect().top || 0) + size.height / 2);
        if (payload.kind === "text") {
            const id = nodeId || "text-" + nanoid();
            createNode(CanvasNodeType.Text, position, payload.content, id);
            setNodes((previous) => previous.map((node) => node.id === id ? { ...node, title: payload.title, metadata: { ...node.metadata, assetId: payload.assetId, assetOrigin: "saved" } } : node));
            return;
        }
        if (payload.kind === "video") {
            const spec = NODE_DEFAULT_SIZE[CanvasNodeType.Video];
            const id = nodeId || `video-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
            const nextSize = fitNodeSize(payload.width || spec.width, payload.height || spec.height, VIDEO_NODE_MAX_WIDTH, VIDEO_NODE_MAX_HEIGHT);
            setNodes((prev) => [
                ...prev,
                {
                    id,
                    type: CanvasNodeType.Video,
                    title: payload.title,
                    position: { x: center.x - nextSize.width / 2, y: center.y - nextSize.height / 2 },
                    width: nextSize.width,
                    height: nextSize.height,
                    metadata: {
                        assetId: payload.assetId,
                        assetOrigin: "saved",
                        content: payload.url,
                        storageKey: payload.storageKey,
                        status: NODE_STATUS_SUCCESS,
                        naturalWidth: payload.width,
                        naturalHeight: payload.height,
                        bytes: payload.bytes,
                        mimeType: payload.mimeType || "video/mp4",
                        mediaDurationMs: payload.durationMs,
                    },
                },
            ]);
            setSelectedNodeIds(new Set([id]));
            setSelectedConnectionId(null);
            return;
        }
        if (payload.kind === "audio") {
            const spec = NODE_DEFAULT_SIZE[CanvasNodeType.Audio];
            const id = nodeId || `audio-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
            setNodes((prev) => [
                ...prev,
                {
                    id,
                    type: CanvasNodeType.Audio,
                    title: payload.title,
                    position: { x: center.x - spec.width / 2, y: center.y - spec.height / 2 },
                    width: spec.width,
                    height: spec.height,
                    metadata: { assetId: payload.assetId, assetOrigin: "saved", content: payload.url, storageKey: payload.storageKey, status: NODE_STATUS_SUCCESS, bytes: payload.bytes, mimeType: payload.mimeType || "audio/mpeg", mediaDurationMs: payload.durationMs },
                },
            ]);
            setSelectedNodeIds(new Set([id]));
            setSelectedConnectionId(null);
            return;
        }
        const id = nodeId || "image-" + nanoid();
        await insertAssistantImage({ id, prompt: payload.title, dataUrl: payload.dataUrl, storageKey: payload.storageKey, source: payload.source }, position, id);
        setNodes((previous) => previous.map((node) => node.id === id ? { ...node, title: payload.title, metadata: { ...node.metadata, assetId: payload.assetId, assetOrigin: "saved" } } : node));
    }

    const handleDrop = useCallback(
        (event: ReactDragEvent<HTMLDivElement>) => {
            event.preventDefault();
            const payload = draggedAssetPayloadRef.current;
            if (event.dataTransfer.getData(CANVAS_ASSET_DRAG_TYPE) && payload) {
                void insertAssetAt(payload, screenToCanvas(event.clientX, event.clientY)).catch((error) => {
                    message.error(error instanceof Error ? error.message : "素材插入失败，请重试");
                });
                return;
            }
            const files = collectCanvasMediaFiles(event.dataTransfer.files);
            if (!files.length) return;
            const pos = screenToCanvas(event.clientX, event.clientY);
            if (files.length > 1) {
                void createDroppedMediaNodes(files, pos);
                return;
            }
            const file = files[0];
            void (isAudioFile(file) ? createAudioFileNode(file, pos) : file.type.startsWith("video/") ? createVideoFileNode(file, pos) : createImageFileNode(file, pos, true));
        },
        [createAudioFileNode, createDroppedMediaNodes, createImageFileNode, createVideoFileNode, insertAssetAt, message, screenToCanvas],
    );

    const pasteAssistantImage = useCallback(
        (file: File) => {
            const position = screenToCanvas((containerRef.current?.getBoundingClientRect().left || 0) + size.width / 2, (containerRef.current?.getBoundingClientRect().top || 0) + size.height / 2);
            void createImageFileNode(file, position);
            message.success("已从剪切板添加图片");
        },
        [createImageFileNode, message, screenToCanvas, size.height, size.width],
    );

    const handleAssistantSessionsChange = useCallback((sessions: CanvasAssistantSession[], activeId: string | null) => {
        setChatSessions(sessions);
        setActiveChatId(activeId);
    }, []);

    const handleAgentConfigChange = useCallback(
        (patch: Partial<CanvasAgentConfig>) => {
            if (typeof patch.autoGenerateMedia === "boolean" && agentPreferenceUserId) {
                useAgentPreferencesStore.getState().setAutoGenerate(agentPreferenceUserId, patch.autoGenerateMedia);
            }
            setAgentConfig((current) => ({ ...(current || resolvedAgentConfig), ...patch }));
        },
        [resolvedAgentConfig, agentPreferenceUserId],
    );

    const startTitleEditing = useCallback(() => {
        setTitleDraft(currentProject?.title || "未命名画布");
        setTitleEditing(true);
    }, [currentProject?.title]);

    const finishTitleEditing = useCallback(() => {
        const nextTitle = titleDraft.trim();
        if (nextTitle) renameProject(projectId, nextTitle);
        setTitleEditing(false);
    }, [projectId, renameProject, titleDraft]);

    const saveCurrentCanvas = useCallback(
        async (asNew = false) => {
            const store = useCanvasStore.getState();
            if (titleEditing) finishTitleEditing();
            store.updateProject(projectId, { nodes: nodesRef.current, connections: connectionsRef.current, chatSessions, activeChatId, agentConfig, backgroundMode, showImageInfo, viewport: viewportRef.current, sidePanel, agentPanel });
            let id = projectId;
            const accountToken = useUserStore.getState().token;
            try {
            if (asNew) {
                setCopyingCanvas(true);
                const project = store.openProject(projectId);
                if (!project) return;
                // Repeated retries of the same content reuse one pending copy.
                id = await store.copyProject(projectId);
            }
                if (!asNew) await useCanvasStore.getState().saveProject(id);
                if (!editorAliveRef.current || useUserStore.getState().token !== accountToken) return;
                message.success(useCanvasStore.getState().dirtyProjectIds[id] ? "点击时的画布已保存，后续修改仍未保存" : "画布已保存到当前账号的服务器数据库");
                if (asNew) router.push("/canvas/" + id);
            } catch (error) {
                if (!editorAliveRef.current || useUserStore.getState().token !== accountToken) return;
                message.error(error instanceof Error ? error.message : "保存失败，本机草稿保留");
            } finally { if (asNew) setCopyingCanvas(false); }
        },
        [activeChatId, agentConfig, agentPanel, backgroundMode, chatSessions, finishTitleEditing, message, projectId, router, showImageInfo, sidePanel, titleEditing],
    );

    const continueCanvasWork = async (input: CanvasContinuationRequest) => {
        const accountToken = useUserStore.getState().token;
        const store = useCanvasStore.getState();
        if (input.agentRequestId) {
            const previous = store.projects.find(project => project.chatSessions.some(session =>
                !!session.continuation?.requestId && session.continuation?.sourceCanvasId === projectId && session.continuation?.sourceSessionId === input.session.id));
            if (previous) {
                await store.saveProject(previous.id);
                const session = previous.chatSessions.find(session => session.continuation?.sourceCanvasId === projectId && session.continuation?.sourceSessionId === input.session.id)!;
                return { canvasId: previous.id, sessionId: session.id, prompt: "", inheritedCount: session.continuation!.nodeIds.length - 1 };
            }
        }
        const documentNodes = input.documentNodes.filter(n => input.nodeIds.includes(n.id) && !nodesRef.current.some(old => old.id === n.id));
        if (!input.goal.trim() || !input.nodeIds.length) throw new Error("请填写续做目标并选择素材");
        // Persist the source before opening any new workspace; never clear old content.
        const originalPatch = { nodes: nodesRef.current, connections: connectionsRef.current, chatSessions, activeChatId, agentConfig, backgroundMode, showImageInfo, viewport: viewportRef.current, sidePanel, agentPanel };
        store.updateProject(projectId, originalPatch);
        await store.saveProject(projectId);
        if (!editorAliveRef.current || useUserStore.getState().token !== accountToken) throw new Error("页面或账号已变化，原画布已保留");
        const latestNodes = [...nodesRef.current, ...documentNodes];
        const result = buildCanvasContinuation({ ...input, nodes: latestNodes, connections: connectionsRef.current, rootNodeIds: input.nodeIds,
            sourceCanvasId: projectId, sourceTitle: currentProject?.title || "未命名画布", id: nanoid });
        if (input.newCanvas) {
            const source = store.openProject(projectId);
            if (!source) throw new Error("找不到原画布");
            const id = store.importProject({ ...source, title: input.title?.trim() || source.title + "（续做）", createdAt: new Date().toISOString(),
                nodes: result.nodes, connections: result.connections, chatSessions: [result.session], activeChatId: result.session.id,
                viewport: { x: 60, y: 60, k: 0.6 }, agentPanel: { ...agentPanel, open: true } });
            try { await useCanvasStore.getState().saveProject(id); }
            catch { throw new Error("续做画布已保留为本机草稿，但服务器保存失败；可从画布列表打开重试，原画布不受影响。"); }
            if (!editorAliveRef.current || useUserStore.getState().token !== accountToken) return;
            if (input.agentRequestId) return { canvasId: id, sessionId: result.session.id, prompt: result.prompt, inheritedCount: result.inheritedCount, sourceCount: result.sourceCount, leftBehindCount: result.leftBehindCount };
            router.push("/canvas/" + id);
            return;
        }
        const nextNodes = [...latestNodes, result.handoffNode];
        const nextSessions = [result.session, ...chatSessions];
        store.updateProject(projectId, { nodes: nextNodes, chatSessions: nextSessions, activeChatId: result.session.id, agentPanel: { ...agentPanel, open: true } });
        nodesRef.current = nextNodes; setNodes(nextNodes); setChatSessions(nextSessions); setActiveChatId(result.session.id);
        try { await useCanvasStore.getState().saveProject(projectId); }
        catch { message.warning("续做已在本机保留，服务器保存失败，请稍后保存画布"); }
        return { sessionId: result.session.id, prompt: result.prompt, inheritedCount: result.inheritedCount, sourceCount: result.sourceCount, leftBehindCount: result.leftBehindCount };
    };

    const claimAgentContinuation = async (sessionId: string, requestId: string) => {
        const store = useCanvasStore.getState();
        const project = store.openProject(projectId);
        const source = project?.chatSessions.find(session => session.id === sessionId);
        if (!project || source?.continuation?.requestId !== requestId || source.continuation.autoStart !== "pending") return false;
        const nextSessions = project.chatSessions.map(session => session.id !== sessionId ? session : {
            ...session, continuation: { ...session.continuation!, autoStart: "started" as const },
        });
        const token = useUserStore.getState().token;
        store.updateProject(projectId, { chatSessions: nextSessions });
        try {
            await store.saveProject(projectId);
            // An earlier in-flight save may have owned the first request.
            if (useCanvasStore.getState().dirtyProjectIds[projectId]) await useCanvasStore.getState().saveProject(projectId);
        } catch (error) {
            if (useUserStore.getState().token === token) { store.updateProject(projectId, { chatSessions: project.chatSessions }); setChatSessions(project.chatSessions); }
            throw error;
        }
        if (!editorAliveRef.current || useUserStore.getState().token !== token) return false;
        setChatSessions(nextSessions);
        return true;
    };
    const cancelAgentContinuation = async (id: string) => {
        const store = useCanvasStore.getState();
        const project = store.openProject(id);
        if (!project) return;
        store.updateProject(id, { chatSessions: project.chatSessions.map(session => session.continuation?.autoStart === "pending" ? {
            ...session, continuation: { ...session.continuation, autoStart: "started" as const },
        } : session) });
        await store.saveProject(id);
        if (useCanvasStore.getState().dirtyProjectIds[id]) await useCanvasStore.getState().saveProject(id);
    };
    const openAgentContinuation = async (id: string, sessions: CanvasAssistantSession[]) => {
        const store = useCanvasStore.getState();
        const token = useUserStore.getState().token;
        store.updateProject(projectId, { nodes: nodesRef.current, connections: connectionsRef.current, chatSessions: sessions, activeChatId });
        await store.saveProject(projectId);
        if (useCanvasStore.getState().dirtyProjectIds[projectId]) await useCanvasStore.getState().saveProject(projectId);
        if (editorAliveRef.current && useUserStore.getState().token === token) router.push("/canvas/" + id);
    };

    const compareServerCanvas = useCallback(async () => {
        setReadingServer(true);
        try {
            setServerSnapshot(await useCanvasStore.getState().readServerProject(projectId));
        } catch (error) {
            message.error(error instanceof Error ? error.message : "读取服务器版本失败");
        } finally {
            setReadingServer(false);
        }
    }, [message, projectId]);

    useEffect(() => {
        const save = (event: KeyboardEvent) => {
            if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === "s") {
                event.preventDefault();
                if (!saving && projectLoaded && canEditCanvas(projectId)) void saveCurrentCanvas();
            }
        };
        window.addEventListener("keydown", save);
        return () => window.removeEventListener("keydown", save);
    }, [projectLoaded, saveCurrentCanvas, saving]);

    useEffect(() => {
        if (!dirty) return;
        const warn = (event: BeforeUnloadEvent) => {
            event.preventDefault();
            event.returnValue = "";
        };
        window.addEventListener("beforeunload", warn);
        return () => window.removeEventListener("beforeunload", warn);
    }, [dirty]);

    const openCanvasContextMenu = useCallback(
        (event: ReactMouseEvent) => {
            const target = event.target instanceof Element ? event.target : null;
            if (target?.closest("[data-node-id],[data-connection-id],[data-canvas-no-zoom],[data-connection-create-menu]")) return;
            event.preventDefault();
            if (referencePickerNodeId) return;
            setNodeCreatePosition(null);
            setContextMenu({ type: "canvas", x: event.clientX, y: event.clientY });
        },
        [referencePickerNodeId],
    );

    const handlePrepareVideoPrompt = async (nodeId: string, prompt: string, optimize = false) => {
        const sourceNode = nodesRef.current.find((node) => node.id === nodeId);
        const ref = sourceNode?.metadata?.workflowRef;
        if (!sourceNode || !ref || !h3WorkflowNumber(ref)) throw new Error("当前仅支持 H3 部署工作流整理");
        const token = useUserStore.getState().token;
        const config = buildCanvasGenerationConfig(effectiveConfig, sourceNode, "video");
        const previewInputs = () => {
            const current = nodesRef.current.find((node) => node.id === nodeId);
            return JSON.stringify({ metadata: current?.metadata, references: buildNodeMentionReferences(current || sourceNode, nodesRef.current, connectionsRef.current), config: buildCanvasGenerationConfig(effectiveConfig, current, "video") });
        };
        const previewSnapshot = previewInputs();
        const context = await hydrateNodeGenerationContext(buildNodeGenerationContext(nodeId, nodesRef.current, connectionsRef.current, prompt));
        const images = [context.firstFrame, ...context.referenceImages, context.lastFrame].filter((item): item is ReferenceImage => Boolean(item));
        if (h3WorkflowNumber(ref) === 1 && config.h3Workflow && (context.firstFrame || context.lastFrame))
            config.h3Workflow = { ...config.h3Workflow, keyframeRole: !context.firstFrame && context.lastFrame && !context.referenceImages.length ? "last" : "first" };
        const task = await submitCanvasWorkflowTask(
            ref,
            config,
            "video",
            applyCameraPrompt(context.prompt.trim(), sourceNode.metadata?.cameraControl),
            images,
            context.referenceVideos,
            context.referenceAudios,
            nodeId,
            projectId,
            "",
            undefined,
            undefined,
            sourceNode.metadata?.h3SourceVideo,
            {
                metadata: sourceNode.metadata,
                references: buildNodeMentionReferences(sourceNode, nodesRef.current, connectionsRef.current),
                prepareOnly: true,
                optimize,
            },
        );
        if (!task.videoPrompt) throw new Error("当前模型未返回整理结果");
        if (useUserStore.getState().token !== token) throw new Error("登录状态已变化");
        if (previewInputs() !== previewSnapshot) throw new Error("文本来源、引用或参数已修改，请重新整理预览");
        return task.videoPrompt;
    };

    const handleGenerateNode = useCallback(
        async (nodeId: string, mode: CanvasNodeGenerationMode, prompt: string) => {
            try { await ensureCanvasEditorReady(projectId); }
            catch (error) {
                const reason = error instanceof Error && error.message ? error.message : "画布权限暂未恢复";
                message.warning(reason);
                return { blocked: true as const, code: "canvas_access_not_ready", stage: "canvas_access", message: reason };
            }
            if (!canEditCanvas(projectId)) {
                const reason = "当前画布只读，未提交新任务；本机草稿保留";
                message.warning(reason);
                return { blocked: true as const, code: "canvas_read_only", stage: "canvas_access", message: reason };
            }
            const sourceNode = nodesRef.current.find((node) => node.id === nodeId);
            const generationConfig = buildCanvasGenerationConfig(effectiveConfig, sourceNode, mode);
            const workflowRef = mode === "text" ? undefined : sourceNode?.metadata?.workflowRef;
            if (!sourceNode) {
                const reason = "找不到生成节点 " + nodeId;
                message.warning(reason);
                return { blocked: true as const, code: "node_not_found", stage: "node_sync", message: reason };
            }
            if (workflowRef && !useUserStore.getState().token) {
                const reason = "工作流生成需要先登录，任务尚未提交";
                message.error(reason);
                return { blocked: true as const, code: "authentication_required", stage: "authentication", message: reason };
            }
            if (!workflowRef && !isAiConfigReady(generationConfig, generationConfig.model)) {
                openConfigDialog(true);
                const reason = modelConfigurationIssue(generationConfig, generationConfig.model);
                message.warning(reason);
                return { blocked: true as const, code: "model_configuration_incomplete", stage: "model_configuration", message: reason };
            }

            const runningRequest = Symbol();
            runningRequestRef.current = runningRequest;
            setRunningNodeId(nodeId);
            const sourceTextContent = sourceNode?.type === CanvasNodeType.Text ? sourceNode.metadata?.content?.trim() || "" : "";
            const editingTextNode = mode === "text" && Boolean(sourceTextContent);
            let generationContext: NodeGenerationContext;
            try {
                generationContext = await hydrateNodeGenerationContext(
                    buildNodeGenerationContext(nodeId, nodesRef.current, connectionsRef.current, editingTextNode ? `请根据要求修改以下文本。\n\n原文：\n${sourceTextContent}\n\n修改要求：\n${prompt}` : prompt, mode),
                );
            } catch (error) {
                if (runningRequestRef.current === runningRequest) setRunningNodeId(null);
                const referenceNodeId = error instanceof MissingCanvasReferenceError ? error.nodeId : undefined;
                const reason = (referenceNodeId ? "参考节点 " + referenceNodeId + "，" : "") + (error instanceof Error && error.message ? error.message : "参考素材准备失败");
                if (!reportMissingReference(error)) message.error(reason);
                return { blocked: true as const, code: "reference_preparation_failed", stage: "reference_preparation", message: reason, referenceNodeId };
            }
            const effectivePrompt = generationContext.prompt.trim();
            const requestPrompt = mode === "video" || (mode === "image" && !isPanoramaNodeType(sourceNode?.type)) ? applyCameraPrompt(effectivePrompt, sourceNode?.metadata?.cameraControl) : effectivePrompt;
            if (mode === "video" && h3WorkflowNumber(workflowRef) === 2 && !sourceNode?.metadata?.h3SourceVideo) {
                if (runningRequestRef.current === runningRequest) setRunningNodeId(null);
                const reason = "当前 H3 工作流需要来源视频，但节点没有关联来源视频；任务尚未提交";
                message.error(reason);
                return { blocked: true as const, code: "source_video_required", stage: "input_validation", message: reason };
            }
            const markSourceStatus = !isCanvasImageNodeType(sourceNode?.type) && !editingTextNode && !(sourceNode?.type === CanvasNodeType.Video && sourceNode.metadata?.content);
            const statusPrompt = sourceNode?.type === CanvasNodeType.Config ? effectivePrompt : prompt;
            if (!effectivePrompt && (mode === "text" || (mode === "audio" && !workflowRef))) {
                if (runningRequestRef.current === runningRequest) setRunningNodeId(null);
                const reason = "提示词为空，任务尚未提交";
                message.warning(reason);
                return { blocked: true as const, code: "prompt_required", stage: "input_validation", message: reason };
            }
            let pendingChildIds: string[] = [];
            const failures: Array<ReturnType<typeof generationFailure> & { targetNodeId: string }> = [];
            const recordImageFailure = (targetNodeId: string, task: CanvasImageTask) => {
                const detail = presentGenerationError(task.error?.message);
                failures.push({ blocked: true, targetNodeId, stage: "task_result", code: detail.code, message: detail.message, submitted: true });
                setNodes(prev => prev.map(node => node.id === targetNodeId
                    ? { ...node, metadata: { ...node.metadata, status: NODE_STATUS_ERROR, errorDetails: detail.message, imageTaskId: task.id } }
                    : node));
                return false;
            };
            let submittedTask: { nodeId: string; id: string } | undefined;
            const generationStartedAt = Date.now();
            if (markSourceStatus)
                setNodes((prev) =>
                    prev.map((node) => (node.id === nodeId ? { ...node, metadata: { ...node.metadata, prompt: statusPrompt, status: NODE_STATUS_LOADING, startedAt: generationStartedAt, durationMs: undefined, errorDetails: undefined } } : node)),
                );

            try {
                if (mode === "image" && isPanoramaNodeType(sourceNode?.type)) {
                    const panoramaSourcePrompt = prompt.trim();
                    const sourceReference: ReferenceImage[] = sourceNode?.metadata?.content
                        ? [{ id: sourceNode.id, name: `image-${sourceNode.id}.png`, type: sourceNode.metadata.mimeType || "image/png", dataUrl: sourceNode.metadata.content, storageKey: sourceNode.metadata.storageKey }]
                        : [];
                    const referenceImages = [...generationContext.referenceImages, ...sourceReference];
                    const panoramaPrompt = buildPanoramaPrompt(effectivePrompt, referenceImages.length > 0);
                    const panoramaGenerationConfig = { ...generationConfig, size: PANORAMA_IMAGE_SIZE };
                    const count = getGenerationCount(panoramaGenerationConfig.count);
                    const isEmptyPanoramaNode = !sourceNode?.metadata?.content;
                    const panoramaNodeConfig = NODE_DEFAULT_SIZE[CanvasNodeType.Panorama];
                    const parentPosition = sourceNode?.position || { x: 0, y: 0 };
                    const gap = 96;
                    const rowGap = 36;
                    const rootId = isEmptyPanoramaNode ? nodeId : nanoid();
                    const childIds = count > 1 ? Array.from({ length: count }, () => nanoid()) : [];
                    const targetIds = count > 1 ? childIds : [rootId];
                    const targetTaskIds = Object.fromEntries(targetIds.map((id) => [id, "client_image_task_" + nanoid()]));
                    const primaryTargetId = targetIds[0];
                    pendingChildIds = isEmptyPanoramaNode ? childIds : [rootId, ...childIds];
                    const rootNode: CanvasNodeData = {
                        id: rootId,
                        type: CanvasNodeType.Panorama,
                        title: sourceNode?.title || "全景图",
                        position: {
                            x: isEmptyPanoramaNode ? parentPosition.x : parentPosition.x + panoramaNodeConfig.width + gap,
                            y: parentPosition.y + panoramaNodeConfig.height / 2 - panoramaNodeConfig.height / 2,
                        },
                        width: isEmptyPanoramaNode ? sourceNode?.width || panoramaNodeConfig.width : panoramaNodeConfig.width,
                        height: isEmptyPanoramaNode ? sourceNode?.height || panoramaNodeConfig.height : panoramaNodeConfig.height,
                        metadata: {
                            ...buildImageGenerationMetadata(referenceImages.length ? "edit" : "generation", panoramaGenerationConfig, count, referenceImages),
                            workflowRef,
                            prompt: panoramaSourcePrompt,
                            panoramaSourcePrompt,
                            panoramaFinalPrompt: panoramaPrompt,
                            panoramaProjection: undefined,
                            status: NODE_STATUS_LOADING,
                            startedAt: generationStartedAt,
                            progress: 0,
                            clientTaskId: count > 1 ? undefined : targetTaskIds[rootId],
                            imageTaskId: workflowRef && count > 1 ? undefined : primaryTargetId ? targetTaskIds[primaryTargetId] : undefined,
                            primaryImageId: count > 1 ? primaryTargetId : undefined,
                            isBatchRoot: count > 1,
                            batchChildIds: count > 1 ? childIds : undefined,
                            batchUsesReferenceImages: referenceImages.length > 0,
                            imageBatchExpanded: count > 1 ? true : undefined,
                        },
                    };
                    const childNodes: CanvasNodeData[] = childIds.map((id, index) => ({
                        id,
                        type: CanvasNodeType.Panorama,
                        title: sourceNode?.title || "全景图",
                        position: {
                            x: rootNode.position.x + rootNode.width + 120 + (index % 2) * (panoramaNodeConfig.width + 36),
                            y: rootNode.position.y + Math.floor(index / 2) * (panoramaNodeConfig.height + rowGap),
                        },
                        width: panoramaNodeConfig.width,
                        height: panoramaNodeConfig.height,
                        metadata: {
                            ...buildImageGenerationMetadata(referenceImages.length ? "edit" : "generation", panoramaGenerationConfig, count, referenceImages),
                            workflowRef,
                            prompt: panoramaSourcePrompt,
                            panoramaSourcePrompt,
                            panoramaFinalPrompt: panoramaPrompt,
                            panoramaProjection: undefined,
                            status: NODE_STATUS_LOADING,
                            startedAt: generationStartedAt,
                            progress: 0,
                            clientTaskId: targetTaskIds[id],
                            imageTaskId: targetTaskIds[id],
                            batchRootId: count > 1 ? rootId : undefined,
                        },
                    }));
                    const batchConnections = [...(isEmptyPanoramaNode ? [] : [{ id: nanoid(), fromNodeId: nodeId, toNodeId: rootId }]), ...childIds.map((childId) => ({ id: nanoid(), fromNodeId: rootId, toNodeId: childId }))];

                    setNodes((prev) => [
                        ...prev.map((node) =>
                            node.id === nodeId
                                ? isEmptyPanoramaNode
                                    ? {
                                          ...node,
                                          position: rootNode.position,
                                          width: rootNode.width,
                                          height: rootNode.height,
                                          title: rootNode.title,
                                          metadata: { ...node.metadata, ...rootNode.metadata, errorDetails: undefined },
                                      }
                                    : { ...node, metadata: { ...node.metadata, status: NODE_STATUS_SUCCESS, errorDetails: undefined } }
                                : node,
                        ),
                        ...(isEmptyPanoramaNode ? [] : [rootNode]),
                        ...childNodes,
                    ]);
                    setConnections((prev) => [...prev, ...batchConnections]);
                    setSelectedNodeIds(new Set([nodeId]));
                    setSelectedConnectionId(null);
                    setDialogNodeId(nodeId);

                    const taskResults = await Promise.all(
                        targetIds.map(async (targetId) => {
                            try {
                                const task = await submitNodeTask(targetId, targetTaskIds[targetId], async (signal, onServerTask) =>
                                    workflowRef
                                        ? await workflowImageTask(
                                              await submitCanvasWorkflowTask(workflowRef, panoramaGenerationConfig, "image", panoramaPrompt, referenceImages, [], [], targetId, projectId, targetTaskIds[targetId], () => onServerTask("workflow"), signal),
                                          )
                                        : await createCanvasImageTask({ ...panoramaGenerationConfig, count: "1", quality: panoramaGenerationConfig.quality === "auto" ? "medium" : panoramaGenerationConfig.quality }, panoramaPrompt, referenceImages, {
                                              signal,
                                              onServerTask,
                                              nodeId: targetId,
                                              sourceId: projectId,
                                              clientTaskId: targetTaskIds[targetId],
                                          }),
                                );
                                if (!isNodeTaskActive(targetId, targetTaskIds[targetId])) return true;
                                if (canvasTaskFailed(task.status) || (canvasTaskCompleted(task.status) && !task.image_url && !task.url)) return recordImageFailure(targetId, task);
                                if (task.image_url || task.url) {
                                    setNodes((prev) => {
                                        if (!isNodeTaskActive(targetId, targetTaskIds[targetId])) return prev;
                                        const root = prev.find((node) => node.id === rootId);
                                        let next = applyCanvasImageTaskUpdate(prev, targetId, task, generationStartedAt, { width: panoramaNodeConfig.width, height: panoramaNodeConfig.height }, targetTaskIds[targetId]);
                                        if (task.source !== "workflow" && targetId !== rootId && root?.metadata?.primaryImageId === targetId) {
                                            next = applyCanvasImageTaskUpdate(next, rootId, task, generationStartedAt, { width: panoramaNodeConfig.width, height: panoramaNodeConfig.height });
                                        }
                                        return next;
                                    });
                                    if (task.source === "workflow") setConnections((prev) => (isNodeTaskActive(targetId, targetTaskIds[targetId]) ? applyCanvasImageTaskConnections(prev, targetId, task, count > 1 ? rootId : undefined) : prev));
                                    return true;
                                }
                                setNodes((prev) => {
                                    if (!isNodeTaskActive(targetId, targetTaskIds[targetId])) return prev;
                                    const root = prev.find((node) => node.id === rootId);
                                    return prev.map((node) => {
                                        if (node.id !== targetId && node.id !== rootId) return node;
                                        if (node.id === rootId && (targetId === rootId || !root?.metadata?.primaryImageId)) {
                                            return {
                                                ...node,
                                                metadata: {
                                                    ...node.metadata,
                                                    status: NODE_STATUS_LOADING,
                                                    imageTaskId: task.id,
                                                    imageTaskResultId: undefined,
                                                    primaryImageId: targetId,
                                                    startedAt: parseCanvasTaskTime(task.started_at ?? task.startedAt ?? task.created_at ?? task.createdAt) || generationStartedAt,
                                                    progress: task.progress || 0,
                                                    errorDetails: undefined,
                                                },
                                            };
                                        }
                                        if (node.id === targetId) {
                                            return {
                                                ...node,
                                                metadata: {
                                                    ...node.metadata,
                                                    status: NODE_STATUS_LOADING,
                                                    imageTaskId: task.id,
                                                    imageTaskResultId: undefined,
                                                    startedAt: parseCanvasTaskTime(task.started_at ?? task.startedAt ?? task.created_at ?? task.createdAt) || generationStartedAt,
                                                    progress: task.progress || 0,
                                                    errorDetails: undefined,
                                                },
                                            };
                                        }
                                        return node;
                                    });
                                });
                                return true;
                            } catch (error) {
                                if (!isNodeTaskActive(targetId, targetTaskIds[targetId])) return true;
                                const failure = generationFailure(error);
                                failures.push({ ...failure, targetNodeId: targetId });
                                const errorDetails = failure.message;
                                setNodes((prev) =>
                                    workflowRef
                                        ? applyCanvasImageTaskUpdate(prev, targetId, { id: targetTaskIds[targetId], source: "workflow", status: "failed", error: { message: errorDetails } }, generationStartedAt, {
                                              width: panoramaNodeConfig.width,
                                              height: panoramaNodeConfig.height,
                                          })
                                        : prev.map((node) => (node.id === targetId ? { ...node, metadata: { ...node.metadata, status: NODE_STATUS_ERROR, errorDetails } } : node)),
                                );
                                return false;
                            }
                        }),
                    );
                    const hasSuccess = taskResults.some(Boolean);
                    const hasFailure = taskResults.some((result) => !result);
                    if (hasFailure) message.error(failures[0].message);
                    setNodes((prev) => prev.map((node) => (node.id === rootId && !hasSuccess ? { ...node, metadata: { ...node.metadata, status: NODE_STATUS_ERROR, errorDetails: failures[0].message } } : node)));
                    if (hasFailure) return { blocked: true as const, code: "generation_partially_failed", stage: "task_result",
                        submitted: hasSuccess || failures.some(item => item.submitted === true) ? true : failures.every(item => item.submitted === false) ? false : null,
                        failures, message: (hasSuccess ? "全景图部分生成失败。" : "") + failures[0].message };
                    return { blocked: false as const };
                }

                if (mode === "image") {
                    const count = !workflowRef && isKIESeedreamLayerDecompositionModel(generationConfig.model) ? 1 : getGenerationCount(generationConfig.count);
                    const isConfigNode = sourceNode?.type === CanvasNodeType.Config;
                    const isImageNode = sourceNode?.type === CanvasNodeType.Image;
                    const isEmptyImageNode = isImageNode && !sourceNode?.metadata?.content;
                    const sourceReference =
                        isImageNode && sourceNode?.metadata?.content
                            ? [{ id: sourceNode.id, name: `image-${sourceNode.id}.png`, type: sourceNode.metadata.mimeType || "image/png", dataUrl: sourceNode.metadata.content, storageKey: sourceNode.metadata.storageKey }]
                            : [];
                    const referenceImages = [...generationContext.referenceImages, ...sourceReference];
                    const generationType = referenceImages.length ? ("edit" as const) : ("generation" as const);
                    const generationMetadata = {
                        ...buildImageGenerationMetadata(generationType, generationConfig, count, referenceImages),
                        creationSource: sourceNode?.metadata?.creationSource,
                        titleCustomized: isImageNode ? sourceNode?.metadata?.titleCustomized : undefined,
                    };
                    const parentConfig = NODE_DEFAULT_SIZE[isConfigNode ? CanvasNodeType.Config : isImageNode ? CanvasNodeType.Image : CanvasNodeType.Text];
                    const imageConfig = NODE_DEFAULT_SIZE[CanvasNodeType.Image];
                    const imageSize = nodeSizeFromRatio(generationConfig.size, imageConfig.width, imageConfig.height) || imageConfig;
                    const parentPosition = sourceNode?.position || { x: 0, y: 0 };
                    const gap = 96;
                    const rowGap = 36;
                    const rootId = isEmptyImageNode ? nodeId : nanoid();
                    const childIds = count > 1 ? Array.from({ length: count }, () => nanoid()) : [];
                    const targetIds = count > 1 ? childIds : [rootId];
                    const targetTaskIds = Object.fromEntries(targetIds.map((id) => [id, `client_image_task_${nanoid()}`]));
                    const primaryTargetId = targetIds[0];
                    pendingChildIds = isEmptyImageNode ? childIds : [rootId, ...childIds];
                    const rootNode: CanvasNodeData = {
                        id: rootId,
                        type: CanvasNodeType.Image,
                        title: mediaNodeTitle(effectivePrompt, isImageNode ? sourceNode?.title : undefined, sourceNode?.metadata?.prompt, isImageNode && sourceNode?.metadata?.titleCustomized),
                        position: {
                            x: isEmptyImageNode ? parentPosition.x : parentPosition.x + parentConfig.width + gap,
                            y: parentPosition.y + parentConfig.height / 2 - imageSize.height / 2,
                        },
                        width: isEmptyImageNode ? sourceNode?.width || imageSize.width : imageSize.width,
                        height: isEmptyImageNode ? sourceNode?.height || imageSize.height : imageSize.height,
                        metadata: {
                            prompt: effectivePrompt,
                            cameraControl: sourceNode?.metadata?.cameraControl,
                            status: NODE_STATUS_LOADING,
                            startedAt: generationStartedAt,
                            progress: 0,
                            clientTaskId: count > 1 ? undefined : targetTaskIds[rootId],
                            imageTaskId: workflowRef && count > 1 ? undefined : primaryTargetId ? targetTaskIds[primaryTargetId] : undefined,
                            primaryImageId: count > 1 ? primaryTargetId : undefined,
                            isBatchRoot: count > 1,
                            batchChildIds: count > 1 ? childIds : undefined,
                            batchUsesReferenceImages: referenceImages.length > 0,
                            ...generationMetadata,
                            workflowRef,
                            imageBatchExpanded: count > 1 ? true : undefined,
                        },
                    };
                    const childNodes: CanvasNodeData[] = childIds.map((id, index) => ({
                        id,
                        type: CanvasNodeType.Image,
                        title: mediaNodeTitle(effectivePrompt, isImageNode ? sourceNode?.title : undefined, sourceNode?.metadata?.prompt, isImageNode && sourceNode?.metadata?.titleCustomized),
                        position: {
                            x: rootNode.position.x + rootNode.width + 120 + (index % 2) * (imageSize.width + 36),
                            y: rootNode.position.y + Math.floor(index / 2) * (imageSize.height + rowGap),
                        },
                        width: imageSize.width,
                        height: imageSize.height,
                        metadata: {
                            prompt: effectivePrompt,
                            cameraControl: sourceNode?.metadata?.cameraControl,
                            status: NODE_STATUS_LOADING,
                            startedAt: generationStartedAt,
                            progress: 0,
                            clientTaskId: targetTaskIds[id],
                            imageTaskId: targetTaskIds[id],
                            batchRootId: count > 1 ? rootId : undefined,
                            ...generationMetadata,
                            workflowRef,
                        },
                    }));
                    const batchConnections = [...(isEmptyImageNode ? [] : [{ id: nanoid(), fromNodeId: nodeId, toNodeId: rootId }]), ...childIds.map((childId) => ({ id: nanoid(), fromNodeId: rootId, toNodeId: childId }))];

                    setNodes((prev) => [
                        ...prev.map((node) =>
                            node.id === nodeId
                                ? isConfigNode
                                    ? {
                                          ...node,
                                          metadata: { ...node.metadata, prompt: effectivePrompt, status: NODE_STATUS_LOADING, startedAt: generationStartedAt, durationMs: undefined, errorDetails: undefined },
                                      }
                                    : isEmptyImageNode
                                      ? {
                                            ...node,
                                            position: rootNode.position,
                                            width: rootNode.width,
                                            height: rootNode.height,
                                            title: rootNode.title,
                                            metadata: { ...node.metadata, ...rootNode.metadata, errorDetails: undefined },
                                        }
                                      : isImageNode
                                        ? {
                                              ...node,
                                              metadata: { ...node.metadata, status: NODE_STATUS_SUCCESS, errorDetails: undefined },
                                          }
                                        : {
                                              ...node,
                                              type: CanvasNodeType.Text,
                                              title: prompt.slice(0, 32) || "Prompt",
                                              width: parentConfig.width,
                                              height: parentConfig.height,
                                              metadata: { ...node.metadata, content: prompt, prompt, status: NODE_STATUS_SUCCESS, fontSize: 14, errorDetails: undefined },
                                          }
                                : node,
                        ),
                        ...(isEmptyImageNode ? [] : [rootNode]),
                        ...childNodes,
                    ]);
                    setConnections((prev) => [...prev, ...batchConnections]);
                    setSelectedNodeIds(new Set([nodeId]));
                    setSelectedConnectionId(null);
                    setDialogNodeId(nodeId);

                    const taskResults = await Promise.all(
                        targetIds.map(async (targetId) => {
                            try {
                                const task = await submitNodeTask(targetId, targetTaskIds[targetId], async (signal, onServerTask) =>
                                    workflowRef
                                        ? await workflowImageTask(
                                              await submitCanvasWorkflowTask(workflowRef, generationConfig, "image", requestPrompt, referenceImages, [], [], targetId, projectId, targetTaskIds[targetId], () => onServerTask("workflow"), signal),
                                          )
                                        : await createCanvasImageTask({ ...generationConfig, count: "1" }, requestPrompt, referenceImages, { signal, onServerTask, nodeId: targetId, sourceId: projectId, clientTaskId: targetTaskIds[targetId] }),
                                );
                                if (!isNodeTaskActive(targetId, targetTaskIds[targetId])) return true;
                                if (canvasTaskFailed(task.status) || (canvasTaskCompleted(task.status) && !task.image_url && !task.url)) return recordImageFailure(targetId, task);
                                if (task.image_url || task.url) {
                                    setNodes((prev) => {
                                        if (!isNodeTaskActive(targetId, targetTaskIds[targetId])) return prev;
                                        const root = prev.find((node) => node.id === rootId);
                                        let next = applyCanvasImageTaskUpdate(prev, targetId, task, generationStartedAt, { width: imageSize.width, height: imageSize.height }, targetTaskIds[targetId]);
                                        if (task.source !== "workflow" && targetId !== rootId && root?.metadata?.primaryImageId === targetId) {
                                            next = applyCanvasImageTaskUpdate(next, rootId, task, generationStartedAt, { width: imageSize.width, height: imageSize.height });
                                        }
                                        return next;
                                    });
                                    setConnections((prev) => (isNodeTaskActive(targetId, targetTaskIds[targetId]) ? applyCanvasImageTaskConnections(prev, targetId, task, task.source === "workflow" && count > 1 ? rootId : undefined) : prev));
                                    return true;
                                }
                                setNodes((prev) => {
                                    if (!isNodeTaskActive(targetId, targetTaskIds[targetId])) return prev;
                                    const root = prev.find((node) => node.id === rootId);
                                    return prev.map((node) => {
                                        if (node.id !== targetId && node.id !== rootId) return node;
                                        if (node.id === rootId && (targetId === rootId || !root?.metadata?.primaryImageId))
                                            return {
                                                ...node,
                                                metadata: {
                                                    ...node.metadata,
                                                    status: NODE_STATUS_LOADING,
                                                    imageTaskId: task.id,
                                                    imageTaskResultId: undefined,
                                                    primaryImageId: targetId,
                                                    startedAt: parseCanvasTaskTime(task.started_at ?? task.startedAt ?? task.created_at ?? task.createdAt) || generationStartedAt,
                                                    progress: task.progress || 0,
                                                    errorDetails: undefined,
                                                },
                                            };
                                        if (node.id === targetId)
                                            return {
                                                ...node,
                                                metadata: {
                                                    ...node.metadata,
                                                    status: NODE_STATUS_LOADING,
                                                    imageTaskId: task.id,
                                                    imageTaskResultId: undefined,
                                                    startedAt: parseCanvasTaskTime(task.started_at ?? task.startedAt ?? task.created_at ?? task.createdAt) || generationStartedAt,
                                                    progress: task.progress || 0,
                                                    errorDetails: undefined,
                                                },
                                            };
                                        return node;
                                    });
                                });
                                if (isConfigNode) setNodes((prev) => prev.map((node) => (node.id === nodeId ? { ...node, metadata: { ...node.metadata, status: NODE_STATUS_SUCCESS, errorDetails: undefined } } : node)));
                                return true;
                            } catch (error) {
                                if (!isNodeTaskActive(targetId, targetTaskIds[targetId])) return true;
                                const failure = generationFailure(error);
                                failures.push({ ...failure, targetNodeId: targetId });
                                const errorDetails = failure.message;
                                setNodes((prev) =>
                                    workflowRef
                                        ? applyCanvasImageTaskUpdate(prev, targetId, { id: targetTaskIds[targetId], source: "workflow", status: "failed", error: { message: errorDetails } }, generationStartedAt, {
                                              width: imageSize.width,
                                              height: imageSize.height,
                                          })
                                        : prev.map((node) => (node.id === targetId ? { ...node, metadata: { ...node.metadata, status: NODE_STATUS_ERROR, errorDetails } } : node)),
                                );
                                return false;
                            }
                        }),
                    );
                    const hasSuccess = taskResults.some(Boolean);
                    setNodes((prev) =>
                        prev.map((node) =>
                            node.id === nodeId && isConfigNode
                                ? { ...node, metadata: { ...node.metadata, status: hasSuccess ? NODE_STATUS_SUCCESS : NODE_STATUS_ERROR, errorDetails: hasSuccess ? undefined : failures[0]?.message } }
                                : node.id === rootId && !hasSuccess
                                  ? { ...node, metadata: { ...node.metadata, status: NODE_STATUS_ERROR, errorDetails: failures[0]?.message } }
                                  : node,
                        ),
                    );
                    if (failures.length) {
                        message.error(failures[0].message);
                        return { ...failures[0], failures, submitted: hasSuccess || failures.some(item => item.submitted === true) ? true : failures.every(item => item.submitted === false) ? false : null,
                            message: hasSuccess ? "图片批次部分失败。" + failures[0].message : failures[0].message };
                    }
                    return { blocked: false as const };
                }

                if (mode === "video") {
                    const videoGenerationConfig = workflowRef ? generationConfig : withCanvasVideoAdvancedConfig(generationConfig, generationContext);
                    const frameReferencesEnabled = Boolean(workflowRef) || supportsVideoFrameReferences(videoGenerationConfig.model, channelProtocolForConfig(videoGenerationConfig));
                    const firstFrame = frameReferencesEnabled ? generationContext.firstFrame : null;
                    const lastFrame = frameReferencesEnabled ? generationContext.lastFrame : null;
                    const videoReferenceImages =
                        frameReferencesEnabled || isAutoDLConfig(videoGenerationConfig)
                            ? generationContext.referenceImages
                            : [...generationContext.referenceImages, ...[generationContext.firstFrame, generationContext.lastFrame].filter((image): image is ReferenceImage => Boolean(image))];
                    if (h3WorkflowNumber(workflowRef) === 1 && videoGenerationConfig.h3Workflow && (firstFrame || lastFrame))
                        videoGenerationConfig.h3Workflow = { ...videoGenerationConfig.h3Workflow, keyframeRole: !firstFrame && lastFrame && !videoReferenceImages.length ? "last" : "first" };
                    const spec = videoNodeSizeFromRatio(videoGenerationConfig.size);
                    const videoGenerationSnapshot = videoInputSnapshot(sourceNode, videoGenerationConfig, requestPrompt, generationContext);
                    const reuseVideoNode = sourceNode?.type === CanvasNodeType.Video && (Boolean(sourceNode.metadata?.videoDialogue) || !sourceNode.metadata?.content || sourceNode.metadata.videoGenerationSnapshot === videoGenerationSnapshot);
                    const isEmptyVideoNode = reuseVideoNode;
                    const videoId = isEmptyVideoNode ? nodeId : nanoid();
                    const clientTaskId = `client_video_task_${nanoid()}`;
                    const parent = sourceNode?.position || { x: 0, y: 0 };
                    const videoNode: CanvasNodeData = {
                        id: videoId,
                        type: CanvasNodeType.Video,
                        title: sourceNode?.type === CanvasNodeType.Video ? sourceNode.title : effectivePrompt.slice(0, 32) || "Generated Video",
                        position: isEmptyVideoNode ? sourceNode.position : { x: parent.x + (sourceNode?.width || spec.width) + 96, y: parent.y },
                        width: isEmptyVideoNode ? sourceNode.width : spec.width,
                        height: isEmptyVideoNode ? sourceNode.height : spec.height,
                        metadata: {
                            videoPromptEdited: false,
                            videoGenerationSnapshot,
                            h3Workflow: videoGenerationConfig.h3Workflow,
                            h3SourceVideo: sourceNode?.metadata?.h3SourceVideo,
                            prompt: sourceNode?.type === CanvasNodeType.Video ? prompt : effectivePrompt,
                            spokenText: sourceNode?.metadata?.spokenText,
                            videoDialogue: sourceNode?.metadata?.videoDialogue,
                            cameraControl: sourceNode?.metadata?.cameraControl,
                            status: NODE_STATUS_LOADING,
                            model: videoGenerationConfig.model,
                            channelId: videoGenerationConfig.videoChannelId || videoGenerationConfig.activeChannelId,
                            workflowRef,
                            size: videoGenerationConfig.size,
                            seconds: videoGenerationConfig.videoSeconds,
                            vquality: videoGenerationConfig.vquality,
                            mode: videoGenerationConfig.videoMode,
                            negativePrompt: videoGenerationConfig.videoNegativePrompt,
                            multiShot: videoGenerationConfig.videoMultiShot,
                            shotType: videoGenerationConfig.videoShotType,
                            generateAudio: videoGenerationConfig.videoGenerateAudio,
                            characterOrientation: videoGenerationConfig.videoCharacterOrientation,
                            watermark: videoGenerationConfig.videoWatermark,
                            references: generationReferenceUrls({ ...generationContext, referenceImages: videoReferenceImages, firstFrame, lastFrame }),
                            firstFrameNodeId: sourceNode?.metadata?.firstFrameNodeId,
                            lastFrameNodeId: sourceNode?.metadata?.lastFrameNodeId,
                            klingImageNodeIds: sourceNode?.metadata?.klingImageNodeIds,
                            klingMultiPrompt: sourceNode?.metadata?.klingMultiPrompt,
                            klingElementList: sourceNode?.metadata?.klingElementList,
                            startedAt: generationStartedAt,
                            progress: 0,
                            clientTaskId,
                            videoTaskId: clientTaskId,
                        },
                    };
                    Object.assign(videoNode.metadata!, { h3SourceVideoNodeId: sourceNode?.metadata?.h3SourceVideoNodeId, excludeUpstreamText: sourceNode?.metadata?.excludeUpstreamText });
                    pendingChildIds = [videoId];
                    setNodes((prev) =>
                        isEmptyVideoNode
                            ? prev.map((node) => (node.id === nodeId ? { ...node, ...videoNode } : node))
                            : [...prev.map((node) => (node.id === nodeId ? { ...node, metadata: { ...node.metadata, status: NODE_STATUS_SUCCESS } } : node)), videoNode],
                    );
                    if (!isEmptyVideoNode) {
                        const sourceIds = sourceNode?.type === CanvasNodeType.Video ? getGenerationResourceNodes(nodeId, nodesRef.current, connectionsRef.current).map((node) => node.id) : [nodeId];
                        if (sourceNode?.metadata?.h3SourceVideoNodeId) sourceIds.push(sourceNode.metadata.h3SourceVideoNodeId);
                        setConnections((prev) => [...prev, ...[...new Set(sourceIds)].filter((id) => id !== videoId).map((id) => ({ id: nanoid(), fromNodeId: id, toNodeId: videoId }))]);
                    }
                    submittedTask = { nodeId: videoId, id: clientTaskId };
                    const videoTask = await submitNodeTask(videoId, clientTaskId, async (signal, onServerTask) =>
                        workflowRef
                            ? await workflowVideoTask(
                                  await submitCanvasWorkflowTask(
                                      workflowRef,
                                      videoGenerationConfig,
                                      "video",
                                      requestPrompt,
                                      [firstFrame, ...videoReferenceImages, lastFrame].filter((image): image is ReferenceImage => Boolean(image)),
                                      generationContext.referenceVideos,
                                      generationContext.referenceAudios,
                                      videoId,
                                      projectId,
                                      clientTaskId,
                                      () => onServerTask("workflow"),
                                      signal,
                                      sourceNode?.metadata?.h3SourceVideo,
                                      {
                                          metadata: sourceNode?.metadata,
                                          references: sourceNode ? buildNodeMentionReferences(sourceNode, nodesRef.current, connectionsRef.current) : [],
                                          onPrepared: (videoPrompt) => {
                                              if (isNodeTaskActive(videoId, clientTaskId))
                                                  setNodes((prev) =>
                                                      prev.map((node) => (node.id === videoId && node.metadata?.clientTaskId === clientTaskId ? { ...node, metadata: { ...node.metadata, ...preparedVideoPromptPatch(node.metadata, videoPrompt) } } : node)),
                                                  );
                                          },
                                      },
                                  ),
                              )
                            : (
                                  await createVideoGenerationTask(
                                      videoGenerationConfig,
                                      requestPrompt,
                                      { references: videoReferenceImages, firstFrame, lastFrame, videoReferences: generationContext.referenceVideos, audioReferences: generationContext.referenceAudios },
                                      undefined,
                                      { signal, onServerTask, clientTaskId, source: "canvas", sourceId: videoId },
                                  )
                              ).task,
                    );
                    if (!isNodeTaskActive(videoId, clientTaskId)) return { blocked: true as const, code: "task_superseded", stage: "task_result", submitted: null, message: "视频任务已停止或已被新任务替换，请查询当前节点" };
                    setNodes((prev) => applyCanvasVideoTaskUpdate(prev, videoId, videoTask, videoGenerationConfig, generationStartedAt, spec, clientTaskId));
                    if (canvasVideoTaskFailed(videoTask) || (canvasVideoTaskCompleted(videoTask) && !videoTask.video_url && !videoTask.url))
                        return { blocked: true as const, code: "generation_failed", stage: "task_result", submitted: true, taskId: videoTask.task_id || videoTask.id, message: videoTask.error?.message ? generationErrorMessage(videoTask.error.message) : "视频任务未返回有效结果" };
                    return { blocked: false as const, taskId: videoTask.task_id || videoTask.id, status: canvasVideoTaskCompleted(videoTask) ? "success" : "loading" };
                }

                if (mode === "audio") {
                    const workflowAudios = workflowRef ? generationContext.referenceAudios : [];
                    const referenceAudio = workflowRef ? undefined : selectAudioReference(generationConfig, sourceNode?.metadata, generationContext.referenceAudios);
                    const spec = NODE_DEFAULT_SIZE[CanvasNodeType.Audio];
                    const isEmptyAudioNode = sourceNode?.type === CanvasNodeType.Audio && !sourceNode.metadata?.content;
                    const audioId = isEmptyAudioNode ? nodeId : nanoid();
                    const clientAudioTaskId = `client_audio_task_${nanoid()}`;
                    const parent = sourceNode?.position || { x: 0, y: 0 };
                    const audioNode: CanvasNodeData = {
                        id: audioId,
                        type: CanvasNodeType.Audio,
                        title: effectivePrompt.slice(0, 32) || "Generated Audio",
                        position: isEmptyAudioNode ? sourceNode.position : { x: parent.x + (sourceNode?.width || spec.width) + 96, y: parent.y + ((sourceNode?.height || spec.height) - spec.height) / 2 },
                        width: isEmptyAudioNode ? sourceNode.width : spec.width,
                        height: isEmptyAudioNode ? sourceNode.height : spec.height,
                        metadata: {
                            prompt: sourceNode?.type === CanvasNodeType.Audio ? sourceNode.metadata?.prompt || effectivePrompt : effectivePrompt,
                            audioText: effectivePrompt,
                            status: NODE_STATUS_LOADING,
                            startedAt: generationStartedAt,
                            progress: 0,
                            clientTaskId: clientAudioTaskId,
                            audioTaskId: clientAudioTaskId,
                            ...buildAudioGenerationMetadata(generationConfig, sourceNode?.metadata),
                            workflowRef,
                        },
                    };
                    pendingChildIds = [audioId];
                    setNodes((prev) =>
                        isEmptyAudioNode
                            ? prev.map((node) => (node.id === nodeId ? { ...node, ...audioNode } : node))
                            : [...prev.map((node) => (node.id === nodeId ? { ...node, metadata: { ...node.metadata, status: NODE_STATUS_SUCCESS } } : node)), audioNode],
                    );
                    if (!isEmptyAudioNode) setConnections((prev) => [...prev, { id: nanoid(), fromNodeId: nodeId, toNodeId: audioId }]);
                    submittedTask = { nodeId: audioId, id: clientAudioTaskId };
                    const task = await submitNodeTask(audioId, clientAudioTaskId, async (signal, onServerTask) =>
                        workflowRef
                            ? await workflowAudioTask(await submitCanvasWorkflowTask(workflowRef, generationConfig, "audio", effectivePrompt, [], [], workflowAudios, audioId, projectId, clientAudioTaskId, () => onServerTask("workflow"), signal))
                            : await createCanvasAudioTask(generationConfig, effectivePrompt, { signal, onServerTask, nodeId: audioId, sourceId: projectId, clientTaskId: clientAudioTaskId }, referenceAudio),
                    );
                    if (!isNodeTaskActive(audioId, clientAudioTaskId)) return { blocked: true as const, code: "task_superseded", stage: "task_result", submitted: null, message: "音频任务已停止或已被新任务替换，请查询当前节点" };
                    setNodes((prev) => applyCanvasAudioTaskUpdate(prev, audioId, task, generationStartedAt, clientAudioTaskId));
                    if (canvasTaskFailed(task.status)) return { blocked: true as const, code: "generation_failed", stage: "task_result", submitted: true, taskId: task.id, message: generationErrorMessage(task.error?.message) };
                    return { blocked: false as const, taskId: task.id, status: task.audio_url || task.url ? "success" : "loading" };
                }

                let streamed = "";
                const isConfigNode = sourceNode?.type === CanvasNodeType.Config;
                const textCount = isConfigNode ? getGenerationCount(generationConfig.count) : 1;
                const parentConfig = NODE_DEFAULT_SIZE[isConfigNode ? CanvasNodeType.Config : CanvasNodeType.Text];
                const textConfig = NODE_DEFAULT_SIZE[CanvasNodeType.Text];
                const parentPosition = sourceNode?.position || { x: 0, y: 0 };
                const childIds = isConfigNode || editingTextNode ? Array.from({ length: textCount }, () => nanoid()) : [];
                pendingChildIds = childIds;
                if (isConfigNode || editingTextNode) {
                    const childNodes: CanvasNodeData[] = childIds.map((id, index) => ({
                        id,
                        type: CanvasNodeType.Text,
                        title: effectivePrompt.slice(0, 32) || "Generated Text",
                        position: {
                            x: parentPosition.x + parentConfig.width + 96,
                            y: parentPosition.y + parentConfig.height / 2 - textConfig.height / 2 + (index - (textCount - 1) / 2) * (textConfig.height + 36),
                        },
                        width: textConfig.width,
                        height: textConfig.height,
                        metadata: { prompt: effectivePrompt, status: NODE_STATUS_LOADING, fontSize: 14 },
                    }));
                    setNodes((prev) => [...prev.map((node) => (node.id === nodeId && isConfigNode ? { ...node, metadata: { ...node.metadata, prompt: effectivePrompt, status: NODE_STATUS_LOADING, errorDetails: undefined } } : node)), ...childNodes]);
                    setConnections((prev) => [...prev, ...childIds.map((childId) => ({ id: nanoid(), fromNodeId: nodeId, toNodeId: childId }))]);
                }

                const answers = await Promise.all(
                    (childIds.length ? childIds : [nodeId]).map((targetNodeId) => {
                        let localStreamed = "";
                        return requestImageQuestion(generationConfig, buildNodeChatMessages({ ...generationContext, prompt: effectivePrompt }), (text) => {
                            localStreamed = text;
                            streamed = text;
                            setNodes((prev) => prev.map((node) => (node.id === targetNodeId ? { ...node, type: CanvasNodeType.Text, metadata: { ...node.metadata, content: text, status: NODE_STATUS_LOADING } } : node)));
                        }).then((answer) => ({ nodeId: targetNodeId, content: answer || localStreamed }));
                    }),
                );
                const answerByNodeId = new Map(answers.map((item) => [item.nodeId, item.content]));
                setNodes((prev) =>
                    prev.map((node) =>
                        childIds.includes(node.id)
                            ? { ...node, metadata: { ...node.metadata, content: answerByNodeId.get(node.id) || streamed, status: NODE_STATUS_SUCCESS } }
                            : node.id === nodeId && isConfigNode
                              ? { ...node, metadata: { ...node.metadata, status: NODE_STATUS_SUCCESS } }
                              : node.id === nodeId && !editingTextNode
                                ? { ...node, type: CanvasNodeType.Text, title: prompt.slice(0, 32) || "Generated Text", metadata: { ...node.metadata, content: answerByNodeId.get(node.id) || streamed, status: NODE_STATUS_SUCCESS } }
                                : node,
                    ),
                );
            } catch (error) {
                if (submittedTask && !isNodeTaskActive(submittedTask.nodeId, submittedTask.id))
                    return { blocked: true as const, code: "task_superseded", stage: "task_result", submitted: null, message: "任务已停止或已被新任务替换，请查询当前节点" };
                const failure = generationFailure(error);
                const errorDetails = mode === "text" ? generationErrorMessage(error) : failure.message;
                message.error(errorDetails);
                setNodes((prev) =>
                    prev.map((node) => (node.id === nodeId || pendingChildIds.includes(node.id) ? (node.id === nodeId && !markSourceStatus ? node : { ...node, metadata: { ...node.metadata, taskRecovery: undefined, status: NODE_STATUS_ERROR, errorDetails } }) : node)),
                );
                return { ...failure, clientTaskId: submittedTask?.id, targetNodeId: submittedTask?.nodeId };
            } finally {
                if (runningRequestRef.current === runningRequest) setRunningNodeId(null);
            }
            return { blocked: false as const };
        },
        [effectiveConfig, openConfigDialog, isNodeTaskActive, reportMissingReference, submitNodeTask, projectId, isAiConfigReady, message],
    );

    const getCanvasAgentContext = useCallback(
        (agentState: CanvasAgentState) =>
            buildCanvasAgentContext({
                projectId,
                projectTitle: currentProject?.title || "未命名画布",
                nodes: nodesRef.current,
                connections: connectionsRef.current,
                selectedNodeIds: selectedNodeIdsRef.current,
                config: agentEffectiveConfigRef.current,
                autoGenerateMedia: resolvedAgentConfig.autoGenerateMedia,
                agentState,
            }),
        [agentEffectiveConfig, currentProject?.title, projectId, resolvedAgentConfig.autoGenerateMedia],
    );

    const executeCanvasAgentAction = useCallback(
        async (action: CanvasAgentAction, messageReferenceNodeIds: string[]): Promise<CanvasAgentToolResult> => {
            try { await ensureCanvasEditorReady(projectId); }
            catch (error) { return { ok: false, code: "canvas_access_not_ready", stage: "canvas_access", submitted: false, message: error instanceof Error ? error.message : "画布权限暂未恢复，本机草稿保留" }; }
            if (!canEditCanvas(projectId)) return { ok: false, code: "canvas_readonly", stage: "canvas_access", submitted: false, message: "当前画布只读；本机草稿保留，已提交任务继续运行" };
            const guarded = bindCanvasAgentActionToReferences(action, messageReferenceNodeIds);
            if (!guarded.ok) return { stage: "reference_validation", submitted: false, ...guarded.result };
            action = guarded.action;
            const args = action.arguments;
            const stringValue = (key: string) => (typeof args[key] === "string" ? (args[key] as string).trim() : "");
            const stringValues = (key: string) =>
                Array.isArray(args[key])
                    ? [
                          ...new Set(
                              (args[key] as unknown[])
                                  .filter((value): value is string => typeof value === "string")
                                  .map((value) => value.trim())
                                  .filter(Boolean),
                          ),
                      ]
                    : [];
            const getNode = (nodeId: string) => nodesRef.current.find((node) => node.id === nodeId);
            const missingNodeResult = (nodeId: string): CanvasAgentToolResult => ({ ok: false, code: "node_not_found", message: "找不到节点 " + nodeId });
            const validateNodeIds = (nodeIds: string[]) => nodeIds.find((nodeId) => !getNode(nodeId)) || "";
            if (action.name === "generate_video" && args.videoDialogue && typeof args.videoDialogue === "object") {
                const duplicatedLines = repeatedVideoDialogueInPrompt(args.videoDialogue as VideoDialogue, stringValue("prompt"));
                if (duplicatedLines.length) {
                    return {
                        ok: false,
                        code: "dialogue_repeated_in_visual_prompt",
                        stage: "dialogue_validation",
                        submitted: false,
                        nodeId: stringValue("nodeId") || undefined,
                        duplicateLines: duplicatedLines,
                        message: "视频未创建、未更新，也未提交生成。画面提示词中重复包含结构化对白：" + duplicatedLines.map((line) => "“" + line + "”").join("、") + "。请从 prompt 删除这些台词，只保留场景、动作、构图和运镜，台词只放在 videoDialogue.lines 中，然后重试。",
                    };
                }
            }
            const selectOnly = (nodeId: string) => {
                const nextSelection = new Set([nodeId]);
                selectedNodeIdsRef.current = nextSelection;
                setSelectedNodeIds(nextSelection);
                setSelectedConnectionId(null);
            };
            const commitNodes = (nextNodes: CanvasNodeData[]) => {
                const previousIds = new Set(nodesRef.current.map((node) => node.id));
                nextNodes = nextNodes.map((node) => {
                    const isNew = !previousIds.has(node.id);
                    const isTarget = isNew || node.id === stringValue("nodeId") || (action.name === "create_group" && node.type === CanvasNodeType.Group && nextNodes.some(n => stringValues("nodeIds").includes(n.id) && n.metadata?.groupId === node.id));
                    return { ...node, metadata: {
                        ...node.metadata,
                        ...(isNew ? { creationSource: "agent" as const } : {}),
                        ...(isTarget && typeof args.summary === "string" ? { summary: stringValue("summary") } : {}),
                        ...(isNew && stringValue("productionScopeId") ? { productionScopeId: stringValue("productionScopeId") } : {}),
                        ...(isNew && stringValue("productionRole") ? { productionRole: stringValue("productionRole") } : {}),
                    } };
                });
                nodesRef.current = nextNodes;
                setNodes(nextNodes);
            };
            const commitConnections = (nextConnections: CanvasConnection[]) => {
                connectionsRef.current = nextConnections;
                setConnections(nextConnections);
            };
            const productionIndexNodes = () => nodesRef.current.filter((node) => node.metadata?.continuationIndex?.kind === "production_index");
            const productionIndexIssues = (index: unknown) => validateProductionIndex(index, { existingNodeIds: nodesRef.current.map((node) => node.id) });
            const persistProductionIndexNodes = async (nextNodes: CanvasNodeData[]) => {
                commitNodes(nextNodes);
                updateProject(projectId, { nodes: nextNodes, connections: connectionsRef.current });
                try {
                    await useCanvasStore.getState().saveProject(projectId);
                    if (useCanvasStore.getState().dirtyProjectIds[projectId]) await useCanvasStore.getState().saveProject(projectId);
                    return null;
                } catch (error) {
                    return { ok: false, code: "index_save_pending", message: "制作索引已保留在本机草稿，但服务器保存失败。请先恢复同步后再继续写入。" + (error instanceof Error ? " " + error.message : "") } satisfies CanvasAgentToolResult;
                }
            };
            const hydrateAgentMediaDurations = async (sourceNodes: CanvasNodeData[]) => {
                const missing = sourceNodes.filter((node) => (node.type === CanvasNodeType.Video || node.type === CanvasNodeType.Audio) && !(Number(node.metadata?.mediaDurationMs) > 0) && node.metadata?.storageKey?.startsWith("server:"));
                if (!missing.length) return sourceNodes;
                const durations = new Map<string, number>();
                await Promise.all(
                    missing.map(async (node) => {
                        const info = await getStorageObjectInfo(node.metadata!.storageKey!.slice("server:".length)).catch(() => null);
                        const duration = Number(info?.mediaDurationMs);
                        if (duration > 0) durations.set(node.id, duration);
                    }),
                );
                if (!durations.size) return sourceNodes;
                const nextNodes = nodesRef.current.map((node) => {
                    const mediaDurationMs = durations.get(node.id);
                    return mediaDurationMs ? { ...node, metadata: { ...node.metadata, mediaDurationMs } } : node;
                });
                commitNodes(nextNodes);
                const nextById = new Map(nextNodes.map((node) => [node.id, node]));
                return sourceNodes.map((node) => nextById.get(node.id) || node);
            };
            const nextNodeCenter = (type: CanvasNodeType, sourceNodes: CanvasNodeData[], sizeOverride?: { width: number; height: number }) => {
                const spec = sizeOverride || getNodeSpec(type);
                return agentNodeCenter(nodesRef.current, connectionsRef.current, type, spec, sourceNodes, getCanvasCenter());
            };

            if (stringValue("productionScopeId") || stringValue("productionRole")) {
                const indexes = productionIndexNodes();
                if (indexes.length !== 1) return { ok: false, code: "production_index_required", message: "节点带有制作范围标记，但画布没有唯一有效的制作索引。请先读取或建立索引。" };
                const scopeId = stringValue("productionScopeId");
                const role = stringValue("productionRole");
                if (role && !scopeId) return { ok: false, code: "production_scope_required", message: "填写 productionRole 时必须同时提供 productionScopeId。" };
                if (scopeId && !(indexes[0].metadata?.continuationIndex as ProductionIndex).scopes.some((scope) => scope.scopeId === scopeId)) {
                    return { ok: false, code: "production_scope_not_found", message: `制作索引中不存在 scopeId ${scopeId}。` };
                }
            }

            const isAgentWriteAction =
                action.name === "create_primary_script_node" ||
                action.name === "generate_image" ||
                action.name === "edit_image" ||
                action.name === "generate_video" ||
                action.name === "capture_video_frame" ||
                action.name === "generate_audio" ||
                action.name === "convert_singing_voice" ||
                action.name === "create_text_node" ||
                action.name === "update_text_node" ||
                action.name === "update_node" ||
                action.name === "delete_node" ||
                action.name === "create_connection" ||
                action.name === "delete_connection" ||
                action.name === "create_group" ||
                action.name === "arrange_nodes" ||
                action.name === "create_production_index" ||
                action.name === "update_production_index" ||
                action.name === "record_production_review";
            const autoTitlePending = useCanvasStore.getState().projects.find((project) => project.id === projectId)?.autoTitlePending === true;
            if (autoTitlePending && action.name !== "create_primary_script_node" && isAgentWriteAction) {
                updateProject(projectId, { autoTitlePending: false });
            }

            try {
                if (action.name === "capture_video_frame") {
                    const nodeId = stringValue("nodeId");
                    if (!getNode(nodeId)) return missingNodeResult(nodeId);
                    const result = await captureVideoNodeFrame(nodeId, args.position as VideoFramePosition, { fromAgent: true, title: stringValue("title"), summary: stringValue("summary") });
                    if (!result) return { ok: false, code: "capture_failed", message: "截帧未产生图片，请检查原视频后重试" };
                    updateProject(projectId, { nodes: nodesRef.current, connections: connectionsRef.current });
                    return { ok: true, ...result, message: "视频画面已截取并保存为图片节点；后续需要时使用imageNodeId作为普通图片参考。" };
                }
                if(action.name==="align_audio_lyrics"||action.name==="get_audio_lyrics"){
                    const source=getNode(stringValue("nodeId"));
                    if(source?.type!==CanvasNodeType.Audio||!source.metadata?.storageKey?.startsWith("server:"))return {ok:false,code:"audio_required",message:"请选择已上传归档的音频节点"};
                    const user=useUserStore.getState();if(!user.token)return {ok:false,message:"请先登录"};
                    if(action.name==="get_audio_lyrics"&&source.metadata.lyricAlignmentTaskId!==stringValue("taskId"))return {ok:false,message:"请查询此音频节点记录的唱词任务ID，避免把其他音频的唱词填入当前节点。"};
                    const task=action.name==="align_audio_lyrics"
                        ? await createLyricAlignment(user.token,{source:source.metadata.storageKey,lyrics:typeof args.lyrics==="string"?args.lyrics:undefined,startSeconds:typeof args.startSeconds==="number"?args.startSeconds:0,endSeconds:typeof args.endSeconds==="number"?args.endSeconds:0})
                        : await getLyricAlignment(user.token,stringValue("taskId"));
                    if(useUserStore.getState().user?.id!==user.user?.id)return {ok:false,message:"账号已变化，请重新读取"};
                    const latestSource=getNode(source.id);
                    if(!latestSource)return missingNodeResult(source.id);
                    if(latestSource.metadata?.storageKey!==source.metadata.storageKey||(action.name==="get_audio_lyrics"&&latestSource.metadata?.lyricAlignmentTaskId!==task.id))return {ok:false,message:"音频或唱词任务已变化，旧结果未写入，请重新读取当前节点。"};
                    let next=nodesRef.current.map(n=>n.id===source.id?{...n,metadata:{...n.metadata,audioPurpose:"generation_reference" as const,lyricAlignmentTaskId:task.id}}:n);
                    let audioNodeId=source.id;
                    if(task.status==="completed"&&task.result){
                        const result=task.result;
                        let reference=next.find(n=>n.type===CanvasNodeType.Audio&&n.metadata?.storageKey===result.reference.storageKey);
                        if(!reference){reference=createCanvasNode(CanvasNodeType.Audio,nextNodeCenter(CanvasNodeType.Audio,[source]),{status:"success"});reference={...reference,title:source.title+" · 演唱参考片段",metadata:{...reference.metadata,content:result.reference.url,storageKey:result.reference.storageKey,mimeType:result.reference.mimeType,bytes:result.reference.bytes,status:"success",creationSource:"agent",audioPurpose:"generation_reference",summary:"按原音频区间提取的演唱片段；成片默认保留此音频及其原伴奏，并静音视频生成音轨。"}};next=[...next,reference];}
                        audioNodeId=reference.id;
                        next=next.map(n=>n.id===audioNodeId?{...n,metadata:{...n.metadata,lyricAlignment:result,lyricAlignmentTaskId:task.id,audioPurpose:"generation_reference" as const,mediaDurationMs:result.reference.mediaDurationMs}}:n);
                    }
                    commitNodes(next);updateProject(projectId,{nodes:next});
                    return {ok:task.status!=="failed",taskId:task.id,status:task.status,error:task.error,audioNodeId,...(task.result?{...task.result,reference:{audioNodeId,storageKey:task.result.reference.storageKey}}:{pollAfterSeconds:3}),message:task.status==="completed"?"唱词时间为参考片段局部秒数；singing模式绑定返回参考与原文。普通演唱可自动入轨；MV保留不同ID的完整混合歌曲为唯一主音轨、includeSingingAudio=false、所有视频volume=0，避免重复。":"唱词对齐后台处理中，用get_audio_lyrics查询，不重复提交。"};
                }
                if (action.name === "convert_singing_voice") {
                    const sourceAudio = getNode(stringValue("sourceAudioNodeId"));
                    const voiceReference = getNode(stringValue("voiceReferenceNodeId"));
                    for (const [label, node] of [["原唱", sourceAudio], ["目标音色参考", voiceReference]] as const) {
                        if (!node || node.type !== CanvasNodeType.Audio || !node.metadata?.storageKey?.startsWith("server:")) {
                            return { ok: false, code: "audio_reference_required", message: `${label}必须是已上传并归档的音频节点` };
                        }
                        if (node.metadata.status !== NODE_STATUS_SUCCESS || !node.metadata.content) {
                            return { ok: false, code: "audio_reference_not_ready", message: `${label}音频尚未完成上传或生成` };
                        }
                    }
                    if (sourceAudio.id === voiceReference.id) return { ok: false, code: "distinct_audio_required", message: "原唱和目标音色参考必须选择两个不同音频节点" };
                    const spec = NODE_DEFAULT_SIZE[CanvasNodeType.Audio];
                    const nodeId = nanoid();
                    const clientTaskId = `client_audio_task_${nanoid()}`;
                    const baseNode = createCanvasNode(CanvasNodeType.Audio, nextNodeCenter(CanvasNodeType.Audio, [sourceAudio, voiceReference]), {
                        creationSource: "agent",
                        prompt: "SoulX-Singer-SVC 歌声音色转换",
                        audioText: "",
                        audioPurpose: "generation_reference",
                        audioConversion: "singing-voice-conversion",
                        sourceAudioNodeId: sourceAudio.id,
                        voiceReferenceNodeId: voiceReference.id,
                        sourceHasAccompaniment: args.sourceHasAccompaniment !== false,
                        voiceReferenceHasAccompaniment: args.voiceReferenceHasAccompaniment === true,
                        summary: (typeof args.summary === "string" ? args.summary.trim() : "") || `将《${sourceAudio.title}》原唱转换为「${voiceReference.title}」的目标音色；结果包含转换人声和原伴奏，可供唱歌视频参考，并作为成片唯一演唱主音轨。`,
                        status: NODE_STATUS_LOADING,
                        startedAt: Date.now(),
                        progress: 0,
                        clientTaskId,
                        audioTaskId: clientTaskId,
                        model: "SoulX-Singer-SVC",
                    });
                    const node = { ...baseNode, id: nodeId };
                    node.title = stringValue("title") || `歌声转换｜${sourceAudio.title} → ${voiceReference.title}`;
                    node.width = spec.width;
                    node.height = spec.height;
                    commitNodes([...nodesRef.current, node]);
                    commitConnections([...connectionsRef.current,
                        { id: nanoid(), fromNodeId: sourceAudio.id, toNodeId: nodeId },
                        { id: nanoid(), fromNodeId: voiceReference.id, toNodeId: nodeId },
                    ]);
                    selectOnly(nodeId);
                    try {
                        const task = await submitNodeTask(nodeId, clientTaskId, (signal, onServerTask) => createCanvasSingingVoiceTask({
                            sourceStorageKey: sourceAudio.metadata!.storageKey!,
                            voiceReferenceStorageKey: voiceReference.metadata!.storageKey!,
                            sourceHasAccompaniment: args.sourceHasAccompaniment !== false,
                            voiceReferenceHasAccompaniment: args.voiceReferenceHasAccompaniment === true,
                        }, { signal, onServerTask, nodeId, sourceId: projectId, clientTaskId }));
                        if (!isNodeTaskActive(nodeId, clientTaskId)) return { ok: true, submitted: true, nodeId, status: "stopped" };
                        setNodes((prev) => applyCanvasAudioTaskUpdate(prev, nodeId, task, Date.now(), clientTaskId));
                        return {
                            ok: task.status !== "failed",
                            submitted: true,
                            nodeId,
                            createdNodeIds: [nodeId],
                            status: task.status,
                            message: task.error?.message || "歌声音色转换已提交，结果只作为唱歌视频的参考音频。",
                        };
                    } catch (error) {
                        const errorDetails = error instanceof Error ? error.message : "歌声音色转换失败";
                        setNodes((prev) => prev.map((item) => item.id === nodeId ? { ...item, metadata: { ...item.metadata, status: NODE_STATUS_ERROR, errorDetails } } : item));
                        return { ok: false, code: "singing_voice_conversion_failed", nodeId, createdNodeIds: [nodeId], message: errorDetails };
                    }
                }
                if (action.name === "create_composition_node" || action.name === "arrange_composition_clips") {
                    const existing = action.name === "arrange_composition_clips" ? getNode(stringValue("nodeId")) : null;
                    const config = prepareSingingComposition(normalizeComposition({
                        ...(existing?.metadata?.composition || defaultComposition),
                        clips: args.clips,
                        ...(args.audio !== undefined ? { audio: args.audio } : {}),
                        ...(args.includeSingingAudio !== undefined ? { includeSingingAudio: args.includeSingingAudio } : {}),
                        ...(args.aspectRatio !== undefined ? { aspectRatio: args.aspectRatio } : {}),
                        ...(args.resolution !== undefined ? { resolution: args.resolution } : {}),
                        ...(args.burnSubtitles !== undefined ? { burnSubtitles: args.burnSubtitles } : {}),
                        ...(args.subtitleSize !== undefined ? { subtitleSize: args.subtitleSize } : {}),
                    }), nodesRef.current);
                    if (action.name === "arrange_composition_clips" && existing?.type !== CanvasNodeType.Composition) return { ok: false, message: "找不到成片合成节点" };
                    if (existing?.metadata?.status === "loading" || existing?.metadata?.status === "stopping") return { ok: false, message: "请先取消当前合成再调整镜头" };
                    const sources = compositionSourceIds(config)
                        .map((id) => getNode(id))
                        .filter((n): n is CanvasNodeData => Boolean(n));
                    const node = existing || createCanvasNode(CanvasNodeType.Composition, nextNodeCenter(CanvasNodeType.Composition, sources), { status: "idle" });
                    validateCompositionSources(config, nodesRef.current, node.id);
                    const next = { ...node, title: stringValue("title") || node.title, metadata: { ...node.metadata, composition: config } };
                    commitNodes(existing ? nodesRef.current.map((n) => (n.id === next.id ? next : n)) : [...nodesRef.current, next]);
                    commitConnections([...connectionsRef.current.filter((c) => c.toNodeId !== node.id), ...compositionSourceIds(config).map((id) => ({ id: nanoid(), fromNodeId: id, toNodeId: node.id }))]);
                    selectOnly(node.id);
                    return { ok: true, node: canvasAgentNodeSummary(getNode(next.id) || next), composition: config, submitted: false };
                }
                if (action.name === "submit_composition") return { ok: true, task: await compositionTasks.submit(stringValue("nodeId")), nodeId: stringValue("nodeId") };
                if (action.name === "get_composition_progress") return { ok: true, task: await compositionTasks.query(stringValue("nodeId")), nodeId: stringValue("nodeId") };
                if (action.name === "cancel_composition") return { ok: true, task: await compositionTasks.cancel(stringValue("nodeId")), nodeId: stringValue("nodeId") };
                if (action.name === "get_production_index") {
                    const indexes = productionIndexNodes();
                    if (!indexes.length) return { ok: true, found: false, index: null, message: "当前画布尚未建立制作索引。" };
                    if (indexes.length > 1) return { ok: false, code: "duplicate_production_index", nodeIds: indexes.map((node) => node.id), message: "当前画布存在多个制作索引，必须先解决重复项。" };
                    const node = indexes[0];
                    const index = node.metadata?.continuationIndex as ProductionIndex;
                    const issues = productionIndexIssues(index);
                    if (issues.length) return { ok: false, code: "invalid_production_index", nodeId: node.id, issues, index, message: "制作索引结构或节点引用校验失败，请按issues中的字段修复。" };
                    const scopeId = stringValue("scopeId");
                    if (!scopeId) return { ok: true, found: true, nodeId: node.id, index };
                    const resolution = resolveActiveScriptForScope(index, scopeId);
                    if (resolution.status === "missing_scope") return { ok: false, code: "scope_not_found", nodeId: node.id, scopeId, index, message: `制作索引中不存在范围 ${scopeId}。` };
                    if (resolution.status === "conflict") return { ok: false, code: "active_script_conflict", nodeId: node.id, scopeId, conflictingVersionIds: resolution.versionIds, index, message: `范围 ${scopeId} 的活动剧本存在冲突，不能猜测采用版本。` };
                    return { ok: true, found: true, nodeId: node.id, index, scopeId, scriptResolution: resolution };
                }
                if (action.name === "create_production_index") {
                    const indexes = productionIndexNodes();
                    if (indexes.length) return { ok: false, code: "production_index_exists", nodeIds: indexes.map((node) => node.id), message: "当前画布已有制作索引，请更新现有索引，不要创建第二个。" };
                    const submitted = args.index as ProductionIndex;
                    if (!submitted || typeof submitted !== "object") return { ok: false, code: "invalid_production_index", message: "缺少制作索引对象。" };
                    const indexBase: ProductionIndex = { ...structuredClone(submitted), revision: 0, updatedAt: new Date().toISOString() };
                    const baseIssues = productionIndexIssues(indexBase);
                    if (baseIssues.length) return { ok: false, code: "invalid_production_index", issues: baseIssues, message: "制作索引校验失败，未创建节点。" };
                    if (indexBase.scriptVersions.some((version) => version.status === "active") && args._activeVersionChangeAuthorized !== true) {
                        return { ok: false, code: "script_adoption_not_confirmed", message: "活动剧本必须有本轮用户明确采用指令，或先登记为candidate。" };
                    }
                    if (indexBase.scopes.some((scope) => scope.workItems.some((item) => item.reviewStatus !== "pending"))) {
                        return { ok: false, code: "review_not_confirmed", message: "新索引中的审核状态必须从pending开始，只能由用户明确审核后记录。" };
                    }
                    const index: ProductionIndex = {
                        ...indexBase,
                        scriptVersions: indexBase.scriptVersions.map((version) => version.status === "active" ? { ...version, decisionSource: "user_confirmed" } : version),
                    };
                    const node = createCanvasNode(CanvasNodeType.Text, nextNodeCenter(CanvasNodeType.Text, []), {
                        content: productionIndexReadableSummary(index),
                        status: NODE_STATUS_SUCCESS,
                        summary: `制作进度索引：${index.projectGoal}；保存剧本版本、分集范围、节点关系、审核状态和下一步。`,
                        continuationIndex: index,
                    });
                    node.title = "制作索引｜" + index.projectGoal.slice(0, 50);
                    node.width = 550;
                    node.height = 440;
                    const nextNodes = [...nodesRef.current, node];
                    const saveFailure = await persistProductionIndexNodes(nextNodes);
                    if (saveFailure) return saveFailure;
                    selectOnly(node.id);
                    return { ok: true, nodeId: node.id, index, message: "制作索引已建立并保存。" };
                }
                if (action.name === "update_production_index") {
                    const indexes = productionIndexNodes();
                    const nodeId = stringValue("nodeId");
                    if (indexes.length !== 1) return { ok: false, code: indexes.length ? "duplicate_production_index" : "production_index_not_found", nodeIds: indexes.map((node) => node.id), message: "更新要求画布中恰有一个制作索引。" };
                    const node = indexes[0];
                    if (node.id !== nodeId) return missingNodeResult(nodeId);
                    const current = node.metadata?.continuationIndex as ProductionIndex;
                    const currentIssues = productionIndexIssues(current);
                    const revision = checkProductionIndexRevision(current.revision, Number(args.expectedRevision));
                    if (!revision.ok) return { ...revision, index: current, message: "制作索引已被更新，请重新读取当前revision后再编辑。" };
                    const submitted = args.index as ProductionIndex;
                    if (!submitted || typeof submitted !== "object") return { ok: false, code: "invalid_production_index", message: "缺少制作索引对象。" };
                    const candidateBase: ProductionIndex = { ...structuredClone(submitted), revision: current.revision, updatedAt: new Date().toISOString() };
                    const candidateIssues = productionIndexIssues(candidateBase);
                    if (candidateIssues.length) return { ok: false, code: "invalid_production_index", issues: candidateIssues, message: "制作索引校验失败，未写入。修复失效引用后，用当前revision重新提交完整索引。" };
                    if (currentIssues.length && !canRepairProductionIndexReferences(currentIssues, candidateIssues)) {
                        return { ok: false, code: "invalid_current_index", nodeId, issues: currentIssues, message: "当前制作索引除失效节点引用外还存在其他结构错误，拒绝覆盖；请先修复返回的issues。" };
                    }
                    if (productionIndexActiveSelectionChanged(current, candidateBase) && args._activeVersionChangeAuthorized !== true) {
                        return { ok: false, code: "script_adoption_not_confirmed", message: "活动剧本变更没有通过本轮用户授权校验。" };
                    }
                    const oldReviews = new Map(current.scopes.flatMap((scope) => scope.workItems.map((item) => [item.workItemId, item.reviewStatus] as const)));
                    const nextReviews = new Map(candidateBase.scopes.flatMap((scope) => scope.workItems.map((item) => [item.workItemId, item.reviewStatus] as const)));
                    for (const [workItemId, status] of oldReviews) {
                        if (nextReviews.get(workItemId) !== status && (status !== "pending" || nextReviews.has(workItemId))) {
                            return { ok: false, code: "review_update_requires_user_tool", workItemId, message: "通用索引更新不能改变或删除已有work item的审核状态，请使用record_production_review并依据用户本轮指令。" };
                        }
                    }
                    if (candidateBase.scopes.some((scope) => scope.workItems.some((item) => !oldReviews.has(item.workItemId) && item.reviewStatus !== "pending"))) {
                        return { ok: false, code: "review_update_requires_user_tool", message: "新work item的审核状态必须为pending。" };
                    }
                    const index: ProductionIndex = {
                        ...candidateBase,
                        revision: revision.nextRevision,
                        updatedAt: new Date().toISOString(),
                        scriptVersions: candidateBase.scriptVersions.map((version) => version.status === "active" && !current.scriptVersions.some((old) => old.versionId === version.versionId && old.status === "active")
                            ? { ...version, decisionSource: "user_confirmed" }
                            : version),
                    };
                    const bodyPatch = productionIndexNodeTextPatch(node.metadata?.content, current, index);
                    const { preservedManualBody, ...textMetadata } = bodyPatch;
                    const nextNodes = nodesRef.current.map((item) => item.id === nodeId ? { ...item, metadata: { ...item.metadata, ...textMetadata, continuationIndex: index } } : item);
                    const saveFailure = await persistProductionIndexNodes(nextNodes);
                    if (saveFailure) return saveFailure;
                    return { ok: true, nodeId, revision: index.revision, index, repairedInvalidReferences: currentIssues.length > 0, preservedManualBody, message: currentIssues.length ? "制作索引的失效节点引用已修复并保存，其他结构、审核状态、活动剧本选择及手工正文均已保留。" : preservedManualBody ? "结构化制作索引已更新；手工维护的文本正文保持原样。" : "制作索引已更新并保存。" };
                }
                if (action.name === "record_production_review") {
                    const indexes = productionIndexNodes();
                    const nodeId = stringValue("nodeId");
                    const requestedStatus = stringValue("reviewStatus");
                    if (args._userReviewAuthorizedStatus !== requestedStatus) return { ok: false, code: "review_not_confirmed", message: "当前用户消息没有明确授权此审核状态，未写入。" };
                    if (indexes.length !== 1 || indexes[0].id !== nodeId) return { ok: false, code: "production_index_not_found", nodeIds: indexes.map((node) => node.id), message: "审核写入要求指定当前唯一的制作索引节点。" };
                    const current = indexes[0].metadata?.continuationIndex as ProductionIndex;
                    const revision = checkProductionIndexRevision(current.revision, Number(args.expectedRevision));
                    if (!revision.ok) return { ...revision, index: current, message: "制作索引已变化，请重新读取后再记录审核。" };
                    const scopeId = stringValue("scopeId"), workItemId = stringValue("workItemId");
                    const scope = current.scopes.find((item) => item.scopeId === scopeId);
                    const workItem = scope?.workItems.find((item) => item.workItemId === workItemId);
                    if (!scope || !workItem) return { ok: false, code: "work_item_not_found", scopeId, workItemId, message: "找不到对应的制作范围或work item。" };
                    const index: ProductionIndex = {
                        ...structuredClone(current),
                        revision: revision.nextRevision,
                        updatedAt: new Date().toISOString(),
                        scopes: current.scopes.map((item) => item.scopeId !== scopeId ? item : {
                            ...item,
                            workItems: item.workItems.map((entry) => entry.workItemId === workItemId ? { ...entry, reviewStatus: requestedStatus as "approved" | "revision_requested" } : entry),
                        }),
                    };
                    const issues = productionIndexIssues(index);
                    if (issues.length) return { ok: false, code: "invalid_production_index", issues, message: "审核更新导致索引校验失败，未写入。" };
                    const bodyPatch = productionIndexNodeTextPatch(indexes[0].metadata?.content, current, index);
                    const { preservedManualBody, ...textMetadata } = bodyPatch;
                    const nextNodes = nodesRef.current.map((item) => item.id === nodeId ? { ...item, metadata: { ...item.metadata, ...textMetadata, continuationIndex: index } } : item);
                    const saveFailure = await persistProductionIndexNodes(nextNodes);
                    if (saveFailure) return saveFailure;
                    return { ok: true, nodeId, scopeId, workItemId, reviewStatus: requestedStatus, revision: index.revision, preservedManualBody, message: preservedManualBody ? "已按用户本轮明确指令记录审核状态，手工维护的文本正文保持原样。" : "已按用户本轮明确指令记录审核状态。" };
                }
                if (action.name === "set_agent_state") {
                    const referencedNodeIds = [...stringValues("approvedNodeIds"), ...stringValues("referenceNodeIds")];
                    const missingNodeId = validateNodeIds(referencedNodeIds);
                    return missingNodeId ? missingNodeResult(missingNodeId) : { ok: true };
                }

                if (action.name === "get_canvas_summary") {
                    const summaryNodes = await hydrateAgentMediaDurations(nodesRef.current.slice(0, 120));
                    return {
                        ok: true,
                        project: { id: projectId, title: currentProject?.title || "未命名画布" },
                        selectedNodeIds: Array.from(selectedNodeIdsRef.current),
                        nodes: summaryNodes.map(canvasAgentNodeIndex),
                        totalNodes: nodesRef.current.length,
                        truncated: nodesRef.current.length > summaryNodes.length,
                        contextMode: "node_index",
                        connections: connectionsRef.current.slice(0, 240).map(c => ({ fromNodeId: c.fromNodeId, toNodeId: c.toNodeId })),
                    };
                }

                if (action.name === "get_selected_nodes") {
                    const selectedNodes = await hydrateAgentMediaDurations(nodesRef.current.filter((node) => selectedNodeIdsRef.current.has(node.id)));
                    return { ok: true, contextMode: "node_index", nodes: selectedNodes.map(canvasAgentNodeIndex) };
                }

                if (action.name === "query_canvas_nodes") {
                    const nodeId = stringValue("nodeId");
                    const keyword = stringValue("keyword").toLowerCase();
                    const keywords = Array.isArray(args.keywords)
                        ? [...new Set(args.keywords.filter((value: unknown): value is string => typeof value === "string").map((value: string) => value.trim().toLowerCase()).filter(Boolean))].slice(0, 12)
                        : [];
                    const searchTerms = [...new Set([keyword, ...keywords].filter(Boolean))];
                    const type = stringValue("type");
                    const page = Math.max(1, Math.floor(Number(args.page) || 1));
                    const pageSize = Math.max(1, Math.min(50, Math.floor(Number(args.pageSize) || 20)));
                    const filtered = nodesRef.current.flatMap((node) => {
                        if (nodeId && node.id !== nodeId) return [];
                        if (type && node.type !== type) return [];
                        const content = isCanvasImageNodeType(node.type) || node.type === CanvasNodeType.Video || node.type === CanvasNodeType.Audio ? "" : node.metadata?.content || "";
                        const searchable = `${node.title} ${content} ${node.metadata?.prompt || ""}`.toLowerCase();
                        const matchedKeywords = searchTerms.filter(term => searchable.includes(term));
                        if (searchTerms.length && !matchedKeywords.length) return [];
                        const entry = canvasAgentSearchIndex(node, matchedKeywords[0] || "");
                        return [{ ...entry, ...(matchedKeywords.length ? { matchedKeywords } : {}) }];
                    });
                    return {
                        ok: true,
                        items: filtered.slice((page - 1) * pageSize, page * pageSize),
                        total: filtered.length,
                        page,
                        pageSize,
                    };
                }

                if (action.name === "resolve_agent_media_assets") {
                    return { ok: true, ...resolveAgentMediaAssets(nodesRef.current, args.assets as Array<{ kind: "image" | "audio"; name: string; aliases?: string[] }>) };
                }

                if (action.name === "list_generation_capabilities") {
                    const config = await refreshCanvasAgentVideoConfig(agentEffectiveConfigRef.current);
                    return listCanvasGenerationCapabilities(config, {
                        capability: args.capability as "text" | "image" | "video" | "audio" | undefined,
                        keyword: stringValue("keyword"),
                        page: typeof args.page === "number" ? args.page : 1,
                        pageSize: typeof args.pageSize === "number" ? args.pageSize : 30,
                    });
                }

                if (action.name === "get_generation_config") {
                    const agentEffectiveConfig = await refreshCanvasAgentVideoConfig(agentEffectiveConfigRef.current);
                    const videoModel = agentEffectiveConfig.videoModel || agentEffectiveConfig.model;
                    const h3Number = h3WorkflowNumber(agentEffectiveConfig.videoWorkflowRef);
                    const h3 = canvasAgentH3Workflow(agentEffectiveConfig, h3Number);
                    const h3Settings = h3Number ? h3VideoSettings(h3, h3Number) : undefined;
                    const audioModel = agentEffectiveConfig.audioModel;
                    const audioConfig = { ...agentEffectiveConfig, model: audioModel, activeChannelId: agentEffectiveConfig.audioChannelId || agentEffectiveConfig.activeChannelId };
                    const speech = speechModelForConfig(audioConfig, audioModel);
                    const speechDefaults = speech ? speechValues(audioConfig, speech) : undefined;
                    const grokTts = isGrok2APITtsConfig(audioConfig, audioModel);
                    return {
                        ok: true,
                        capabilityCatalogTool: "list_generation_capabilities",
                        currentCapabilities: listCanvasGenerationCapabilities(agentEffectiveConfig, { currentOnly: true, pageSize: 100 }).capabilities,
                        models: {
                            text: agentEffectiveConfig.textModel || agentEffectiveConfig.model,
                            image: agentEffectiveConfig.imageModel || agentEffectiveConfig.model,
                            video: workflowDisplayName(agentEffectiveConfig, agentEffectiveConfig.videoWorkflowRef, videoModel),
                            audio: agentEffectiveConfig.audioModel,
                        },
                        imageQuality: agentEffectiveConfig.quality,
                        imageSize: agentEffectiveConfig.size,
                        videoQuality: h3Settings?.vquality || agentEffectiveConfig.vquality,
                        videoSize: h3Settings?.videoSize || agentEffectiveConfig.videoSize,
                        videoWorkflowRef: agentEffectiveConfig.videoWorkflowRef,
                        h3Workflow: h3Number ? h3 : undefined,
                        h3Workflows: canvasAgentH3Workflows(agentEffectiveConfig),
                        autoGenerateMedia: resolvedAgentConfig.autoGenerateMedia,
                        imageCount: 1,
                        videoSeconds: h3Number === 2 ? "跟随独立源视频" : h3Settings?.videoSeconds || agentEffectiveConfig.videoSeconds,
                        videoGenerateAudio: h3Number ? "true" : agentEffectiveConfig.videoGenerateAudio,
                        videoSupportsAudio: Boolean(h3Number) || supportsVideoAudioGeneration(videoModel),
                        compositionAvailable: true,
                        videoDuration: h3Number ? h3DurationCapabilities(h3) : canvasAgentVideoDurationHint(videoModel),
                        audioCapabilities: speech,
                        audioInstructions: agentEffectiveConfig.audioInstructions,
                        audioVoice: speechDefaults
                            ? speechDefaults.voice
                            : isGeminiTtsModel(audioModel) && isGeminiConfig(audioConfig, audioModel)
                              ? agentEffectiveConfig.geminiTtsVoice
                              : isGlmTtsModel(audioModel)
                                ? agentEffectiveConfig.glmTtsVoice
                                : grokTts
                                  ? agentEffectiveConfig.grokTtsVoice
                                  : agentEffectiveConfig.audioVoice,
                        audioLanguage: grokTts ? agentEffectiveConfig.grokTtsLanguage : "",
                        audioFormat: speechDefaults ? speechDefaults.format : isGlmTtsModel(audioModel) ? agentEffectiveConfig.glmTtsFormat : grokTts ? agentEffectiveConfig.grokTtsFormat : agentEffectiveConfig.audioFormat,
                        audioSpeed: speechDefaults ? String(speechDefaults.speed ?? "") : isGlmTtsModel(audioModel) ? agentEffectiveConfig.glmTtsSpeed : grokTts ? agentEffectiveConfig.grokTtsSpeed : agentEffectiveConfig.audioSpeed,
                    };
                }

                if (action.name === "get_node") {
                    const nodeId = stringValue("nodeId");
                    const node = getNode(nodeId);
                    if (!node) return missingNodeResult(nodeId);
                    const [hydratedNode] = await hydrateAgentMediaDurations([node]);
                    const offset = typeof args.textOffset === "number" ? Math.max(0, Math.floor(args.textOffset)) : 0;
                    const limit = typeof args.textLimit === "number" ? Math.min(12000, Math.max(1, Math.floor(args.textLimit))) : 4000;
                    const content = hydratedNode.type === CanvasNodeType.Text ? hydratedNode.metadata?.content || "" : "";
                    return { ok: true, node: { ...canvasAgentNodeDetails(hydratedNode), ...(hydratedNode.type === CanvasNodeType.Text ? {
                        text: content.slice(offset, offset + limit), textLength: content.length, textOffset: offset,
                        nextTextOffset: offset + limit < content.length ? offset + limit : null,
                    } : {}) } };
                }

                if (action.name === "get_upstream_nodes" || action.name === "get_downstream_nodes" || action.name === "get_connected_nodes") {
                    const nodeId = stringValue("nodeId");
                    if (!getNode(nodeId)) return missingNodeResult(nodeId);
                    const upstreamIds = connectionsRef.current.filter((connection) => connection.toNodeId === nodeId).map((connection) => connection.fromNodeId);
                    const downstreamIds = connectionsRef.current.filter((connection) => connection.fromNodeId === nodeId).map((connection) => connection.toNodeId);
                    const upstream = (await hydrateAgentMediaDurations(nodesRef.current.filter((node) => upstreamIds.includes(node.id)))).map(canvasAgentNodeSummary);
                    const downstream = (await hydrateAgentMediaDurations(nodesRef.current.filter((node) => downstreamIds.includes(node.id)))).map(canvasAgentNodeSummary);
                    if (action.name === "get_upstream_nodes") return { ok: true, nodes: upstream };
                    if (action.name === "get_downstream_nodes") return { ok: true, nodes: downstream };
                    return { ok: true, upstream, downstream };
                }

                if (action.name === "get_generation_task" || action.name === "get_media_task_status") {
                    const nodeId = stringValue("nodeId");
                    const node = getNode(nodeId);
                    if (!node) return missingNodeResult(nodeId);
                    if (node.type === CanvasNodeType.Composition) return { ok: true, task: await compositionTasks.query(nodeId), node: canvasAgentNodeSummary(node) };
                    if (![CanvasNodeType.Image, CanvasNodeType.Panorama, CanvasNodeType.Video, CanvasNodeType.Audio].includes(node.type)) {
                        return { ok: false, code: "not_media_node", message: "节点 " + nodeId + " 不是媒体节点" };
                    }
                    const [hydratedNode] = await hydrateAgentMediaDurations([node]);
                    return { ok: true, ...canvasAgentTaskSummary(hydratedNode) };
                }

                if (action.name === "create_primary_script_node" || action.name === "create_text_node") {
                    const sourceNodeIds = stringValues("sourceNodeIds");
                    const missingNodeId = validateNodeIds(sourceNodeIds);
                    if (missingNodeId) return missingNodeResult(missingNodeId);
                    const sourceNodes = sourceNodeIds.map((nodeId) => getNode(nodeId)!);
                    const content = stringValue("content");
                    const nodeSize = action.name === "create_primary_script_node" ? AGENT_PRIMARY_SCRIPT_NODE_SIZE : undefined;
                    const nodeCenter = nextNodeCenter(CanvasNodeType.Text, sourceNodes, nodeSize);
                    const node = createCanvasNode(CanvasNodeType.Text, nodeCenter, {
                        content,
                        prompt: content,
                        status: NODE_STATUS_SUCCESS,
                    });
                    if (nodeSize) {
                        node.position = { x: nodeCenter.x - nodeSize.width / 2, y: nodeCenter.y - nodeSize.height / 2 };
                        node.width = nodeSize.width;
                        node.height = nodeSize.height;
                    }
                    node.title = stringValue("title") || content.slice(0, 32) || "文本";
                    const createdConnections = sourceNodeIds.map((sourceNodeId) => ({ id: nanoid(), fromNodeId: sourceNodeId, toNodeId: node.id }));
                    commitNodes([...nodesRef.current, node]);
                    commitConnections([...connectionsRef.current, ...createdConnections]);
                    selectOnly(node.id);
                    const projectTitle = stringValue("projectTitle");
                    if (action.name === "create_primary_script_node" && autoTitlePending) {
                        renameProject(projectId, projectTitle);
                    }
                    return { ok: true, nodeId: node.id, connectionIds: createdConnections.map((connection) => connection.id), node: canvasAgentNodeSummary(getNode(node.id) || node) };
                }

                if (action.name === "update_text_node") {
                    const nodeId = stringValue("nodeId");
                    const node = getNode(nodeId);
                    if (!node) return missingNodeResult(nodeId);
                    if (node.type !== CanvasNodeType.Text) return { ok: false, code: "invalid_node_type", message: "只能用 update_text_node 修改文本节点" };
                    const title = stringValue("title");
                    const content = stringValue("content");
                    const nextNodes = nodesRef.current.map((item) =>
                        item.id === nodeId
                            ? {
                                  ...item,
                                  title: title || item.title,
                                  metadata: content ? { ...item.metadata, content, prompt: content, status: NODE_STATUS_SUCCESS, errorDetails: undefined } : item.metadata,
                              }
                            : item,
                    );
                    commitNodes(nextNodes);
                    return { ok: true, nodeId, node: canvasAgentNodeSummary(getNode(nodeId)!) };
                }

                if (action.name === "update_node") {
                    const nodeId = stringValue("nodeId");
                    if (!getNode(nodeId)) return missingNodeResult(nodeId);
                    const nextNodes = nodesRef.current.map((node) =>
                        node.id === nodeId ? { ...node, title: stringValue("title") || node.title, metadata: { ...node.metadata, titleCustomized: Boolean(stringValue("title").trim()) || node.metadata?.titleCustomized } } : node,
                    );
                    commitNodes(nextNodes);
                    return { ok: true, nodeId, node: canvasAgentNodeSummary(getNode(nodeId)!) };
                }

                if (action.name === "delete_node") {
                    const nodeId = stringValue("nodeId");
                    if (!getNode(nodeId)) return missingNodeResult(nodeId);
                    const beforeNodeIds = nodesRef.current.map((node) => node.id);
                    deleteNodes(new Set([nodeId]));
                    const remainingNodeIds = new Set(nodesRef.current.map((node) => node.id));
                    return { ok: true, deletedNodeIds: beforeNodeIds.filter((id) => !remainingNodeIds.has(id)) };
                }

                if (action.name === "create_connection") {
                    const fromNodeId = stringValue("fromNodeId");
                    const toNodeId = stringValue("toNodeId");
                    const fromNode = getNode(fromNodeId);
                    const toNode = getNode(toNodeId);
                    if (!fromNode) return missingNodeResult(fromNodeId);
                    if (!toNode) return missingNodeResult(toNodeId);
                    if (fromNodeId === toNodeId) return { ok: false, code: "self_connection", message: "节点不能连接到自身" };
                    if (fromNode.type === CanvasNodeType.Config && toNode.type === CanvasNodeType.Config) {
                        return { ok: false, code: "invalid_connection", message: "配置节点之间不能连接" };
                    }
                    const existing = connectionsRef.current.find((connection) => connection.fromNodeId === fromNodeId && connection.toNodeId === toNodeId);
                    if (existing) return { ok: true, connectionId: existing.id, alreadyExists: true };
                    const connection = { id: nanoid(), fromNodeId, toNodeId };
                    commitConnections([...connectionsRef.current, connection]);
                    return { ok: true, connectionId: connection.id };
                }

                if (action.name === "delete_connection") {
                    const connectionId = stringValue("connectionId");
                    if (!connectionsRef.current.some((connection) => connection.id === connectionId)) {
                        return { ok: false, code: "connection_not_found", message: "找不到连线 " + connectionId };
                    }
                    deleteConnection(connectionId);
                    return { ok: true, deletedConnectionId: connectionId };
                }

                if (action.name === "create_group") {
                    const requestedNodeIds = stringValues("nodeIds");
                    const missingNodeId = validateNodeIds(requestedNodeIds);
                    if (missingNodeId) return missingNodeResult(missingNodeId);
                    const title = stringValue("title");
                    const episodeNumber = title.match(/第\s*(\d+)\s*集/)?.[1];
                    let nodeIds = requestedNodeIds;
                    let excludedNodeIds: string[] = [];
                    if (episodeNumber) {
                        const episodeOnly = new RegExp(`第\\s*0*${Number(episodeNumber)}\\s*集`);
                        const sharedAsset = /共用|跨集|常驻|公共|通用|共享/;
                        const isMovableEpisodeNode = (node: CanvasNodeData) => {
                            if (node.type === CanvasNodeType.Group || node.type === CanvasNodeType.Config || node.type === CanvasNodeType.Director) return false;
                            const label = `${node.title || ""} ${node.metadata?.summary || ""}`;
                            if (!episodeOnly.test(label) || sharedAsset.test(label)) return false;
                            if (!node.metadata?.groupId) return true;
                            const parent = nodesRef.current.find(candidate => candidate.id === node.metadata?.groupId);
                            return node.type === CanvasNodeType.Text && (parent?.title || "").includes("未制作剧本原文节点组");
                        };
                        const existingEpisodeGroup = nodesRef.current.find((node) => node.type === CanvasNodeType.Group && episodeOnly.test(node.title || ""));
                        if (existingEpisodeGroup) {
                            if (existingEpisodeGroup.metadata?.groupId) {
                                return { ok: false, code: "episode_group_is_nested", message: `第${episodeNumber}集已有嵌套组，不会再创建第二组或自动移组；请先在画布中整理现有分组` };
                            }
                            const existingNodeIds = nodesRef.current.filter((node) => node.metadata?.groupId === existingEpisodeGroup.id).map((node) => node.id);
                            const eligible = new Set(nodesRef.current.filter(isMovableEpisodeNode).map(node => node.id));
                            const addNodeIds = requestedNodeIds.filter(nodeId => eligible.has(nodeId) && !existingNodeIds.includes(nodeId));
                            excludedNodeIds = requestedNodeIds.filter(nodeId => !eligible.has(nodeId));
                            if (addNodeIds.length) {
                                const nextNodes = nodesRef.current.map(node => addNodeIds.includes(node.id) ? { ...node, metadata: { ...node.metadata, groupId: existingEpisodeGroup.id } } : node);
                                commitNodes(nextNodes);
                            }
                            const combinedNodeIds = [...existingNodeIds, ...addNodeIds];
                            return { ok: true, code: addNodeIds.length ? "episode_group_extended" : "episode_group_exists", alreadyExists: true, groupId: existingEpisodeGroup.id, nodeIds: combinedNodeIds, addedNodeIds: addNodeIds, ...(excludedNodeIds.length ? { excludedNodeIds, message: `第${episodeNumber}集复用了原有组并并入${addNodeIds.length}个节点；${excludedNodeIds.length}个共用、异集或其他组节点未移动` } : { message: `第${episodeNumber}集复用了原有组，当前共${combinedNodeIds.length}个成员；直接整理返回的成员ID` }) };
                        }
                        const eligible = new Set(nodesRef.current.filter(isMovableEpisodeNode).map((node) => node.id));
                        nodeIds = requestedNodeIds.filter((nodeId) => eligible.has(nodeId));
                        excludedNodeIds = requestedNodeIds.filter((nodeId) => !eligible.has(nodeId));
                        if (nodeIds.length < 2) {
                            return { ok: false, code: "episode_group_candidates_insufficient", message: `第${episodeNumber}集分组只收标题明确属于本集且未分组的专用节点；共跳过${excludedNodeIds.length}个共用、异集或已分组节点，剩余不足2个，未创建分组。`, excludedNodeIds };
                        }
                    }
                    const selectedNodes = nodesRef.current.filter((node) => nodeIds.includes(node.id));
                    if (selectedNodes.some((node) => node.type === CanvasNodeType.Group)) {
                        return { ok: false, code: "nested_group_not_supported", message: "不能把已有 group 放进新 group；每集只保留一个顶层组，不创建套组" };
                    }
                    if (selectedNodes.some((node) => node.metadata?.groupId && !(episodeNumber && node.type === CanvasNodeType.Text && (nodesRef.current.find(parent => parent.id === node.metadata?.groupId)?.title || "").includes("未制作剧本原文节点组")))) {
                        return { ok: false, code: "node_already_grouped", message: "至少一个节点已经属于其他组；不会重复分组或自动迁移，请只传尚未分组的本集专用节点" };
                    }
                    const groupId = createGroupFromSelection(nodeIds, Boolean(episodeNumber));
                    if (!groupId) return { ok: false, code: "invalid_group", message: "分组至少需要两个未分组的普通节点；没有创建或修改分组" };
                    if (title || typeof args.summary === "string") {
                        const nextNodes = nodesRef.current.map((node) => (node.id === groupId ? { ...node, title: title || node.title, metadata: { ...node.metadata, ...(typeof args.summary === "string" ? { summary: stringValue("summary") } : {}) } } : node));
                        commitNodes(nextNodes);
                    }
                    return { ok: true, groupId, nodeIds, ...(excludedNodeIds.length ? { excludedNodeIds, message: `已创建本集专用组，跳过${excludedNodeIds.length}个共用、异集或已分组节点` } : {}) };
                }

                if (action.name === "arrange_nodes") {
                    const requestedIds = stringValues("nodeIds");
                    const missingNodeId = validateNodeIds(requestedIds);
                    if (missingNodeId) return missingNodeResult(missingNodeId);
                    const result = arrangeAgentNodes(nodesRef.current, requestedIds, args.layout as "grid" | "row" | "column" | undefined, args.columns as number | undefined);
                    commitNodes(result.nodes);
                    return { ok: true, arrangedNodeIds: result.arrangedNodeIds, movedNodeIds: result.movedNodeIds, layout: args.layout || "grid", gridSize: 48 };
                }

                if (action.name === "generate_image" || action.name === "edit_image" || action.name === "generate_video" || action.name === "generate_audio") {
                    const mode: CanvasNodeGenerationMode = action.name === "generate_video" ? "video" : action.name === "generate_audio" ? "audio" : "image";
                    const targetType = mode === "video" ? CanvasNodeType.Video : mode === "audio" ? CanvasNodeType.Audio : CanvasNodeType.Image;
                    const sourceNodeIds = stringValues("sourceNodeIds");
                    const missingNodeId = validateNodeIds(sourceNodeIds);
                    if (missingNodeId) return { ...missingNodeResult(missingNodeId), stage: "reference_validation", submitted: false, referenceNodeId: missingNodeId };
                    const sourceNodes = sourceNodeIds.map((nodeId) => getNode(nodeId)!);
                    if (action.name === "edit_image" && !sourceNodes.some((node) => isCanvasImageNodeType(node.type) && Boolean(node.metadata?.content))) {
                        return { ok: false, stage: "reference_validation", submitted: false, code: "image_reference_required", message: "图片编辑需要至少一个已有内容的图片节点" };
                    }

                    const existingVideo = mode === "video" && stringValue("nodeId") ? getNode(stringValue("nodeId")) : undefined;
                    if (mode === "video" && stringValue("nodeId") && existingVideo?.type !== CanvasNodeType.Video) return { ok: false, stage: "node_sync", submitted: false, nodeId: stringValue("nodeId"), code: "node_not_found", message: "找不到指定的视频节点 " + stringValue("nodeId") };
                    if (existingVideo && (Boolean(nodeTaskRunsRef.current.get(existingVideo.id)?.submission) || ["loading", "stopping"].includes(existingVideo.metadata?.status || ""))) return { ok: false, stage: "node_sync", submitted: false, nodeId: existingVideo.id, code: "node_busy", message: "该视频节点仍有任务运行，请等待或停止后再修改" };
                    const videoConfig = mode === "video" ? await refreshCanvasAgentVideoConfig(agentEffectiveConfigRef.current) : agentEffectiveConfig;
                    let h3Selection: ReturnType<typeof resolveCanvasAgentH3> | undefined;
                    try {
                        if (mode === "video") h3Selection = resolveCanvasAgentH3(existingVideo?.metadata?.h3Workflow ? { ...videoConfig, videoWorkflowRef: existingVideo.metadata.workflowRef, h3Workflow: existingVideo.metadata.h3Workflow } : videoConfig, args, sourceNodes);
                    } catch (error) {
                        return { ok: false, stage: "input_validation", submitted: false, code: "h3_input_invalid", nodeId: existingVideo?.id, message: error instanceof Error ? error.message : "H3 工作流输入无效" };
                    }
                    const generationConfig = buildGenerationConfig(videoConfig, undefined, mode);
                    const agentWorkflowRef = mode === "image" ? agentEffectiveConfig.imageWorkflowRef : mode === "video" ? h3Selection?.ref : agentEffectiveConfig.audioWorkflowRef;
                    if (h3Selection?.h3)
                        Object.assign(generationConfig, h3Selection.settings, {
                            h3Workflow: h3Selection.h3,
                            model: workflowDisplayName(videoConfig, agentWorkflowRef),
                            videoChannelId: agentWorkflowRef!.channelId,
                            activeChannelId: agentWorkflowRef!.channelId,
                            videoGenerateAudio: "true",
                        });
                    if (!agentWorkflowRef && (!generationConfig.model || !isAiConfigReady(generationConfig, generationConfig.model))) {
                        return { ok: false, stage: "model_configuration", submitted: false, code: "model_not_configured", message: (mode === "video" ? "视频" : mode === "audio" ? "音频" : "图片") + "生成未提交，" + modelConfigurationIssue(generationConfig, generationConfig.model) };
                    }
                    if (agentWorkflowRef && !useUserStore.getState().token) return { ok: false, stage: "authentication", submitted: false, code: "login_required", message: "工作流生成需要先登录" };

                    const prompt = stringValue("prompt");
                    const metadata: CanvasNodeMetadata = {
                        prompt,
                        excludeUpstreamText: true,
                        status: "idle",
                        model: generationConfig.model,
                        workflowRef: agentWorkflowRef,
                        channelId: mode === "video" ? generationConfig.videoChannelId : mode === "audio" ? generationConfig.audioChannelId : generationConfig.imageChannelId,
                        size: h3Selection?.h3 ? generationConfig.size : stringValue("size") || generationConfig.size,
                    };
                    if (mode === "image") {
                        metadata.quality = generationConfig.quality;
                        metadata.count = typeof args.count === "number" ? Math.max(1, Math.floor(args.count)) : 1;
                    }
                    if (mode === "video") {
                        metadata.spokenText = normalizeSpokenText(stringValue("spokenText")) || undefined;
                        metadata.videoDialogue = args.videoDialogue as CanvasNodeMetadata["videoDialogue"];
                        if (h3Selection?.number && !metadata.videoDialogue) return { ok: false, stage: "dialogue_validation", submitted: false, code: "video_dialogue_required", message: "新 H3 视频请填写 videoDialogue：有对白填写角色与逐句台词，无对白填写 version=1, mode=silent, speakers=[], lines=[]；不要把台词只放 prompt。" };
                        if (metadata.videoDialogue && !h3Selection?.number) return { ok: false, stage: "dialogue_validation", submitted: false, code: "video_dialogue_backend", message: "角色对白目前仅支持 H3 部署工作流" };
                        metadata.vquality = generationConfig.vquality;
                        const seconds = h3Selection?.h3 ? Number(generationConfig.videoSeconds) : typeof args.seconds === "number" ? args.seconds : Number(generationConfig.videoSeconds);
                        const durationError = agentWorkflowRef ? "" : validateCanvasAgentVideoSeconds(generationConfig.model, seconds);
                        if (durationError) return { ok: false, stage: "input_validation", submitted: false, code: "unsupported_duration", message: durationError, supported: canvasAgentVideoDurationHint(generationConfig.model) };
                        const generateAudio = typeof args.generateAudio === "boolean" ? args.generateAudio : generationConfig.videoGenerateAudio === "true";
                        if (!agentWorkflowRef && generateAudio && !supportsVideoAudioGeneration(generationConfig.model)) {
                            return { ok: false, stage: "input_validation", submitted: false, code: "video_audio_not_supported", message: "当前全局视频模型不支持视频原生声音" };
                        }
                        metadata.seconds = String(seconds);
                        metadata.generateAudio = String(generateAudio);
                        if (h3Selection?.h3) {
                            metadata.h3Workflow = generationConfig.h3Workflow;
                            metadata.h3SourceVideo = h3Selection.sourceVideo;
                            metadata.h3SourceVideoNodeId = h3Selection.sourceVideoNodeId;
                        }
                    }
                    if (mode === "audio") {
                        const speech = speechModelForConfig(generationConfig, generationConfig.model);
                        if (speech) {
                            const voice = stringValue("voice");
                            if (voice && speech.mode === "preset" && !speech.voices?.some((item) => item.id === voice)) {
                                return { ok: false, stage: "input_validation", submitted: false, code: "unsupported_voice", message: "请使用当前模型音色列表中的真实 ID", voices: speech.voices };
                            }
                            const values = speechValues({ ...generationConfig, ...(voice ? { audioVoice: voice } : {}) }, speech);
                            metadata.audioVoice = speech.mode === "preset" ? values.voice : "";
                            metadata.audioFormat = values.format;
                            metadata.audioSpeed = values.speed === undefined ? "" : String(values.speed);
                            metadata.audioInstructions = speech.instructions ? stringValue("instructions") || generationConfig.audioInstructions : "";
                        } else if (isGeminiTtsModel(generationConfig.model) && isGeminiConfig(generationConfig, generationConfig.model)) {
                            metadata.geminiTtsVoice = stringValue("voice") || generationConfig.geminiTtsVoice;
                        } else if (isGlmTtsModel(generationConfig.model)) {
                            metadata.glmTtsVoice = stringValue("voice") || generationConfig.glmTtsVoice;
                            metadata.glmTtsFormat = generationConfig.glmTtsFormat;
                            metadata.glmTtsSpeed = generationConfig.glmTtsSpeed;
                        } else if (isGrok2APITtsConfig(generationConfig, generationConfig.model)) {
                            metadata.grokTtsVoice = stringValue("voice") || generationConfig.grokTtsVoice;
                            metadata.grokTtsLanguage = generationConfig.grokTtsLanguage;
                            metadata.grokTtsFormat = generationConfig.grokTtsFormat;
                            metadata.grokTtsSpeed = generationConfig.grokTtsSpeed;
                        } else {
                            metadata.audioVoice = stringValue("voice") || generationConfig.audioVoice;
                            metadata.audioInstructions = stringValue("instructions") || generationConfig.audioInstructions;
                        }
                    }

                    const layoutSourceNodes = sourceNodes;
                    // Reserve the final aspect-ratio footprint before collision testing, for images as well as video.
                    const reservedSize = mode === "video" ? videoNodeSizeFromRatio(metadata.size || "")
                        : mode === "image" ? nodeSizeFromRatio(metadata.size || "", NODE_DEFAULT_SIZE[CanvasNodeType.Image].width, NODE_DEFAULT_SIZE[CanvasNodeType.Image].height) || undefined : undefined;
                    let node = existingVideo ? { ...existingVideo, metadata: { ...existingVideo.metadata, ...metadata, videoPrompt: undefined, videoPromptEdited: true, spokenText: undefined, clientTaskId: undefined, videoTaskId: undefined, progress: undefined, errorDetails: undefined, taskRecovery: undefined } } : createCanvasNode(targetType, nextNodeCenter(targetType, layoutSourceNodes, reservedSize), metadata);
                    if (mode === "image" || mode === "video") node = applyNodeConfigPatch(node, { size: metadata.size });
                    if (!existingVideo && (mode === "image" || mode === "video")) {
                        const center = nextNodeCenter(targetType, layoutSourceNodes, { width: node.width, height: node.height });
                        node.position = { x: center.x - node.width / 2, y: center.y - node.height / 2 };
                    }
                    node.title = mode === "image" ? stringValue("title").trim() || characterTitleFromPrompt(prompt) || "图片" : stringValue("title") || prompt.slice(0, 32) || (mode === "video" ? "视频" : "音频");
                    if (mode === "image") node.metadata = { ...node.metadata, titleCustomized: Boolean(stringValue("title").trim()) };
                    const createdConnections = sourceNodeIds.map((sourceNodeId) => ({ id: nanoid(), fromNodeId: sourceNodeId, toNodeId: node.id }));
                    const singingReferenceIds=new Set(metadata.videoDialogue?.mode==="singing"?metadata.videoDialogue.speakers.map(s=>s.audioNodeId).filter(Boolean):[]);
                    const markedNodes=singingReferenceIds.size?nodesRef.current.map(item=>singingReferenceIds.has(item.id)?{...item,metadata:{...item.metadata,audioPurpose:"generation_reference" as const}}:item):nodesRef.current;
                    commitNodes(existingVideo ? markedNodes.map(item => item.id === node.id ? node : item) : [...markedNodes, node]);
                    commitConnections([...connectionsRef.current.filter(connection => !existingVideo || connection.toNodeId !== node.id), ...createdConnections]);
                    selectOnly(node.id);
                    const videoSelection =
                        mode === "video"
                            ? { videoBackend: h3Selection?.number ? `h3-${h3Selection.number}` : agentWorkflowRef ? "current" : "api", workflowRef: agentWorkflowRef, h3Workflow: h3Selection?.h3, sourceVideoNodeId: h3Selection?.sourceVideoNodeId }
                            : {};

                    if (!resolvedAgentConfig.autoGenerateMedia) {
                        return {
                            ok: true,
                            code: "auto_generation_disabled",
                            stage: "draft",
                            message: existingVideo ? "自动生成已关闭，现有视频节点已更新，尚未提交生成" : "自动生成已关闭，媒体节点已创建并完成参数配置，尚未提交生成",
                            node: canvasAgentNodeIndex(getNode(node.id) || node),
                            reusedExistingNode: Boolean(existingVideo),
                            ...videoSelection,
                            submitted: false,
                            nodeId: node.id,
                            createdNodeIds: existingVideo ? [] : [node.id],
                            connectionIds: createdConnections.map((connection) => connection.id),
                            type: node.type,
                            status: "idle",
                        };
                    }

                    const generationResult = await handleGenerateNode(node.id, mode, prompt);
                    await new Promise<void>((resolve) => setTimeout(resolve, 0));
                    const generatedNode = getNode(node.id) || node;
                    const createdNodeIds = [...(existingVideo ? [] : [node.id]), ...connectionsRef.current.filter((connection) => connection.fromNodeId === node.id).map((connection) => connection.toNodeId)].filter(
                        (nodeId, index, values) => values.indexOf(nodeId) === index && Boolean(getNode(nodeId)),
                    );
                    const task = canvasAgentTaskSummary(generatedNode);
                    // 直接使用本次调用结果，避免 React 尚未回写时把旧的 idle/loading 当成提交回执。
                    if (generationResult?.blocked) {
                        return { ok: false, status: "error", ...generationResult, submitted: "submitted" in generationResult ? generationResult.submitted : false, nodeId: node.id, createdNodeIds,
                            connectionIds: createdConnections.map(connection => connection.id), ...videoSelection };
                    }
                    if (generatedNode.metadata?.status === NODE_STATUS_ERROR) {
                        return {
                            ok: false,
                            code: "generation_failed",
                            stage: "task_result",
                            submitted: Boolean(task.taskId),
                            ...videoSelection,
                            message: generationErrorMessage(generatedNode.metadata.errorDetails),
                            nodeId: node.id,
                            createdNodeIds,
                            connectionIds: createdConnections.map((connection) => connection.id),
                            ...task,
                        };
                    }
                    if (task.status === "idle" && generationResult && "taskId" in generationResult && generationResult.taskId)
                        return { ok: true, submitted: true, ...videoSelection, nodeId: node.id, createdNodeIds, ...task, taskId: generationResult.taskId, status: generationResult.status };
                    if (task.status === "idle" || task.status === "stopping" || task.status === "stopped")
                        return { ok: false, code: "generation_state_unresolved", stage: "post_generation_state_check", message: `节点 ${node.id} 状态为 ${task.status}，无法确认提交结果，请先查询任务，避免重复提交。`, submitted: null, nodeId: node.id, createdNodeIds, ...videoSelection, ...task };
                    return {
                        ok: true,
                        submitted: true,
                        ...videoSelection,
                        nodeId: node.id,
                        createdNodeIds,
                        connectionIds: createdConnections.map((connection) => connection.id),
                        ...task,
                    };
                }

                return { ok: false, code: "unsupported_tool", message: "未实现工具 " + action.name };
            } catch (error) {
                if (["generate_image", "edit_image", "generate_video", "generate_audio"].includes(action.name)) {
                    return { ok: false, submitted: null, stage: "tool_execution", code: "generation_tool_error", nodeId: stringValue("nodeId") || undefined, message: error instanceof Error && error.message ? error.message : "生成工具异常退出，未取得提交回执，请先查询原任务" };
                }
                return { ok: false, code: "tool_error", message: error instanceof Error ? error.message : "画布工具执行失败" };
            }
        },
        [
            agentEffectiveConfig,
            compositionTasks,
            captureVideoNodeFrame,
            createGroupFromSelection,
            currentProject?.title,
            deleteConnection,
            deleteNodes,
            getCanvasCenter,
            handleGenerateNode,
            isAiConfigReady,
            projectId,
            renameProject,
            resolvedAgentConfig.autoGenerateMedia,
            updateProject,
        ],
    );

    const handleRetryNode = useCallback(
        async (node: CanvasNodeData) => {
            if (node.type === CanvasNodeType.Composition) {
                await compositionTasks.submit(node.id);
                return;
            }
            node = nodesRef.current.find((item) => item.id === node.id) || node;
            const failedImageTaskId = isCanvasImageNodeType(node.type) ? node.metadata?.imageTaskId : undefined;
            if (failedImageTaskId && /生成结果保存失败|结果保存对象存储失败|图片已生成.*保存失败/.test(node.metadata?.errorDetails || "")) {
                const startedAt = Date.now();
                setNodes((prev) => prev.map((item) => item.id === node.id ? { ...item, metadata: { ...item.metadata, status: NODE_STATUS_LOADING, errorDetails: undefined, progress: 95, startedAt } } : item));
                try {
                    const task = await recoverCanvasImageTask(failedImageTaskId);
                    setNodes((prev) => applyCanvasImageTaskUpdate(prev, node.id, task, startedAt, { width: node.width, height: node.height }, failedImageTaskId));
                    if (task.url || task.image_url) setConnections((prev) => applyCanvasImageTaskConnections(prev, node.id, task));
                } catch (error) {
                    const errorDetails = error instanceof Error ? error.message : "原图归档恢复失败，未重新调用生成模型";
                    setNodes((prev) => prev.map((item) => item.id === node.id ? { ...item, metadata: { ...item.metadata, status: NODE_STATUS_ERROR, errorDetails } } : item));
                    message.error(errorDetails);
                }
                return;
            }
            if (shouldRouteVideoRegeneration(node)) {
                await handleGenerateNode(node.id, "video", node.metadata?.prompt || "");
                return;
            }
            const singingRetry = node.type === CanvasNodeType.Audio ? soulXSingerRetryInput(node.metadata) : null;
            if (singingRetry) {
                const sourceAudio = nodesRef.current.find((item) => item.id === singingRetry.sourceAudioNodeId);
                const voiceReference = nodesRef.current.find((item) => item.id === singingRetry.voiceReferenceNodeId);
                for (const [label, reference] of [["原唱", sourceAudio], ["目标音色参考", voiceReference]] as const) {
                    if (!reference || reference.type !== CanvasNodeType.Audio || !reference.metadata?.storageKey?.startsWith("server:") || reference.metadata.status !== NODE_STATUS_SUCCESS || !reference.metadata.content) {
                        message.error(`${label}素材不存在或未归档，无法重试歌声音色转换`);
                        return;
                    }
                }
                const taskId = `client_audio_task_${nanoid()}`;
                const startedAt = Date.now();
                const runToken = Symbol();
                runningRequestRef.current = runToken;
                setRunningNodeId(node.id);
                setNodes((prev) => prev.map((item) => item.id === node.id ? {
                    ...item,
                    metadata: {
                        ...item.metadata,
                        status: NODE_STATUS_LOADING,
                        errorDetails: undefined,
                        content: undefined,
                        storageKey: "",
                        progress: 0,
                        startedAt,
                        clientTaskId: taskId,
                        audioTaskId: taskId,
                        audioTaskResultId: undefined,
                        taskBackend: undefined,
                        taskRecovery: undefined,
                    },
                } : item));
                try {
                    const task = await submitNodeTask(node.id, taskId, (signal, onServerTask) => createCanvasSingingVoiceTask({
                        sourceStorageKey: sourceAudio!.metadata!.storageKey!,
                        voiceReferenceStorageKey: voiceReference!.metadata!.storageKey!,
                        sourceHasAccompaniment: singingRetry.sourceHasAccompaniment,
                        voiceReferenceHasAccompaniment: singingRetry.voiceReferenceHasAccompaniment,
                    }, { signal, onServerTask, nodeId: node.id, sourceId: projectId, clientTaskId: taskId }));
                    if (isNodeTaskActive(node.id, taskId)) setNodes((prev) => applyCanvasAudioTaskUpdate(prev, node.id, task, startedAt, taskId));
                } catch (error) {
                    if (isNodeTaskActive(node.id, taskId)) {
                        const errorDetails = error instanceof Error ? error.message : "歌声音色转换失败";
                        setNodes((prev) => prev.map((item) => item.id === node.id && item.metadata?.clientTaskId === taskId ? { ...item, metadata: { ...item.metadata, status: NODE_STATUS_ERROR, durationMs: Date.now() - startedAt, errorDetails } } : item));
                        message.error(error instanceof Error ? error.message : "歌声音色转换失败");
                    }
                } finally {
                    if (runningRequestRef.current === runToken) setRunningNodeId(null);
                }
                return;
            }
            const sourceNode = node.type === CanvasNodeType.Video || (node.type === CanvasNodeType.Audio && node.metadata?.referenceAudioNodeId) ? node : findRetrySourceNode(node.id, nodesRef.current, connectionsRef.current) || node;
            const retryWorkflowRef = node.metadata?.workflowRef;
            const batchPrimaryId = retryWorkflowRef && isCanvasImageNodeType(node.type) && node.metadata?.isBatchRoot ? node.metadata.primaryImageId : undefined;
            const retryTargetId = batchPrimaryId && nodesRef.current.some((item) => item.id === batchPrimaryId) ? batchPrimaryId : node.id;
            const retryBatchRootId = isCanvasImageNodeType(node.type) ? (retryTargetId === node.id ? node.metadata?.batchRootId : node.id) : undefined;
            const retryBatchRoot = retryBatchRootId ? nodesRef.current.find((item) => item.id === retryBatchRootId) : null;
            const retryMirrorsRoot = retryBatchRoot?.metadata?.primaryImageId === retryTargetId;
            const isPanorama = isPanoramaNodeType(node.type);
            const batchRoot = node.metadata?.batchRootId ? nodesRef.current.find((item) => item.id === node.metadata?.batchRootId) : null;
            const savedImageMetadata = isCanvasImageNodeType(node.type) ? { ...batchRoot?.metadata, ...node.metadata } : undefined;
            const hasSavedImageMetadata = Boolean(savedImageMetadata?.generationType);
            const generationConfig =
                hasSavedImageMetadata && savedImageMetadata
                    ? {
                          ...effectiveConfig,
                          model: savedImageMetadata.model || effectiveConfig.imageModel || effectiveConfig.model,
                          imageChannelId: savedImageMetadata.channelId || effectiveConfig.imageChannelId,
                          activeChannelId: savedImageMetadata.channelId || effectiveConfig.imageChannelId,
                          quality: savedImageMetadata.quality || effectiveConfig.quality,
                          size: isPanorama ? PANORAMA_IMAGE_SIZE : savedImageMetadata.size || effectiveConfig.size,
                          count: "1",
                      }
                    : {
                          ...buildCanvasGenerationConfig(
                              effectiveConfig,
                              node.type === CanvasNodeType.Audio ? node : sourceNode,
                              node.type === CanvasNodeType.Text ? "text" : node.type === CanvasNodeType.Video ? "video" : node.type === CanvasNodeType.Audio ? "audio" : "image",
                          ),
                          count: "1",
                      };
            if (retryWorkflowRef && !useUserStore.getState().token) {
                message.error("工作流生成需要先登录");
                return;
            }
            if (retryWorkflowRef && h3WorkflowNumber(retryWorkflowRef)) {
                generationConfig.h3Workflow = normalizeH3Quality(node.metadata?.h3Workflow);
                Object.assign(generationConfig, h3VideoSettings(generationConfig.h3Workflow, h3WorkflowNumber(retryWorkflowRef), node.metadata?.h3SourceVideo || sourceNode?.metadata?.h3SourceVideo));
            }
            if (!retryWorkflowRef && !isAiConfigReady(generationConfig, generationConfig.model)) {
                openConfigDialog(true);
                return;
            }

            let context: NodeGenerationContext | null = null;
            try {
                if (!hasSavedImageMetadata)
                    context = await hydrateNodeGenerationContext(
                        buildNodeGenerationContext(
                            sourceNode.id,
                            nodesRef.current,
                            connectionsRef.current,
                            node.type === CanvasNodeType.Audio ? (node.metadata?.audioText ?? node.metadata?.prompt ?? "") : sourceNode.metadata?.prompt || node.metadata?.prompt || "",
                            node.type === CanvasNodeType.Audio ? "audio" : undefined,
                        ),
                    );
            } catch (error) {
                if (!reportMissingReference(error)) message.error(error instanceof Error ? error.message : "参考素材保存对象存储失败");
                return;
            }
            const prompt = (isPanorama ? savedImageMetadata?.panoramaFinalPrompt || "" : savedImageMetadata?.prompt || context?.prompt || "").trim();
            const requestPrompt = isPanorama ? prompt : applyCameraPrompt(prompt, savedImageMetadata?.cameraControl || node.metadata?.cameraControl);
            if (!prompt && !retryWorkflowRef && !(node.type === CanvasNodeType.Video && isAutoDLConfig(generationConfig))) {
                message.warning("找不到提示词，无法重试");
                return;
            }
            const generationType = savedImageMetadata?.generationType;
            const useReferenceImages = generationType ? generationType === "edit" : Boolean(context?.referenceImages.length);
            let retryReferenceImages: ReferenceImage[];
            try {
                retryReferenceImages = hasSavedImageMetadata && savedImageMetadata
                    ? await resolveMetadataReferences(savedImageMetadata, nodesRef.current, node.id)
                    : useReferenceImages
                      ? context?.referenceImages.length
                          ? context.referenceImages
                          : sourceNodeReferenceImages(batchRoot || sourceNode)
                      : [];
                if (useReferenceImages && !retryReferenceImages.length) throw new MissingCanvasReferenceError(node.id, "当前生成节点的历史记录要求参考图片，但没有可用的参考图片");
            } catch (error) {
                const errorDetails = error instanceof Error ? error.message : "参考图片已丢失，无法继续重试";
                if (!reportMissingReference(error)) message.error(errorDetails);
                setNodes((prev) => prev.map((item) => (item.id === node.id ? { ...item, metadata: { ...item.metadata, status: NODE_STATUS_ERROR, errorDetails } } : item)));
                return;
            }
            const retryImages = retryReferenceImages;

            const runningRequest = Symbol();
            runningRequestRef.current = runningRequest;
            setRunningNodeId(node.id);
            const retryStartedAt = Date.now();
            const retrySuffix = nanoid();
            const retryVideoTaskId = node.type === CanvasNodeType.Video ? `client_video_task_${retrySuffix}` : "";
            const retryImageTaskId = isCanvasImageNodeType(node.type) ? `client_image_task_${retrySuffix}` : "";
            const retryAudioTaskId = node.type === CanvasNodeType.Audio ? `client_audio_task_${retrySuffix}` : "";
            const retryClientTaskId = retryVideoTaskId || retryImageTaskId || retryAudioTaskId;
            setNodes((prev) =>
                prev.map((item) => {
                    const isRetryTarget = item.id === retryTargetId;
                    if (!isRetryTarget && !(retryMirrorsRoot && item.id === retryBatchRootId)) return item;
                    return {
                        ...item,
                        metadata: {
                            ...item.metadata,
                            clientTaskId: isRetryTarget ? retryClientTaskId || undefined : undefined,
                            taskBackend: undefined,
                            status: NODE_STATUS_LOADING,
                            errorDetails: undefined,
                            content: undefined,
                            storageKey: "",
                            progress: 0,
                            startedAt: retryStartedAt,
                            ...(item.type === CanvasNodeType.Video
                                ? { videoPromptEdited: false, videoTaskId: retryVideoTaskId, videoTaskState: undefined, videoQueueCount: undefined, videoQueueUpdatedAt: undefined, videoTaskVideoId: undefined, videoTaskTranslation: undefined }
                                : {}),
                            ...(isCanvasImageNodeType(item.type)
                                ? {
                                      model: generationConfig.model,
                                      channelId: generationConfig.imageChannelId || generationConfig.activeChannelId,
                                      size: generationConfig.size,
                                      quality: generationConfig.quality,
                                      imageTaskId: isRetryTarget || (retryMirrorsRoot && !retryWorkflowRef) ? retryImageTaskId : undefined,
                                      imageTaskResultId: undefined,
                                  }
                                : {}),
                            ...(item.type === CanvasNodeType.Audio ? { audioTaskId: retryAudioTaskId, audioTaskResultId: undefined } : {}),
                        },
                    };
                }),
            );

            try {
                if (node.type === CanvasNodeType.Text) {
                    if (!context) return;
                    let streamed = "";
                    const answer = await requestImageQuestion(generationConfig, buildNodeChatMessages({ ...context, prompt }), (text) => {
                        streamed = text;
                        setNodes((prev) => prev.map((item) => (item.id === node.id ? { ...item, type: CanvasNodeType.Text, metadata: { ...item.metadata, content: text, status: NODE_STATUS_LOADING } } : item)));
                    });
                    setNodes((prev) => prev.map((item) => (item.id === node.id ? { ...item, type: CanvasNodeType.Text, metadata: { ...item.metadata, content: answer || streamed, prompt, status: NODE_STATUS_SUCCESS } } : item)));
                    return;
                }
                if (node.type === CanvasNodeType.Video) {
                    const videoGenerationConfig = retryWorkflowRef ? generationConfig : context ? withCanvasVideoAdvancedConfig(generationConfig, context) : generationConfig;
                    const frameReferencesEnabled = Boolean(retryWorkflowRef) || supportsVideoFrameReferences(videoGenerationConfig.model, channelProtocolForConfig(videoGenerationConfig));
                    const firstFrame = frameReferencesEnabled ? context?.firstFrame || null : null;
                    const lastFrame = frameReferencesEnabled ? context?.lastFrame || null : null;
                    const references = frameReferencesEnabled || isAutoDLConfig(videoGenerationConfig) ? retryImages : [...retryImages, ...[context?.firstFrame, context?.lastFrame].filter((image): image is ReferenceImage => Boolean(image))];
                    const referenceUrls = generationReferenceUrls({ referenceImages: references, firstFrame, lastFrame, referenceVideos: context?.referenceVideos || [], referenceAudios: context?.referenceAudios || [] });
                    setNodes((prev) => prev.map((item) => (item.id === node.id ? { ...item, metadata: { ...item.metadata, references: referenceUrls } } : item)));
                    const task = await submitNodeTask(node.id, retryVideoTaskId, async (signal, onServerTask) =>
                        retryWorkflowRef
                            ? await workflowVideoTask(
                                  await submitCanvasWorkflowTask(
                                      retryWorkflowRef,
                                      videoGenerationConfig,
                                      "video",
                                      requestPrompt,
                                      [firstFrame, ...references, lastFrame].filter((image): image is ReferenceImage => Boolean(image)),
                                      context?.referenceVideos || [],
                                      context?.referenceAudios || [],
                                      node.id,
                                      projectId,
                                      retryVideoTaskId,
                                      () => onServerTask("workflow"),
                                      signal,
                                      node.metadata?.h3SourceVideo || sourceNode?.metadata?.h3SourceVideo,
                                      {
                                          metadata: node.metadata,
                                          references: buildNodeMentionReferences(sourceNode, nodesRef.current, connectionsRef.current),
                                          onPrepared: (videoPrompt) => {
                                              if (isNodeTaskActive(node.id, retryVideoTaskId))
                                                  setNodes((prev) =>
                                                      prev.map((item) =>
                                                          item.id === node.id && item.metadata?.clientTaskId === retryVideoTaskId ? { ...item, metadata: { ...item.metadata, ...preparedVideoPromptPatch(item.metadata, videoPrompt) } } : item,
                                                      ),
                                                  );
                                          },
                                      },
                                  ),
                              )
                            : (
                                  await createVideoGenerationTask(videoGenerationConfig, requestPrompt, { references, firstFrame, lastFrame, videoReferences: context?.referenceVideos || [], audioReferences: context?.referenceAudios || [] }, undefined, {
                                      signal,
                                      onServerTask,
                                      clientTaskId: retryVideoTaskId,
                                      source: "canvas",
                                      sourceId: node.id,
                                  })
                              ).task,
                    );
                    if (!isNodeTaskActive(node.id, retryVideoTaskId)) return;
                    setNodes((prev) => applyCanvasVideoTaskUpdate(prev, node.id, task, videoGenerationConfig, retryStartedAt, { width: node.width, height: node.height }, retryVideoTaskId));
                    return;
                }
                if (node.type === CanvasNodeType.Audio) {
                    const workflowAudios = retryWorkflowRef ? context?.referenceAudios || [] : [];
                    const referenceAudio = retryWorkflowRef ? undefined : selectAudioReference(generationConfig, node.metadata, context?.referenceAudios || []);
                    const task = await submitNodeTask(node.id, retryAudioTaskId, async (signal, onServerTask) =>
                        retryWorkflowRef
                            ? await workflowAudioTask(await submitCanvasWorkflowTask(retryWorkflowRef, generationConfig, "audio", prompt, [], [], workflowAudios, node.id, projectId, retryAudioTaskId, () => onServerTask("workflow"), signal))
                            : await createCanvasAudioTask(generationConfig, prompt, { signal, onServerTask, nodeId: node.id, sourceId: projectId, clientTaskId: retryAudioTaskId }, referenceAudio),
                    );
                    if (!isNodeTaskActive(node.id, retryAudioTaskId)) return;
                    setNodes((prev) =>
                        applyCanvasAudioTaskUpdate(
                            prev.map((item) => (item.id === node.id ? { ...item, metadata: { ...item.metadata, audioText: prompt, ...buildAudioGenerationMetadata(generationConfig, node.metadata) } } : item)),
                            node.id,
                            task,
                            retryStartedAt,
                            retryAudioTaskId,
                        ),
                    );
                    return;
                }

                const task = await submitNodeTask(retryTargetId, retryImageTaskId, async (signal, onServerTask) =>
                    retryWorkflowRef
                        ? await workflowImageTask(
                              await submitCanvasWorkflowTask(retryWorkflowRef, generationConfig, "image", requestPrompt, useReferenceImages ? retryImages : [], [], [], retryTargetId, projectId, retryImageTaskId, () => onServerTask("workflow"), signal),
                          )
                        : await createCanvasImageTask({ ...generationConfig, quality: isPanorama && generationConfig.quality === "auto" ? "medium" : generationConfig.quality }, requestPrompt, useReferenceImages ? retryImages : [], {
                              signal,
                              onServerTask,
                              nodeId: node.id,
                              sourceId: projectId,
                              clientTaskId: retryImageTaskId,
                          }),
                );
                if (!isNodeTaskActive(retryTargetId, retryImageTaskId)) return;
                const generationMetadata = savedImageMetadata?.generationType
                    ? {
                          generationType: savedImageMetadata.generationType,
                          model: generationConfig.model,
                          channelId: generationConfig.imageChannelId || generationConfig.activeChannelId,
                          size: generationConfig.size,
                          quality: generationConfig.quality,
                          count: savedImageMetadata.count || 1,
                          references: savedImageMetadata.references,
                      }
                    : buildImageGenerationMetadata(useReferenceImages ? "edit" : "generation", generationConfig, 1, retryImages);
                setNodes((prev) => {
                    if (!isNodeTaskActive(retryTargetId, retryImageTaskId)) return prev;
                    let next = prev.map((item) =>
                        item.id === retryTargetId
                            ? {
                                  ...item,
                                  type: isPanoramaNodeType(item.type) ? CanvasNodeType.Panorama : CanvasNodeType.Image,
                                  metadata: {
                                      ...item.metadata,
                                      ...(isPanoramaNodeType(item.type)
                                          ? {
                                                prompt: item.metadata?.panoramaSourcePrompt || item.metadata?.prompt || "",
                                                panoramaSourcePrompt: item.metadata?.panoramaSourcePrompt || item.metadata?.prompt || "",
                                                panoramaFinalPrompt: prompt,
                                                panoramaProjection: undefined,
                                            }
                                          : { prompt }),
                                      ...generationMetadata,
                                      imageTaskId: task.id,
                                      imageTaskResultId: undefined,
                                      startedAt: parseCanvasTaskTime(task.started_at ?? task.startedAt ?? task.created_at ?? task.createdAt) || retryStartedAt,
                                      progress: task.progress || 0,
                                      errorDetails: undefined,
                                  },
                              }
                            : item,
                    );
                    if (task.source === "workflow" || task.image_url || task.url) next = applyCanvasImageTaskUpdate(next, retryTargetId, task, retryStartedAt, { width: node.width, height: node.height }, retryImageTaskId);
                    if (retryMirrorsRoot && retryBatchRootId && task.source !== "workflow" && (task.image_url || task.url)) next = applyCanvasImageTaskUpdate(next, retryBatchRootId, task, retryStartedAt, { width: node.width, height: node.height });
                    return next;
                });
                if (task.source === "workflow" || task.image_url || task.url) setConnections((prev) => (isNodeTaskActive(retryTargetId, retryImageTaskId) ? applyCanvasImageTaskConnections(prev, retryTargetId, task, retryBatchRootId) : prev));
            } catch (error) {
                if (retryClientTaskId && !isNodeTaskActive(retryTargetId, retryClientTaskId)) return;
                const errorDetails = generationFailure(error).message;
                if (!reportMissingReference(error)) message.error(errorDetails);
                if (retryWorkflowRef && isCanvasImageNodeType(node.type)) {
                    const failedTask: CanvasImageTask = { id: retryImageTaskId, source: "workflow", status: "failed", error: { message: errorDetails } };
                    setNodes((prev) => applyCanvasImageTaskUpdate(prev, retryTargetId, failedTask, retryStartedAt, { width: node.width, height: node.height }, retryImageTaskId));
                    setConnections((prev) => (isNodeTaskActive(retryTargetId, retryImageTaskId) ? applyCanvasImageTaskConnections(prev, retryTargetId, failedTask, retryBatchRootId) : prev));
                } else {
                    setNodes((prev) => prev.map((item) => (item.id === retryTargetId || (retryMirrorsRoot && item.id === retryBatchRootId) ? { ...item, metadata: { ...item.metadata, status: NODE_STATUS_ERROR, errorDetails } } : item)));
                }
            } finally {
                if (runningRequestRef.current === runningRequest) setRunningNodeId(null);
            }
        },
        [handleGenerateNode, compositionTasks, effectiveConfig, message, openConfigDialog, projectId, isNodeTaskActive, reportMissingReference, submitNodeTask],
    );

    const generateImageFromTextNode = useCallback(
        (node: CanvasNodeData) => {
            const prompt = (node.metadata?.content || node.metadata?.prompt || "").trim();
            if (!prompt) {
                message.warning("文本节点为空，无法生图");
                return;
            }
            const sourceNode = nodesRef.current.find((item) => item.id === node.id);
            if (!sourceNode) return;
            const nodeSize = getNodeSpec(CanvasNodeType.Config);
            const configNode = createCanvasNode(
                CanvasNodeType.Config,
                {
                    x: sourceNode.position.x + sourceNode.width + 96 + nodeSize.width / 2,
                    y: sourceNode.position.y + sourceNode.height / 2,
                },
                {
                    prompt: "",
                    model: effectiveConfig.imageModel || effectiveConfig.model,
                    size: effectiveConfig.size,
                    count: getGenerationCount(effectiveConfig.canvasImageCount || effectiveConfig.count),
                },
            );
            const connection = { id: nanoid(), fromNodeId: sourceNode.id, toNodeId: configNode.id };
            const nextNodes = nodesRef.current.map((item) => (item.id === sourceNode.id ? { ...item, metadata: { ...item.metadata, content: prompt, prompt, status: NODE_STATUS_SUCCESS } } : item)).concat(configNode);
            const nextConnections = [...connectionsRef.current, connection];
            nodesRef.current = nextNodes;
            connectionsRef.current = nextConnections;
            setNodes(nextNodes);
            setConnections(nextConnections);
            setSelectedNodeIds(new Set([configNode.id]));
            setSelectedConnectionId(null);
            setDialogNodeId(configNode.id);
        },
        [effectiveConfig.canvasImageCount, effectiveConfig.count, effectiveConfig.imageModel, effectiveConfig.model, effectiveConfig.size, message],
    );

    const insertAssistantImage = useCallback(
        async (image: CanvasAssistantImage, position?: Position, nodeId?: string) => {
            const url = (await resolveImageUrl(image.storageKey, image.dataUrl || "")).trim();
            if (!url) throw new Error("素材原图地址为空，无法插入画布，请刷新素材列表后重试");
            const storedImage = { url, storageKey: image.storageKey || "", width: 1, height: 1, bytes: 0, mimeType: "image/png" };
            const meta = storedImage.width === 1 && storedImage.height === 1 ? await readImageMeta(storedImage.url) : storedImage;
            const config = fitNodeSize(meta.width, meta.height);
            const center = position || screenToCanvas((containerRef.current?.getBoundingClientRect().left || 0) + size.width / 2, (containerRef.current?.getBoundingClientRect().top || 0) + size.height / 2);
            const id = nodeId || `image-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
            const node: CanvasNodeData = {
                id,
                type: CanvasNodeType.Image,
                title: mediaNodeTitle(image.prompt),
                position: { x: center.x - config.width / 2, y: center.y - config.height / 2 },
                width: config.width,
                height: config.height,
                metadata: { ...imageMetadata({ ...storedImage, width: meta.width, height: meta.height }), prompt: image.prompt },
            };

            setNodes((prev) => [...prev, node]);
            setSelectedNodeIds(new Set([id]));
            setSelectedConnectionId(null);
            setDialogNodeId(id);
        },
        [screenToCanvas, size.height, size.width],
    );

    const insertAssetAtRef = useRef(insertAssetAt);
    useLayoutEffect(() => {
        insertAssetAtRef.current = insertAssetAt;
    });

    useEffect(() => {
        if (!projectLoaded || consumedAgentRequestProjectRef.current === projectId) return;
        const request = useCanvasStore.getState().projects.find((project) => project.id === projectId)?.pendingAgentRequest;
        if (!request) return;
        consumedAgentRequestProjectRef.current = projectId;

        void (async () => {
            const center = getCanvasCenter();
            const references: CanvasAssistantReference[] = [];
            for (const [index, asset] of request.assets.entries()) {
                let payload = asset.payload;
                if (payload.kind === "image" && payload.storageKey) {
                    const dataUrl = await resolveImageUrl(payload.storageKey, payload.dataUrl);
                    payload = { ...payload, dataUrl };
                } else if ((payload.kind === "video" || payload.kind === "audio") && payload.storageKey) {
                    const url = await resolveMediaUrl(payload.storageKey, payload.url);
                    payload = { ...payload, url };
                }
                const position = { x: center.x + (index - (request.assets.length - 1) / 2) * 360, y: center.y };
                await insertAssetAtRef.current(payload, position, asset.nodeId);
                references.push(payload.kind === "image" ? { ...asset.reference, dataUrl: payload.dataUrl } : payload.kind === "video" || payload.kind === "audio" ? { ...asset.reference, url: payload.url } : asset.reference);
            }
            updateProject(projectId, { pendingAgentRequest: undefined });
            setInitialAgentRequest({ prompt: request.prompt, references, skills: request.skills });
        })().catch((error) => {
            consumedAgentRequestProjectRef.current = null;
            message.error(error instanceof Error ? error.message : "首页素材插入失败");
        });
    }, [getCanvasCenter, message, projectId, projectLoaded, updateProject]);
    const handleAssetInsert = useCallback(
        (payload: InsertAssetPayload) => {
            const position = assetInsertPositionRef.current || undefined;
            assetInsertPositionRef.current = null;
            void insertAssetAtRef
                .current(payload, position)
                .then(() => {
                    setAssetPickerOpen(false);
                })
                .catch((error) => {
                    message.error(error instanceof Error ? error.message : "素材插入失败，请重试");
                });
        },
        [message],
    );

    const focusNode = useCallback(
        (nodeId: string) => {
            const node = nodesRef.current.find((item) => item.id === nodeId);
            if (!node) return;
            const rootId = node.metadata?.batchRootId;
            if (rootId && !nodesRef.current.find((item) => item.id === rootId)?.metadata?.imageBatchExpanded) {
                toggleBatchExpanded(rootId);
            }
            const worldX = node.position.x + node.width / 2;
            const worldY = node.position.y + node.height / 2;
            const k = Math.min(Math.max(Math.min((size.width * 0.6) / node.width, (size.height * 0.6) / node.height), 0.05), 1);
            const target = { x: size.width / 2 - worldX * k, y: size.height / 2 - worldY * k, k };
            setSelectedNodeIds(new Set([node.id]));
            setSelectedConnectionId(null);
            setContextMenu(null);
            if (focusAnimationRef.current) cancelAnimationFrame(focusAnimationRef.current);
            const start = { ...viewportRef.current };
            const duration = 450;
            let startTime: number | null = null;
            const step = (now: number) => {
                if (!startTime) startTime = now;
                const progress = Math.min(1, (now - startTime) / duration);
                const eased = 1 - Math.pow(1 - progress, 3);
                const next = { x: start.x + (target.x - start.x) * eased, y: start.y + (target.y - start.y) * eased, k: start.k + (target.k - start.k) * eased };
                viewportRef.current = next;
                setViewport(next);
                focusAnimationRef.current = progress < 1 ? requestAnimationFrame(step) : null;
            };
            focusAnimationRef.current = requestAnimationFrame(step);
        },
        [size.height, size.width, toggleBatchExpanded],
    );

    const handleConnectionSelect = useCallback((connectionId: string) => {
        setSelectedConnectionId(connectionId);
        setSelectedNodeIds(new Set());
        setToolbarNodeId(null);
        setContextMenu(null);
    }, []);
    const handleConnectionContextMenu = useCallback((connectionId: string, event: React.MouseEvent<SVGPathElement>) => {
        setSelectedConnectionId(connectionId);
        setSelectedNodeIds(new Set());
        setToolbarNodeId(null);
        setContextMenu({ type: "connection", x: event.clientX, y: event.clientY, connectionId });
    }, []);
    const handleNodeHoverStart = useCallback((nodeId: string) => {
        if (!nodeDraggingRef.current) setHoveredNodeId(nodeId);
    }, []);
    const handleNodeHoverEnd = useCallback((nodeId: string) => {
        setHoveredNodeId((current) => (current === nodeId ? null : current));
    }, []);
    const handleNodeRetry = useCallback((node: CanvasNodeData) => void handleRetryNode(node), [handleRetryNode]);
    const handleNodeViewImage = useCallback((node: CanvasNodeData) => setPreviewNodeId(node.id), []);
    const handleNodeContextMenu = useCallback((event: React.MouseEvent, id: string) => {
        event.preventDefault();
        event.stopPropagation();
        setContextMenu({ type: "node", x: event.clientX, y: event.clientY, nodeId: id });
    }, []);

    const renderNodePanel = useCallback((panelNode: CanvasNodeData) =>
        panelNode.type === CanvasNodeType.Config ? (
            <CanvasConfigComposer
                value={panelNode.metadata?.composerContent ?? panelNode.metadata?.prompt ?? ""}
                inputs={configInputsById.get(panelNode.id) || []}
                onChange={(composerContent) => handleConfigNodeChange(panelNode.id, { composerContent })}
                onClose={() => setDialogNodeId(null)}
            />
        ) : panelNode.type === CanvasNodeType.Director || panelNode.type === CanvasNodeType.Composition ? null : (
            <CanvasNodePromptPanel
                node={panelNode}
                isRunning={runningNodeId === panelNode.id}
                mentionReferences={mentionReferencesByNodeId.get(panelNode.id) || []}
                connectedNodes={connectedNodesByNodeId.get(panelNode.id) || []}
                videoFrameOptions={videoFrameOptionsByNodeId.get(panelNode.id) || []}
                videoResourceOptions={videoResourceOptionsByNodeId.get(panelNode.id) || []}
                h3ReferenceMedia={h3ReferenceMediaByNodeId.get(panelNode.id) || []}
                onPromptChange={handleNodePromptChange}
                onConfigChange={handleConfigNodeChange}
                onUploadReferenceAudio={handleUploadReferenceAudio}
                onPrepareVideoPrompt={handlePrepareVideoPrompt}
                onReferenceError={reportMissingReference}
                onGenerate={(nodeId, mode, prompt) => {
                    if (panelNode.metadata?.status === "stopped" && !prompt.trim()) void handleRetryNode(panelNode);
                    else void handleGenerateNode(nodeId, mode, prompt);
                }}
                onStop={handleStopNode}
                onDisconnectReference={disconnectNodeReference}
                onStartReferenceSelection={startNodeReferenceSelection}
                onImageSettingsOpenChange={(open) => {
                    setNodeImageSettingsOpen(open);
                    if (open) setToolbarNodeId(null);
                }}
            />
        ),
    [configInputsById, connectedNodesByNodeId, disconnectNodeReference, handleConfigNodeChange, handleGenerateNode, handleNodePromptChange, handlePrepareVideoPrompt, handleRetryNode, handleStopNode, handleUploadReferenceAudio, h3ReferenceMediaByNodeId, mentionReferencesByNodeId, reportMissingReference, runningNodeId, startNodeReferenceSelection, videoFrameOptionsByNodeId, videoResourceOptionsByNodeId]);

    const renderNodeBody = useCallback((contentNode: CanvasNodeData) =>
        contentNode.type === CanvasNodeType.Composition ? (
            <CanvasCompositionNode
                node={contentNode}
                nodes={nodes}
                connectedNodeIds={connections.filter((connection) => connection.toNodeId === contentNode.id).map((connection) => connection.fromNodeId)}
                onChange={(config) => updateCompositionNode(contentNode.id, config)}
                onSubmit={() => compositionTasks.submit(contentNode.id)}
                onCancel={() => compositionTasks.cancel(contentNode.id)}
            />
        ) : contentNode.type === CanvasNodeType.Director ? (
            <CanvasDirectorNodePanel onOpen={() => setOpenDirectorNodeId(contentNode.id)} />
        ) : (
            <CanvasConfigNodePanel
                node={contentNode}
                isRunning={runningNodeId === contentNode.id}
                inputSummary={getInputSummary(configInputsById.get(contentNode.id) || [])}
                videoFrameOptions={videoFrameOptionsByNodeId.get(contentNode.id) || []}
                videoResourceOptions={videoResourceOptionsByNodeId.get(contentNode.id) || []}
                h3ReferenceMedia={h3ReferenceMediaByNodeId.get(contentNode.id) || []}
                onConfigChange={handleConfigNodeChange}
                onUploadReferenceAudio={handleUploadReferenceAudio}
                onComposerToggle={() => setDialogNodeId((current) => (current === contentNode.id ? null : contentNode.id))}
                onGenerate={(nodeId) => {
                    const target = nodesRef.current.find((item) => item.id === nodeId);
                    void handleGenerateNode(nodeId, target?.metadata?.generationMode || "image", target?.metadata?.composerContent ?? target?.metadata?.prompt ?? "");
                }}
            />
        ),
    [compositionTasks, configInputsById, connections, getInputSummary, handleConfigNodeChange, handleGenerateNode, handleUploadReferenceAudio, h3ReferenceMediaByNodeId, nodes, runningNodeId, videoFrameOptionsByNodeId, videoResourceOptionsByNodeId, updateCompositionNode]);

    useEffect(() => {
        focusNodeRef.current = focusNode;
    }, [focusNode]);

    useEffect(
        () => () => {
            if (focusAnimationRef.current) cancelAnimationFrame(focusAnimationRef.current);
            if (referenceIssueTimerRef.current) clearTimeout(referenceIssueTimerRef.current);
        },
        [],
    );

    useEffect(() => {
        if (!projectLoaded || !token || assetAccountReadyToken !== token) return;
        const existingAssets = useAssetStore.getState().assets;
        const assetKeys = new Set(existingAssets.filter((asset) => assetSection(asset) === "uploaded" && asset.metadata?.projectId === projectId && asset.metadata?.nodeId).map((asset) => {
            const identity = asset.kind !== "text" && asset.data.storageKey ? `storage:${asset.data.storageKey}` : `url:${assetUrl(asset)}`;
            return `${asset.metadata?.projectId}\0${asset.metadata?.nodeId}\0${identity}`;
        }));
        for (const node of nodes) {
            const asset = uploadedNodeAsset(node, projectId, new Date().toISOString());
            if (!asset) continue;
            const identity = asset.kind !== "text" && asset.data.storageKey ? `storage:${asset.data.storageKey}` : `url:${assetUrl(asset)}`;
            const key = `${projectId}\0${node.id}\0${identity}`;
            if (assetKeys.has(key)) continue;
            assetKeys.add(key);
            const { id: _id, createdAt: _createdAt, updatedAt: _updatedAt, ...record } = asset;
            addAsset(record as Parameters<typeof addAsset>[0]);
        }
    }, [nodes, projectId, projectLoaded, addAsset, token, assetAccountReadyToken]);

    if (!projectLoaded) return <CanvasRefreshShell />;
    return (
        <main
            className="flex h-full min-h-0 overflow-hidden"
            style={{ background: theme.canvas.background, color: theme.node.text, position: "relative" }}
            onPointerDownCapture={(event) => {
                const panel = document.querySelector("[data-canvas-agent-panel]");
                const selection = window.getSelection();
                if (selection?.toString() && panel?.contains(selection.anchorNode) && !panel.contains(event.target as Node)) selection.removeAllRanges();
            }}
        >
            {sessionInvalid && !serverSnapshot && !recoveryOpen ? <div role="alertdialog" aria-modal="true" aria-label="账号登录状态" className="absolute inset-0 z-[2500] flex items-center justify-center bg-black/35 p-5">
                <div className="max-w-lg space-y-4 rounded-xl border p-6 shadow-xl" style={{ background: theme.toolbar.panel, borderColor: theme.node.stroke, color: theme.node.text }}>
                    <h2 className="text-lg font-semibold">{sessionInvalidReason === "replaced" ? "当前登录已被新登录替换" : sessionInvalidReason === "account_changed" ? "浏览器已切换账号" : "登录状态已失效"}</h2>
                    <p className="text-sm leading-6">{sessionInvalidReason === "replaced" ? "服务器确认这次登录已被替换，可能是你在其他页面重新登录。" : sessionInvalidReason === "account_changed" ? "其他页面登录了不同账号，请先保留当前内容，再重新登录当前账号。" : "请重新登录后继续。这可能是凭证过期或失效，不表示一定有其他人登录。"}本机内容保留，已提交的生成任务继续运行。</p>
                    <div className="flex flex-wrap gap-2">
                        <Button type="primary" onClick={() => { window.location.href = "/huabu/login?redirect=" + encodeURIComponent("/canvas/" + projectId); }}>重新登录</Button>
                        <Button onClick={() => { useCanvasStore.getState().preserveDraft(projectId); setRecoveryOpen(true); }}>查看本机恢复草稿</Button>
                    </div>
                </div>
            </div> : null}
            <div className="contents" inert={!editorWritable}>
            <CanvasSidePanel
                nodes={nodes}
                selectedNodeIds={selectedNodeIds}
                open={sidePanel.open}
                assetSectionRequest={assetSectionRequest}
                width={panelLayout.sideWidth}
                maxWidth={panelLayout.sideMax}
                onWidthChange={(width) => setSidePanel((current) => ({ ...current, width }))}
                onFocusNode={focusNode}
                onAssetDragStart={(payload) => {
                    draggedAssetPayloadRef.current = payload;
                }}
                onAssetDragEnd={() => {
                    window.setTimeout(() => {
                        draggedAssetPayloadRef.current = null;
                    }, 0);
                }}
                onInsertAsset={handleAssetInsert}
            />
            <section className="@container/canvas relative min-w-0 flex-1 overflow-hidden">
                <CanvasTopBar
                    modelSettings={
                        <CanvasDefaultModels
                            defaults={agentConfig?.manualNodeModels}
                            onChange={(mode, patch) => {
                                setAgentConfig((current) => {
                                    const models = { ...current?.manualNodeModels };
                                    if (patch === null) delete models[mode];
                                    else models[mode] = { ...models[mode], ...patch };
                                    return { ...resolvedAgentConfig, ...current, manualNodeModels: models };
                                });
                            }}
                        />
                    }
                    onGenerationHistory={() => { setSidePanel((current) => ({ ...current, open: true })); setAssetSectionRequest((value) => value + 1); }}
                    canvasAspectRatio={agentConfig?.canvasAspectRatio || ""}
                    onCanvasAspectRatioChange={(ratio) => {
                        canvasRatioRef.current = ratio;
                        setAgentConfig({ ...resolvedAgentConfig, canvasAspectRatio: ratio });
                        setNodes((previous) => previous.map((node) => (!node.metadata?.content && !["loading", "queued", "stopping"].includes(node.metadata?.status || "") ? applyCanvasNodeRatio(node, ratio) : node)));
                    }}
                    title={currentProject?.title || "未命名画布"}
                    sidePanelOpen={sidePanel.open}
                    onToggleSidePanel={() => setSidePanel((current) => ({ ...current, open: !current.open }))}
                    titleDraft={titleDraft}
                    isTitleEditing={titleEditing}
                    onTitleDraftChange={setTitleDraft}
                    onStartTitleEditing={startTitleEditing}
                    onFinishTitleEditing={finishTitleEditing}
                    onCancelTitleEditing={() => setTitleEditing(false)}
                    canUndo={historyState.canUndo}
                    canRedo={historyState.canRedo}
                    onHome={() => router.push("/")}
                    onProjects={() => router.push("/canvas")}
                    onCreateProject={createAndOpenProject}
                    onDeleteProject={deleteCurrentProject}
                    onImportImage={() => handleUploadRequest()}
                    onUndo={undoCanvas}
                    onRedo={redoCanvas}
                    onSave={() => void saveCurrentCanvas()}
                    onSaveAs={() => void saveCurrentCanvas(true)}
                    onCompareServer={() => void compareServerCanvas()}
                    saving={saving}
                    saveDisabled={!token || !projectLoaded || !editorWritable || copyingCanvas}
                    saveStatus={saving ? "保存中…" : saveIssue?.kind === "network" ? "待同步 · 自动重试" : revisionConflict ? "版本有差异" : syncError ? "尚未保存" : !token ? "仅本机草稿" : dirty ? "待自动保存" : savedAt ? "已自动保存" : "等待首次保存"}
                    saveDetail={
                        syncError ||
                        localSaveError ||
                        loadError ||
                        (!token ? "本机草稿自动保留；登录后可保存到服务器数据库" : savedAt ? "上次服务器保存：" + new Date(savedAt).toLocaleString() + "；本机草稿自动保留" : "编辑后自动保存到数据库；本机草稿持续保留")
                    }
                    assistantCollapsed={!agentPanel.open}
                    onExpandAssistant={() => {
                        setAssistantMounted(true);
                        setAgentPanel((current) => ({ ...current, open: true }));
                    }}
                />

                {recoveryDrafts.length ? <div className="absolute left-4 top-28 z-50 rounded-lg border px-3 py-2 text-xs" style={{ background: theme.node.panel, color: theme.node.text, borderColor: theme.node.stroke }}>
                    本机保留 {recoveryDrafts.length} 份历史草稿，不影响继续操作。 <button type="button" className="underline" onClick={() => setRecoveryOpen(true)}>查看恢复草稿</button>
                </div> : null}
                {loadError || localSaveError || syncError ? (
                    <div role="status" aria-live="polite" className="absolute left-4 right-4 top-16 z-50 flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2 text-sm" style={{ background: theme.node.panel, borderColor: theme.node.stroke, color: theme.node.text }}>
                        <span className="min-w-0 flex-1">{syncError || localSaveError || loadError}</span>
                        {revisionConflict ? <button type="button" disabled={readingServer || saving || !token} onClick={() => void compareServerCanvas()} className="min-h-9 underline disabled:opacity-40">比较修改内容</button>
                            : saveIssue?.retryable ? <button type="button" disabled={saving || !token || !editorWritable} onClick={() => void saveCurrentCanvas()} className="min-h-9 underline disabled:opacity-40">立即重试</button>
                            : loadError ? <button type="button" disabled={readingServer || !token} onClick={() => void compareServerCanvas()} className="min-h-9 underline disabled:opacity-40">重新读取数据库</button> : null}
                        {localSaveError ? <button type="button" onClick={() => { useCanvasStore.getState().preserveDraft(projectId); setRecoveryOpen(true); }} className="min-h-9 underline">备份本机内容</button> : null}
                    </div>
                ) : null}
                <Modal
                    title="比较画布内容"
                    width={640}
                    zIndex={3000}
                    open={Boolean(serverSnapshot)}
                    onCancel={() => setServerSnapshot(null)}
                    footer={[
                        <Button key="cancel" onClick={() => setServerSnapshot(null)}>
                            暂不处理
                        </Button>,
                        <Button
                            key="copy"
                            loading={copyingCanvas}
                            disabled={saving || sessionInvalid}
                            onClick={() => {
                                void saveCurrentCanvas(true);
                            }}
                        >
                            保留两份（另存本机内容）
                        </Button>,
                        <Button
                            key="load"
                            type="primary"
                            disabled={saving}
                            onClick={() => {
                                if (serverSnapshot)
                                    void useCanvasStore
                                        .getState()
                                        .restoreServerProject(serverSnapshot)
                                        .then(() => setServerSnapshot(null))
                                        .catch((error: unknown) => message.error(error instanceof Error ? error.message : "读取失败"));
                            }}
                        >
                            打开最新数据库版本
                        </Button>,
                    ]}
                >
                    <p>
                        本机：{currentProject?.nodes.length || 0} 个节点、{currentProject?.connections.length || 0} 条连线。
                    </p>
                    <p>
                        服务器：{serverSnapshot?.nodes.length || 0} 个节点、{serverSnapshot?.connections.length || 0} 条连线；版本 {serverSnapshot?.serverRevision}。
                    </p>
                    {currentProject && serverSnapshot ? (() => {
                        const changes = canvasNodeChanges(currentProject, serverSnapshot);
                        return <p className="my-3">仅本机有 {changes.onlyLocal} 个节点；仅数据库有 {changes.onlyServer} 个节点；内容或位置不同 {changes.changed} 个节点。名称、连线及对话也可能有差异，请核对后选择。</p>;
                    })() : null}
                    <p>服务器保存时间：{serverSnapshot ? new Date(serverSnapshot.updatedAt).toLocaleString() : ""}。</p>
                    <p className="mt-3">打开数据库版本时仍保留本机恢复草稿，不会新建画布。只有点击“保留两份”，才会另建一张画布。</p>
                </Modal>
                <InfiniteCanvas
                    containerRef={containerRef}
                    viewport={viewport}
                    tool={canvasTool}
                    backgroundMode={backgroundMode}
                    onViewportChange={(next) => {
                        setViewport(next);
                        setContextMenu(null);
                    }}
                    onCanvasMouseDown={(event) => {
                        if (!referencePickerNodeId) handleCanvasMouseDown(event);
                    }}
                    onCanvasDeselect={referencePickerNodeId ? undefined : deselectCanvas}
                    onCanvasDoubleClick={(event) => {
                        if (referencePickerNodeId) return;
                        setContextMenu(null);
                        setNodeCreatePosition(screenToCanvas(event.clientX, event.clientY));
                    }}
                    onContextMenu={openCanvasContextMenu}
                    onDrop={handleDrop}
                >
                    <svg className="absolute left-0 top-0 h-[10000px] w-[10000px] overflow-visible" style={{ pointerEvents: "none", transform: "translateZ(0)", zIndex: 6 }}>
                        {visibleConnections.map((connection) => {
                                const from = nodeById.get(connection.fromNodeId);
                                const to = nodeById.get(connection.toNodeId);
                                if (!from || !to) return null;

                                return (
                                    <ConnectionPath
                                        key={connection.id}
                                        connection={connection}
                                        from={from}
                                        to={to}
                                        active={selectedConnectionId === connection.id || relatedHighlight.connectionIds.has(connection.id)}
                                        onSelect={handleConnectionSelect}
                                        onContextMenu={handleConnectionContextMenu}
                                    />
                                );
                            })}
                        {connectingParams ? <ActiveConnectionPath node={nodeById.get(connectingParams.nodeId)} handle={connectingParams} mouseWorld={mouseWorld} target={connectionTargetNodeId ? nodeById.get(connectionTargetNodeId) : undefined} /> : null}
                    </svg>

                    {visibleNodes.map((node) => (
                        <CanvasNode
                            key={node.id}
                            data={renderNodeById.get(node.id) || node}
                            scale={viewport.k}
                            isSelected={selectedNodeIds.has(node.id)}
                            isRelated={relatedHighlight.nodeIds.has(node.id)}
                            isFocusRelated={activeNodeId === node.id}
                            isConnectionTarget={connectionTargetNodeId === node.id}
                            isConnecting={Boolean(connectingParams)}
                            referenceIssue={referenceIssueNodeId === node.id}
                            referenceSelectionState={!referencePickerNodeId ? undefined : node.id === referencePickerNodeId ? "target" : referenceConnectedNodeIds.has(node.id) || !isCanvasReferenceNode(node) ? "disabled" : "available"}
                            showPanel={dialogNodeId === node.id && !selectionBox && selectedNodeIds.size === 1}
                            batchCount={batchChildCountById.get(node.id) || 0}
                            groupChildCount={groupChildCountById.get(node.id) || 0}
                            isGroupDropTarget={dropTargetGroupId === node.id}
                            batchExpanded={Boolean(node.metadata?.imageBatchExpanded)}
                            batchClosing={Boolean(node.metadata?.batchRootId && collapsingBatchIds.has(node.metadata.batchRootId))}
                            batchOpening={openingBatchIds.has(node.id)}
                            batchRecovering={collapsingBatchIds.has(node.id)}
                            batchMotion={batchMotionById.get(node.id)}
                            showImageInfo={showImageInfo}
                            mentionReferences={mentionReferencesByNodeId.get(node.id) || []}
                            now={node.metadata?.status === NODE_STATUS_LOADING && !node.metadata.content && (node.type === CanvasNodeType.Video || isCanvasImageNodeType(node.type) || node.type === CanvasNodeType.Audio) ? canvasNow : undefined}
                            renderPanel={renderNodePanel}
                            renderNodeContent={renderNodeBody}
                            onMouseDown={handleNodeMouseDown}
                            onHoverStart={handleNodeHoverStart}
                            onHoverEnd={handleNodeHoverEnd}
                            onConnectStart={handleConnectStart}
                            onResize={handleNodeResize}
                            onContentChange={handleNodeContentChange}
                            onMediaDurationChange={handleMediaDurationChange}
                            onTitleChange={handleNodeTitleChange}
                            onToggleBatch={toggleBatchExpanded}
                            onSetBatchPrimary={setBatchPrimary}
                            onRetry={handleNodeRetry}
                            onViewImage={handleNodeViewImage}
                            onSelectReference={selectNodeReference}
                            onContextMenu={handleNodeContextMenu}
                        />
                    ))}

                    {!selectionBox && !connectingParams && !pendingConnectionCreate && !nodeCreatePosition ? (
                        <CanvasSelectionTools
                            nodes={nodes}
                            selectedNodeIds={selectedNodeIds}
                            viewport={viewport}
                            containerRef={containerRef}
                            onCreate={createSelectionNode}
                            onCreateGroup={() => createGroupFromSelection()}
                            onDownload={() => void downloadSelectedMedia()}
                            downloading={downloadingMedia}
                            onUngroup={ungroupSelection}
                            onLayout={layoutSelectedNodes}
                            onAddToChat={addSelectionToChat}
                            onSaveAssets={() => { for (const node of selectionContents(nodesRef.current, selectedNodeIdsRef.current)) if (node.metadata?.content && [CanvasNodeType.Text, CanvasNodeType.Image, CanvasNodeType.Panorama, CanvasNodeType.Video, CanvasNodeType.Audio].includes(node.type)) void saveNodeAsset(node); }}
                            onCopy={() => { copySelectedNodes(); message.success("已复制，按 Ctrl+V 粘贴"); }}
                            onDelete={() => deleteNodes(new Set(selectedNodeIdsRef.current))}
                        />
                    ) : null}

                    {selectionBox ? (
                        <svg
                            className="pointer-events-none absolute z-[100] overflow-visible"
                            style={{
                                left: Math.min(selectionBox.startWorldX, selectionBox.currentWorldX),
                                top: Math.min(selectionBox.startWorldY, selectionBox.currentWorldY),
                                width: Math.abs(selectionBox.currentWorldX - selectionBox.startWorldX),
                                height: Math.abs(selectionBox.currentWorldY - selectionBox.startWorldY),
                            }}
                        >
                            <rect width="100%" height="100%" fill={theme.canvas.selectionFill} stroke={theme.canvas.selectionStroke} strokeWidth={1.5 / viewport.k} strokeDasharray={`${10 / viewport.k} ${6 / viewport.k}`} />
                        </svg>
                    ) : null}
                    {pendingConnectionCreate ? <ConnectionCreateMenu pending={pendingConnectionCreate} onCreate={(type) => createConnectedNode(type, pendingConnectionCreate)} onClose={cancelPendingConnectionCreate} /> : null}
                    {nodeCreatePosition ? (
                        <NodeCreateMenu
                            position={nodeCreatePosition}
                            scale={viewport.k}
                            onMove={setNodeCreatePosition}
                            onCreate={(type) => {
                                createNode(type, nodeCreatePosition);
                                setNodeCreatePosition(null);
                            }}
                            onUpload={() => {
                                handleUploadRequest(undefined, nodeCreatePosition);
                                setNodeCreatePosition(null);
                            }}
                            onOpenAssetLibrary={() => {
                                assetInsertPositionRef.current = nodeCreatePosition;
                                setNodeCreatePosition(null);
                                setAssetPickerTab("library");
                                setAssetPickerOpen(true);
                            }}
                            onClose={() => setNodeCreatePosition(null)}
                        />
                    ) : null}
                </InfiniteCanvas>

                {nodes.length === 0 ? (
                    <CanvasEmptyLauncher
                        onAddImage={() => createNode(CanvasNodeType.Image)}
                        onAddVideo={() => createNode(CanvasNodeType.Video)}
                        onAddAudio={() => createNode(CanvasNodeType.Audio)}
                        onAddScript={() => setScriptGeneratorOpen(true)}
                        onAddComposition={() => createNode(CanvasNodeType.Composition)}
                    />
                ) : null}

                {referencePickerNodeId ? (
                    <button
                        type="button"
                        className="absolute left-1/2 top-4 z-[90] -translate-x-1/2 rounded-full border px-4 py-2 text-sm font-medium shadow-lg backdrop-blur"
                        style={{ background: theme.toolbar.panel, borderColor: theme.toolbar.border }}
                        onClick={exitNodeReferenceSelection}
                    >
                        从画布选择参考 · ESC 返回输入框
                    </button>
                ) : null}

                {openDirectorNode?.type === CanvasNodeType.Director ? (
                    <CanvasDirector
                        nodeId={openDirectorNode.id}
                        project={openDirectorNode.metadata?.directorProject}
                        panoramas={directorPanoramasByNodeId.get(openDirectorNode.id) || []}
                        theme={colorTheme}
                        onClose={() => setOpenDirectorNodeId(null)}
                        onProjectChange={handleDirectorProjectChange}
                        onPanoramaRemoved={handleDirectorPanoramaRemoved}
                        onCapturesSent={handleDirectorCapturesSent}
                        onVideoSent={handleDirectorVideoSent}
                    />
                ) : null}

                <CanvasNodeHoverToolbar
                    node={isNodeDragging || nodeImageSettingsOpen ? null : toolbarNode}
                    viewport={viewport}
                    onKeep={keepNodeToolbar}
                    onLeave={hideNodeToolbar}
                    onInfo={(node) => setInfoNodeId(node.id)}
                    onDecreaseFont={(node) => handleFontSizeChange(node.id, Math.max(10, (node.metadata?.fontSize || 14) - 2))}
                    onIncreaseFont={(node) => handleFontSizeChange(node.id, Math.min(32, (node.metadata?.fontSize || 14) + 2))}
                    onToggleDialog={(node) => setDialogNodeId((current) => (current === node.id ? null : node.id))}
                    onGenerateImage={generateImageFromTextNode}
                    onUpload={(node) => handleUploadRequest(node.id)}
                    onExtractAudio={(node) => void extractAudio(node)}
                    onTrimAudio={(node) => setAudioTrimNodeId(node.id)}
                    onDownload={downloadNodeImage}
                    onSaveAsset={(node) => void saveNodeAsset(node)}
                    onUploadMediaToCloud={(node) => void uploadNodeMediaToCloud(node)}
                    onUploadImageToCloud={(node) => void uploadNodeImageToCloud(node)}
                    onMaskEdit={(node) => {
                        const nodeConfig = buildCanvasGenerationConfig(effectiveConfig, node, "image");
                        setMaskEditModel(nodeConfig.model);
                        setMaskEditChannelId(nodeConfig.imageChannelId || nodeConfig.activeChannelId || "");
                        setMaskEditNodeId(node.id);
                    }}
                    onCrop={(node) => setCropNodeId(node.id)}
                    onSplit={(node) => setSplitNodeId(node.id)}
                    onUpscale={(node) => setUpscaleNodeId(node.id)}
                    onSuperResolve={(node) => setSuperResolveNodeId(node.id)}
                    onAngle={(node) => setAngleNodeId(node.id)}
                    onViewImage={(node) => setPreviewNodeId(node.id)}
                    onReversePrompt={createImageReversePromptNodes}
                    onRetry={(node) => void handleRetryNode(node)}
                    onToggleFreeResize={(node) => toggleNodeFreeResize(node.id)}
                    onDelete={(node) => deleteNodes(new Set([node.id]))}
                    onClearContent={(node) => clearNodeMedia(node.id)}
                />

                <CanvasToolbar
                    selectedCount={selectedNodeIds.size}
                    canvasTool={canvasTool}
                    canUndo={historyState.canUndo}
                    canRedo={historyState.canRedo}
                    backgroundMode={backgroundMode}
                    showImageInfo={showImageInfo}
                    onAddImage={() => createNode(CanvasNodeType.Image)}
                    onAddVideo={() => createNode(CanvasNodeType.Video)}
                    onAddComposition={() => createNode(CanvasNodeType.Composition)}
                    onAddAudio={() => createNode(CanvasNodeType.Audio)}
                    onAddScript={() => setScriptGeneratorOpen(true)}
                    onAddText={() => createNode(CanvasNodeType.Text)}
                    onAddGroup={createGroupFrame}
                    onAddPanorama={() => createNode(CanvasNodeType.Panorama)}
                    onAddDirector={() => createNode(CanvasNodeType.Director)}
                    onAddConfig={() => createNode(CanvasNodeType.Config)}
                    onUndo={undoCanvas}
                    onRedo={redoCanvas}
                    onUpload={() => handleUploadRequest()}
                    onDelete={() => deleteNodes(new Set(selectedNodeIds))}
                    onClear={() => setClearConfirmOpen(true)}
                    onCanvasToolChange={setCanvasTool}
                    onBackgroundModeChange={setBackgroundMode}
                    onShowImageInfoChange={setShowImageInfo}
                    onOpenAssetLibrary={() => {
                        setAssetPickerTab("library");
                        setAssetPickerOpen(true);
                    }}
                    onOpenMyAssets={() => {
                        setAssetPickerTab("my-assets");
                        setAssetPickerOpen(true);
                    }}
                />

                <CanvasScriptGeneratorModal open={scriptGeneratorOpen} onClose={() => setScriptGeneratorOpen(false)} onConfirm={startScriptGeneration} />

                {isMiniMapOpen ? <Minimap nodes={nodes} viewport={viewport} viewportSize={size} onViewportChange={setViewport} /> : null}

                <CanvasZoomControls
                    scale={viewport.k}
                    onScaleChange={setZoomScale}
                    onReset={resetViewport}
                    isMiniMapOpen={isMiniMapOpen}
                    onToggleMiniMap={() => setIsMiniMapOpen((value) => !value)}
                    focusConnections={focusConnections}
                    onToggleFocusConnections={() => {
                        setFocusConnections((value) => !value);
                        setSelectedConnectionId(null);
                    }}
                />

                {contextMenu?.type === "canvas" ? (
                    <CanvasBackgroundContextMenu
                        menu={contextMenu}
                        canSaveAsset={Boolean(contextMenuNode?.metadata?.content && (isCanvasImageNodeType(contextMenuNode.type) || [CanvasNodeType.Text, CanvasNodeType.Video, CanvasNodeType.Audio].includes(contextMenuNode.type)))}
                        canUndo={historyState.canUndo}
                        canRedo={historyState.canRedo}
                        onClose={() => setContextMenu(null)}
                        onUpload={() => {
                            handleUploadRequest(undefined, screenToCanvas(contextMenu.x, contextMenu.y));
                            setContextMenu(null);
                        }}
                        onSaveAsset={() => {
                            if (contextMenuNode) void saveNodeAsset(contextMenuNode);
                            setContextMenu(null);
                        }}
                        onAddNode={() => {
                            setNodeCreatePosition(screenToCanvas(contextMenu.x, contextMenu.y));
                            setContextMenu(null);
                        }}
                        onUndo={() => {
                            undoCanvas();
                            setContextMenu(null);
                        }}
                        onRedo={() => {
                            redoCanvas();
                            setContextMenu(null);
                        }}
                        onPaste={() => {
                            const position = screenToCanvas(contextMenu.x, contextMenu.y);
                            setContextMenu(null);
                            if (!pasteCopiedNodes(position)) void pasteSystemClipboard(position).catch(() => message.error("剪贴板读取失败，请允许浏览器访问剪贴板或使用 Ctrl+V"));
                        }}
                    />
                ) : contextMenu ? (
                    <CanvasNodeContextMenu
                        menu={contextMenu}
                        canCaptureVideoFrame={contextMenuNode?.type === CanvasNodeType.Video && Boolean(contextMenuNode.metadata?.content)}
                        canClearContent={canClearNodeContent(contextMenuNode)}
                        onClearContent={() => {
                            if (contextMenu.type === "node") clearNodeMedia(contextMenu.nodeId);
                        }}
                        onClose={() => setContextMenu(null)}
                        onCaptureVideoFrame={(position) => {
                            if (contextMenu.type !== "node") return;
                            void captureVideoNodeFrame(contextMenu.nodeId, position);
                        }}
                        canDuplicateNode={contextMenuNode?.type !== CanvasNodeType.Group}
                        onDuplicateNode={() => {
                            if (contextMenu.type === "node") duplicateReferencedNode(contextMenu.nodeId);
                        }}
                        onDuplicate={() => {
                            if (contextMenu.type !== "node") return;
                            duplicateNode(contextMenu.nodeId);
                            setContextMenu(null);
                        }}
                        onDelete={() => {
                            if (contextMenu.type === "node") {
                                deleteNodes(new Set([contextMenu.nodeId]));
                            } else {
                                deleteConnection(contextMenu.connectionId);
                            }
                            setContextMenu(null);
                        }}
                    />
                ) : null}

                {pendingPanoramaImport ? (
                    <div
                        className="fixed left-1/2 top-1/2 z-[130] w-56 -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-lg border shadow-xl backdrop-blur"
                        style={{ background: theme.toolbar.panel, borderColor: theme.toolbar.border }}
                        onMouseDown={(event) => event.stopPropagation()}
                        onPointerDown={(event) => event.stopPropagation()}
                    >
                        <button
                            type="button"
                            className="flex h-10 w-full items-center px-3 text-left text-sm transition-colors"
                            style={{ color: theme.toolbar.item }}
                            onClick={() => finishPanoramaImport(CanvasNodeType.Panorama)}
                            onMouseEnter={(event) => {
                                event.currentTarget.style.background = theme.toolbar.itemHover;
                            }}
                            onMouseLeave={(event) => {
                                event.currentTarget.style.background = "transparent";
                            }}
                        >
                            作为全景图导入
                        </button>
                        <div className="h-px" style={{ background: theme.toolbar.border }} />
                        <button
                            type="button"
                            className="flex h-10 w-full items-center px-3 text-left text-sm transition-colors"
                            style={{ color: theme.toolbar.item }}
                            onClick={() => finishPanoramaImport(CanvasNodeType.Image)}
                            onMouseEnter={(event) => {
                                event.currentTarget.style.background = theme.toolbar.itemHover;
                            }}
                            onMouseLeave={(event) => {
                                event.currentTarget.style.background = "transparent";
                            }}
                        >
                            作为普通图片导入
                        </button>
                    </div>
                ) : null}
                <input ref={imageInputRef} type="file" multiple accept="image/*,video/*,audio/mpeg,audio/wav,audio/x-wav,.mp3,.wav" className="hidden" onChange={handleImageInputChange} />

                <CanvasNodeInfoModal node={infoNode} open={Boolean(infoNode)} onClose={() => setInfoNodeId(null)} />

                <Modal
                    title="截取音频"
                    open={Boolean(audioTrimNode)}
                    centered
                    width={360}
                    confirmLoading={trimmingAudio}
                    closable={!trimmingAudio}
                    okText="确认截取"
                    cancelText="取消"
                    okButtonProps={{ disabled: audioTrimTooShort }}
                    cancelButtonProps={{ disabled: trimmingAudio }}
                    onCancel={() => {
                        if (!trimmingAudio) setAudioTrimNodeId(null);
                    }}
                    onOk={async () => {
                        if (!audioTrimNode || audioTrimTooShort) return;

                        audioTrimRef.current?.pause();
                        const id = await extractAudio(audioTrimNode, {
                            start: audioTrimStart,
                            end: audioTrimEnd,
                        });
                        if (id) setAudioTrimNodeId(null);
                    }}
                    modalRender={(content) => (
                        <div className="select-none" data-canvas-no-zoom>
                            {content}
                        </div>
                    )}
                >
                    <div className="space-y-4 py-2">
                        <Slider
                            {...{ allowCross: false, pushable: 0.5 }}
                            range={{ draggableTrack: true }}
                            min={0}
                            max={audioTrimDuration || 1}
                            step={0.01}
                            value={[audioTrimStart, audioTrimEnd]}
                            disabled={trimmingAudio || audioTrimDuration < 0.5}
                            ariaLabelForHandle={["截取开始时间", "截取结束时间"]}
                            tooltip={{ formatter: (value) => `${(value ?? 0).toFixed(2)} 秒` }}
                            onChange={(value: number | number[]) => {
                                if (!Array.isArray(value)) return;
                                const [start, end] = value;
                                if (Math.round((end - start) * 100) < 50) return;
                                audioTrimRef.current?.pause();
                                if (audioTrimRef.current) audioTrimRef.current.currentTime = start;
                                setAudioTrimStart(start);
                                setAudioTrimEnd(end);
                            }}
                        />

                        <div className="flex justify-between text-xs tabular-nums opacity-60">
                            <span>{audioTrimStart.toFixed(2)} 秒</span>
                            <span>选中 {(audioTrimEnd - audioTrimStart).toFixed(2)} 秒</span>
                            <span>{audioTrimEnd.toFixed(2)} 秒</span>
                        </div>

                        <div className="flex justify-center">
                            <Button
                                type="text"
                                shape="circle"
                                aria-label={audioTrimPlaying ? "暂停" : "播放"}
                                disabled={trimmingAudio || audioTrimTooShort}
                                icon={audioTrimPlaying ? <Pause className="size-4" /> : <Play className="size-4" />}
                                onClick={() => {
                                    const audio = audioTrimRef.current;
                                    if (!audio) return;

                                    if (!audio.paused) {
                                        audio.pause();
                                        return;
                                    }

                                    if (audio.currentTime < audioTrimStart || audio.currentTime >= audioTrimEnd) {
                                        audio.currentTime = audioTrimStart;
                                    }

                                    void audio.play().catch((error) => {
                                        if (error.name !== "AbortError") message.error("音频试听失败");
                                    });
                                }}
                            />
                        </div>
                    </div>
                </Modal>

                {cropNode?.metadata?.content ? <CanvasNodeCropDialog dataUrl={cropNode.metadata.content} open={Boolean(cropNode)} onClose={() => setCropNodeId(null)} onConfirm={(crop) => cropImageNode(cropNode!, crop)} /> : null}

                {maskEditNode?.metadata?.content && maskEditConfig ? (
                    <CanvasNodeMaskEditDialog
                        dataUrl={maskEditNode.metadata.content}
                        open={Boolean(maskEditNode)}
                        config={{ ...maskEditConfig, model: currentMaskEditModel, imageChannelId: currentMaskEditChannelId }}
                        model={currentMaskEditModel}
                        channelId={currentMaskEditChannelId}
                        onModelChange={(model, channelId) => {
                            setMaskEditModel(model);
                            setMaskEditChannelId(channelId || "");
                        }}
                        onMissingConfig={() => openConfigDialog(true)}
                        onClose={() => {
                            setMaskEditNodeId(null);
                            setMaskEditModel("");
                            setMaskEditChannelId("");
                        }}
                        onConfirm={(payload) => void maskEditImageNode(maskEditNode!, payload)}
                    />
                ) : null}

                {splitNode?.metadata?.content ? <CanvasNodeSplitDialog dataUrl={splitNode.metadata.content} open={Boolean(splitNode)} onClose={() => setSplitNodeId(null)} onConfirm={(params) => splitImageNode(splitNode!, params)} /> : null}

                {upscaleNode?.metadata?.content ? (
                    <CanvasNodeUpscaleDialog dataUrl={upscaleNode.metadata.content} open={Boolean(upscaleNode)} onClose={() => setUpscaleNodeId(null)} onConfirm={(params) => void upscaleImageNode(upscaleNode!, params)} />
                ) : null}

                <Modal title="AI 超分" open={Boolean(superResolveNode?.metadata?.content)} centered footer={null} onCancel={() => setSuperResolveNodeId(null)}>
                    <div className="py-8 text-center text-base font-medium">暂未实现</div>
                </Modal>

                {angleNode?.metadata?.content ? <CanvasNodeAngleDialog dataUrl={angleNode.metadata.content} open={Boolean(angleNode)} onClose={() => setAngleNodeId(null)} onConfirm={(params) => void generateAngleNode(angleNode!, params)} /> : null}

                {previewNode?.metadata?.content
                    ? (() => {
                          const group = getBatchGroupNodes(previewNode);
                          const isRoot = previewNode.metadata?.isBatchRoot;
                          const activeItemNode = isRoot ? group.find((n) => n.id === previewNode.metadata?.primaryImageId) || group[0] || previewNode : previewNode;
                          const currentIndex = group.findIndex((n) => n.id === activeItemNode.id);
                          return (
                              <FullscreenPreview
                                  src={activeItemNode.metadata?.content || ""}
                                  alt={activeItemNode.title || "图片"}
                                  isVideo={activeItemNode.type === CanvasNodeType.Video}
                                  isPanorama={activeItemNode.type === CanvasNodeType.Panorama}
                                  proxyGeneratedPanorama={activeItemNode.type === CanvasNodeType.Panorama && Boolean(activeItemNode.metadata?.imageTaskId || activeItemNode.metadata?.imageTaskResultId) && !activeItemNode.metadata?.storageKey}
                                  onDownload={() => downloadNodeImage(activeItemNode)}
                                  onClose={() => setPreviewNodeId(null)}
                                  hasPrev={currentIndex > 0}
                                  hasNext={currentIndex < group.length - 1}
                                  onPrev={() => setPreviewNodeId(group[currentIndex - 1].id)}
                                  onNext={() => setPreviewNodeId(group[currentIndex + 1].id)}
                              />
                          );
                      })()
                    : null}

                <Modal
                    title="清空画布？"
                    open={clearConfirmOpen}
                    centered
                    onCancel={() => setClearConfirmOpen(false)}
                    footer={
                        <>
                            <Button onClick={() => setClearConfirmOpen(false)}>取消</Button>
                            <Button danger type="primary" onClick={clearCanvas}>
                                清空
                            </Button>
                        </>
                    }
                >
                    <p className="text-sm opacity-60">这会删除当前画布上的所有节点和连线。</p>
                </Modal>

                <AssetPickerModal
                    open={assetPickerOpen}
                    defaultTab={assetPickerTab}
                    onInsert={handleAssetInsert}
                    onClose={() => {
                        assetInsertPositionRef.current = null;
                        setAssetPickerOpen(false);
                    }}
                />
            </section>
            {assistantMounted ? (
                <CanvasAssistantPanel
                    canvasId={projectId}
                    nodes={nodes}
                    selectedNodeIds={selectedNodeIds}
                    referenceNodeClick={agentReferenceNodeClick}
                    sessions={chatSessions}
                    activeSessionId={activeChatId}
                    agentConfig={resolvedAgentConfig}
                    width={panelLayout.agentWidth}
                    maxWidth={panelLayout.agentMax}
                    onWidthChange={(width) => setAgentPanel((current) => ({ ...current, width }))}
                    onFocusNode={focusNode}
                    onSessionsChange={handleAssistantSessionsChange}
                    onAgentConfigChange={handleAgentConfigChange}
                    onPasteImage={pasteAssistantImage}
                    onOpenUpload={() => handleUploadRequest()}
                    onOpenAssets={() => {
                        assetInsertPositionRef.current = null;
                        setAssetPickerTab("my-assets");
                        setAssetPickerOpen(true);
                    }}
                    getAgentContext={getCanvasAgentContext}
                    onExecuteAction={executeCanvasAgentAction}
                    onContinueWork={continueCanvasWork}
                    onOpenContinuation={openAgentContinuation}
                    onClaimContinuation={claimAgentContinuation}
                    onCancelContinuation={cancelAgentContinuation}
                    onCollapseStart={() => setAgentPanel((current) => ({ ...current, open: false }))}
                    onCollapse={() => setAssistantMounted(false)}
                    initialRequest={initialAgentRequest}
                    onInitialRequestConsumed={() => setInitialAgentRequest(null)}
                />
            ) : null}
            </div>
            <Modal title="本机恢复草稿" open={recoveryOpen} onCancel={() => setRecoveryOpen(false)} footer={<div className="flex items-center justify-between gap-2">
                {recoveryDrafts.length ? <Popconfirm title="清空当前画布的恢复草稿？" description="仅删除这些本机旧版本，不影响当前画布和已生成素材。删除后无法恢复。" okText="确认清空" cancelText="取消" okButtonProps={{ danger: true, loading: deletingRecovery }} onConfirm={() => deleteRecoveryDrafts(recoveryDrafts)} zIndex={3100}>
                    <Button danger disabled={deletingRecovery}>清空当前画布草稿</Button>
                </Popconfirm> : <span />}
                <Button onClick={() => setRecoveryOpen(false)}>关闭</Button>
            </div>} zIndex={3000}>
                <p className="mb-3 text-sm">这里保留未同步的本机旧版本。确认当前画布已是最新时，可以删除旧草稿；不会删除当前画布、服务器数据或图片视频。</p>
                {recoveryDrafts.length ? recoveryDrafts.map((draft, index) => <div key={draft.id + ":" + index} className="mb-3 rounded-lg border p-3">
                    <div>{draft.title} · {draft.nodes.length} 个节点</div>
                    <div className="my-2 text-xs">{new Date(draft.updatedAt).toLocaleString()}</div>
                    <div className="flex flex-wrap gap-2"><Button disabled={deletingRecovery} onClick={() => {
                        const url = URL.createObjectURL(new Blob([JSON.stringify(draft, null, 2)], { type: "application/json" }));
                        const anchor = document.createElement("a"); anchor.href = url; anchor.download = draft.title.replace(/[\/:*?"<>|]/g, "_") + "-恢复草稿.json"; anchor.click(); URL.revokeObjectURL(url);
                    }}>导出草稿</Button>
                    <Button disabled={sessionInvalid || deletingRecovery} onClick={() => { const store = useCanvasStore.getState(); const id = store.importProject({ ...draft, title: draft.title + "（恢复草稿）" }); setRecoveryOpen(false); router.push("/canvas/" + id); }}>恢复为新画布</Button>
                    <Popconfirm title="删除这份恢复草稿？" description="仅删除本机旧版本，不影响当前画布。删除后无法恢复。" okText="确认删除" cancelText="取消" okButtonProps={{ danger: true, loading: deletingRecovery }} onConfirm={() => deleteRecoveryDrafts([draft])} zIndex={3100}>
                        <Button danger disabled={deletingRecovery} icon={<Trash2 size={14} />}>删除</Button>
                    </Popconfirm></div>
                </div>) : <p>没有额外待恢复版本。当前页面内容仍有本机草稿备份。</p>}
            </Modal>
        </main>
    );
}

function FullscreenPreview({
    src,
    alt,
    isVideo,
    isPanorama,
    proxyGeneratedPanorama = false,
    onDownload,
    onClose,
    hasPrev,
    hasNext,
    onPrev,
    onNext,
}: {
    src: string;
    alt: string;
    isVideo?: boolean;
    isPanorama?: boolean;
    proxyGeneratedPanorama?: boolean;
    onDownload: () => void;
    onClose: () => void;
    hasPrev?: boolean;
    hasNext?: boolean;
    onPrev?: () => void;
    onNext?: () => void;
}) {
    const [zoom, setZoom] = useState<number>(1);
    const [panOffset, setPanOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
    const [isDragging, setIsDragging] = useState<boolean>(false);
    const [videoDuration, setVideoDuration] = useState(0);
    const [videoTime, setVideoTime] = useState(0);
    const [isVideoPlaying, setIsVideoPlaying] = useState(false);
    const [videoVolume, setVideoVolume] = useState(1);
    const dragStartRef = useRef<{ x: number; y: number; panX: number; panY: number }>({ x: 0, y: 0, panX: 0, panY: 0 });
    const imgRef = useRef<HTMLImageElement>(null);
    const videoRef = useRef<HTMLVideoElement>(null);
    const videoPlayerRef = useRef<HTMLDivElement>(null);

    const toggleVideoPlayback = () => {
        const video = videoRef.current;
        if (!video) return;
        if (video.paused) void video.play();
        else video.pause();
    };

    useEffect(() => {
        if (!isVideo) return;
        const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        videoRef.current?.focus({ preventScroll: true });
        return () => previousFocus?.focus({ preventScroll: true });
    }, [isVideo]);

    useEffect(() => {
        const el = imgRef.current;
        if (!el) return;
        el.addEventListener("wheel", handleWheel, { passive: false });
        return () => el.removeEventListener("wheel", handleWheel);
    });

    const handleWheel = (e: WheelEvent) => {
        e.stopPropagation();
        e.preventDefault();
        setZoom((z) => {
            const next = Math.max(0.2, Math.min(8, z - e.deltaY * 0.001));
            if (next <= 1) setPanOffset({ x: 0, y: 0 });
            return next;
        });
    };

    const handlePointerDown = (e: ReactPointerEvent) => {
        e.stopPropagation();
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        setIsDragging(true);
        dragStartRef.current = { x: e.clientX, y: e.clientY, panX: panOffset.x, panY: panOffset.y };
    };

    const handlePointerMove = (e: ReactPointerEvent) => {
        if (!isDragging) return;
        e.preventDefault();
        setPanOffset({
            x: dragStartRef.current.panX + (e.clientX - dragStartRef.current.x),
            y: dragStartRef.current.panY + (e.clientY - dragStartRef.current.y),
        });
    };

    const handlePointerUp = (e: ReactPointerEvent) => {
        setIsDragging(false);
        e.currentTarget.releasePointerCapture(e.pointerId);
    };

    return (
        <div className="fixed inset-0 z-[2000] flex items-center justify-center bg-black/80 backdrop-blur-sm" data-canvas-no-zoom={isPanorama ? "" : undefined} onClick={onClose}>
            {hasPrev || hasNext ? (
                <>
                    <button
                        type="button"
                        disabled={!hasPrev}
                        onClick={(e) => {
                            e.stopPropagation();
                            onPrev?.();
                        }}
                        onPointerDown={(e) => e.stopPropagation()}
                        className="absolute left-4 top-1/2 z-[2010] -translate-y-1/2 flex size-10 items-center justify-center rounded-full border border-white/10 bg-white/5 text-white transition-all hover:bg-white/10 hover:scale-105 active:scale-95 disabled:opacity-20 disabled:cursor-not-allowed"
                    >
                        <ChevronLeft className="size-6" />
                    </button>
                    <button
                        type="button"
                        disabled={!hasNext}
                        onClick={(e) => {
                            e.stopPropagation();
                            onNext?.();
                        }}
                        onPointerDown={(e) => e.stopPropagation()}
                        className="absolute right-4 top-1/2 z-[2010] -translate-y-1/2 flex size-10 items-center justify-center rounded-full border border-white/10 bg-white/5 text-white transition-all hover:bg-white/10 hover:scale-105 active:scale-95 disabled:opacity-20 disabled:cursor-not-allowed"
                    >
                        <ChevronRight className="size-6" />
                    </button>
                </>
            ) : null}
            {isPanorama ? (
                <div
                    className="h-[85vh] w-[85vw] supports-[height:round(1px,1px)]:h-[round(85vh,1px)] supports-[height:round(1px,1px)]:w-[round(85vw,1px)] overflow-hidden rounded-2xl shadow-[0_24px_72px_rgba(0,0,0,0.4)]"
                    onClick={(event) => event.stopPropagation()}
                >
                    <CanvasPanoramaViewer src={src} alt={alt} proxyGeneratedPanorama={proxyGeneratedPanorama} immersive />
                </div>
            ) : isVideo ? (
                <div
                    ref={videoPlayerRef}
                    className="relative flex max-h-[85vh] max-w-[85vw] items-center justify-center overflow-hidden rounded-2xl bg-black shadow-[0_24px_72px_rgba(0,0,0,0.4)] fullscreen:h-screen fullscreen:w-screen fullscreen:max-h-none fullscreen:max-w-none fullscreen:rounded-none [&:fullscreen>video]:h-screen [&:fullscreen>video]:w-screen [&:fullscreen>video]:max-h-none [&:fullscreen>video]:max-w-none"
                    onClick={(event) => event.stopPropagation()}
                    onKeyDownCapture={(event) => {
                        if (event.code !== "Space") return;
                        event.preventDefault();
                        event.stopPropagation();
                        toggleVideoPlayback();
                    }}
                    data-canvas-no-zoom
                >
                    <video
                        ref={videoRef}
                        src={src}
                        aria-label={alt}
                        tabIndex={-1}
                        playsInline
                        preload="metadata"
                        onLoadStart={() => {
                            setVideoDuration(0);
                            setVideoTime(0);
                            setIsVideoPlaying(false);
                        }}
                        onDurationChange={(event) => setVideoDuration(event.currentTarget.duration)}
                        onTimeUpdate={(event) => setVideoTime(event.currentTarget.currentTime)}
                        onPlay={() => setIsVideoPlaying(true)}
                        onPause={() => setIsVideoPlaying(false)}
                        onVolumeChange={(event) => setVideoVolume(event.currentTarget.muted ? 0 : event.currentTarget.volume)}
                        onDoubleClick={(event) => {
                            event.preventDefault();
                            event.stopPropagation();
                        }}
                        className="block max-h-[85vh] max-w-[85vw] object-contain outline-none"
                    />
                    <button type="button" aria-label="关闭预览" onClick={onClose} className="absolute right-4 top-4 z-20 flex size-9 items-center justify-center rounded-lg text-white transition-colors hover:bg-black/25">
                        <X className="size-6" />
                    </button>
                    <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 bg-gradient-to-t from-black/85 via-black/40 to-transparent px-5 pb-3 pt-24">
                        <div className="mb-2 flex justify-between text-xs font-medium tabular-nums text-white">
                            <span>{formatPreviewTime(videoTime)}</span>
                            <span>{formatPreviewTime(videoDuration)}</span>
                        </div>
                        <input
                            type="range"
                            min={0}
                            max={videoDuration || 0}
                            step="0.01"
                            value={Math.min(videoTime, videoDuration || 0)}
                            aria-label="视频进度"
                            onChange={(event) => {
                                const time = Number(event.currentTarget.value);
                                if (videoRef.current) videoRef.current.currentTime = time;
                                setVideoTime(time);
                            }}
                            onPointerUp={() => videoRef.current?.focus({ preventScroll: true })}
                            className="pointer-events-auto block h-1 w-full cursor-pointer appearance-none rounded-full focus-visible:outline-none [&::-moz-range-thumb]:size-3 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:bg-white [&::-webkit-slider-thumb]:size-3 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-white"
                            style={{ background: `linear-gradient(to right, #67e8f9 ${videoDuration ? Math.min(videoTime / videoDuration, 1) * 100 : 0}%, rgba(255,255,255,0.35) 0)` }}
                        />
                        <div className="pointer-events-auto mt-2 flex items-center justify-between">
                            <div className="flex items-center gap-1">
                                <button type="button" aria-label={isVideoPlaying ? "暂停" : "播放"} onPointerDown={(event) => event.preventDefault()} onClick={toggleVideoPlayback} className={VIDEO_PREVIEW_CONTROL_CLASS}>
                                    {isVideoPlaying ? <Pause className="size-5" /> : <Play className="size-5" />}
                                </button>
                                <div className="group/volume flex items-center">
                                    <button
                                        type="button"
                                        aria-label={videoVolume === 0 ? "恢复声音" : "静音"}
                                        onPointerDown={(event) => event.preventDefault()}
                                        onClick={() => {
                                            if (videoRef.current) videoRef.current.muted = !videoRef.current.muted;
                                        }}
                                        className={VIDEO_PREVIEW_CONTROL_CLASS}
                                    >
                                        {videoVolume === 0 ? <VolumeX className="size-5" /> : <Volume2 className="size-5" />}
                                    </button>
                                    <input
                                        type="range"
                                        min={0}
                                        max={1}
                                        step="0.01"
                                        value={videoVolume}
                                        aria-label="音量"
                                        onChange={(event) => {
                                            const volume = Number(event.currentTarget.value);
                                            if (!videoRef.current) return;
                                            if (volume === 0) videoRef.current.muted = true;
                                            else {
                                                videoRef.current.volume = volume;
                                                videoRef.current.muted = false;
                                            }
                                        }}
                                        onPointerUp={() => videoRef.current?.focus({ preventScroll: true })}
                                        className="h-1 w-0 pointer-events-none cursor-pointer appearance-none rounded-full opacity-0 transition-[width,opacity] duration-200 focus-visible:outline-none group-hover/volume:mx-1 group-hover/volume:w-20 group-hover/volume:pointer-events-auto group-hover/volume:opacity-100 [&::-moz-range-thumb]:size-2 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:bg-white [&::-webkit-slider-thumb]:size-2 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-white"
                                        style={{ background: `linear-gradient(to right, white ${videoVolume * 100}%, rgba(255,255,255,0.35) 0)` }}
                                    />
                                </div>
                            </div>
                            <div className="flex items-center gap-1">
                                <button type="button" aria-label="下载视频" onPointerDown={(event) => event.preventDefault()} onClick={onDownload} className={VIDEO_PREVIEW_CONTROL_CLASS}>
                                    <Download className="size-5" />
                                </button>
                                <button
                                    type="button"
                                    aria-label="全屏播放"
                                    onPointerDown={(event) => event.preventDefault()}
                                    onClick={() => {
                                        if (document.fullscreenElement) void document.exitFullscreen();
                                        else void videoPlayerRef.current?.requestFullscreen();
                                    }}
                                    className={VIDEO_PREVIEW_CONTROL_CLASS}
                                >
                                    <Maximize className="size-5" />
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            ) : (
                <img
                    ref={imgRef}
                    src={src}
                    alt={alt}
                    draggable={false}
                    onPointerDown={handlePointerDown}
                    onPointerMove={handlePointerMove}
                    onPointerUp={handlePointerUp}
                    className={`max-h-[85vh] max-w-[85vw] object-contain rounded-2xl shadow-[0_24px_72px_rgba(0,0,0,0.4)] ${zoom > 1 ? "cursor-grab active:cursor-grabbing" : "cursor-default"}`}
                    onClick={(e) => e.stopPropagation()}
                    onDragStart={(e) => e.preventDefault()}
                    style={{
                        transform: `translate(${panOffset.x}px, ${panOffset.y}px) scale(${zoom})`,
                        transition: isDragging ? "none" : "transform 0.12s cubic-bezier(0.25, 0.46, 0.45, 0.94)",
                    }}
                />
            )}
        </div>
    );
}

function CanvasTopBar({
    modelSettings,
    onGenerationHistory,
    canvasAspectRatio,
    onCanvasAspectRatioChange,
    title,
    sidePanelOpen,
    onToggleSidePanel,
    titleDraft,
    isTitleEditing,
    onTitleDraftChange,
    onStartTitleEditing,
    onFinishTitleEditing,
    onCancelTitleEditing,
    canUndo,
    canRedo,
    onHome,
    onProjects,
    onCreateProject,
    onDeleteProject,
    onImportImage,
    onUndo,
    onRedo,
    onSave,
    onSaveAs,
    onCompareServer,
    saving,
    saveDisabled,
    saveStatus,
    saveDetail,
    assistantCollapsed,
    onExpandAssistant,
}: {
    modelSettings: ReactNode;
    canvasAspectRatio: string;
    onCanvasAspectRatioChange: (value: string) => void;
    onGenerationHistory: () => void;
    title: string;
    sidePanelOpen: boolean;
    onToggleSidePanel: () => void;
    titleDraft: string;
    isTitleEditing: boolean;
    onTitleDraftChange: (value: string) => void;
    onStartTitleEditing: () => void;
    onFinishTitleEditing: () => void;
    onCancelTitleEditing: () => void;
    canUndo: boolean;
    canRedo: boolean;
    onHome: () => void;
    onProjects: () => void;
    onCreateProject: () => void;
    onDeleteProject: () => void;
    onImportImage: () => void;
    onUndo: () => void;
    onRedo: () => void;
    onSave: () => void;
    onSaveAs: () => void;
    onCompareServer: () => void;
    saving: boolean;
    saveDisabled: boolean;
    saveStatus: string;
    saveDetail: string;
    assistantCollapsed: boolean;
    onExpandAssistant: () => void;
}) {
    const colorTheme = useThemeStore((state) => state.theme);
    const theme = canvasThemes[colorTheme];
    const titleRef = useRef<HTMLDivElement>(null);
    const accountRef = useRef<HTMLDivElement>(null);
    const [shortcutsOpen, setShortcutsOpen] = useState(false);
    const [accountOpen, setAccountOpen] = useState(false);

    useEffect(() => {
        if (!isTitleEditing) return;
        const close = (event: PointerEvent) => {
            if (!titleRef.current?.contains(event.target as Node)) onFinishTitleEditing();
        };
        document.addEventListener("pointerdown", close, true);
        return () => document.removeEventListener("pointerdown", close, true);
    }, [isTitleEditing, onFinishTitleEditing]);

    useEffect(() => {
        if (!accountOpen) return;
        const close = (event: PointerEvent) => {
            if (!accountRef.current?.contains(event.target as Node)) setAccountOpen(false);
        };
        document.addEventListener("pointerdown", close, true);
        return () => document.removeEventListener("pointerdown", close, true);
    }, [accountOpen]);

    return (
        <>
            <div data-canvas-topbar className="@container pointer-events-none absolute left-0 right-0 top-0 z-50 flex h-16 items-center justify-between gap-2 px-2 @min-[900px]:px-4">
                <div data-canvas-topbar-start className="pointer-events-auto flex min-w-0 flex-1 items-center gap-1.5">
                    <button
                        type="button"
                        onClick={onHome}
                        aria-label="返回首页"
                        title="返回首页"
                        className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-md px-2 text-sm transition hover:bg-black/5 dark:hover:bg-white/10"
                        style={{ color: theme.node.text }}
                    >
                        <Home className="size-4" />
                        <span className="hidden @min-[900px]:inline">首页</span>
                    </button>
                    <button
                        type="button"
                        onClick={onToggleSidePanel}
                        className="grid size-7 shrink-0 place-items-center rounded-full transition hover:bg-black/5 dark:hover:bg-white/10"
                        style={{ color: theme.node.text }}
                        aria-label={sidePanelOpen ? "收起左侧面板" : "展开左侧面板"}
                    >
                        {sidePanelOpen ? <PanelLeftClose className="size-4" /> : <PanelLeftOpen className="size-4" />}
                    </button>
                    <label className="hidden shrink-0 items-center gap-1 text-xs @min-[580px]:flex" style={{ color: theme.node.text }} title="仅统一手动创建的图片/视频节点及生成比例；Agent 创建的节点使用自身尺寸，上传素材、全景、源视频精修保留原比例">
                        <span className="hidden @min-[1100px]:inline">手动比例</span>
                        <select
                            aria-label="手动节点比例"
                            value={canvasAspectRatio}
                            onChange={(event) => onCanvasAspectRatioChange(event.target.value)}
                            className="h-8 max-w-28 rounded-md bg-transparent px-1 outline-none"
                            style={{ color: theme.node.text }}
                        >
                            <option value="" style={{ background: theme.toolbar.panel }}>
                                未统一
                            </option>
                            {["9:16", "16:9", "1:1", "4:3", "3:4", "3:2", "2:3", "21:9"].map((ratio) => (
                                <option key={ratio} value={ratio} style={{ background: theme.toolbar.panel }}>
                                    {ratio}
                                </option>
                            ))}
                        </select>
                    </label>
                    {modelSettings}
                    <Dropdown
                        trigger={["click"]}
                        menu={{
                            items: [
                                { key: "home", icon: <Home className="size-4" />, label: "主页", onClick: onHome },
                                { key: "save", icon: <Save className="size-4" />, label: "保存画布到服务器", disabled: saving || saveDisabled, onClick: onSave },
                                { key: "saveAs", label: "另存为新画布", disabled: saving || saveDisabled, onClick: onSaveAs },
                                { key: "compare", label: "查看服务器版本", disabled: saving || saveDisabled, onClick: onCompareServer },
                                { key: "history", label: "资产库 · 生成历史", onClick: onGenerationHistory },
                                { key: "projects", icon: <Images className="size-4" />, label: "我的画布", onClick: onProjects },
                                { type: "divider" },
                                { key: "new", icon: <Plus className="size-4" />, label: "新建画布", onClick: onCreateProject },
                                { key: "delete", danger: true, icon: <Trash2 className="size-4" />, label: "删除当前画布", onClick: onDeleteProject },
                                { type: "divider" },
                                { key: "import", icon: <Upload className="size-4" />, label: "导入素材", onClick: onImportImage },
                                { type: "divider" },
                                { key: "undo", disabled: !canUndo, icon: <Undo2 className="size-4" />, label: <MenuLabel text="撤销" shortcut="⌘ Z" />, onClick: onUndo },
                                { key: "redo", disabled: !canRedo, icon: <Redo2 className="size-4" />, label: <MenuLabel text="重做" shortcut="⌘ ⇧ Z / ⌘ Y" />, onClick: onRedo },
                            ],
                        }}
                    >
                        <button type="button" className="grid size-9 shrink-0 place-items-center rounded-full transition hover:bg-black/5 dark:hover:bg-white/10" style={{ color: theme.node.text }} aria-label="打开画布菜单">
                            <Menu className="size-5" />
                        </button>
                    </Dropdown>

                    <div ref={titleRef} className="flex min-w-0 flex-1 items-center gap-2">
                        {isTitleEditing ? (
                            <input
                                autoFocus
                                value={titleDraft}
                                onChange={(event) => onTitleDraftChange(event.target.value)}
                                onBlur={onFinishTitleEditing}
                                onKeyDown={(event) => {
                                    if (event.key === "Enter") onFinishTitleEditing();
                                    if (event.key === "Escape") onCancelTitleEditing();
                                }}
                                aria-label="画布名称"
                                className="w-full min-w-0 max-w-[360px] bg-transparent p-0 text-left text-base font-semibold tracking-normal outline-none"
                                style={{ color: theme.node.text }}
                            />
                        ) : (
                            <button
                                type="button"
                                data-canvas-title
                                className="min-w-0 max-w-full truncate border-b border-dashed border-transparent text-left text-base font-semibold tracking-normal transition hover:border-current"
                                style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
                                onDoubleClick={onStartTitleEditing}
                                title={title + "（双击修改画布名称）"}
                            >
                                {title}
                            </button>
                        )}
                    </div>
                </div>

                <div data-canvas-topbar-end className="pointer-events-auto flex shrink-0 items-center gap-1">
                    <span data-canvas-save-status role="status" title={saveDetail} className="hidden max-w-28 shrink-0 truncate whitespace-nowrap text-xs opacity-65 @min-[1100px]:inline" style={{ color: theme.node.text }}>
                        {saveStatus}
                    </span>
                    <button
                        type="button"
                        data-canvas-save
                        disabled={saving || saveDisabled}
                        onClick={onSave}
                        title={saveDetail + "（Ctrl / Cmd + S）"}
                        aria-label="保存画布"
                        className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-md px-2 text-sm transition hover:bg-black/5 disabled:opacity-40 dark:hover:bg-white/10"
                        style={{ color: theme.node.text }}
                    >
                        <Save className="size-4" />
                        <span className="hidden whitespace-nowrap @min-[900px]:inline">{saving ? "保存中…" : "保存"}</span>
                    </button>
                    <UserStatusActions
                        variant="canvas"
                        accountOpen={accountOpen}
                        onAccountOpenChange={setAccountOpen}
                        accountRef={accountRef}
                        getPopupContainer={(node) => node.parentElement || document.body}
                        onOpenShortcuts={() => {
                            setShortcutsOpen(true);
                            setAccountOpen(false);
                        }}
                    />
                    {assistantCollapsed ? (
                        <>
                            <span className="h-6 w-px" style={{ background: theme.toolbar.border }} />
                            <Button
                                type="text"
                                aria-label="展开 Agent"
                                title="展开 Agent"
                                className="!h-9 !rounded-xl !px-2 !font-medium"
                                style={{ background: theme.toolbar.panel, color: theme.node.text, boxShadow: "0 10px 30px rgba(28,25,23,.10)" }}
                                icon={<Bot className="size-4" />}
                                onClick={onExpandAssistant}
                            >
                                <span className="hidden @min-[900px]:inline">Agent</span>
                            </Button>
                        </>
                    ) : null}
                </div>
            </div>
            <Modal title="快捷键" open={shortcutsOpen} onCancel={() => setShortcutsOpen(false)} footer={null} centered>
                <div className="space-y-2 border-t pt-4 text-sm" style={{ borderColor: theme.node.stroke }}>
                    <Shortcut keys={["Space", "拖动"]} value="临时反转选择/移动工具" />
                    <Shortcut keys={["V"]} value="选择 / 移动节点" />
                    <Shortcut keys={["H"]} value="抓手工具 / 移动画布" />
                    <Shortcut keys={["Ctrl / Cmd", "S"]} value="保存整张画布到服务器数据库" />
                    <Shortcut keys={["滚轮"]} value="缩放画布" />
                    <Shortcut keys={["拖动"]} value="使用当前工具操作画布" />
                    <Shortcut keys={["Shift / Ctrl / Cmd", "点击"]} value="追加选择节点" />
                    <Shortcut keys={["Ctrl / Cmd", "G"]} value="创建组" />
                    <Shortcut keys={["Ctrl / Cmd", "C / V"]} value="复制 / 粘贴节点，或粘贴剪切板文本/图片" />
                    <Shortcut keys={["Ctrl / Cmd", "Z"]} value="撤销" />
                    <Shortcut keys={["Ctrl / Cmd", "Shift", "Z"]} value="重做" />
                    <Shortcut keys={["Delete / Backspace"]} value="删除选中" />
                    <Shortcut keys={["Esc"]} value="取消选择并关闭浮层" />
                    <Shortcut keys={["拖入图片/视频/音频"]} value="上传到画布" />
                </div>
            </Modal>
        </>
    );
}

function MenuLabel({ text, shortcut }: { text: string; shortcut: string }) {
    return (
        <span className="flex min-w-36 items-center justify-between gap-8">
            <span>{text}</span>
            <span className="text-xs opacity-45">{shortcut}</span>
        </span>
    );
}

function Shortcut({ keys, value }: { keys: string[]; value: string }) {
    return (
        <div className="grid grid-cols-[minmax(0,1fr)_120px] items-center gap-6 rounded-lg px-1 py-1.5">
            <span className="flex min-w-0 flex-wrap items-center gap-1.5">
                {keys.map((key, index) => (
                    <span key={`${key}-${index}`} className="flex items-center gap-1.5">
                        {index ? <span className="text-xs opacity-35">+</span> : null}
                        <kbd
                            className="min-w-9 rounded-md border px-2.5 py-1.5 text-center text-xs font-medium leading-none shadow-[inset_0_-1px_0_rgba(0,0,0,.08),0_1px_2px_rgba(0,0,0,.06)]"
                            style={{ borderColor: "rgba(120,113,108,.28)", background: "linear-gradient(#fff, rgba(245,245,244,.92))", color: "rgb(68,64,60)" }}
                        >
                            {key}
                        </kbd>
                    </span>
                ))}
            </span>
            <span className="text-right text-sm opacity-55">{value}</span>
        </div>
    );
}

function imageExtension(dataUrl: string) {
    return dataUrl.match(/^data:image[/]([^;]+)/)?.[1] || dataUrl.match(/image[/]([^;]+)/)?.[1] || "png";
}

function audioExtension(mimeType?: string) {
    if (mimeType?.includes("wav")) return "wav";
    if (mimeType?.includes("opus")) return "opus";
    if (mimeType?.includes("aac")) return "aac";
    if (mimeType?.includes("flac")) return "flac";
    if (mimeType?.includes("pcm")) return "pcm";
    return "mp3";
}

function imageMetadata(image: UploadedImage): CanvasNodeMetadata {
    return { content: image.url, storageKey: image.storageKey, status: "success", naturalWidth: image.width, naturalHeight: image.height, bytes: image.bytes, mimeType: image.mimeType };
}

function videoMetadata(video: UploadedFile): CanvasNodeMetadata {
    return { content: video.url, storageKey: video.storageKey, status: "success", naturalWidth: video.width, naturalHeight: video.height, bytes: video.bytes, mimeType: video.mimeType || "video/mp4", mediaDurationMs: video.durationMs };
}

function buildImportedVideoNode(video: UploadedFile, title: string, center: Position): CanvasNodeData {
    const size = fitNodeSize(video.width || 1280, video.height || 720, VIDEO_NODE_MAX_WIDTH, VIDEO_NODE_MAX_HEIGHT);
    return {
        id: `video-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        type: CanvasNodeType.Video,
        title,
        position: { x: center.x - size.width / 2, y: center.y - size.height / 2 },
        width: size.width,
        height: size.height,
        metadata: videoMetadata(video),
    };
}

function getNextDirectorOutputY(director: CanvasNodeData, nodes: CanvasNodeData[], connections: CanvasConnection[]) {
    return connections.reduce((y, connection) => {
        if (connection.fromNodeId !== director.id) return y;
        const output = nodes.find((node) => node.id === connection.toNodeId);
        return output?.type === CanvasNodeType.Image || output?.type === CanvasNodeType.Video ? Math.max(y, output.position.y + output.height + 36) : y;
    }, director.position.y);
}

function audioMetadata(audio: UploadedFile): CanvasNodeMetadata {
    return { content: audio.url, storageKey: audio.storageKey, status: "success", bytes: audio.bytes, mimeType: audio.mimeType || "audio/mpeg", mediaDurationMs: audio.durationMs };
}

function buildImageGenerationMetadata(type: CanvasImageGenerationType, config: AiConfig, count: number, references: ReferenceImage[]): CanvasNodeMetadata {
    return {
        generationType: type,
        model: config.model,
        channelId: config.imageChannelId || config.activeChannelId,
        size: config.size,
        quality: config.quality,
        count,
        references: references.map(referenceUrl).filter((url): url is string => Boolean(url)),
    };
}

function buildAudioGenerationMetadata(config: AiConfig, sourceMetadata?: CanvasNodeMetadata): CanvasNodeMetadata {
    return {
        model: config.model,
        channelId: config.audioChannelId || config.activeChannelId,
        audioVoice: config.audioVoice,
        audioFormat: config.audioFormat,
        audioSpeed: config.audioSpeed,
        audioInstructions: config.audioInstructions,
        grokTtsVoice: config.grokTtsVoice,
        grokTtsLanguage: config.grokTtsLanguage,
        grokTtsFormat: config.grokTtsFormat,
        grokTtsSpeed: config.grokTtsSpeed,
        glmTtsVoice: config.glmTtsVoice,
        glmTtsFormat: config.glmTtsFormat,
        glmTtsSpeed: config.glmTtsSpeed,
        mimoTtsVoice: config.mimoTtsVoice,
        mimoTtsFormat: config.mimoTtsFormat,
        mimoVoiceDesignPrompt: config.mimoVoiceDesignPrompt,
        geminiTtsVoice: config.geminiTtsVoice,
        mimoVoiceCloneAudioNodeId: sourceMetadata?.mimoVoiceCloneAudioNodeId,
        referenceAudioNodeId: sourceMetadata?.referenceAudioNodeId,
    };
}

function selectAudioReference(config: AiConfig, metadata: CanvasNodeMetadata | undefined, references: ReferenceAudio[]) {
    const autodl = isAutoDLConfig(config, config.model || config.audioModel);
    const indexTTS2 = isIndexTTS2Config(config, config.model || config.audioModel || "");
    const speech = speechModelForConfig(config, config.model || config.audioModel);
    if (speech ? speech.mode !== "reference" : !autodl && !indexTTS2 && !isMimoVoiceCloneModel(config.model || config.audioModel)) return undefined;
    const selectedId = (speech || autodl || indexTTS2 ? metadata?.referenceAudioNodeId : metadata?.mimoVoiceCloneAudioNodeId) || "";
    if (selectedId) {
        const selected = references.find((item) => item.id === selectedId);
        if (selected) return selected;
    }
    if (references.length === 1) return references[0];
    if (!references.length) throw new Error(indexTTS2 ? "请打开音频设置，上传本地音色音频或连接参考音频节点" : "请连接参考音频节点");
    throw new Error("已连接多个音频节点，请在音频设置中选择参考音频");
}

function referenceUrl(image: ReferenceImage) {
    return image.url || (!image.dataUrl.startsWith("data:") ? image.dataUrl : undefined) || image.storageKey;
}

function withCanvasVideoAdvancedConfig(config: AiConfig, context: Pick<NodeGenerationContext, "videoMultiPrompt" | "videoElementList">): AiConfig {
    const kieKlingV3 = isKIEKlingV3Config(config, config.model || config.videoModel);
    const kieKlingOmni = kieKlingOmniVariant(config, config.model || config.videoModel);
    return {
        ...config,
        videoNegativePrompt: kieKlingV3 ? "" : config.videoNegativePrompt,
        videoMultiShot: kieKlingOmni === "transformation" ? "false" : config.videoMultiShot,
        videoShotType: kieKlingV3 && !kieKlingOmni ? "intelligence" : config.videoShotType,
        videoMultiPrompt: context.videoMultiPrompt.length ? context.videoMultiPrompt : config.videoMultiPrompt,
        videoElementList: context.videoElementList.length ? context.videoElementList : config.videoElementList,
    };
}

function generationReferenceUrls(context: {
    referenceImages: ReferenceImage[];
    firstFrame?: ReferenceImage | null;
    lastFrame?: ReferenceImage | null;
    referenceVideos: Array<{ storageKey?: string; url?: string }>;
    referenceAudios?: Array<{ storageKey?: string; url?: string }>;
}) {
    return [
        context.firstFrame ? referenceUrl(context.firstFrame) : null,
        context.lastFrame ? referenceUrl(context.lastFrame) : null,
        ...context.referenceImages.map(referenceUrl).filter((url): url is string => Boolean(url)),
        ...context.referenceVideos.map((video) => video.url || video.storageKey).filter((url): url is string => Boolean(url)),
        ...(context.referenceAudios || []).map((audio) => audio.url || audio.storageKey).filter((url): url is string => Boolean(url)),
    ].filter((url): url is string => Boolean(url));
}

async function resolveMetadataReferences(metadata: CanvasNodeMetadata, nodes: CanvasNodeData[], fallbackNodeId: string) {
    if (metadata.generationType !== "edit") return [];
    if (!metadata.references?.length) throw new MissingCanvasReferenceError(fallbackNodeId, "当前图片节点的历史记录缺少参考图片地址");
    const references = await Promise.all(
        metadata.references.map(async (url, index) => {
            const isStorageKey = url.startsWith("image:") || url.startsWith("server:");
            const sourceNode = nodes.find((node) => [node.metadata?.storageKey, node.metadata?.content, node.metadata?.unavailableSourceUrl].includes(url));
            let dataUrl = "";
            try {
                dataUrl = isStorageKey ? await resolveImageUrl(url, "") : url;
            } catch (error) {
                throw new MissingCanvasReferenceError(sourceNode?.id || fallbackNodeId, error instanceof Error ? error.message : `历史参考图 ${index + 1} 已丢失，请重新上传或关联`);
            }
            if (!dataUrl) throw new MissingCanvasReferenceError(sourceNode?.id || fallbackNodeId, `历史参考图 ${index + 1} 已丢失，请重新上传或关联`);
            return { id: sourceNode?.id || `${index}`, name: sourceNode?.title || `reference-${index + 1}.png`, type: "image/png", dataUrl, storageKey: isStorageKey ? url : undefined };
        }),
    );
    return references;
}

async function hydrateCanvasImages(nodes: CanvasNodeData[], onResolved: (source: CanvasNodeData, resolved: CanvasNodeData) => void) {
    const pending = nodes.filter((node) => {
        const content = node.metadata?.content;
        return Boolean(node.metadata?.storageKey && [CanvasNodeType.Video, CanvasNodeType.Audio].includes(node.type))
            || Boolean(isCanvasImageNodeType(node.type) && content && (node.metadata?.storageKey || content.startsWith("data:image/")));
    });
    let nextIndex = 0;
    const workerCount = Math.min(4, pending.length);
    await Promise.all(Array.from({ length: workerCount }, async () => {
        while (nextIndex < pending.length) {
            const node = pending[nextIndex++];
            try {
                const content = node.metadata?.content;
                let resolved = node;
                if ((node.type === CanvasNodeType.Video || node.type === CanvasNodeType.Audio) && node.metadata?.storageKey) {
                    resolved = { ...node, metadata: { ...node.metadata, content: await resolveMediaUrl(node.metadata.storageKey, content) } };
                } else if (isCanvasImageNodeType(node.type) && content && node.metadata?.storageKey) {
                    resolved = { ...node, metadata: { ...node.metadata, content: await resolveImageUrl(node.metadata.storageKey, content) } };
                } else if (isCanvasImageNodeType(node.type) && content?.startsWith("data:image/")) {
                    resolved = { ...node, metadata: { ...node.metadata, ...imageMetadata(await uploadImage(content, { localOnly: true })) } };
                }
                onResolved(node, resolved);
            } catch {
                // A missing cache or unavailable media service must not hide the canvas.
            }
        }
    }));
}

function syncAssistantReferences(sessions: CanvasAssistantSession[], nodes: CanvasNodeData[], restoreInterrupted = false) {
    const nodeById = new Map(nodes.map((node) => [node.id, node]));
    return sessions.map((session) => ({
        ...session,
        messages: session.messages.map((message) => {
            const interrupted = restoreInterrupted && (message.status === "thinking" || message.status === "running");
            return {
                ...message,
                text: interrupted && !message.text ? "上次 Agent 执行因页面关闭而中断；已提交的媒体任务会继续恢复，你可以让我从当前画布继续。" : message.text,
                status: interrupted ? ("waiting" as const) : message.status,
                activity: interrupted ? undefined : message.activity,
                references: message.references?.map((reference) => {
                    const node = nodeById.get(reference.id);
                    const content = node && assistantReferenceContentFromNode(node);
                    return content ? { ...reference, ...content } : reference;
                }),
            };
        }),
    }));
}

function getGenerationCount(count: string) {
    return Math.max(1, Math.min(15, Math.floor(Math.abs(Number(count)) || 1)));
}

function applyNodeConfigPatch(node: CanvasNodeData, patch: Partial<CanvasNodeData["metadata"]>) {
    const safePatch = node.type === CanvasNodeType.Video ? videoInputConfigPatch(node.metadata, { ...patch }) : { ...patch };
    if (node.type === CanvasNodeType.Video && safePatch.h3Workflow && h3WorkflowNumber(safePatch.workflowRef || node.metadata?.workflowRef)) {
        Object.assign(safePatch, { size: safePatch.h3Workflow.aspectRatio, seconds: String(safePatch.h3Workflow.seconds), vquality: safePatch.h3Workflow.resolution });
    }
    if (node.type === CanvasNodeType.Video && h3WorkflowNumber(safePatch.workflowRef) === 2 && node.metadata?.content && !node.metadata.h3SourceVideo && safePatch.h3SourceVideo === undefined) {
        safePatch.h3SourceVideo = {
            id: node.id,
            name: node.title || "当前视频",
            type: node.metadata.mimeType || "video/mp4",
            url: node.metadata.content,
            storageKey: node.metadata.storageKey,
            bytes: node.metadata.bytes,
            durationMs: node.metadata.mediaDurationMs,
        };
        safePatch.h3SourceVideoNodeId = node.id;
    }
    const isPanorama = isPanoramaNodeType(node.type);
    const next = { ...node, metadata: { ...node.metadata, ...safePatch, ...(isPanorama ? { size: PANORAMA_IMAGE_SIZE } : {}) } };
    const spec = isPanorama ? NODE_DEFAULT_SIZE[CanvasNodeType.Panorama] : node.type === CanvasNodeType.Video ? NODE_DEFAULT_SIZE[CanvasNodeType.Video] : NODE_DEFAULT_SIZE[CanvasNodeType.Image];
    const size = !isPanorama && typeof safePatch.size === "string" && !node.metadata?.content ? node.type === CanvasNodeType.Video ? videoNodeSizeFromRatio(safePatch.size) : nodeSizeFromRatio(safePatch.size, spec.width, spec.height) : null;
    return size && (isCanvasImageNodeType(node.type) || node.type === CanvasNodeType.Video) ? { ...next, ...size, position: { x: node.position.x + node.width / 2 - size.width / 2, y: node.position.y + node.height / 2 - size.height / 2 } } : next;
}

function getConnectionTargetAnchor(node: CanvasNodeData, current: ConnectionHandle) {
    return {
        x: current.handleType === "source" ? node.position.x : node.position.x + node.width,
        y: node.position.y + node.height / 2,
    };
}

function normalizeConnection(firstNodeId: string, secondNodeId: string, nodes: CanvasNodeData[], firstHandleType: "source" | "target") {
    const first = nodes.find((node) => node.id === firstNodeId);
    const second = nodes.find((node) => node.id === secondNodeId);
    if (!first || !second || first.id === second.id) return null;
    if (first.type === CanvasNodeType.Group || second.type === CanvasNodeType.Group) return null;
    if (first.type === CanvasNodeType.Composition || second.type === CanvasNodeType.Composition) {
        const from = firstHandleType === "target" ? second : first;
        const to = firstHandleType === "target" ? first : second;
        if (to.type === CanvasNodeType.Composition && ![CanvasNodeType.Video, CanvasNodeType.Composition, CanvasNodeType.Audio].includes(from.type)) return null;
        return { fromNodeId: from.id, toNodeId: to.id };
    }
    if (second.type === CanvasNodeType.Director) {
        if (!isCanvasImageNodeType(first.type)) return null;
        return firstHandleType === "target" ? { fromNodeId: second.id, toNodeId: first.id } : { fromNodeId: first.id, toNodeId: second.id };
    }
    if (first.type === CanvasNodeType.Director) {
        if (!isCanvasImageNodeType(second.type)) return null;
        return firstHandleType === "target" ? { fromNodeId: second.id, toNodeId: first.id } : { fromNodeId: first.id, toNodeId: second.id };
    }
    if (first.type === CanvasNodeType.Config && second.type === CanvasNodeType.Config) return null;
    if (second.type === CanvasNodeType.Config) return { fromNodeId: first.id, toNodeId: second.id };
    if (first.type === CanvasNodeType.Config && firstHandleType === "target") return { fromNodeId: second.id, toNodeId: first.id };
    if (first.type === CanvasNodeType.Config) return { fromNodeId: first.id, toNodeId: second.id };
    return { fromNodeId: first.id, toNodeId: second.id };
}

function getInputSummary(inputs: NodeGenerationInput[]) {
    return {
        textCount: inputs.filter((input) => input.type === "text").length,
        imageCount: inputs.filter((input) => input.type === "image").length,
        videoCount: inputs.filter((input) => input.type === "video").length,
        audioCount: inputs.filter((input) => input.type === "audio").length,
    };
}

function applyCanvasVideoTaskUpdate(nodes: CanvasNodeData[], nodeId: string, task: VideoResponse, config: AiConfig, startedAt: number, fallbackSize: { width: number; height: number }, clientTaskId?: string) {
    const target = nodes.find((node) => node.id === nodeId);
    // 轮询可能在停止或重试后才返回；仅接受当前任务的响应，避免旧结果复活或覆盖节点。
    if (!target || target.metadata?.status === "stopped" || (target.metadata?.status === "stopping" && !canvasVideoTaskCompleted(task)) || (clientTaskId && target.metadata?.clientTaskId !== clientTaskId)) return nodes;
    return nodes.map((node) => {
        if (node.id !== nodeId) return node;
        const progress = typeof task.progress === "number" ? Math.max(0, Math.min(100, task.progress)) : node.metadata?.progress || 0;
        const url = task.video_url || task.url || "";
        const completed = canvasVideoTaskCompleted(task);
        const failed = canvasVideoTaskFailed(task) || (completed && !url);
        const taskStartedAt = parseCanvasVideoTaskTime(task.started_at ?? task.startedAt ?? task.created_at ?? task.createdAt) || startedAt;
        const metadata: CanvasNodeMetadata = {
            ...node.metadata,
            taskRecovery: undefined,
			videoTaskState: completed || failed ? undefined : task.resultSavePending ? "saving_result" : task.status?.toLowerCase(),
            videoQueueCount: !completed && !failed && typeof task.queueCount === "number" && Number.isFinite(task.queueCount) ? Math.max(0, Math.floor(task.queueCount)) : undefined,
            videoQueueUpdatedAt: !completed && !failed && typeof task.queueCount === "number" && Number.isFinite(task.queueCount) ? Date.now() : undefined,
            status: failed ? NODE_STATUS_ERROR : completed ? NODE_STATUS_SUCCESS : NODE_STATUS_LOADING,
            errorDetails: failed ? task.error?.message || (completed ? "视频生成完成但没有返回视频地址" : "视频生成失败") : undefined,
            model: task.model || config.model,
            size: task.size || node.metadata?.size || config.size,
            seconds: task.seconds || node.metadata?.seconds || config.videoSeconds,
            vquality: node.metadata?.vquality || config.vquality,
            mode: node.metadata?.mode || config.videoMode,
            negativePrompt: node.metadata?.negativePrompt || config.videoNegativePrompt,
            generateAudio: node.metadata?.generateAudio || config.videoGenerateAudio,
            characterOrientation: node.metadata?.characterOrientation || config.videoCharacterOrientation,
            watermark: node.metadata?.watermark || config.videoWatermark,
            startedAt: taskStartedAt,
            ...taskTimingUpdate(node.metadata, task, clientTaskId || task.id || node.id, startedAt),
            durationMs: Date.now() - taskStartedAt,
            mediaDurationMs: completed ? task.mediaDurationMs || (url === node.metadata?.content ? node.metadata.mediaDurationMs : undefined) : undefined,
            progress,
            videoTaskId: task.task_id || task.id || node.metadata?.videoTaskId,
            videoTaskVideoId: task.video_id || node.metadata?.videoTaskVideoId,
            videoTaskTranslation: task.translationSnapshot,
            ...preparedVideoPromptPatch(node.metadata, task.videoPrompt),
        };
        if (!completed || !url) return { ...node, metadata };
        const taskSize = node.metadata?.videoDimensionsSource === url && node.metadata.naturalWidth && node.metadata.naturalHeight
            ? { width: node.metadata.naturalWidth, height: node.metadata.naturalHeight }
            : parseCanvasVideoTaskSize(task.size || config.size, fallbackSize);
        const videoSize = fitVideoDisplaySize(taskSize.width, taskSize.height, node);
        return {
            ...node,
            width: videoSize.width,
            height: videoSize.height,
            position: node.metadata?.creationSource === "agent" ? node.position : { x: node.position.x + node.width / 2 - videoSize.width / 2, y: node.position.y + node.height / 2 - videoSize.height / 2 },
            metadata: {
                ...metadata,
                content: url,
                storageKey: task.storageKey || "",
                status: NODE_STATUS_SUCCESS,
                naturalWidth: taskSize.width,
                naturalHeight: taskSize.height,
                bytes: task.bytes || 0,
                mimeType: task.mimeType || "video/mp4",
                progress: 100,
            },
        };
    });
}

function canvasImageTaskURLs(task: CanvasImageTask) {
    return [...new Set([...(task.image_urls || []), task.image_url || task.url || ""].map((url) => url.trim()).filter(Boolean))];
}

function canvasImageTaskChildIds(nodeId: string, task: CanvasImageTask) {
    return canvasImageTaskURLs(task).map((_, index) => `${nodeId}-result-${index}`);
}

function applyCanvasImageTaskUpdate(nodes: CanvasNodeData[], nodeId: string, task: CanvasImageTask, startedAt: number, fallbackSize: { width: number; height: number }, clientTaskId?: string) {
    const target = nodes.find((node) => node.id === nodeId);
    if (
        !target ||
        target.metadata?.status === "stopped" ||
        (target.metadata?.status === "stopping" && !canvasTaskCompleted(task.status) && !canvasImageTaskURLs(task).length && task.status.toLowerCase() !== "failed") ||
        (clientTaskId && target.metadata?.clientTaskId !== clientTaskId)
    )
        return nodes;
    if (target.metadata?.isBatchRoot && target.metadata.imageTaskId !== task.id) return nodes;
    const urls = canvasImageTaskURLs(task);
    const updated = nodes.map((node) => {
        if (node.id !== nodeId) return node;
        const progress = typeof task.progress === "number" ? Math.max(0, Math.min(100, task.progress)) : node.metadata?.progress || 0;
        const url = urls[0] || "";
        const completed = canvasTaskCompleted(task.status) || Boolean(url);
        const failed = canvasTaskFailed(task.status) || (completed && !url);
        const taskStartedAt = parseCanvasTaskTime(task.started_at ?? task.startedAt ?? task.created_at ?? task.createdAt) || startedAt;
        const metadata: CanvasNodeMetadata = {
            ...node.metadata,
            model: task.model || node.metadata?.model,
            status: failed ? NODE_STATUS_ERROR : completed ? NODE_STATUS_SUCCESS : NODE_STATUS_LOADING,
            errorDetails: failed ? task.error?.message || "图片生成失败" : undefined,
            startedAt: taskStartedAt,
            ...taskTimingUpdate(node.metadata, task, clientTaskId || task.id || node.id, startedAt),
            durationMs: Date.now() - taskStartedAt,
            progress,
            imageTaskId: task.id || node.metadata?.imageTaskId,
        };
        if (!completed || !url) return { ...node, metadata };
        const stored = task.imageStorage?.find((image) => image?.url === url);
        const isPanorama = isPanoramaNodeType(node.type);
        const requestedSize = nodeSizeFromRatio(node.metadata?.size || "", fallbackSize.width, fallbackSize.height);
        const naturalWidth = task.width || requestedSize?.width || fallbackSize.width || node.width;
        const naturalHeight = task.height || requestedSize?.height || fallbackSize.height || node.height;
        const imageSize = isPanorama ? PANORAMA_NODE_SIZE : fitNodeSize(naturalWidth, naturalHeight,
            node.metadata?.creationSource === "agent" ? Math.min(node.width, NODE_DEFAULT_SIZE[CanvasNodeType.Image].width) : NODE_DEFAULT_SIZE[CanvasNodeType.Image].width,
            node.metadata?.creationSource === "agent" ? Math.min(node.height, NODE_DEFAULT_SIZE[CanvasNodeType.Image].height) : NODE_DEFAULT_SIZE[CanvasNodeType.Image].height);
        return {
            ...node,
            width: imageSize.width,
            height: imageSize.height,
            position: node.metadata?.creationSource === "agent" ? node.position : { x: node.position.x + node.width / 2 - imageSize.width / 2, y: node.position.y + node.height / 2 - imageSize.height / 2 },
            metadata: {
                ...metadata,
                content: url,
                storageKey: task.storageKey || "",
                status: NODE_STATUS_SUCCESS,
                naturalWidth: stored?.width || naturalWidth,
                naturalHeight: stored?.height || naturalHeight,
                bytes: task.bytes || 0,
                mimeType: task.mimeType || "image/png",
                progress: 100,
                imageTaskResultId: task.id,
                panoramaProjection: isPanorama ? ("equirectangular" as const) : undefined,
            },
        };
    });
    const root = updated.find((node) => node.id === nodeId);
    if (!root) return updated;
    // 工作流批次结果回挂到原批次组：重建结果子节点及其位置，同时保持批次根节点的主图状态。
    const batchRootId = task.source === "workflow" ? root.metadata?.batchRootId : undefined;
    if (batchRootId) {
        const batchRoot = updated.find((node) => node.id === batchRootId);
        if (!batchRoot) return updated;
        const resultPrefix = `${nodeId}-result-`;
        const extraIds = canvasImageTaskChildIds(nodeId, task).slice(1);
        const taskChildIds = [nodeId, ...extraIds];
        const currentChildIds = (batchRoot.metadata?.batchChildIds || []).filter((id) => !id.startsWith(resultPrefix));
        const batchChildIds = currentChildIds.includes(nodeId) ? currentChildIds.flatMap((id) => (id === nodeId ? taskChildIds : [id])) : [...currentChildIds, ...taskChildIds];
        const targetNode: CanvasNodeData = {
            ...root,
            metadata: {
                ...root.metadata,
                isBatchRoot: undefined,
                batchChildIds: undefined,
                primaryImageId: undefined,
                imageBatchExpanded: undefined,
                batchRootId,
            },
        };
        const extraNodes = urls.slice(1).map((url, index): CanvasNodeData => {
            const stored = task.imageStorage?.find((image) => image?.url === url);
            const naturalWidth = stored?.width || root.metadata?.naturalWidth || root.width;
            const naturalHeight = stored?.height || root.metadata?.naturalHeight || root.height;
            const imageSize = isPanoramaNodeType(root.type) ? PANORAMA_NODE_SIZE : fitNodeSize(naturalWidth, naturalHeight, NODE_DEFAULT_SIZE[CanvasNodeType.Image].width, NODE_DEFAULT_SIZE[CanvasNodeType.Image].height);
            return {
                ...targetNode,
                id: extraIds[index],
                width: imageSize.width,
                height: imageSize.height,
                metadata: {
                    ...targetNode.metadata,
                    content: url,
                    storageKey: stored?.storageKey || "",
                    mimeType: stored?.mimeType || "image/png",
                    bytes: stored?.bytes || 0,
                    naturalWidth,
                    naturalHeight,
                    status: NODE_STATUS_SUCCESS,
                    progress: 100,
                    imageTaskId: undefined,
                    imageTaskResultId: task.id,
                },
            };
        });
        const childIndex = new Map(batchChildIds.map((id, index) => [id, index]));
        const flatNodes = updated
            .flatMap((node): CanvasNodeData[] => {
                if (node.id === nodeId) return [targetNode, ...extraNodes];
                return node.id.startsWith(resultPrefix) ? [] : [node];
            })
            .map((node) => {
                const index = childIndex.get(node.id);
                if (index === undefined || node.metadata?.batchRootId !== batchRootId) return node;
                return {
                    ...node,
                    position: {
                        x: batchRoot.position.x + batchRoot.width + 120 + (index % 2) * (fallbackSize.width + 36),
                        y: batchRoot.position.y + Math.floor(index / 2) * (fallbackSize.height + 36),
                    },
                };
            });
        const flatNodeById = new Map(flatNodes.map((node) => [node.id, node]));
        let primaryImageId = batchChildIds.includes(batchRoot.metadata?.primaryImageId || "") ? batchRoot.metadata?.primaryImageId : batchChildIds[0];
        let primaryNode = primaryImageId ? flatNodeById.get(primaryImageId) : undefined;
        if ([NODE_STATUS_ERROR, "stopping", "stopped"].includes(primaryNode?.metadata?.status || "") && !primaryNode?.metadata?.content) {
            const children = batchChildIds.flatMap((id) => {
                const child = flatNodeById.get(id);
                return child ? [child] : [];
            });
            const replacement = children.find((node) => Boolean(node.metadata?.content)) || children.find((node) => node.metadata?.status === NODE_STATUS_LOADING);
            if (replacement) {
                primaryNode = replacement;
                primaryImageId = replacement.id;
            }
        }
        return flatNodes.map((node) => {
            if (node.id !== batchRootId) return node;
            const primary = primaryNode?.metadata;
            return {
                ...node,
                ...(primaryNode?.metadata?.content ? { width: primaryNode.width, height: primaryNode.height } : {}),
                metadata: {
                    ...node.metadata,
                    isBatchRoot: true,
                    batchChildIds,
                    primaryImageId,
                    imageBatchExpanded: node.metadata?.imageBatchExpanded ?? true,
                    status: primary?.status || node.metadata?.status,
                    errorDetails: primary?.errorDetails,
                    startedAt: primary?.startedAt,
                    durationMs: primary?.durationMs,
                    progress: primary?.progress,
                    content: primary?.content,
                    storageKey: primary?.storageKey || "",
                    mimeType: primary?.mimeType,
                    bytes: primary?.bytes || 0,
                    naturalWidth: primary?.naturalWidth,
                    naturalHeight: primary?.naturalHeight,
                    panoramaProjection: primary?.panoramaProjection,
                    imageTaskId: undefined,
                    imageTaskResultId: primary?.imageTaskResultId,
                },
            };
        });
    }
    if (urls.length < 2) return updated;
    const supportsMultiOutput = task.source === "workflow" ? isCanvasImageNodeType(root.type) : root.type === CanvasNodeType.Image && isKIESeedreamLayerDecompositionModel(task.model);
    if (!supportsMultiOutput) return updated;
    const childIds = canvasImageTaskChildIds(nodeId, task);
    const childNodes = urls.map((url, index): CanvasNodeData => {
        const id = childIds[index];
        const stored = task.imageStorage?.find((image) => image?.url === url);
        return {
            ...root,
            id,
            position: {
                x: root.position.x + root.width + 120 + (index % 2) * (root.width + 36),
                y: root.position.y + Math.floor(index / 2) * (root.height + 36),
            },
            metadata: {
                ...root.metadata,
                content: url,
                status: NODE_STATUS_SUCCESS,
                progress: 100,
                storageKey: stored?.storageKey || "",
                mimeType: stored?.mimeType || "image/png",
                bytes: stored?.bytes || 0,
                naturalWidth: stored?.width || root.metadata?.naturalWidth,
                naturalHeight: stored?.height || root.metadata?.naturalHeight,
                imageTaskId: undefined,
                imageTaskResultId: task.id,
                isBatchRoot: undefined,
                batchChildIds: undefined,
                primaryImageId: undefined,
                imageBatchExpanded: undefined,
                batchRootId: nodeId,
            },
        };
    });
    return [
        ...updated
            .filter((node) => !childIds.includes(node.id))
            .map((node) => {
                if (node.id === nodeId) return { ...node, metadata: { ...node.metadata, isBatchRoot: true, batchChildIds: childIds, primaryImageId: childIds[0], imageBatchExpanded: true, count: urls.length } };
                if (node.metadata?.batchRootId === nodeId) return { ...node, metadata: { ...node.metadata, batchRootId: undefined } };
                return node;
            }),
        ...childNodes,
    ];
}

function applyCanvasImageTaskConnections(connections: CanvasConnection[], nodeId: string, task: CanvasImageTask, batchRootId?: string) {
    if (task.source === "workflow" && batchRootId) {
        const resultPrefix = `${nodeId}-result-`;
        const childIds = [nodeId, ...canvasImageTaskChildIds(nodeId, task).slice(1)];
        const childIdSet = new Set(childIds);
        const next = connections.filter((connection) => {
            if (connection.fromNodeId === nodeId && connection.toNodeId.startsWith(resultPrefix)) return false;
            return connection.fromNodeId !== batchRootId || !connection.toNodeId.startsWith(resultPrefix) || childIdSet.has(connection.toNodeId);
        });
        const existing = new Set(next.map((connection) => `${connection.fromNodeId}:${connection.toNodeId}`));
        return [...next, ...childIds.flatMap((childId): CanvasConnection[] => (existing.has(`${batchRootId}:${childId}`) ? [] : [{ id: `${batchRootId}-connection-${childId}`, fromNodeId: batchRootId, toNodeId: childId }]))];
    }
    if (task.source !== "workflow" && !isKIESeedreamLayerDecompositionModel(task.model)) return connections;
    const childIds = canvasImageTaskChildIds(nodeId, task);
    if (childIds.length < 2) return connections;
    const existing = new Set(connections.map((connection) => `${connection.fromNodeId}:${connection.toNodeId}`));
    return [...connections, ...childIds.flatMap((childId): CanvasConnection[] => (existing.has(`${nodeId}:${childId}`) ? [] : [{ id: `${nodeId}-connection-${childId}`, fromNodeId: nodeId, toNodeId: childId }]))];
}

function applyCanvasAudioTaskUpdate(nodes: CanvasNodeData[], nodeId: string, task: CanvasAudioTask, startedAt: number, clientTaskId?: string) {
    const target = nodes.find((node) => node.id === nodeId);
    if (!target || target.metadata?.status === "stopped" || (target.metadata?.status === "stopping" && !canvasTaskCompleted(task.status) && !task.audio_url && !task.url) || (clientTaskId && target.metadata?.clientTaskId !== clientTaskId)) return nodes;
    return nodes.map((node) => {
        if (node.id !== nodeId) return node;
        const progress = typeof task.progress === "number" ? Math.max(0, Math.min(100, task.progress)) : node.metadata?.progress || 0;
        const url = task.audio_url || task.url || "";
        const completed = canvasTaskCompleted(task.status) || Boolean(url);
        const failed = canvasTaskFailed(task.status) || (completed && !url);
        const taskStartedAt = parseCanvasTaskTime(task.started_at ?? task.startedAt ?? task.created_at ?? task.createdAt) || startedAt;
        const metadata: CanvasNodeMetadata = {
            ...node.metadata,
            taskRecovery: undefined,
            status: failed ? NODE_STATUS_ERROR : completed ? NODE_STATUS_SUCCESS : NODE_STATUS_LOADING,
            errorDetails: failed ? task.error?.message || "音频生成失败" : undefined,
            startedAt: taskStartedAt,
            ...taskTimingUpdate(node.metadata, task, clientTaskId || task.id || node.id, startedAt),
            durationMs: Date.now() - taskStartedAt,
            mediaDurationMs: completed ? task.mediaDurationMs || (url === node.metadata?.content ? node.metadata.mediaDurationMs : undefined) : undefined,
            progress,
            audioTaskId: task.id || node.metadata?.audioTaskId,
        };
        if (!completed || !url) return { ...node, metadata };
        return {
            ...node,
            metadata: {
                ...metadata,
                content: url,
                storageKey: task.storageKey || "",
                status: NODE_STATUS_SUCCESS,
                bytes: task.bytes || 0,
                mimeType: task.mimeType || "audio/mpeg",
                progress: 100,
                audioTaskResultId: task.id,
            },
        };
    });
}

function canvasVideoTaskFromMetadata(metadata?: CanvasNodeMetadata): VideoResponse {
    return {
        id: canvasVideoTaskId(metadata),
        task_id: metadata?.videoTaskId,
        video_id: metadata?.videoTaskVideoId,
        model: metadata?.model,
        status: metadata?.status,
        progress: metadata?.progress,
        ...(metadata?.videoTaskTranslation ? { parameter_translation: true, translationSnapshot: metadata.videoTaskTranslation } : {}),
    };
}

function canvasVideoTaskId(metadata?: CanvasNodeMetadata) {
    return metadata?.videoTaskVideoId || metadata?.videoTaskId || "";
}

function canvasVideoTaskCompleted(task: VideoResponse) {
    return Boolean(task.video_url || task.url) || ["completed", "complete", "done", "succeeded", "success"].includes((task.status || "").toLowerCase());
}

function canvasVideoTaskFailed(task: VideoResponse) {
    return ["failed", "fail", "error", "cancelled", "canceled"].includes((task.status || "").toLowerCase());
}

function parseCanvasVideoTaskSize(value: unknown, fallback: { width: number; height: number }) {
    return videoTaskDimensions(value, fallback);
}

function parseCanvasVideoTaskTime(value: unknown) {
    return parseCanvasTaskTime(value);
}

function parseCanvasTaskTime(value: unknown) {
    if (typeof value === "number") return value > 100000000000 ? value : value * 1000;
    if (typeof value !== "string" || !value.trim()) return 0;
    const numeric = Number(value);
    if (Number.isFinite(numeric)) return numeric > 100000000000 ? numeric : numeric * 1000;
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : 0;
}

function canvasAgentNodeSummary(node: CanvasNodeData) {
    return canvasAgentNodeIndex(node);
}

function canvasAgentNodeDetails(node: CanvasNodeData) {
    // Agent 先拿轻量索引，再按需读取详情；截断长文本可避免每轮把整段画布内容重复塞入上下文。
    const content = node.metadata?.content || "";
    const isText = node.type === CanvasNodeType.Text;
    const generationDurationMs = Number(node.metadata?.durationMs);
    const mediaDurationMs = Number(node.metadata?.mediaDurationMs);
    const requestedDurationSeconds = node.type === CanvasNodeType.Video ? Number(node.metadata?.seconds) : NaN;
    const timedMedia = node.type === CanvasNodeType.Video || node.type === CanvasNodeType.Audio || node.type === CanvasNodeType.Composition;
    return {
        id: node.id,
        type: node.type,
        title: node.title,
        text: isText ? content.slice(0, 4000) : undefined,
        mediaUrl: !isText && content && !content.startsWith("data:") ? content : undefined,
        hasMedia: !isText ? Boolean(content) : undefined,
        status: node.metadata?.status || "idle",
        prompt: isText && node.metadata?.prompt === content ? undefined : node.metadata?.prompt?.slice(0, 4000),
        model: node.metadata?.model,
        size: node.metadata?.size,
        seconds: node.metadata?.seconds,
        generateAudio: node.metadata?.generateAudio,
        spokenText: node.metadata?.spokenText,
        videoDialogue: node.metadata?.videoDialogue,
        audioPurpose:node.metadata?.audioPurpose,
        lyricAlignmentTaskId:node.metadata?.lyricAlignmentTaskId,
        lyricAlignment:node.metadata?.lyricAlignment,
        taskId: canvasRecoverableTaskId(node) || undefined,
        progress: node.metadata?.progress,
        generationDurationMs: Number.isFinite(generationDurationMs) && generationDurationMs >= 0 ? generationDurationMs : null,
        mediaDurationMs: mediaDurationMs > 0 ? mediaDurationMs : null,
        mediaDurationSeconds: mediaDurationMs > 0 ? mediaDurationMs / 1000 : null,
        mediaDurationStatus: timedMedia ? (mediaDurationMs > 0 ? "ready" : "unavailable") : "not_applicable",
        requestedDurationSeconds: Number.isFinite(requestedDurationSeconds) && requestedDurationSeconds > 0 ? requestedDurationSeconds : null,
        error: node.metadata?.errorDetails ? generationErrorMessage(node.metadata.errorDetails) : undefined,
        groupId: node.metadata?.groupId,
        workflowRef: node.metadata?.workflowRef,
        h3Workflow: node.metadata?.h3Workflow,
        h3SourceVideoNodeId: node.metadata?.h3SourceVideoNodeId,
        composition: node.metadata?.composition,
        compositionTaskId: node.metadata?.compositionTaskId,
        compositionStage: node.metadata?.compositionStage,
    };
}

function canvasAgentTaskSummary(node: CanvasNodeData) {
    const content = node.metadata?.content || "";
    const generationDurationMs = Number(node.metadata?.durationMs);
    const mediaDurationMs = Number(node.metadata?.mediaDurationMs);
    const requestedDurationSeconds = node.type === CanvasNodeType.Video ? Number(node.metadata?.seconds) : NaN;
    const timedMedia = node.type === CanvasNodeType.Video || node.type === CanvasNodeType.Audio || node.type === CanvasNodeType.Composition;
    return {
        type: node.type,
        status: node.metadata?.status || "idle",
        taskId: canvasRecoverableTaskId(node) || undefined,
        progress: node.metadata?.progress,
        generationDurationMs: Number.isFinite(generationDurationMs) && generationDurationMs >= 0 ? generationDurationMs : null,
        mediaDurationMs: mediaDurationMs > 0 ? mediaDurationMs : null,
        mediaDurationSeconds: mediaDurationMs > 0 ? mediaDurationMs / 1000 : null,
        mediaDurationStatus: timedMedia ? (mediaDurationMs > 0 ? "ready" : "unavailable") : "not_applicable",
        requestedDurationSeconds: Number.isFinite(requestedDurationSeconds) && requestedDurationSeconds > 0 ? requestedDurationSeconds : null,
        error: node.metadata?.errorDetails ? generationErrorMessage(node.metadata.errorDetails) : undefined,
        mediaUrl: content && !content.startsWith("data:") ? content : undefined,
    };
}

function canvasAgentVideoDurationHint(modelName: string) {
    const key = modelKey(modelName);
    if (isCogVideoX3Model(key)) return { values: [5, 10], range: "仅 5 或 10 秒" };
    if (key.includes("seedance-2-5") || key.includes("seedance2-5")) return { min: 4, max: 30, auto: -1, range: "智能（-1）或 4-30 秒，范围内任意整数秒数均可；videoSeconds 仅为默认值，可由本次 seconds 覆盖" };
    if (key.includes("seedance")) return { values: [-1, 4, 5, 6, 8, 10, 12, 15], range: "智能或 4-15 秒" };
    if (isCanvasAgentKlingV3(key)) return { values: [3, 15], range: "3-15 秒" };
    if (isCanvasAgentKlingV26(key)) return { values: [5, 10], range: "仅 5 或 10 秒" };
    return { values: [6, 10, 12, 16, 20], range: "1-30 秒" };
}

function validateCanvasAgentVideoSeconds(modelName: string, seconds: number) {
    if (!Number.isInteger(seconds)) return "视频总时长必须为整数秒";
    const key = modelKey(modelName);
    if (isCogVideoX3Model(key) && seconds !== 5 && seconds !== 10) return "当前 CogVideoX-3 模型仅支持 5 或 10 秒";
    const seedanceMaxSeconds = key.includes("seedance-2-5") || key.includes("seedance2-5") ? 30 : 15;
    if (key.includes("seedance") && seconds !== -1 && (seconds < 4 || seconds > seedanceMaxSeconds)) return `当前 Seedance 模型仅支持智能时长或 4-${seedanceMaxSeconds} 秒`;
    if (isCanvasAgentKlingV3(key) && (seconds < 3 || seconds > 15)) return "当前 Kling 3 模型仅支持 3-15 秒";
    if (isCanvasAgentKlingV26(key) && seconds !== 5 && seconds !== 10) return "当前 Kling 2.6 模型仅支持 5 或 10 秒";
    if (!key.includes("seedance") && !key.includes("kling") && (seconds < 1 || seconds > 30)) return "当前视频模型仅支持 1-30 秒";
    return "";
}

function isCanvasAgentKlingV3(key: string) {
    return key.includes("kling-v3") || key.includes("kling-3-0");
}

function isCanvasAgentKlingV26(key: string) {
    return key.includes("kling-v2-6") || key.includes("kling-2-6");
}

function shouldRouteVideoRegeneration(node: CanvasNodeData) {
    return node.type === CanvasNodeType.Video;
}

function videoInputSnapshot(node: CanvasNodeData | undefined, config: AiConfig, prompt: string, context: NodeGenerationContext) {
    const metadata = node?.metadata;
    const media = (value: ReferenceImage | ReferenceVideo | ReferenceAudio | null | undefined) => (value ? { id: value.id, source: value.storageKey || ("dataUrl" in value ? value.dataUrl : value.url) } : null);
    const values = {
        version: 1,
        prompt,
        videoDialogue: metadata?.videoDialogue,
        workflow: metadata?.workflowRef,
        model: metadata?.workflowRef ? undefined : config.model,
        channel: config.videoChannelId || config.activeChannelId,
        size: config.size,
        seconds: config.videoSeconds,
        quality: config.vquality,
        mode: config.videoMode,
        negativePrompt: config.videoNegativePrompt,
        multiShot: config.videoMultiShot,
        shotType: config.videoShotType,
        generateAudio: config.videoGenerateAudio,
        watermark: config.videoWatermark,
        characterOrientation: config.videoCharacterOrientation,
        multiPrompt: context.videoMultiPrompt,
        elements: context.videoElementList,
        h3: metadata?.workflowRef ? config.h3Workflow : undefined,
        sourceVideo: media(metadata?.h3SourceVideo),
        images: context.referenceImages.map(media),
        firstFrame: media(context.firstFrame),
        lastFrame: media(context.lastFrame),
        videos: context.referenceVideos.map(media),
        audios: context.referenceAudios.map(media),
        camera: metadata?.cameraControl,
    };
    return JSON.stringify(values, (_key, value) =>
        value && typeof value === "object" && !Array.isArray(value)
            ? Object.fromEntries(
                  Object.keys(value)
                      .sort()
                      .map((key) => [key, value[key]]),
              )
            : value,
    );
}

function buildGenerationConfig(config: AiConfig, node: CanvasNodeData | undefined, mode: CanvasNodeGenerationMode): AiConfig {
    const h3Number = mode === "video" ? h3WorkflowNumber(node?.metadata?.workflowRef) : 0;
    const h3 = normalizeH3Quality(node?.metadata?.h3Workflow || config.h3Workflow);
    const defaultModel = mode === "image" ? config.imageModel : mode === "video" ? config.videoModel : mode === "audio" ? config.audioModel : config.textModel;
    const channelId = node?.metadata?.channelId || "";
    const imageChannelId = mode === "image" ? channelId || config.imageChannelId : config.imageChannelId;
    const videoChannelId = mode === "video" ? channelId || config.videoChannelId : config.videoChannelId;
    const textChannelId = mode === "text" ? channelId || config.textChannelId : config.textChannelId;
    const audioChannelId = mode === "audio" ? channelId || config.audioChannelId : config.audioChannelId;
    const activeChannelId = mode === "image" ? imageChannelId : mode === "video" ? videoChannelId : mode === "text" ? textChannelId : mode === "audio" ? audioChannelId || config.activeChannelId : config.activeChannelId;
    return {
        ...config,
        h3Workflow: node?.metadata?.h3Workflow || config.h3Workflow,
        model: mode === "text" ? resolveModelForCapability(config, node?.metadata?.model, "text") : node?.metadata?.model || defaultModel || (mode === "audio" ? defaultConfig.audioModel : config.model || defaultConfig.model),
        activeChannelId,
        imageChannelId,
        videoChannelId,
        textChannelId,
        audioChannelId,
        quality: node?.metadata?.quality || config.quality || defaultConfig.quality,
        size: isPanoramaNodeType(node?.type) ? PANORAMA_IMAGE_SIZE : node?.metadata?.size || (mode === "video" ? config.videoSize || defaultConfig.videoSize : config.size || defaultConfig.size),
        videoSeconds: node?.metadata?.seconds || config.videoSeconds || defaultConfig.videoSeconds,
        vquality: node?.metadata?.vquality || config.vquality || defaultConfig.vquality,
        videoMode: node?.metadata?.mode || config.videoMode || defaultConfig.videoMode,
        videoNegativePrompt: node?.metadata?.negativePrompt || config.videoNegativePrompt || defaultConfig.videoNegativePrompt,
        videoMultiShot: node?.metadata?.multiShot || config.videoMultiShot || defaultConfig.videoMultiShot,
        videoShotType: node?.metadata?.shotType || config.videoShotType || defaultConfig.videoShotType,
        videoGenerateAudio: node?.metadata?.generateAudio || config.videoGenerateAudio || defaultConfig.videoGenerateAudio,
        videoCharacterOrientation: node?.metadata?.characterOrientation || config.videoCharacterOrientation || defaultConfig.videoCharacterOrientation,
        videoWatermark: node?.metadata?.watermark || config.videoWatermark || defaultConfig.videoWatermark,
        audioVoice: node?.metadata?.audioVoice || config.audioVoice || defaultConfig.audioVoice,
        audioFormat: node?.metadata?.audioFormat || config.audioFormat || defaultConfig.audioFormat,
        audioSpeed: node?.metadata?.audioSpeed || config.audioSpeed || defaultConfig.audioSpeed,
        audioInstructions: node?.metadata?.audioInstructions ?? config.audioInstructions ?? defaultConfig.audioInstructions,
        grokTtsVoice: node?.metadata?.grokTtsVoice || config.grokTtsVoice || defaultConfig.grokTtsVoice,
        grokTtsLanguage: node?.metadata?.grokTtsLanguage || config.grokTtsLanguage || defaultConfig.grokTtsLanguage,
        grokTtsFormat: node?.metadata?.grokTtsFormat || config.grokTtsFormat || defaultConfig.grokTtsFormat,
        grokTtsSpeed: node?.metadata?.grokTtsSpeed || config.grokTtsSpeed || defaultConfig.grokTtsSpeed,
        glmTtsVoice: node?.metadata?.glmTtsVoice || config.glmTtsVoice || defaultConfig.glmTtsVoice,
        glmTtsFormat: node?.metadata?.glmTtsFormat || config.glmTtsFormat || defaultConfig.glmTtsFormat,
        glmTtsSpeed: node?.metadata?.glmTtsSpeed || config.glmTtsSpeed || defaultConfig.glmTtsSpeed,
        mimoTtsVoice: node?.metadata?.mimoTtsVoice || config.mimoTtsVoice || defaultConfig.mimoTtsVoice,
        mimoTtsFormat: node?.metadata?.mimoTtsFormat || config.mimoTtsFormat || defaultConfig.mimoTtsFormat,
        mimoVoiceDesignPrompt: node?.metadata?.mimoVoiceDesignPrompt || config.mimoVoiceDesignPrompt || defaultConfig.mimoVoiceDesignPrompt,
        geminiTtsVoice: node?.metadata?.geminiTtsVoice || config.geminiTtsVoice || defaultConfig.geminiTtsVoice,
        count: String(node?.metadata?.count || (mode === "image" ? config.canvasImageCount || config.count : config.count) || defaultConfig.count),
        ...(h3Number ? { h3Workflow: h3, ...h3VideoSettings(h3, h3Number, node?.metadata?.h3SourceVideo) } : {}),
    };
}

function resetInterruptedGeneration(nodes: CanvasNodeData[]) {
    return nodes.map((node) => (node.metadata?.status === "loading" && !canvasRecoverableTaskId(node) ? { ...node, metadata: { ...node.metadata, status: "error" as const, errorDetails: "页面刷新后生成已中断，请重新生成。" } } : node));
}

function canvasRecoverableTaskId(node: CanvasNodeData) {
    if (node.type === CanvasNodeType.Composition) return node.metadata?.compositionTaskId || "";
    if (node.type === CanvasNodeType.Video) return canvasVideoTaskId(node.metadata);
    if (isCanvasImageNodeType(node.type)) return node.metadata?.imageTaskId || "";
    if (node.type === CanvasNodeType.Audio) return node.metadata?.audioTaskId || "";
    return "";
}

function canvasTaskCompleted(status?: string) {
    return ["completed", "complete", "done", "succeeded", "success"].includes((status || "").toLowerCase());
}

function canvasTaskFailed(status?: string) {
    return ["failed", "fail", "error", "cancelled", "canceled"].includes((status || "").toLowerCase());
}

async function submitCanvasWorkflowTask(
    ref: WorkflowRef,
    config: AiConfig,
    mode: "image" | "video" | "audio",
    prompt: string,
    images: ReferenceImage[],
    videos: ReferenceVideo[],
    audios: ReferenceAudio[],
    nodeId: string,
    projectId: string,
    clientTaskId: string,
    onServerTask?: () => void,
    signal?: AbortSignal,
    sourceVideo?: ReferenceVideo | null,
    preparation?: { metadata?: CanvasNodeMetadata; references?: CanvasResourceReference[]; onPrepared?: (value: VideoPromptPreparation) => void; prepareOnly?: boolean; optimize?: boolean },
) {
    const token = useUserStore.getState().token;
    if (!token) throw new GenerationBlocked("authentication", "login_required", "工作流生成需要先登录");
    const h3Number = mode === "video" ? h3WorkflowNumber(ref) : 0;
    let h3 = h3Number ? normalizeH3Quality(config.h3Workflow) : undefined;
    if (h3) {
        const error = h3InputError(h3, h3Number, Boolean(sourceVideo), audios.length, useUserStore.getState().user?.role);
        if (error) throw new GenerationBlocked("input_validation", "h3_input_invalid", error);
        const mediaError = h3MediaError(images.length, videos.length, audios.length);
        if (mediaError) throw new GenerationBlocked("reference_validation", "h3_media_limit", mediaError);
        if (h3Number < 3 && !prompt.trim()) throw new GenerationBlocked("input_validation", "prompt_required", "请输入视频提示词");
    }
    const [referenceImages, referenceVideos, referenceAudios, workflowSourceVideo] = await Promise.all([
        Promise.all(images.map((image) => workflowMediaSource(image.dataUrl))),
        Promise.all(videos.map(async (video) => workflowMediaSource(video.storageKey ? await resolveMediaUrl(video.storageKey, video.url) : video.url))),
        Promise.all(audios.map(async (audio) => workflowMediaSource(audio.storageKey ? await resolveMediaUrl(audio.storageKey, audio.url) : audio.url))),
        h3Number === 2 && sourceVideo ? workflowMediaSource(sourceVideo.storageKey ? await resolveMediaUrl(sourceVideo.storageKey, sourceVideo.url) : sourceVideo.url) : Promise.resolve(undefined),
    ]).catch((error: unknown) => {
        if (signal?.aborted) throw error;
        const detail = presentGenerationError(error);
        throw new GenerationBlocked("reference_preparation", "reference_archive_failed",
            detail.code === "GENERATION_FAILED" ? "参考素材读取或归档失败，请检查素材是否可用" : detail.message);
    });
    if (useUserStore.getState().token !== token) throw new GenerationBlocked("authentication", "session_changed", "登录状态已变化");
    signal?.throwIfAborted();
    const referenceBindings: VideoPromptReference[] = [];
    for (const [kind, media] of [
        ["image", images],
        ["video", videos],
        ["audio", audios],
    ] as const) {
        media.forEach((item, index) => {
            const reference = preparation?.references?.find((ref) => ref.nodeId === item.id);
            const prefix = kind === "image" ? "图片" : kind === "video" ? "视频" : "音频";
            referenceBindings.push({ nodeId: item.id, kind, index: index + 1, label: reference?.label || (preparation?.references ? undefined : prefix + (index + 1)), title: reference?.title || item.name });
        });
    }
    if (mode === "video" && h3Number) {
        prompt = bindNumberedReferenceNames(prompt, referenceBindings);
        if (h3?.segments) h3 = { ...h3, segments: h3.segments.map((segment) => ({ ...segment, prompt: bindNumberedReferenceNames(segment.prompt, referenceBindings) })) };
    }
    const input: WorkflowRunInput = {
        ref,
        expectedCapability: mode,
        h3,
        sourceVideo: workflowSourceVideo,
        prompt,
        systemPrompt: config.systemPrompt,
        referenceImages,
        referenceVideos,
        referenceAudios,
        size: config.size,
        quality: config.quality,
        count: mode === "image" ? 1 : undefined,
        videoSeconds: config.videoSeconds,
        videoQuality: config.vquality,
        videoGenerateAudio: config.videoGenerateAudio === "true",
        videoWatermark: config.videoWatermark === "true",
        audioVoice: config.audioVoice,
        audioFormat: config.audioFormat,
        audioSpeed: Number(config.audioSpeed) || 1,
        audioInstructions: config.audioInstructions,
        source: "canvas",
        sourceId: projectId,
        nodeId,
        clientTaskId,
        ...(mode === "video"
            ? {
                  referenceBindings,
                   videoDialogue: preparation?.metadata?.videoDialogue,
                  spokenText: preparation?.metadata?.videoPromptEdited || preparation?.metadata?.spokenText === preparation?.metadata?.videoPrompt?.spokenText ? undefined : preparation?.metadata?.spokenText,
                  videoPrompt: preparation?.metadata?.videoPrompt,
              }
            : {}),
    };
    if (h3Number) {
        const prepared = await (preparation?.prepareOnly && preparation.optimize
            ? optimizeWorkflowVideoPrompt(token, input, signal)
            : prepareWorkflowVideoPrompt(token, input, signal)).catch((error: unknown) => {
                if (!(error instanceof WorkflowRequestError)) throw error;
                const detail = presentGenerationError(error);
                const reason = detail.code !== "GENERATION_FAILED" ? detail.message
                    : error.status === 401 ? "登录已失效，请重新登录" : error.status === 403 ? "当前账号无权整理视频提示词"
                    : error.status ? "提示词准备接口未提供可识别的原因" : "提示词准备请求网络异常";
                throw new GenerationBlocked(detail.code === "VIDEO_DIALOGUE_VALIDATION" ? "dialogue_validation" : "prompt_preparation",
                    detail.code === "GENERATION_FAILED" ? "prompt_preparation_failed" : detail.code, reason, error.status);
            });
        if (useUserStore.getState().token !== token) throw new GenerationBlocked("authentication", "session_changed", "登录状态已变化");
        signal?.throwIfAborted();
        if (!prepared) throw new GenerationBlocked("prompt_preparation", "empty_preparation", "所选 H3 工作流未返回提示词整理结果");
        input.videoPrompt = prepared;
        preparation?.onPrepared?.(prepared);
    }
    if (preparation?.prepareOnly) return { id: "", status: "queued", progress: 0, videoPrompt: input.videoPrompt } satisfies WorkflowGenerationTask;
    onServerTask?.();
    const task = await submitWorkflowTask(token, input, signal);
    if (useUserStore.getState().token !== token) throw new Error("登录状态已变化");
    return task;
}

async function workflowImageTask(task: WorkflowGenerationTask, token = useUserStore.getState().token): Promise<CanvasImageTask> {
    if (!token || useUserStore.getState().token !== token) throw new Error("登录状态已变化");
    const images =
        task.status === "succeeded"
            ? await Promise.all(
                  (task.urls || []).map((url) => {
                      const storageKey = task.media?.find((item) => item.url === url)?.storageKey || comfyOutputStorageKey(url);
                      const stored = task.media?.find((item) => item.url === url);
                      return stored ? { ...stored, width: stored.width || 0, height: stored.height || 0 } : storageKey ? { url, storageKey, width: 0, height: 0, bytes: 0, mimeType: "image/png" } : uploadImage(url, { token });
                  }),
              )
            : [];
    if (useUserStore.getState().token !== token) throw new Error("登录状态已变化");
    return {
        id: task.id,
        source: "workflow",
        status: task.status === "succeeded" ? "completed" : task.status,
        progress: task.progress,
        image_url: images[0]?.url,
        image_urls: images.map((image) => image.url),
        imageStorage: images,
        storageKey: images[0]?.storageKey,
        width: images[0]?.width,
        height: images[0]?.height,
        mimeType: images[0]?.mimeType,
        bytes: images[0]?.bytes,
        error: task.error ? { message: task.error } : undefined,
    };
}

async function workflowVideoTask(task: WorkflowGenerationTask, token = useUserStore.getState().token): Promise<VideoResponse> {
    if (!token || useUserStore.getState().token !== token) throw new Error("登录状态已变化");
    const url = task.status === "succeeded" ? task.urls?.[0] || "" : "";
    const stored = task.media?.find((item) => item.url === url);
    const storageKey = stored?.storageKey || comfyOutputStorageKey(url);
    const video = url && !storageKey ? await uploadMediaFile(await downloadRemoteMedia(url), "workflow-video", undefined, token) : null;
    if (useUserStore.getState().token !== token) throw new Error("登录状态已变化");
    return {
        id: task.id,
        task_id: task.id,
        status: task.status === "succeeded" ? "completed" : task.status,
        progress: task.progress,
        queueCount: task.queueCount,
        videoPrompt: task.videoPrompt,
        video_url: video?.url || url,
        url: video?.url || url,
        storageKey: video?.storageKey || storageKey,
        bytes: video?.bytes || stored?.bytes,
        mimeType: video?.mimeType || stored?.mimeType,
        mediaDurationMs: video?.durationMs || stored?.mediaDurationMs,
        error: task.error ? { message: task.error } : undefined,
    };
}

async function workflowAudioTask(task: WorkflowGenerationTask, token = useUserStore.getState().token): Promise<CanvasAudioTask> {
    if (!token || useUserStore.getState().token !== token) throw new Error("登录状态已变化");
    const url = task.status === "succeeded" ? task.urls?.[0] || "" : "";
    const stored = task.media?.find((item) => item.url === url);
    const storageKey = stored?.storageKey || comfyOutputStorageKey(url);
    const audio = stored || (url && !storageKey ? await uploadMediaFile(await downloadRemoteMedia(url), "workflow-audio", undefined, token) : null);
    if (useUserStore.getState().token !== token) throw new Error("登录状态已变化");
    const uploadedDurationMs = audio && "durationMs" in audio && typeof audio.durationMs === "number" ? audio.durationMs : undefined;
    return {
        id: task.id,
        status: task.status === "succeeded" ? "completed" : task.status,
        progress: task.progress,
        audio_url: audio?.url || url,
        url: audio?.url || url,
        storageKey: audio?.storageKey || storageKey,
        mimeType: audio?.mimeType || "audio/mpeg",
        bytes: audio?.bytes || 0,
        mediaDurationMs: audio?.mediaDurationMs || uploadedDurationMs,
        error: task.error ? { message: task.error } : undefined,
    };
}

function findRetrySourceNode(nodeId: string, nodes: CanvasNodeData[], connections: CanvasConnection[]) {
    const queue = connections.filter((connection) => connection.toNodeId === nodeId).map((connection) => connection.fromNodeId);
    const visited = new Set<string>();
    while (queue.length) {
        const id = queue.shift()!;
        if (visited.has(id)) continue;
        visited.add(id);
        const node = nodes.find((item) => item.id === id);
        if (node?.type === CanvasNodeType.Config) return node;
        connections.filter((connection) => connection.toNodeId === id).forEach((connection) => queue.push(connection.fromNodeId));
    }
    return null;
}

function sourceNodeReferenceImages(node: CanvasNodeData | null) {
    if (!node || !isCanvasImageNodeType(node.type) || !node.metadata?.content) return [];
    return [
        {
            id: node.id,
            name: `image-${node.id}.png`,
            type: node.metadata.mimeType || "image/png",
            dataUrl: node.metadata.content,
            storageKey: node.metadata.storageKey,
        },
    ];
}

function isAudioFile(file: File) {
    return file.type.startsWith("audio/") || /\.(mp3|wav)$/i.test(file.name);
}

function sameCanvasResourceReferences(left: CanvasResourceReference[], right: CanvasResourceReference[]) {
    return left.length === right.length && left.every((reference, index) => {
        const candidate = right[index];
        return reference.id === candidate.id
            && reference.nodeId === candidate.nodeId
            && reference.kind === candidate.kind
            && reference.label === candidate.label
            && reference.title === candidate.title
            && reference.previewUrl === candidate.previewUrl
            && reference.text === candidate.text
            && reference.active === candidate.active
            && reference.source === candidate.source;
    });
}

function isHiddenBatchChild(node: CanvasNodeData, nodes: CanvasNodeData[], collapsingBatchIds?: Set<string>) {
    const rootId = node.metadata?.batchRootId;
    if (!rootId) return false;
    const root = nodes.find((item) => item.id === rootId);
    if (root && collapsingBatchIds?.has(rootId)) return false;
    return Boolean(root && !root.metadata?.imageBatchExpanded);
}

function isHiddenBatchConnectionEndpoint(node: CanvasNodeData, nodes: CanvasNodeData[]) {
    const rootId = node.metadata?.batchRootId;
    if (!rootId) return false;
    const root = nodes.find((item) => item.id === rootId);
    return Boolean(root && !root.metadata?.imageBatchExpanded);
}

function buildAngleLabel(params: CanvasImageAngleParams) {
    const horizontal = params.horizontalAngle === 0 ? "正面视角" : params.horizontalAngle > 0 ? `向右旋转 ${params.horizontalAngle} 度` : `向左旋转 ${Math.abs(params.horizontalAngle)} 度`;
    const pitch = params.pitchAngle === 0 ? "水平视角" : params.pitchAngle > 0 ? `俯视 ${params.pitchAngle} 度` : `仰视 ${Math.abs(params.pitchAngle)} 度`;
    return `AI 多角度：${horizontal}，${pitch}，镜头距离 ${params.cameraDistance.toFixed(1)}，${params.wideAngle ? "广角" : "标准"}镜头`;
}

function buildAnglePrompt(params: CanvasImageAngleParams) {
    return `基于参考图重新生成同一主体的新视角，保持主体、颜色、材质和画面风格一致，不要只做透视变形。${buildAngleLabel(params)}。`;
}
