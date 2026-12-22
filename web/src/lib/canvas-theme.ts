/**
 * 文件职责：实现共享领域逻辑中的画布、主题职责。
 */

export type CanvasColorTheme = "light" | "dark";
export type CanvasBackgroundMode = "dots" | "lines" | "blank";

export const canvasThemes = {
    light: {
        canvas: {
            background: "#f3f4f9",
            dot: "rgba(75,79,112,.24)",
            line: "rgba(75,79,112,.10)",
            selectionStroke: "#5146d8",
            selectionFill: "rgba(81,70,216,.08)",
        },
        node: {
            label: "#616477",
            fill: "#eef0f6",
            panel: "#fbfbfe",
            stroke: "#dce0ea",
            activeStroke: "#5146d8",
            placeholder: "#8a8da0",
            text: "#282a3a",
            muted: "#717486",
            faint: "#a3a6b5",
        },
        toolbar: {
            panel: "rgba(251,251,254,.94)",
            border: "#dce0ea",
            item: "#616477",
            itemHover: "#eef0f6",
            activeBg: "#e9e7ff",
            activeText: "#3930a3",
        },
    },
    dark: {
        canvas: {
            background: "#151621",
            dot: "rgba(223,227,255,.20)",
            line: "rgba(223,227,255,.08)",
            selectionStroke: "#a5b4fc",
            selectionFill: "rgba(165,180,252,.12)",
        },
        node: {
            label: "#c7c9d8",
            fill: "#232534",
            panel: "#1c1e2b",
            stroke: "#383b4d",
            activeStroke: "#a5b4fc",
            placeholder: "#9699aa",
            text: "#f1f2f8",
            muted: "#b8bac8",
            faint: "#747789",
        },
        toolbar: {
            panel: "rgba(28,30,43,.94)",
            border: "#383b4d",
            item: "#c7c9d8",
            itemHover: "#282b3d",
            activeBg: "#343753",
            activeText: "#eef0ff",
        },
    },
} as const;

export type CanvasTheme = (typeof canvasThemes)[CanvasColorTheme];
