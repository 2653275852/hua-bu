/**
 * 文件职责：把用户当前模型配置快照写入新节点，并转换为面板使用的参数。
 */

import type { AiConfig } from "@/stores/use-config-store";
import { CanvasNodeType, type CanvasManualModels, type CanvasNodeMetadata, type CanvasManualModel, type CanvasManualParameters } from "../types";

// Applied only at manual creation, never while loading/duplicating existing nodes.
export function manualNodeModelMetadata(type: CanvasNodeType, defaults?: CanvasManualModels): Partial<CanvasNodeMetadata> {
    const mode = type === CanvasNodeType.Image || type === CanvasNodeType.Panorama || type === CanvasNodeType.Config ? "image"
        : type === CanvasNodeType.Video ? "video" : type === CanvasNodeType.Audio ? "audio" : undefined;
    const selected = mode ? defaults?.[mode] : undefined;
    if (!selected?.model && !selected?.workflowRef) return {};
    return {
        ...copyManualParameters(selected.parameters),
        model: selected.model || "",
        channelId: selected.workflowRef?.channelId || selected.channelId,
        workflowRef: selected.workflowRef ? { ...selected.workflowRef } : undefined,
    };
}

export function copyManualParameters(parameters?: CanvasManualParameters): CanvasManualParameters {
    const value = structuredClone(parameters || {});
    // H3 segment prompts belong to the old node; a new node inherits timing/settings but must start with empty dialogue.
    if (value.h3Workflow) value.h3Workflow.segments = value.h3Workflow.segments.map((segment) => ({ ...segment, prompt: "" }));
    return value;
}

export function manualModelSettingsConfig(config: AiConfig, mode: keyof CanvasManualModels, choice?: CanvasManualModel): AiConfig {
    const parameters = choice?.parameters || {};
    const selected = Boolean(choice?.model || choice?.workflowRef);
    const modelKey = (mode + "Model") as "imageModel" | "videoModel" | "audioModel";
    const channelKey = (mode + "ChannelId") as "imageChannelId" | "videoChannelId" | "audioChannelId";
    const model = selected ? choice?.model || "" : config[modelKey];
    const channel = selected ? choice?.workflowRef?.channelId || choice?.channelId || "" : config[channelKey];
    return {
        ...config, ...parameters, model, [modelKey]: model, [channelKey]: channel, activeChannelId: channel || config.activeChannelId,
        count: String(parameters.count ?? config.count),
        size: parameters.size || (mode === "video" ? config.videoSize : config.size),
        videoSize: parameters.size || config.videoSize,
        videoSeconds: parameters.seconds ?? config.videoSeconds,
        videoMode: parameters.mode ?? config.videoMode,
        videoNegativePrompt: parameters.negativePrompt ?? config.videoNegativePrompt,
        videoGenerateAudio: parameters.generateAudio ?? config.videoGenerateAudio,
        videoWatermark: parameters.watermark ?? config.videoWatermark,
    };
}
