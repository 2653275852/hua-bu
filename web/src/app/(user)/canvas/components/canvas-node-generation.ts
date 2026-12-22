/** 从节点连线与配置构建图片/视频/音频生成输入，并解析显式素材引用和参考帧。 */

import type { ChatCompletionMessage } from "@/services/api/image";
import { isEdgeTtsModel } from "@/lib/edge-tts";
import { indexTTS2SpokenText } from "@/lib/indextts2";
import { h3WorkflowNumber } from "@/lib/h3-workflow";
import type { H3ReferenceMedia } from "@/components/workflow/h3-workflow-panel";
import { imageReferenceLabel } from "@/lib/image-reference-prompt";
import { seedanceReferenceLabel } from "@/lib/seedance-video";
import type { ReferenceImage } from "@/types/image";
import type { ReferenceAudio, ReferenceVideo } from "@/types/media";
import type { VideoElementItem, VideoElementReference, VideoMultiPromptItem } from "@/stores/use-config-store";
import { CanvasNodeType, type CanvasConnection, type CanvasNodeData } from "../types";
import { isCanvasImageNodeType } from "../utils/canvas-panorama";
import { getGenerationResourceNodes } from "../utils/canvas-resource-references";

export type NodeGenerationContext = {
    prompt: string;
    referenceImages: ReferenceImage[];
    firstFrame: ReferenceImage | null;
    lastFrame: ReferenceImage | null;
    referenceVideos: ReferenceVideo[];
    referenceAudios: ReferenceAudio[];
    videoMultiPrompt: VideoMultiPromptItem[];
    videoElementList: VideoElementItem[];
    textCount: number;
    imageCount: number;
    videoCount: number;
    audioCount: number;
};

export type NodeGenerationInput = {
    nodeId: string;
    type: "text" | "image" | "video" | "audio";
    title: string;
    text?: string;
    image?: ReferenceImage;
    video?: ReferenceVideo;
    audio?: ReferenceAudio;
};

export class MissingCanvasReferenceError extends Error {
    constructor(readonly nodeId: string, message = "参考素材无法读取，请重新上传或关联素材") {
        super(message);
        this.name = "MissingCanvasReferenceError";
    }
}

export function buildNodeGenerationContext(nodeId: string, nodes: CanvasNodeData[], connections: CanvasConnection[], prompt: string, mode?: "text" | "image" | "video" | "audio", validateReferences = true): NodeGenerationContext {
    if (validateReferences) validateNodeGenerationReferences(nodeId, nodes, connections, mode, prompt);
    const sourceNode = nodes.find((node) => node.id === nodeId);
    const videoInput = mode === "video" || sourceNode?.type === CanvasNodeType.Video || (sourceNode?.type === CanvasNodeType.Config && sourceNode.metadata?.generationMode === "video");
    const audioInput = mode === "audio" || (!mode && (sourceNode?.type === CanvasNodeType.Audio || (sourceNode?.type === CanvasNodeType.Config && sourceNode.metadata?.generationMode === "audio")));
    const inputs = buildNodeGenerationInputs(nodeId, nodes, connections, mode).filter((input) => !videoInput || input.type !== "text").map((input) => videoInput ? { ...input, text: undefined } : input);
    if (audioInput) {
        // TTS 只接收本次朗读文本和连接的参考音频；先过滤可避免无关媒体被上传或导致请求失败。
        const legacyDialogue = !sourceNode?.metadata?.workflowRef && (sourceNode?.metadata?.model === "IndexTTS2" || isEdgeTtsModel(sourceNode?.metadata?.model || ""));
        const dialogue = (legacyDialogue ? indexTTS2SpokenText(prompt) : prompt).replace(/@\[node:[^\]]+\]/g, "");
        const referenceAudios = inputs.flatMap((input) => input.audio ? [input.audio] : []);
        return { prompt: dialogue, referenceImages: [], firstFrame: null, lastFrame: null, referenceVideos: [], referenceAudios, videoMultiPrompt: [], videoElementList: [], textCount: 0, imageCount: 0, videoCount: 0, audioCount: referenceAudios.length };
    }
    if (videoInput) {
        // 视频不把旧式文本节点引用作为媒体展开，避免留下服务端无法解析的 @ 节点标记。
        const textIds = new Set(nodes.filter((node) => node.type === CanvasNodeType.Text).map((node) => node.id));
        prompt = prompt.replace(/@\[node:([^\]]+)\]/g, (token, id: string) => textIds.has(id) ? "" : token);
    }
    if (sourceNode?.type === CanvasNodeType.Config && Boolean(sourceNode.metadata?.composerContent?.trim()) && !h3WorkflowNumber(sourceNode.metadata?.workflowRef)) {
        return buildComposerGenerationContext(inputs, prompt, sourceNode);
    }

    const advanced = buildCanvasVideoAdvancedContext(sourceNode, inputs);
    const mentionedTextIds = new Set<string>();
    if (h3WorkflowNumber(sourceNode?.metadata?.workflowRef)) {
        prompt = prompt.replace(/@\[node:([^\]]+)\]/g, (token, id: string) => {
            const input = inputs.find((item) => item.nodeId === id && item.type === "text");
            if (!input?.text) return token;
            mentionedTextIds.add(id);
            return "【" + input.title + "】\n" + input.text;
        });
    }
    const upstreamText = sourceNode?.metadata?.excludeUpstreamText? "": inputs
            .filter((input) => !advanced.textNodeIds.has(input.nodeId) && !mentionedTextIds.has(input.nodeId))
            .map((input) => input.text)
            .filter(Boolean)
            .join("\n\n");
    const referenceImages = inputs.filter((input) => !advanced.referenceNodeIds.has(input.nodeId)).map((input) => input.image).filter((image): image is ReferenceImage => Boolean(image));
    const referenceVideos = inputs.filter((input) => !advanced.referenceNodeIds.has(input.nodeId)).map((input) => input.video).filter((video): video is ReferenceVideo => Boolean(video));
    const referenceAudios = inputs.filter((input) => !advanced.referenceNodeIds.has(input.nodeId)).map((input) => input.audio).filter((audio): audio is ReferenceAudio => Boolean(audio));
    const frameReferences = readFrameReferences(sourceNode, inputs);
    const frameNodeIds = new Set([frameReferences.firstFrame?.id, frameReferences.lastFrame?.id].filter((id): id is string => Boolean(id)));
    const effectiveReferenceImages = referenceImages.filter((image) => !frameNodeIds.has(image.id));

    return {
        prompt: upstreamText ? `${prompt}\n\n${upstreamText}` : prompt,
        referenceImages: [...advanced.klingImageReferences, ...effectiveReferenceImages],
        firstFrame: frameReferences.firstFrame,
        lastFrame: frameReferences.lastFrame,
        referenceVideos,
        referenceAudios,
        videoMultiPrompt: advanced.videoMultiPrompt,
        videoElementList: advanced.videoElementList,
        textCount: inputs.filter((input) => input.type === "text").length,
        imageCount: referenceImages.length,
        videoCount: referenceVideos.length,
        audioCount: referenceAudios.length,
    };
}

function buildComposerGenerationContext(inputs: NodeGenerationInput[], prompt: string, sourceNode?: CanvasNodeData): NodeGenerationContext {
    const advanced = buildCanvasVideoAdvancedContext(sourceNode, inputs);
    const inputByNodeId = new Map(inputs.map((input) => [input.nodeId, input]));
    const selectedInputs: NodeGenerationInput[] = [];
    const labelByNodeId = new Map<string, string>();
    const textBlocks: string[] = [];
    const counts = { image: 0, video: 0, audio: 0, text: 0 };
    let hasToken = false;
    let lastIndex = 0;
    let nextPrompt = "";
    // H3 多段工作流从共享素材列表取参考；不能因主提示词未逐个写 @ 而漏掉已配置素材。
    if (sourceNode?.metadata?.generationMode === "video" && h3WorkflowNumber(sourceNode.metadata.workflowRef) >= 3) {
        hasToken = true;
        for (const input of inputs) {
            if (input.type === "text" || advanced.referenceNodeIds.has(input.nodeId)) continue;
            labelByNodeId.set(input.nodeId, generationLabel(input.type, counts[input.type]++));
            selectedInputs.push(input);
        }
    }

    for (const match of prompt.matchAll(/@\[node:([^\]]+)\]/g)) {
        if (match.index === undefined) continue;
        hasToken = true;
        nextPrompt += prompt.slice(lastIndex, match.index);
        const input = inputByNodeId.get(match[1]);
        if (input && !advanced.textNodeIds.has(input.nodeId) && !advanced.referenceNodeIds.has(input.nodeId)) {
            let label = labelByNodeId.get(input.nodeId);
            if (!label) {
                label = generationLabel(input.type, counts[input.type]++);
                labelByNodeId.set(input.nodeId, label);
                if (input.type === "text") textBlocks.push(`【${label}】\n${input.text || ""}`);
                else selectedInputs.push(input);
            }
            nextPrompt += input.type === "text" ? `【${label}】` : label;
        }
        lastIndex = match.index + match[0].length;
    }

    const selectedAudioReference = sourceNode?.metadata?.generationMode === "audio" ? inputByNodeId.get(sourceNode.metadata.referenceAudioNodeId || "")?.audio : undefined;
    if (selectedAudioReference && !selectedInputs.some((input) => input.nodeId === selectedAudioReference.id)) {
        selectedInputs.push(inputByNodeId.get(selectedAudioReference.id)!);
    }
    nextPrompt += prompt.slice(lastIndex);
    if (textBlocks.length) nextPrompt = `${nextPrompt.trim()}\n\n${textBlocks.join("\n\n")}`;
    const referenceImages = selectedInputs.filter((input) => !advanced.referenceNodeIds.has(input.nodeId)).map((input) => input.image).filter((image): image is ReferenceImage => Boolean(image));
    const referenceVideos = selectedInputs.filter((input) => !advanced.referenceNodeIds.has(input.nodeId)).map((input) => input.video).filter((video): video is ReferenceVideo => Boolean(video));
    const referenceAudios = selectedInputs.filter((input) => !advanced.referenceNodeIds.has(input.nodeId)).map((input) => input.audio).filter((audio): audio is ReferenceAudio => Boolean(audio));
    const frameReferences = readFrameReferences(sourceNode, inputs);
    const frameNodeIds = new Set([frameReferences.firstFrame?.id, frameReferences.lastFrame?.id].filter((id): id is string => Boolean(id)));
    const effectiveReferenceImages = referenceImages.filter((image) => !frameNodeIds.has(image.id));

    if (!hasToken) {
        return {
            prompt,
            referenceImages: advanced.klingImageReferences,
            firstFrame: frameReferences.firstFrame,
            lastFrame: frameReferences.lastFrame,
            referenceVideos: [],
            referenceAudios: selectedAudioReference ? [selectedAudioReference] : [],
            videoMultiPrompt: advanced.videoMultiPrompt,
            videoElementList: advanced.videoElementList,
            textCount: 0,
            imageCount: 0,
            videoCount: 0,
            audioCount: selectedAudioReference ? 1 : 0,
        };
    }

    return {
        prompt: nextPrompt,
        referenceImages: [...advanced.klingImageReferences, ...effectiveReferenceImages],
        firstFrame: frameReferences.firstFrame,
        lastFrame: frameReferences.lastFrame,
        referenceVideos,
        referenceAudios,
        videoMultiPrompt: advanced.videoMultiPrompt,
        videoElementList: advanced.videoElementList,
        textCount: counts.text,
        imageCount: referenceImages.length,
        videoCount: referenceVideos.length,
        audioCount: referenceAudios.length,
    };
}

type CanvasVideoAdvancedContext = {
    textNodeIds: Set<string>;
    referenceNodeIds: Set<string>;
    klingImageReferences: ReferenceImage[];
    videoMultiPrompt: VideoMultiPromptItem[];
    videoElementList: VideoElementItem[];
};

function buildCanvasVideoAdvancedContext(sourceNode: CanvasNodeData | undefined, inputs: NodeGenerationInput[]): CanvasVideoAdvancedContext {
    const inputByNodeId = new Map(inputs.map((input) => [input.nodeId, input]));
    const textNodeIds = new Set<string>();
    const referenceNodeIds = new Set<string>();
    const klingImageReferences = (sourceNode?.metadata?.klingImageNodeIds || [])
        .map((nodeId) => {
            referenceNodeIds.add(nodeId);
            return inputByNodeId.get(nodeId)?.image || null;
        })
        .filter((image): image is ReferenceImage => Boolean(image));
    const videoMultiPrompt = (sourceNode?.metadata?.klingMultiPrompt || [])
        .map((item) => {
            const prompt = item.prompt?.trim();
            return prompt ? { prompt, duration: item.duration || "1" } : null;
        })
        .filter((item): item is VideoMultiPromptItem => Boolean(item));
    const videoElementList = (sourceNode?.metadata?.klingElementList || [])
        .slice(0, 3)
        .map((item) => {
            const references = (item.nodeIds || [])
                .slice(0, 4)
                .map((nodeId) => {
                    referenceNodeIds.add(nodeId);
                    return inputToElementReference(inputByNodeId.get(nodeId));
                })
                .filter((reference): reference is VideoElementReference => Boolean(reference));
            return references.length ? { name: item.name || "", description: item.description || "", references } : null;
        })
        .filter((item): item is VideoElementItem => Boolean(item));
    return { textNodeIds, referenceNodeIds, klingImageReferences, videoMultiPrompt, videoElementList };
}

function inputToElementReference(input: NodeGenerationInput | undefined): VideoElementReference | null {
    if (input?.image) return { id: input.nodeId, kind: "image", name: input.image.name, type: input.image.type, dataUrl: input.image.dataUrl, storageKey: input.image.storageKey };
    if (input?.video) return { id: input.nodeId, kind: "video", name: input.video.name, type: input.video.type, url: input.video.url, storageKey: input.video.storageKey, bytes: input.video.bytes, width: input.video.width, height: input.video.height, durationMs: input.video.durationMs };
    if (input?.audio) return { id: input.nodeId, kind: "audio", name: input.audio.name, type: input.audio.type, url: input.audio.url, storageKey: input.audio.storageKey, durationMs: input.audio.durationMs };
    return null;
}

export function buildNodeGenerationInputs(nodeId: string, nodes: CanvasNodeData[], connections: CanvasConnection[], mode?: "text" | "image" | "video" | "audio"): NodeGenerationInput[] {
    const sourceVideoNodeId = nodes.find((node) => node.id === nodeId)?.metadata?.h3SourceVideoNodeId;
    // H3 专用源视频独立传参，不重复混入普通参考视频列表。
    return getGenerationResourceNodes(nodeId, nodes, connections, mode).filter((node) => node.id !== sourceVideoNodeId).flatMap((node): NodeGenerationInput[] => {
        const image = readReferenceImage(node);
        if (image) return [{ nodeId: node.id, type: "image" as const, title: node.title, image }];
        const video = readReferenceVideo(node);
        if (video) return [{ nodeId: node.id, type: "video" as const, title: node.title, video }];
        const audio = readReferenceAudio(node);
        if (audio) return [{ nodeId: node.id, type: "audio" as const, title: node.title, audio }];
        const text = readNodeTextInput(node);
        if (text) return [{ nodeId: node.id, type: "text" as const, title: node.title, text }];
        return [];
    });
}

export function validateNodeGenerationReferences(nodeId: string, nodes: CanvasNodeData[], connections: CanvasConnection[], mode?: "text" | "image" | "video" | "audio", prompt?: string) {
    const targetNode = nodes.find((node) => node.id === nodeId);
    const sourceVideoNodeId = targetNode?.metadata?.h3SourceVideoNodeId;
    const nodeById = new Map(nodes.map((node) => [node.id, node]));
    const metadata = targetNode?.metadata;
    const videoInput = mode === "video" || (!mode && (targetNode?.type === CanvasNodeType.Video || (targetNode?.type === CanvasNodeType.Config && targetNode.metadata?.generationMode === "video")));
    const audioInput = mode === "audio" || (!mode && (targetNode?.type === CanvasNodeType.Audio || (targetNode?.type === CanvasNodeType.Config && targetNode.metadata?.generationMode === "audio")));
    const configuredReferenceIds = [
        ...(videoInput ? [metadata?.firstFrameNodeId, metadata?.lastFrameNodeId, metadata?.h3SourceVideoNodeId, ...(metadata?.klingImageNodeIds || []), ...(metadata?.klingElementList || []).flatMap((item) => item.nodeIds || []), ...(metadata?.videoDialogue?.speakers || []).flatMap((speaker) => [speaker.imageNodeId, speaker.audioNodeId])] : []),
    ].filter((id): id is string => Boolean(id));
    const promptReferences = `${metadata?.composerContent || ""}\n${prompt ?? metadata?.prompt ?? ""}`.matchAll(/@\[node:([^\]]+)\]/g);
    for (const match of promptReferences) configuredReferenceIds.push(match[1]);
    const missingReferenceId = configuredReferenceIds.find((id) => !nodeById.has(id));
    if (missingReferenceId) throw new MissingCanvasReferenceError(missingReferenceId, "提示词、首尾帧或角色设置仍引用此节点，但节点已不存在");

    const configNodeIds = connections
        .filter((connection) => connection.fromNodeId === nodeId && nodeById.get(connection.toNodeId)?.type === CanvasNodeType.Config)
        .map((connection) => connection.toNodeId);
    const sourceOwnerIds = configNodeIds.length ? configNodeIds : [nodeId];
    const unavailableSource = connections
        .filter((connection) => sourceOwnerIds.includes(connection.toNodeId))
        .map((connection) => nodeById.get(connection.fromNodeId))
        .find((node) => {
            if (!node || node.id === sourceVideoNodeId || (!node.metadata?.unavailableSourceUrl && !node.metadata?.storageKey) || node.metadata.content) return false;
            if (audioInput) return node.type === CanvasNodeType.Audio;
            if (videoInput) return node.type !== CanvasNodeType.Text;
            return [CanvasNodeType.Image, CanvasNodeType.Panorama, CanvasNodeType.Video, CanvasNodeType.Audio].includes(node.type);
        });
    if (unavailableSource) throw new MissingCanvasReferenceError(unavailableSource.id);
}

export function buildH3NodeReferenceMedia(node: CanvasNodeData, nodes: CanvasNodeData[], connections: CanvasConnection[]): H3ReferenceMedia[] {
    const context = buildNodeGenerationContext(node.id, nodes, connections, node.metadata?.composerContent ?? node.metadata?.prompt ?? "", undefined, false);
    const titles = new Map(nodes.map((item) => [item.id, item.title]));
    return [
        ...[context.firstFrame, ...context.referenceImages, context.lastFrame].flatMap((item): H3ReferenceMedia[] => item ? [{ id: item.id, kind: "image", title: titles.get(item.id) || item.name, previewUrl: item.dataUrl }] : []),
        ...context.referenceVideos.map((item): H3ReferenceMedia => ({ id: item.id, kind: "video", title: titles.get(item.id) || item.name, previewUrl: item.url })),
        ...context.referenceAudios.map((item): H3ReferenceMedia => ({ id: item.id, kind: "audio", title: titles.get(item.id) || item.name, previewUrl: item.url })),
    ];
}

export function buildNodeChatMessages(context: NodeGenerationContext): ChatCompletionMessage[] {
    if (!context.referenceImages.length) {
        return [{ role: "user", content: context.prompt }];
    }

    return [
        {
            role: "user",
            content: [{ type: "text" as const, text: context.prompt }, ...context.referenceImages.map((image) => ({ type: "image_url" as const, image_url: { url: image.dataUrl } }))],
        },
    ];
}

export async function hydrateNodeGenerationContext(context: NodeGenerationContext) {
    const { autoDLReferenceURL } = await import("@/services/api/direct-ai");
    const hydrateImage = async (image: ReferenceImage) => {
        try {
            const url = await autoDLReferenceURL(image, "画布");
            return { ...image, url, dataUrl: url };
        } catch (error) {
            throw new MissingCanvasReferenceError(image.id, error instanceof Error ? error.message : undefined);
        }
    };
    const hydrateVideo = async (item: ReferenceVideo) => {
        try {
            return { ...item, url: await autoDLReferenceURL(item, "画布") };
        } catch (error) {
            throw new MissingCanvasReferenceError(item.id, error instanceof Error ? error.message : undefined);
        }
    };
    const hydrateAudio = async (item: ReferenceAudio) => {
        try {
            return { ...item, url: await autoDLReferenceURL(item, "画布") };
        } catch (error) {
            throw new MissingCanvasReferenceError(item.id, error instanceof Error ? error.message : undefined);
        }
    };
    return {
        ...context,
        referenceImages: await Promise.all(context.referenceImages.map(hydrateImage)),
        firstFrame: context.firstFrame ? await hydrateImage(context.firstFrame) : null,
        lastFrame: context.lastFrame ? await hydrateImage(context.lastFrame) : null,
        referenceVideos: await Promise.all(context.referenceVideos.map(hydrateVideo)),
        referenceAudios: await Promise.all(context.referenceAudios.map(hydrateAudio)),
    };
}

function readNodeTextInput(node: CanvasNodeData) {
    if (node.type === CanvasNodeType.Text) return node.metadata?.content || node.metadata?.prompt || "";
    return node.metadata?.prompt || "";
}

function generationLabel(type: NodeGenerationInput["type"], index: number) {
    if (type === "image") return imageReferenceLabel(index);
    if (type === "video") return seedanceReferenceLabel("video", index);
    if (type === "audio") return seedanceReferenceLabel("audio", index);
    return `文本${index + 1}`;
}

function readReferenceImage(node: CanvasNodeData): ReferenceImage | null {
    if (!isCanvasImageNodeType(node.type) || !node.metadata?.content) return null;
    return {
        id: node.id,
        name: `image-${node.id}.png`,
        type: node.metadata.mimeType || "image/png",
        dataUrl: node.metadata.content,
        storageKey: node.metadata.storageKey,
    };
}

function readFrameReferences(node: CanvasNodeData | undefined, inputs: NodeGenerationInput[]) {
    const imageByNodeId = new Map(inputs.filter((input) => input.image).map((input) => [input.nodeId, input.image as ReferenceImage]));
    return {
        firstFrame: node?.metadata?.firstFrameNodeId ? imageByNodeId.get(node.metadata.firstFrameNodeId) || null : null,
        lastFrame: node?.metadata?.lastFrameNodeId ? imageByNodeId.get(node.metadata.lastFrameNodeId) || null : null,
    };
}

function readReferenceVideo(node: CanvasNodeData): ReferenceVideo | null {
    if ((node.type !== CanvasNodeType.Video && node.type !== CanvasNodeType.Composition) || !node.metadata?.content) return null;
    return {
        id: node.id,
        name: `video-${node.id}.mp4`,
        type: node.metadata.mimeType || "video/mp4",
        url: node.metadata.content,
        storageKey: node.metadata.storageKey,
        bytes: node.metadata.bytes,
        width: node.metadata.naturalWidth,
        height: node.metadata.naturalHeight,
        durationMs: node.metadata.mediaDurationMs,
    };
}

function readReferenceAudio(node: CanvasNodeData): ReferenceAudio | null {
    if (node.type !== CanvasNodeType.Audio || !node.metadata?.content) return null;
    return {
        id: node.id,
        name: `audio-${node.id}.mp3`,
        type: node.metadata.mimeType || "audio/mpeg",
        url: node.metadata.content,
        storageKey: node.metadata.storageKey,
        durationMs: node.metadata.mediaDurationMs,
    };
}
