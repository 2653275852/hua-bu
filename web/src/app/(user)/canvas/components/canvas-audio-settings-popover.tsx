"use client";

/** 为画布节点提供音频模型参数、参考音色选择/上传及当前设置摘要。 */

import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { Settings2, Upload } from "lucide-react";
import { Button } from "antd";
import { speechModelForConfig, speechValues } from "@/lib/speech-model";
import { isEdgeTtsModel, edgeTtsVoiceLabel } from "@/lib/edge-tts";

import { AudioSettingsPanel, type AudioSettingKey } from "@/components/audio-settings-panel";
import { isAutoDLConfig } from "@/lib/autodl";
import { audioFormatLabel, audioSpeedLabel, audioVoiceLabel, glmTtsVoiceLabel, isGlmTtsModel, normalizeGlmTtsFormat, normalizeGlmTtsSpeed } from "@/lib/audio-generation";
import { canvasThemes } from "@/lib/canvas-theme";
import { isGrok2APITtsConfig, normalizeGrokTtsFormat, normalizeGrokTtsLanguage, normalizeGrokTtsSpeed } from "@/lib/grok-tts";
import { isMimoPresetTtsModel, isMimoTtsModel, isMimoVoiceCloneModel, isMimoVoiceDesignModel, mimoTtsVoiceLabel, normalizeMimoTtsFormat } from "@/lib/mimo-tts";
import { isGeminiConfig, isGeminiTtsModel } from "@/lib/gemini";
import { isIndexTTS2Config } from "@/lib/indextts2";
import { normalizeGeminiTtsVoice } from "@/lib/gemini-tts";
import { useThemeStore } from "@/stores/use-theme-store";
import type { AiConfig } from "@/stores/use-config-store";
import { ResourceSinglePicker, type CanvasVideoResourceOption } from "./canvas-video-settings-popover";
import type { CanvasNodeMetadata } from "../types";

export type CanvasAudioSettingKey = AudioSettingKey;

type CanvasAudioSettingsPopoverProps = {
    config: AiConfig;
    onConfigChange: (key: CanvasAudioSettingKey, value: string) => void;
    resourceOptions?: CanvasVideoResourceOption[];
    metadata?: CanvasNodeMetadata;
    onMetadataChange?: (patch: Partial<CanvasNodeMetadata>) => void;
    onUploadReferenceAudio?: (file: File) => Promise<void>;
    buttonClassName?: string;
    placement?: "topLeft" | "top" | "topRight" | "bottomLeft" | "bottom" | "bottomRight";
};

export function CanvasAudioSettingsPopover({ config, onConfigChange, resourceOptions = [], metadata, onMetadataChange, onUploadReferenceAudio, buttonClassName, placement = "topLeft" }: CanvasAudioSettingsPopoverProps) {
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const buttonRef = useRef<HTMLSpanElement>(null);
    const panelRef = useRef<HTMLDivElement>(null);
    const [open, setOpen] = useState(false);
    const [buttonRect, setButtonRect] = useState<DOMRect | null>(null);

    useEffect(() => {
        if (!open) return;
        const syncPosition = () => setButtonRect(buttonRef.current?.getBoundingClientRect() || null);
        const closeOnOutsidePointer = (event: PointerEvent) => {
            const target = event.target;
            if (!(target instanceof Node)) return;
            if (target instanceof Element && target.closest(".canvas-audio-voice-dropdown")) return;
            if (buttonRef.current?.contains(target) || panelRef.current?.contains(target)) return;
            setOpen(false);
        };

        syncPosition();
        window.addEventListener("resize", syncPosition);
        window.addEventListener("scroll", syncPosition, true);
        window.addEventListener("pointerdown", closeOnOutsidePointer, true);
        return () => {
            window.removeEventListener("resize", syncPosition);
            window.removeEventListener("scroll", syncPosition, true);
            window.removeEventListener("pointerdown", closeOnOutsidePointer, true);
        };
    }, [open]);

    const audioOptions = useMemo(() => resourceOptions.filter((item) => item.kind === "audio"), [resourceOptions]);
    const cloneAudioNodeId = validCloneAudioNodeId(speechModelForConfig(config)?.mode === "reference" || isAutoDLConfig(config) || isIndexTTS2Config(config, config.model || config.audioModel || "") ? metadata?.referenceAudioNodeId : metadata?.mimoVoiceCloneAudioNodeId, audioOptions);
    const panel = open && buttonRect ? <AudioSettingsPortal buttonRect={buttonRect} panelRef={panelRef} placement={placement} theme={theme} config={config} onConfigChange={onConfigChange} audioOptions={audioOptions} cloneAudioNodeId={cloneAudioNodeId} onMetadataChange={onMetadataChange} onUploadReferenceAudio={onUploadReferenceAudio} /> : null;

    return (
        <>
            <span ref={buttonRef} className="inline-flex min-w-0">
                <Button size="small" type="text" className={buttonClassName || "!h-8 !max-w-[170px] !justify-start !rounded-full !px-2.5"} style={{ background: theme.node.fill, color: theme.node.text }} icon={<Settings2 className="size-3.5" />} onClick={() => setOpen((current) => !current)}>
                    <span className="truncate">{audioSettingsSummary(config, cloneAudioNodeId, audioOptions)}</span>
                </Button>
            </span>
            {panel}
        </>
    );
}

function AudioSettingsPortal({ buttonRect, panelRef, placement, theme, config, onConfigChange, audioOptions, cloneAudioNodeId, onMetadataChange, onUploadReferenceAudio }: { buttonRect: DOMRect; panelRef: RefObject<HTMLDivElement | null>; placement: CanvasAudioSettingsPopoverProps["placement"]; theme: (typeof canvasThemes)[keyof typeof canvasThemes]; config: AiConfig; onConfigChange: CanvasAudioSettingsPopoverProps["onConfigChange"]; audioOptions: CanvasVideoResourceOption[]; cloneAudioNodeId: string; onMetadataChange?: CanvasAudioSettingsPopoverProps["onMetadataChange"]; onUploadReferenceAudio?: CanvasAudioSettingsPopoverProps["onUploadReferenceAudio"] }) {
    const inputRef = useRef<HTMLInputElement>(null);
    const [uploading, setUploading] = useState(false);
    const width = Math.min(356, window.innerWidth - 24);
    const gap = 8;
    const margin = 12;
    const alignRight = placement?.endsWith("Right");
    const alignCenter = placement === "top" || placement === "bottom";
    const left = alignCenter ? buttonRect.left + buttonRect.width / 2 - width / 2 : alignRight ? buttonRect.right - width : buttonRect.left;
    const topPlacement = placement?.startsWith("top");
    const style = {
        position: "fixed",
        zIndex: 1200,
        width,
        left: Math.max(margin, Math.min(window.innerWidth - width - margin, left)),
        ...(topPlacement ? { bottom: window.innerHeight - buttonRect.top + gap, maxHeight: Math.max(260, buttonRect.top - margin * 2) } : { top: buttonRect.bottom + gap, maxHeight: Math.max(260, window.innerHeight - buttonRect.bottom - margin * 2) }),
        background: theme.toolbar.panel,
        borderRadius: 18,
        boxShadow: "0 18px 54px rgba(28, 25, 23, 0.16)",
        padding: 18,
        overflowY: "auto",
        color: theme.node.text,
    } as const;
    const model = config.model || config.audioModel || "";
    const speech = speechModelForConfig(config, model);
    const indexTTS2 = isIndexTTS2Config(config, model);
    const selectedAudio = audioOptions.find((item) => item.nodeId === cloneAudioNodeId);

    // 通过 Portal 脱离画布的裁切容器，再依据触发按钮坐标定位浮层。
    return createPortal(
        <div ref={panelRef} className="canvas-image-settings-popover" style={style} onPointerDown={(event) => event.stopPropagation()} onMouseDown={(event) => event.stopPropagation()} onClick={(event) => event.stopPropagation()}>
            <div className="space-y-4">
                <div className="text-lg font-semibold">音频设置</div>
                {(speech ? speech.mode === 'reference' : indexTTS2 || isMimoVoiceCloneModel(model) || isAutoDLConfig(config, model)) ? (
                    <ResourceSinglePicker
                        label={indexTTS2 ? "角色音色（参考音频）" : "参考音频"}
                        value={cloneAudioNodeId}
                        options={audioOptions}
                        placeholder="请选择音频节点"
                        emptyText={audioOptions.length ? "请选择已连接音频" : "暂无已连接音频节点"}
                        theme={theme}
                        onChange={(value) => onMetadataChange?.(speech?.mode === 'reference' || indexTTS2 || isAutoDLConfig(config, model) ? { referenceAudioNodeId: value || undefined } : { mimoVoiceCloneAudioNodeId: value || undefined })}
                    />
                ) : null}
                {indexTTS2 ? (
                    <div className="space-y-3">
                        {onUploadReferenceAudio ? <>
                            <input ref={inputRef} type="file" accept="audio/*,.mp3,.wav,.m4a,.flac,.ogg,.aac" className="hidden" aria-label="上传本地音色音频" onChange={async (event) => {
                                const file = event.currentTarget.files?.[0];
                                event.currentTarget.value = "";
                                if (!file || uploading) return;
                                setUploading(true);
                                try { await onUploadReferenceAudio(file); } finally { setUploading(false); }
                            }} />
                            <Button block loading={uploading} icon={<Upload className="size-4" />} onClick={() => inputRef.current?.click()}>上传本地音色音频</Button>
                        </> : null}
                        <div className="text-xs leading-5" style={{ color: theme.node.muted }}>上传后自动创建参考音频节点并连接、选中；不会替换当前节点的台词或成品。</div>
                        {selectedAudio?.previewUrl ? <audio controls preload="none" src={selectedAudio.previewUrl} className="h-10 w-full" aria-label="试听参考音色" /> : null}
                    </div>
                ) : null}
                <AudioSettingsPanel config={config} onConfigChange={onConfigChange} theme={theme} showTitle={false} className="space-y-4" />
            </div>
        </div>,
        document.body,
    );
}

function validCloneAudioNodeId(value: string | undefined, options: CanvasVideoResourceOption[]) {
    if (value && options.some((item) => item.nodeId === value)) return value;
    // 只有一个可用音频时才安全默认选中；多个候选必须让用户明确指定。
    return options.length === 1 ? options[0].nodeId : "";
}

function audioSettingsSummary(config: AiConfig, cloneAudioNodeId: string, audioOptions: CanvasVideoResourceOption[]) {
    const model = config.model || config.audioModel || "";
    const speech = speechModelForConfig(config, model);
    if (speech) {
        const values = speechValues(config, speech);
        const name = speech.mode === 'design' ? '声音描述' : speech.mode === 'reference' ? '参考音色' : speech.voices?.find((item) => item.id === values.voice)?.label || values.voice;
        return `${name} · ${values.format.toUpperCase()}${values.speed === undefined ? '' : ` · ${values.speed}x`}`;
    }
    if (isEdgeTtsModel(model)) return edgeTtsVoiceLabel(config.audioVoice) + " · MP3 · " + audioSpeedLabel(config.audioSpeed);
    if (isIndexTTS2Config(config, model)) return (audioOptions.find((item) => item.nodeId === cloneAudioNodeId)?.label || "上传/选择音色") + " · WAV";
    if (isGeminiTtsModel(model) && isGeminiConfig(config, model)) return normalizeGeminiTtsVoice(config.geminiTtsVoice);
    if (isGlmTtsModel(model)) return `${glmTtsVoiceLabel(config.glmTtsVoice)} · ${normalizeGlmTtsFormat(config.glmTtsFormat).toUpperCase()} · ${normalizeGlmTtsSpeed(config.glmTtsSpeed)}x`;
    if (isGrok2APITtsConfig(config, model)) return `${config.grokTtsVoice || "eve"} · ${normalizeGrokTtsLanguage(config.grokTtsLanguage)} · ${normalizeGrokTtsFormat(config.grokTtsFormat).toUpperCase()} · ${normalizeGrokTtsSpeed(config.grokTtsSpeed)}x`;
    if (!isMimoTtsModel(model)) return `${audioVoiceLabel(config.audioVoice)} · ${audioFormatLabel(config.audioFormat)} · ${audioSpeedLabel(config.audioSpeed)}`;
    const format = normalizeMimoTtsFormat(config.mimoTtsFormat).toUpperCase();
    if (isMimoPresetTtsModel(model)) return `${mimoTtsVoiceLabel(config.mimoTtsVoice)} · ${format}`;
    if (isMimoVoiceDesignModel(model)) return `音色设计 · ${format}`;
    if (isMimoVoiceCloneModel(model)) return `${audioOptions.find((item) => item.nodeId === cloneAudioNodeId)?.label || "参考音频"} · ${format}`;
    return format;
}
