import { NextRequest } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function proxy(request: NextRequest, context: { params: Promise<{ path: string[] }> }) {
    const base = process.env.STUDIO_API_BASE_URL;
    if (!base) return Response.json({ error: "新版创作后端尚未配置 STUDIO_API_BASE_URL" }, { status: 503 });
    const { path } = await context.params;
    const headers = new Headers({ "Content-Type": "application/json" });
    const authorization = request.headers.get("authorization");
    if (authorization) headers.set("Authorization", authorization);
    try {
        const response = await fetch(`${base.replace(/\/$/, "")}/${path.map(encodeURIComponent).join("/")}${request.nextUrl.search}`, {
            method: request.method, headers, body: ["GET", "HEAD"].includes(request.method) ? undefined : await request.text(),
            cache: "no-store", signal: AbortSignal.timeout(20000),
        });
        return new Response(response.body, { status: response.status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
    } catch {
        return Response.json({ error: "新版创作服务暂时无法连接" }, { status: 502 });
    }
}
export { proxy as GET, proxy as POST, proxy as PATCH };
