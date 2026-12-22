/** Routes registered Agent actions to the Skill provider or the canvas executor. */

import type { CanvasAgentAction, CanvasAgentToolResult } from "./canvas-agent-tools";
import { canvasAgentToolRegistryEntry } from "./canvas-agent-tools";

export async function dispatchCanvasAgentTool(
    action: CanvasAgentAction,
    handlers: {
        skill: (action: CanvasAgentAction) => Promise<CanvasAgentToolResult>;
        canvas: (action: CanvasAgentAction) => Promise<CanvasAgentToolResult>;
    },
): Promise<CanvasAgentToolResult> {
    const entry = canvasAgentToolRegistryEntry(action.name);
    if (!entry) return { ok: false, code: "tool_not_registered", message: `工具 ${action.name} 未注册，未执行。` };
    return entry.handler === "skill" ? handlers.skill(action) : handlers.canvas(action);
}
