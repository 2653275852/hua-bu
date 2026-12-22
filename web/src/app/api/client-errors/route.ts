/**
 * 文件职责：接收并截断客户端页面错误字段，写入服务端日志供故障排查。
 */

import { NextResponse } from "next/server";

function short(value: unknown, limit: number) {
    // Bound untrusted browser fields so a single report cannot create an oversized log entry.
    return typeof value === "string" ? value.slice(0, limit) : "";
}

export async function POST(request: Request) {
    try {
        const input = (await request.json()) as Record<string, unknown>;
        console.error("[client-page-error]", JSON.stringify({
            message: short(input.message, 1000),
            stack: short(input.stack, 8000),
            digest: short(input.digest, 200),
            path: short(input.path, 2000),
            userAgent: short(input.userAgent, 1000),
            occurredAt: short(input.occurredAt, 100),
        }));
    } catch {
        console.error("[client-page-error] invalid payload");
    }
    return NextResponse.json({ ok: true });
}
