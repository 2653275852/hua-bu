"use client";

/**
 * 文件职责：按当前语音模型能力展示专属音色、语言、格式、语速和声音描述控件。
 */

import { Select } from "antd";
import { speechModelForConfig, speechValues, type SpeechModelConfig } from "@/lib/speech-model";
import { edgeTtsVoiceOptions, isEdgeTtsModel, normalizeEdgeTtsVoice } from "@/lib/edge-tts";
import { type ReactNode } from "react";

import { GrokTtsVoiceSelect } from "@/components/grok-tts-voice-select";
import { ImageSettingsTheme } from "@/components/image-settings-panel";
import { audioFormatOptions, audioSpeedLabel, audioVoiceOptions, glmTtsFormatOptions, glmTtsVoiceOptions, isGlmTtsModel, normalizeAudioFormatValue, normalizeAudioSpeedValue, normalizeAudioVoiceValue, normalizeGlmTtsFormat, normalizeGlmTtsSpeed, normalizeGlmTtsVoice } from "@/lib/audio-generation";
import { grokTtsFormatOptions, grokTtsLanguageOptions, isGrok2APITtsConfig, normalizeGrokTtsFormat, normalizeGrokTtsLanguage, normalizeGrokTtsSpeed } from "@/lib/grok-tts";
import { isMimoPresetTtsModel, isMimoTtsModel, isMimoVoiceCloneModel, isMimoVoiceDesignModel, mimoTtsFormatOptions, mimoTtsVoiceOptions, normalizeMimoTtsFormat, normalizeMimoTtsVoice } from "@/lib/mimo-tts";
import { isGeminiConfig, isGeminiTtsModel } from "@/lib/gemini";
import { isIndexTTS2Config } from "@/lib/indextts2";
import { geminiTtsVoiceOptions, normalizeGeminiTtsVoice } from "@/lib/gemini-tts";
import { type CanvasTheme } from "@/lib/canvas-theme";
import type { AiConfig } from "@/stores/use-config-store";

const speedOptions = ["0.75", "1", "1.25", "1.5"];

export type AudioSettingKey = "audioVoice" | "audioFormat" | "audioSpeed" | "audioInstructions" | "grokTtsVoice" | "grokTtsLanguage" | "grokTtsFormat" | "grokTtsSpeed" | "glmTtsVoice" | "glmTtsFormat" | "glmTtsSpeed" | "mimoTtsVoice" | "mimoTtsFormat" | "mimoVoiceDesignPrompt" | "geminiTtsVoice";

type AudioSettingsPanelProps = {
    config: AiConfig;
    onConfigChange: (key: AudioSettingKey, value: string) => void;
    theme: CanvasTheme;
    showTitle?: boolean;
    className?: string;
};

export function AudioSettingsPanel({ config, onConfigChange, theme, showTitle = true, className = "w-[320px] space-y-4 rounded-2xl px-1 py-0.5" }: AudioSettingsPanelProps) {
    const model = config.model || config.audioModel || "";
    const speech = speechModelForConfig(config, model);
    // Resolve specialized model protocols first so their parameter names never leak into generic TTS settings.
    const grok = isGrok2APITtsConfig(config, model);
    const gemini = isGeminiTtsModel(model) && isGeminiConfig(config, model);

    return (
        <ImageSettingsTheme theme={theme}>
            <div className={className} style={{ color: theme.node.text }} onMouseDown={(event) => event.stopPropagation()}>
                {showTitle ? <div className="text-lg font-semibold">音频设置</div> : null}
                {speech ? <ConfiguredSpeechSettings config={config} profile={speech} onConfigChange={onConfigChange} theme={theme} /> : isEdgeTtsModel(model) ? <EdgeAudioSettings config={config} onConfigChange={onConfigChange} theme={theme} /> : isIndexTTS2Config(config, model) ? <div className="space-y-2 text-sm leading-6" style={{ color: theme.node.muted }}><p>IndexTTS2 使用参考音频克隆音色，不使用 Alloy、Cedar 等预设声音。</p><p>台词只填写需要朗读的话，不加入角色设定、镜头说明或整篇剧本。音色由参考人声决定，输出固定为 WAV。</p>
                    <div className="pt-2">
                        <label className="mb-2 block text-xs" htmlFor="indextts2-emotion">情绪描述（可选，最多 200 字）</label>
                        <textarea id="indextts2-emotion" value={config.audioInstructions || ""} maxLength={200} placeholder="例如：平静、笃定、克制。用于 emotion_text，不会被朗读。" className="thin-scrollbar h-24 w-full resize-none rounded-xl border bg-transparent px-3 py-2 text-sm outline-none" style={{ borderColor: theme.node.stroke, color: theme.node.text }} onChange={(event) => onConfigChange("audioInstructions", event.target.value)} />
                        <p className="text-xs">此处仅控制情绪，年龄、音色需由参考音频提供。</p>
                    </div></div> : gemini ? <GeminiAudioSettings config={config} onConfigChange={onConfigChange} theme={theme} /> : isMimoTtsModel(model) ? <MiMoAudioSettings config={config} model={model} onConfigChange={onConfigChange} theme={theme} /> : <AudioSpeechSettings config={config} model={model} glm={isGlmTtsModel(model)} grok={grok} onConfigChange={onConfigChange} theme={theme} />}
            </div>
        </ImageSettingsTheme>
    );
}

function GeminiAudioSettings({ config, onConfigChange, theme }: { config: AiConfig; onConfigChange: AudioSettingsPanelProps["onConfigChange"]; theme: CanvasTheme }) {
    return (
        <SettingGroup title="声音" color={theme.node.muted}>
            <Select className="w-full" showSearch optionFilterProp="label" value={normalizeGeminiTtsVoice(config.geminiTtsVoice)} options={geminiTtsVoiceOptions} onChange={(value) => onConfigChange("geminiTtsVoice", value)} />
        </SettingGroup>
    );
}

function ConfiguredSpeechSettings({ config, profile, onConfigChange, theme }: { config: AiConfig; profile: SpeechModelConfig; onConfigChange: AudioSettingsPanelProps["onConfigChange"]; theme: CanvasTheme }) {
    const values = speechValues(config, profile);
    return (
        <>
            <p className="text-xs leading-5" style={{ color: theme.node.muted }}>{profile.mode === 'reference' ? '连接参考音频以提供音色；正文只填写需要朗读的台词。' : profile.mode === 'design' ? '无需参考音频。正文填写台词，在声音描述中说明年龄、音色和情绪。' : '无需参考音频。正文填写台词，选择基础音色，并用声音描述控制语气和表演；音色表现以模型能力为准。'}</p>
            {profile.mode === 'preset' && <SettingGroup title="基础音色" color={theme.node.muted}>
                <Select aria-label="基础音色" className="w-full" showSearch optionFilterProp="label" classNames={{ popup: { root: 'canvas-audio-voice-dropdown' } }} styles={{ popup: { root: { zIndex: 1210 } } }} value={values.voice} options={(profile.voices || []).map((voice) => ({ value: voice.id, label: voice.label || voice.id }))} onChange={(value) => onConfigChange('audioVoice', value)} />
            </SettingGroup>}
            {profile.instructions && <SettingGroup title="声音描述 / 表演指令" color={theme.node.muted}>
                <textarea aria-label="声音描述" value={config.audioInstructions || ''} placeholder="例如：低沉男声，语气愤怒但克制，吐字清晰。这里只写声音要求，不写要朗读的台词。" className="thin-scrollbar h-24 w-full resize-none rounded-xl border bg-transparent px-3 py-2 text-sm leading-5 outline-none" style={{ borderColor: theme.node.stroke, color: theme.node.text }} onChange={(event) => onConfigChange('audioInstructions', event.target.value)} />
                <p className="text-xs leading-5" style={{ color: theme.node.muted }}>声音描述不会作为台词朗读。{profile.mode === 'design' ? '此模型必须填写声音描述。' : '描述控制效果由当前模型决定。'}</p>
            </SettingGroup>}
            <SettingGroup title="音频格式" color={theme.node.muted}>
                <div className="flex flex-wrap gap-2">{profile.formats.map((format) => <OptionPill key={format} selected={values.format === format} theme={theme} onClick={() => onConfigChange('audioFormat', format)}>{format.toUpperCase()}</OptionPill>)}</div>
            </SettingGroup>
            {profile.speed && <SettingGroup title="语速" color={theme.node.muted}>
                <input aria-label="语速" type="number" min={profile.speed.min} max={profile.speed.max} step={0.05} value={config.audioSpeed || profile.speed.default} className="h-9 w-full rounded-xl border bg-transparent px-3 text-sm" style={{ borderColor: theme.node.stroke, color: theme.node.text }} onChange={(event) => onConfigChange('audioSpeed', event.target.value)} onBlur={() => onConfigChange('audioSpeed', String(values.speed))} />
                <p className="text-xs" style={{ color: theme.node.muted }}>范围 {profile.speed.min}～{profile.speed.max} 倍</p>
            </SettingGroup>}
        </>
    );
}

function MiMoAudioSettings({ config, model, onConfigChange, theme }: { config: AiConfig; model: string; onConfigChange: AudioSettingsPanelProps["onConfigChange"]; theme: CanvasTheme }) {
    const format = normalizeMimoTtsFormat(config.mimoTtsFormat);

    return (
        <>
            {isMimoPresetTtsModel(model) ? (
                <SettingGroup title="声音" color={theme.node.muted}>
                    <div className="grid grid-cols-4 gap-2.5">
                        {mimoTtsVoiceOptions.map((item) => (
                            <OptionPill key={item.value} selected={normalizeMimoTtsVoice(config.mimoTtsVoice) === item.value} theme={theme} onClick={() => onConfigChange("mimoTtsVoice", item.value)}>
                                {item.label}
                            </OptionPill>
                        ))}
                    </div>
                </SettingGroup>
            ) : null}
            {isMimoVoiceDesignModel(model) ? (
                <SettingGroup title="音色描述" color={theme.node.muted}>
                    <textarea
                        value={config.mimoVoiceDesignPrompt || ""}
                        placeholder="例如：年轻女性，声音清亮自然，有亲和力。"
                        className="thin-scrollbar h-24 w-full resize-none rounded-xl border bg-transparent px-3 py-2 text-sm leading-5 outline-none"
                        style={{ borderColor: theme.node.stroke, color: theme.node.text }}
                        onChange={(event) => onConfigChange("mimoVoiceDesignPrompt", event.target.value)}
                        onMouseDown={(event) => event.stopPropagation()}
                    />
                </SettingGroup>
            ) : null}
            <SettingGroup title="格式" color={theme.node.muted}>
                <div className="grid grid-cols-3 gap-2.5">
                    {mimoTtsFormatOptions.map((item) => (
                        <OptionPill key={item.value} selected={format === item.value} theme={theme} onClick={() => onConfigChange("mimoTtsFormat", item.value)}>
                            {item.label}
                        </OptionPill>
                    ))}
                </div>
            </SettingGroup>
            {isMimoPresetTtsModel(model) || isMimoVoiceCloneModel(model) ? (
                <SettingGroup title="声音指令" color={theme.node.muted}>
                    <textarea
                        value={config.audioInstructions || ""}
                        placeholder="例如：语速轻快，语气兴奋，结尾略微上扬。"
                        className="thin-scrollbar h-20 w-full resize-none rounded-xl border bg-transparent px-3 py-2 text-sm leading-5 outline-none"
                        style={{ borderColor: theme.node.stroke, color: theme.node.text }}
                        onChange={(event) => onConfigChange("audioInstructions", event.target.value)}
                        onMouseDown={(event) => event.stopPropagation()}
                    />
                </SettingGroup>
            ) : null}
        </>
    );
}

function AudioSpeechSettings({ config, model, glm, grok, onConfigChange, theme }: { config: AiConfig; model: string; glm: boolean; grok: boolean; onConfigChange: AudioSettingsPanelProps["onConfigChange"]; theme: CanvasTheme }) {
    const voice = glm ? normalizeGlmTtsVoice(config.glmTtsVoice) : grok ? config.grokTtsVoice || "eve" : normalizeAudioVoiceValue(config.audioVoice);
    const format = glm ? normalizeGlmTtsFormat(config.glmTtsFormat) : grok ? normalizeGrokTtsFormat(config.grokTtsFormat) : normalizeAudioFormatValue(config.audioFormat);
    const speed = glm ? normalizeGlmTtsSpeed(config.glmTtsSpeed) : grok ? normalizeGrokTtsSpeed(config.grokTtsSpeed) : normalizeAudioSpeedValue(config.audioSpeed);
    const voiceOptions = glm ? glmTtsVoiceOptions : audioVoiceOptions;
    const formatOptions = glm ? glmTtsFormatOptions : grok ? grokTtsFormatOptions : audioFormatOptions;
    const voiceKey: AudioSettingKey = glm ? "glmTtsVoice" : "audioVoice";
    const formatKey: AudioSettingKey = glm ? "glmTtsFormat" : grok ? "grokTtsFormat" : "audioFormat";
    const speedKey: AudioSettingKey = glm ? "glmTtsSpeed" : grok ? "grokTtsSpeed" : "audioSpeed";

    return (
        <>
            <SettingGroup title="声音" color={theme.node.muted}>
                {grok ? <GrokTtsVoiceSelect config={config} model={model} value={voice} onChange={(value) => onConfigChange("grokTtsVoice", value)} /> : (
                    <div className="grid grid-cols-3 gap-2.5">
                        {voiceOptions.map((item) => (
                            <OptionPill key={item.value} selected={voice === item.value} theme={theme} onClick={() => onConfigChange(voiceKey, item.value)}>
                                {item.label}
                            </OptionPill>
                        ))}
                    </div>
                )}
            </SettingGroup>
            {grok ? (
                <SettingGroup title="语言" color={theme.node.muted}>
                    <Select className="w-full" value={normalizeGrokTtsLanguage(config.grokTtsLanguage)} options={grokTtsLanguageOptions} showSearch optionFilterProp="label" onChange={(value) => onConfigChange("grokTtsLanguage", value)} />
                </SettingGroup>
            ) : null}
            <SettingGroup title="格式" color={theme.node.muted}>
                <div className="grid grid-cols-3 gap-2.5">
                    {formatOptions.map((item) => (
                        <OptionPill key={item.value} selected={format === item.value} theme={theme} onClick={() => onConfigChange(formatKey, item.value)}>
                            {item.label}
                        </OptionPill>
                    ))}
                </div>
            </SettingGroup>
            <SettingGroup title="语速" color={theme.node.muted}>
                <div className="grid grid-cols-4 gap-2.5">
                    {speedOptions.map((value) => (
                        <OptionPill key={value} selected={speed === value} theme={theme} onClick={() => onConfigChange(speedKey, value)}>
                            {audioSpeedLabel(value)}
                        </OptionPill>
                    ))}
                </div>
                <input
                    type="number"
                    min={glm ? 0.5 : grok ? 0.7 : 0.25}
                    max={glm ? 2 : grok ? 1.5 : 4}
                    step={0.05}
                    className="h-9 w-full rounded-full border bg-transparent px-3 text-center text-sm outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                    style={{ borderColor: theme.node.stroke, color: theme.node.text, WebkitTextFillColor: theme.node.text }}
                    value={(glm ? config.glmTtsSpeed : grok ? config.grokTtsSpeed : config.audioSpeed) || "1"}
                    onChange={(event) => onConfigChange(speedKey, event.target.value)}
                    onBlur={(event) => onConfigChange(speedKey, glm ? normalizeGlmTtsSpeed(event.target.value) : grok ? normalizeGrokTtsSpeed(event.target.value) : normalizeAudioSpeedValue(event.target.value))}
                    onMouseDown={(event) => event.stopPropagation()}
                />
            </SettingGroup>
            {!glm && !grok ? (
                <SettingGroup title="声音指令" color={theme.node.muted}>
                    <textarea
                        value={config.audioInstructions || ""}
                        placeholder="例如：自然、温暖、适合旁白。"
                        className="thin-scrollbar h-20 w-full resize-none rounded-xl border bg-transparent px-3 py-2 text-sm leading-5 outline-none"
                        style={{ borderColor: theme.node.stroke, color: theme.node.text }}
                        onChange={(event) => onConfigChange("audioInstructions", event.target.value)}
                        onMouseDown={(event) => event.stopPropagation()}
                    />
                </SettingGroup>
            ) : null}
        </>
    );
}

function OptionPill({ selected, theme, onClick, children }: { selected: boolean; theme: CanvasTheme; onClick: () => void; children: ReactNode }) {
    return (
        <button type="button" className="h-9 cursor-pointer rounded-full border px-2 text-sm transition hover:opacity-80" style={{ background: "transparent", borderColor: selected ? theme.node.text : theme.node.stroke, color: theme.node.text }} onMouseDown={(event) => event.stopPropagation()} onClick={onClick}>
            {children}
        </button>
    );
}

function SettingGroup({ title, color, children }: { title: string; color: string; children: ReactNode }) {
    return (
        <div className="space-y-2.5">
            <div className="text-xs font-medium" style={{ color }}>
                {title}
            </div>
            {children}
        </div>
    );
}

function EdgeAudioSettings({ config, onConfigChange, theme }: { config: AiConfig; onConfigChange: AudioSettingsPanelProps["onConfigChange"]; theme: CanvasTheme }) {
    return <>
        <SettingGroup title="角色音色" color={theme.node.muted}>
            <Select className="w-full" classNames={{ popup: { root: "canvas-audio-voice-dropdown" } }} styles={{ popup: { root: { zIndex: 1210 } } }} value={normalizeEdgeTtsVoice(config.audioVoice)} options={edgeTtsVoiceOptions} onChange={(value) => onConfigChange("audioVoice", value)} />
            <p className="text-xs leading-5" style={{ color: theme.node.muted }}>直接选择声音即可，无需上传参考音频。大爷暂用云扬备选；云泽未出现在当前服务列表中。若需苍老、沙哑或西北口音，可切换 IndexTTS2 上传参考人声。</p>
        </SettingGroup>
        <SettingGroup title="语速" color={theme.node.muted}>
            <div className="grid grid-cols-4 gap-2.5">{speedOptions.map((value) => <OptionPill key={value} selected={normalizeAudioSpeedValue(config.audioSpeed) === value} theme={theme} onClick={() => onConfigChange("audioSpeed", value)}>{audioSpeedLabel(value)}</OptionPill>)}</div>
        </SettingGroup>
        <p className="text-xs leading-5" style={{ color: theme.node.muted }}>输出 MP3。只填写朗读台词；角色设定、声音指令不会传入 Edge-TTS。角色描述为选型建议，年龄与口音以实际试听为准。</p>
    </>;
}
