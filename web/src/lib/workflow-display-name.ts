/**
 * 文件职责：实现共享领域逻辑中的工作流、display、name职责。
 */

import type { AiConfig } from "@/stores/use-config-store";
import type { WorkflowRef } from "./workflow-channel";

// Display names never participate in workflow identity or billing.
export function workflowDisplayName(config: AiConfig, ref?: WorkflowRef | null, fallback = "") {
    if (!ref) return fallback;
    const entries =
        config.channelMode === "remote"
            ? config.publicChannels.find((channel) => channel.id === ref.channelId && (channel.scope || "system") === ref.scope)?.workflows
            : ref.scope === "personal"
              ? config.localChannels.find((channel) => channel.id === ref.channelId)?.workflowSummaries
              : undefined;
    return entries?.find((entry) => entry.kind === ref.kind && entry.workflowId === ref.workflowId)?.title?.trim() || ref.workflowId;
}
