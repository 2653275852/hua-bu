"use client";
/**
 * 文件职责：编辑 H3 优化版工作流的清晰度、画幅和时长参数，并提示旧分段配置冲突。
 */

import { useState } from "react";
import { Button, InputNumber, Modal, Select, Typography } from "antd";
import { normalizeH3Quality, h3QualityTiers, h3WorkflowNumber, h3BaseMegapixels, h3AspectRatios, h3InputError, type H3WorkflowInput } from "@/lib/h3-workflow";
import { useConfigStore } from "@/stores/use-config-store";
import type { ReferenceVideo } from "@/types/media";
import type { WorkflowRef } from "@/lib/workflow-channel";
export type H3ReferenceMedia = { id: string; kind: "image" | "video" | "audio"; title: string; previewUrl?: string };
export function H3WorkflowPanel({
    sourceVideo,
    onSourceVideoChange,
    nodeConfig,
    defaultsOnly = false,
}: {
    sourceVideo: ReferenceVideo | null;
    onSourceVideoChange: (value: ReferenceVideo | null) => void;
    nodeConfig?: { ref: WorkflowRef; value?: H3WorkflowInput; onChange: (value: H3WorkflowInput) => void };
    referenceMedia?: H3ReferenceMedia[];
    defaultsOnly?: boolean;
}) {
    const [open, setOpen] = useState(false);
    const config = useConfigStore((s) => s.config);
    const updateConfig = useConfigStore((s) => s.updateConfig);
    const ref = nodeConfig?.ref ?? config.videoWorkflowRef;
    const saved = nodeConfig?.value ?? config.h3Workflow;
    const value = normalizeH3Quality(saved);
    const update = (patch: Partial<H3WorkflowInput>) => {
        const next = normalizeH3Quality({ ...value, ...patch });
        if (nodeConfig) nodeConfig.onChange(next);
        else updateConfig("h3Workflow", next);
    };
    if (!h3WorkflowNumber(ref)) return null;
    const mp = h3BaseMegapixels(value);
    const max = mp <= 0.2 ? 40 : mp <= 0.5 ? 20 : mp <= 0.8 ? 14 : 10;
    // This is a tier-based planning estimate for the UI, not a task-level runtime measurement.
    const estimate = Math.max(1, Math.ceil(value.seconds * (mp <= 0.2 ? 17 : mp <= 0.5 ? 46 : mp <= 0.8 ? 76 : 98) / 60));
    const error = h3InputError(value, 1, Boolean(sourceVideo), 0);
    return (
        <>
            <Button onClick={() => setOpen(true)}>{defaultsOnly ? "默认参数" : "优化版参数"}</Button>
            <Modal
                title="H3 · 多参考生视频（优化版）"
                open={open}
                onCancel={() => setOpen(false)}
                footer={
                    <Button type="primary" disabled={Boolean(error)} onClick={() => setOpen(false)}>
                        完成
                    </Button>
                }
            >
                <div className="grid gap-4" onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()}>
                    <label className="grid gap-1">
                        预计输出清晰度
                        <Select
                            aria-label="预计输出清晰度"
                            value={Number(mp.toFixed(3))}
                            onChange={(megapixels) => update({ megapixels, seconds: Math.min(value.seconds, megapixels <= 0.2 ? 40 : megapixels <= 0.5 ? 20 : megapixels <= 0.8 ? 14 : 10) })}
                            options={h3QualityTiers.map((tier) => ({ value: tier.megapixels, label: tier.resolution }))}
                        />
                    </label>
                    <label className="grid gap-1">
                        画幅比例
                        <Select aria-label="画幅比例" value={value.aspectRatio} onChange={(aspectRatio) => update({ aspectRatio })} options={h3AspectRatios.map((value) => ({ value, label: value }))} />
                    </label>
                    <label className="grid gap-1">
                        目标时长（秒） / 预计生成时长：约 {Math.max(1, Math.floor(estimate * 0.8))}-{Math.ceil(estimate * 1.2)} 分钟
                        <InputNumber aria-label="目标时长（秒）" min={0.2} max={max} step={0.1} value={value.seconds} onChange={(seconds) => update({ seconds: seconds ?? 5 })} />
                    </label>
                    {value.mode !== "reference" ? <Button onClick={() => update({ mode: "reference" })}>切换为参考生成</Button> : null}
                    {value.segments?.some((s) => s.prompt.trim()) ? (
                        <>
                            <Typography.Text type="warning">旧分段提示词：请先复制到主提示词，检查总时长后再清除旧配置。</Typography.Text>
                            <pre className="max-h-48 overflow-auto whitespace-pre-wrap">{value.segments.map((s) => `${s.seconds}秒：${s.prompt}`).join("\n")}</pre>
                            <Button onClick={() => update({ segments: [] })}>已复制，清除旧分段配置</Button>
                        </>
                    ) : null}
                    {sourceVideo ? <Button onClick={() => onSourceVideoChange(null)}>移除旧独立源视频（请重新作为参考添加）</Button> : null}
                    {error ? <Typography.Text type="danger">{error}</Typography.Text> : null}
                </div>
            </Modal>
        </>
    );
}
