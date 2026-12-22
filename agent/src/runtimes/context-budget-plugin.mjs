import { assertContextFits, contextBudget, usageInputTokens } from './context-budget.mjs';

// Use the SDK's assembled-session meter; keep all request messages and tool schemas intact.
export function installContextBudget(ctx, transport, makeOverflowError) {
    if (process.env.CANVAS_CUSTOM_PROVIDER !== '1') return;
    const sessions = new Map();
    const configured = contextBudget(Number(process.env.CANVAS_MODEL_CONTEXT_WINDOW || 128000), Number(process.env.CANVAS_MODEL_MAX_TOKENS || 32768), Number(process.env.CANVAS_MODEL_SAFETY_TOKENS || 4096));
    const notify = (sessionId, status, extra = {}) => transport.notify('canvas.context', { sessionId, status, ...configured, ...extra });
    ctx.on('session/event', (session, event) => {
        sessions.set(String(session.id), session);
        if (sessions.size > 128) sessions.delete(sessions.keys().next().value);
        if (event.type === 'compaction/start') notify(String(session.id), 'compacting');
        if (event.type === 'compaction/end') notify(String(session.id), event.data?.error ? 'compaction_failed' : 'compacted', event.data?.error ? { message: '历史压缩失败，原始历史已保留。', details: event.data.error } : {});
        if (event.type === 'assistant/message' && event.data?.usage) notify(String(session.id), 'usage', { actualInputTokens: usageInputTokens(event.data.usage), outputTokens: event.data.usage.outputTokens || 0 });
    });
    ctx.on('llm/stream', async function* (options, next) {
        if (options.provider !== 'canvas-custom') { yield* next(); return; }
        const budget = contextBudget(configured.contextWindow, options.maxTokens ?? configured.maxTokens, configured.safetyTokens);
        const session = options.purpose ? undefined : sessions.get(String(options.sessionId));
        const estimatedInputTokens = session?.requestHeader()
            ? ctx.tokenMeter.measure(session).totalTokens
            : (options.messages || []).reduce((total, message) => total + ctx.tokenMeter.estimateMessage(message), 0)
                + Math.ceil(Buffer.byteLength((options.system || '') + JSON.stringify(options.tools || []), 'utf8') / 2) + 256;
        notify(options.sessionId, 'checking', { ...budget, estimatedInputTokens, purpose: options.purpose || 'reply', model: options.model });
        try { assertContextFits(estimatedInputTokens, budget); }
        catch (error) {
            notify(options.sessionId, 'blocked', { ...budget, estimatedInputTokens, message: error.message });
            // The SDK's bounded context-overflow recovery compacts before retrying.
            throw makeOverflowError(error.message);
        }
        yield* next();
    });
    ctx.effect(() => () => sessions.clear());
}

