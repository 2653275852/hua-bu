"use client";

/**
 * 文件职责：实现React Hook中的autodl、工作流职责。
 */

import { useQueries, useQuery } from "@tanstack/react-query";
import { autoDLBaseUrl, isAutoDLConfig } from "@/lib/autodl";
import { fetchAutoDLWorkflow, fetchAutoDLWorkflows } from "@/services/api/autodl";
import type { AiConfig } from "@/stores/use-config-store";

export function useAutoDLWorkflow(config: AiConfig, model = config.model) {
    const baseUrl = autoDLBaseUrl(config, model);
    const enabled = isAutoDLConfig(config, model) && Boolean(model);
    return useQuery({
        queryKey: ["autodl", enabled ? baseUrl : "", model],
        queryFn: () => fetchAutoDLWorkflow(baseUrl, model),
        enabled,
        staleTime: 300_000,
    });
}

type AutoDLChannel = { name?: string; protocol?: string; baseUrl?: string; models?: string[]; modelAliases?: Record<string, string> };

export function useAutoDLWorkflowNames(channels: AutoDLChannel[]) {
    const baseUrls = [...new Set(channels.filter((channel) => channel.protocol === "autodl").map((channel) => (channel.baseUrl || "https://autodl.art").trim().replace(/\/+$/, "")))];
    const queries = useQueries({
        queries: baseUrls.map((baseUrl) => ({
            queryKey: ["autodl", baseUrl, "workflows"],
            queryFn: () => fetchAutoDLWorkflows(baseUrl),
            staleTime: 300_000,
        })),
    });
    return (model: string, channel?: AutoDLChannel | null) => {
        const alias = channel?.modelAliases?.[model]?.trim();
        if (alias) return alias;
        const channelName = channel?.name?.trim();
        if (channelName && channel?.models?.length === 1 && channel.models[0] === model) return channelName;
        if (channel?.protocol !== "autodl") return model;
        const baseUrl = (channel.baseUrl || "https://autodl.art").trim().replace(/\/+$/, "");
        return queries[baseUrls.indexOf(baseUrl)]?.data?.find((workflow) => workflow.uuid === model)?.name || model;
    };
}
