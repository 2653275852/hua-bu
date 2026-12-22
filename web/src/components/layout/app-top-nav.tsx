"use client";

/**
 * 文件职责：渲染全局工具导航、移动端菜单和按需加载的配置弹窗。
 */

import { Menu } from "lucide-react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";

import { navigationTools, type NavigationToolSlug } from "@/constant/navigation-tools";
import { MobileNavDrawer } from "@/components/layout/mobile-nav-drawer";
import { UserStatusActions } from "@/components/layout/user-status-actions";
import { cn } from "@/lib/utils";
import { useState } from "react";
import { useConfigStore } from "@/stores/use-config-store";

const AppConfigModal = dynamic(() => import("@/components/layout/app-config-modal").then((module) => module.AppConfigModal), { ssr: false });

export function AppTopNav() {
    const pathname = usePathname();
    const isConfigOpen = useConfigStore((state) => state.isConfigOpen);
    const [mobileNavOpen, setMobileNavOpen] = useState(false);
    // The editor uses the full viewport so its canvas does not lose height to the site header.
    const hideHeader = /^\/canvas\/[^/]+/.test(pathname);
    const slug = pathname.split("/").filter(Boolean)[0];
    const activeToolSlug = navigationTools.some((tool) => tool.slug === slug) ? (slug as NavigationToolSlug) : undefined;

    return (
        <>
            {!hideHeader ? (
                <header className="sticky top-0 z-20 h-16 shrink-0 border-b border-border/70 bg-background/78 shadow-[0_1px_0_rgb(255_255_255/.08)] backdrop-blur-2xl">
                    <div className="mx-auto flex h-full max-w-[1440px] items-stretch justify-between gap-2 px-3 sm:gap-4 sm:px-6 lg:px-8">
                        <div className="flex min-w-0 items-center">
                            <Link prefetch={false} href="/" title="AI 短剧独立开发环境" className="group flex h-full shrink-0 items-center gap-2.5 leading-none transition-opacity duration-200 hover:opacity-85 active:opacity-70">
                                <img src="/huabu/logo.svg" alt="AI 短剧开发版" width={40} height={40} className="size-10 shrink-0 object-contain" />
                                <span className="hidden flex-col gap-1 sm:flex">
                                    <span className="text-base font-semibold tracking-wider text-foreground">AI 短剧 · 开发版</span>
                                    <span className="text-[10px] tracking-[0.16em] text-muted-foreground">DEVELOPMENT</span>
                                </span>
                            </Link>

                            <button
                                type="button"
                                className="ml-2 inline-flex size-9 shrink-0 items-center justify-center rounded-xl text-muted-foreground transition-[background-color,color,transform] duration-200 hover:bg-accent hover:text-accent-foreground active:scale-95 md:hidden"
                                onClick={() => setMobileNavOpen(true)}
                                aria-label="打开导航菜单"
                                title="导航菜单"
                            >
                                <Menu className="size-5" />
                            </button>

                            <nav className="hide-scrollbar ml-7 hidden h-16 min-w-0 items-center gap-1 overflow-x-auto md:flex">
                                {navigationTools.map((tool) => {
                                    const Icon = tool.icon;
                                    const active = tool.slug === activeToolSlug;
                                    return (
                                        <Link prefetch={false}
                                            key={tool.slug}
                                            href={`/${tool.slug}`}
                                            className={cn(
                                                "relative flex h-10 shrink-0 items-center gap-2 rounded-xl px-3 text-sm leading-6 transition-[background-color,color,transform] duration-200 [transition-timing-function:var(--motion-ease-premium)] active:scale-[.97]",
                                                active ? "bg-accent font-medium text-accent-foreground shadow-[inset_0_0_0_1px_color-mix(in_oklab,var(--primary)_10%,transparent)]" : "text-muted-foreground hover:bg-muted/70 hover:text-foreground",
                                            )}
                                        >
                                            <Icon className="size-4" />
                                            <span className="truncate">{tool.label}</span>
                                        </Link>
                                    );
                                })}
                            </nav>
                        </div>

                        <div className="my-auto flex h-9 shrink-0 items-center justify-end gap-2 justify-self-end whitespace-nowrap rounded-xl border border-border/60 bg-card/55 px-1.5 shadow-[inset_0_1px_0_rgb(255_255_255/.08)]">
                            <UserStatusActions />
                        </div>
                    </div>
                </header>
            ) : null}

            <MobileNavDrawer open={mobileNavOpen} activeToolSlug={activeToolSlug} onClose={() => setMobileNavOpen(false)} />
            {isConfigOpen ? <AppConfigModal /> : null}
        </>
    );
}
