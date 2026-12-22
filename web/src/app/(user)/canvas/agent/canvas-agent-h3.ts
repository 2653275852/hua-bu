/** 适配画布 Agent 的 H3 工作流发现、配置刷新、参数校验和视频后端选择。 */

import { H3_AGENT_MAX_SECONDS, H3_DURATION_DESCRIPTION, h3DurationCapabilities, normalizeH3Quality, h3AspectRatioFromVideoSize, h3AspectRatios, h3InputError, h3MediaError, h3Resolutions, h3VideoSettings, h3WorkflowNumber, type H3WorkflowInput } from "@/lib/h3-workflow";
import { workflowDisplayName } from "@/lib/workflow-display-name";
import type { WorkflowRef } from "@/lib/workflow-channel";
import { getEffectiveConfig, useConfigStore, type AiConfig } from "@/stores/use-config-store";
import { useUserStore } from "@/stores/use-user-store";
import { apiGet } from "@/services/api/request";
import type { AdminPublicSettings } from "@/services/api/admin";
import type { ReferenceVideo } from "@/types/media";
import { CanvasNodeType, type CanvasNodeData } from "../types";
import { isCanvasImageNodeType } from "../utils/canvas-panorama";

export const H3_VIDEO_BACKENDS = ["current", "api", "h3-1"];
const descriptions = ["YZ 优化版多参考生成：12步8+4，潜空间1.5倍；最多9图3视频3音频。" + H3_DURATION_DESCRIPTION];

export async function refreshCanvasAgentVideoConfig(config: AiConfig): Promise<AiConfig> {
    const token = useUserStore.getState().token;
    const userId = useUserStore.getState().user?.id;
    const settings = await apiGet<AdminPublicSettings>("/huabu/api/settings", { _t: Date.now() });
    const currentAccount = useUserStore.getState();
    // 请求期间可能发生登出或切换账户；旧账户返回的公开配置不得写入当前会话。
    if (currentAccount.sessionInvalid || (userId ? !currentAccount.token || currentAccount.user?.id !== userId : currentAccount.token !== token)) throw new Error("登录状态已变化，请重新读取视频配置");
    useConfigStore.setState({ publicSettings: settings });
    const current = getEffectiveConfig();
    return {
        ...config,
        channelMode: current.channelMode,
        models: current.models,
        publicChannels: current.publicChannels,
        videoModel: current.videoModel,
        videoChannelId: current.videoChannelId,
        videoWorkflowRef: current.videoWorkflowRef,
        h3Workflow: current.h3Workflow,
    };
}

export function canvasAgentH3Workflows(config: AiConfig) {
    if (config.channelMode !== "remote") return [];
    // Agent 的专用 H3 后端只开放部署渠道中启用的系统工作流；其他工作流走通用目录。
    return config.publicChannels.flatMap((channel) =>
        channel.id === "deployed-h3-comfy" && channel.enabled !== false && (channel.scope || "system") === "system" && channel.protocol === "comfyui"
            ? (channel.workflows || []).flatMap((entry) => {
                  const ref: WorkflowRef = { scope: "system", channelId: channel.id, kind: entry.kind, workflowId: entry.workflowId };
                  const number = h3WorkflowNumber(ref);
                  return number && entry.enabled && entry.provider === "comfyui" && entry.capability === "video" ? [{ backend: `h3-${number}`, number, title: workflowDisplayName(config, ref), description: descriptions[number - 1], duration: h3DurationCapabilities(canvasAgentH3Workflow(config, number)), ref }] : [];
              })
            : [],
    );
}

export function canvasAgentH3Workflow(config: AiConfig, number = h3WorkflowNumber(config.videoWorkflowRef)) {
    const configured = h3WorkflowNumber(config.videoWorkflowRef) === number ? config.h3Workflow : undefined;
    return structuredClone(normalizeH3Quality({
        ...configured,
        aspectRatio: h3AspectRatioFromVideoSize(config.videoSize),
    }));
}

export const H3_AGENT_SCHEMA = {
    type: "object",
    additionalProperties: false,
    properties: {
        mode: { type: "string", enum: ["reference"] },
        megapixels: { type: "number", enum: [0.2, 0.5, 0.8, 1] },
        aspectRatio: { type: "string", enum: h3AspectRatios },
        seconds: { type: "number", minimum: 0.2, maximum: H3_AGENT_MAX_SECONDS, description: H3_DURATION_DESCRIPTION + "最终按所选MP校验，不自动降低画质。" },
    },
};

// Validate nested arguments for native tools and both JSON fallback modes.
export function normalizeCanvasAgentH3(value: unknown): Partial<H3WorkflowInput> | undefined {
    if (value === undefined) return undefined;
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("h3 必须是参数对象");
    const input = value as Record<string, unknown>;
    for (const [key, item] of Object.entries(input)) {
        // Accept old conversations, but no longer advertise P as a tool input.
        const rule = key === "resolution" ? { type: "string", enum: h3Resolutions } : (H3_AGENT_SCHEMA.properties as Record<string, { type: string; enum?: unknown[]; minimum?: number; maximum?: number }>)[key];
        if (!rule) throw new Error("h3 不支持参数：" + key);
        if (rule.enum) {
            if (!rule.enum.includes(item)) throw new Error("h3." + key + " 不在支持的选项中");
        } else if (typeof item !== "number" || !Number.isFinite(item) || (rule.type === "integer" && !Number.isInteger(item)) || item < (rule.minimum ?? 0) || item > (rule.maximum ?? Infinity)) throw new Error("h3." + key + " 数值无效");
    }
    const patch = structuredClone(input) as Partial<H3WorkflowInput>;
    if (patch.resolution !== undefined || patch.megapixels !== undefined) {
        const quality = normalizeH3Quality(patch);
        patch.megapixels = quality.megapixels;
        delete patch.resolution;
    }
    return patch;
}

export function resolveCanvasAgentH3(config: AiConfig, args: Record<string, unknown>, sources: CanvasNodeData[]) {
    const backend = typeof args.videoBackend === "string" ? args.videoBackend : "current";
    if (!H3_VIDEO_BACKENDS.includes(backend)) throw new Error("不支持的视频后端");
    const options = canvasAgentH3Workflows(config);
    let ref = backend === "api" ? undefined : config.videoWorkflowRef;
    if (backend.startsWith("h3-")) {
        const selected = options.find((item) => item.backend === backend);
        if (!selected) throw new Error("所选 H3 工作流未安装或未开放，请读取 get_generation_config 中的可用列表");
        ref = selected.ref;
    }
    const number = h3WorkflowNumber(ref);
    if (!number) {
        if (args.h3 !== undefined || args.sourceVideoNodeId !== undefined) throw new Error("当前后端不接受 H3 参数；请指定可用的 h3-1");
        return { ref, number };
    }
    if (!options.some((item) => item.number === number)) throw new Error("当前 H3 工作流不可用，请重新读取可用列表");
    const patch = normalizeCanvasAgentH3(args.h3);
    const requestedAspectRatio = typeof args.size === "string" ? h3AspectRatioFromVideoSize(args.size) : undefined;
    if (requestedAspectRatio && patch?.aspectRatio !== undefined && requestedAspectRatio !== patch.aspectRatio) throw new Error("size 与 h3.aspectRatio 不一致");
    const h3 = normalizeH3Quality({ ...canvasAgentH3Workflow(config, number), ...patch });
    if (requestedAspectRatio && patch?.aspectRatio === undefined) h3.aspectRatio = requestedAspectRatio;
    if (typeof args.seconds === "number") {
        if (patch?.seconds !== undefined && patch.seconds !== args.seconds) throw new Error("seconds 与 h3.seconds 不一致");
        h3.seconds = args.seconds;
    }
    const sourceId = typeof args.sourceVideoNodeId === "string" ? args.sourceVideoNodeId : "";
    if (sourceId) throw new Error("优化版不接受独立源视频，请将视频作为参考素材加入 sourceNodeIds");
    const sourceVideo: ReferenceVideo | undefined = undefined;
    const media = sources.filter((node) => node.id !== sourceId && (isCanvasImageNodeType(node.type) || node.type === CanvasNodeType.Video || node.type === CanvasNodeType.Audio));
    const pending = media.filter(node => !node.metadata?.content || node.metadata.status === "loading" || node.metadata.status === "error");
    if (pending.length) throw new Error("H3 参考素材需要生成完成或上传完成。未就绪节点 " + pending.map(node => node.id + "（" + (node.metadata?.status || "无内容") + "）").join("、"));
    const images = media.filter((node) => isCanvasImageNodeType(node.type)).length;
    const videos = media.filter((node) => node.type === CanvasNodeType.Video).length;
    const audios = media.filter((node) => node.type === CanvasNodeType.Audio).length;
    if (!patch?.mode && h3.mode !== "digital_human") h3.mode = "reference";
    const error = h3InputError(h3, number, Boolean(sourceVideo), audios, useUserStore.getState().user?.role) || h3MediaError(images, videos, audios);
    if (error) throw new Error(error);
    // Natural storyboards are accepted here; server preparation validates the final model prompt.
    const settings = h3VideoSettings(h3, number, sourceVideo);
    if (args.generateAudio === false) throw new Error("当前 H3 工作流会输出音轨，尚未接入静音开关；不能保证静音成片");
    return { ref, number, h3, sourceVideo, sourceVideoNodeId: sourceId || undefined, settings };
}
