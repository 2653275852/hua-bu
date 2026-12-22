/**
 * 文件职责：实现共享领域逻辑中的browser、身份认证、存储职责。
 */

import type { StateStorage } from "zustand/middleware";
import { AUTH_TOKEN_KEY, type AuthSession } from "@/services/api/auth";

let observedToken = "";
let explicitChange = false;
export function readBrowserAuthSession(): AuthSession | null {
    if (typeof window === "undefined") return null;
    try {
        const state = JSON.parse(window.localStorage.getItem(AUTH_TOKEN_KEY) || "null")?.state;
        return typeof state?.token === "string" && typeof state?.user?.id === "string" && state.user.id ? state : null;
    } catch { return null; }
}
export function withExplicitAuthChange(action: () => void) {
    explicitChange = true;
    try { action(); } finally { explicitChange = false; }
}
// A stale tab updating credits/loading flags must not overwrite a newer login
// shared by this browser. Only an explicit login/logout may replace credentials.
export const browserAuthStorage: StateStorage = {
    getItem: name => {
        if (typeof window === "undefined") return null;
        const raw = window.localStorage.getItem(name);
        try { observedToken = JSON.parse(raw || "null")?.state?.token || ""; } catch { observedToken = ""; }
        return raw;
    },
    setItem: (name, value) => {
        if (typeof window === "undefined") return;
        const current = readBrowserAuthSession()?.token || "";
        let next = "";
        try { next = JSON.parse(value)?.state?.token || ""; } catch { return; }
        if (!explicitChange && current !== observedToken && next !== current) return;
        window.localStorage.setItem(name, value);
        observedToken = next;
    },
    removeItem: name => { if (typeof window !== "undefined") window.localStorage.removeItem(name); observedToken = ""; },
};
