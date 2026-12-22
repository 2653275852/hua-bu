"use client";

/** 在空画布上提供图片、视频、音频、剧本和合成节点的快捷创建入口。 */

import type { ReactNode } from "react";
import { FilePenLine, Image as ImageIcon, MousePointer2, Music2, Video, WandSparkles } from "lucide-react";

import { canvasThemes } from "@/lib/canvas-theme";
import { useThemeStore } from "@/stores/use-theme-store";

export function CanvasEmptyLauncher({ onAddImage, onAddVideo, onAddAudio, onAddScript, onAddComposition }: { onAddImage: () => void; onAddVideo: () => void; onAddAudio: () => void; onAddScript: () => void; onAddComposition: () => void }) {
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const actions = [
        { label: "图片生成", icon: <ImageIcon className="size-5" />, onClick: onAddImage },
        { label: "视频生成", icon: <Video className="size-5" />, onClick: onAddVideo },
        { label: "音频生成", icon: <Music2 className="size-5" />, onClick: onAddAudio },
        { label: "剧本生成", icon: <FilePenLine className="size-5" />, onClick: onAddScript },
        { label: "智能剪辑", icon: <WandSparkles className="size-5" />, onClick: onAddComposition },
    ];

    // 覆盖层本身不拦截画布手势，只有内部启动按钮重新启用指针事件。
    return (
        <div className="pointer-events-none absolute inset-x-5 top-1/2 z-30 flex -translate-y-1/2 justify-center">
            <div className="pointer-events-auto w-full max-w-[1120px]">
                <div className="mb-8 flex items-center justify-center gap-2 text-sm font-medium" style={{ color: theme.node.muted }}>
                    <MousePointer2 className="size-5" />
                    <span>双击画布自由创建节点，或从下方开始</span>
                </div>
                <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
                    {actions.map((action) => <EmptyAction key={action.label} icon={action.icon} label={action.label} onClick={action.onClick} />)}
                </div>
            </div>
        </div>
    );
}

function EmptyAction({ icon, label, onClick }: { icon: ReactNode; label: string; onClick: () => void }) {
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    return (
        <button type="button" className="flex min-h-20 items-center gap-4 rounded-2xl border px-4 text-left text-base font-semibold transition hover:-translate-y-0.5" style={{ background: theme.toolbar.panel, borderColor: theme.toolbar.border, color: theme.node.text }} onClick={onClick}>
            <span className="grid size-12 shrink-0 place-items-center rounded-xl" style={{ background: theme.toolbar.activeBg, color: theme.toolbar.activeText }}>{icon}</span>
            <span>{label}</span>
        </button>
    );
}
