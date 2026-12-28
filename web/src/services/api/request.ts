/**
 * 文件职责：实现前端服务与 API 客户端中的请求职责。
 */

import axios from "axios";

export type ApiParams = Record<string, string | string[] | number | number[] | undefined>;

type ApiResponse<T> = {
    code: number;
    data: T;
    msg: string;
};

export class ApiRequestError extends Error {
    constructor(message: string, public readonly status: number, public readonly validationCode?: string) {
        super(message);
        this.name = "ApiRequestError";
    }
}

export function compactApiParams(params: ApiParams) {
    return Object.fromEntries(Object.entries(params).filter(([, value]) => value !== "" && value !== undefined && (!Array.isArray(value) || value.length > 0))) as ApiParams;
}

export function serializeApiParams(params?: ApiParams) {
    const queryParams = new URLSearchParams();
    for (const [key, value] of Object.entries(params || {})) {
        if (value === undefined) continue;
        if (Array.isArray(value)) value.forEach((item) => queryParams.append(key, String(item)));
        else queryParams.set(key, String(value));
    }
    return queryParams;
}

export async function apiGet<T>(url: string, params?: ApiParams, token?: string, options?: { timeoutMs?: number }) {
    return apiRequest<T>({
        url,
        method: "GET",
        timeoutMs: options?.timeoutMs,
        params: params || undefined,
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    });
}

export async function apiPost<T>(url: string, body?: unknown, token?: string, options?: { timeoutMs?: number }) {
    const isFormData = typeof FormData !== "undefined" && body instanceof FormData;
    return apiRequest<T>({
        url,
        method: "POST",
        data: body ?? {},
        timeoutMs: options?.timeoutMs,
        headers: {
            ...(isFormData ? {} : { "Content-Type": "application/json" }),
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
    });
}

export async function apiPut<T>(url: string, body?: unknown, token?: string) {
    return apiRequest<T>({
        url,
        method: "PUT",
        data: body ?? {},
        headers: {
            "Content-Type": "application/json",
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
    });
}

export async function apiDelete<T>(url: string, token?: string) {
    return apiRequest<T>({
        url,
        method: "DELETE",
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    });
}

async function apiRequest<T>(config: { url: string; method: "GET" | "POST" | "PUT" | "DELETE"; params?: ApiParams; data?: unknown; headers?: Record<string, string>; timeoutMs?: number }) {
    let response;
    try {
        response = await axios.request<ApiResponse<T>>({
            url: config.url,
            method: config.method,
            params: config.params,
            paramsSerializer: { serialize: (params) => serializeApiParams(params as ApiParams).toString() },
            data: config.data,
            headers: config.headers,
            timeout: config.timeoutMs,
            validateStatus: () => true,
        });
    } catch {
        throw new Error("接口连接失败，请确认后端服务已启动");
    }

    const result = response.data;
    // 401 可能由代理返回纯文本；也要触发身份复核，但不能把普通权限不足直接当作退出。
    const validationCode = result && typeof result === "object" && result.data && typeof result.data === "object" && "validationCode" in result.data ? String(result.data.validationCode) : undefined;
    if (response.status === 401 && typeof window !== "undefined") window.dispatchEvent(new CustomEvent("canvas-session-rejected", { detail: { authorization: config.headers?.Authorization, validationCode, url: config.url } }));
    if (!result || typeof result !== "object") {
        if (response.status === 401) throw new ApiRequestError("登录状态无效，请重新登录", 401);
        throw new Error(response.status === 404 ? "接口不存在，请确认后端服务已启动" : "接口返回异常，请稍后重试");
    }

    const payload = result as ApiResponse<T>;
    if (response.status < 200 || response.status >= 300 || payload.code !== 0) {
        throw new ApiRequestError(payload.msg || "请求失败", response.status, validationCode);
    }

    return prefixApplicationUrls(payload.data);
}

function prefixApplicationUrls<T>(value: T): T {
    if (typeof value === "string") {
        return (/^\/(?:api|prompt-media|brand|banners|icons|script-presets)\//.test(value) ? "/huabu" + value : value) as T;
    }
    if (Array.isArray(value)) return value.map(prefixApplicationUrls) as T;
    if (value && typeof value === "object") {
        return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, prefixApplicationUrls(item)])) as T;
    }
    return value;
}
