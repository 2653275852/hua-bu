"use client";

/**
 * 文件职责：提供鼠标、触控和键盘可用的侧栏宽度调整交互，并在拖动中断时恢复页面状态。
 */

import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";

export function useCanvasPanelResize({ width, minWidth, maxWidth, direction, defaultWidth, onWidthChange }: {
    width: number; minWidth: number; maxWidth: number; direction: 1 | -1; defaultWidth: number; onWidthChange: (width: number) => void;
}) {
    const [resizing, setResizing] = useState(false);
    const cleanup = useRef<(() => void) | null>(null);
    useEffect(() => () => cleanup.current?.(), []);
    const minimum = Math.min(minWidth, maxWidth);
    const update = (next: number) => onWidthChange(Math.round(Math.min(maxWidth, Math.max(minimum, next))));
    const onPointerDown = (event: ReactPointerEvent<HTMLButtonElement>) => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.stopPropagation();
        cleanup.current?.();
        const element = event.currentTarget;
        const pointerId = event.pointerId;
        const startX = event.clientX;
        const startWidth = width;
        const cursor = document.body.style.cursor;
        const userSelect = document.body.style.userSelect;
        const move = (next: PointerEvent) => {
            if (next.pointerId === pointerId) update(startWidth + (next.clientX - startX) * direction);
        };
        const stop = () => {
            // Pointer cancellation or window blur must restore global styles as well as release event handlers.
            window.removeEventListener("pointermove", move);
            window.removeEventListener("pointerup", finish);
            window.removeEventListener("pointercancel", finish);
            window.removeEventListener("blur", stop);
            element.removeEventListener("lostpointercapture", stop);
            if (element.hasPointerCapture(pointerId)) element.releasePointerCapture(pointerId);
            document.body.style.cursor = cursor;
            document.body.style.userSelect = userSelect;
            cleanup.current = null;
            setResizing(false);
        };
        const finish = (next: PointerEvent) => { if (next.pointerId === pointerId) stop(); };
        cleanup.current = stop;
        element.setPointerCapture(pointerId);
        element.addEventListener("lostpointercapture", stop);
        window.addEventListener("pointermove", move);
        window.addEventListener("pointerup", finish);
        window.addEventListener("pointercancel", finish);
        window.addEventListener("blur", stop);
        document.body.style.cursor = "col-resize";
        document.body.style.userSelect = "none";
        setResizing(true);
    };
    const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
        if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
        event.preventDefault();
        event.stopPropagation();
        update(event.key === "Home" ? minimum : event.key === "End" ? maxWidth : width + (event.key === "ArrowRight" ? 1 : -1) * direction * (event.shiftKey ? 48 : 16));
    };
    return { resizing, handleProps: {
        onPointerDown, onKeyDown, onDoubleClick: () => update(defaultWidth), role: "separator" as const,
        "aria-orientation": "vertical" as const, "aria-valuemin": minimum, "aria-valuemax": maxWidth, "aria-valuenow": width,
        title: "拖动调整宽度；方向键微调，双击恢复默认宽度",
    } };
}
