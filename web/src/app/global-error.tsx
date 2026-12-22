"use client";

/**
 * 文件职责：上报未捕获的全局页面异常，并限频尝试一次整页恢复。
 */

import { useEffect } from "react";

const recoveryKey = "infinite-canvas-global-error-recovery";

export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
    useEffect(() => {
        const payload = {
            message: error.message || "未知页面异常",
            stack: error.stack || "",
            digest: error.digest || "",
            path: window.location.href,
            userAgent: navigator.userAgent,
            occurredAt: new Date().toISOString(),
        };
        void fetch("/huabu/api/client-errors", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
            keepalive: true,
        }).catch(() => undefined);

        const now = Date.now();
        const previous = Number(sessionStorage.getItem(recoveryKey) || 0);
        // A session-scoped cooldown prevents a persistent crash from triggering an endless reload loop.
        if (!previous || now - previous > 60_000) {
            sessionStorage.setItem(recoveryKey, String(now));
            const timer = window.setTimeout(() => window.location.reload(), 800);
            return () => window.clearTimeout(timer);
        }
    }, [error]);

    return (
        <html lang="zh-CN">
            <body style={{ margin: 0, fontFamily: "system-ui, sans-serif", background: "#fafafa", color: "#1c1917" }}>
                <main style={{ minHeight: "100vh", display: "grid", placeItems: "center", padding: 24 }}>
                    <section style={{ width: "min(440px, 100%)", border: "1px solid #e7e5e4", borderRadius: 16, background: "white", padding: 28 }}>
                        <h1 style={{ margin: 0, fontSize: 22 }}>页面运行异常</h1>
                        <p style={{ margin: "12px 0 20px", color: "#78716c", lineHeight: 1.6 }}>系统会自动尝试恢复一次。若仍停留在此页，请点击重新加载；画布本机草稿会继续保留。</p>
                        <div style={{ display: "flex", gap: 10 }}>
                            <button onClick={() => window.location.reload()} style={{ border: 0, borderRadius: 8, padding: "10px 16px", background: "#1c1917", color: "white", cursor: "pointer" }}>重新加载</button>
                            <button onClick={reset} style={{ border: "1px solid #d6d3d1", borderRadius: 8, padding: "10px 16px", background: "white", cursor: "pointer" }}>重试页面</button>
                        </div>
                        {error.digest ? <p style={{ margin: "18px 0 0", color: "#a8a29e", fontSize: 12 }}>错误编号：{error.digest}</p> : null}
                    </section>
                </main>
            </body>
        </html>
    );
}
