/**
 * 文件职责：规范化成片合成配置，校验素材依赖并整理演唱音轨。
 */

import { CanvasNodeType, type CanvasNodeData } from "../types";

export type CompositionClip = { nodeId: string; start: number; end: number; volume: number };
export type CompositionAudio = CompositionClip & { offset: number; text?: string };
export type CompositionConfig = { clips: CompositionClip[]; audio: CompositionAudio[]; includeSingingAudio: boolean; aspectRatio: "16:9" | "9:16" | "1:1" | "4:3" | "3:4"; resolution: "720P" | "1080P"; burnSubtitles: boolean; subtitleSize: "small" | "standard" | "large" };
export const defaultComposition: CompositionConfig = { clips: [], audio: [], includeSingingAudio: true, aspectRatio: "16:9", resolution: "720P", burnSubtitles: true, subtitleSize: "standard" };
export const isVideoSource = (node: CanvasNodeData) => node.type === CanvasNodeType.Video || node.type === CanvasNodeType.Composition;

export function normalizeComposition(value: unknown): CompositionConfig {
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("合成配置必须是对象");
    const v = value as Record<string, unknown>;
    if (Object.keys(v).some((k) => !["clips", "audio", "includeSingingAudio", "aspectRatio", "resolution", "burnSubtitles", "subtitleSize"].includes(k))) throw new Error("合成配置包含不支持的字段");
    const read = (items: unknown, audio: boolean) => {
        if (!Array.isArray(items) || items.length > (audio ? 12 : 60)) throw new Error(audio ? "音轨最多 12 条" : "镜头最多 60 个");
        return items.map((item): CompositionAudio => {
            if (!item || typeof item !== "object" || Array.isArray(item)) throw new Error("镜头/音轨格式无效");
            const x = item as Record<string, unknown>;
            if (Object.keys(x).some((key) => !["nodeId", "start", "end", "volume", ...(audio ? ["offset", "text"] : [])].includes(key))) throw new Error("镜头/音轨包含不支持的字段");
            if (typeof x.nodeId !== "string" || !x.nodeId.trim()) throw new Error("缺少来源节点 ID");
            const num = (key: string, fallback: number, max: number) => {
                const n = x[key] ?? fallback;
                if (typeof n !== "number" || !Number.isFinite(n) || n < 0 || n > max) throw new Error(key + " 超出允许范围");
                return n;
            };
            const start = num("start", 0, 1800), end = num("end", 0, 1800);
            if (end > 0 && end <= start) throw new Error("裁剪终点必须大于起点；0 表示素材结尾");
            if (audio && x.text !== undefined && (typeof x.text !== "string" || x.text.length > 5000)) throw new Error("音轨唱词最多5000字");
            return { nodeId: x.nodeId.trim(), start, end, volume: num("volume", 1, 2), offset: audio ? num("offset", 0, 1800) : 0, ...(audio && typeof x.text === "string" && x.text ? { text: x.text } : {}) };
        });
    };
    const aspectRatio = v.aspectRatio ?? "16:9", resolution = v.resolution ?? "720P";
    if (!["16:9", "9:16", "1:1", "4:3", "3:4"].includes(String(aspectRatio)) || !["720P", "1080P"].includes(String(resolution))) throw new Error("画幅或分辨率无效");
    if (v.burnSubtitles !== undefined && typeof v.burnSubtitles !== "boolean") throw new Error("字幕开关格式无效");
    if (v.includeSingingAudio !== undefined && typeof v.includeSingingAudio !== "boolean") throw new Error("演唱音轨开关格式无效");
    const subtitleSize = v.subtitleSize ?? "standard";
    if (!["small", "standard", "large"].includes(String(subtitleSize))) throw new Error("字幕大小无效");
    return { clips: read(v.clips ?? [], false).map(({ offset: _offset, ...clip }) => clip), audio: read(v.audio ?? [], true), includeSingingAudio: v.includeSingingAudio ?? true, aspectRatio: aspectRatio as CompositionConfig["aspectRatio"], resolution: resolution as CompositionConfig["resolution"], burnSubtitles: v.burnSubtitles ?? true, subtitleSize: subtitleSize as CompositionConfig["subtitleSize"] };
}

export function compositionSourceIds(config: CompositionConfig) { return [...new Set([...config.clips, ...config.audio].map((c) => c.nodeId))]; }

function videoDurationSeconds(node: CanvasNodeData, clip: CompositionClip) {
    const metadata = node.metadata;
    let seconds = (metadata?.mediaDurationMs || 0) / 1000;
    if (!seconds && metadata?.compositionDurationSeconds) seconds = metadata.compositionDurationSeconds;
    if (!seconds && metadata?.seconds) seconds = Number.parseFloat(metadata.seconds) || 0;
    if (!seconds && metadata?.videoGenerationSnapshot) {
        try {
            const snapshot = JSON.parse(metadata.videoGenerationSnapshot) as { h3?: { seconds?: number | string }; seconds?: number | string };
            seconds = Number(snapshot.h3?.seconds ?? snapshot.seconds) || 0;
        } catch {
            seconds = 0;
        }
    }
    const end = clip.end > 0 ? clip.end : seconds;
    return Math.max(0, end - clip.start);
}

export function prepareSingingComposition(value: CompositionConfig, nodes: CanvasNodeData[]): CompositionConfig {
    const config = normalizeComposition(value);
    const byId = new Map<string, CanvasNodeData>(nodes.map((node) => [node.id, node] as const));
    const singingRefs = new Set<string>();
    const referenceUsage = new Map<string, number>();
    const referenceLyrics = new Map<string, string[]>();
    for (const clip of config.clips) {
        const video = byId.get(clip.nodeId);
        if (video?.metadata?.videoDialogue?.mode !== "singing") continue;
        const clipReferences = new Set(video.metadata.videoDialogue.speakers.map((speaker) => speaker.audioNodeId).filter((id): id is string => Boolean(id)));
        for (const id of clipReferences) {
            singingRefs.add(id);
            referenceUsage.set(id, (referenceUsage.get(id) || 0) + 1);
            const lyrics = video.metadata.spokenText || video.metadata.videoDialogue.lines.map((line) => line.text).join("\n");
            if (lyrics.trim()) referenceLyrics.set(id, [...(referenceLyrics.get(id) || []), lyrics.trim()]);
        }
    }
    // Reference singing audio is a separate source track; when disabled, remove it instead of leaving it mixed with generated video audio.
    if (!config.includeSingingAudio) {
        return {
            ...config,
            audio: config.audio.filter((track) => !singingRefs.has(track.nodeId)),
        };
    }

    const audio = config.audio.map((track) => {
        if (track.text || !referenceLyrics.has(track.nodeId)) return track;
        const text = [...new Set(referenceLyrics.get(track.nodeId))].join("\n");
        return text ? { ...track, text } : track;
    });
    const seen = new Set(audio.map((track) => track.nodeId));
    let offset = 0;
    const clips = config.clips.map((clip) => {
        const video = byId.get(clip.nodeId);
        const singing = video?.metadata?.videoDialogue?.mode === "singing";
        if (singing) {
            for (const speaker of video.metadata!.videoDialogue!.speakers) {
                const reference = speaker.audioNodeId ? byId.get(speaker.audioNodeId) : undefined;
                if (!reference || reference.type !== CanvasNodeType.Audio || seen.has(reference.id)) continue;
                // A song referenced by several shots stays one continuous soundtrack instead of being duplicated per clip.
                const sharedSong = (referenceUsage.get(reference.id) || 0) > 1;
                const referenceDuration = (reference.metadata?.mediaDurationMs || 0) / 1000;
                const clipDuration = videoDurationSeconds(video, clip);
                const excerptEnd = clipDuration > 0 ? clip.start + clipDuration : referenceDuration;
                const end = sharedSong ? 0 : clip.end || (referenceDuration > clip.start ? Math.min(referenceDuration, excerptEnd) : 0);
                const text = [...new Set(referenceLyrics.get(reference.id) || [])].join("\n");
                audio.push({ nodeId: reference.id, start: sharedSong ? 0 : clip.start, end, offset: sharedSong ? 0 : offset, volume: 1, ...(text ? { text } : {}) });
                seen.add(reference.id);
            }
        }
        // The reference track carries the intended singing, so mute the generated clip audio to prevent duplicate vocals.
        const prepared = singing && video.metadata!.videoDialogue!.speakers.some((speaker) => speaker.audioNodeId && seen.has(speaker.audioNodeId))
            ? { ...clip, volume: 0 }
            : clip;
        if (video) offset += videoDurationSeconds(video, clip);
        return prepared;
    });

    if (audio.length > 12) throw new Error("演唱原唱/伴奏音轨超过12条；请合并参考音频片段后再合成");
    return { ...config, clips, audio };
}

export function validateCompositionSources(config: CompositionConfig, nodes: CanvasNodeData[], targetId: string, ready = false) {
    const get = (id: string) => {
        const source = nodes.find((n) => n.id === id);
        if (!source || id === targetId) throw new Error("合成来源节点不存在或引用了自身：" + id);
        if (ready && (source.metadata?.status !== "success" || !source.metadata?.storageKey?.startsWith("server:") || !/^https?:\/\//i.test(source.metadata?.content || ""))) throw new Error("素材「" + source.title + "」需要先生成或上传，并保存为对象存储 HTTP/HTTPS 链接");
        return source;
    };
    const durationSeconds = (node: CanvasNodeData) => (node.metadata?.mediaDurationMs || (node.type === CanvasNodeType.Composition ? (node.metadata?.compositionDurationSeconds || 0) * 1000 : 0)) / 1000;
    const validateTrim = (node: CanvasNodeData, start: number, end: number) => {
        if (!ready) return;
        const duration = durationSeconds(node);
        if (duration <= 0) throw new Error("素材「" + node.title + "」尚未读取真实播放时长，不能提交合成");
        if (start >= duration || (end > 0 && end > duration + 0.1)) throw new Error("素材「" + node.title + "」的裁剪区间超出真实时长 " + duration.toFixed(3) + " 秒");
    };
    for (const c of config.clips) { const node = get(c.nodeId); if (!isVideoSource(node)) throw new Error("镜头来源必须是视频或已合成成片"); validateTrim(node, c.start, c.end); }
    for (const a of config.audio) { const node = get(a.nodeId); if (node.type !== CanvasNodeType.Audio) throw new Error("音轨来源必须是音频节点"); validateTrim(node, a.start, a.end); }
    // Composition dependencies must remain acyclic, including nested compositions.
    const visit = (id: string, path: Set<string>) => {
        if (id === targetId || path.has(id)) throw new Error("合成依赖不能形成循环");
        const source = nodes.find((n) => n.id === id);
        if (source?.type === CanvasNodeType.Composition && source.metadata?.composition) for (const child of compositionSourceIds(source.metadata.composition)) visit(child, new Set([...path, id]));
    };
    for (const id of compositionSourceIds(config)) visit(id, new Set());
}
