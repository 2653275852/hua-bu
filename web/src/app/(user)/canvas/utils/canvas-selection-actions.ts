/**
 * 文件职责：解析批量选择中的实际素材、可用引用源和节点布局操作。
 */

import { CanvasNodeType, type CanvasNodeData, type Position } from "../types";
import { getNodeBounds, GROUP_PADDING } from "./canvas-group";

export type SelectionLayout = "grid" | "row" | "column" | "left" | "center" | "right" | "top" | "middle" | "bottom" | "horizontal" | "vertical";

export function selectionContents(nodes: CanvasNodeData[], selectedIds: Set<string>) {
    const included = new Set(selectedIds);
    // Expand nested groups first, then omit batch children whose root already represents the same output set.
    for (let changed = true; changed;) {
        changed = false;
        for (const node of nodes) {
            if (node.metadata?.groupId && included.has(node.metadata.groupId) && !included.has(node.id)) {
                included.add(node.id);
                changed = true;
            }
        }
    }
    return nodes.filter((node) => included.has(node.id) && node.type !== CanvasNodeType.Group && !(node.metadata?.batchRootId && included.has(node.metadata.batchRootId)));
}

export function selectionReferenceSources(nodes: CanvasNodeData[], target: CanvasNodeType) {
    const hasContent = (node: CanvasNodeData) => Boolean(node.metadata?.content);
    const image = (node: CanvasNodeData) => node.type === CanvasNodeType.Image || node.type === CanvasNodeType.Panorama;
    return nodes.filter((node) => {
        if (node.type === CanvasNodeType.Text) return Boolean(node.metadata?.content || node.metadata?.prompt) && target !== CanvasNodeType.Composition;
        if (!hasContent(node)) return false;
        if (target === CanvasNodeType.Text || target === CanvasNodeType.Image || target === CanvasNodeType.Panorama) return image(node);
        if (target === CanvasNodeType.Audio) return node.type === CanvasNodeType.Audio;
        if (target === CanvasNodeType.Composition) return node.type === CanvasNodeType.Video || node.type === CanvasNodeType.Composition || node.type === CanvasNodeType.Audio;
        return image(node) || node.type === CanvasNodeType.Video || node.type === CanvasNodeType.Composition || node.type === CanvasNodeType.Audio;
    });
}

export function layoutSelection(nodes: CanvasNodeData[], selectedIds: Set<string>, layout: SelectionLayout): CanvasNodeData[] {
    const selectedGroups = new Set(nodes.filter((node) => selectedIds.has(node.id) && node.type === CanvasNodeType.Group).map((node) => node.id));
    const candidates = selectedGroups.size === 1 && selectedIds.size === 1
        ? nodes.filter((node) => node.metadata?.groupId && selectedGroups.has(node.metadata.groupId))
        : nodes.filter((node) => selectedIds.has(node.id) && !selectedGroups.has(node.metadata?.groupId || ""));
    if (candidates.length < 2) return nodes;
    const bounds = getNodeBounds(candidates);
    const ordered = [...candidates].sort((a, b) => Math.abs(a.position.y - b.position.y) < 24 ? a.position.x - b.position.x : a.position.y - b.position.y);
    const positions = new Map<string, Position>();
    const gap = 48;
    if (["grid", "row", "column"].includes(layout)) {
        const columns = layout === "row" ? ordered.length : layout === "column" ? 1 : Math.ceil(Math.sqrt(ordered.length));
        const widths = Array.from({ length: columns }, (_, index) => Math.max(...ordered.filter((_, i) => i % columns === index).map((node) => node.width)));
        let y = bounds.top;
        for (let start = 0; start < ordered.length; start += columns) {
            const row = ordered.slice(start, start + columns);
            let x = bounds.left;
            row.forEach((node, index) => { positions.set(node.id, { x, y }); x += widths[index] + gap; });
            y += Math.max(...row.map((node) => node.height)) + gap;
        }
    } else if (layout === "horizontal" || layout === "vertical") {
        if (ordered.length < 3) return nodes;
        const horizontal = layout === "horizontal";
        const axis = horizontal ? "x" : "y";
        const size = horizontal ? "width" : "height";
        const sorted = [...ordered].sort((a, b) => a.position[axis] - b.position[axis]);
        const first = sorted[0].position[axis];
        const last = sorted[sorted.length - 1];
        const spacing = Math.max(0, (last.position[axis] + last[size] - first - sorted.reduce((sum, node) => sum + node[size], 0)) / (sorted.length - 1));
        let position = first;
        sorted.forEach((node) => { positions.set(node.id, { ...node.position, [axis]: position }); position += node[size] + spacing; });
    } else {
        ordered.forEach((node) => {
            const p = { ...node.position };
            if (layout === "left") p.x = bounds.left;
            if (layout === "center") p.x = (bounds.left + bounds.right - node.width) / 2;
            if (layout === "right") p.x = bounds.right - node.width;
            if (layout === "top") p.y = bounds.top;
            if (layout === "middle") p.y = (bounds.top + bounds.bottom - node.height) / 2;
            if (layout === "bottom") p.y = bounds.bottom - node.height;
            positions.set(node.id, p);
        });
    }
    const original = new Map(nodes.map((node) => [node.id, node]));
    const moved = nodes.map((node) => {
        const direct = positions.get(node.id);
        if (direct) return { ...node, position: direct };
        const visited = new Set<string>();
        let parentId = node.metadata?.groupId;
        while (parentId && !visited.has(parentId)) {
            visited.add(parentId);
            const parent = original.get(parentId);
            const parentPosition = positions.get(parentId);
            if (parent && parentPosition) return { ...node, position: { x: node.position.x + parentPosition.x - parent.position.x, y: node.position.y + parentPosition.y - parent.position.y } };
            parentId = parent?.metadata?.groupId;
        }
        return node;
    });
    // Fit the selected group around its newly arranged immediate children.
    return moved.map((node) => {
        if (selectedGroups.size !== 1 || selectedIds.size !== 1 || !selectedGroups.has(node.id)) return node;
        const children = moved.filter((child) => child.metadata?.groupId === node.id);
        if (!children.length) return node;
        const b = getNodeBounds(children);
        return { ...node, position: { x: b.left - GROUP_PADDING, y: b.top - GROUP_PADDING }, width: b.right - b.left + GROUP_PADDING * 2, height: b.bottom - b.top + GROUP_PADDING * 2 };
    });
}
