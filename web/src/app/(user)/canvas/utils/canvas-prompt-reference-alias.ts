/**
 * 文件职责：把用户提示词中的编号素材别名绑定到稳定的画布节点 ID。
 */

import type { VideoPromptReference } from "@/services/api/workflow-generation";

// A material named @图片11 keeps its identity even when submitted as Picture 1.
// Never guess missing references or resolve ambiguous aliases by array position.
export function bindNumberedReferenceNames(prompt: string, references: VideoPromptReference[]): string {
    const aliases = new Map<string, Set<string>>();
    const add = (label: string | undefined, id: string) => {
        const normalized = label?.trim().replace(/^@/, "").replace(/\s+/g, "");
        if (!normalized || !/^(?:图片|视频|音频)[1-9][0-9]*$/.test(normalized)) return;
        const ids = aliases.get(normalized) || new Set<string>(); ids.add(id); aliases.set(normalized, ids);
    };
    references.forEach((ref) => { add(ref.label, ref.nodeId); add(ref.title, ref.nodeId); });
    return prompt.replace(/@\[node:[^\]]+\]|@?(图片|视频|音频)\s*([1-9][0-9]*)/g, (token, kind: string, index: string) => {
        if (!kind) return token;
        const ids = aliases.get(kind + index);
        if (!ids) return token; // Server reports the missing reference instead of silently dropping it.
        if (ids.size !== 1) throw new Error("引用 " + kind + index + " 对应多个素材，请使用 @ 重新选择具体素材");
        return "@[node:" + Array.from(ids)[0] + "]";
    });
}
