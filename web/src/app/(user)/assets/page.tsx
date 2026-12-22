"use client";
/**
 * 文件职责：提供个人资产库入口，读取 URL 中的项目/分类筛选，并打开资产管理与导入导出面板。
 */

import { useEffect, useState } from "react";
import { Button, Modal } from "antd";
import { AssetLibraryBrowser } from "@/components/assets/asset-library-browser";
import AssetManagement from "@/components/assets/asset-management";
import type { AssetSection } from "@/components/assets/asset-library-utils";
export default function AssetsPage() {
    const [filters, setFilters] = useState<{ projectId: string; section: AssetSection }>({ projectId: "", section: "history" });
    const [ready, setReady] = useState(false);
    const [manage, setManage] = useState(false);
    useEffect(() => {
        // 首次渲染和浏览器前进/后退都从 URL 恢复当前项目与资产分类，读取完成前不挂载列表。
        const read = () => { const params = new URLSearchParams(window.location.search); const value = params.get("section"); setFilters({ projectId: params.get("project") || "", section: value === "saved" || value === "uploaded" ? value : "history" }); setReady(true); };
        read(); window.addEventListener("popstate", read); return () => window.removeEventListener("popstate", read);
    }, []);
    return <main className="flex h-full min-h-0 flex-col">
        <div className="flex shrink-0 items-center justify-end gap-2 px-4 pt-3"><Button size="small" onClick={() => setManage(true)}>管理素材 / 导入导出</Button></div>
        <div className="min-h-0 flex-1">{ready ? <AssetLibraryBrowser projectId={filters.projectId} initialSection={filters.section} onProjectChange={(projectId) => { setFilters((value) => ({ ...value, projectId })); const url = new URL(window.location.href); if (projectId) url.searchParams.set("project", projectId); else url.searchParams.delete("project"); window.history.replaceState(null, "", url); }} /> : null}</div>
        <Modal title="素材管理" open={manage} onCancel={() => setManage(false)} footer={null} width="min(1400px, 94vw)" destroyOnHidden styles={{ body: { height: "78vh" } }}><AssetManagement /></Modal>
    </main>;
}
