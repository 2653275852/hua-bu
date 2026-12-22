import { apiPost } from "@/services/api/request";
import { buildApiUrl, normalizeLocalChannels, type AiConfig } from "@/stores/use-config-store";
import { useUserStore } from "@/stores/use-user-store";

function parseCapacity(value: unknown) {
    if (typeof value === "number" && Number.isSafeInteger(value) && value >= 4096 && value <= 4194304) return value;
    if (typeof value === "string" && /^\d+$/.test(value)) return parseCapacity(Number(value));
    return undefined;
}

function capacityFromModels(payload: unknown, modelName: string) {
    if (!payload || typeof payload !== "object") return undefined;
    const rows = (payload as { data?: Array<Record<string, unknown>> }).data;
    const model = rows?.find((item) => item.id === modelName);
    if (!model) return undefined;
    for (const key of ["max_model_len", "context_length", "context_window", "max_context_length", "max_position_embeddings", "model_max_length"]) {
        const capacity = parseCapacity(model[key]);
        if (capacity) return capacity;
    }
    return undefined;
}

export async function fetchCanvasAgentModelContextWindow(config: AiConfig) {
    const model = config.textModel || config.model;
    if (!model) return undefined;
    const channelId = config.textChannelId || config.activeChannelId;

    if (config.channelMode === "local") {
        const channels = normalizeLocalChannels(config);
        const channel = channels.find((item) => item.id === channelId && item.models.includes(model)) || channels.find((item) => item.models.includes(model));
        if (!channel?.baseUrl || !channel.apiKey) return undefined;
        const response = await fetch(buildApiUrl(channel.baseUrl, "/models"), {
            headers: { Authorization: `Bearer ${channel.apiKey}` },
            signal: AbortSignal.timeout(10000),
        });
        if (!response.ok) return undefined;
        return capacityFromModels(await response.json(), model);
    }

    const channel = config.publicChannels.find((item) => item.id === channelId && item.models.includes(model)) || config.publicChannels.find((item) => item.models.includes(model));
    const token = useUserStore.getState().token;
    if (!channel || !token) return undefined;
    const result = await apiPost<{ contextWindow: number }>(
        // 浏览器请求必须保留部署子路径，否则会命中站点根目录404并回退到128K。
        "/huabu/api/v1/agent/model-context-window",
        channel.scope === "personal" ? { model, userChannelId: channel.id } : { model, channelId: channel.id },
        token,
        { timeoutMs: 12000 },
    );
    return parseCapacity(result.contextWindow);
}
