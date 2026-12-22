/**
 * 文件职责：实现前端状态仓库中的Agent、偏好设置职责。
 */

import { create } from "zustand";
import { persist } from "zustand/middleware";

type AgentPreferences = {
    autoGenerateByUser: Record<string, boolean>;
    setAutoGenerate: (userId: string, enabled: boolean) => void;
};

// Explicit account preferences override old per-canvas values; missing preferences stay off.
export function resolveAutoGeneratePreference(preferences: Record<string, boolean>, userId?: string): boolean {
    return Boolean(userId && preferences[userId] === true);
}

export const useAgentPreferencesStore = create<AgentPreferences>()(
    persist(
        (set) => ({
            autoGenerateByUser: {},
            setAutoGenerate: (userId, enabled) => {
                if (!userId) return;
                set((state) => ({ autoGenerateByUser: { ...state.autoGenerateByUser, [userId]: enabled } }));
            },
        }),
        { name: "infinite-canvas:agent-preferences", partialize: (state) => ({ autoGenerateByUser: state.autoGenerateByUser }) },
    ),
);
