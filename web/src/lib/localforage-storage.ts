/**
 * 文件职责：实现共享领域逻辑中的localforage、存储职责。
 */

import localforage from "localforage";
import type { StateStorage } from "zustand/middleware";

localforage.config({
    name: "infinite-canvas",
    storeName: "app_state",
});

export async function localDraftKeys(): Promise<string[]> {
    if (typeof window === "undefined") return [];
    const fallback = Object.keys(window.localStorage);
    try { return Array.from(new Set([...await localforage.keys(), ...fallback])); }
    catch { return fallback; }
}

export const localForageStorage: StateStorage = {
    getItem: async (name) => {
        if (typeof window === "undefined") return null;
        try {
            return (await localforage.getItem<string>(name)) || window.localStorage.getItem(name);
        } catch {
            return window.localStorage.getItem(name);
        }
    },
    setItem: async (name, value) => {
        if (typeof window === "undefined") return;
        try {
            await localforage.setItem(name, value);
        } catch {
            window.localStorage.setItem(name, value);
        }
    },
    removeItem: async (name) => {
        if (typeof window === "undefined") return;
        // Both stores may contain this key after a previous IndexedDB failure.
        window.localStorage.removeItem(name);
        try {
            await localforage.removeItem(name);
        } catch (error) {
            // Do not report success when an IndexedDB copy could reappear later.
            throw error;
        }
    },
};
