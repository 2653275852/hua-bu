"use client";

/**
 * 文件职责：初始化公开设置与账号配置，并在会话切换时隔离本地模型和工作流状态。
 */

import type { ReactNode } from "react";
import { useEffect, useLayoutEffect, useRef } from "react";
import { usePathname, useRouter } from "next/navigation";
import { App } from "antd";

import { fetchUserConfig } from "@/services/api/user-config";
import { replaceWorkflowChannels } from "@/services/workflow-channel-storage";
import { STORAGE_SYNC_FAILED_EVENT, defaultUserStorageProvider, defaultUserWebDAVStorageProvider, saveUserStorageProvider, saveUserWebDAVStorageProvider } from "@/services/image-storage";
import { defaultConfig, hasUsableLocalChannel, useConfigStore, type AiConfig } from "@/stores/use-config-store";
import { useUserStore } from "@/stores/use-user-store";
import { useChannelTranslationStore } from "@/stores/use-channel-translation-store";
import { isLoginPath, loginPageHref } from "@/lib/auth-navigation";

export function ClientRootInit({ children }: { children: ReactNode }) {
    const { message } = App.useApp();
    const handledConfigParams = useRef(false);
    const pathname = usePathname();
    const router = useRouter();
    const token = useUserStore((state) => state.token);
    const user = useUserStore((state) => state.user);
    const hydrateUser = useUserStore((state) => state.hydrateUser);
    const isReady = useUserStore((state) => state.isReady);
    const sessionInvalid = useUserStore((state) => state.sessionInvalid);
    const sessionInvalidReason = useUserStore((state) => state.sessionInvalidReason);
    const loadPublicSettings = useConfigStore((state) => state.loadPublicSettings);
    const publicSettings = useConfigStore((state) => state.publicSettings);
    const channelMode = useConfigStore((state) => state.config.channelMode);
    const updateConfig = useConfigStore((state) => state.updateConfig);
    const openConfigDialog = useConfigStore((state) => state.openConfigDialog);
    const isLoginPage = isLoginPath(pathname);
    const isTokenDanceCallback = pathname === "/tokendance/callback";
    const adminRemoteTokenRef = useRef("");
    const accountSessionRef = useRef({ token, userId: user?.id || "" });

    useEffect(() => {
        const recoveryKey = "infinite-canvas-chunk-recovery";
        const isChunkFailure = (value: unknown) => {
            const reason = value && typeof value === "object" && "message" in value ? String((value as { message?: unknown }).message || "") : "";
            const text = value instanceof Error ? `${value.name} ${value.message}` : `${reason} ${String(value || "")}`;
            return /(?:ChunkLoadError|Loading chunk|Failed to fetch dynamically imported module|Importing a module script failed|_next\/static\/chunks\/)/i.test(text);
        };
        const recover = (event: Event | PromiseRejectionEvent) => {
            const detail = event.type === "unhandledrejection"
                ? (event as PromiseRejectionEvent).reason
                : (event as ErrorEvent).error || (event.target as HTMLScriptElement | null)?.src;
            if (!isChunkFailure(detail)) return;
            const now = Date.now();
            const previous = Number(sessionStorage.getItem(recoveryKey) || 0);
            if (previous && now - previous < 60_000) return;
            sessionStorage.setItem(recoveryKey, String(now));
            window.setTimeout(() => window.location.reload(), 250);
        };
        window.addEventListener("error", recover, true);
        window.addEventListener("unhandledrejection", recover);
        return () => {
            window.removeEventListener("error", recover, true);
            window.removeEventListener("unhandledrejection", recover);
        };
    }, []);

    useEffect(() => {
        const onSyncFailed = (event: Event) => {
            const detail = (event as CustomEvent<string>).detail;
            message.warning({ key: STORAGE_SYNC_FAILED_EVENT, content: `云端同步失败，已保留原始素材${detail ? `：${detail}` : ""}` });
        };
        window.addEventListener(STORAGE_SYNC_FAILED_EVENT, onSyncFailed);
        return () => window.removeEventListener(STORAGE_SYNC_FAILED_EVENT, onSyncFailed);
    }, [message]);

    useEffect(() => {
        let disposed = false;
        let retry: ReturnType<typeof setTimeout> | undefined;
        const refresh = () => {
            clearTimeout(retry);
            void loadPublicSettings().catch(() => {
                if (!disposed) retry = setTimeout(refresh, 5000);
            });
        };
        refresh();
        window.addEventListener("online", refresh);
        window.addEventListener("focus", refresh);
        return () => {
            disposed = true;
            clearTimeout(retry);
            window.removeEventListener("online", refresh);
            window.removeEventListener("focus", refresh);
        };
    }, [loadPublicSettings]);

    useEffect(() => {
        if (!isLoginPage) void hydrateUser();
    }, [hydrateUser, isLoginPage]);

    useEffect(() => {
        if (isLoginPage) return;
        const refreshIdentity = () => {
            if (document.visibilityState === "hidden" || useUserStore.getState().sessionInvalid) return;
            void hydrateUser();
        };
        window.addEventListener("focus", refreshIdentity);
        document.addEventListener("visibilitychange", refreshIdentity);
        return () => {
            window.removeEventListener("focus", refreshIdentity);
            document.removeEventListener("visibilitychange", refreshIdentity);
        };
    }, [hydrateUser, isLoginPage]);

    useEffect(() => {
        if (!isReady || !sessionInvalid || isLoginPage) return;
        let cancelled = false;
        const href = loginPageHref(pathname, window.location.search, window.location.hash, sessionInvalidReason || "expired");
        void (async () => {
            try {
                // 先落盘当前账号的草稿，再进行站内跳转；保留旧身份用于本地草稿归属，不清空画布。
                const { useCanvasStore, flushCanvasLocalDrafts } = await import("@/app/(user)/canvas/stores/use-canvas-store");
                const state = useCanvasStore.getState();
                for (const [id, dirty] of Object.entries(state.dirtyProjectIds)) if (dirty) state.preserveDraft(id);
                await flushCanvasLocalDrafts();
            } finally {
                const current = useUserStore.getState();
                if (!cancelled && current.token === token && current.sessionInvalid) router.replace(href);
            }
        })().catch(() => {});
        return () => { cancelled = true; };
    }, [isLoginPage, isReady, pathname, router, sessionInvalid, sessionInvalidReason, token]);

    useEffect(() => {
        if (!token || adminRemoteTokenRef.current === token) return;
        if (isTokenDanceCallback) {
            adminRemoteTokenRef.current = token;
            return;
        }
        if (user?.role !== "admin") return;
        adminRemoteTokenRef.current = token;
        if (channelMode !== "remote") updateConfig("channelMode", "remote");
    }, [channelMode, isTokenDanceCallback, token, updateConfig, user?.role]);

    useLayoutEffect(() => {
        const previous = accountSessionRef.current;
        const userId = user?.id || "";
        // Reset account-scoped local configuration before the next user's pages consume it.
        if ((previous.token && !token) || (previous.userId && userId && previous.userId !== userId)) {
            useConfigStore.setState({ config: defaultConfig, h3Owner: "" });
        } else {
            updateConfig("workflowSyncTouched", false);
        }
        accountSessionRef.current = { token, userId };
    }, [token, updateConfig, user?.id]);

    useEffect(() => {
        if (isLoginPage || sessionInvalid || isTokenDanceCallback || !token || !user?.id) return;
        const accountToken = token;
        const accountId = user.id;
        const translationRevision = useChannelTranslationStore.getState().revisions[accountId] || 0;
        let canceled = false;
        void fetchUserConfig(accountToken)
            .then(async (payload) => {
                if (canceled || useUserStore.getState().token !== accountToken || useUserStore.getState().user?.id !== accountId) return;
                let workflowsReady = true;
                const syncS3 = payload.modelConfig?.syncStorageConfig === true;
                const syncWebDAV = payload.modelConfig?.syncWebDAVStorageConfig === true;
                if (payload.modelConfig) {
                    const { workflowChannels, channelTranslations, ...modelConfig } = payload.modelConfig;
                    await useChannelTranslationStore.getState().replace(accountId, channelTranslations || [], translationRevision);
                    if (canceled || useUserStore.getState().token !== accountToken || useUserStore.getState().user?.id !== accountId) return;
                    if (workflowChannels !== undefined) {
                        try {
                            await replaceWorkflowChannels(accountId, workflowChannels);
                        } catch {
                            workflowsReady = false;
                        }
                    }
                    if (canceled || useUserStore.getState().token !== accountToken || useUserStore.getState().user?.id !== accountId) return;
                    const normalizedModelConfig = modelConfig.channelMode === "local" && !hasUsableLocalChannel(modelConfig) ? { ...modelConfig, channelMode: "remote" as const } : modelConfig;
                    Object.entries(normalizedModelConfig).forEach(([key, value]) => updateConfig(key as keyof AiConfig, value as never));
                }
                updateConfig("workflowSyncTouched", workflowsReady);
                updateConfig("syncStorageConfig", syncS3);
                updateConfig("syncWebDAVStorageConfig", syncWebDAV);
                if (syncS3 && payload.storageProvider?.s3) {
                    saveUserStorageProvider({
                        ...defaultUserStorageProvider(),
                        ...payload.storageProvider.s3,
                        type: "s3",
                    });
                }
                if (syncWebDAV && payload.storageProvider?.webdav) {
                    saveUserWebDAVStorageProvider({
                        ...defaultUserWebDAVStorageProvider(),
                        ...payload.storageProvider.webdav,
                        type: "webdav",
                    });
                }
            })
            .catch(() => {});
        return () => {
            canceled = true;
        };
    }, [isLoginPage, sessionInvalid, isTokenDanceCallback, token, updateConfig, user?.id]);

    useEffect(() => {
        if (handledConfigParams.current) return;
        const searchParams = new URLSearchParams(window.location.search);
        const baseUrl = searchParams.get("baseUrl") || searchParams.get("baseurl");
        const apiKey = searchParams.get("apiKey") || searchParams.get("apikey");
        if (!baseUrl && !apiKey) return;
        if (!publicSettings) return;
        handledConfigParams.current = true;
        searchParams.delete("baseUrl");
        searchParams.delete("baseurl");
        searchParams.delete("apiKey");
        searchParams.delete("apikey");
        window.history.replaceState(null, "", `${window.location.pathname}${searchParams.size ? `?${searchParams}` : ""}${window.location.hash}`);
        if (!publicSettings.modelChannel.allowCustomChannel) {
            openConfigDialog(false);
            message.error("后台未允许用户自定义渠道，请联系管理员进行配置");
            return;
        }
        updateConfig("channelMode", "local");
        if (baseUrl) updateConfig("baseUrl", baseUrl);
        if (apiKey) updateConfig("apiKey", apiKey);
        openConfigDialog(false);
    }, [message, openConfigDialog, publicSettings, updateConfig]);

    return <>{children}</>;
}
