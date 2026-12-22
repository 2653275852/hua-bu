/**
 * 文件职责：安全代理 ComfyUI 输出文件，支持 Range/HEAD 访问且不缓存用户媒体。
 */

import type { NextRequest } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function output(request: NextRequest, context: { params: Promise<{ id: string }> }) {
    const { id } = await context.params;
    // Accept only ComfyUI history IDs; never let this route become an arbitrary path proxy.
    if (!/^[a-f\d]{32}$/i.test(id)) return new Response(null, { status: 404 });
    const base = process.env.COMFY_OUTPUT_BASE_URL;
    if (!base) return new Response("ComfyUI 结果代理未配置", { status: 503 });
    const headers = new Headers();
    for (const name of ["Range", "If-Range"]) {
        const value = request.headers.get(name);
        if (value) headers.set(name, value);
    }
    try {
        const response = await fetch(`${base.replace(/\/$/, "")}/outputs/${id}`, { method: request.method, headers, cache: "no-store", redirect: "error", signal: request.signal });
        const result = new Headers();
        for (const name of ["Content-Type", "Content-Length", "Content-Range", "Accept-Ranges", "ETag", "Last-Modified", "Content-Disposition"]) {
            const value = response.headers.get(name);
            if (value) result.set(name, value);
        }
        result.set("Cache-Control", "private, no-store");
        return new Response(request.method === "HEAD" ? null : response.body, { status: response.status, headers: result });
    } catch {
        return new Response("ComfyUI 结果服务暂时不可用", { status: 502 });
    }
}

export const GET = output;
export const HEAD = output;
