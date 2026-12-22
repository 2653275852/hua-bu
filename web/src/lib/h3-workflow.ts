/**
 * 文件职责：实现共享领域逻辑中的H3、工作流职责。
 */

import type { WorkflowRef } from "@/lib/workflow-channel";
import { SEEDANCE_REFERENCE_LIMITS } from "@/lib/seedance-video";

export type H3WorkflowInput = {
    megapixels?: number;
    keyframeRole?: "first" | "last";
    contextFrames?: number;
    mode: "image" | "reference" | "digital_human";
    resolution: string;
    aspectRatio: string;
    seconds: number;
    segments: Array<{ prompt: string; seconds: number; seed?: number }>;
    refineMode: "pixel_resize" | "latent_upscale";
    refineScale: number;
    refineWidth: number;
    refineHeight: number;
    continuityMode: "latent_guide" | "guide" | "soft_av" | "hard_av";
};

export const defaultH3Workflow: H3WorkflowInput = {
    mode: "reference",
    resolution: "544P",
    megapixels: 0.2,
    aspectRatio: "16:9",
    seconds: 5,
    segments: [],
    refineMode: "latent_upscale",
    refineScale: 1.5,
    refineWidth: 0,
    refineHeight: 0,
    continuityMode: "latent_guide",
};
export const h3WorkflowTitles = ["H3 · 多参考生视频（优化版）"];
export const h3Resolutions = ["360P", "416P", "480P", "540P", "544P", "640P", "720P", "768P", "832P", "928P", "1024P", "1080P", "1152P"];
export const h3AspectRatios = ["1:1", "2:3", "3:2", "3:4", "4:3", "9:16", "16:9", "21:9"];
// MP is the only editable quality value; P is derived for presentation.
export const h3QualityTiers = [
    { megapixels: 0.2, resolution: "544P" },
    { megapixels: 0.5, resolution: "832P" },
    { megapixels: 0.8, resolution: "1024P" },
    { megapixels: 1, resolution: "1152P" },
] as const;
export function h3ResolutionForMegapixels(mp: number): string {
    return (h3QualityTiers.find((tier) => mp <= tier.megapixels) || h3QualityTiers[h3QualityTiers.length - 1]).resolution;
}
export function normalizeH3Quality(input?: Partial<H3WorkflowInput>): H3WorkflowInput {
    const value = { ...defaultH3Workflow, ...input };
    // P is read only for legacy nodes without MP. MP always wins otherwise.
    const legacyTier = h3QualityTiers.find((tier) => tier.resolution === input?.resolution);
    const mp = input?.megapixels !== undefined ? input.megapixels
        : legacyTier ? legacyTier.megapixels
        : input?.resolution ? legacyH3Megapixels(value.resolution, value.aspectRatio)
        : defaultH3Workflow.megapixels!;
    return { ...value, megapixels: mp, resolution: h3ResolutionForMegapixels(mp) };
}
function legacyH3Megapixels(resolution: string, aspectRatio: string) {
    const [a, b] = aspectRatio.split(":").map(Number);
    return ((parseFloat(resolution) / 1.5) ** 2 * Math.max(a / b, b / a)) / 1048576;
}
export function h3ResolutionFromVideoQuality(value?: string | null) {
    const raw = String(value || "")
        .trim()
        .toLowerCase();
    const alias = raw === "low" ? "480" : ["auto", "medium", "high"].includes(raw) ? "720" : raw.replace(/p$/i, "");
    if (alias === "2k" || alias === "4k") return "1080P";
    const resolution = /^\d+$/.test(alias) ? alias + "P" : "";
    return h3Resolutions.includes(resolution) ? resolution : "720P";
}
export function h3AspectRatioFromVideoSize(value?: string | null) {
    const raw = String(value || "")
        .trim()
        .toLowerCase()
        .replace(/\s+/g, "");
    if (h3AspectRatios.includes(raw)) return raw;
    const match = raw.match(/^(\d+(?:\.\d+)?)[x×](\d+(?:\.\d+)?)$/);
    if (!match) return defaultH3Workflow.aspectRatio;
    const width = Number(match[1]);
    const height = Number(match[2]);
    if (!(width > 0 && height > 0)) return defaultH3Workflow.aspectRatio;
    const target = width / height;
    return h3AspectRatios.reduce((best, candidate) => {
        const [candidateWidth, candidateHeight] = candidate.split(":").map(Number);
        const [bestWidth, bestHeight] = best.split(":").map(Number);
        return Math.abs(Math.log(candidateWidth / candidateHeight / target)) < Math.abs(Math.log(bestWidth / bestHeight / target)) ? candidate : best;
    }, defaultH3Workflow.aspectRatio);
}

// Resolution is an approximate final short edge; megapixels is the authoritative stage-one area.
export function h3BaseMegapixels(value: H3WorkflowInput) {
    return normalizeH3Quality(value).megapixels!;
}
export function h3MediaError(images: number, videos: number, audios: number) {
    if (images > 9 || videos > 3 || audios > 3) return "优化版最多 9 图、3 视频、3 音频";
    return "";
}
export function h3VideoSettings(value: H3WorkflowInput, _number: number, _source?: { width?: number; height?: number; durationMs?: number } | null) {
    return { size: value.aspectRatio, videoSize: value.aspectRatio, vquality: h3ResolutionForMegapixels(h3BaseMegapixels(value)), videoSeconds: String(value.seconds) };
}
export function h3WorkflowNumber(ref?: WorkflowRef | null): number {
    if (ref?.scope !== "system" || ref.channelId !== "deployed-h3-comfy" || ref.kind !== "workflow") return 0;
    return ref.workflowId === "minimax_h3_optimized_api.json" ? 1 : 0;
}
export function h3ReferenceLimits(_ref?: WorkflowRef | null) {
    return { ...SEEDANCE_REFERENCE_LIMITS, images: 9, videos: 3, audios: 3, maxDurationMs: 15000, totalDurationMs: 45000 };
}
export function h3MaxSeconds(_resolution: string, megapixels?: number) {
    const mp = megapixels ?? 0.5; return mp <= 0.2 ? 40 : mp <= 0.5 ? 20 : mp <= 0.8 ? 14 : 10;
}
// Agent discovery, schemas and Skills share the UI's actual MP limits.
export const H3_AGENT_MAX_SECONDS = Math.max(...h3QualityTiers.map(tier => h3MaxSeconds(tier.resolution, tier.megapixels)));
export const H3_DURATION_DESCRIPTION = "生成总时长最小0.2秒；" + h3QualityTiers.map(tier => tier.megapixels + "MP最多" + h3MaxSeconds(tier.resolution, tier.megapixels) + "秒").join("，") + "。";
export function h3DurationCapabilities(input?: Partial<H3WorkflowInput>) {
    const value = normalizeH3Quality(input);
    const max = h3MaxSeconds(value.resolution, value.megapixels);
    return {
        min: 0.2, max, megapixels: value.megapixels, range: `0.2～${max} 秒，可用小数`,
        byMegapixels: h3QualityTiers.map(tier => ({ ...tier, min: 0.2, max: h3MaxSeconds(tier.resolution, tier.megapixels) })),
        referenceVideoMaxSeconds: h3ReferenceLimits().maxDurationMs / 1000,
    };
}
export function h3DurationError(value: H3WorkflowInput, _number: number, _role?: string) {
    const max = h3MaxSeconds(value.resolution, h3BaseMegapixels(value));
    return !Number.isFinite(value.seconds) || value.seconds < 0.2 || value.seconds > max ? `当前配置时长应为 0.2～${max} 秒` : "";
}
export function h3InputError(value: H3WorkflowInput, _number: number, sourceVideo: boolean, _audioCount: number, role?: string) {
    if (!h3Resolutions.includes(value.resolution) || !h3AspectRatios.includes(value.aspectRatio)) return "清晰度或画幅无效";
    if (value.mode === "digital_human") return "优化版不支持数字人驱动模式，请改为参考生成";
    if (sourceVideo) return "优化版不支持独立源视频精修，请作为参考视频添加";
    if (value.segments?.some((s) => s.prompt.trim())) return "旧分段配置需要手动合并到主提示词并设置总时长";
    const mp = h3BaseMegapixels(value);
    if (!Number.isFinite(mp) || mp < 0.1 || mp > 1) return "当前测试配置基础面积应为 0.1～1.0MP";
    return h3DurationError(value, 1, role);
}
