"use client";

/** 管理节点提示词/对白编辑、模型参数、素材引用及生成预览和提交入口。 */

import { CanvasVideoDialogueEditor } from "./canvas-video-dialogue-editor";
import { videoDialogueIssues } from "@/lib/video-dialogue";
import { generationErrorMessage } from "@/lib/generation-error";


import { useEffect, useState } from "react";
import { isEdgeTtsModel } from "@/lib/edge-tts";
import { ArrowUp, LoaderCircle, Maximize2, Square } from "lucide-react";
import { App, Button, Modal, Tooltip } from "antd";
import { defaultH3Workflow, h3WorkflowNumber } from "@/lib/h3-workflow";
import type { VideoPromptPreparation } from "@/services/api/workflow-generation";

import type { H3ReferenceMedia } from "@/components/workflow/h3-workflow-panel";
import { ModelPicker } from "@/components/model-picker";
import { useAutoDLWorkflow } from "@/hooks/use-autodl-workflow";
import { isIndexTTS2Config, indexTTS2SpokenText } from "@/lib/indextts2";
import { getAutoDLCapabilities, isAutoDLConfig } from "@/lib/autodl";
import { defaultConfig, resolveModelForCapability, useConfigStore, useEffectiveConfig, type AiConfig } from "@/stores/use-config-store";
import { CreditSymbol, modelCreditCost, requestCreditCost } from "@/constant/credits";
import { canvasThemes } from "@/lib/canvas-theme";
import { useThemeStore } from "@/stores/use-theme-store";
import { CanvasImageSettingsPopover } from "./canvas-image-settings-popover";
import { CanvasCameraControl } from "./canvas-camera-control";
import { CanvasPromptLibrary } from "./canvas-prompt-library";
import { CanvasAudioSettingsPopover, type CanvasAudioSettingKey } from "./canvas-audio-settings-popover";
import { CanvasPromptChipInput } from "./canvas-prompt-chip-input";
import { CanvasNodeReferenceBar } from "./canvas-node-reference-bar";
import { CanvasVideoSettingsPopover, type CanvasVideoFrameOption, type CanvasVideoResourceOption } from "./canvas-video-settings-popover";
import { CanvasNodeType, type CanvasGenerationMode, type CanvasNodeData, type CanvasNodeMetadata } from "../types";
import { PANORAMA_IMAGE_SIZE, isCanvasImageNodeType, isPanoramaNodeType } from "../utils/canvas-panorama";
import type { CanvasResourceReference } from "../utils/canvas-resource-references";

export type { CanvasVideoFrameOption };

export type CanvasNodeGenerationMode = CanvasGenerationMode;

type CanvasNodePromptPanelProps = {
    node: CanvasNodeData;
    isRunning: boolean;
    onPromptChange: (nodeId: string, prompt: string) => void;
    onUploadReferenceAudio?: (nodeId: string, file: File) => Promise<void>;
    onConfigChange: (nodeId: string, patch: Partial<CanvasNodeData["metadata"]>) => void;
    onGenerate: (nodeId: string, mode: CanvasNodeGenerationMode, prompt: string) => void;
    onPrepareVideoPrompt?: (nodeId: string, prompt: string, optimize?: boolean) => Promise<VideoPromptPreparation>;
    onReferenceError?: (error: unknown) => boolean;
    onStop: (nodeId: string) => void;
    mentionReferences?: CanvasResourceReference[];
    connectedNodes?: CanvasNodeData[];
    onDisconnectReference?: (fromNodeId: string, toNodeId: string) => void;
    onStartReferenceSelection?: (nodeId: string) => void;
    videoFrameOptions?: CanvasVideoFrameOption[];
    videoResourceOptions?: CanvasVideoResourceOption[];
    h3ReferenceMedia?: H3ReferenceMedia[];
    onImageSettingsOpenChange?: (open: boolean) => void;
};

export function CanvasNodePromptPanel({ node, isRunning, onPromptChange, onConfigChange, onUploadReferenceAudio, onGenerate, onPrepareVideoPrompt, onReferenceError, onStop, mentionReferences = [], connectedNodes = [], videoFrameOptions = [], videoResourceOptions = [], h3ReferenceMedia = [], onDisconnectReference, onStartReferenceSelection, onImageSettingsOpenChange }: CanvasNodePromptPanelProps) {
    const { message } = App.useApp();
    const globalConfig = useEffectiveConfig();
    const modelCosts = useConfigStore((state) => state.publicSettings?.modelChannel.modelCosts);
    const openConfigDialog = useConfigStore((state) => state.openConfigDialog);
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const mode = defaultMode(node.type);
    const config = buildNodeConfig(globalConfig, node, mode);
    const { data: autodlWorkflow } = useAutoDLWorkflow(config, mode === "video" ? config.model : "");
    const isPanorama = isPanoramaNodeType(node.type);
    const mediaLoading = (isCanvasImageNodeType(node.type) || node.type === CanvasNodeType.Video || node.type === CanvasNodeType.Audio) && node.metadata?.status === "loading";
    const isStopping = node.metadata?.status === "stopping";
    const stopFailed = isStopping && Boolean(node.metadata?.errorDetails);
    const canStop = Boolean(node.metadata?.clientTaskId) && !node.metadata?.isBatchRoot && (mediaLoading || stopFailed);
    const generating = (isRunning && node.metadata?.status !== "stopped") || mediaLoading;
    const showStop = canStop || isStopping;
    const hasTextContent = node.type === CanvasNodeType.Text && Boolean(node.metadata?.content?.trim());
    const hasImageContent = isCanvasImageNodeType(node.type) && Boolean(node.metadata?.content);
    const indexTTS2 = mode === "audio" && !node.metadata?.workflowRef && (isIndexTTS2Config(config, config.model || config.audioModel) || isEdgeTtsModel(config.model || config.audioModel));
    const nativeAudio = mode === "audio" && !node.metadata?.workflowRef;
    const sourcePrompt = nativeAudio ? node.metadata?.audioText ?? (indexTTS2 ? indexTTS2SpokenText(node.metadata?.prompt || "") : node.metadata?.prompt || "") : isPanorama ? node.metadata?.panoramaSourcePrompt || "" : node.metadata?.prompt || "";
    const [prompt, setPrompt] = useState(sourcePrompt);
    const [expanded, setExpanded] = useState(false);
    const [preparing, setPreparing] = useState(false);
    const [previewPrepared, setPreviewPrepared] = useState<VideoPromptPreparation>();
    const [previewStale, setPreviewStale] = useState(false);
    const [submissionOpen, setSubmissionOpen] = useState(false);
    const [segmentsOpen, setSegmentsOpen] = useState(false);
    const promptReferences = mode === "video" ? mentionReferences.filter((item) => item.kind !== "text") : mentionReferences;
    const segmented = mode === "video" && h3WorkflowNumber(node.metadata?.workflowRef) >= 3;
    const h3Value = { ...defaultH3Workflow, ...(node.metadata?.h3Workflow || globalConfig.h3Workflow) };
    const h3Prompt = mode === "video" && h3WorkflowNumber(node.metadata?.workflowRef) > 0;
    const prepared = previewPrepared || (!previewStale && !node.metadata?.videoPromptEdited ? node.metadata?.videoPrompt : undefined);
    const optimizationModel = useConfigStore((state) => state.publicSettings?.modelChannel.defaultTextModel) || "";
    const optimizationCredits = modelCreditCost(modelCosts, optimizationModel);
    // 预览签名覆盖所有会改变最终 H3 输入的字段；任一素材/参数变化都要让旧预览失效。
    const previewInputKey = JSON.stringify({ nodeId: node.id, sourcePrompt, videoDialogue: node.metadata?.videoDialogue, h3: h3Value, ref: node.metadata?.workflowRef, camera: node.metadata?.cameraControl, excludeText: node.metadata?.excludeUpstreamText, references: connectedNodes.map((item) => ({ id: item.id, metadata: item.metadata })) });
    const workflowRef = node.metadata?.workflowRef;
    const billingModel = workflowRef
        ? `workflow:${workflowRef.scope}:${workflowRef.channelId}:${workflowRef.kind}:${workflowRef.workflowId}`
        : config.model;
    const credits = requestCreditCost({ channelMode: config.channelMode, modelCosts, model: billingModel, count: mode === "image" ? config.count : 1, seconds: mode === "video" ? config.videoSeconds : undefined });

    useEffect(() => {
        setPrompt(sourcePrompt);
        setPreviewPrepared(undefined);
        setPreviewStale(false);
    }, [node.id, sourcePrompt]);

    useEffect(() => {
        setPreviewStale(true);
        setPreviewPrepared(undefined);
    }, [previewInputKey]);

    useEffect(() => {
        if (node.metadata?.videoPrompt && !node.metadata.videoPromptEdited) setPreviewStale(false);
    }, [node.metadata?.videoPrompt, node.metadata?.videoPromptEdited]);

    const preparePreview = async (optimize = false) => {
        if (!onPrepareVideoPrompt || preparing || generating) return;
        setPreparing(true);
        try {
            const result = await onPrepareVideoPrompt(node.id, prompt.trim(), optimize);
            setPreviewPrepared(result);
            setPreviewStale(false);
            setSubmissionOpen(true);
            if (optimize) message.success("AI 优化完成，消耗 " + (result.credits || 0) + " 额度；可预览后采用");
        } catch (error) {
            if (!onReferenceError?.(error)) message.error(generationErrorMessage(error));
        } finally {
            setPreparing(false);
        }
    };

    const updatePrompt = (value: string) => {
        setPrompt(value);
        // TTS 的台词原文单独保存在 audioText；IndexTTS2 旧格式仍通过专用解析兼容。
        if (nativeAudio) onConfigChange(node.id, { audioText: value, ...(!indexTTS2 ? { prompt: value } : {}) });
        else onPromptChange(node.id, value);
    };

    const canSubmit = node.metadata?.status === "stopped" || Boolean(prompt.trim()) || (mode !== "text" && Boolean(node.metadata?.workflowRef)) || (mode === "video" && isAutoDLConfig(config) && getAutoDLCapabilities(autodlWorkflow)?.promptRequired === false) || (isPanorama && (hasImageContent || mentionReferences.length > 0));

    const submit = () => {
        const text = prompt.trim();
        if (!canSubmit || generating || isStopping || preparing) return;
        // 结构化 H3 对白在前端提交前校验，避免角色/时间/素材绑定错误进入任务队列。
        if (h3Prompt && node.metadata?.videoDialogue) {
            const issues = videoDialogueIssues(node.metadata.videoDialogue, Number(config.videoSeconds), mentionReferences);
            if (issues.length) { message.error(issues[0].message + "，请打开角色与对白修改"); return; }
        }
        onGenerate(node.id, mode, text);
    };

    return (
        <div
            data-canvas-no-zoom
            className="rounded-2xl border p-3 shadow-2xl backdrop-blur"
            style={{ background: theme.toolbar.panel, borderColor: theme.toolbar.border, color: theme.node.text }}
            onMouseDown={(event) => event.stopPropagation()}
            onPointerDown={(event) => event.stopPropagation()}
            onWheel={(event) => event.stopPropagation()}
        >
            <CanvasNodeReferenceBar nodeId={node.id} connectedNodes={mode === "video" ? connectedNodes.filter((item) => item.type !== CanvasNodeType.Text) : connectedNodes} onDisconnect={onDisconnectReference} onStartSelection={onStartReferenceSelection} />
            {indexTTS2 ? <div className="px-3 pt-2 text-xs" style={{ color: theme.node.muted }}>朗读台词（仅发送这里的文字，{Array.from(prompt).length}/1000 字；不拼接参考文档）</div> : null}
            {h3Prompt && node.metadata?.videoDialogue ? <p className="px-3 pt-2 text-xs" style={{ color: theme.node.muted }}>画面与动作 · 台词在「角色与对白」中填写，不要重复</p> : null}
            <CanvasPromptChipInput
                stableReferences={h3Prompt}
                value={prompt}
                references={promptReferences}
                onChange={updatePrompt}
                onSubmit={submit}
                className="thin-scrollbar h-40 w-full resize-none rounded-xl px-3 py-2 text-sm leading-5 outline-none"
                style={{ background: "transparent", color: theme.node.text }}
                placeholder={indexTTS2 ? "例如：好肉，不用调料说话。" : isPanorama ? "描述想生成的全景，或上传/连接图片作为参考" : promptPlaceholder(mode, hasImageContent, hasTextContent)}
            />
            {h3Prompt ? <div className="flex flex-wrap items-center gap-2 px-2 pb-2"><CanvasVideoDialogueEditor nodeId={node.id} value={node.metadata?.videoDialogue} seconds={Number(config.videoSeconds)} references={mentionReferences} disabled={generating || isStopping || preparing} onChange={videoDialogue => onConfigChange(node.id, { videoDialogue })} /><span className="text-xs" style={{ color: theme.node.muted }}>{node.metadata?.videoDialogue ? "系统自动绑定说话人和台词" : "原文模式 · 历史内容保持原样"}</span></div> : null}
            {segmented ? <div className="px-2 pb-1 text-xs" style={{ color: theme.node.muted }}>
                <Button type="text" size="small" onClick={() => setSegmentsOpen(true)}>分段提示词 · {h3Value.segments.length} 段</Button>
            </div> : null}
            {h3Prompt || prepared ? (
                <div className="flex flex-wrap items-center gap-2 px-2 pb-2 text-xs" style={{ color: theme.node.muted }}>
                    {h3Prompt ? <>
                        <Tooltip title="仅转换工作流格式和素材编号，不调用文本模型，不消耗额外额度。">
                            <Button type="text" size="small" loading={preparing} disabled={generating || isStopping} onClick={() => void preparePreview()}>提交预览</Button>
                        </Tooltip>
                        <Tooltip title={"可选操作，使用 " + (optimizationModel || "后台默认文本模型") + "；按后台文本模型单次价格扣除用户额度，失败自动退还。"}>
                            <Button type="text" size="small" loading={preparing} disabled={generating || isStopping || !optimizationModel || !prompt.trim()} onClick={() => void preparePreview(true)} aria-label={"AI 优化，消耗 " + optimizationCredits + " 额度"}>AI 优化 · <CreditSymbol />{optimizationCredits.toLocaleString()}</Button>
                        </Tooltip>
                    </> : null}
                    {h3Prompt ? <Button type="text" size="small" disabled={preparing || generating || isStopping} onClick={() => prepared ? setSubmissionOpen(true) : void preparePreview()}>查看最终提交内容</Button> : null}
                    {h3Prompt ? <span role="status">{preparing ? "正在处理提示词…" : node.metadata?.videoPrompt?.preparationMode === "ai" && !node.metadata?.videoPromptEdited ? "已采用 AI 优化；生成不重复扣优化额度" : "默认保留原文，不额外消耗整理额度"}</span> : null}
                </div>
            ) : null}

            <div className="mt-2 flex min-w-0 items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                    <Tooltip title="放大编辑">
                        <Button type="text" className="!h-8 !w-8 !min-w-8 shrink-0 !rounded-full !bg-transparent !p-0" style={{ color: theme.node.text }} icon={<Maximize2 className="size-3.5" />} onClick={() => setExpanded(true)} aria-label="放大编辑" />
                    </Tooltip>
                    <CanvasPromptLibrary onSelect={updatePrompt} />
                    {mode === "image" ? (
                        <>
                            <ModelPicker className="!w-[180px] !min-w-0 !shrink-0" config={config} value={config.model} channelId={config.imageChannelId} workflowRef={node.metadata?.workflowRef} onWorkflowChange={(workflowRef) => onConfigChange(node.id, { workflowRef })} onChange={(model, channelId) => onConfigChange(node.id, { model, channelId })} capability="image" onMissingConfig={() => openConfigDialog(true)} />
                            <CanvasImageSettingsPopover
                                config={node.metadata?.workflowRef ? { ...config, model: "" } : config}
                                placement="topLeft"
                                buttonClassName="!h-10 !w-[148px] !shrink-0 !justify-start !rounded-full !px-3"
                                onConfigChange={(key, value) => onConfigChange(node.id, key === "count" ? { count: Number(value) || 1 } : { [key]: value })}
                                onMissingConfig={() => openConfigDialog(true)}
                                onOpenChange={onImageSettingsOpenChange}
                                showSize={!isPanorama}
                            />
                        </>
                    ) : mode === "video" ? (
                        <>
                            <ModelPicker className="!w-[180px] !min-w-0 !shrink-0" config={config} value={config.model} channelId={config.videoChannelId} workflowRef={node.metadata?.workflowRef} onWorkflowChange={(workflowRef) => onConfigChange(node.id, { workflowRef })} onChange={(model, channelId) => onConfigChange(node.id, { model, channelId })} capability="video" onMissingConfig={() => openConfigDialog(true)} />
                            <CanvasVideoSettingsPopover h3ReferenceMedia={h3ReferenceMedia} config={config} buttonClassName="!h-10 !w-[148px] !shrink-0 !justify-start !rounded-full !px-3" frameOptions={videoFrameOptions} resourceOptions={videoResourceOptions} metadata={node.metadata} firstFrameNodeId={node.metadata?.firstFrameNodeId} lastFrameNodeId={node.metadata?.lastFrameNodeId} onFrameChange={(patch) => onConfigChange(node.id, patch)} onMetadataChange={(patch) => onConfigChange(node.id, patch)} onConfigChange={(key, value) => onConfigChange(node.id, videoConfigPatch(key, value))} />
                        </>
                    ) : mode === "audio" ? (
                        <>
                            <ModelPicker className="!w-[180px] !min-w-0 !shrink-0" config={config} value={config.model} channelId={config.audioChannelId || config.activeChannelId} workflowRef={node.metadata?.workflowRef} onWorkflowChange={(workflowRef) => onConfigChange(node.id, { workflowRef })} onChange={(model, channelId) => onConfigChange(node.id, { model, channelId })} capability="audio" onMissingConfig={() => openConfigDialog(true)} />
                            <CanvasAudioSettingsPopover onUploadReferenceAudio={onUploadReferenceAudio ? (file) => onUploadReferenceAudio(node.id, file) : undefined} config={config} resourceOptions={videoResourceOptions} metadata={node.metadata} onMetadataChange={(patch) => onConfigChange(node.id, patch)} buttonClassName="!h-10 !w-[148px] !shrink-0 !justify-start !rounded-full !px-3" onConfigChange={(key, value) => onConfigChange(node.id, audioConfigPatch(key, value))} />
                        </>
                    ) : (
                        <ModelPicker config={config} value={config.model} channelId={config.textChannelId} onChange={(model, channelId) => onConfigChange(node.id, { model, channelId })} capability="text" onMissingConfig={() => openConfigDialog(true)} />
                    )}
                    {mode === "video" || (mode === "image" && !isPanorama) ? (
                        <CanvasCameraControl value={node.metadata?.cameraControl} onChange={(cameraControl) => onConfigChange(node.id, { cameraControl })} buttonClassName="!h-10 !min-w-[92px] !justify-start !rounded-full !px-3" />
                    ) : null}
                </div>
                <Button
                    type="primary"
                    danger={showStop}
                    className="!h-10 !min-w-16 shrink-0 !rounded-full !px-3"
                    disabled={preparing || (isStopping && !stopFailed) || (!canStop && (generating || !canSubmit))}
                    onClick={canStop ? () => onStop(node.id) : submit}
                    aria-label={canStop ? stopFailed ? "重试停止" : "停止" : isStopping ? "停止中" : "生成"}
                >
                    <span className="relative inline-flex">
                        <span className={`flex items-center gap-1.5${showStop ? " invisible" : ""}`}>
                            <span className="inline-flex items-center gap-1 text-xs font-medium tabular-nums"><CreditSymbol />{credits.toLocaleString()}</span>
                            {generating ? <LoaderCircle className="size-4 animate-spin" /> : <ArrowUp className="size-4" />}
                        </span>
                        {showStop ? <span className="absolute inset-0 flex items-center justify-center">
                            {isStopping && !stopFailed ? <LoaderCircle className="size-4 animate-spin" /> : <Square className="size-3.5" fill="currentColor" />}
                        </span> : null}
                    </span>
                </Button>
            </div>
            <Modal title="编辑提示词" open={expanded} centered width={760} footer={null} onCancel={() => setExpanded(false)} destroyOnHidden>
                <div data-canvas-no-zoom className="pt-2" onWheelCapture={(event) => event.stopPropagation()}>
                    <CanvasNodeReferenceBar nodeId={node.id} connectedNodes={mode === "video" ? connectedNodes.filter((item) => item.type !== CanvasNodeType.Text) : connectedNodes} onDisconnect={onDisconnectReference} onStartSelection={(nodeId) => { setExpanded(false); onStartReferenceSelection?.(nodeId); }} />
                    <CanvasPromptChipInput
                        stableReferences={h3Prompt}
                        value={prompt}
                        references={promptReferences}
                        onChange={updatePrompt}
                        className="thin-scrollbar h-[52dvh] min-h-80 w-full cursor-text overflow-y-auto rounded-2xl border p-4 text-[15px] leading-6 outline-none"
                        style={{ background: "transparent", borderColor: theme.toolbar.border, color: theme.node.text }}
                        placeholder={indexTTS2 ? "例如：好肉，不用调料说话。" : isPanorama ? "描述想生成的全景，或上传/连接图片作为参考" : promptPlaceholder(mode, hasImageContent, hasTextContent)}
                    />
                </div>
            </Modal>
            <Modal title="分段提示词" open={segmentsOpen} centered width={760} footer={null} onCancel={() => setSegmentsOpen(false)} destroyOnHidden>
                <div data-canvas-no-zoom className="thin-scrollbar max-h-[70dvh] space-y-4 overflow-auto" onWheelCapture={(event) => event.stopPropagation()}>
                    {segmented ? <section className="space-y-3">
                        <h4 className="font-medium">分段提示词 · {h3Value.segments.length} 段</h4>
                        <p className="text-xs" style={{ color: theme.node.muted }}>各段独立参与生成；请逐段检查旧台词。时长、增删段落仍在「参数 → 部署版参数」设置。</p>
                        {h3Value.segments.map((segment, index) => <div key={index} className="space-y-2">
                            <div className="text-sm">第 {index + 1} 段 · {segment.seconds} 秒</div>
                            <CanvasPromptChipInput stableReferences references={mentionReferences.filter((item) => item.kind !== "text")} value={segment.prompt}
                                onChange={(value) => onConfigChange(node.id, { h3Workflow: { ...h3Value, segments: h3Value.segments.map((item, i) => i === index ? { ...item, prompt: value } : item) } })}
                                className="thin-scrollbar h-32 w-full overflow-auto rounded-lg border p-3 text-sm outline-none"
                                style={{ background: "transparent", borderColor: theme.toolbar.border, color: theme.node.text }} placeholder="本段的画面、动作与台词" />
                        </div>)}
                    </section> : null}
                </div>
            </Modal>
            <Modal title="ComfyUI 生成输入" open={submissionOpen} centered width={880} footer={null} onCancel={() => setSubmissionOpen(false)} destroyOnHidden>
                <div className="thin-scrollbar max-h-[72dvh] space-y-4 overflow-auto" data-canvas-no-zoom onWheelCapture={(event) => event.stopPropagation()}>
                    {prepared ? <>
                        {previewPrepared?.preparationMode === "ai" ? <Button type="primary" disabled={previewStale || generating || isStopping} onClick={() => { onConfigChange(node.id, { ...(node.metadata?.videoDialogue && previewPrepared.visualPrompt ? { prompt: previewPrepared.visualPrompt } : {}), videoPrompt: previewPrepared, videoPromptEdited: false }); message.success("已采用本次优化，生成时不重复扣优化额度"); setPreviewPrepared(undefined); setSubmissionOpen(false); }}>采用优化结果</Button> : null}
                        {previewStale && previewPrepared?.preparationMode === "ai" ? <p role="alert">输入或参数已变化，请重新预览后再采用。</p> : null}
                        {prepared.prompt ? <div><div className="mb-2 font-medium">提示词</div><pre className="whitespace-pre-wrap break-words text-xs">{prepared.prompt}</pre></div> : null}
                        {prepared.segments?.map((segment, index) => <div key={index}><div className="mb-2 font-medium">第 {index + 1} 段 · {segment.seconds} 秒{segment.seed !== undefined ? " · 种子 " + segment.seed : ""}</div><pre className="whitespace-pre-wrap break-words text-xs">{segment.prompt}</pre></div>)}
                        {prepared.references?.length ? <div><div className="mb-2 font-medium">参考素材</div>{prepared.references.map((reference) => <div key={reference.kind + reference.index} className="py-1 text-xs">{reference.kind === "image" ? "Picture" : reference.kind === "video" ? "Video" : "Audio"} {reference.index} · {reference.title || reference.label}</div>)}</div> : null}
                    </> : <p>暂无提交记录，请先点击「提交预览」或生成视频。</p>}
                </div>
            </Modal>
        </div>
    );
}

function defaultMode(type: CanvasNodeData["type"]): CanvasNodeGenerationMode {
    return type === CanvasNodeType.Text ? "text" : type === CanvasNodeType.Video ? "video" : type === CanvasNodeType.Audio ? "audio" : "image";
}

function buildNodeConfig(globalConfig: AiConfig, node: CanvasNodeData, mode: CanvasNodeGenerationMode): AiConfig {
    const defaultModel = mode === "image" ? globalConfig.imageModel : mode === "video" ? globalConfig.videoModel : mode === "audio" ? globalConfig.audioModel : globalConfig.textModel;
    const channelId = node.metadata?.channelId || "";
    const imageChannelId = mode === "image" ? channelId || globalConfig.imageChannelId : globalConfig.imageChannelId;
    const videoChannelId = mode === "video" ? channelId || globalConfig.videoChannelId : globalConfig.videoChannelId;
    const textChannelId = mode === "text" ? channelId || globalConfig.textChannelId : globalConfig.textChannelId;
    const audioChannelId = mode === "audio" ? channelId || globalConfig.audioChannelId : globalConfig.audioChannelId;
    const activeChannelId = mode === "image" ? imageChannelId : mode === "video" ? videoChannelId : mode === "text" ? textChannelId : mode === "audio" ? audioChannelId || globalConfig.activeChannelId : globalConfig.activeChannelId;
    return {
        ...globalConfig,
        model: mode === "text" ? resolveModelForCapability(globalConfig, node.metadata?.model, "text") : node.metadata?.model || defaultModel || (mode === "audio" ? defaultConfig.audioModel : globalConfig.model || defaultConfig.model),
        activeChannelId,
        imageChannelId,
        videoChannelId,
        textChannelId,
        audioChannelId,
        quality: node.metadata?.quality || globalConfig.quality || defaultConfig.quality,
        size: isPanoramaNodeType(node.type) ? PANORAMA_IMAGE_SIZE : node.metadata?.size || (mode === "video" ? globalConfig.videoSize || defaultConfig.videoSize : globalConfig.size || defaultConfig.size),
        videoSeconds: isAutoDLConfig({ ...globalConfig, activeChannelId, videoChannelId }, node.metadata?.model || defaultModel) ? node.metadata?.seconds ?? globalConfig.videoSeconds : node.metadata?.seconds || globalConfig.videoSeconds || defaultConfig.videoSeconds,
        vquality: node.metadata?.vquality || globalConfig.vquality || defaultConfig.vquality,
        videoMode: node.metadata?.mode || globalConfig.videoMode || defaultConfig.videoMode,
        videoNegativePrompt: node.metadata?.negativePrompt || globalConfig.videoNegativePrompt || defaultConfig.videoNegativePrompt,
        videoMultiShot: node.metadata?.multiShot || globalConfig.videoMultiShot || defaultConfig.videoMultiShot,
        videoShotType: node.metadata?.shotType || globalConfig.videoShotType || defaultConfig.videoShotType,
        videoGenerateAudio: node.metadata?.generateAudio || globalConfig.videoGenerateAudio || defaultConfig.videoGenerateAudio,
        videoCharacterOrientation: node.metadata?.characterOrientation || globalConfig.videoCharacterOrientation || defaultConfig.videoCharacterOrientation,
        videoWatermark: node.metadata?.watermark || globalConfig.videoWatermark || defaultConfig.videoWatermark,
        audioVoice: node.metadata?.audioVoice || globalConfig.audioVoice || defaultConfig.audioVoice,
        audioFormat: node.metadata?.audioFormat || globalConfig.audioFormat || defaultConfig.audioFormat,
        audioSpeed: node.metadata?.audioSpeed || globalConfig.audioSpeed || defaultConfig.audioSpeed,
        audioInstructions: node.metadata?.audioInstructions ?? globalConfig.audioInstructions ?? defaultConfig.audioInstructions,
        grokTtsVoice: node.metadata?.grokTtsVoice || globalConfig.grokTtsVoice || defaultConfig.grokTtsVoice,
        grokTtsLanguage: node.metadata?.grokTtsLanguage || globalConfig.grokTtsLanguage || defaultConfig.grokTtsLanguage,
        grokTtsFormat: node.metadata?.grokTtsFormat || globalConfig.grokTtsFormat || defaultConfig.grokTtsFormat,
        grokTtsSpeed: node.metadata?.grokTtsSpeed || globalConfig.grokTtsSpeed || defaultConfig.grokTtsSpeed,
        glmTtsVoice: node.metadata?.glmTtsVoice || globalConfig.glmTtsVoice || defaultConfig.glmTtsVoice,
        glmTtsFormat: node.metadata?.glmTtsFormat || globalConfig.glmTtsFormat || defaultConfig.glmTtsFormat,
        glmTtsSpeed: node.metadata?.glmTtsSpeed || globalConfig.glmTtsSpeed || defaultConfig.glmTtsSpeed,
        mimoTtsVoice: node.metadata?.mimoTtsVoice || globalConfig.mimoTtsVoice || defaultConfig.mimoTtsVoice,
        mimoTtsFormat: node.metadata?.mimoTtsFormat || globalConfig.mimoTtsFormat || defaultConfig.mimoTtsFormat,
        mimoVoiceDesignPrompt: node.metadata?.mimoVoiceDesignPrompt || globalConfig.mimoVoiceDesignPrompt || defaultConfig.mimoVoiceDesignPrompt,
        geminiTtsVoice: node.metadata?.geminiTtsVoice || globalConfig.geminiTtsVoice || defaultConfig.geminiTtsVoice,
        count: String(node.metadata?.count || (mode === "image" ? globalConfig.canvasImageCount || globalConfig.count : globalConfig.count) || defaultConfig.count),
    };
}

function promptPlaceholder(mode: CanvasNodeGenerationMode, hasImageContent: boolean, hasTextContent: boolean) {
    if (mode === "video") return "描述要生成的视频内容";
    if (mode === "audio") return "描述要生成的音频内容";
    if (mode === "image") return hasImageContent ? "请输入你想要把这张图修改成什么" : "描述要生成的图片内容";
    return hasTextContent ? "请输入你想要将本段文本修改成什么" : "请输入你想要生成的文本内容";
}

function videoConfigPatch(key: keyof AiConfig, value: string) {
    if (key === "videoSeconds") return { seconds: value };
    if (key === "videoMode") return { mode: value };
    if (key === "videoNegativePrompt") return { negativePrompt: value };
    if (key === "videoMultiShot") return { multiShot: value };
    if (key === "videoShotType") return { shotType: value };
    if (key === "videoGenerateAudio") return { generateAudio: value };
    if (key === "videoCharacterOrientation") return { characterOrientation: value };
    if (key === "videoWatermark") return { watermark: value };
    return { [key]: value };
}

function audioConfigPatch(key: CanvasAudioSettingKey, value: string): Partial<CanvasNodeMetadata> {
    return { [key]: value } as Partial<CanvasNodeMetadata>;
}
