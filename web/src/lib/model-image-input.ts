import type { AiConfig } from "@/stores/use-config-store";

// 看图是文本模型的输入能力，与图片生成用途分开；显式关闭也必须覆盖名称推断。
export function supportsModelImageInput(modelName: string, config?: AiConfig) {
    if (config) {
        const channels = config.channelMode === "local" ? config.localChannels : config.publicChannels;
        const id = config.textChannelId || config.activeChannelId;
        const channel = id
            ? channels.find((item) => item.id === id && item.models.includes(modelName))
            : channels.find((item) => item.models.includes(modelName));
        const configured = channel?.modelImageInputs?.[modelName];
        if (typeof configured === "boolean") return configured;
    }
    const model = modelName.trim().toLowerCase();
    return model === "mimo-v2.5" || /gpt-(?:4o|4\.1|5)|(?:^|[\\/_-])o[134](?:[\\/_-]|$)|gemini|claude|qwen.*(?:vl|vision)|glm-4v|pixtral|llava|internvl|deepseek.*(?:vl|v4\.1-flash-1214)|vision/.test(model);
}
