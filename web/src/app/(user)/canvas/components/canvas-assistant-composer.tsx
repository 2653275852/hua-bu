"use client";

/** 组装画布 Agent 输入区、素材/Skill 入口、画布媒体参数和提交/停止操作。 */

import { useMemo, type ReactNode } from "react";
import { ArrowUp, Brain, CirclePlus, FolderOpen, ImageIcon, Menu, Repeat2, Square, Upload, Video } from "lucide-react";
import { Button, Dropdown, message } from "antd";

import { canvasThemes } from "@/lib/canvas-theme";
import { useEffectiveConfig } from "@/stores/use-config-store";
import { useThemeStore } from "@/stores/use-theme-store";
import { CanvasNodeType, type CanvasAgentConfig, type CanvasAgentSkillSelection, type CanvasAssistantReference } from "../types";
import type { CanvasResourceReference } from "../utils/canvas-resource-references";
import { CanvasAgentSkillPopover } from "./canvas-agent-skill-popover";
import { CanvasImageSettingsPopover } from "./canvas-image-settings-popover";
import { CanvasPromptChipInput } from "./canvas-prompt-chip-input";
import { CanvasVideoSettingsPopover } from "./canvas-video-settings-popover";
import { isAssistantDocumentFile } from "../utils/assistant-document";

export type CanvasAssistantComposerProps = {
    studio?: boolean;
    submitting?: boolean;
    prompt: string;
    isRunning: boolean;
    continuousProduction: boolean;
    onContinuousProductionChange: (enabled: boolean) => void;
    showContinuousProductionControl?: boolean;
    placeholder?: string;
    modelControls?: ReactNode;
    codexControls?: ReactNode;
    references: CanvasAssistantReference[];
    availableReferences?: CanvasResourceReference[];
    pendingReferences?: CanvasResourceReference[];
    selectedSkills?: CanvasAgentSkillSelection[];
    agentConfig: CanvasAgentConfig;
    onAgentConfigChange: (patch: Partial<CanvasAgentConfig>) => void;
    onPromptChange: (prompt: string) => void;
    onReferenceIdsChange: (ids: string[]) => void;
    onSkillSelect?: (skill: CanvasAgentSkillSelection) => void;
    onSkillRemove?: (id: string, source: CanvasAgentSkillSelection["source"]) => void;
    onSubmit: (prompt?: string, referenceIds?: string[]) => void | Promise<void>;
    onStop?: () => void;
    onOpenUpload: () => void;
    onOpenDocument?: () => void;
    onDropDocuments?: (files: File[]) => void;
    onOpenAssets: () => void;
    onPasteImage: (file: File) => void;
};

export function CanvasAssistantComposer({
    studio = false,
    submitting = false,
    prompt,
    isRunning,
    continuousProduction,
    onContinuousProductionChange,
    showContinuousProductionControl = true,
    placeholder,
    modelControls,
    codexControls,
    references,
    availableReferences,
    pendingReferences,
    selectedSkills,
    agentConfig,
    onAgentConfigChange,
    onPromptChange,
    onReferenceIdsChange,
    onSkillSelect,
    onSkillRemove,
    onSubmit,
    onStop,
    onOpenUpload,
    onOpenDocument,
    onDropDocuments,
    onOpenAssets,
    onPasteImage,
}: CanvasAssistantComposerProps) {
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const effectiveConfig = useEffectiveConfig();
    const reasoningEnabled = agentConfig.textReasoningEnabled === true;
    // 画布参数覆盖仅用于本画布 Agent，不回写用户全局图片/视频配置。
    const imageConfig = useMemo(() => ({ ...effectiveConfig, quality: agentConfig.imageQuality, size: agentConfig.imageSize }), [agentConfig.imageQuality, agentConfig.imageSize, effectiveConfig]);
    const videoConfig = useMemo(
        () => ({ ...effectiveConfig, activeChannelId: effectiveConfig.videoChannelId || effectiveConfig.activeChannelId, vquality: agentConfig.videoQuality, size: agentConfig.videoSize }),
        [agentConfig.videoQuality, agentConfig.videoSize, effectiveConfig],
    );
    const promptReferences = useMemo(() => {
        // 候选素材与输入框已引用素材可能重叠，按真实节点 ID 只保留一个芯片。
        const seen = new Set<string>();
        return [...(availableReferences || []), ...references.map(assistantToPromptReference)].filter((reference) => {
            if (seen.has(reference.nodeId)) return false;
            seen.add(reference.nodeId);
            return true;
        });
    }, [availableReferences, references]);
    const submit = (nextPrompt = prompt, referenceIds = references.map((reference) => reference.id)) => onSubmit(nextPrompt, referenceIds);

    return (
        <div className="px-2 pb-2" onWheelCapture={(event) => event.stopPropagation()} onDragOverCapture={(event) => { if (event.dataTransfer.types.includes("Files") || event.dataTransfer.types.includes("text/uri-list")) { event.preventDefault(); event.stopPropagation(); event.dataTransfer.dropEffect = "copy"; } }} onDropCapture={(event) => {
            const files = Array.from(event.dataTransfer.files);
            if (files.length) {
                event.preventDefault(); event.stopPropagation();
                const documents = files.filter(isAssistantDocumentFile);
                if (documents.length) onDropDocuments?.(documents);
                files.filter(file => file.type.startsWith("image/")).forEach(onPasteImage);
                if (documents.length + files.filter(file => file.type.startsWith("image/")).length < files.length) message.warning("请通过上传菜单添加音视频");
                return;
            }
            const uri = event.dataTransfer.getData("text/uri-list") || event.dataTransfer.getData("text/plain");
            if (uri.trim().toLowerCase().startsWith("file:")) { event.preventDefault(); event.stopPropagation(); message.info("未获取到文件，请在弹窗中选择要读取的文档"); onOpenDocument?.(); }
        }}>
            <div className="canvas-composer-shell rounded-[22px] border px-3 pb-3 pt-3" style={studio ? undefined : { background: theme.toolbar.panel, borderColor: theme.node.stroke }}>
                <CanvasPromptChipInput
                    value={prompt}
                    references={promptReferences}
                    pendingReferences={pendingReferences}
                    skills={selectedSkills}
                    onSkillRemove={onSkillRemove}
                    onChange={onPromptChange}
                    onReferenceIdsChange={onReferenceIdsChange}
                    onPasteImage={onPasteImage}
                    onSubmit={submit}
                    className={studio ? "thin-scrollbar w-full min-h-24 sm:min-h-32 max-h-[260px] px-1 py-0 text-base leading-6" : "thin-scrollbar min-h-20 max-h-[220px] w-full px-1 py-0 text-sm leading-5"}
                    style={{ color: theme.node.text }}
                    placeholder={placeholder ?? (isRunning ? "补充要求，Agent 会在下一轮决策前读取" : "描述创作目标，或让我继续操作画布")}
                    placeholderClassName="!left-1 !top-0"
                />
                <div className="@container mt-2 flex items-end justify-between gap-2">
                    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
                        <Dropdown
                            trigger={["click"]}
                            menu={{
                                items: [
                                    ...(onOpenDocument ? [{ key: "document", icon: <Upload className="size-4" />, label: "上传文档 / SRT 字幕" }] : []),
                                    { key: "upload", icon: <ImageIcon className="size-4" />, label: "上传图片、音视频" },
                                    { key: "assets", icon: <FolderOpen className="size-4" />, label: "我的素材" },
                                ],
                                onClick: ({ key }) => (key === "document" ? onOpenDocument?.() : key === "upload" ? onOpenUpload() : onOpenAssets()),
                            }}
                        >
                            <Button type="text" shape={studio ? "round" : "circle"} className={studio ? "!h-8 !px-2" : "!h-8 !w-8 !min-w-8"} style={{ color: theme.node.text }} icon={studio ? <CirclePlus className="size-4" /> : <Menu className="size-4" />} aria-label="添加素材">{studio && "素材"}</Button>
                        </Dropdown>
                        {onSkillSelect && onSkillRemove ? <CanvasAgentSkillPopover selectedSkills={selectedSkills} onSelect={onSkillSelect} onDeleteSelected={onSkillRemove} onUseExample={(example) => onPromptChange([prompt.trim(), example].filter(Boolean).join("\n\n"))} /> : null}
                        {modelControls}
                        {codexControls}
                        {showContinuousProductionControl ? <Button
                            type={continuousProduction ? "default" : "text"}
                            size="small"
                            className="!h-8 !min-w-0 !px-2"
                            style={{ color: theme.node.text, background: continuousProduction ? theme.toolbar.activeBg : undefined }}
                            icon={<Repeat2 className="size-3.5" />}
                            title={continuousProduction ? "本次将连续执行；遇到真实阻塞或你点击停止时结束" : "开启本次连续执行"}
                            aria-label={continuousProduction ? "关闭本次连续执行" : "开启本次连续执行"}
                            aria-pressed={continuousProduction}
                            disabled={isRunning}
                            onClick={() => onContinuousProductionChange(!continuousProduction)}
                        >连续制作</Button> : null}
                        <CanvasImageSettingsPopover
                            config={imageConfig}
                            placement="topLeft"
                            showCount={false}
                            buttonIcon={<ImageIcon className="size-3.5" />}
                            buttonClassName="!h-8 !min-w-0 !max-w-[116px] !justify-start !rounded-full !px-2.5 [&>span:last-child]:min-w-0 [&>span:last-child]:truncate"
                            onConfigChange={(key, value) => {
                                if (key === "quality") onAgentConfigChange({ imageQuality: value });
                                else if (key === "size") onAgentConfigChange({ imageSize: value });
                            }}
                        />
                        <CanvasVideoSettingsPopover
                            config={videoConfig}
                            placement="topLeft"
                            visualOnly
                            buttonIcon={<Video className="size-3.5" />}
                            buttonClassName="!h-8 !min-w-0 !max-w-[124px] !justify-start !rounded-full !px-2.5 [&>span:last-child]:min-w-0 [&>span:last-child]:truncate"
                            onConfigChange={(key, value) => {
                                if (key === "vquality") onAgentConfigChange({ videoQuality: value });
                                else if (key === "size") onAgentConfigChange({ videoSize: value });
                            }}
                        />
                    </div>
                    <div className="flex shrink-0 items-center gap-1 self-end">
                        {!codexControls ? (
                            <Button
                                type="text"
                                shape="circle"
                                className="!h-8 !w-8 !min-w-8"
                                style={{ color: theme.node.text, background: reasoningEnabled ? theme.toolbar.activeBg : undefined }}
                                icon={<Brain className="size-4" />}
                                title={reasoningEnabled ? "推理已开启" : "推理已关闭"}
                                aria-label={reasoningEnabled ? "关闭推理" : "开启推理"}
                                aria-pressed={reasoningEnabled}
                                onClick={() => onAgentConfigChange({ textReasoningEnabled: !reasoningEnabled })}
                            />
                        ) : null}
                        {isRunning ? <Button type="text" shape="circle" className="!h-8 !w-8 !min-w-8" style={{ color: theme.node.text }} onClick={onStop} title="停止继续执行（已提交的媒体任务保留）" aria-label="停止" icon={<Square className="size-4 fill-current" />} /> : null}
                        <Button
                            type="primary"
                            shape="circle"
                            className="!size-10 !min-w-10 !shadow-[0_8px_20px_color-mix(in_oklab,var(--primary)_24%,transparent)] transition-transform duration-150 active:!scale-[.94]"
                            loading={submitting}
                            disabled={submitting || !prompt.trim()}
                            onClick={() => void submit()}
                            title={isRunning ? "发送补充要求" : "发送"}
                            aria-label={isRunning ? "发送补充要求" : "发送"}
                            icon={<ArrowUp className="size-4" />}
                        />
                    </div>
                </div>
            </div>
        </div>
    );
}

export function assistantToPromptReference(reference: CanvasAssistantReference): CanvasResourceReference {
    const kind = reference.type === CanvasNodeType.Video ? "video" : reference.type === CanvasNodeType.Audio ? "audio" : reference.type === CanvasNodeType.Text ? "text" : "image";
    return { id: reference.id, nodeId: reference.id, kind, label: reference.label || reference.title, title: reference.title, previewUrl: reference.dataUrl || reference.url, text: reference.text, active: true, source: reference.source };
}
