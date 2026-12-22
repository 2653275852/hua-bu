/**
 * 文件职责：按视口宽度计算侧栏、Agent 面板和画布可用空间，避免面板挤出视口。
 */

export const SIDE_PANEL_MIN_WIDTH = 200;
export const AGENT_PANEL_MIN_WIDTH = 300;

/** Keep the canvas usable without discarding the user's preferred panel widths. */
export function canvasPanelLayout(viewportWidth: number, side: { open: boolean; width: number }, agent: { open: boolean; width: number }) {
    const viewport = Math.max(0, viewportWidth);
    // Reserve a readable canvas area first, then proportionally shrink saved panel preferences when space is tight.
    const canvasMin = Math.min(440, viewport * 0.65);
    const budget = Math.max(0, viewport - canvasMin - 2);
    const leftMin = side.open ? SIDE_PANEL_MIN_WIDTH : 0;
    const rightMin = agent.open ? AGENT_PANEL_MIN_WIDTH : 0;
    const left = side.open ? Math.max(leftMin, Number.isFinite(side.width) ? side.width : 280) : 0;
    const right = agent.open ? Math.max(rightMin, Number.isFinite(agent.width) ? agent.width : 464) : 0;
    const minimum = leftMin + rightMin;
    const extra = Math.max(0, left + right - minimum);
    const scale = extra ? Math.min(1, Math.max(0, budget - minimum) / extra) : 0;
    const compact = minimum > budget ? budget / minimum : 1;
    const sideWidth = Math.floor((leftMin + (left - leftMin) * scale) * compact);
    const agentWidth = Math.floor((rightMin + (right - rightMin) * scale) * compact);
    return {
        sideWidth,
        agentWidth,
        sideMax: Math.max(sideWidth, Math.floor(budget - agentWidth)),
        agentMax: Math.max(agentWidth, Math.floor(budget - sideWidth)),
    };
}
