import type { AiConfig } from "@/stores/use-config-store";

export class CanvasAgentBudgetError extends Error {}

type ResolvedCanvasAgentConfig = AiConfig & {
    // 只跟随本次运行传递，不写回浏览器配置；key 防止切换模型后串用容量。
    resolvedCanvasAgentContext?: { key: string; contextWindow: number };
};

export function withCanvasAgentContextWindow<T extends AiConfig>(config: T, contextWindow?: number): T & ResolvedCanvasAgentConfig {
    return { ...config, resolvedCanvasAgentContext: contextWindow === undefined ? undefined : { key: canvasAgentBudgetKey(config), contextWindow } };
}

// Capacity belongs to an endpoint and model, rather than to a whole canvas.
export function canvasAgentBudgetKey(config: AiConfig) {
    const id = config.textChannelId || config.activeChannelId;
    const channel = ((config.channelMode === "local" ? config.localChannels : config.publicChannels) || []).find((entry) => entry.id === id);
    return JSON.stringify([config.channelMode, id, channel?.baseUrl || config.baseUrl, config.textModel || config.model]);
}

export function canvasAgentBudget(config: ResolvedCanvasAgentConfig, outputOverride?: number, detectedContextWindow?: number) {
    // 管理员容量随运行配置贯穿普通请求和历史摘要请求，持久化的旧容量均不参与计算。
    const saved = config.agentModelBudgets?.[canvasAgentBudgetKey(config)];
    const resolved = config.resolvedCanvasAgentContext;
    const contextWindow = detectedContextWindow ?? (resolved?.key === canvasAgentBudgetKey(config) ? resolved.contextWindow : undefined) ?? 128000;
    const maxTokens = outputOverride ?? saved?.maxTokens ?? 32768;
    const safetyTokens = Math.min(8192, Math.max(2048, Math.ceil(contextWindow * 0.03)));
    if (!Number.isSafeInteger(contextWindow) || contextWindow < 4096 || contextWindow > 4194304 || !Number.isSafeInteger(maxTokens) || maxTokens < 1024 || maxTokens > 131072 || contextWindow - maxTokens - safetyTokens < 1024) {
        throw new CanvasAgentBudgetError("模型上下文与输出预算无效，请在 Agent 设置中调整所选模型的容量和输出上限。");
    }
    return { contextWindow, maxTokens, safetyTokens, inputBudget: contextWindow - maxTokens - safetyTokens };
}

export function assertCanvasAgentBudget(inputTokens: number, budget: ReturnType<typeof canvasAgentBudget>) {
    if (!Number.isFinite(inputTokens) || inputTokens > budget.inputBudget) {
        throw new CanvasAgentBudgetError("上下文预算不足：估算输入 " + Math.ceil(inputTokens) + " Token，可用输入 " + budget.inputBudget + "，窗口 " + budget.contextWindow + "，输出预留 " + budget.maxTokens + "，安全余量 " + budget.safetyTokens + "。历史压缩后仍不足时，请减少本轮资料或调整所选模型容量。");
    }
}
