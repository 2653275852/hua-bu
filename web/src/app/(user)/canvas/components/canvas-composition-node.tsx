"use client";

/** 展示并编辑成片合成节点的镜头顺序、音轨、字幕与输出设置。 */

import { generationErrorMessage } from "@/lib/generation-error";


import { useState } from "react";
import { App, Button, InputNumber, Modal, Select, Switch } from "antd";
import { ArrowDown, ArrowUp, Film, GripVertical, Trash2 } from "lucide-react";
import { canvasThemes } from "@/lib/canvas-theme";
import { useThemeStore } from "@/stores/use-theme-store";
import { CanvasNodeType, type CanvasNodeData } from "../types";
import { defaultComposition, isVideoSource, type CompositionConfig } from "../utils/canvas-composition";

export function CanvasCompositionNode({
    node,
    nodes,
    connectedNodeIds,
    onChange,
    onSubmit,
    onCancel,
}: {
    node: CanvasNodeData;
    nodes: CanvasNodeData[];
    connectedNodeIds: string[];
    onChange: (config: CompositionConfig) => void;
    onSubmit: () => Promise<unknown>;
    onCancel: () => Promise<unknown>;
}) {
    const theme = canvasThemes[useThemeStore((s) => s.theme)],
        { message } = App.useApp();
    const [open, setOpen] = useState(false),
        [dragIndex, setDragIndex] = useState<number | null>(null);
    const config = { ...defaultComposition, ...node.metadata?.composition };
    const busy = node.metadata?.status === "loading" || node.metadata?.status === "stopping";
    const videos = nodes.filter((n) => n.id !== node.id && isVideoSource(n));
    const audios = nodes.filter((n) => n.type === CanvasNodeType.Audio);
    const singingReferences = new Set(nodes.flatMap((video) => video.metadata?.videoDialogue?.mode === "singing" ? video.metadata.videoDialogue.speakers.map((speaker) => speaker.audioNodeId).filter((id): id is string => Boolean(id)) : []));
    const options = (list: CanvasNodeData[]) => list.map((n) => ({ value: n.id, label: n.title + (singingReferences.has(n.id) ? "（原唱/伴奏）" : n.metadata?.audioPurpose === "generation_reference" ? "（生成参考）" : "") + (n.metadata?.status === "success" ? "" : "（未就绪）") }));
    const hasSingingClips = config.clips.some((clip) => nodes.find((item) => item.id === clip.nodeId)?.metadata?.videoDialogue?.mode === "singing");
    const run = (fn: () => Promise<unknown>) => {
        void fn().catch((e) => message.error(e instanceof Error ? e.message : "合成操作失败"));
    };
    const reorder = (from: number, to: number) => {
        if (from < 0 || to < 0 || from >= config.clips.length || to >= config.clips.length || busy) return;
        const clips = [...config.clips],
            [clip] = clips.splice(from, 1);
        clips.splice(to, 0, clip);
        onChange({ ...config, clips });
    };
    const addConnected = () => {
        // “加入已连接素材”只处理该合成节点的直接来源，不自动收集画布中的其他媒体。
        const clips = videos.filter((n) => connectedNodeIds.includes(n.id) && !config.clips.some((c) => c.nodeId === n.id)).map((n) => ({ nodeId: n.id, start: 0, end: 0, volume: 1 }));
        const audio = audios.filter((n) => connectedNodeIds.includes(n.id) && !config.audio.some((a) => a.nodeId === n.id)).map((n) => ({ nodeId: n.id, start: 0, end: 0, offset: 0, volume: 1 }));
        if (!clips.length && !audio.length) {
            message.info("请先连接视频/音频节点，或在下方直接选择");
            return;
        }
        onChange({ ...config, clips: [...config.clips, ...clips], audio: [...config.audio, ...audio] });
    };
    const rowStyle = { borderColor: theme.node.border };
    const stopInteractiveEvent = (event: { target: EventTarget; stopPropagation: () => void }) => {
        // 输入、播放和选择控件不应把鼠标/触摸手势传给画布节点拖拽。
        const target = event.target;
        if (target instanceof Element && target.closest("button, a, input, textarea, select, video, [role='button'], .ant-select, .ant-switch, .ant-input-number")) event.stopPropagation();
    };
    return (
        <div className="flex h-full cursor-grab flex-col gap-3 overflow-hidden p-4 active:cursor-grabbing" style={{ color: theme.node.text }} onMouseDown={stopInteractiveEvent} onPointerDown={stopInteractiveEvent} onWheel={(e) => e.stopPropagation()}>
            <div className="flex items-center gap-2 text-sm">
                <Film className="size-4" />
                <strong>成片合成</strong>
                <span className="ml-auto text-xs opacity-60">
                    {config.clips.length} 镜头 · {config.audio.length} 音轨
                </span>
            </div>
            {node.metadata?.content ? (
                <video className="min-h-0 flex-1 rounded object-contain" controls preload="metadata" src={node.metadata.content} />
            ) : (
                <div className="flex min-h-0 flex-1 items-center justify-center text-center text-xs opacity-60">
                    排列视频镜头，加入对白、旁白或音乐
                    <br />
                    合成后自动保存到对象存储
                </div>
            )}
            <div className="text-xs" role="status">
                {busy
                    ? (node.metadata?.compositionStage || "合成中") + " · " + (node.metadata?.progress || 0) + "%"
                    : node.metadata?.status === "error"
                      ? generationErrorMessage(node.metadata.errorDetails)
                      : node.metadata?.status === "stopped"
                        ? "合成已取消"
                        : node.metadata?.content
                          ? "成片已归档；节点信息随画布自动保存"
                          : "镜头按列表顺序拼接"}
            </div>
            <div className="flex flex-wrap gap-2">
                <Button size="small" onClick={() => setOpen(true)}>
                    排列镜头 / 音轨
                </Button>
                <Button size="small" type="primary" disabled={busy || !config.clips.length} onClick={() => run(onSubmit)}>
                    {node.metadata?.content ? "重新合成" : "开始合成"}
                </Button>
                {busy ? (
                    <Button size="small" disabled={!node.metadata?.compositionTaskId} onClick={() => run(onCancel)}>
                        取消
                    </Button>
                ) : null}
                {node.metadata?.content ? (
                    <a className="text-xs underline" href={node.metadata.content} target="_blank" rel="noreferrer">
                        打开 / 下载成片
                    </a>
                ) : null}
            </div>
            <Modal
                title="成片合成 · 镜头与音轨"
                open={open}
                width={820}
                onCancel={() => setOpen(false)}
                footer={
                    <div className="flex items-center justify-between gap-2">
                        <span className="text-xs opacity-60">配置随画布自动保存，本机草稿同时保留</span>
                        <Button type="primary" disabled={busy || !config.clips.length} onClick={() => run(onSubmit)}>
                            提交合成
                        </Button>
                    </div>
                }
                destroyOnHidden
            >
                <div className="max-h-[65vh] space-y-5 overflow-y-auto pr-1" onWheel={(e) => e.stopPropagation()}>
                    <div className="flex flex-wrap items-center gap-3">
                        <span>输出画幅</span>
                        <Select disabled={busy} value={config.aspectRatio} options={["16:9", "9:16", "1:1", "4:3", "3:4"].map((value) => ({ value, label: value }))} onChange={(aspectRatio) => onChange({ ...config, aspectRatio })} />
                        <Select disabled={busy} value={config.resolution} options={["720P", "1080P"].map((value) => ({ value, label: value }))} onChange={(resolution) => onChange({ ...config, resolution })} />
                        <label className="flex items-center gap-2 text-xs">
                            <Switch size="small" disabled={busy} checked={config.burnSubtitles} onChange={(burnSubtitles) => onChange({ ...config, burnSubtitles })} />
                            自动字幕
                        </label>
                        {config.burnSubtitles ? (
                            <label className="flex items-center gap-2 text-xs">
                                字幕大小
                                <Select
                                    size="small"
                                    className="w-24"
                                    disabled={busy}
                                    value={config.subtitleSize}
                                    options={[
                                        { value: "small", label: "小" },
                                        { value: "standard", label: "标准" },
                                        { value: "large", label: "大" },
                                    ]}
                                    onChange={(subtitleSize) => onChange({ ...config, subtitleSize })}
                                />
                            </label>
                        ) : null}
                        {hasSingingClips ? (
                            <label className="flex items-center gap-2 text-xs">
                                <Switch size="small" disabled={busy} checked={config.includeSingingAudio} onChange={(includeSingingAudio) => onChange({ ...config, includeSingingAudio, clips: config.clips.map((clip) => nodes.find((node) => node.id === clip.nodeId)?.metadata?.videoDialogue?.mode === "singing" ? { ...clip, volume: includeSingingAudio ? 0 : 1 } : clip) })} />
                                保留原唱与伴奏
                            </label>
                        ) : null}
                        <Button disabled={busy} size="small" onClick={addConnected}>
                            加入已连接素材
                        </Button>
                    </div>
                    <section className="space-y-2">
                        <h3 className="font-medium">镜头顺序</h3>
                        <p className="text-xs opacity-60">拖动或使用箭头排序；裁剪单位为秒，结束 0 表示素材结尾；原声音量 0 可静音。不同画幅保留完整画面并补边。</p>
                        {config.clips.map((clip, i) => (
                            <div
                                key={i}
                                draggable={!busy}
                                onDragStart={(e) => {
                                    setDragIndex(i);
                                    e.dataTransfer.effectAllowed = "move";
                                    e.dataTransfer.setData("text/plain", String(i));
                                }}
                                onDragOver={(e) => e.preventDefault()}
                                onDrop={(e) => {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    if (dragIndex !== null) reorder(dragIndex, i);
                                    setDragIndex(null);
                                }}
                                onDragEnd={() => setDragIndex(null)}
                                className="space-y-2 rounded border p-3"
                                style={rowStyle}
                            >
                                <div className="flex flex-wrap items-center gap-2">
                                    <GripVertical className="size-4 opacity-50" />
                                    <span>{i + 1}.</span>
                                    <Select
                                        className="min-w-44 flex-1"
                                        disabled={busy}
                                        showSearch
                                        optionFilterProp="label"
                                        value={clip.nodeId}
                                        options={options(videos)}
                                        onChange={(nodeId) => onChange({ ...config, clips: config.clips.map((c, x) => (x === i ? { ...c, nodeId } : c)) })}
                                    />
                                    <Button size="small" aria-label="镜头上移" disabled={busy || i === 0} icon={<ArrowUp className="size-3" />} onClick={() => reorder(i, i - 1)} />
                                    <Button size="small" aria-label="镜头下移" disabled={busy || i === config.clips.length - 1} icon={<ArrowDown className="size-3" />} onClick={() => reorder(i, i + 1)} />
                                    <Button size="small" aria-label="移除镜头" disabled={busy} icon={<Trash2 className="size-3" />} onClick={() => onChange({ ...config, clips: config.clips.filter((_, x) => x !== i) })} />
                                </div>
                                <div className="flex flex-wrap gap-3">
                                    {(["start", "end", "volume"] as const).map((key) => (
                                        <label key={key} className="flex items-center gap-1 text-xs">
                                            {{ start: "开始", end: "结束", volume: "原声音量" }[key]}
                                            <InputNumber
                                                size="small"
                                                disabled={busy}
                                                min={0}
                                                max={key === "volume" ? 2 : 1800}
                                                step={0.1}
                                                value={clip[key]}
                                                onChange={(value) => onChange({ ...config, clips: config.clips.map((c, x) => (x === i ? { ...c, [key]: value ?? 0 } : c)) })}
                                            />
                                        </label>
                                    ))}
                                </div>
                            </div>
                        ))}
                        <Select
                            disabled={busy || config.clips.length >= 60}
                            className="w-full"
                            placeholder="＋ 选择视频加入镜头列表"
                            value={null}
                            showSearch
                            optionFilterProp="label"
                            options={options(videos)}
                            onChange={(nodeId: string) => onChange({ ...config, clips: [...config.clips, { nodeId, start: 0, end: 0, volume: 1 }] })}
                        />
                    </section>
                    <section className="space-y-2">
                        <h3 className="font-medium">对白 / 旁白 / 音乐</h3>
                        <p className="text-xs opacity-60">设置音频在成片中的起始位置；开启自动字幕后，有朗读原文的音频会用 WhisperX 对齐并烧录字幕，音乐自动跳过。</p>
                        {config.audio.map((audio, i) => (
                            <div key={i} className="space-y-2 rounded border p-3" style={rowStyle}>
                                <div className="flex gap-2">
                                    <Select
                                        className="min-w-0 flex-1"
                                        disabled={busy}
                                        value={audio.nodeId}
                                        options={options(audios)}
                                        showSearch
                                        optionFilterProp="label"
                                        onChange={(nodeId) => onChange({ ...config, audio: config.audio.map((a, x) => (x === i ? { ...a, nodeId } : a)) })}
                                    />
                                    <Button size="small" aria-label="移除音轨" title={config.includeSingingAudio && nodes.some((video) => video.metadata?.videoDialogue?.mode === "singing" && video.metadata.videoDialogue.speakers.some((speaker) => speaker.audioNodeId === audio.nodeId)) ? "关闭“保留原唱与伴奏”后切换声音来源" : undefined} disabled={busy || (config.includeSingingAudio && nodes.some((video) => video.metadata?.videoDialogue?.mode === "singing" && video.metadata.videoDialogue.speakers.some((speaker) => speaker.audioNodeId === audio.nodeId)))} icon={<Trash2 className="size-3" />} onClick={() => onChange({ ...config, audio: config.audio.filter((_, x) => x !== i) })} />
                                </div>
                                <div className="flex flex-wrap gap-3">
                                    {(["offset", "start", "end", "volume"] as const).map((key) => (
                                        <label key={key} className="flex items-center gap-1 text-xs">
                                            {{ offset: "成片起始秒", start: "素材开始", end: "素材结束", volume: "音量" }[key]}
                                            <InputNumber
                                                size="small"
                                                disabled={busy}
                                                min={0}
                                                max={key === "volume" ? 2 : 1800}
                                                step={0.1}
                                                value={audio[key]}
                                                onChange={(value) => onChange({ ...config, audio: config.audio.map((a, x) => (x === i ? { ...a, [key]: value ?? 0 } : a)) })}
                                            />
                                        </label>
                                    ))}
                                </div>
                            </div>
                        ))}
                        <Select
                            disabled={busy || config.audio.length >= 12}
                            className="w-full"
                            placeholder="＋ 选择音频加入音轨"
                            value={null}
                            showSearch
                            optionFilterProp="label"
                            options={options(audios)}
                            onChange={(nodeId: string) => onChange({ ...config, audio: [...config.audio, { nodeId, start: 0, end: 0, offset: 0, volume: 1 }] })}
                        />
                    </section>
                    {node.metadata?.errorDetails ? (
                        <p role="alert" className="text-xs text-red-500">
                            {generationErrorMessage(node.metadata.errorDetails)}
                        </p>
                    ) : null}
                </div>
            </Modal>
        </div>
    );
}
