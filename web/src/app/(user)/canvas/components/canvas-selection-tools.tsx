"use client";

/** 提供画布多选/分组工具栏、批量操作及基于选中素材创建新节点的入口。 */

import { Dropdown } from "antd";
import { AlignCenterHorizontal, AlignCenterVertical, AlignEndHorizontal, AlignEndVertical, AlignStartHorizontal, AlignStartVertical, ArrowRight, ChevronDown, Clapperboard, Columns3, Copy, Download, FolderPlus, Globe2, Grid2X2, Group, ImageIcon, LoaderCircle, MessageSquarePlus, MoreHorizontal, Music2, Plus, Rows3, Settings2, Trash2, Type, Ungroup, Video } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";

import { canvasThemes } from "@/lib/canvas-theme";
import { useThemeStore } from "@/stores/use-theme-store";
import { getNodeSpec } from "../constants";
import { CanvasNodeType, type CanvasNodeData, type Position, type ViewportTransform } from "../types";
import { getNodeBounds } from "../utils/canvas-group";
import { selectionContents, selectionReferenceSources, type SelectionLayout } from "../utils/canvas-selection-actions";

type Props = {
    nodes: CanvasNodeData[];
    selectedNodeIds: Set<string>;
    viewport: ViewportTransform;
    containerRef: RefObject<HTMLDivElement | null>;
    onCreate: (type: CanvasNodeType, position: Position) => void;
    onCreateGroup: () => void;
    onUngroup: () => void;
    onLayout: (layout: SelectionLayout) => void;
    onDownload: () => void;
    onAddToChat: () => void;
    onSaveAssets: () => void;
    onCopy: () => void;
    onDelete: () => void;
    downloading?: boolean;
};

const buttonClass = "inline-flex h-9 shrink-0 items-center justify-center gap-2 rounded-lg px-2.5 text-xs font-medium transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-40";

export function CanvasSelectionTools({ nodes, selectedNodeIds, viewport, containerRef, onCreate, onCreateGroup, onUngroup, onLayout, onDownload, onAddToChat, onSaveAssets, onCopy, onDelete, downloading }: Props) {
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const selected = useMemo(() => nodes.filter((node) => selectedNodeIds.has(node.id)), [nodes, selectedNodeIds]);
    const contents = useMemo(() => selectionContents(nodes, selectedNodeIds), [nodes, selectedNodeIds]);
    const group = selected.length === 1 && selected[0].type === CanvasNodeType.Group ? selected[0] : null;
    const bounds = getNodeBounds(selected);
    const toolbarRef = useRef<HTMLDivElement>(null);
    const [placement, setPlacement] = useState({ toolbarLeft: 12, toolbarTop: 80, plusLeft: 12, plusTop: 120, ready: false });
    const [open, setOpen] = useState<string | null>(null);
    const selectionKey = [...selectedNodeIds].sort().join("|");
    useEffect(() => setOpen(null), [selectionKey]);

    useLayoutEffect(() => {
        const place = () => {
            const rect = containerRef.current?.getBoundingClientRect();
            if (!rect || !selected.length) return;
            // 先读取实际工具栏尺寸再定位，并在尺寸/视口变化后重算，避免菜单越过屏幕边缘。
            const width = toolbarRef.current?.offsetWidth || 560;
            const height = toolbarRef.current?.offsetHeight || 48;
            const left = rect.left + viewport.x + bounds.left * viewport.k;
            const right = rect.left + viewport.x + bounds.right * viewport.k;
            const top = rect.top + viewport.y + bounds.top * viewport.k;
            const middle = rect.top + viewport.y + (bounds.top + bounds.bottom) / 2 * viewport.k;
            const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, Math.max(min, max)));
            const minX = Math.max(12, rect.left + 12);
            const maxX = Math.min(window.innerWidth - 12, rect.right - 12);
            const minY = Math.max(72, rect.top + 72);
            const maxY = Math.min(window.innerHeight - 88, rect.bottom - 88);
            setPlacement({ toolbarLeft: clamp((left + right - width) / 2, minX, maxX - width),
                toolbarTop: clamp(top - height - 14, minY, maxY - height),
                plusLeft: clamp(right + 16, minX, maxX - 40), plusTop: clamp(middle - 20, minY + 52, maxY - 44), ready: true });
        };
        place();
        const observer = new ResizeObserver(place);
        if (containerRef.current) observer.observe(containerRef.current);
        if (toolbarRef.current) observer.observe(toolbarRef.current);
        window.addEventListener("resize", place);
        return () => { observer.disconnect(); window.removeEventListener("resize", place); };
    }, [bounds.left, bounds.right, bounds.top, bounds.bottom, viewport.x, viewport.y, viewport.k, selected.length, containerRef, open]);

    if (!selected.length || typeof document === "undefined") return null;
    const canGroup = selected.length >= 2 && selected.every((node) => node.type !== CanvasNodeType.Group && !node.metadata?.groupId);
    const layoutCount = group ? nodes.filter((node) => node.metadata?.groupId === group.id).length : selected.length;
    const downloadable = contents.filter((node) => [CanvasNodeType.Image, CanvasNodeType.Panorama, CanvasNodeType.Video, CanvasNodeType.Composition, CanvasNodeType.Audio].includes(node.type) && node.metadata?.content).length;
    const savable = contents.filter((node) => node.metadata?.content && [CanvasNodeType.Text, CanvasNodeType.Image, CanvasNodeType.Panorama, CanvasNodeType.Video, CanvasNodeType.Audio].includes(node.type)).length;
    const hasClips = contents.some((node) => (node.type === CanvasNodeType.Video || node.type === CanvasNodeType.Composition) && node.metadata?.content);
    const panelStyle = { background: theme.node.panel, color: theme.node.text, borderColor: theme.toolbar.border };
    const create = (type: CanvasNodeType) => { const spec = getNodeSpec(type); onCreate(type, { x: bounds.right + 96 + spec.width / 2, y: (bounds.top + bounds.bottom) / 2 }); setOpen(null); };
    const layouts = [
        { key: "grid", label: "网格排列", icon: <Grid2X2 className="size-4" /> },
        { key: "row", label: "横向排列", icon: <Columns3 className="size-4" /> },
        { key: "column", label: "纵向排列", icon: <Rows3 className="size-4" /> },
        { key: "left", label: "左对齐", icon: <AlignStartVertical className="size-4" /> },
        { key: "center", label: "水平居中", icon: <AlignCenterVertical className="size-4" /> },
        { key: "right", label: "右对齐", icon: <AlignEndVertical className="size-4" /> },
        { key: "top", label: "顶部对齐", icon: <AlignStartHorizontal className="size-4" /> },
        { key: "middle", label: "垂直居中", icon: <AlignCenterHorizontal className="size-4" /> },
        { key: "bottom", label: "底部对齐", icon: <AlignEndHorizontal className="size-4" /> },
        { key: "horizontal", label: "水平等间距", icon: <Columns3 className="size-4" /> },
        { key: "vertical", label: "垂直等间距", icon: <Rows3 className="size-4" /> },
    ].map((item) => ({ ...item, disabled: layoutCount < (["horizontal", "vertical"].includes(item.key) ? 3 : 2) }));
    // 新节点只自动引用选中项中类型兼容的素材，并把引用数量反馈在菜单项上。
    const addItems = [
        { type: CanvasNodeType.Text, label: "文本", icon: <Type className="size-4" /> },
        { type: CanvasNodeType.Image, label: "图片", icon: <ImageIcon className="size-4" /> },
        { type: CanvasNodeType.Video, label: "视频", icon: <Video className="size-4" /> },
        { type: CanvasNodeType.Audio, label: "音频", icon: <Music2 className="size-4" /> },
        { type: CanvasNodeType.Composition, label: "成片合成", icon: <Clapperboard className="size-4" /> },
        { type: CanvasNodeType.Panorama, label: "全景图", icon: <Globe2 className="size-4" /> },
        { type: CanvasNodeType.Config, label: "生成配置", icon: <Settings2 className="size-4" /> },
    ].map((item) => { const count = selectionReferenceSources(contents, item.type).length; const disabled = item.type === CanvasNodeType.Composition && !hasClips; return {
        key: item.type, disabled, icon: <span className="grid size-8 place-items-center rounded-lg" style={{ background: theme.node.fill }}>{item.icon}</span>,
        label: <span className="flex min-h-12 items-center gap-4"><span className="min-w-0 flex-1"><span className="block font-medium">{item.label}</span><span className="mt-0.5 block text-xs" style={{ color: theme.node.muted }}>{disabled ? "需选择已有视频素材" : count ? "自动引用 " + count + " 项素材" : "创建空白节点"}</span></span><ArrowRight className="size-3.5 opacity-50" /></span>,
    }; });
    const dropdownProps = (id: string) => ({
        open: open === id,
        onOpenChange: (value: boolean) => setOpen(value ? id : null),
        trigger: ["click"] as ("click")[],
        autoFocus: true,
        popupRender: (content: React.ReactNode) => <div data-canvas-no-zoom onPointerDown={(event) => event.stopPropagation()} onKeyDown={(event) => event.stopPropagation()}>{content}</div>,
    });

    return <>
        {selected.length > 1 ? <div aria-hidden="true" className="pointer-events-none absolute z-[55] rounded-lg border border-dashed" style={{ left: bounds.left, top: bounds.top, width: bounds.right - bounds.left, height: bounds.bottom - bounds.top, borderColor: theme.canvas.selectionStroke, borderWidth: 1.5 / viewport.k }} /> : null}
        {createPortal(<>
            {selected.length > 1 || group ? <div ref={toolbarRef} role="toolbar" aria-label="选区操作" data-canvas-no-zoom className="fixed z-[110] flex max-w-[calc(100vw-24px)] flex-wrap items-center gap-1 rounded-xl border p-1.5 shadow-xl" style={{ ...panelStyle, left: placement.toolbarLeft, top: placement.toolbarTop, visibility: placement.ready ? "visible" : "hidden" }} onPointerDown={(event) => event.stopPropagation()} onKeyDown={(event) => event.stopPropagation()}>
                <span className="max-w-32 truncate border-r px-2 text-xs font-medium" style={{ color: theme.node.muted, borderColor: theme.toolbar.border }} title={group?.title}>{group ? (group.title || "分组") + " · " + contents.length + " 项" : "已选 " + selected.length + " 项"}</span>
                <Dropdown {...dropdownProps("layout")} menu={{ items: layouts, onClick: ({ key }) => { onLayout(key as SelectionLayout); setOpen(null); } }}>
                    <button type="button" className={buttonClass} aria-label="排列与对齐" aria-haspopup="menu" aria-expanded={open === "layout"}><Grid2X2 className="size-4" /><span>排列</span><ChevronDown className="size-3" /></button>
                </Dropdown>
                <button type="button" className={buttonClass} disabled={!canGroup && !group} onClick={group ? onUngroup : onCreateGroup} title={group ? "移除分组框，保留内容和连线" : "将未分组节点组成一组"}>{group ? <Ungroup className="size-4" /> : <Group className="size-4" />}<span>{group ? "解散分组" : "分组"}</span></button>
                <button type="button" className={buttonClass} disabled={!downloadable || downloading} onClick={onDownload} aria-label="批量下载" title={"下载 " + downloadable + " 个素材，以节点名称命名"}>{downloading ? <LoaderCircle className="size-4 animate-spin motion-reduce:animate-none" /> : <Download className="size-4" />}<span>{downloading ? "打包中" : "下载"}</span></button>
                <button type="button" className={buttonClass} disabled={!contents.length} onClick={onAddToChat}><MessageSquarePlus className="size-4" /><span>添加到对话</span></button>
                <button type="button" className={buttonClass} disabled={!hasClips} onClick={() => create(CanvasNodeType.Composition)}><Clapperboard className="size-4" /><span>去合成</span></button>
                <Dropdown {...dropdownProps("more")} menu={{ items: [
                    { key: "save", label: "保存到我的素材", icon: <FolderPlus className="size-4" />, disabled: !savable },
                    { key: "copy", label: "复制所选节点", icon: <Copy className="size-4" /> },
                    { type: "divider" }, { key: "delete", label: "删除所选节点", icon: <Trash2 className="size-4" />, danger: true },
                ], onClick: ({ key }) => { if (key === "save") onSaveAssets(); if (key === "copy") onCopy(); if (key === "delete") onDelete(); setOpen(null); } }}>
                    <button type="button" className={buttonClass} aria-label="更多选区操作" aria-haspopup="menu" aria-expanded={open === "more"}><MoreHorizontal className="size-4" /></button>
                </Dropdown>
            </div> : null}
            <div className="fixed z-[110]" data-canvas-no-zoom style={{ left: placement.plusLeft, top: placement.plusTop, visibility: placement.ready ? "visible" : "hidden" }} onPointerDown={(event) => event.stopPropagation()} onKeyDown={(event) => event.stopPropagation()}>
                <Dropdown {...dropdownProps("create")} placement="bottomLeft" menu={{ items: [{ type: "group", label: "引用" + (group ? "组内" : "所选") + "素材创建", children: addItems }], onClick: ({ key }) => create(key as CanvasNodeType) }}>
                    <button type="button" aria-label="引用选区创建节点" aria-haspopup="menu" aria-expanded={open === "create"} title="引用选区创建节点" className="grid size-10 place-items-center rounded-full border shadow-lg transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" style={panelStyle}><Plus className="size-5" /></button>
                </Dropdown>
            </div>
        </>, document.body)}
    </>;
}
