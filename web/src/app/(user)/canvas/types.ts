/**
 * 文件职责：定义画布节点、素材引用、Agent 会话和生成状态在前端共享的类型契约。
 */

export type Position = {
    x: number;
    y: number;
};

export type ViewportTransform = {
    x: number;
    y: number;
    k: number;
};

export enum CanvasNodeType {
    Image = "image",
    Panorama = "panorama",
    Text = "text",
    Config = "config",
    Video = "video",
    Composition = "composition",
    Audio = "audio",
    Director = "director",
    Group = "group",
}

export type CanvasNodeStatus = "idle" | "success" | "loading" | "stopping" | "stopped" | "error";
export type CanvasGenerationMode = "text" | "image" | "video" | "audio";
export type CanvasImageGenerationType = "generation" | "edit";

export type CameraControlOptions = {
    enabled: boolean;
    camera: string;
    lens: string;
    focalLength: number;
    aperture: number;
};

export type CanvasNodeMetadata = {
    continuationIndex?: import("./agent/canvas-agent-production-index").ProductionIndex;
    productionScopeId?: string;
    productionRole?: string;
    audioPurpose?: "generation_reference";
    lyricAlignmentTaskId?: string;
    lyricAlignment?: import("@/services/api/lyric-alignment").LyricAlignmentResult;
    summary?: string;
    videoDialogue?: import("@/lib/video-dialogue").VideoDialogue;
    assetOrigin?: "uploaded" | "saved" | "history";
    assetId?: string;
    assetUploadKey?: string;
    creationSource?: "manual" | "agent";
    titleCustomized?: boolean;
    videoPromptEdited?: boolean;
    videoGenerationSnapshot?: string;
    videoPrompt?: import("@/services/api/workflow-generation").VideoPromptPreparation;
    taskRecovery?: { taskId: string; message: string };
    videoTaskState?: string;
    videoQueueCount?: number;
    videoQueueUpdatedAt?: number;
    content?: string;
    unavailableSourceUrl?: string;
    groupId?: string;
    composerContent?: string;
    prompt?: string;
    excludeUpstreamText?: boolean;
    status?: CanvasNodeStatus;
    errorDetails?: string;
    fontSize?: number;
    generationMode?: CanvasGenerationMode;
    generationType?: CanvasImageGenerationType;
    model?: string;
    workflowRef?: import("@/lib/workflow-channel").WorkflowRef;
    h3Workflow?: import("@/lib/h3-workflow").H3WorkflowInput;
    h3SourceVideo?: import("@/types/media").ReferenceVideo | null;
    h3SourceVideoNodeId?: string;
    channelId?: string;
    size?: string;
    quality?: string;
    count?: number;
    seconds?: string;
    vquality?: string;
    mode?: string;
    negativePrompt?: string;
    generateAudio?: string;
    spokenText?: string;
    characterOrientation?: string;
    watermark?: string;
    audioText?: string;
    audioVoice?: string;
    audioFormat?: string;
    audioSpeed?: string;
    audioInstructions?: string;
    grokTtsVoice?: string;
    grokTtsLanguage?: string;
    grokTtsFormat?: string;
    grokTtsSpeed?: string;
    glmTtsVoice?: string;
    glmTtsFormat?: string;
    glmTtsSpeed?: string;
    mimoTtsVoice?: string;
    mimoTtsFormat?: string;
    mimoVoiceDesignPrompt?: string;
    geminiTtsVoice?: string;
    mimoVoiceCloneAudioNodeId?: string;
    referenceAudioNodeId?: string;
    references?: string[];
    naturalWidth?: number;
    naturalHeight?: number;
    videoDimensionsSource?: string;
    freeResize?: boolean;
    isBatchRoot?: boolean;
    batchRootId?: string;
    batchChildIds?: string[];
    batchUsesReferenceImages?: boolean;
    primaryImageId?: string;
    imageBatchExpanded?: boolean;
    storageKey?: string;
    mimeType?: string;
    bytes?: number;
    durationMs?: number;
    mediaDurationMs?: number;
    startedAt?: number;
    timingTaskId?: string;
    taskPhase?: "queued" | "generating";
    taskQueuedAt?: number;
    taskExecutionStartedAt?: number;
    queueDurationMs?: number;
    generationDurationMs?: number;
    progress?: number;
    clientTaskId?: string;
    taskBackend?: "account" | "workflow";
    imageTaskId?: string;
    imageTaskResultId?: string;
    audioTaskId?: string;
    audioTaskResultId?: string;
    audioConversion?: "singing-voice-conversion";
    sourceAudioNodeId?: string;
    voiceReferenceNodeId?: string;
    sourceHasAccompaniment?: boolean;
    voiceReferenceHasAccompaniment?: boolean;
    videoTaskId?: string;
    videoTaskVideoId?: string;
    videoTaskTranslation?: import("@/services/api/video").VideoResponse["translationSnapshot"];
    firstFrameNodeId?: string;
    lastFrameNodeId?: string;
    multiShot?: string;
    shotType?: string;
    klingImageNodeIds?: string[];
    klingMultiPrompt?: { prompt?: string; textNodeId?: string; duration?: string }[];
    klingElementList?: { name?: string; description?: string; nodeIds?: string[] }[];
    cameraControl?: CameraControlOptions;
    panoramaSourcePrompt?: string;
    panoramaFinalPrompt?: string;
    panoramaProjection?: "equirectangular";
    directorProject?: unknown;
    composition?: import("./utils/canvas-composition").CompositionConfig;
    compositionTaskId?: string;
    compositionStage?: string;
    compositionDurationSeconds?: number;
};

export type CanvasDirectorPanorama = {
    edgeId: string;
    sourceNodeId: string;
    imageUrl: string;
    fileName: string;
    projectionMode: "equirectangular" | "backdrop";
};

export type CanvasDirectorCapture = {
    dataUrl: string;
    fileName: string;
};

export type CanvasDirectorVideo = {
    blob: Blob;
    fileName: string;
    width: number;
    height: number;
    durationSeconds: number;
};

export type CanvasNodeData = {
    id: string;
    type: CanvasNodeType;
    title: string;
    position: Position;
    width: number;
    height: number;
    metadata?: CanvasNodeMetadata;
};

export type CanvasConnection = {
    id: string;
    fromNodeId: string;
    toNodeId: string;
};

export type CanvasAssistantReference = {
    id: string;
    type: CanvasNodeType;
    title: string;
    label?: string;
    dataUrl?: string;
    url?: string;
    storageKey?: string;
    mimeType?: string;
    text?: string;
    source?: "canvas" | "document";
    bytes?: number;
    truncated?: boolean;
};

export type InsertAssetPayload =
    | { kind: "text"; content: string; title: string; assetId?: string; source?: "asset" | "library" }
    | { kind: "image"; dataUrl: string; title: string; storageKey?: string; assetId?: string; width?: number; height?: number; bytes?: number; mimeType?: string; source?: "asset" | "library" }
    | { kind: "video"; url: string; title: string; storageKey?: string; assetId?: string; width?: number; height?: number; bytes?: number; mimeType?: string; durationMs?: number; source?: "asset" | "library" }
    | { kind: "audio"; url: string; title: string; storageKey?: string; assetId?: string; bytes?: number; mimeType?: string; durationMs?: number; source?: "asset" | "library" };

export type PendingAgentAsset = {
    nodeId: string;
    payload: InsertAssetPayload;
    reference: CanvasAssistantReference;
};

export type CanvasPendingAgentRequest = {
    prompt: string;
    assets: PendingAgentAsset[];
    skills: CanvasAgentSkillSelection[];
};

export type CanvasAssistantImage = {
    id: string;
    dataUrl: string;
    storageKey?: string;
    prompt: string;
    source?: "asset" | "library";
};

export type CanvasAgentSkillSelection = {
    id: string;
    name: string;
    source: "system" | "user";
};

export const MAX_CANVAS_AGENT_SKILLS = 5;

export type CanvasAgentPhase = "intake" | "concept" | "script" | "breakdown" | "references" | "storyboard" | "video" | "audio" | "review" | "complete";

export type CanvasManualParameters = Pick<CanvasNodeMetadata,
    "size" | "quality" | "count" | "seconds" | "vquality" | "mode" | "generateAudio" | "watermark" | "h3Workflow" |
    "audioVoice" | "audioFormat" | "audioSpeed" | "audioInstructions" | "grokTtsVoice" | "grokTtsLanguage" |
    "grokTtsFormat" | "grokTtsSpeed" | "glmTtsVoice" | "glmTtsFormat" | "glmTtsSpeed" |
    "mimoTtsVoice" | "mimoTtsFormat" | "mimoVoiceDesignPrompt" | "geminiTtsVoice" | "negativePrompt">;

export type CanvasManualModel = {
    parameters?: CanvasManualParameters;
    model?: string;
    channelId?: string;
    workflowRef?: import("@/lib/workflow-channel").WorkflowRef;
};
export type CanvasManualModels = Partial<Record<"image" | "video" | "audio", CanvasManualModel>>;

export type CanvasAgentConfig = {
    sceneId?: "drama" | "marketing";
    manualNodeModels?: CanvasManualModels;
    automaticCreativeMethods?: boolean;
    canvasAspectRatio?: string;
    mode?: "api" | "codex" | "dsh";
    localAgentModel?: string;
    localAgentEffort?: string;
    textModel?: string;
    textChannelId?: string;
    textApiMode: "chat" | "responses";
    textStreaming?: boolean;
    textReasoningEnabled?: boolean;
    autoGenerateMedia: boolean;
    imageQuality: string;
    imageSize: string;
    videoQuality: string;
    videoSize: string;
};

export type CanvasAgentProductionProgress = {
    schemaVersion: 1;
    projectId?: string;
    goal: string;
    firstEpisode: number;
    lastEpisode: number;
    updatedAt: string;
    currentEpisode?: number;
    currentPhase?: CanvasAgentPhase;
    scriptKeys?: Record<string, string>;
    revisionReason?: string;
    episodePlans?: Record<string, {
        segmentationNodeId: string;
        sourceFingerprint: string;
        segments: Array<{
            number: number;
            title: string;
            durationSeconds: number;
            shotStart: number;
            shotEnd: number;
            sourceNodeIds: string[];
            textNodeId?: string;
            videoNodeId?: string;
            taskId?: string;
            status: "missing_shots" | "missing_text" | "text_ready" | "submitted" | "running" | "success" | "failed" | "unknown" | "stale";
        }>;
    }>;
    episodeGroups?: Record<string, {
        groupId: string;
        nodeIds: string[];
        status: "created" | "arranged" | "incomplete";
        missingNodeIds?: string[];
        updatedAt: string;
    }>;
    deferredEpisodes?: number[];
    assetScans?: Record<string, { completedAt: string; scannedNodeCount?: number; missingNames: string[]; results: Array<{ kind?: string; name: string; status?: string; nodeIds: string[] }> }>;
    taskPolls?: Record<string, number>;
    lastWrite?: { tool: string; nodeId?: string; scopeId?: string };
    items: Array<{
        nodeId: string;
        title: string;
        type: string;
        episode: number;
        scopeId?: string;
        workItemId?: string;
        taskId?: string;
        status: "created" | "submitted" | "running" | "success" | "failed" | "save_failed" | "unknown" | "missing" | "stale" | "superseded";
        scriptKey: string;
        sourceNodeIds?: string[];
        error?: string;
        updatedAt: string;
    }>;
};

export type CanvasAgentState = {
    workflow?: import("./agent/scenes/workflow").SceneWorkflow;
    /** 工具与真实节点维护的执行台账；与聊天摘要分开保存，模型不能直接写入。 */
    productionProgress?: CanvasAgentProductionProgress;
    phase: CanvasAgentPhase;
    brief?: string;
    targetDurationSeconds?: number;
    approvedPlan?: string;
    approvedNodeIds: string[];
    referenceNodeIds: string[];
    pendingTaskIds: string[];
    completedTaskIds: string[];
};

export type CanvasAgentContent = string | Array<{ type: "text"; text: string } | { type: "image_url"; image_url: { url: string } }>;

export type CanvasAgentToolCall = {
    id: string;
    name: string;
    arguments: Record<string, unknown>;
    argumentsError?: string;
};

export type CanvasAgentProtocolMessage =
    | { role: "user" | "system"; content: CanvasAgentContent }
    | { role: "assistant"; content?: string; reasoningContent?: string; responseItems?: unknown[]; toolCalls?: CanvasAgentToolCall[] }
    | { role: "tool"; content: string; toolCallId: string; name: string };

export type CanvasAgentArchivedRound = {
    id: string;
    archivedAt: string;
    messages: CanvasAgentProtocolMessage[];
    userText: string;
    summary: string;
    searchText: string;
    nodeIds: string[];
    toolNames: string[];
    estimatedTokens: number;
    storage?: "mysql";
};

export type CanvasAssistantMessageStatus = "thinking" | "running" | "waiting" | "success" | "error";

export type CanvasAssistantMessage = {
    methodSummary?: string;
    activitySkills?: string[];
    toolTrace?: string[];
    id: string;
    role: "user" | "assistant";
    text: string;
    status?: CanvasAssistantMessageStatus;
    activity?: string;
    references?: CanvasAssistantReference[];
    images?: CanvasAssistantImage[];
    skills?: CanvasAgentSkillSelection[];
    skillsSelected?: boolean;
};

export type CanvasAgentJsonFallbackMode = "structured-json" | "prompt-json";
export type CanvasAgentToolMode = "native" | CanvasAgentJsonFallbackMode;

export type CanvasAssistantSession = {
    continuation?: { sourceCanvasId: string; handoffNodeId: string; nodeIds: string[]; goal: string;
        sourceNodeCount?: number; leftBehindCount?: number; newCanvas?: boolean; excludedNodeIds?: string[];
        sourceSessionId?: string; requestId?: string; autoStart?: "pending" | "started"; };
    provider?: "api" | "codex" | "dsh";
    localAgentThreadId?: string;
    localAgentServiceId?: string;
    id: string;
    title: string;
    messages: CanvasAssistantMessage[];
    agentState: CanvasAgentState;
    protocolMessages: CanvasAgentProtocolMessage[];
    protocolArchive?: CanvasAgentArchivedRound[];
    jsonToolFallbackKey?: string;
    jsonToolFallbackMode?: CanvasAgentJsonFallbackMode;
    activeSkills?: CanvasAgentSkillSelection[];
    contextCheckpoint?: string;
    createdAt: string;
    updatedAt: string;
};

export type ConnectionHandle = {
    nodeId: string;
    handleType: "source" | "target";
};

export type SelectionBox = {
    startWorldX: number;
    startWorldY: number;
    currentWorldX: number;
    currentWorldY: number;
    additive: boolean;
    initialSelectedNodeIds: string[];
};

export type ContextMenuState =
    | { type: "canvas"; x: number; y: number }
    | {
          type: "node";
          x: number;
          y: number;
          nodeId: string;
      }
    | {
          type: "connection";
          x: number;
          y: number;
          connectionId: string;
      };
