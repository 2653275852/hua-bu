import { randomUUID } from "node:crypto";

export function readLocalAgentConfig() {
    const port = Number(process.env.CANVAS_AGENT_PORT || 3210);
    return {
        port,
        token: process.env.CANVAS_AGENT_TOKEN || "",
        serviceId: process.env.CANVAS_AGENT_SERVICE_ID || "",
        origins: process.env.CANVAS_AGENT_ORIGINS?.split(",").map((value) => value.trim()).filter(Boolean) || [],
    };
}

export function loadLocalAgentSettings(mode) {
    const saved = readLocalAgentConfig();
    const token = saved.token;
    if (mode !== "mcp" && (typeof token !== "string" || token.length < 32)) throw new Error("请在 Agent 项目根目录 .env 中配置至少 32 位的 CANVAS_AGENT_TOKEN");
    const port = saved.port;
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("本地服务端口无效");
    return {
        endpoint: "http://127.0.0.1:" + port,
        origins: new Set(saved.origins),
        port,
        serviceId: saved.serviceId || randomUUID(),
        token,
    };
}
