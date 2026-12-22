"use client";

/** 配置手动新建图片/视频/音频节点使用的默认模型、工作流和参数。 */

import { useState } from "react";
import { Modal } from "antd";
import { Cpu } from "lucide-react";
import { ModelPicker } from "@/components/model-picker";
import { canvasThemes } from "@/lib/canvas-theme";
import { useThemeStore } from "@/stores/use-theme-store";
import { useConfigStore, useEffectiveConfig } from "@/stores/use-config-store";
import { ImageSettingsPanel } from "@/components/image-settings-panel";
import { AudioSettingsPanel } from "@/components/audio-settings-panel";
import { VideoSettingsPanel } from "@/components/video-settings-panel";
import { H3WorkflowPanel } from "@/components/workflow/h3-workflow-panel";
import { defaultH3Workflow, h3WorkflowNumber, h3VideoSettings } from "@/lib/h3-workflow";
import { copyManualParameters, manualModelSettingsConfig } from "../utils/canvas-manual-models";
import type { CanvasManualParameters, CanvasManualModel, CanvasManualModels } from "../types";

const kinds = [{ mode: "image", label: "图片" }, { mode: "video", label: "视频" }, { mode: "audio", label: "音频" }] as const;

export function CanvasDefaultModels({ defaults, onChange }: {
    defaults?: CanvasManualModels;
    onChange: (mode: keyof CanvasManualModels, patch: CanvasManualModel | null) => void;
}) {
    const [open, setOpen] = useState(false);
    const [parameterMode, setParameterMode] = useState<keyof CanvasManualModels | null>(null);
    const config = useEffectiveConfig();
    const openConfigDialog = useConfigStore((state) => state.openConfigDialog);
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const count = kinds.filter(({ mode }) => defaults?.[mode]?.model || defaults?.[mode]?.workflowRef).length;
    return <>
        <button type="button" title="设置手动新建节点的默认模型与参数" aria-label="新建节点默认模型" onClick={() => setOpen(true)}
            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md px-1 text-xs transition hover:opacity-70"
            style={{ color: theme.node.text }}>
            <Cpu className="size-4" /><span className="hidden @min-[900px]:inline">默认模型</span>{count ? <span>{count}</span> : null}
        </button>
        <Modal title="手动新建节点的默认模型与参数" open={open} onCancel={() => setOpen(false)} footer={null} centered width={520} destroyOnHidden>
            <div className="grid max-h-[72dvh] min-w-0 gap-5 overflow-y-auto" data-canvas-no-zoom onPointerDown={(event) => event.stopPropagation()}>
                <p className="text-sm" style={{ color: theme.node.muted }}>仅作用于之后手动新建的节点。已有节点、复制节点和 Agent 的模型选择保持原设置。设置会随画板自动保存。</p>
                {open ? kinds.map(({ mode, label }) => {
                    const custom = defaults?.[mode];
                    const selected = Boolean(custom?.model || custom?.workflowRef);
                    const workflowRef = selected ? custom?.workflowRef : config[mode + "WorkflowRef" as "imageWorkflowRef" | "videoWorkflowRef" | "audioWorkflowRef"];
                    const model = selected ? custom?.model : config[mode + "Model" as "imageModel" | "videoModel" | "audioModel"];
                    const channelId = selected ? custom?.channelId : config[mode + "ChannelId" as "imageChannelId" | "videoChannelId" | "audioChannelId"];
                    const settingsConfig = manualModelSettingsConfig(config, mode, custom);
                    const saveParameters = (patch: CanvasManualParameters) => onChange(mode, {
                        model: model || "", channelId: workflowRef?.channelId || channelId, workflowRef,
                        parameters: copyManualParameters({ ...custom?.parameters, ...patch }),
                    });
                    const workflowNumber = h3WorkflowNumber(workflowRef);
                    const h3 = copyManualParameters({ h3Workflow: { ...defaultH3Workflow, ...(custom?.parameters?.h3Workflow || config.h3Workflow) } }).h3Workflow!;
                    return <section key={mode} className="grid min-w-0 gap-2" aria-label={label + "默认模型"}>
                        <div className="flex items-center justify-between gap-2 text-sm">
                            <span className="font-medium">{label}</span>
                            {selected ? <button type="button" className="text-xs underline underline-offset-2" onClick={() => onChange(mode, null)}>恢复跟随全局</button>
                                : <span className="text-xs" style={{ color: theme.node.muted }}>跟随全局设置</span>}
                        </div>
                        <ModelPicker config={config} capability={mode} value={model} channelId={channelId} workflowRef={workflowRef} fullWidth
                            onChange={(model, channelId) => onChange(mode, { model, channelId, workflowRef: undefined, ...(custom?.model !== model || custom?.channelId !== channelId || custom?.workflowRef ? { parameters: undefined } : {}) })}
                            onWorkflowChange={(ref) => onChange(mode, ref ? { model: "", channelId: ref.channelId, workflowRef: ref, ...(JSON.stringify(custom?.workflowRef) !== JSON.stringify(ref) ? { parameters: undefined } : {}) } : { workflowRef: undefined })}
                            onMissingConfig={() => openConfigDialog(true)} />
                        {mode === "video" && workflowRef && workflowNumber ? <H3WorkflowPanel defaultsOnly sourceVideo={null} onSourceVideoChange={() => {}}
                            nodeConfig={{ ref: workflowRef, value: h3, onChange: (value) => {
                                const settings = h3VideoSettings(value, workflowNumber);
                                saveParameters({ h3Workflow: value, ...(workflowNumber !== 2 ? { seconds: settings.videoSeconds, size: settings.size, vquality: settings.vquality } : {}) });
                            } }} />
                            : <button type="button" className="justify-self-start text-xs underline underline-offset-2" aria-expanded={parameterMode === mode} onClick={() => setParameterMode(parameterMode === mode ? null : mode)}>默认参数{parameterMode === mode ? " · 收起" : ""}</button>}
                        {parameterMode === mode && !(mode === "video" && workflowNumber) ? <div className="grid min-w-0 gap-3 pt-2">
                            <p className="text-xs" style={{ color: theme.node.muted }}>修改后新建节点会继承这些参数；画板顶部的统一比例优先。更换模型后参数重新跟随全局。</p>
                            {mode === "image" ? <ImageSettingsPanel config={settingsConfig} theme={theme} showTitle={false} className="space-y-4"
                                onConfigChange={(key, value) => saveParameters(key === "count" ? { count: Number(value) || 1 } : { [key]: value })} />
                                : mode === "audio" ? <AudioSettingsPanel config={settingsConfig} theme={theme} showTitle={false} className="space-y-4"
                                    onConfigChange={(key, value) => saveParameters({ [key]: value })} />
                                : <VideoSettingsPanel config={settingsConfig} theme={theme} showTitle={false} className="space-y-4"
                                    onConfigChange={(key, value) => {
                                        const keys = { videoSeconds: "seconds", videoMode: "mode", videoNegativePrompt: "negativePrompt", videoGenerateAudio: "generateAudio", videoWatermark: "watermark", vquality: "vquality", size: "size" } as const;
                                        saveParameters({ [keys[key]]: value });
                                    }} />}
                        </div> : null}
                        {custom?.parameters ? <button type="button" className="justify-self-start text-xs" style={{ color: theme.node.muted }} onClick={() => onChange(mode, { parameters: undefined })}>仅重置默认参数</button> : null}
                    </section>;
                }) : null}
            </div>
        </Modal>
    </>;
}
