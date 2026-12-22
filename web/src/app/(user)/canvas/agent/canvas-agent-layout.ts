/** Agent专用布局：按实际来源就近落位，对齐48单位画布网格，并以真实尺寸避让。 */
import { CanvasNodeType, type CanvasConnection, type CanvasNodeData, type Position } from "../types";

export const AGENT_GRID_SIZE = 48;
const GAP = 96;
const ARRANGE_GAP = 0;
const ceilGrid = (value: number) => Math.ceil(value / AGENT_GRID_SIZE) * AGENT_GRID_SIZE;
const finiteSize = (value: number) => Number.isFinite(value) && value > 0 ? value : AGENT_GRID_SIZE;
type Rect = Position & { width: number; height: number };
type Layout = "grid" | "row" | "column";

function intersects(a: Rect, b: Rect, gap = GAP) {
    return a.x < b.x + b.width + gap && a.x + a.width + gap > b.x && a.y < b.y + b.height + gap && a.y + a.height + gap > b.y;
}

function parentOf(node: CanvasNodeData, byId: Map<string, CanvasNodeData>) {
    const parentId = node.metadata?.batchRootId && byId.has(node.metadata.batchRootId) ? node.metadata.batchRootId : node.metadata?.groupId;
    return parentId ? byId.get(parentId) : undefined;
}

function topOwner(node: CanvasNodeData, byId: Map<string, CanvasNodeData>) {
    const seen = new Set([node.id]);
    let owner = node;
    for (let parent = parentOf(owner, byId); parent && !seen.has(parent.id); parent = parentOf(owner, byId)) {
        seen.add(parent.id);
        owner = parent;
    }
    return owner;
}

function visibleNodes(nodes: CanvasNodeData[]) {
    const byId = new Map(nodes.map(node => [node.id, node]));
    return nodes.filter(node => {
        const root = node.metadata?.batchRootId ? byId.get(node.metadata.batchRootId) : undefined;
        return !root || root.metadata?.imageBatchExpanded;
    });
}

function obstacles(nodes: CanvasNodeData[], excluded: Set<string>) {
    return visibleNodes(nodes).filter(node => !excluded.has(node.id)).map(node => ({ ...node.position, width: finiteSize(node.width), height: finiteSize(node.height) }));
}

// Scan shelves from a stable origin rather than chasing the last-created/rightmost node forever.
function freeSlot(origin: Position, size: { width: number; height: number }, occupied: Rect[], columns: number, columnWidth = size.width) {
    let y = ceilGrid(origin.y);
    const x0 = ceilGrid(origin.x);
    const stride = ceilGrid(columnWidth + GAP);
    for (let row = 0; row <= occupied.length + 1; row++) {
        let nextY = Infinity;
        for (let col = 0; col < columns; col++) {
            const rect = { x: x0 + col * stride, y, ...size };
            const collisions = occupied.filter(other => intersects(rect, other));
            if (!collisions.length) return { x: rect.x, y: rect.y };
            nextY = Math.min(nextY, ...collisions.map(other => ceilGrid(other.y + other.height + GAP)));
        }
        y = Math.max(y + AGENT_GRID_SIZE, nextY);
    }
    // All obstacles are finite: below their bottom edge there is always a free shelf.
    return { x: x0, y: ceilGrid(Math.max(y, ...occupied.map(rect => rect.y + rect.height + GAP))) };
}

export function agentNodeCenter(nodes: CanvasNodeData[], connections: CanvasConnection[], type: CanvasNodeType, size: { width: number; height: number }, sourceNodes: CanvasNodeData[], fallbackCenter: Position): Position {
    const actualSize = { width: finiteSize(size.width), height: finiteSize(size.height) };
    const byId = new Map(nodes.map(node => [node.id, node]));
    const sources = [...new Map(sourceNodes.map(node => { const owner = topOwner(node, byId); return [owner.id, owner] as const; })).values()];
    const sourceKey = [...new Set(sourceNodes.map(node => node.id))].sort().join("|");
    const incoming = new Map<string, string[]>();
    for (const edge of connections) incoming.set(edge.toNodeId, [...(incoming.get(edge.toNodeId) || []), edge.fromNodeId]);
    const peers = nodes.filter(node => node.type === type && node.metadata?.creationSource === "agent" && !node.metadata?.groupId && !node.metadata?.batchRootId
        && [...new Set(incoming.get(node.id) || [])].sort().join("|") === sourceKey);
    let origin: Position;
    if (peers.length) origin = { x: Math.min(...peers.map(node => node.position.x)), y: Math.min(...peers.map(node => node.position.y)) };
    else if (sources.length) origin = { x: Math.max(...sources.map(node => node.position.x + node.width)) + GAP, y: Math.min(...sources.map(node => node.position.y)) };
    else origin = { x: fallbackCenter.x - actualSize.width / 2, y: fallbackCenter.y - actualSize.height / 2 };
    const position = freeSlot(origin, actualSize, obstacles(nodes, new Set()), 3, Math.max(actualSize.width, ...peers.map(node => node.width)));
    return { x: position.x + actualSize.width / 2, y: position.y + actualSize.height / 2 };
}

export function arrangeAgentNodes(nodes: CanvasNodeData[], requestedIds: string[], layout: Layout = "grid", requestedColumns?: number) {
    const byId = new Map(nodes.map(node => [node.id, node]));
    const ids = requestedIds.length ? [...new Set(requestedIds)] : nodes.filter(node => !parentOf(node, byId)).map(node => node.id);
    const requested = new Set(ids);
    // An explicitly selected ancestor owns the movement; descendants must not move twice.
    const targets = ids.map(id => byId.get(id)).filter((node): node is CanvasNodeData => Boolean(node)).filter(node => {
        const seen = new Set([node.id]);
        for (let parent = parentOf(node, byId); parent && !seen.has(parent.id); parent = parentOf(parent, byId)) {
            if (requested.has(parent.id)) return false;
            seen.add(parent.id);
        }
        return true;
    });
    if (!targets.length) return { nodes, arrangedNodeIds: [], movedNodeIds: [] };
    const targetIds = new Set(targets.map(node => node.id));
    const ownerFor = (node: CanvasNodeData) => {
        const seen = new Set<string>();
        let owner: CanvasNodeData | undefined = node;
        while (owner && !seen.has(owner.id)) {
            if (targetIds.has(owner.id)) return owner;
            seen.add(owner.id); owner = parentOf(owner, byId);
        }
        return undefined;
    };
    const owners = new Map(nodes.map(node => [node.id, ownerFor(node)]));
    const movingIds = new Set(nodes.filter(node => owners.get(node.id)).map(node => node.id));
    // Each group/batch travels with all descendants, including expanded batch children.
    const visible = new Set(visibleNodes(nodes).map(node => node.id));
    const families = new Map<string, CanvasNodeData[]>();
    for (const node of nodes) {
        const owner = owners.get(node.id);
        if (owner && (visible.has(node.id) || node.id === owner.id)) families.set(owner.id, [...(families.get(owner.id) || []), node]);
    }
    const footprints = targets.map(target => {
        const family = families.get(target.id)!;
        const left = Math.min(...family.map(node => node.position.x));
        const top = Math.min(...family.map(node => node.position.y));
        return { target, left, top, width: Math.max(...family.map(node => node.position.x + node.width)) - left, height: Math.max(...family.map(node => node.position.y + node.height)) - top };
    });
    const columns = layout === "row" ? targets.length : layout === "column" ? 1 : Math.min(targets.length, requestedColumns || Math.min(6, Math.ceil(Math.sqrt(targets.length))));
    const startX = ceilGrid(Math.min(...footprints.map(rect => rect.left)));
    let y = ceilGrid(Math.min(...footprints.map(rect => rect.top)));
    const planned: Rect[] = [];
    for (let start = 0; start < footprints.length; start += columns) {
        let x = startX;
        const row = footprints.slice(start, start + columns);
        row.forEach(rect => { planned.push({ x, y, width: rect.width, height: rect.height }); x += ceilGrid(rect.width + ARRANGE_GAP); });
        y += ceilGrid(Math.max(...row.map(rect => rect.height)) + ARRANGE_GAP);
    }
    // Move the requested block as a whole to avoid unrelated nodes; preserve its reading order.
    const block = { width: Math.max(...planned.map(rect => rect.x + rect.width)) - startX, height: Math.max(...planned.map(rect => rect.y + rect.height)) - planned[0].y };
    const excluded = new Set(movingIds);
    // When arranging children within a group, its container is not an obstacle.
    for (const target of targets) {
        const seen = new Set<string>();
        for (let parent = parentOf(target, byId); parent && !seen.has(parent.id); parent = parentOf(parent, byId)) { excluded.add(parent.id); seen.add(parent.id); }
    }
    const outside = obstacles(nodes, excluded);
    const sharedGroup = parentOf(targets[0], byId);
    const compactWithinGroup = sharedGroup?.type === CanvasNodeType.Group && targets.every(target => parentOf(target, byId)?.id === sharedGroup.id);
    const localBlock = { ...planned[0], ...block };
    const fitsGroup = compactWithinGroup
        && localBlock.x >= sharedGroup.position.x
        && localBlock.y >= sharedGroup.position.y
        && localBlock.x + localBlock.width <= sharedGroup.position.x + sharedGroup.width
        && localBlock.y + localBlock.height <= sharedGroup.position.y + sharedGroup.height;
    const origin = fitsGroup && !outside.some(rect => intersects(localBlock, rect, 0))
        ? planned[0]
        : freeSlot(planned[0], block, outside, 1);
    const offsets = new Map(footprints.map((rect, index) => [rect.target.id, { x: planned[index].x - rect.left + origin.x - startX, y: planned[index].y - rect.top + origin.y - planned[0].y }]));
    let moved = nodes.map(node => {
        const owner = owners.get(node.id); const delta = owner && offsets.get(owner.id);
        return delta && (delta.x || delta.y) ? { ...node, position: { x: node.position.x + delta.x, y: node.position.y + delta.y } } : node;
    });
    // Rearranging selected children may change their extent; refit only related ancestor frames.
    const ancestors = new Set<string>();
    for (const target of targets) {
        const seen = new Set<string>();
        for (let parent = parentOf(target, byId); parent && !seen.has(parent.id); parent = parentOf(parent, byId)) {
            if (parent.type === CanvasNodeType.Group && !targetIds.has(parent.id)) ancestors.add(parent.id);
            seen.add(parent.id);
        }
    }
    const refit = (id: string, visiting = new Set<string>()) => {
        if (visiting.has(id)) return;
        visiting.add(id);
        for (const child of moved.filter(node => node.metadata?.groupId === id && ancestors.has(node.id))) refit(child.id, visiting);
        const children = moved.filter(node => node.metadata?.groupId === id);
        if (!children.length) return;
        const left = Math.min(...children.map(node => node.position.x)) - 24;
        const top = Math.min(...children.map(node => node.position.y)) - 24;
        const right = Math.max(...children.map(node => node.position.x + node.width)) + 24;
        const bottom = Math.max(...children.map(node => node.position.y + node.height)) + 24;
        moved = moved.map(node => node.id === id && (node.position.x !== left || node.position.y !== top || node.width !== right - left || node.height !== bottom - top)
            ? { ...node, position: { x: left, y: top }, width: right - left, height: bottom - top } : node);
    };
    for (const id of ancestors) refit(id);
    return { nodes: moved, arrangedNodeIds: targets.map(node => node.id), movedNodeIds: moved.filter((node, index) => node !== nodes[index]).map(node => node.id) };
}
