"use client";

/** 实现节点/连线右键菜单与画布空白区菜单，包括截帧、素材、撤销和增删操作。 */

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { BetweenHorizontalStart, Eraser, GalleryHorizontal, GalleryHorizontalEnd, Copy, Plus, Trash2 } from "lucide-react";

import { canvasThemes } from "@/lib/canvas-theme";
import { useThemeStore } from "@/stores/use-theme-store";
import type { ContextMenuState } from "../types";
import type { VideoFramePosition } from "../utils/canvas-video-frame";

export function CanvasNodeContextMenu({ menu, canCaptureVideoFrame, canClearContent, onClose, onCaptureVideoFrame, onDuplicate, canDuplicateNode, onDuplicateNode, onClearContent, onDelete }: { menu: Exclude<ContextMenuState, { type: "canvas" }>; canCaptureVideoFrame: boolean; canClearContent: boolean; onClose: () => void; onCaptureVideoFrame: (position: VideoFramePosition) => void; onDuplicate: () => void; canDuplicateNode: boolean; onDuplicateNode: () => void; onClearContent: () => void; onDelete: () => void }) {
    const theme = canvasThemes[useThemeStore((state) => state.theme)];

    useEffect(() => {
        const close = (event: PointerEvent) => {
            const target = event.target;
            if (target instanceof Element && target.closest(".ant-popover")) return;
            onClose();
        };
        window.addEventListener("pointerdown", close);
        return () => window.removeEventListener("pointerdown", close);
    }, [onClose]);

    return (
        <div
            className="fixed z-[80] min-w-44 overflow-hidden rounded-xl border py-1 shadow-2xl"
            style={{ left: menu.x, top: menu.y, background: theme.toolbar.panel, borderColor: theme.toolbar.border, color: theme.node.text }}
            onPointerDown={(event) => event.stopPropagation()}
        >
            {canCaptureVideoFrame ? (
                <>
                    <MenuButton icon={<BetweenHorizontalStart className="size-4" />} label="截取首帧" onClick={() => onCaptureVideoFrame("first")} />
                    <MenuButton icon={<GalleryHorizontalEnd className="size-4" />} label="截取尾帧" onClick={() => onCaptureVideoFrame("last")} />
                    <MenuButton icon={<GalleryHorizontal className="size-4" />} label="截取当前帧" onClick={() => onCaptureVideoFrame("current")} />
                    <div className="my-1 border-t" style={{ borderColor: theme.toolbar.border }} />
                </>
            ) : null}
            {menu.type === "node" ? <MenuButton icon={<Plus className="size-4" />} label="复制内容" onClick={onDuplicate} /> : null}
            {menu.type === "node" && canDuplicateNode ? <MenuButton icon={<Copy className="size-4" />} label="复制节点（含参考）" onClick={onDuplicateNode} /> : null}
            {canClearContent ? <MenuButton icon={<Eraser className="size-4" />} label="清空内容" onClick={onClearContent} /> : null}
            <MenuButton icon={<Trash2 className="size-4" />} label={menu.type === "node" ? "删除节点" : "删除连线"} onClick={onDelete} danger />
        </div>
    );
}

export function CanvasBackgroundContextMenu({ menu, canSaveAsset, canUndo, canRedo, onClose, onUpload, onSaveAsset, onAddNode, onUndo, onRedo, onPaste }: { menu: { x: number; y: number }; canSaveAsset: boolean; canUndo: boolean; canRedo: boolean; onClose: () => void; onUpload: () => void; onSaveAsset: () => void; onAddNode: () => void; onUndo: () => void; onRedo: () => void; onPaste: () => void }) {
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const ref = useRef<HTMLDivElement>(null);
    const [position, setPosition] = useState(menu);
    useLayoutEffect(() => {
        const place = () => {
            const rect = ref.current?.getBoundingClientRect();
            // 菜单实际尺寸只有渲染后可测；按该尺寸夹紧坐标，避免靠近边缘时溢出视口。
            if (rect) setPosition({ x: Math.max(8, Math.min(menu.x, window.innerWidth - rect.width - 8)), y: Math.max(8, Math.min(menu.y, window.innerHeight - rect.height - 8)) });
        };
        place();
        window.addEventListener("resize", place);
        return () => window.removeEventListener("resize", place);
    }, [menu.x, menu.y]);
    useEffect(() => {
        const close = () => onClose();
        const key = (event: KeyboardEvent) => { if (event.key === "Escape") { event.stopPropagation(); onClose(); } };
        window.addEventListener("pointerdown", close);
        window.addEventListener("keydown", key);
        return () => { window.removeEventListener("pointerdown", close); window.removeEventListener("keydown", key); };
    }, [onClose]);
    const divider = <div className="my-1 border-t" style={{ borderColor: theme.toolbar.border }} />;
    return <div ref={ref} role="menu" aria-label="画布菜单" data-canvas-no-zoom className="thin-scrollbar fixed z-[80] w-60 max-w-[calc(100vw-16px)] max-h-[calc(100dvh-16px)] overflow-y-auto rounded-xl border py-1 shadow-2xl" style={{ left: position.x, top: position.y, background: theme.node.panel, borderColor: theme.toolbar.border, color: theme.node.text }} onPointerDown={(event) => event.stopPropagation()} onContextMenu={(event) => { event.preventDefault(); event.stopPropagation(); }}>
        <MenuButton label="上传" onClick={onUpload} />
        <MenuButton label="保存到我的资产" disabled={!canSaveAsset} onClick={onSaveAsset} />
        <MenuButton label="添加节点" onClick={onAddNode} />
        {divider}
        <MenuButton label="撤销" shortcut="Ctrl+Z" disabled={!canUndo} onClick={onUndo} />
        <MenuButton label="重做" shortcut="Shift+Ctrl+Z" disabled={!canRedo} onClick={onRedo} />
        {divider}
        <MenuButton label="粘贴" shortcut="Ctrl+V" onClick={onPaste} />
    </div>;
}

function MenuButton({ icon, label, onClick, danger = false, disabled = false, shortcut }: { icon?: ReactNode; label: string; onClick?: () => void; danger?: boolean; disabled?: boolean; shortcut?: string }) {
    const theme = canvasThemes[useThemeStore((state) => state.theme)];

    return (
        <button type="button" disabled={disabled} className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs transition-colors hover:opacity-80 disabled:cursor-not-allowed disabled:opacity-35" style={{ color: danger ? "#f87171" : theme.node.text }} onClick={onClick}>
            {icon}
            <span>{label}</span>
            {shortcut ? <span className="ml-auto text-xs" style={{ color: theme.node.muted }}>{shortcut}</span> : null}
        </button>
    );
}
