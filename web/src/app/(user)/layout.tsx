"use client";

/**
 * 文件职责：保护用户功能路由，并在账号就绪后加载画布和账户素材。
 */

import { useEffect, useLayoutEffect, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";

import { AppTopNav } from "@/components/layout/app-top-nav";
import { StudioWorkspace } from "@/components/layout/studio-workspace";
import "./studio.css";
import { fetchUserConfig } from "@/services/api/user-config";
import { useUserStore } from "@/stores/use-user-store";
import { loginPageHref } from "@/lib/auth-navigation";

import { useCanvasStore } from "@/app/(user)/canvas/stores/use-canvas-store";

const protectedPrefixes = ["/assets", "/generation-history", "/asset-library", "/canvas", "/image", "/video"];

export default function UserLayout({ children }: { children: ReactNode }) {
    const pathname = usePathname();
    const router = useRouter();
    const user = useUserStore((state) => state.user);
    const userId = user?.id;
    const isReady = useUserStore((state) => state.isReady);
    const token = useUserStore((state) => state.token);
    const sessionInvalid = useUserStore((state) => state.sessionInvalid);
    const isProtectedPage = protectedPrefixes.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
    const projectId = pathname.match(/^\/canvas\/([^/]+)\/?$/)?.[1];
    const needsLibrary = pathname === "/canvas" || pathname.startsWith("/canvas/") || pathname === "/assets" || pathname.startsWith("/assets/") || pathname === "/asset-library" || pathname.startsWith("/asset-library/");
    const needsAccountAssets = Boolean(projectId) || pathname === "/assets" || pathname.startsWith("/assets/") || pathname === "/asset-library" || pathname.startsWith("/asset-library/");

    useEffect(() => {
        if (!isReady || !isProtectedPage || sessionInvalid || (token && user && user.role !== "guest")) return;
        router.replace(loginPageHref(pathname, window.location.search, window.location.hash));
    }, [isProtectedPage, isReady, pathname, router, sessionInvalid, token, user]);

    useLayoutEffect(() => {
        if (!isReady || !token || !userId || sessionInvalid || !needsLibrary) return;
        let id = projectId;
        try { if (id) id = decodeURIComponent(id); } catch { /* The full account load will provide the usual missing-canvas route. */ }
        void useCanvasStore.getState().loadAccount(token, userId, id);
    }, [needsLibrary, projectId, isReady, sessionInvalid, userId, token]);

    useEffect(() => {
        if (!isReady || !userId || !token || sessionInvalid || !needsAccountAssets) return;
        let cancelled = false;
        void fetchUserConfig(token).then(async (config) => {
            const { useAssetStore } = await import("@/stores/use-asset-store");
            if (!cancelled && useUserStore.getState().token === token) {
                void useAssetStore.getState().hydrateAccountAssets(token, config.syncCapabilities?.userData === true);
            }
        }).catch(() => {});
        return () => { cancelled = true; };
    }, [isReady, needsAccountAssets, sessionInvalid, userId, token]);

    return (
        <StudioWorkspace>
        <div className={`flex h-dvh flex-col overflow-hidden bg-background text-foreground md:flex-row ${projectId ? "" : "studio-workspace"}`}>
            <AppTopNav />
            <div className="min-h-0 min-w-0 flex-1 overflow-hidden">{isProtectedPage && (!isReady || !token || !user || user.role === "guest") ? null : children}</div>
        </div>
        </StudioWorkspace>
    );
}
