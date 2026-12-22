/**
 * 文件职责：使视频提示词整理结果与当前画面、对白和工作流设置保持一致。
 */

import type { CanvasNodeMetadata } from "../types";
import type { VideoPromptPreparation } from "@/services/api/workflow-generation";

export function editVideoPrompt(metadata: CanvasNodeMetadata | undefined, prompt: string): CanvasNodeMetadata {
    if ((metadata?.prompt || "") === prompt) return { ...metadata, prompt };
    return { ...metadata, prompt, spokenText: undefined, videoPrompt: undefined, videoPromptEdited: true };
}

// A late preparation/task response belongs to its submitted draft, not the user's new text.
export function preparedVideoPromptPatch(metadata: CanvasNodeMetadata | undefined, prepared?: VideoPromptPreparation): Partial<CanvasNodeMetadata> {
    if (!prepared || metadata?.videoPromptEdited) return {};
    return { videoPrompt: prepared, spokenText: prepared.spokenText };
}

// Independent generation inputs also invalidate dialogue derived from an older draft.
export function videoInputConfigPatch(metadata: CanvasNodeMetadata | undefined, patch: Partial<CanvasNodeMetadata>): Partial<CanvasNodeMetadata> {
    const keys = ["h3Workflow", "excludeUpstreamText", "workflowRef", "videoDialogue"] as const;
    if (!keys.some((key) => key in patch && JSON.stringify(metadata?.[key]) !== JSON.stringify(patch[key]))) return patch;
    return { ...patch, spokenText: undefined, videoPrompt: undefined, videoPromptEdited: true };
}
