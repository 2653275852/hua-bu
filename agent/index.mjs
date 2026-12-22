#!/usr/bin/env node
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";
import { loadLocalAgentSettings } from "./src/config.mjs";
import { startLocalAgentServer } from "./src/local-server.mjs";
import { startCanvasMcp } from "./src/mcp-server.mjs";

const entry = fileURLToPath(import.meta.url);
const workspace = dirname(entry);
const envFile = resolve(workspace, ".env");
if (existsSync(envFile)) Object.assign(process.env, parseEnv(readFileSync(envFile, "utf8").replace(/^\uFEFF/, "")));
const mode = process.argv[2];
const settings = loadLocalAgentSettings(mode);

async function openCanvas() {
    const target = URL.canParse(process.argv[3] || "") ? new URL(process.argv[3]) : null;
    if (!target || !["http:", "https:"].includes(target.protocol) || target.username || target.password || !/^\/canvas\/[^/]+\/?$/.test(target.pathname)) throw new Error("请提供实际画布的 HTTP(S) 地址");
    const browser = process.argv[4];
    if (!["chrome", "edge", "firefox", "brave", "default"].includes(browser)) throw new Error("请指定原画布浏览器：chrome、edge、firefox、brave 或 default");
    const params = new URLSearchParams(target.hash.slice(1));
    params.set("agentUrl", settings.endpoint);
    params.set("agentToken", settings.token);
    target.hash = params.toString();
    const { default: open, apps } = await import("open");
    try {
        await open(target.href, { app: { name: browser === "default" ? apps.browser : apps[browser], arguments: process.argv.slice(5) } });
    } catch (error) {
        throw new Error("打开浏览器失败，请检查原浏览器、配置和启动权限" + (error.code ? "：" + error.code : ""));
    }
    console.log("已请求浏览器打开原画布，等待 MCP 确认连接");
}

if (mode === "config") console.log(JSON.stringify({ url: settings.endpoint, token: settings.token, origins: [...settings.origins] }));
else if (mode === "open") await openCanvas();
else if (mode === "mcp") await startCanvasMcp();
else startLocalAgentServer({ entry, settings, workspace });
