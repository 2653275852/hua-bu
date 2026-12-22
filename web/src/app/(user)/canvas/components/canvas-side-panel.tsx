"use client";

/**
 * 画布侧栏：提供节点树、项目资产库、提示词库和面板尺寸控制。
 */



import { memo, useEffect, useMemo, useRef, useState } from "react";

import { Input, Select, Spin } from "antd";

import { useQuery } from "@tanstack/react-query";

import { BookOpen, ChevronRight, ChevronsUpDown, Clapperboard, Eye, FileText, Group, Image as ImageIcon, Music2, Plus, Search, Settings2, Type, Video } from "lucide-react";

import { motion } from "motion/react";
import { useParams } from "next/navigation";
import { AssetLibraryBrowser } from "@/components/assets/asset-library-browser";





import { PromptDetailDialog } from "@/components/prompts/prompt-detail-dialog";

import { useCopyText } from "@/hooks/use-copy-text";

import { canvasThemes, type CanvasTheme } from "@/lib/canvas-theme";

import { cn } from "@/lib/utils";



import { fetchPrompts, type Prompt } from "@/services/api/prompts";



import { useThemeStore } from "@/stores/use-theme-store";



import { CanvasNodeType, type CanvasNodeData } from "../types";

import { isCanvasImageNodeType } from "../utils/canvas-panorama";
import { SIDE_PANEL_MIN_WIDTH } from "../utils/canvas-panel-layout";
import { useCanvasPanelResize } from "../utils/use-canvas-panel-resize";

import type { InsertAssetPayload } from "./asset-picker-modal";



export const CANVAS_ASSET_DRAG_TYPE = "application/x-infinite-canvas-asset";



const PANEL_MOTION_SECONDS = 0.5;

const PANEL_EASE = [0.22, 1, 0.36, 1] as const;



const PROMPT_CACHE_TIME = 24 * 60 * 60 * 1000;



type PanelTab = "canvas" | "assets" | "prompts";



type Props = {

    nodes: CanvasNodeData[];

    selectedNodeIds: Set<string>;

    open: boolean;

    width: number;
    maxWidth: number;
    assetSectionRequest?: number;

    onWidthChange: (width: number) => void;

    onFocusNode: (nodeId: string) => void;

    onAssetDragStart: (payload: InsertAssetPayload) => void;

    onAssetDragEnd: () => void;

    onInsertAsset: (payload: InsertAssetPayload) => void;

};



const NODE_TYPE_ICON = {

    [CanvasNodeType.Image]: ImageIcon,

    [CanvasNodeType.Panorama]: ImageIcon,

    [CanvasNodeType.Video]: Video,

    [CanvasNodeType.Composition]: Clapperboard,

    [CanvasNodeType.Audio]: Music2,

    [CanvasNodeType.Text]: Type,

    [CanvasNodeType.Config]: Settings2,

    [CanvasNodeType.Director]: Clapperboard,

    [CanvasNodeType.Group]: Group,

};



const NODE_TYPE_LABEL = {

    [CanvasNodeType.Image]: "图片",

    [CanvasNodeType.Panorama]: "全景图",

    [CanvasNodeType.Video]: "视频",

    [CanvasNodeType.Composition]: "成片合成",

    [CanvasNodeType.Audio]: "音频",

    [CanvasNodeType.Text]: "文本",

    [CanvasNodeType.Config]: "生成配置",

    [CanvasNodeType.Director]: "导演台",

    [CanvasNodeType.Group]: "组",

};



const NODE_FILTER_OPTIONS = [

    { label: "全部", value: "all" },

    { label: "图片", value: CanvasNodeType.Image },

    { label: "全景图", value: CanvasNodeType.Panorama },

    { label: "文本", value: CanvasNodeType.Text },

    { label: "配置", value: CanvasNodeType.Config },

    { label: "视频", value: CanvasNodeType.Video },

    { label: "成片合成", value: CanvasNodeType.Composition },

    { label: "音频", value: CanvasNodeType.Audio },

    { label: "导演台", value: CanvasNodeType.Director },

    { label: "组", value: CanvasNodeType.Group },

];







const STATUS_COLOR: Record<string, string> = {

    success: "#22c55e",

    loading: "#f59e0b",

    error: "#ef4444",

};



export function CanvasSidePanel({ nodes, selectedNodeIds, open, width, maxWidth, assetSectionRequest = 0, onWidthChange, onFocusNode, onAssetDragStart, onAssetDragEnd, onInsertAsset }: Props) {

    const theme = canvasThemes[useThemeStore((state) => state.theme)];

    const params = useParams<{ id: string }>();
    const [tab, setTab] = useState<PanelTab>("canvas");
    useEffect(() => { if (assetSectionRequest) setTab("assets"); }, [assetSectionRequest]);

    const [mounted, setMounted] = useState(open);

    const [closing, setClosing] = useState(false);

    const { resizing, handleProps } = useCanvasPanelResize({ width, minWidth: SIDE_PANEL_MIN_WIDTH, maxWidth, direction: 1, defaultWidth: 280, onWidthChange });



    useEffect(() => {

        if (open) {

            setMounted(true);

            setClosing(false);

            return;

        }

        setClosing(true);

        const timer = window.setTimeout(() => {

            setMounted(false);

            setClosing(false);

        }, PANEL_MOTION_SECONDS * 1000);

        return () => window.clearTimeout(timer);

    }, [open]);





    if (!mounted) return null;



    return (

        <motion.div

            className="relative z-[60] flex h-full shrink-0"

            initial={{ width: 0, opacity: 0 }}

            animate={{ width: open ? width + 1 : 0, opacity: open ? 1 : 0 }}

            transition={{ duration: resizing ? 0 : PANEL_MOTION_SECONDS, ease: PANEL_EASE }}

            style={{ overflow: "clip", pointerEvents: closing ? "none" : undefined }}

        >

            <motion.aside
                data-canvas-side-panel

                className="relative flex h-full shrink-0 flex-col overflow-hidden border-r"

                initial={{ x: -48 }}

                animate={{ x: closing ? -28 : 0 }}

                transition={{ duration: resizing ? 0 : PANEL_MOTION_SECONDS, ease: PANEL_EASE }}

                style={{ width, background: theme.toolbar.panel, borderColor: theme.toolbar.border, color: theme.node.text }}

                data-canvas-no-zoom

            >

                <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 pt-3.5">

                    <PanelTabButton label="画布" active={tab === "canvas"} theme={theme} onClick={() => setTab("canvas")} />

                    <PanelTabButton label="资产" active={tab === "assets"} theme={theme} onClick={() => setTab("assets")} />

                    <PanelTabButton label="提示词库" active={tab === "prompts"} theme={theme} onClick={() => setTab("prompts")} />


                </div>

                <div className="mt-2 min-h-0 flex-1 overflow-hidden">

                    {tab === "canvas" ? (

                        <CanvasNodesTab nodes={nodes} selectedNodeIds={selectedNodeIds} onFocusNode={onFocusNode} theme={theme} />

                    ) : tab === "assets" ? (

                        <AssetLibraryBrowser compact projectId={params.id} currentNodes={nodes} sectionRequest={assetSectionRequest} onInsert={onInsertAsset} onAssetDragStart={onAssetDragStart} onAssetDragEnd={onAssetDragEnd} />

                    ) : (

                        <CanvasPromptsTab theme={theme} onInsert={onInsertAsset} />

                    )}

                </div>

                <button type="button" className="absolute inset-y-0 right-0 z-40 w-2 touch-none cursor-col-resize transition-colors hover:bg-blue-400/25 focus-visible:bg-blue-400/25 focus-visible:outline-none" {...handleProps} aria-label="调整左侧面板宽度" />

            </motion.aside>

        </motion.div>

    );

}



function PanelTabButton({ label, active, theme, onClick }: { label: string; active: boolean; theme: CanvasTheme; onClick: () => void }) {

    return (

        <button type="button" onClick={onClick} className="relative pb-1.5 text-sm font-semibold transition-opacity" style={{ color: theme.node.text, opacity: active ? 1 : 0.45 }}>

            {label}

            {active ? <motion.span layoutId="sidePanelTabIndicator" className="absolute inset-x-0 -bottom-px h-0.5 rounded-full" style={{ background: theme.toolbar.activeText }} transition={{ type: "spring", stiffness: 500, damping: 34 }} /> : null}

        </button>

    );

}



function CanvasNodesTab({ nodes, selectedNodeIds, onFocusNode, theme }: { nodes: CanvasNodeData[]; selectedNodeIds: Set<string>; onFocusNode: (nodeId: string) => void; theme: CanvasTheme }) {

    const [keyword, setKeyword] = useState("");

    const [typeFilter, setTypeFilter] = useState<string>("all");

    const [allGroupsCollapsed, setAllGroupsCollapsed] = useState(true);
    const [groupOverrides, setGroupOverrides] = useState<Set<string>>(new Set());

    const rowRefs = useRef<Record<string, HTMLButtonElement | null>>({});



    const filtered = useMemo(() => {

        const query = keyword.trim().toLowerCase();

        return nodes.filter((node) => {

            if (typeFilter !== "all" && node.type !== typeFilter) return false;

            return !query || [node.title, NODE_TYPE_LABEL[node.type], node.metadata?.content, node.metadata?.prompt].filter(Boolean).join(" ").toLowerCase().includes(query);

        });

    }, [keyword, nodes, typeFilter]);

    const treeRows = useMemo(() => {

        const filteredIds = new Set(filtered.map((node) => node.id));

        const groups = new Set(nodes.filter((node) => node.type === CanvasNodeType.Group).map((node) => node.id));

        const children = new Map<string, CanvasNodeData[]>();

        filtered.forEach((node) => {

            const groupId = node.metadata?.groupId;

            if (groupId && groups.has(groupId)) children.set(groupId, [...(children.get(groupId) || []), node]);

        });

        // 子节点在树中只随所属组显示；匹配到子节点时仍保留父组行以维持层级。
        return nodes.flatMap((node) => {

            if (node.metadata?.groupId && groups.has(node.metadata.groupId)) return [];

            if (node.type !== CanvasNodeType.Group) return filteredIds.has(node.id) ? [{ node, depth: 0, hasChildren: false }] : [];

            const groupChildren = children.get(node.id) || [];

            if (!filteredIds.has(node.id) && !groupChildren.length) return [];

            const collapsed = !keyword.trim() && (allGroupsCollapsed ? !groupOverrides.has(node.id) : groupOverrides.has(node.id));
            return [{ node, depth: 0, hasChildren: groupChildren.length > 0 }, ...(collapsed ? [] : groupChildren.map((child) => ({ node: child, depth: 1, hasChildren: false })))];

        });

    }, [allGroupsCollapsed, filtered, groupOverrides, keyword, nodes]);

    const isGroupCollapsed = (groupId: string) => !keyword.trim() && (allGroupsCollapsed ? !groupOverrides.has(groupId) : groupOverrides.has(groupId));

    const toggleGroup = (groupId: string) => {
        setGroupOverrides((current) => {
            const next = new Set(current);
            const collapsed = allGroupsCollapsed ? !next.has(groupId) : next.has(groupId);
            if (allGroupsCollapsed) {
                if (collapsed) next.add(groupId);
                else next.delete(groupId);
            } else if (collapsed) next.delete(groupId);
            else next.add(groupId);
            return next;
        });
    };

    const toggleAllGroups = () => {
        setAllGroupsCollapsed((current) => !current);
        setGroupOverrides(new Set());
    };



    useEffect(() => {

        const selectedId = Array.from(selectedNodeIds)[0];

        if (selectedId) rowRefs.current[selectedId]?.scrollIntoView({ block: "nearest", behavior: "smooth" });

    }, [selectedNodeIds]);



    return (

        <div className="flex h-full flex-col">

            <div className="flex items-center gap-2 px-3 pb-2.5 pt-1">

                <span className="text-xs font-medium opacity-60">画布元素</span>

                <span className="text-xs opacity-35">{nodes.length}</span>

                <button type="button" onClick={toggleAllGroups} className="ml-auto inline-flex h-7 items-center gap-1 rounded px-2 text-xs opacity-65 transition hover:bg-black/5 hover:opacity-100 dark:hover:bg-white/10" title={allGroupsCollapsed ? "展开所有分组" : "收起所有分组"} aria-label={allGroupsCollapsed ? "展开所有分组" : "收起所有分组"}>

                    <ChevronsUpDown className="size-3.5" />

                    {allGroupsCollapsed ? "展开全部" : "收起全部"}

                </button>

                <Select size="small" variant="borderless" className="w-auto" popupMatchSelectWidth={false} value={typeFilter} onChange={setTypeFilter} options={NODE_FILTER_OPTIONS} />

            </div>

            <div className="px-3 pb-2.5">

                <Input size="small" allowClear prefix={<Search className="size-3.5 text-stone-400" />} placeholder="搜索节点" value={keyword} onChange={(event) => setKeyword(event.target.value)} />

            </div>

            <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">

                {treeRows.length ? (

                    <div className="space-y-1.5">

                        {treeRows.map(({ node, depth, hasChildren }) => {

                            const Icon = NODE_TYPE_ICON[node.type] || FileText;

                            const hasImage = isCanvasImageNodeType(node.type) && node.metadata?.content;

                            const active = selectedNodeIds.has(node.id);

                            return (

                                <div key={node.id} className={cn("relative flex items-center rounded-lg transition", depth && "ml-5", active ? "" : "hover:bg-black/5 dark:hover:bg-white/5")} style={active ? { background: theme.toolbar.activeBg } : undefined}>

                                    {depth ? <span className="pointer-events-none absolute -left-3 top-[calc(-50%-0.4rem)] h-[calc(100%+0.4rem)] w-3 rounded-bl-md border-b border-l opacity-45" style={{ borderColor: theme.node.stroke }} /> : null}

                                    {node.type === CanvasNodeType.Group && hasChildren ? (

                                        <button type="button" onClick={() => toggleGroup(node.id)} className="ml-1 grid size-6 shrink-0 place-items-center opacity-55 transition hover:opacity-100" aria-label={(isGroupCollapsed(node.id) ? "展开 " : "收起 ") + node.title}>

                                            <ChevronRight className={cn("size-3.5 transition-transform", !isGroupCollapsed(node.id) && "rotate-90")} />

                                        </button>

                                    ) : null}

                                    <button

                                        ref={(element) => {

                                            rowRefs.current[node.id] = element;

                                        }}

                                        type="button"

                                        onClick={() => onFocusNode(node.id)}

                                        className={cn("flex min-w-0 flex-1 items-center gap-3 py-2 pr-2 text-left", node.type === CanvasNodeType.Group && hasChildren ? "pl-0" : "pl-2")}

                                    >

                                        <span className="grid size-10 shrink-0 place-items-center overflow-hidden rounded-md">

                                            {hasImage ? <img src={node.metadata?.content} alt={node.title} className="size-full object-cover" /> : <Icon className="size-5 opacity-60" />}

                                        </span>

                                        <span className="min-w-0 flex-1 space-y-0.5">

                                            <span className="block truncate text-sm font-medium leading-snug">{node.title || NODE_TYPE_LABEL[node.type] || "未命名节点"}</span>

                                            <span className="block truncate text-xs leading-snug opacity-50">{node.type === CanvasNodeType.Text ? node.metadata?.content || node.metadata?.prompt || "" : NODE_TYPE_LABEL[node.type] || node.type}</span>

                                        </span>

                                        {node.metadata?.status && node.metadata.status !== "idle" ? <span className="size-1.5 shrink-0 rounded-full" style={{ background: STATUS_COLOR[node.metadata.status] || "transparent" }} /> : null}

                                    </button>

                                </div>

                            );

                        })}

                    </div>

                ) : (

                    <div className="pt-16 text-center text-sm opacity-40">{nodes.length ? "无匹配节点" : "画布暂无节点"}</div>

                )}

            </div>

        </div>

    );

}



const CanvasPromptsTab = memo(function CanvasPromptsTab({ theme, onInsert }: { theme: CanvasTheme; onInsert: (payload: InsertAssetPayload) => void }) {

    const copyText = useCopyText();

    const [keyword, setKeyword] = useState("");

    const [expanded, setExpanded] = useState<Record<string, boolean>>({ system: true });

    const [detail, setDetail] = useState<Prompt | null>(null);

    const categoryQuery = useQuery({

        queryKey: ["canvas-side-prompt-categories"],

        queryFn: () => fetchPrompts({ page: 1, pageSize: 1 }),

        retry: false,

    });

    const categories = useMemo(() => ["system", ...(categoryQuery.data?.categories.filter((category) => category !== "system") || [])], [categoryQuery.data?.categories]);



    return (

        <div className="flex h-full flex-col">

            <div className="px-3 pb-2.5 pt-1">

                <Input size="small" allowClear prefix={<Search className="size-3.5 text-stone-400" />} placeholder="搜索提示词" value={keyword} onChange={(event) => setKeyword(event.target.value)} />

            </div>

            <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">

                {categoryQuery.isLoading ? <div className="flex justify-center pt-16"><Spin size="small" /></div> : (

                    <div className="space-y-2">

                        {categories.map((category) => {

                            const opened = Boolean(expanded[category]) || Boolean(keyword.trim());

                            return <PromptGroup key={category} category={category} keyword={keyword} open={opened} theme={theme} onToggle={() => setExpanded((current) => ({ ...current, [category]: !current[category] }))} onView={setDetail} onInsert={onInsert} />;

                        })}

                    </div>

                )}

            </div>

            <PromptDetailDialog prompt={detail} onClose={() => setDetail(null)} onCopy={(prompt) => copyText(prompt, "已复制提示词")} />

        </div>

    );

});



async function fetchPromptCategory(category: string) {

    const first = await fetchPrompts({ category, page: 1, pageSize: 500 });

    if (first.total <= first.items.length) return first.items;



    // 大分类按 500 条分页并行补齐，界面搜索再在缓存结果中本地筛选。
    const pages = await Promise.all(

        Array.from(

            { length: Math.ceil(first.total / 500) - 1 },

            (_, index) => fetchPrompts({ category, page: index + 2, pageSize: 500 }),

        ),

    );



    return [...first.items, ...pages.flatMap((page) => page.items)];

}



function PromptGroup({ category, keyword, open, theme, onToggle, onView, onInsert }: { category: string; keyword: string; open: boolean; theme: CanvasTheme; onToggle: () => void; onView: (prompt: Prompt) => void; onInsert: (payload: InsertAssetPayload) => void }) {

    const label = category === "system" ? "系统提示词" : category;

    const query = useQuery({

        queryKey: ["canvas-side-prompt-category", category],

        queryFn: () => fetchPromptCategory(category),

        enabled: open,

        staleTime: PROMPT_CACHE_TIME,

        gcTime: PROMPT_CACHE_TIME,

        retry: false,

    });

    const items = useMemo(() => {

        const queryText = keyword.trim().toLowerCase();

        const cachedItems = query.data || [];

        return queryText ? cachedItems.filter((item) => [item.title, item.prompt].join(" ").toLowerCase().includes(queryText)) : cachedItems;

    }, [keyword, query.data]);

    return (

        <div>

            <button type="button" onClick={onToggle} className="flex w-full items-center gap-1.5 rounded-md px-1.5 py-1.5 text-left text-xs font-semibold opacity-75 transition hover:opacity-100">

                <ChevronRight className={cn("size-3.5 transition-transform", open && "rotate-90")} />

                <BookOpen className="size-3.5" />

                <span className="min-w-0 flex-1 truncate">{label}</span>

                {query.isSuccess && (category === "system" || open) ? <span className="opacity-50">{items.length}</span> : null}

            </button>

            {open ? (

                <div className="space-y-1.5 px-1 pb-2 pt-1">

                    {query.isLoading ? <div className="flex justify-center py-6"><Spin size="small" /></div> : query.isError ? (

                        <button type="button" onClick={() => void query.refetch()} className="block w-full py-4 text-center text-xs text-red-500 opacity-80 transition hover:opacity-100">

                            加载失败，点击重试

                        </button>

                    ) : items.length ? (

                        items.map((item) => <PromptRow key={item.id} item={item} theme={theme} onView={() => onView(item)} onInsert={() => onInsert({ kind: "text", content: item.prompt, title: item.title })} />)

                    ) : (

                        <div className="py-4 text-center text-xs opacity-40">{category === "system" ? "暂无提示词" : "该分类暂无提示词"}</div>

                    )}

                </div>

            ) : null}

        </div>

    );

}



function PromptRow({ item, theme, onView, onInsert }: { item: Prompt; theme: CanvasTheme; onView: () => void; onInsert: () => void }) {

    return (

        <div className="group relative flex items-center gap-2.5 rounded-lg px-2 py-2 transition hover:bg-black/5 dark:hover:bg-white/5">

            {item.coverUrl ? <img src={item.coverUrl} alt="" className="size-10 shrink-0 rounded-md object-cover" loading="lazy" /> : <span className="grid size-10 shrink-0 place-items-center rounded-md" style={{ background: theme.node.panel }}><FileText className="size-4 opacity-50" /></span>}

            <button type="button" onClick={onView} className="min-w-0 flex-1 text-left">

                <span className="block truncate text-sm font-medium leading-snug">{item.title}</span>

                <span className="mt-0.5 block truncate text-xs leading-snug opacity-50">{item.prompt}</span>

            </button>

            <div className="flex shrink-0 flex-col items-center gap-0.5">

                <button type="button" onClick={onView} className="grid size-6 place-items-center rounded-md opacity-60 transition hover:bg-black/10 hover:opacity-100 dark:hover:bg-white/10" aria-label="查看详情"><Eye className="size-3.5" /></button>

                <button type="button" onClick={onInsert} className="grid size-6 place-items-center rounded-md opacity-60 transition hover:bg-black/10 hover:opacity-100 dark:hover:bg-white/10" style={{ color: theme.toolbar.activeText }} aria-label="插入画布"><Plus className="size-3.5" /></button>

            </div>

        </div>

    );

}

