"use client";

/**
 * 文件职责：展示用户画布列表，并负责新建、导入、导出和批量删除入口。
 */

import { useRef } from "react";
import { useRouter } from "next/navigation";
import { App, Button } from "antd";
import { Download, FileUp, Plus } from "lucide-react";

import { readZip } from "@/lib/zip";
import { setMediaBlob } from "@/services/file-storage";
import { setImageBlob } from "@/services/image-storage";
import { CanvasDeleteProjectsDialog } from "./components/canvas-delete-projects-dialog";
import { CanvasProjectCard } from "./components/canvas-project-card";
import type { CanvasExportFile } from "./export-types";
import { useCanvasStore } from "./stores/use-canvas-store";
import { useUserStore } from "@/stores/use-user-store";
import { useCanvasUiStore } from "./stores/use-canvas-ui-store";
import { exportCanvasProjects } from "./utils/canvas-export";

export default function CanvasPage() {
    const { message } = App.useApp();
    const router = useRouter();
    const inputRef = useRef<HTMLInputElement>(null);
    const hydrated = useCanvasStore((state) => state.hydrated);
    const owner = useCanvasStore((state) => state.ownerId);
    const userId = useUserStore((state) => state.user?.id);
    const ready = useUserStore((state) => state.isReady);
    const token = useUserStore((state) => state.token);
    const loadError = useCanvasStore((state) => state.loadError);
    const projects = useCanvasStore((state) => state.projects);
    const createProject = useCanvasStore((state) => state.createProject);
    const importProject = useCanvasStore((state) => state.importProject);
    const selectedIds = useCanvasUiStore((state) => state.selectedProjectIds);
    const setDeleteIds = useCanvasUiStore((state) => state.setDeleteProjectIds);

    const enterProject = (id: string) => {
        router.push(`/canvas/${id}`);
    };
    const createAndEnter = () => enterProject(createProject(`无限画布 ${projects.length + 1}`));
    const importCanvas = async (file?: File) => {
        if (!file) return;
        try {
            const zip = await readZip(file);
            const projectFile = zip.get("projects.json");
            if (!projectFile) throw new Error("missing projects.json");
            const data = JSON.parse(await projectFile.text()) as CanvasExportFile;
            // Restore blobs before projects so imported nodes never briefly point at missing local media.
            await Promise.all(
                data.projects.flatMap((project) =>
                    project.files.map(async (item) => {
                        const blob = zip.get(item.path);
                        if (!blob) return;
                        const typedBlob = blob.type ? blob : blob.slice(0, blob.size, item.mimeType);
                        await (item.storageKey.startsWith("image:") ? setImageBlob(item.storageKey, typedBlob) : setMediaBlob(item.storageKey, typedBlob));
                    }),
                ),
            );
            data.projects.forEach((item) => importProject(item.project));
            message.success(`已导入 ${data.projects.length} 个画布`);
        } catch {
            message.error("导入失败，请选择有效的画布压缩包");
        } finally {
            if (inputRef.current) inputRef.current.value = "";
        }
    };

    if (!ready || !token || !userId || !hydrated || owner !== userId) return <main className="app-workspace-bg grid h-full place-items-center text-sm text-muted-foreground">正在加载当前账号画布…</main>;

    return (
        <main className="app-workspace-bg h-full overflow-auto text-foreground">
            <div className="mx-auto flex w-full max-w-[1280px] flex-col gap-7 px-4 py-8 sm:px-6 sm:py-10 lg:px-8">
                {loadError ? (
                    <p role="alert" className="rounded-xl border border-red-500/20 bg-red-500/8 px-4 py-3 text-sm text-red-600 dark:text-red-300">
                        {loadError}
                    </p>
                ) : null}
                <header className="grid gap-5 border-b border-border/70 pb-7 lg:grid-cols-[1fr_auto] lg:items-end">
                    <div>
                        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-primary">Canvas Library</p>
                        <h1 className="mt-3 text-3xl font-semibold tracking-[-0.03em] sm:text-4xl">无限画布</h1>
                        <p className="mt-3 max-w-2xl text-sm leading-6 text-muted-foreground">编辑后自动保存到服务器；断网或编辑权变化时保留本机草稿，恢复时优先核对数据库版本。</p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 lg:justify-end">
                        {selectedIds.length ? (
                            <>
                                <Button
                                    disabled={!hydrated}
                                    icon={<Download className="size-4" />}
                                    onClick={() =>
                                        void exportCanvasProjects(
                                            projects.filter((project) => selectedIds.includes(project.id)),
                                            `无限画布-${selectedIds.length}个项目`,
                                        ).catch((error) => message.error(error instanceof Error ? error.message : "导出失败"))
                                    }
                                >
                                    导出选中
                                </Button>
                                <Button disabled={!hydrated} onClick={() => setDeleteIds(selectedIds)}>
                                    删除选中
                                </Button>
                            </>
                        ) : null}
                        {projects.length ? (
                            <Button disabled={!hydrated} onClick={() => setDeleteIds(projects.map((project) => project.id))}>
                                删除全部
                            </Button>
                        ) : null}
                        <Button disabled={!hydrated} icon={<FileUp className="size-4" />} onClick={() => inputRef.current?.click()}>
                            导入画布
                        </Button>
                        <Button disabled={!hydrated} type="primary" className="!rounded-xl !shadow-[0_8px_20px_color-mix(in_oklab,var(--primary)_20%,transparent)]" icon={<Plus className="size-4" />} onClick={createAndEnter}>
                            新建画布
                        </Button>
                    </div>
                </header>

                {!hydrated ? (
                    <section className="flex min-h-[360px] items-center justify-center border-y border-border/70 text-sm text-muted-foreground">正在加载画布...</section>
                ) : projects.length ? (
                    <div className="grid gap-5 [grid-template-columns:repeat(auto-fit,minmax(min(100%,19rem),1fr))]">
                        {projects.map((project) => (
                            <CanvasProjectCard key={project.id} project={project} />
                        ))}
                    </div>
                ) : (
                    <section className="surface-elevated flex min-h-[360px] flex-col items-center justify-center rounded-3xl px-6 text-center">
                        <div className="grid size-14 place-items-center rounded-2xl bg-accent text-accent-foreground">
                            <Plus className="size-6" />
                        </div>
                        <h2 className="mt-5 text-xl font-semibold">还没有画布</h2>
                        <p className="mt-3 max-w-sm text-sm leading-6 text-muted-foreground">新建一个画布后，就可以独立保存节点、连线、创作上下文和画布外观。</p>
                        <Button type="primary" className="mt-6 !rounded-xl" icon={<Plus className="size-4" />} onClick={createAndEnter}>
                            新建画布
                        </Button>
                    </section>
                )}
            </div>

            <input ref={inputRef} type="file" accept="application/zip,.zip" className="hidden" onChange={(event) => void importCanvas(event.target.files?.[0])} />
            <CanvasDeleteProjectsDialog />
        </main>
    );
}
