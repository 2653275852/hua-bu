"use client";

/**
 * 文件职责：浏览生成历史、已保存和上传素材，支持筛选、预览、插入画布、下载及上传。
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { App, Button, Drawer, Empty, Input, Modal, Pagination, Select, Spin, Tag } from "antd";
import { Download, FileText, Maximize2, Music2, Plus, RefreshCw, Search, SlidersHorizontal, Upload } from "lucide-react";
import { useRouter } from "next/navigation";
import { saveAs } from "file-saver";
import { nanoid } from "nanoid";
import { useAssetStore, type Asset } from "@/stores/use-asset-store";
import { useUserStore } from "@/stores/use-user-store";
import { useCanvasStore } from "@/app/(user)/canvas/stores/use-canvas-store";
import { CanvasNodeType, type CanvasNodeData, type InsertAssetPayload } from "@/app/(user)/canvas/types";
import { listGenerationHistory, getGenerationHistory, type GenerationRecord } from "@/services/api/generation-history";
import { resolveImageUrl, uploadImage } from "@/services/image-storage";
import { downloadRemoteMedia, resolveMediaUrl, uploadAssetMediaFile } from "@/services/file-storage";
import { generationErrorMessage } from "@/lib/generation-error";
import { useCopyText } from "@/hooks/use-copy-text";
import { AssetFormModal } from "./asset-form-modal";
import { assetDate, assetDownloadName, assetInProject, assetKindLabels, assetPayload, assetSection, assetUrl, generationIsRunning, generationStatusLabels, mergeUploadedAssets, type AssetSection } from "./asset-library-utils";

export const CANVAS_ASSET_DRAG_MIME = "application/x-infinite-canvas-asset";
type Props = {
    projectId?: string;
    currentNodes?: CanvasNodeData[];
    initialSection?: AssetSection;
    initialScope?: "current" | "all";
    sectionRequest?: number;
    compact?: boolean;
    onProjectChange?: (projectId: string) => void;
    onInsert?: (payload: InsertAssetPayload) => void;
    onAssetDragStart?: (payload: InsertAssetPayload) => void;
    onAssetDragEnd?: () => void;
};
type Tile = { id: string; title: string; kind: string; url: string; date: string; durationMs?: number; asset?: Asset; record?: GenerationRecord };

export function AssetLibraryBrowser({ projectId = "", currentNodes, initialSection = "history", initialScope, sectionRequest = 0, compact = false, onProjectChange, onInsert, onAssetDragStart, onAssetDragEnd }: Props) {
    const { message } = App.useApp();
    const router = useRouter();
    const token = useUserStore((state) => state.token);
    const storedAssets = useAssetStore((state) => state.assets);
    const projects = useCanvasStore((state) => state.projects);
    const addAsset = useAssetStore((state) => state.addAsset);
    const [section, setSection] = useState<AssetSection>(initialSection);
    const [scope, setScope] = useState<"current" | "all">(initialScope || (projectId ? "current" : "all"));
    const [keyword, setKeyword] = useState("");
    const [search, setSearch] = useState("");
    const [kind, setKind] = useState("");
    const [status, setStatus] = useState("");
    const [date, setDate] = useState("");
    const [page, setPage] = useState(1);
    const [selected, setSelected] = useState<Tile | null>(null);
    const [expanded, setExpanded] = useState(false);
    const [uploading, setUploading] = useState(false);
    const [filtersOpen, setFiltersOpen] = useState(false);
    const [editing, setEditing] = useState<Asset | null>(null);
    const [formOpen, setFormOpen] = useState(false);
    const input = useRef<HTMLInputElement>(null);
    const copy = useCopyText();
    const scopedProjects = useMemo(() => projects.map((project) => project.id === projectId && currentNodes ? { ...project, nodes: currentNodes } : project), [projects, projectId, currentNodes]);
    const assets = useMemo(() => section === "uploaded" ? mergeUploadedAssets(storedAssets, scopedProjects) : storedAssets.filter((asset) => assetSection(asset) === "saved"), [section, storedAssets, scopedProjects]);
    const selectedProject = scope === "current" ? projectId : "";
    const pageSize = compact ? 24 : 36;
    useEffect(() => { if (!projectId) setScope("all"); }, [projectId]);
    useEffect(() => { const timer = setTimeout(() => { setSearch(keyword.trim()); setPage(1); }, 300); return () => clearTimeout(timer); }, [keyword]);
    useEffect(() => { setPage(1); setSelected(null); }, [section, scope, projectId, kind, status, date]);
    useEffect(() => { if (sectionRequest) { setSection(initialSection); setScope(projectId ? "current" : "all"); setPage(1); } }, [sectionRequest, initialSection, projectId]);
    const history = useQuery({
        queryKey: ["asset-generation-history", token, selectedProject, search, kind, status, date, page, pageSize],
        queryFn: ({ signal }) => listGenerationHistory(token!, new URLSearchParams({ sourceId: selectedProject, keyword: search, type: kind, status, date, page: String(page), pageSize: String(pageSize) }), signal),
        enabled: Boolean(token && section === "history"), retry: false,
        refetchInterval: (query) => query.state.data?.items.some((item) => generationIsRunning(item.status)) ? 10000 : 30000,
    });
    const detailQuery = useQuery({
        queryKey: ["asset-generation-detail", token, selected?.record?.kind, selected?.record?.id],
        queryFn: ({ signal }) => getGenerationHistory(token!, selected!.record!.kind, selected!.record!.id, signal),
        enabled: Boolean(token && selected?.record), retry: false, staleTime: 10000,
    });
    const detail = detailQuery.data;
    const filteredAssets = useMemo(() => assets.filter((asset) => (!selectedProject || assetInProject(asset, selectedProject, scopedProjects)) && (!kind || asset.kind === kind) && (!date || assetDate(asset.createdAt) === date) && (!search || [asset.title, asset.category, ...(asset.tags || [])].join(" ").toLowerCase().includes(search.toLowerCase()))).sort((a, b) => b.createdAt.localeCompare(a.createdAt)), [assets, selectedProject, scopedProjects, kind, date, search]);
    const total = section === "history" ? history.data?.total || 0 : filteredAssets.length;
    useEffect(() => { if (section !== "history") setPage((value) => Math.min(value, Math.max(1, Math.ceil(total / pageSize)))); }, [total, pageSize, section]);
    const tiles: Tile[] = section === "history" ? (history.data?.items || []).map((record) => {
        const node = scopedProjects.flatMap((project) => project.nodes).find((node) => node.id === record.nodeId || node.id === record.sourceId || node.metadata?.imageTaskId === record.id || node.metadata?.videoTaskId === record.id || node.metadata?.audioTaskId === record.id || node.metadata?.compositionTaskId === record.id);
        return { id: record.kind + ":" + record.id, title: node?.title || record.model || assetKindLabels[record.kind] || "生成结果", kind: record.kind, url: record.url, date: assetDate(record.createdAt), durationMs: node?.metadata?.mediaDurationMs, record };
    }) : filteredAssets.slice((page - 1) * pageSize, page * pageSize).map((asset) => ({ id: asset.id, title: asset.title, kind: asset.kind, url: assetUrl(asset), date: assetDate(asset.createdAt), durationMs: asset.kind === "audio" ? asset.data.durationMs : typeof asset.metadata?.durationMs === "number" ? asset.metadata.durationMs : undefined, asset }));
    const groups = new Map<string, Tile[]>();
    for (const tile of tiles) groups.set(tile.date, [...(groups.get(tile.date) || []), tile]);

    const resolvePayload = async (tile: Tile): Promise<InsertAssetPayload> => {
        if (tile.asset) {
            const payload = assetPayload(tile.asset);
            if (payload.kind === "image") return { ...payload, dataUrl: await resolveImageUrl(payload.storageKey, payload.dataUrl) };
            if (payload.kind === "video" || payload.kind === "audio") return { ...payload, url: await resolveMediaUrl(payload.storageKey, payload.url) };
            return payload;
        }
        if (!tile.url) throw new Error("这条记录还没有可用的生成结果");
        if (tile.kind === "image") return { kind: "image", title: tile.title, dataUrl: tile.url };
        return { kind: tile.kind === "audio" ? "audio" : "video", title: tile.title, url: tile.url, durationMs: tile.durationMs };
    };
    const insert = async (tile: Tile) => {
        try {
            const payload = await resolvePayload(tile);
            if (onInsert) { setSelected(null); setExpanded(false); onInsert(payload); return; }
            const id = nanoid();
            const content = payload.kind === "text" ? payload.content : payload.kind === "image" ? payload.dataUrl : payload.url;
            const newId = useCanvasStore.getState().importProject({ title: tile.title, nodes: [{ id, type: payload.kind as CanvasNodeType, title: tile.title, position: { x: 120, y: 100 }, width: 340, height: 240, metadata: { content, status: "success", ...(payload.kind === "text" ? {} : { storageKey: payload.storageKey }), assetId: payload.assetId, assetOrigin: tile.record ? "history" : tile.asset && assetSection(tile.asset) === "uploaded" ? "uploaded" : "saved" } }], connections: [] });
            router.push("/canvas/" + newId);
        } catch (error) { message.error(error instanceof Error ? error.message : "插入失败"); }
    };
    const save = async (tile: Tile) => {
        try {
            const payload = await resolvePayload(tile);
            const sourceProjectId = tile.record?.sourceId || projectId;
            const base = { title: tile.title, coverUrl: tile.kind === "image" ? tile.url : "", tags: [], source: "生成历史", metadata: { assetOrigin: "saved", projectId: scopedProjects.find((project) => project.id === sourceProjectId || project.nodes.some((node) => node.id === sourceProjectId))?.id || projectId, generationId: tile.record?.id } };
            addAsset((payload.kind === "text" ? { ...base, kind: "text", data: { content: payload.content } } : payload.kind === "image" ? { ...base, kind: "image", data: { dataUrl: payload.dataUrl, storageKey: payload.storageKey, width: payload.width || 0, height: payload.height || 0, bytes: payload.bytes || 0, mimeType: payload.mimeType || "image/png" } } : { ...base, kind: payload.kind, data: { ...payload, width: "width" in payload ? payload.width || 0 : 0, height: "height" in payload ? payload.height || 0 : 0, bytes: payload.bytes || 0, mimeType: payload.mimeType || (payload.kind === "video" ? "video/mp4" : "audio/mpeg") } }) as Parameters<typeof addAsset>[0]);
            message.success("已加入我保存的");
        } catch (error) { message.error(error instanceof Error ? error.message : "保存失败"); }
    };
    const download = async (tile: Tile) => {
        try {
            const payload = await resolvePayload(tile);
            const blob = payload.kind === "text" ? new Blob([payload.content], { type: "text/plain;charset=utf-8" }) : await downloadRemoteMedia(payload.kind === "image" ? payload.dataUrl : payload.url);
            saveAs(blob, assetDownloadName(tile.title, tile.kind, tile.asset && tile.asset.kind !== "text" ? tile.asset.data.mimeType : blob.type));
        } catch (error) { message.error(error instanceof Error ? error.message : "下载失败"); }
    };
    const upload = async (files: FileList | null) => {
        if (!files?.length || uploading) return;
        setUploading(true); let completed = 0;
        const ownerToken = token;
        for (const file of Array.from(files)) {
            try {
                // Stop the batch if the signed-in account changes so later files are not attached to the wrong account.
                if (useUserStore.getState().token !== ownerToken) break;
                const base = { title: file.name, coverUrl: "", tags: [], source: "资产上传", metadata: { assetOrigin: "uploaded", projectId, projectIds: projectId ? [projectId] : [] } };
                if (file.type.startsWith("image/")) {
                    const image = await uploadImage(file); if (useUserStore.getState().token !== ownerToken) break; addAsset({ ...base, kind: "image", coverUrl: image.url, data: { ...image, dataUrl: image.url } });
                } else if (file.type.startsWith("video/") || file.type.startsWith("audio/")) {
                    const kind = file.type.startsWith("video/") ? "video" : "audio";
                    const media = await uploadAssetMediaFile(file, kind === "video" ? "asset-video" : "asset-audio");
                    if (useUserStore.getState().token !== ownerToken) break;
                    addAsset({ ...base, kind, data: { ...media, width: media.width || 0, height: media.height || 0 } } as Parameters<typeof addAsset>[0]);
                } else if (/\.(txt|md)$/i.test(file.name)) { const content = await file.text(); if (useUserStore.getState().token !== ownerToken) break; addAsset({ ...base, kind: "text", data: { content } }); }
                else throw new Error("支持图片、视频、音频、TXT 和 Markdown");
                completed++;
            } catch (error) { message.error(file.name + "：" + (error instanceof Error ? error.message : "上传失败")); }
        }
        setUploading(false); if (input.current) input.current.value = "";
        if (completed) { setSection("uploaded"); message.success("已上传 " + completed + " 个素材"); }
    };
    const reuse = () => {
        if (!detail || !["image", "video", "audio", "preparation"].includes(detail.kind)) return;
        const params = detail.parameters || {}; const kind = detail.kind === "preparation" ? "video" : detail.kind;
        const id = nanoid(), nodes: CanvasNodeData[] = [], connections: { id: string; fromNodeId: string; toNodeId: string }[] = [];
        for (const [key, type] of [["referenceImages", CanvasNodeType.Image], ["referenceVideos", CanvasNodeType.Video], ["referenceAudios", CanvasNodeType.Audio]] as const) {
            const urls = params[key]; if (!Array.isArray(urls)) continue;
            urls.forEach((url, index) => { if (typeof url !== "string" || !/^https?:/.test(url)) return; const ref = nanoid(); nodes.push({ id: ref, type, title: assetKindLabels[type] + (index + 1), position: { x: 60, y: 80 + nodes.length * 240 }, width: 260, height: 180, metadata: { content: url, status: "success" } }); connections.push({ id: nanoid(), fromNodeId: ref, toNodeId: id }); });
        }
        const metadata: CanvasNodeData["metadata"] = { prompt: detail.originalPrompt || detail.finalPrompt || "", status: "idle", model: detail.model, size: typeof params.size === "string" ? params.size : undefined, quality: typeof params.quality === "string" ? params.quality : undefined, seconds: params.videoSeconds ? String(params.videoSeconds) : undefined, vquality: typeof params.videoQuality === "string" ? params.videoQuality : undefined, generateAudio: typeof params.videoGenerateAudio === "boolean" ? String(params.videoGenerateAudio) : undefined };
        if (kind === "audio") Object.assign(metadata, { audioText: metadata.prompt, audioVoice: params.audioVoice || params.voice, audioInstructions: params.audioInstructions || params.instructions, audioFormat: params.audioFormat || params.response_format, audioSpeed: String(params.audioSpeed || params.speed || 1) });
        if (params.ref && typeof params.ref === "object") metadata.workflowRef = params.ref as NonNullable<CanvasNodeData["metadata"]>["workflowRef"];
        if (params.h3 && typeof params.h3 === "object") metadata.h3Workflow = params.h3 as NonNullable<CanvasNodeData["metadata"]>["h3Workflow"];
        nodes.push({ id, type: kind as CanvasNodeType, title: "历史配置 · " + detail.model, position: { x: 440, y: 80 }, width: 340, height: 236, metadata });
        const newId = useCanvasStore.getState().importProject({ title: "生成历史复用", nodes, connections });
        message.info("已创建草稿，请核对模型和参数后再生成"); router.push("/canvas/" + newId);
    };
    const error = section === "history" ? history.error : null;
    return <div data-asset-library className="flex h-full min-h-0 flex-col text-sm">
        <div className="flex shrink-0 items-center justify-between gap-2 px-3 pb-2 pt-3"><h2 className="font-semibold">资产库</h2><div className="flex items-center gap-1">
            {section === "uploaded" ? <button type="button" className="rounded p-1.5 hover:bg-current/10 disabled:opacity-40" onClick={() => input.current?.click()} disabled={uploading} aria-label="上传素材" title="上传素材"><Upload className="size-4" /></button> : null}
            {!compact && section === "saved" ? <Button size="small" onClick={() => { setEditing(null); setFormOpen(true); }}>添加素材</Button> : null}
            {compact ? <button type="button" aria-label="展开资产库" title="展开资产库" className="rounded p-1.5 hover:bg-current/10" onClick={() => setExpanded(true)}><Maximize2 className="size-4" /></button> : null}
        </div></div>
        <div role="tablist" aria-label="资产分类" className="flex shrink-0 border-b border-current/10 px-3">
            {([["history", "生成历史"], ["saved", "我保存的"], ["uploaded", "我上传的"]] as const).map(([value, label]) => <button key={value} role="tab" type="button" aria-selected={section === value} onClick={() => setSection(value)} className="min-w-0 flex-1 truncate whitespace-nowrap border-b-2 px-1 py-2.5 text-xs font-medium transition-opacity" style={{ borderColor: section === value ? "currentColor" : "transparent", opacity: section === value ? 1 : .5 }}>{label}</button>)}
        </div>
        <div className="flex shrink-0 items-center gap-3 px-3 py-2.5">
            <div role="group" aria-label="资产项目范围" className="flex min-w-0 flex-1 items-center gap-3 text-xs">
                <button type="button" aria-pressed={scope === "current"} disabled={!projectId} title={!projectId ? "请先选择项目" : "只看当前项目的素材"} onClick={() => setScope("current")} className="whitespace-nowrap disabled:opacity-25" style={{ opacity: scope === "current" ? 1 : .5 }}>当前项目</button>
                <button type="button" aria-pressed={scope === "all"} title="当前账号全部项目" onClick={() => setScope("all")} className="whitespace-nowrap" style={{ opacity: scope === "all" ? 1 : .5 }}>全部项目</button>
            </div>
            <button type="button" aria-label="筛选资产" aria-expanded={filtersOpen} className="rounded p-1.5 hover:bg-current/10" style={{ color: kind || status || date ? "#60a5fa" : undefined }} onClick={() => setFiltersOpen((value) => !value)}><SlidersHorizontal className="size-3.5" /></button>
            {section === "history" ? <button type="button" aria-label="刷新生成历史" className="rounded p-1.5 hover:bg-current/10" onClick={() => void history.refetch()}><RefreshCw className="size-3.5" /></button> : null}
        </div>
        <div className="shrink-0 px-3 pb-2"><Input size="small" allowClear aria-label="搜索资产" placeholder={section === "history" ? "搜索模型、任务或提示词" : "搜索素材名称、标签"} prefix={<Search className="size-3.5 opacity-50" />} value={keyword} onChange={(event) => setKeyword(event.target.value)} /></div>
        {filtersOpen ? <div aria-label="资产筛选条件" className="grid shrink-0 grid-cols-2 gap-2 px-3 pb-3 text-xs">
            <select aria-label="资产类型" value={kind} onChange={(event) => setKind(event.target.value)} className="min-w-0 rounded-md border border-current/15 bg-[var(--background)] px-2 py-1.5 text-[var(--foreground)]">
                <option value="">全部类型</option>{Object.entries(assetKindLabels).filter(([key]) => !["panorama", ...(section === "history" ? ["text"] : ["composition", "preparation"])].includes(key)).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
            {section === "history" ? <select aria-label="生成状态" value={status} onChange={(event) => setStatus(event.target.value)} className="min-w-0 rounded-md border border-current/15 bg-[var(--background)] px-2 py-1.5 text-[var(--foreground)]"><option value="">全部状态</option>{Object.entries(generationStatusLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select> : null}
            <Input type="date" aria-label="资产日期" value={date} onChange={(event) => setDate(event.target.value)} className="min-w-0" />
            <Button size="small" onClick={() => { setKind(""); setStatus(""); setDate(""); }}>重置筛选</Button>
        </div> : null}
        {!compact && onProjectChange ? <div className="shrink-0 px-3 pb-3"><Select aria-label="选择资产项目" className="min-w-48 max-w-full" value={projectId || undefined} placeholder="选择项目（可选）" allowClear onChange={(value) => { setScope(value ? "current" : "all"); onProjectChange(value || ""); }} options={projects.map((project) => ({ value: project.id, label: project.title }))} /></div> : null}
        <div className="thin-scrollbar min-h-0 flex-1 overflow-y-auto px-3 pb-3" aria-busy={section === "history" && history.isFetching}>
            {error ? <div role="alert" className="rounded-lg border border-red-400/30 p-3 text-xs text-red-400">{error instanceof Error ? error.message : "读取失败"}<Button size="small" className="mt-2" onClick={() => void history.refetch()}>重试</Button></div> : section === "history" && history.isLoading ? <div className="flex justify-center py-16"><Spin size="small" /></div> : !tiles.length ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} className="py-12" description={section === "history" ? "暂无生成历史" : section === "uploaded" ? "暂无上传素材" : "暂无保存素材"} /> : Array.from(groups, ([dateLabel, items]) => <section key={dateLabel} className="mb-4"><h3 className="mb-2 text-xs opacity-50">{dateLabel}</h3><div className={compact ? "grid grid-cols-2 gap-2.5" : "grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6"}>{items.map((tile) => <div key={tile.id} data-asset-card={tile.id} className="group relative min-w-0">
                <button type="button" onClick={() => setSelected(tile)} draggable={Boolean(onAssetDragStart && (tile.url || tile.asset?.kind === "text"))} onDragStart={(event) => { if (!onAssetDragStart) return; event.dataTransfer.setData(CANVAS_ASSET_DRAG_MIME, "asset"); event.dataTransfer.effectAllowed = "copy"; const payload = tile.asset ? assetPayload(tile.asset) : tile.kind === "image" ? { kind: "image" as const, title: tile.title, dataUrl: tile.url } : { kind: tile.kind === "audio" ? "audio" as const : "video" as const, title: tile.title, url: tile.url }; onAssetDragStart(payload); }} onDragEnd={onAssetDragEnd} aria-label={"查看素材：" + tile.title} title={tile.title} style={{ overflow: "hidden" }} className="relative block aspect-square w-full overflow-hidden rounded-xl border border-current/10 bg-current/5 text-left transition hover:border-blue-400/60 focus-visible:outline-2 focus-visible:outline-blue-400">
                    <AssetThumbnail tile={tile} />
                    {tile.durationMs ? <span className="absolute bottom-1.5 left-1.5 rounded bg-black/65 px-1 text-[10px] leading-4 text-white">{(tile.durationMs / 1000).toFixed(1)}s</span> : null}
                    {tile.record && !["success", "succeeded", "completed"].includes(tile.record.status) ? <span className="absolute top-1.5 left-1.5 max-w-[90%] truncate rounded bg-black/65 px-1.5 text-[10px] leading-5 text-white">{generationStatusLabels[tile.record.status] || tile.record.status}{generationIsRunning(tile.record.status) ? " " + tile.record.progress + "%" : ""}</span> : null}
                </button>
                <div className="mt-1.5 truncate text-[11px] opacity-65" title={tile.title}>{tile.title}</div>
                {(tile.url || tile.asset?.kind === "text") ? <button type="button" aria-label={"插入素材：" + tile.title} title={onInsert ? "插入当前画布" : "使用素材创建画布"} onClick={() => void insert(tile)} className="absolute right-1.5 bottom-7 grid size-6 place-items-center rounded-md bg-black/70 text-white opacity-0 transition group-hover:opacity-100 focus-visible:opacity-100"><Plus className="size-3.5" /></button> : null}
            </div>)}</div></section>)}
            {total > pageSize ? <Pagination aria-label="资产分页" size="small" className="!mt-3 flex flex-wrap justify-center" current={page} pageSize={pageSize} total={total} showSizeChanger={false} onChange={setPage} /> : null}
        </div>
        <input ref={input} type="file" multiple className="hidden" accept="image/*,video/*,audio/*,.txt,.md" onChange={(event) => void upload(event.target.files)} />
        <Drawer title={selected?.title || "资产详情"} open={Boolean(selected)} onClose={() => setSelected(null)} size="large" destroyOnHidden>
            {selected ? <div className="space-y-5"><AssetPreview tile={selected} />
                <div className="flex flex-wrap gap-2"><Tag>{assetKindLabels[selected.kind] || selected.kind}</Tag>{selected.record ? <Tag>{generationStatusLabels[selected.record.status] || selected.record.status}</Tag> : null}<span className="text-xs opacity-55">{selected.date}</span></div>
                <div className="flex flex-wrap gap-2">{selected.url || selected.asset?.kind === "text" ? <><Button type="primary" onClick={() => void insert(selected)}>{onInsert ? "插入当前画布" : "使用素材创建画布"}</Button><Button icon={<Download className="size-3.5" />} onClick={() => void download(selected)}>下载</Button>{selected.record || section === "uploaded" ? <Button onClick={() => void save(selected)}>保存到我保存的</Button> : null}</> : null}{selected.asset && storedAssets.some((asset) => asset.id === selected.asset!.id) ? <Button onClick={() => { setEditing(selected.asset!); setFormOpen(true); }}>编辑素材</Button> : null}</div>
                {selected.record ? <Spin spinning={detailQuery.isLoading}>{detailQuery.error ? <div role="alert">读取详情失败<Button onClick={() => void detailQuery.refetch()}>重试</Button></div> : detail ? <>
                    {detail.error ? <p className="text-red-500">{generationErrorMessage(detail.error)}</p> : null}
                    <div className="space-y-5">{([["原始提示词", detail.originalPrompt], ["最终提交提示词", detail.finalPrompt]] as const).map(([label, text]) => <section key={label}><div className="mb-2 flex items-center justify-between"><h3 className="font-medium">{label}</h3>{text ? <Button size="small" onClick={() => copy(text)}>复制</Button> : null}</div><pre className="max-h-80 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-current/5 p-3 text-sm">{text || "未记录"}</pre></section>)}
                    <section><h3 className="mb-2 font-medium">参考素材</h3>{(["referenceImages", "referenceVideos", "referenceAudios"] as const).map((key) => Array.isArray(detail.parameters?.[key]) ? (detail.parameters[key] as unknown[]).map((url, index) => typeof url === "string" && /^https?:/.test(url) ? <div key={key + index} className="mb-3"><AssetPreview tile={{ id: key + index, title: "参考素材 " + (index + 1), kind: key === "referenceImages" ? "image" : key === "referenceAudios" ? "audio" : "video", url, date: "" }} /></div> : null) : null)}</section>
                    <details><summary className="cursor-pointer">当次参数快照</summary><pre className="mt-2 max-h-96 overflow-auto whitespace-pre-wrap break-words bg-current/5 p-3 text-xs">{JSON.stringify(detail.parameters || {}, null, 2)}</pre></details>
                    <div className="flex flex-wrap gap-2">{detail.kind !== "composition" ? <Button onClick={reuse}>按已记录配置新建草稿</Button> : null}{scopedProjects.some((project) => project.id === detail.sourceId || project.nodes.some((node) => node.id === detail.sourceId)) ? <Button onClick={() => router.push("/canvas/" + scopedProjects.find((project) => project.id === detail.sourceId || project.nodes.some((node) => node.id === detail.sourceId))!.id)}>打开原画布</Button> : null}</div></div>
                </> : null}</Spin> : null}
            </div> : null}
        </Drawer>
        <AssetFormModal open={formOpen} asset={editing} projectId={projectId} onClose={() => setFormOpen(false)} />
        <Modal title="资产库" open={expanded} onCancel={() => setExpanded(false)} footer={null} width="min(1400px, 94vw)" destroyOnHidden styles={{ body: { height: "78vh", overflow: "hidden" } }}>
            {expanded ? <AssetLibraryBrowser {...{ projectId, currentNodes, onInsert, onAssetDragStart, onAssetDragEnd }} initialSection={section} initialScope={scope} /> : null}
        </Modal>
    </div>;
}

function AssetThumbnail({ tile }: { tile: Tile }) {
    const [failed, setFailed] = useState(false);
    const [duration, setDuration] = useState(0);
    if (tile.kind === "text") return <span className="line-clamp-6 block break-words p-3 text-xs opacity-65">{tile.asset?.kind === "text" ? tile.asset.data.content : tile.title}</span>;
    if (tile.kind === "audio") return <span className="grid size-full place-items-center"><Music2 className="size-10 opacity-40" /></span>;
    if (!tile.url || failed) return <span className="flex size-full flex-col items-center justify-center gap-2 p-2 text-center text-xs opacity-45"><FileText className="size-7" />{failed ? "预览暂不可用" : assetKindLabels[tile.kind] || "生成任务"}</span>;
    if (tile.kind === "image") return <img src={tile.url} alt={tile.title} loading="lazy" draggable={false} onError={() => setFailed(true)} className="size-full object-cover" />;
    return <><video src={tile.url + "#t=0.1"} muted playsInline preload="metadata" onLoadedMetadata={(event) => { if (Number.isFinite(event.currentTarget.duration)) setDuration(event.currentTarget.duration); }} onError={() => setFailed(true)} className="size-full object-cover" />{!tile.durationMs && duration > 0 ? <span className="absolute bottom-1.5 left-1.5 rounded bg-black/65 px-1 text-[10px] leading-4 text-white">{duration.toFixed(1)}s</span> : null}</>;
}
function AssetPreview({ tile }: { tile: Tile }) {
    const [url, setUrl] = useState(tile.url);
    useEffect(() => { let cancelled = false; const asset = tile.asset; setUrl(tile.url); if (asset && asset.kind !== "text" && asset.data.storageKey) void (asset.kind === "image" ? resolveImageUrl(asset.data.storageKey, tile.url) : resolveMediaUrl(asset.data.storageKey, tile.url)).then((value) => { if (!cancelled) setUrl(value); }).catch(() => {}); return () => { cancelled = true; }; }, [tile]);
    if (tile.asset?.kind === "text") return <pre className="max-h-96 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-current/5 p-3">{tile.asset.data.content}</pre>;
    if (!url) return null;
    if (tile.kind === "image") return <img src={url} alt={tile.title} className="max-h-96 max-w-full rounded-lg object-contain" />;
    if (tile.kind === "audio") return <audio src={url} controls preload="none" className="w-full" />;
    return <video src={url} controls playsInline preload="metadata" className="max-h-96 w-full rounded-lg" />;
}
