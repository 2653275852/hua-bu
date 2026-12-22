/** Keep only connection paths whose cubic curve can intersect the current canvas viewport. */

import type { CanvasConnection, CanvasNodeData } from "../types";

export type CanvasWorldBounds = { left: number; top: number; right: number; bottom: number };

export function visibleCanvasConnections(
    connections: CanvasConnection[],
    nodesById: Map<string, CanvasNodeData>,
    bounds: CanvasWorldBounds,
    hiddenNodeIds: Set<string>,
    pinnedConnectionIds: Set<string>,
) {
    return connections.filter((connection) => {
        if (hiddenNodeIds.has(connection.fromNodeId) || hiddenNodeIds.has(connection.toNodeId)) return false;
        if (pinnedConnectionIds.has(connection.id)) return true;

        const from = nodesById.get(connection.fromNodeId);
        const to = nodesById.get(connection.toNodeId);
        if (!from || !to) return false;

        const startX = from.position.x + from.width;
        const startY = from.position.y + from.height / 2;
        const endX = to.position.x;
        const endY = to.position.y + to.height / 2;
        const curvature = Math.max(Math.abs(endX - startX) * 0.5, 50);

        // The Bezier curve stays inside the convex hull of its four control points.
        const minX = Math.min(startX, startX + curvature, endX - curvature, endX) - 12;
        const maxX = Math.max(startX, startX + curvature, endX - curvature, endX) + 12;
        const minY = Math.min(startY, endY) - 12;
        const maxY = Math.max(startY, endY) + 12;
        return minX <= bounds.right && maxX >= bounds.left && minY <= bounds.bottom && maxY >= bounds.top;
    });
}
