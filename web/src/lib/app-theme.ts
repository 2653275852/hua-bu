/**
 * 文件职责：实现共享领域逻辑中的主题职责。
 */

import type { CSSProperties } from "react";
import type { ThemeConfig } from "antd";
import { theme as antdTheme } from "antd";

const palette = {
    light: {
        primary: "#5146d8",
        primaryHover: "#4338ca",
        primaryText: "#ffffff",
        background: "#f8f8fc",
        container: "#fdfdff",
        elevated: "#ffffff",
        border: "#dfe2ec",
        text: "#252738",
        textSecondary: "#686b7d",
        menuBg: "#f0efff",
        menuText: "#3930a3",
        selectActiveBg: "#f4f3ff",
        selectSelectedBg: "#ebe9ff",
        selectText: "#3930a3",
        tableSelectedBg: "rgba(81, 70, 216, 0.07)",
        tableSelectedHoverBg: "rgba(81, 70, 216, 0.11)",
    },
    dark: {
        primary: "#a5b4fc",
        primaryHover: "#c7d2fe",
        primaryText: "#181827",
        background: "#161722",
        container: "#1e2030",
        elevated: "#242638",
        border: "rgba(255, 255, 255, 0.1)",
        text: "#f1f2f8",
        textSecondary: "#a7a9b8",
        menuBg: "#292b42",
        menuText: "#dfe3ff",
        selectActiveBg: "#292b42",
        selectSelectedBg: "#343753",
        selectText: "#eef0ff",
        tableSelectedBg: "rgba(165, 180, 252, 0.09)",
        tableSelectedHoverBg: "rgba(165, 180, 252, 0.14)",
    },
};

export const adminLayoutStyle = {
    siderWidth: 232,
    headerHeight: 56,
    brandHeight: 56,
    menu: { borderInlineEnd: 0, padding: "18px 12px", fontSize: 15 } satisfies CSSProperties,
    menuItem: { height: 44, lineHeight: "44px", marginBlock: 4, borderRadius: 8 } satisfies CSSProperties,
};

export function getAntThemeConfig(dark: boolean): ThemeConfig {
    const color = dark ? palette.dark : palette.light;

    return {
        algorithm: dark ? antdTheme.darkAlgorithm : antdTheme.defaultAlgorithm,
        cssVar: { key: dark ? "infinite-canvas-dark" : "infinite-canvas-light" },
        token: {
            colorPrimary: color.primary,
            colorInfo: color.primary,
            colorLink: color.primary,
            colorLinkHover: color.primaryHover,
            colorLinkActive: color.primary,
            colorTextLightSolid: color.primaryText,
            colorBgBase: color.background,
            colorBgContainer: color.container,
            colorBgElevated: color.elevated,
            colorBorder: color.border,
            colorText: color.text,
            colorTextSecondary: color.textSecondary,
            borderRadius: 10,
            borderRadiusLG: 16,
            controlHeight: 36,
            fontSize: 14,
            boxShadow: dark ? "0 1px 2px rgba(0,0,0,.18), 0 12px 32px rgba(0,0,0,.24), 0 28px 70px rgba(0,0,0,.25)" : "0 1px 2px rgba(30,41,59,.04), 0 10px 28px rgba(67,56,202,.07), 0 28px 70px rgba(30,41,59,.08)",
            boxShadowSecondary: dark ? "0 16px 44px rgba(0,0,0,.32)" : "0 18px 48px rgba(30,41,59,.12)",
        },
        components: {
            Button: {
                primaryShadow: "none",
            },
            Menu: {
                itemActiveBg: color.menuBg,
                itemHoverBg: color.menuBg,
                itemSelectedBg: color.menuBg,
                itemSelectedColor: color.menuText,
                darkItemHoverBg: palette.dark.menuBg,
                darkItemSelectedBg: palette.dark.menuBg,
                darkItemSelectedColor: palette.dark.menuText,
            },
            Select: {
                optionActiveBg: color.selectActiveBg,
                optionSelectedBg: color.selectSelectedBg,
                optionSelectedColor: color.selectText,
            },
            Table: {
                rowSelectedBg: color.tableSelectedBg,
                rowSelectedHoverBg: color.tableSelectedHoverBg,
            },
        },
    };
}
