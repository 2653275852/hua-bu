/**
 * 文件职责：实现共享领域逻辑中的indextts2职责。
 */

import { channelProtocolForConfig, type AiConfig } from "@/stores/use-config-store";

export const indextts2Models = ["IndexTTS2"] as const;

export function isIndexTTS2Model(model: string) {
    return indextts2Models.includes(model.trim() as (typeof indextts2Models)[number]);
}

export function isIndexTTS2Config(config: AiConfig, model: string) {
    return isIndexTTS2Model(model) && channelProtocolForConfig(config) === "indextts2";
}

// Earlier generated audio prompts included a labeled character/project context block.
// Keep that source metadata intact while displaying only its explicit leading dialogue.
export function indexTTS2SpokenText(prompt: string) {
    const marker = /\r?\n\s*\r?\n角色[：:][^\n]*\r?\n出处[：:]/.exec(prompt);
    return (marker ? prompt.slice(0, marker.index) : prompt).trim();
}

export function indexTTS2EmotionText(instructions: string) {
    const text = instructions.trim();
    if (Array.from(text).length > 200) throw new Error("IndexTTS2 情绪描述不能超过 200 个字符");
    return text;
}

export function validateIndexTTS2Text(text: string) {
    if (!text.trim()) throw new Error("请填写要朗读的台词");
    if (Array.from(text).length > 1000) throw new Error("IndexTTS2 台词不能超过 1000 个字符，请分段生成；角色设定和剧本不要放入台词");
}
