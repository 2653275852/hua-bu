/**
 * 文件职责：实现共享领域逻辑中的生成、错误职责。
 */

import catalog from "./generation-error-rules.json";

const rules = catalog.rules.map((rule) => ({ ...rule, matchers: rule.patterns.map((pattern) => new RegExp(pattern, "i")) }));
const errorKeys = ["code","error_code","data","exception_type", "exception_message", "error", "error_detail", "detail", "message", "msg", "reason", "failMsg", "failure_reason", "errors", "status", "messages"];

function errorText(value: unknown, depth = 0): string {
    if (depth > 8) return "";
    if (value instanceof Error) return errorText(value.message, depth + 1);
    if (typeof value === "string") {
        const text = value.trim();
        if (text.startsWith("{") || text.startsWith("[")) {
            try { return text.length <= 2 * 1024 * 1024 ? errorText(JSON.parse(text), depth + 1) : ""; }
            catch { return ""; }
        }
        return text.slice(0, 32768);
    }
    if (Array.isArray(value)) {
        if (value.length === 2 && typeof value[0] === "string" && value[0].startsWith("execution_")) {
            return value[0] === "execution_error" ? errorText(value[1], depth + 1) : "";
        }
        return value.slice(0, 64).map((item) => errorText(item, depth + 1)).join("\n");
    }
    if (value && typeof value === "object") {
        const data = value as Record<string, unknown>;
        return errorKeys.map((key) => errorText(data[key], depth + 1)).join("\n");
    }
    return "";
}

// 只有本地校验或明确标注的业务拒绝可以保留细节。第三方响应仍走公开错误目录。
export class GenerationBlocked extends Error {
    constructor(readonly stage: string, readonly code: string, message: string, readonly status?: number) {
        super(message);
        Object.setPrototypeOf(this, new.target.prototype);
    }
}

export function generationFailure(error: unknown): {
    blocked: true; stage: string; code: string; message: string; submitted: boolean | null; httpStatus?: number;
} {
    const status = error instanceof Error ? (error as Error & { status?: number }).status : undefined;
    const httpStatus = typeof status === "number" && Number.isInteger(status) && status >= 100 && status < 600 ? status : undefined;
    const known = error instanceof GenerationBlocked;
    const presented = presentGenerationError(error);
    const rejected = httpStatus !== undefined && httpStatus >= 400 && httpStatus < 500 && httpStatus !== 408;
    const stage = known ? error.stage : presented.code === "VIDEO_DIALOGUE_VALIDATION" ? "dialogue_validation" : "submission";
    const code = known ? error.code : presented.code === catalog.fallback.code ? "submission_failed" : presented.code;
    const submitted: boolean | null = known || rejected || presented.code === "VIDEO_DIALOGUE_VALIDATION" ? false : null;
    const detail = known ? error.message : presented.code !== catalog.fallback.code ? presented.message
        : httpStatus === 401 ? "登录已失效，请重新登录" : httpStatus === 403 ? "当前账号无权执行该操作"
        : httpStatus === 429 ? "请求过于频繁" : "提交接口没有返回可识别的原因";
    const message = (submitted === false ? "未提交生成。" : "提交状态未确认，请先查询任务。") +
        (httpStatus ? `HTTP ${httpStatus}，` : "") + detail;
    return { blocked: true, stage, code, message, submitted, httpStatus };
}

// 画布持久化只保存字符串。只识别本地格式的短业务提示，不直接展示原始异常、地址或堆栈。
const savedNotice = /^(?:未提交生成。|提交状态未确认，请先查询任务。)(?:HTTP [1-5]\d\d，)?([\p{Script=Han}\d ，。！？、；：～.（）“”]+|(?:当前测试配置基础面积应为 0.1～1.0MP|角色对白目前支持 H3 单次生成；不支持旧分段或数字人模式|所选 H3 工作流未返回提示词整理结果))$/u;

export function presentGenerationError(error: unknown): { code: string; message: string } {
    if (error instanceof GenerationBlocked) return { code: error.code, message: error.message };
    if (typeof error === "string" && error.length <= 600 && savedNotice.test(error)) return { code: "SUBMISSION_NOTICE", message: error };
    if (typeof error === "string" && /^第 \d+ 句台词(?:同时出现在画面描述，请只在对白表中保留|未选择有效说话人)$/.test(error))
        return { code: "VIDEO_DIALOGUE_VALIDATION", message: "未提交生成。" + error };
    if (error instanceof Error && (error as Error & {validationCode?:string}).validationCode === "STORAGE_OBJECT_NOT_FOUND") return {code:"STORAGE_OBJECT_NOT_FOUND",message:error.message.slice(0,1000)};
    if (error instanceof Error && (error as Error & {validationCode?:string}).validationCode === "VIDEO_DIALOGUE_VALIDATION") return {code:"VIDEO_DIALOGUE_VALIDATION",message:error.message.slice(0,1000)};
    const text = errorText(error);
    if (text === catalog.fallback.message) return catalog.fallback;
    const exact = rules.find((rule) => text.includes(rule.message));
    const rule = exact || rules.find((item) => item.matchers.some((matcher) => matcher.test(text)));
    const result = rule ? { code: rule.code, message: rule.message } : catalog.fallback;
    return text.includes("尚未提交视频任务") && !result.message.includes("尚未提交视频任务")
        ? { ...result, message: "尚未提交视频任务。" + result.message } : result;
}

export function generationErrorMessage(error: unknown): string {
    return presentGenerationError(error).message;
}
