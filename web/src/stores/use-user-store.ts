"use client";

/**
 * 文件职责：实现前端状态仓库中的use-user-store职责。
 */

import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { AUTH_TOKEN_KEY, fetchCurrentUser, login, register, type AuthPayload, type AuthUser } from "@/services/api/auth";
import { browserAuthStorage, readBrowserAuthSession, withExplicitAuthChange } from "@/lib/browser-auth-storage";
import { ApiRequestError } from "@/services/api/request";

export type SessionInvalidReason = "expired" | "replaced" | "account_changed";
const browserSessionChecks = new Map<string, Promise<boolean>>();
const userHydrations = new Map<string, Promise<void>>();

type UserStore = {
    token: string;
    user: AuthUser | null;
    isReady: boolean;
    isLoading: boolean;
    sessionInvalid: boolean;
    sessionInvalidReason: SessionInvalidReason | "";
    invalidateSession: (reason?: SessionInvalidReason) => void;
    syncBrowserSession: () => Promise<boolean>;
    setSession: (token: string, user: AuthUser) => void;
    clearSession: () => void;
    hydrateUser: () => Promise<void>;
    login: (payload: AuthPayload) => Promise<AuthUser>;
    register: (payload: AuthPayload) => Promise<AuthUser>;
};

export const useUserStore = create<UserStore>()(
    persist(
        (set, get) => ({
            token: "",
            user: null,
            isReady: false,
            isLoading: false,
            sessionInvalid: false,
            sessionInvalidReason: "",
            invalidateSession: (reason = "expired") => set({ sessionInvalid: true, sessionInvalidReason: reason, isLoading: false }),
            setSession: (token, user) => withExplicitAuthChange(() => set({ token, user, isReady: true, sessionInvalid: false, sessionInvalidReason: "" })),
            clearSession: () => withExplicitAuthChange(() => set({ token: "", user: null, isReady: true, sessionInvalid: false, sessionInvalidReason: "" })),
            syncBrowserSession: async () => {
                const before = get(), candidate = readBrowserAuthSession();
                if (!before.token || !before.user || !candidate || candidate.token === before.token) return false;
                if (candidate.user.id !== before.user.id) {
                    get().invalidateSession("account_changed");
                    return false;
                }
                const existing = browserSessionChecks.get(candidate.token);
                if (existing) return existing;
                const check = (async () => {
                    try {
                        const verified = await fetchCurrentUser(candidate.token);
                        if (verified.role === "guest" || verified.id !== before.user!.id || get().token !== before.token || readBrowserAuthSession()?.token !== candidate.token) return false;
                        set({ token: candidate.token, user: verified, isReady: true, isLoading: false, sessionInvalid: false, sessionInvalidReason: "" });
                        return true;
                    } catch { return false; }
                })();
                browserSessionChecks.set(candidate.token, check);
                try { return await check; } finally { browserSessionChecks.delete(candidate.token); }
            },
            hydrateUser: async () => {
                const token = get().token;
                if (!token) {
                    set({ user: null, isReady: true });
                    return;
                }
                const existing = userHydrations.get(token);
                if (existing) return existing;
                const hydration = (async () => {
                    set({ isLoading: true });
                    try {
                        const user = await fetchCurrentUser(token);
                        if (get().token !== token) return;
                        if (user.role === "guest") {
                            if (get().user) {
                                if (await get().syncBrowserSession() || get().token !== token) return;
                                set({ sessionInvalid: true, sessionInvalidReason: get().sessionInvalidReason || "expired", isReady: true, isLoading: false });
                                return;
                            }
                            set({ token: "", user: null, isReady: true, isLoading: false });
                            return;
                        }
                        set({ user, isReady: true, isLoading: false, sessionInvalid: false, sessionInvalidReason: "" });
                    } catch (error) {
                        if (get().token !== token) return;
                        if (error instanceof ApiRequestError && error.status === 401) {
                            if (await get().syncBrowserSession() || get().token !== token) return;
                            set({ sessionInvalid: true, sessionInvalidReason: get().sessionInvalidReason || "expired", isReady: true, isLoading: false });
                            return;
                        }
                        // 断网不等于退出，继续保留账号身份和本机草稿。
                        set({ isReady: true, isLoading: false });
                    }
                })();
                userHydrations.set(token, hydration);
                try { await hydration; } finally { userHydrations.delete(token); }
            },
            login: async (payload) => {
                set({ isLoading: true });
                try {
                    const session = await login(payload);
                    withExplicitAuthChange(() => set({ token: session.token, user: session.user, isReady: true, isLoading: false, sessionInvalid: false, sessionInvalidReason: "" }));
                    return session.user;
                } catch (error) {
                    set({ isLoading: false });
                    throw error;
                }
            },
            register: async (payload) => {
                set({ isLoading: true });
                try {
                    const session = await register(payload);
                    withExplicitAuthChange(() => set({ token: session.token, user: session.user, isReady: true, isLoading: false, sessionInvalid: false, sessionInvalidReason: "" }));
                    return session.user;
                } catch (error) {
                    set({ isLoading: false });
                    throw error;
                }
            },
        }),
        {
            name: AUTH_TOKEN_KEY,
            storage: createJSONStorage(() => browserAuthStorage),
            // Cached identity only scopes offline drafts; API permissions still come from JWT validation.
            partialize: (state) => ({ token: state.token, user: state.user }),
            onRehydrateStorage: () => (state) => {
                if (state) state.isReady = false;
            },
        },
    ),
);

if (typeof window !== "undefined") {
    window.addEventListener("canvas-session-rejected", async (event) => {
        const { authorization, validationCode, url } = (event as CustomEvent<{ authorization?: string; validationCode?: string; url?: string }>).detail || {};
        const session = useUserStore.getState();
        const rejectedToken = session.token;
        // /auth/me 的401由hydrateUser自身收尾，避免身份复核递归；迟到的旧请求不影响新登录。
        if (!rejectedToken || authorization !== "Bearer " + rejectedToken || url?.split("?")[0] === "/huabu/api/auth/me") return;
        if (await session.syncBrowserSession() || useUserStore.getState().token !== rejectedToken) return;
        if (validationCode === "SESSION_REPLACED") useUserStore.getState().invalidateSession("replaced");
        else await useUserStore.getState().hydrateUser();
    });
    window.addEventListener("storage", event => {
        if (event.key === AUTH_TOKEN_KEY) void useUserStore.getState().syncBrowserSession();
    });
    window.addEventListener("focus", () => { void useUserStore.getState().syncBrowserSession(); });
    window.addEventListener("online", () => { void useUserStore.getState().syncBrowserSession(); });
}
