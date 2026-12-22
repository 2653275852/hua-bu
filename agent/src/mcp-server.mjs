import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { readLocalAgentConfig } from "./config.mjs";
import { LOCAL_AGENT_RUNTIMES } from "./runtime-registry.mjs";

export async function startCanvasMcp() {
    const clientId = process.env.CANVAS_AGENT_CLIENT_ID || "";
    const source = LOCAL_AGENT_RUNTIMES.has(process.env.CANVAS_AGENT_SOURCE) ? process.env.CANVAS_AGENT_SOURCE : "external";
    const generation = Number(process.env.CANVAS_AGENT_GENERATION || 0);
    async function request(path, body, signal) {
        const config = readLocalAgentConfig();
        const requestToken = process.env.CANVAS_AGENT_TOKEN || config?.token;
        if (!requestToken) throw new Error("请先启动本地 Canvas Agent 服务");
        const url = "http://127.0.0.1:" + (process.env.CANVAS_AGENT_PORT || config?.port || 3210);
        const response = await fetch(url + path, {
            method: body ? "POST" : "GET",
            headers: { "Content-Type": "application/json", "x-canvas-agent-token": requestToken },
            body: body ? JSON.stringify({ ...body, clientId, source, generation }) : undefined,
            signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(95000)]) : AbortSignal.timeout(95000),
        });
        const value = await response.json();
        if (!response.ok) throw new Error(value.error || "画布连接失败");
        return value;
    }
    const server = new Server({ name: "infinite-canvas", version: "0.1.0" }, { capabilities: { tools: { listChanged: true } } });
    const toolsPath = "/tools?clientId=" + encodeURIComponent(clientId);
    server.setRequestHandler(ListToolsRequestSchema, async () => {
        try {
            const tools = await request(toolsPath);
            return { tools: LOCAL_AGENT_RUNTIMES.has(source) ? tools : tools.filter(({ name }) => !["set_agent_state", "list_skills", "read_skill", "read_skill_file"].includes(name)) };
        } catch { return { tools: [] }; }
    });
    server.setRequestHandler(CallToolRequestSchema, async ({ params }, { signal }) => {
        try {
            const result = await request("/tools/call", { name: params.name, arguments: params.arguments || {} }, signal);
            return { isError: result?.ok === false, content: [{ type: "text", text: JSON.stringify(result) }] };
        } catch (error) {
            return { isError: true, content: [{ type: "text", text: error.message }] };
        }
    });
    let retry;
    let closed = false;
    async function announceTools() {
        try {
            const tools = await request(toolsPath);
            if (!tools.length) throw new Error("等待画布连接");
            if (!closed) await server.notification({ method: "notifications/tools/list_changed" });
        } catch {
            if (!closed) retry = setTimeout(announceTools, 2000);
        }
    }
    server.oninitialized = () => { void announceTools(); };
    server.onclose = () => { closed = true; clearTimeout(retry); };
    await server.connect(new StdioServerTransport());
}
