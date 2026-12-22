/**
 * 文件职责：实现共享领域逻辑中的视频、workbench职责。
 */

import type { VideoPromptReference } from "@/services/api/workflow-generation";

type Media = { id: string; name?: string };

// IDs identify the asset; index only describes its position in this submission.
export function workbenchReferenceBindings(images: Media[], videos: Media[], audios: Media[]): VideoPromptReference[] {
    return ([{ kind: "image", items: images, label: "图片" }, { kind: "video", items: videos, label: "视频" }, { kind: "audio", items: audios, label: "音频" }] as const)
        .flatMap(({ kind, items, label }) => items.map((item, index) => ({ nodeId: item.id, kind, index: index + 1, title: item.name || label + (index + 1), label: label + (index + 1) })));
}

export function workbenchImageReferences<T>(references: T[], first?: T | null, last?: T | null): T[] {
    return [first, ...references, last].filter((item): item is T => item != null);
}
