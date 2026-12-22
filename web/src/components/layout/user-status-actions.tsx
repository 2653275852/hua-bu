"use client";

/**
 * 文件职责：提供账户菜单、配置与主题入口，并分页查看算力点余额明细。
 */

import { useState, type CSSProperties, type RefObject } from "react";
import { Avatar, Button, Drawer, Dropdown, Empty, List, Skeleton, Tooltip } from "antd";
import { Keyboard, LogOut, ReceiptText, Settings2, Shield } from "lucide-react";
import type { ItemType } from "antd/es/menu/interface";
import Link from "next/link";

import { AnimatedThemeToggler } from "@/components/ui/animated-theme-toggler";
import { CreditSymbol } from "@/constant/credits";
import { canvasThemes } from "@/lib/canvas-theme";
import { useConfigStore } from "@/stores/use-config-store";
import { useThemeStore } from "@/stores/use-theme-store";
import { useUserStore } from "@/stores/use-user-store";
import { fetchCreditLogs, type CreditLog } from "@/services/api/credits";

type UserStatusActionsProps = {
    showConfig?: boolean;
    variant?: "default" | "canvas";
    onOpenShortcuts?: () => void;
    accountOpen?: boolean;
    onAccountOpenChange?: (open: boolean) => void;
    accountRef?: RefObject<HTMLDivElement | null>;
    getPopupContainer?: (node: HTMLElement) => HTMLElement;
};

export function UserStatusActions({ showConfig = true, variant = "default", onOpenShortcuts, accountOpen, onAccountOpenChange, accountRef, getPopupContainer }: UserStatusActionsProps) {
    const theme = useThemeStore((state) => state.theme);
    const setTheme = useThemeStore((state) => state.setTheme);
    const user = useUserStore((state) => state.user);
    const token = useUserStore((state) => state.token);
    const hydrateUser = useUserStore((state) => state.hydrateUser);
    const logout = useUserStore((state) => state.clearSession);
    const openConfigDialog = useConfigStore((state) => state.openConfigDialog);
    const canvasTheme = canvasThemes[theme];
    const userName = user?.displayName || user?.username || "";
    const credits = user?.credits ?? 0;
    const avatarUrl = user?.avatarUrl?.trim();
    const avatarText = (userName.trim()[0] || "U").toUpperCase();
    const [creditOpen, setCreditOpen] = useState(false);
    const [creditLoading, setCreditLoading] = useState(false);
    const [creditLogs, setCreditLogs] = useState<CreditLog[]>([]);
    const [creditTotal, setCreditTotal] = useState(0);
    const [creditPage, setCreditPage] = useState(1);

    const openCreditLogs = async (page = 1) => {
        if (!token) return;
        setCreditOpen(true);
        setCreditLoading(true);
        try {
            const result = await fetchCreditLogs(token, page);
            setCreditLogs(result.items);
            setCreditTotal(result.total);
            setCreditPage(page);
            // Refresh the user summary alongside the ledger so the displayed balance reflects the latest account state.
            await hydrateUser();
        } finally {
            setCreditLoading(false);
        }
    };
    const naturalIconClass = "inline-flex size-7 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-[background-color,color,transform] duration-200 hover:bg-accent hover:text-accent-foreground active:scale-95 [&_svg]:size-4";
    const iconStyle: CSSProperties | undefined = variant === "canvas" ? { color: canvasTheme.node.text } : undefined;
    const avatarStyle: CSSProperties | undefined = variant === "canvas" ? { borderColor: canvasTheme.toolbar.border, color: canvasTheme.node.text, background: "transparent" } : undefined;
    const menuItems: ItemType[] = [
        { key: "user", disabled: true, label: <span className="font-medium text-current">{userName}</span> },
        ...(user?.role === "admin" ? [{ key: "admin", icon: <Shield className="size-4" />, label: <Link prefetch={false} href="/admin">管理后台</Link> }] : []),
        { key: "credits", icon: <ReceiptText className="size-4" />, label: "算力点明细", onClick: () => void openCreditLogs() },
        ...(onOpenShortcuts ? [{ key: "shortcuts", icon: <Keyboard className="size-4" />, label: "快捷键", onClick: onOpenShortcuts }] : []),
        { type: "divider" },
        { key: "logout", icon: <LogOut className="size-4" />, label: "退出登录", onClick: logout },
    ];

    return (
        <div className="inline-flex shrink-0 items-center gap-1">
            {user ? (
                <Tooltip title="当前算力点余额 · 点击查看明细" placement="bottom">
                    <button
                        type="button"
                        onClick={() => void openCreditLogs()}
                        aria-label={`算力点余额 ${credits.toLocaleString()}，点击查看明细`}
                        className="flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-1.5 text-xs font-medium tabular-nums text-muted-foreground transition-[background-color,color,transform] duration-200 hover:bg-accent hover:text-accent-foreground active:scale-95"
                        style={iconStyle}
                    >
                        <CreditSymbol className="text-sm leading-none" />
                        {variant === "canvas" ? <span className="hidden max-w-20 truncate @min-[640px]:inline">{credits.toLocaleString()}</span> : <>
                            <span className="hidden max-w-16 truncate min-[400px]:inline sm:hidden">{new Intl.NumberFormat("zh-CN", { notation: "compact", maximumFractionDigits: 1 }).format(credits)}</span>
                            <span className="hidden max-w-52 truncate sm:inline">{credits.toLocaleString()}</span>
                        </>}
                    </button>
                </Tooltip>
            ) : null}
            {showConfig ? (
                <button type="button" className={naturalIconClass} style={iconStyle} onClick={() => openConfigDialog(false)} aria-label="配置" title="配置">
                    <Settings2 className="size-4" />
                </button>
            ) : null}
            <AnimatedThemeToggler theme={theme} onThemeChange={setTheme} className={naturalIconClass} style={iconStyle} aria-label={theme === "dark" ? "切换到浅色主题" : "切换到深色主题"} title={theme === "dark" ? "切换到浅色主题" : "切换到深色主题"} />
            {!user && onOpenShortcuts ? (
                <button type="button" className={naturalIconClass} style={iconStyle} onClick={onOpenShortcuts} aria-label="快捷键" title="快捷键">
                    <Keyboard className="size-4" />
                </button>
            ) : null}
            {!user ? (
                <Link prefetch={false} href="/login" className="rounded-lg px-2 py-1.5 text-sm font-medium text-muted-foreground transition-[background-color,color,transform] duration-200 hover:bg-accent hover:text-accent-foreground active:scale-95" style={iconStyle}>
                    登录
                </Link>
            ) : null}
            {user ? (
                <div ref={accountRef}>
                    <Dropdown open={accountOpen} onOpenChange={onAccountOpenChange} trigger={["click"]} placement="bottomRight" getPopupContainer={getPopupContainer} styles={{ root: { minWidth: 150 } }} menu={{ items: menuItems }}>
                        <button type="button" className="flex size-7 shrink-0 items-center justify-center rounded-full bg-transparent p-0 text-[0] leading-[0] transition" aria-label="账户菜单">
                            <Avatar
                                size={24}
                                src={avatarUrl ? <img src={avatarUrl} alt={userName} referrerPolicy="no-referrer" /> : undefined}
                                alt={userName}
                                className="!flex !items-center !justify-center border border-border bg-transparent text-[11px] font-semibold text-foreground transition-[border-color,background-color,transform] duration-200 hover:border-primary/40 hover:bg-accent active:scale-95"
                                style={avatarStyle}
                            >
                                {avatarText}
                            </Avatar>
                        </button>
                    </Dropdown>
                </div>
            ) : null}
            <Drawer title={`算力点明细 · 余额 ${credits.toLocaleString()}`} open={creditOpen} onClose={() => setCreditOpen(false)} width={420}>
                <Skeleton loading={creditLoading && !creditLogs.length} active paragraph={{ rows: 6 }}>
                    {creditLogs.length ? (
                        <List
                            dataSource={creditLogs}
                            pagination={{ current: creditPage, pageSize: 20, total: creditTotal, showSizeChanger: false, onChange: (page) => void openCreditLogs(page) }}
                            renderItem={(item) => (
                                <List.Item>
                                    <div className="grid w-full gap-1">
                                        <div className="flex items-center justify-between gap-3">
                                            <span className="truncate text-sm">{item.remark || creditLogLabel(item.type)}</span>
                                            <span className={`shrink-0 font-semibold tabular-nums ${item.amount < 0 ? "text-red-500" : "text-green-600"}`}>
                                                {item.amount > 0 ? "+" : ""}
                                                {item.amount.toFixed(2)}
                                            </span>
                                        </div>
                                        <div className="flex justify-between text-xs text-stone-500">
                                            <span>{new Date(item.createdAt).toLocaleString()}</span>
                                            <span>余额 {item.balance.toFixed(2)}</span>
                                        </div>
                                    </div>
                                </List.Item>
                            )}
                        />
                    ) : (
                        <Empty description="暂无算力点记录" />
                    )}
                </Skeleton>
                {creditLoading && creditLogs.length ? (
                    <Button loading block>
                        正在刷新
                    </Button>
                ) : null}
            </Drawer>
        </div>
    );
}

function creditLogLabel(type: CreditLog["type"]) {
    if (type === "ai_consume") return "生成消费";
    if (type === "ai_refund") return "失败返还";
    return "后台调整";
}
