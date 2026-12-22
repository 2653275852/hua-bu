/**
 * 文件职责：实现共享领域逻辑中的语音、模型职责。
 */

import { channelIdForActiveModel, type AiConfig } from "@/stores/use-config-store";

export type SpeechModelConfig = {
    mode: "preset" | "design" | "reference";
    voices?: Array<{ id: string; label: string }>;
    defaultVoice?: string;
    formats: string[];
    defaultFormat: string;
    instructions: boolean;
    speed?: { min: number; max: number; default: number };
    maxInputCharacters?: number;
};
export type SpeechModels = Record<string, SpeechModelConfig>;

export function speechModelForConfig(config: AiConfig, model = config.model || config.audioModel) {
    const channels = config.channelMode === "remote" ? [...(config.publicChannels || []), ...(config.personalChannels || [])] : config.localChannels || [];
    const id = channelIdForActiveModel({ ...config, model });
    const channel = id ? channels.find((item) => item.id === id && item.models?.includes(model)) : channels.find((item) => item.models?.includes(model));
    return channel?.speechModels?.[model];
}

export function speechValues(config: AiConfig, profile: SpeechModelConfig) {
    const voice = profile.mode === "preset" ? (profile.voices?.some((item) => item.id === config.audioVoice) ? config.audioVoice : profile.defaultVoice || "") : "";
    const format = profile.formats.includes(config.audioFormat) ? config.audioFormat : profile.defaultFormat;
    const number = Number(config.audioSpeed);
    const speed = profile.speed ? Math.min(profile.speed.max, Math.max(profile.speed.min, config.audioSpeed && Number.isFinite(number) ? number : profile.speed.default)) : undefined;
    return { voice, format, speed };
}

export function validateSpeechInput(profile: SpeechModelConfig, text: string, instructions: string, hasReference: boolean) {
    if (!text.trim()) throw new Error("请填写实际要朗读的台词，声音描述放在声音指令中");
    if (profile.maxInputCharacters && Array.from(text.trim()).length > profile.maxInputCharacters) throw new Error(`台词不能超过 ${profile.maxInputCharacters} 个字符，请分段生成`);
    if (profile.mode === "reference" && !hasReference) throw new Error("当前模型需要参考音频，请连接音频节点");
    if (profile.mode === "design" && !instructions.trim()) throw new Error("请填写声音描述");
}
