import { CodexClient } from "./runtimes/codex.mjs";
import { DeepSeekHarnessClient } from "./runtimes/deepseek-harness.mjs";

export const LOCAL_AGENT_RUNTIMES = new Set(["codex", "dsh"]);

export const LOCAL_AGENT_RUNTIME_INFO = [
    { id: "codex", name: "Codex", available: true },
    { id: "dsh", name: "DeepSeek Harness", available: true },
];

export function createLocalAgentRuntime(runtime, options) {
    if (runtime === "codex") return new CodexClient(options.emit);
    if (runtime === "dsh") return new DeepSeekHarnessClient(options);
    throw new Error("不支持的本地 Agent Runtime");
}
