"use client";

/** 展示本地 DSH/Codex Agent 的安装说明、连接配置、连接测试和运行状态。 */

import { useEffect, useState } from "react";
import { Button, Input, Tooltip, Typography } from "antd";
import { CircleCheck, Copy, Link2, MessageSquare, PlugZap, TestTube2 } from "lucide-react";
import { useCopyText } from "@/hooks/use-copy-text";
import { canvasThemes } from "@/lib/canvas-theme";
import { useThemeStore } from "@/stores/use-theme-store";
import type { LocalAgentRuntime } from "@/services/api/local-agent";
import type { useLocalAgent } from "../agent/use-local-agent";

const pluginCommand = "codex plugin marketplace add https://github.com/tigerowo/infinite-canvas.git\ncodex plugin add canvas-agent@infinite-canvas";

export function CanvasLocalAgentConnectView({ agent, runtime, onChat }: {
    agent: Pick<ReturnType<typeof useLocalAgent>, "connection" | "status" | "statusDetail" | "error" | "connect" | "disconnect">;
    runtime: LocalAgentRuntime;
    onChat: () => void;
}) {
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const copyText = useCopyText();
    const [draft, setDraft] = useState(agent.connection);
    const [testing, setTesting] = useState(false);
    const [testResult, setTestResult] = useState<"" | "success" | "error">("");
    const [logs, setLogs] = useState<string[]>([]);
    const connected = agent.status === "ready";
    const connecting = agent.status === "connecting";
    const runtimeName = runtime === "dsh" ? "DeepSeek Harness" : "Codex";
    const statusText = { idle: "未连接", connecting: "连接中", ready: "已连接", error: "连接失败" }[agent.status];
    useEffect(() => setDraft(agent.connection), [agent.connection.endpoint, agent.connection.token]);
    useEffect(() => {
        if (!testing) return;
        if (agent.status === "ready") { setTesting(false); setTestResult("success"); }
        if (agent.status === "error") { setTesting(false); setTestResult("error"); }
    }, [agent.status, testing]);
    useEffect(() => {
        if (!connecting && !testing && agent.statusDetail === "等待连接") return;
        const line = new Date().toLocaleTimeString() + "  " + agent.statusDetail;
        setLogs((current) => current.at(-1) === line ? current : [...current.slice(-5), line]);
    }, [agent.statusDetail]);
    const commandBlock = (command: string, label?: string) => (
        <div className="flex items-center gap-2 rounded-md border px-2.5 py-2" style={{ borderColor: theme.node.stroke }}>
            {label ? <span className="shrink-0 text-[11px]" style={{ color: theme.node.muted }}>{label}</span> : null}
            <code className="thin-scrollbar min-w-0 flex-1 overflow-x-auto whitespace-pre text-[11px] leading-5">{command}</code>
            <Tooltip title="复制命令"><Button type="text" size="small" className="!size-6 !min-w-6 shrink-0" style={{ color: theme.node.muted }} icon={<Copy className="size-3.5" />} onClick={() => copyText(command, "命令已复制")} aria-label={label ? `复制${label}命令` : "复制命令"} /></Tooltip>
        </div>
    );
    return (
        <div className="space-y-4 pt-1">
            <p className="text-xs leading-5" style={{ color: theme.node.muted }}>先启动这台电脑上的本地 Agent，再填写一次连接信息。连接成功后即可像普通 Agent 一样对话。</p>
            {runtime === "codex" ? <div className="space-y-2 px-3 py-2.5">
                <h3 className="text-sm font-medium">方式一：在 Codex 中使用插件</h3>
                <p className="text-xs leading-5" style={{ color: theme.node.muted }}>安装本项目的 Infinite Canvas 插件后，让 Codex 打开并连接画布。插件会启动本地 Agent，并自动带入连接信息。</p>
                {commandBlock(pluginCommand)}
                <p className="text-xs leading-5" style={{ color: theme.node.muted }}>安装插件后新建 Codex 对话，说“帮我打开并连接到 Infinite Canvas”。</p>
            </div> : <div className="space-y-2 px-3 py-2.5">
                <h3 className="text-sm font-medium">使用这台电脑上的 DeepSeek Harness</h3>
                <p className="text-xs leading-5" style={{ color: theme.node.muted }}>当前使用 DeepSeek 官方接口。API Key、Provider 和模型统一在 canvas-agent 项目根目录的 .env 中配置。</p>
            </div>}
            {runtime === "codex" ? <div className="space-y-2 rounded-lg border px-3 py-2.5" style={{ borderColor: theme.node.stroke }}>
                <div className="text-xs font-medium">Codex 插件提醒</div>
                <p className="text-xs leading-5" style={{ color: theme.node.muted }}>安装插件或手动添加 MCP 后，画布工具才会进入 Codex 上下文。仅启动本地 Agent 不会安装 MCP。</p>
                {commandBlock("codex plugin remove canvas-agent", "移除插件")}
                {commandBlock("codex mcp remove infinite-canvas", "移除 MCP")}
            </div> : null}
            <div className="rounded-lg border p-3" style={{ borderColor: theme.node.stroke }}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                            <span className="text-sm font-medium">网页连接</span>
                            <span className="inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px]" style={{ borderColor: theme.node.stroke, color: connected ? theme.node.text : theme.node.muted }}><span className="size-1.5 rounded-full bg-current" />{statusText}</span>
                        </div>
                        <p className="mt-1 text-xs leading-5" style={{ color: theme.node.muted }}>自动使用插件带入或已保存的连接信息，也可手动填写。</p>
                    </div>
                    <Button type={connected || connecting ? "default" : "primary"} icon={<PlugZap className="size-4" />} onClick={async () => {
                        if (connected || connecting) agent.disconnect();
                        else {
                            if (await agent.connect(draft)) onChat();
                        }
                    }}>{connected || connecting ? "断开" : "连接"}</Button>
                </div>
                <div className="mt-3 grid gap-3">
                    <label className="grid gap-1.5">
                        <span className="flex items-center gap-1.5 text-xs" style={{ color: theme.node.muted }}><Link2 className="size-3.5" />本地地址 <span className="opacity-70">Local URL</span></span>
                        <Input size="large" prefix={<Link2 className="mr-1 size-4" style={{ color: theme.node.faint }} />} aria-label="本地 Agent 地址" value={draft.endpoint} onChange={(event) => setDraft((current) => ({ ...current, endpoint: event.target.value }))} placeholder="http://127.0.0.1:3210" status={draft.endpoint.includes(":3000") ? "warning" : undefined} />
                        {draft.endpoint.includes(":3000") ? <Typography.Text type="warning" className="!text-xs">3000 是网页端口，Agent 地址应为 http://127.0.0.1:3210</Typography.Text> : null}
                    </label>
                    <Button icon={<TestTube2 className="size-4" />} loading={testing} disabled={connecting && !testing} onClick={async () => {
                        setTestResult("");
                        setLogs([]);
                        setTesting(true);
                        // 测试连接时纠正常见网页/旧 Agent 端口误填，实际服务默认监听 3210。
                        const target = { ...draft, endpoint: draft.endpoint.replace(/:(3000|3211)\/?$/, ":3210") };
                        if (target.endpoint !== draft.endpoint) setDraft(target);
                        const started = await agent.connect(target);
                        if (!started) { setTesting(false); setTestResult("error"); }
                    }}>测试连接</Button>
                    {(testing || logs.length > 0) ? <div className="rounded-md border px-3 py-2 font-mono text-[11px] leading-5" style={{ borderColor: theme.node.stroke, color: theme.node.muted }}>{logs.map((line) => <div key={line}>{line}</div>)}</div> : null}
                    {testResult === "success" ? <Typography.Text type="success" className="!flex items-center gap-1.5 !text-xs"><CircleCheck className="size-4" />连接测试成功，Agent 与 {runtimeName} 均可用</Typography.Text> : null}
                    {agent.error ? <Typography.Text type="danger" role="alert" className="!text-xs leading-5">{testResult === "error" ? "连接测试失败：" : ""}{agent.error}</Typography.Text> : null}
                    {connected ? <Button type="primary" icon={<MessageSquare className="size-4" />} onClick={onChat}>开始 {runtimeName} 对话</Button> : null}
                </div>
            </div>
        </div>
    );
}
