"use client";

/**
 * 文件职责：渲染全局工具导航、移动端菜单和按需加载的配置弹窗。
 */

import { Menu, PanelLeftClose, PanelLeftOpen } from "lucide-react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";

import { navigationTools, type NavigationToolSlug } from "@/constant/navigation-tools";
import { MobileNavDrawer } from "@/components/layout/mobile-nav-drawer";
import { UserStatusActions } from "@/components/layout/user-status-actions";
import { RecentCanvases, useStudio } from "./studio-workspace";
import { useState } from "react";
import { useConfigStore } from "@/stores/use-config-store";

const AppConfigModal = dynamic(() => import("@/components/layout/app-config-modal").then((module) => module.AppConfigModal), { ssr: false });

export function AppTopNav() {
    const pathname = usePathname();
    const isConfigOpen = useConfigStore((state) => state.isConfigOpen);
    const [mobileNavOpen, setMobileNavOpen] = useState(false);
    // The editor uses the full viewport so its canvas does not lose height to the site header.
    const hideHeader = /^\/canvas\/[^/]+/.test(pathname);
    const { collapsed, toggleSidebar } = useStudio();
    const slug = pathname.split("/").filter(Boolean)[0] ?? "";
    const activeToolSlug = navigationTools.some((tool) => tool.slug === slug) ? (slug as NavigationToolSlug) : undefined;

    return (
        <>
            {!hideHeader && (
                <header className="studio-nav" data-collapsed={collapsed}>
                    <div className="studio-brand">
                        <button type="button" className="md:hidden" onClick={() => setMobileNavOpen(true)} aria-label="打开导航菜单">
                            <Menu />
                        </button>
                        <Link prefetch={false} href="/" title="AI 短剧独立开发环境">
                            <img src="/huabu/logo.svg" alt="AI 短剧开发版" width={30} height={30} />
                            <span>AI 短剧 · 开发版</span>
                        </Link>
                        <button type="button" className="hidden md:grid" onClick={toggleSidebar} aria-expanded={!collapsed}
                            aria-label={collapsed ? "展开侧栏" : "收起侧栏"} title={collapsed ? "展开侧栏" : "收起侧栏"}>
                            {collapsed ? <PanelLeftOpen /> : <PanelLeftClose />}
                        </button>
                    </div>
                    <div className="thin-scrollbar hidden min-h-0 flex-1 overflow-y-auto md:block">
                        <nav aria-label="工作台导航">
                            {navigationTools.map(({ slug, icon: Icon, label }) => (
                                <Link prefetch={false} href={`/${slug}`} key={slug} aria-label={label} title={label}
                                    aria-current={slug === activeToolSlug ? "page" : undefined}>
                                    <Icon /><span>{label}</span>
                                </Link>
                            ))}
                        </nav>
                        {!slug && <RecentCanvases sidebar />}
                    </div>
                    <div className="studio-account"><UserStatusActions /></div>
                </header>
            )}
            <MobileNavDrawer open={!hideHeader && mobileNavOpen} activeToolSlug={activeToolSlug} onClose={() => setMobileNavOpen(false)} />
            {isConfigOpen ? <AppConfigModal /> : null}
        </>
    );
}
