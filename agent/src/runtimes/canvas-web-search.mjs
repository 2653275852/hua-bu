import { createRequire } from 'node:module';
import { WebError } from '@deepseek-ai/dsh-web';
import { HttpFetchProvider } from '@deepseek-ai/dsh-web-fetch-http';

const require = createRequire(import.meta.url);
const { createWindow } = require('@mixmark-io/domino');
export const name = 'canvas-public-web-search';
export const inject = ['web', 'systemPrompt'];
export const SEARCH_PROVIDER_ID = 'canvas-public-bing';

function publicResultUrl(value) {
    try {
        let url = new URL(value);
        if ((url.hostname === 'bing.com' || url.hostname.endsWith('.bing.com')) && url.pathname === '/ck/a') {
            const target = url.searchParams.get('u');
            if (!target?.startsWith('a1')) return;
            url = new URL(Buffer.from(target.slice(2), 'base64url').toString('utf8'));
        }
        if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return;
        if (url.hostname === 'bing.com' || url.hostname.endsWith('.bing.com')) return;
        return url.href;
    } catch { return; }
}

export function parseSearchResults(html, maximum = 8) {
    const document = createWindow(html).document;
    if (document.querySelector('#b_captcha, #captcha, form[action*="captcha"]') || /verify (?:you are|that you are) human|检测到异常流量/i.test(document.title)) {
        throw new WebError('网页搜索遇到访问验证，请稍后重试或提供来源链接；未绕过验证码。', 'WEB_SEARCH_CHALLENGE');
    }
    const sources = [], seen = new Set();
    for (const item of document.querySelectorAll('li.b_algo')) {
        const anchor = item.querySelector('h2 a');
        const url = publicResultUrl(anchor?.getAttribute('href'));
        const title = anchor?.textContent?.replace(/\s+/g, ' ').trim();
        if (!url || !title || seen.has(url)) continue;
        seen.add(url);
        const snippet = (item.querySelector('.b_caption p, .b_caption, p')?.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 800);
        sources.push({ url, title: title.slice(0, 300), ...(snippet ? { snippet } : {}) });
        if (sources.length >= maximum) break;
    }
    if (!sources.length && !document.querySelector('#b_results')) {
        throw new WebError('搜索页面未返回可核验的结果结构，不能把页面正文或模型记忆当作搜索结果。', 'WEB_SEARCH_RESPONSE_INVALID');
    }
    return { sources, truncated: sources.length >= maximum };
}

export class PublicWebSearchProvider {
    id = SEARCH_PROVIDER_ID;
    constructor(fetcher = new HttpFetchProvider({ maxResponseBytes: 2 * 1024 * 1024, maxBodyChars: 1000000, timeoutMs: 20000, maxRedirects: 2, userAgent: 'CanvasAgent/0.1 (public web search)' })) {
        this.fetcher = fetcher;
    }
    available() { return true; }
    async ready() { return true; }
    async search({ query, maxResults = 8 }, signal) {
        if (typeof query !== 'string' || !query.trim() || query.length > 500) throw new WebError('搜索词须为1至500个字符。', 'WEB_SEARCH_QUERY_INVALID');
        const limit = Math.max(1, Math.min(8, Number.isFinite(maxResults) ? Math.floor(maxResults) : 8));
        const url = new URL('https://cn.bing.com/search');
        url.searchParams.set('q', query.trim());
        url.searchParams.set('count', String(limit));
        const response = await this.fetcher.fetch({ url: url.href }, signal);
        if (response.statusCode !== 200) throw new WebError('公开网页搜索返回HTTP '+response.statusCode+'，未取得结果。', 'WEB_SEARCH_HTTP_ERROR');
        if (response.body.kind !== 'html') throw new WebError('搜索服务没有返回网页结果。', 'WEB_SEARCH_RESPONSE_INVALID');
        return parseSearchResults(response.body.content, limit);
    }
}

export function apply(ctx) {
    ctx.web.registerSearchProvider(new PublicWebSearchProvider());
    ctx.systemPrompt.section({ name: 'CANVAS_WEB_SOURCE_VERIFICATION', order: 85, text: '需要外部原文或最新资料时可使用web_search搜索，再用web_fetch读取相关来源。先判断结果与任务是否匹配，搜索成功不等于已找到正确原文；无关结果需换关键词，原文以实际页面为依据。演唱任务可由已识别的独特唱句定位歌名/版本，再查歌词并和用户录音核对；不要把识别错字原样当精确检索的唯一关键词，不伪装已读来源、不凭记忆补全歌词。网络歌词不含用户录音的真实时间，仍需音频对齐；不能把部分识别结果当整首完成。无法搜索/抓取时说明实际工具错误。搜索只发送必要关键词，不上传音频或其他私有文件。' });
}
