"use client";

/**
 * 文件职责：为单个语音模型声明可用模式、音色、格式、语速和台词长度能力。
 */

import { App, Checkbox, Flex, Input, InputNumber, Modal, Select, Space, Switch, Typography } from "antd";
import { useState } from "react";
import type { SpeechModelConfig } from "@/lib/speech-model";

export function SpeechModelEditor({ model, value, onSave, onClose }: { model: string; value?: SpeechModelConfig; onSave: (value?: SpeechModelConfig) => void; onClose: () => void }) {
    const { message } = App.useApp();
    const [enabled, setEnabled] = useState(Boolean(value));
    const [draft, setDraft] = useState<SpeechModelConfig>(() => value || { mode: "preset", voices: [], defaultVoice: "", formats: ["wav", "mp3"], defaultFormat: "wav", instructions: true, maxInputCharacters: 1000 });
    const [voices, setVoices] = useState(() => (value?.voices || []).map((voice) => `${voice.id}|${voice.label || voice.id}`).join("\n"));
    const voiceOptions = voices
        .split("\n")
        .map((line) => line.split("|")[0].trim())
        .filter(Boolean);
    const patch = (value: Partial<SpeechModelConfig>) => setDraft((current) => ({ ...current, ...value }));
    const save = () => {
        if (!enabled) {
            onSave(undefined);
            onClose();
            return;
        }
        const items = voices
            .split("\n")
            .map((line) => {
                const [id, ...label] = line.split("|");
                return { id: id.trim(), label: label.join("|").trim() || id.trim() };
            })
            .filter((voice) => voice.id);
        if (new Set(items.map((item) => item.id)).size !== items.length) {
            message.error("音色 ID 不能重复");
            return;
        }
        if (draft.mode === "preset" && !items.some((voice) => voice.id === draft.defaultVoice)) {
            message.error("请填写音色列表并选择默认音色");
            return;
        }
        if (!draft.formats.includes(draft.defaultFormat)) {
            message.error("请选择有效默认格式");
            return;
        }
        if (draft.speed && (draft.speed.min <= 0 || draft.speed.max < draft.speed.min || draft.speed.default < draft.speed.min || draft.speed.default > draft.speed.max)) {
            message.error("请检查语速范围和默认值");
            return;
        }
        onSave({ ...draft, voices: draft.mode === "preset" ? items : undefined, defaultVoice: draft.mode === "preset" ? draft.defaultVoice : undefined, instructions: draft.mode === "design" || draft.instructions });
        onClose();
    };
    return (
        <Modal open title="音频能力配置" width={600} onCancel={onClose} onOk={save} okText="应用到模型">
            <Space orientation="vertical" size={18} className="w-full">
                <Typography.Text type="secondary" style={{ wordBreak: "break-all" }}>
                    {model} · 参数必须符合实际服务能力，自定传参负责特殊字段映射。
                </Typography.Text>
                <Flex justify="space-between" align="center">
                    <span>按配置显示音频参数</span>
                    <Switch checked={enabled} onChange={setEnabled} />
                </Flex>
                <Typography.Text type="secondary">关闭后恢复系统默认音频能力（如有）或原协议行为。</Typography.Text>
                {enabled && (
                    <>
                        <label className="grid gap-2">
                            <span>声音来源</span>
                            <Select
                                aria-label="声音来源"
                                value={draft.mode}
                                options={[
                                    { value: "preset", label: "预置音色＋可选声音描述（无需参考音频）" },
                                    { value: "design", label: "声音描述设计（无需参考音频，模型需支持）" },
                                    { value: "reference", label: "参考音频克隆" },
                                ]}
                                onChange={(mode) => patch({ mode, ...(mode === "design" ? { instructions: true } : {}) })}
                            />
                        </label>
                        {draft.mode === "preset" && (
                            <>
                                <label className="grid gap-2">
                                    <span>音色列表</span>
                                    <Input.TextArea rows={5} aria-label="音色列表" value={voices} placeholder={"每行一个音色：实际 ID|显示名称\n例如 vivian|Vivian 女声"} onChange={(event) => setVoices(event.target.value)} />
                                    <Typography.Text type="secondary">填写服务实际支持的 ID，不能把显示名称当作调用 ID。</Typography.Text>
                                </label>
                                <label className="grid gap-2">
                                    <span>默认音色</span>
                                    <Select aria-label="默认音色" value={draft.defaultVoice || undefined} options={voiceOptions.map((id) => ({ value: id, label: id }))} onChange={(defaultVoice) => patch({ defaultVoice })} />
                                </label>
                            </>
                        )}
                        <Checkbox checked={draft.instructions} disabled={draft.mode === "design"} onChange={(event) => patch({ instructions: event.target.checked })}>
                            支持声音描述 / 表演指令（instructions）
                        </Checkbox>
                        <div className="grid gap-2">
                            <span>可播放输出格式</span>
                            <Checkbox.Group
                                options={["wav", "mp3", "flac", "opus", "aac"].map((format) => ({ label: format.toUpperCase(), value: format }))}
                                value={draft.formats}
                                onChange={(formats) => patch({ formats, defaultFormat: formats.includes(draft.defaultFormat) ? draft.defaultFormat : formats[0] || "" })}
                            />
                        </div>
                        <label className="grid gap-2">
                            <span>默认格式</span>
                            <Select aria-label="默认音频格式" value={draft.defaultFormat} options={draft.formats.map((format) => ({ value: format, label: format.toUpperCase() }))} onChange={(defaultFormat) => patch({ defaultFormat })} />
                        </label>
                        <Checkbox checked={Boolean(draft.speed)} onChange={(event) => patch({ speed: event.target.checked ? { min: 0.5, max: 2, default: 1 } : undefined })}>
                            支持语速参数（speed）
                        </Checkbox>
                        {draft.speed && (
                            <div className="grid grid-cols-3 gap-3">
                                {(["min", "max", "default"] as const).map((key, index) => (
                                    <label key={key} className="grid gap-2">
                                        <span>{["最低倍速", "最高倍速", "默认倍速"][index]}</span>
                                        <InputNumber
                                            aria-label={["最低倍速", "最高倍速", "默认倍速"][index]}
                                            className="!w-full"
                                            min={0.05}
                                            step={0.05}
                                            value={draft.speed![key]}
                                            onChange={(value) => patch({ speed: { ...draft.speed!, [key]: value ?? 1 } })}
                                        />
                                    </label>
                                ))}
                            </div>
                        )}
                        <label className="grid gap-2">
                            <span>台词字数上限（0 表示不额外限制）</span>
                            <InputNumber min={0} precision={0} className="!w-full" value={draft.maxInputCharacters || 0} onChange={(value) => patch({ maxInputCharacters: value || 0 })} />
                        </label>
                        <Typography.Text type="secondary">这里只定义参数，不会把不支持声音设计的模型变成声音设计模型。应用后还需确认模型管理并保存渠道。</Typography.Text>
                    </>
                )}
            </Space>
        </Modal>
    );
}
