/**
 * 文件职责：把画布请求转发到已配置的本机 Agent，并支持服务器端禁用该入口。
 */

import type { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

async function proxy(request: NextRequest, context: { params: Promise<{ path: string[] }> }) {
    // Hosted deployments can disable browser access to the local-agent bridge entirely.
    if (process.env.CANVAS_AGENT_PROXY_DISABLED === "1") return Response.json({ error: "服务器版请连接本机 Windows Agent" }, { status: 404 });
    const { path } = await context.params;
    const agentBaseUrl = process.env.AGENT_BASE_URL || "http://127.0.0.1:3210";
    const target = new URL(path.join("/"), agentBaseUrl.endsWith("/") ? agentBaseUrl : agentBaseUrl + "/");
    target.search = request.nextUrl.search;
    const headers = new Headers(request.headers);
    for (const name of ["host", "origin", "content-length", "connection", "expect", "keep-alive", "transfer-encoding", "upgrade"]) headers.delete(name);
    const response = await fetch(target, {
        method: request.method,
        headers,
        body: request.method === "GET" || request.method === "HEAD" ? undefined : request.body,
        duplex: "half",
        cache: "no-store",
    });
    const responseHeaders = new Headers(response.headers);
    responseHeaders.delete("content-encoding");
    responseHeaders.delete("content-length");
    return new Response(response.body, { status: response.status, headers: responseHeaders });
}

export const GET = proxy;
export const POST = proxy;
export const OPTIONS = proxy;
