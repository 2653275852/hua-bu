const DEFAULT_WINDOW = 128000;
const DEFAULT_OUTPUT = 32768;

export function contextBudget(contextWindow = DEFAULT_WINDOW, maxTokens = DEFAULT_OUTPUT, safetyTokens) {
    const window = Number(contextWindow), output = Number(maxTokens);
    if (!Number.isSafeInteger(window) || window < 4096 || window > 4194304) throw new Error('模型上下文容量必须是 4096–4194304 的整数。');
    if (!Number.isSafeInteger(output) || output < 1024 || output > 131072) throw new Error('单次输出上限必须是 1024–131072 的整数。');
    const safety = safetyTokens === undefined ? Math.min(8192, Math.max(2048, Math.ceil(window * 0.03))) : Number(safetyTokens);
    if (!Number.isSafeInteger(safety) || safety < 0 || window - output - safety < 1024) throw new Error('上下文容量不足以容纳输出预算、安全余量和至少 1024 Token 输入，请调整模型容量或输出上限。');
    return { contextWindow: window, maxTokens: output, safetyTokens: safety, inputBudget: window - output - safety };
}

export function modelCapacity(model) {
    for (const key of ['max_model_len', 'context_length', 'contextWindow', 'context_window', 'max_context_length']) {
        const value = Number(model?.[key]);
        if (Number.isSafeInteger(value) && value >= 4096 && value <= 4194304) return value;
    }
}

export async function resolveContextBudget({ baseUrl, apiKey, model, contextWindow = 0, maxTokens = DEFAULT_OUTPUT, fetchImpl = fetch, signal }) {
    const manual = Number(contextWindow);
    if (!Number.isSafeInteger(manual) || manual < 0 || manual > 4194304 || (manual > 0 && manual < 4096)) throw new Error('模型上下文容量请填写 0（自动）或 4096–4194304 的整数。');
    let discovered, warning;
    try {
        const base = new URL(baseUrl);
        if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password || base.search || base.hash) throw new Error('invalid endpoint');
        base.pathname = base.pathname.replace(/[/]$/, '');
        if (!base.pathname.endsWith('/v1')) base.pathname += '/v1';
        base.pathname += '/models';
        const timeout = AbortSignal.timeout(5000);
        const response = await fetchImpl(base.href, { headers: { authorization: 'Bearer ' + apiKey }, redirect: 'error', signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
        if (!response.ok) throw new Error('discovery unavailable');
        const data = await response.json();
        discovered = modelCapacity((data.data || data.models || []).find(item => item.id === model || item.name === model));
        if (!discovered) warning = '服务商未报告所选模型容量，使用手动值或保守默认值 128000。';
    } catch (error) {
        if (signal?.aborted) throw signal.reason;
        warning = '未能读取模型容量，使用手动值或保守默认值 128000；可在模型服务商中填写容量。';
    }
    // A manual value can lower a discovered limit, but never enlarge the live service window.
    const window = discovered ? (manual ? Math.min(manual, discovered) : discovered) : manual || DEFAULT_WINDOW;
    return { ...contextBudget(window, maxTokens), source: discovered ? (manual && manual < discovered ? 'manual' : 'server') : manual ? 'manual' : 'fallback', ...(warning ? { warning } : {}) };
}

export function assertContextFits(inputTokens, budget) {
    if (!Number.isFinite(inputTokens) || inputTokens < 0) throw new Error('无法计算本次上下文输入量，未提交模型请求。');
    if (inputTokens > budget.inputBudget) throw new Error('上下文预算不足：估算输入 ' + Math.ceil(inputTokens) + ' Token，可用输入 ' + budget.inputBudget + '，模型窗口 ' + budget.contextWindow + '，输出预留 ' + budget.maxTokens + '，安全余量 ' + budget.safetyTokens + '。请压缩历史、减少一次读取内容或调整模型配置。');
}

export function usageInputTokens(usage = {}) {
    return ['inputTokens', 'cacheReadTokens', 'cacheWriteTokens'].reduce((sum, key) => sum + Math.max(0, Number(usage[key]) || 0), 0);
}

