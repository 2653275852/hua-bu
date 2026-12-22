/**
 * 文件职责：实现共享领域逻辑中的MiniMax、视频职责。
 */

import { normalizeSeedanceRatio } from "@/lib/seedance-video";
import { channelProtocolForConfig, type AiConfig } from "@/stores/use-config-store";

export const MINIMAX_CHANNEL_PROTOCOL = "minimax" as const;
export const miniMaxModels = ["MiniMax-H3"] as const;

export function isMiniMaxChannel(channel?: { protocol?: string }) {
    return channel?.protocol === MINIMAX_CHANNEL_PROTOCOL;
}

export function isMiniMaxH3Config(config: AiConfig, modelName: string) {
    const model = modelName.trim();
    return model.toLowerCase() === "minimax-h3"
        && channelProtocolForConfig({ ...config, model, videoModel: model }) === MINIMAX_CHANNEL_PROTOCOL;
}

export function normalizeMiniMaxH3Resolution(value: string) {
	const resolution = value.trim().toUpperCase().replace(/\s+/g, "");
	if (resolution === "480" || resolution === "480P") return "480P";
	if (resolution === "1080" || resolution === "1080P") return "1080P";
	if (resolution === "2K") return "2K";
	if (resolution === "4K") return "4K";
	return "768P";
}

export function normalizeMiniMaxH3Duration(value: string) {
    const seconds = Math.floor(Number(value) || 5);
	return Math.max(4, Math.min(30, seconds));
}

export function normalizeMiniMaxH3Ratio(value: string) {
    return normalizeSeedanceRatio(value);
}
