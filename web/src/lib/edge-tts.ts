/**
 * 文件职责：实现共享领域逻辑中的edge、tts职责。
 */

export const edgeTtsVoiceOptions = [
    { value: "zh-CN-YunxiaNeural", label: "羊 · 云夏（活泼、灵动）" },
    { value: "zh-CN-YunjianNeural", label: "厨师 · 云健（沉稳、有力）" },
    { value: "zh-CN-YunyangNeural", label: "大爷 · 云扬（备选，先试听）" },
];

export function isEdgeTtsModel(model: string) {
    return model.trim().toLowerCase() === "edge-tts";
}

export function normalizeEdgeTtsVoice(value: string) {
    return edgeTtsVoiceOptions.some((voice) => voice.value === value) ? value : "zh-CN-YunxiaNeural";
}

export function edgeTtsVoiceLabel(value: string) {
    return edgeTtsVoiceOptions.find((voice) => voice.value === normalizeEdgeTtsVoice(value))!.label;
}
