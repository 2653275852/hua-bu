"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronRight, LayoutDashboard, PanelsTopLeft } from "lucide-react";
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

import { useCanvasStore, type CanvasProject } from "@/app/(user)/canvas/stores/use-canvas-store";
import { listCanvasProjects } from "@/services/api/canvas-tasks";
import { useUserStore } from "@/stores/use-user-store";

type Recent = Pick<CanvasProject, "id" | "title" | "updatedAt" | "nodeCount">;
type StudioMode = "gallery" | "projects";
type Workspace = {
    mode: StudioMode;
    setMode: (mode: StudioMode) => void;
    collapsed: boolean;
    toggleSidebar: () => void;
    recent: Recent[] | null;
    failed: boolean;
    signedIn: boolean;
};

const StudioContext = createContext<Workspace | null>(null);
export function useStudio() {
    const workspace = useContext(StudioContext);
    if (!workspace) throw new Error("StudioWorkspace missing");
    return workspace;
}

function latest(projects: CanvasProject[]): Recent[] {
    return projects.map(({ id, title, updatedAt, nodeCount, isSummary, nodes }) => ({
        id, title, updatedAt, nodeCount: isSummary ? nodeCount : nodes?.length ?? nodeCount,
    })).sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt)).slice(0, 3);
}

function useRecentProjects() {
    const home = usePathname() === "/";
    const userId = useUserStore((s) => s.isReady && !s.sessionInvalid && s.user?.role !== "guest" ? s.user?.id : undefined);
    const token = useUserStore((s) => s.token);
    const signedIn = Boolean(userId && token);
    const cached = useCanvasStore((s) => home && signedIn && s.ownerId === userId && s.projectListLoaded ? s.projects : null);
    const [result, setResult] = useState<{ owner: string; items: Recent[]; failed: boolean } | null>(null);

    useEffect(() => {
        if (!home || !userId || !token || cached) {
            setResult(null);
            return;
        }
        // Avoid loadAccount here: its offline recovery path can read every local canvas journal.
        let cancelled = false;
        const frame = requestAnimationFrame(() => {
            void listCanvasProjects(token).then((projects) => {
                if (!cancelled) setResult({ owner: userId, items: latest(projects), failed: false });
            }).catch(() => {
                if (!cancelled) setResult({ owner: userId, items: [], failed: true });
            });
        });
        return () => { cancelled = true; cancelAnimationFrame(frame); };
    }, [home, userId, token, cached]);

    const current = result && result.owner === userId ? result : null;
    const recent = useMemo(() => cached ? latest(cached) : current?.items ?? null, [cached, current]);
    return { signedIn, recent, failed: !cached && Boolean(current?.failed) };
}

const MODE_KEY = "studio:home-layout";
const SIDEBAR_KEY = "studio:sidebar-collapsed";

export function StudioWorkspace({ children }: { children: ReactNode }) {
    const [mode, changeMode] = useState<StudioMode>("gallery");
    const [collapsed, setCollapsed] = useState(false);
    const projects = useRecentProjects();
    useEffect(() => {
        try {
            if (localStorage.getItem(MODE_KEY) === "projects") changeMode("projects");
            setCollapsed(localStorage.getItem(SIDEBAR_KEY) === "true");
        } catch { /* Storage may be disabled. */ }
    }, []);
    function setMode(next: StudioMode) {
        changeMode(next);
        try { localStorage.setItem(MODE_KEY, next); } catch { /* Keep the in-memory choice. */ }
    }
    function toggleSidebar() {
        setCollapsed(!collapsed);
        try { localStorage.setItem(SIDEBAR_KEY, String(!collapsed)); } catch { /* Session only. */ }
    }
    return <StudioContext.Provider value={{ mode, setMode, collapsed, toggleSidebar, ...projects }}>{children}</StudioContext.Provider>;
}

export function StudioModeSwitch() {
    const { mode, setMode } = useStudio();
    return (
        <div className="studio-switch" role="group" aria-label="首页布局">
            <button type="button" aria-pressed={mode === "gallery"} onClick={() => setMode("gallery")} title="作品展示优先">
                <PanelsTopLeft />作品展示
            </button>
            <button type="button" aria-pressed={mode === "projects"} onClick={() => setMode("projects")} title="继续创作优先">
                <LayoutDashboard />继续创作
            </button>
        </div>
    );
}

function formatTime(value: string) {
    const updated = new Date(value);
    if (Number.isNaN(updated.valueOf())) return "";
    const delta = (Date.now() - updated.valueOf()) / 60000;
    if (delta < 1) return "刚刚";
    if (delta < 60) return Math.floor(delta) + " 分钟前";
    if (delta < 1440) return Math.floor(delta / 60) + " 小时前";
    return updated.toLocaleDateString("zh-CN", { month: "short", day: "numeric" });
}

export function RecentCanvases({ sidebar = false }: { sidebar?: boolean }) {
    const { recent, signedIn, failed, mode, collapsed } = useStudio();
    if (!signedIn || (sidebar && (collapsed || mode === "projects"))) return null;
    return (
        <section className={sidebar ? "studio-recent side-recent" : "studio-recent main-recent"} aria-label="最近画布">
            <div className="studio-section-title">
                <h2>继续创作</h2>
                <Link prefetch={false} href="/canvas" aria-label="全部画布">{!sidebar && "全部画布"}<ChevronRight /></Link>
            </div>
            {recent?.length ? (
                <div className="studio-projects">
                    {recent.map(({ id, title, updatedAt, nodeCount }) => (
                        <Link key={id} prefetch={false} href={"/canvas/" + encodeURIComponent(id)} title={title}>
                            <b aria-hidden>{Array.from(title.trim())[0] || "画"}</b>
                            <div className="min-w-0"><span className="block truncate">{title || "未命名画布"}</span>
                                {!sidebar && <small>{[formatTime(updatedAt), nodeCount != null && nodeCount + " 个节点"].filter(Boolean).join(" · ")}</small>}
                            </div>
                        </Link>
                    ))}
                </div>
            ) : (
                <p className="text-xs text-muted-foreground" role="status">
                    {failed ? "最近画布暂时无法加载" : recent ? "还没有画布，写下想法开始创作" : "正在读取最近画布…"}
                </p>
            )}
        </section>
    );
}
