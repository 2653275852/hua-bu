"use client";

/**
 * 文件职责：提供创作首页入口，将用户输入、素材和 Skill 一并交接给新画布 Agent 会话。
 */

import { ArrowRight } from "lucide-react";
import { type ChangeEvent, useEffect, useRef, useState } from "react";
import { App, Button, Image, Tag } from "antd";
import { nanoid } from "nanoid";
import { useRouter } from "next/navigation";

import { fetchPrompts, type Prompt } from "@/services/api/prompts";
import { cn } from "@/lib/utils";
import { uploadAssetMediaFile } from "@/services/file-storage";
import { uploadImage } from "@/services/image-storage";
import { useEffectiveConfig } from "@/stores/use-config-store";
import { AssetPickerModal } from "./canvas/components/asset-picker-modal";
import { CanvasAssistantComposer } from "./canvas/components/canvas-assistant-composer";
import { useCanvasStore } from "./canvas/stores/use-canvas-store";
import { useUserStore } from "@/stores/use-user-store";
import { canvasResourceLabel } from "./canvas/utils/canvas-resource-references";
import { HomeBannerCarousel, type HomeBanner } from "./home-banner-carousel";
import { MAX_CANVAS_AGENT_SKILLS, CanvasNodeType, type CanvasAgentConfig, type CanvasAgentSkillSelection, type CanvasAssistantReference, type InsertAssetPayload, type PendingAgentAsset } from "./canvas/types";

const HOME_BANNERS: HomeBanner[] = [
    { imageUrl: "/huabu/banners/3d-director-timeline.webp", videoUrl: "", linkUrl: "", alt: "3D 导演台" },
    { imageUrl: "/huabu/banners/canvas-agent.webp", videoUrl: "/huabu/banners/canvas-agent.webm", linkUrl: "", alt: "画布 Agent" },
    { imageUrl: "/huabu/banners/panorama.webp", videoUrl: "", linkUrl: "", alt: "全景视图" },
    { imageUrl: "/huabu/banners/3d-director-preview.webp", videoUrl: "", linkUrl: "", alt: "3D 导演台预览" },
];

function toPendingAgentAsset(payload: InsertAssetPayload, label: string): PendingAgentAsset {
    // Allocate the node ID before navigation so the prompt's numbered reference and the imported asset keep one identity.
    const nodeId = nanoid();
    let reference: CanvasAssistantReference;
    if (payload.kind === "text") {
        reference = { id: nodeId, type: CanvasNodeType.Text, title: payload.title, label, text: payload.content };
    } else {
        const common = { id: nodeId, title: payload.title, label, storageKey: payload.storageKey, mimeType: payload.mimeType };
        if (payload.kind === "image") reference = { ...common, type: CanvasNodeType.Image, dataUrl: payload.dataUrl };
        else if (payload.kind === "video") reference = { ...common, type: CanvasNodeType.Video, url: payload.url };
        else reference = { ...common, type: CanvasNodeType.Audio, url: payload.url };
    }
    return { nodeId, payload, reference };
}

export default function IndexPage() {
    const { message } = App.useApp();
    const router = useRouter();
    const effectiveConfig = useEffectiveConfig();
    const createProject = useCanvasStore((state) => state.createProject);
    const hydrated = useCanvasStore((state) => state.hydrated);
    const projectListLoaded = useCanvasStore((state) => state.projectListLoaded);
    const [promptShowcase, setPromptShowcase] = useState<Prompt[]>([]);
    const [previewIndex, setPreviewIndex] = useState(0);
    const [previewOpen, setPreviewOpen] = useState(false);
    const [prompt, setPrompt] = useState("");
    const [pendingAssets, setPendingAssets] = useState<PendingAgentAsset[]>([]);
    const [selectedSkills, setSelectedSkills] = useState<CanvasAgentSkillSelection[]>([]);
    const [assetPickerOpen, setAssetPickerOpen] = useState(false);
    const [submitting, setSubmitting] = useState(false);
    const [agentConfig, setAgentConfig] = useState<CanvasAgentConfig>(() => ({
        textApiMode: "chat",
        autoGenerateMedia: false,
        imageQuality: effectiveConfig.quality,
        imageSize: effectiveConfig.size,
        videoQuality: effectiveConfig.vquality,
        videoSize: effectiveConfig.videoSize,
    }));
    const uploadInputRef = useRef<HTMLInputElement>(null);
    const showcaseRef = useRef<HTMLElement>(null);
    const pendingAssetCountsRef = useRef<Record<InsertAssetPayload["kind"], number>>({ text: 0, image: 0, video: 0, audio: 0 });

    useEffect(() => {
        const section = showcaseRef.current;
        if (!section) return;
        let requested = false;
        const observer = new IntersectionObserver((entries) => {
            if (requested || !entries.some((entry) => entry.isIntersecting)) return;
            requested = true;
            observer.disconnect();
            void fetchPrompts({ pageSize: 12 })
                .then((data) => setPromptShowcase(data.items))
                .catch((error) => message.error(error instanceof Error ? error.message : "获取提示词失败"));
        }, { rootMargin: "0px 0px -240px 0px" });
        observer.observe(section);
        return () => observer.disconnect();
    }, [message]);

    const addPendingAsset = (payload: InsertAssetPayload) => {
        const asset = toPendingAgentAsset(payload, canvasResourceLabel(payload.kind, pendingAssetCountsRef.current[payload.kind]++));
        setPendingAssets((current) => [...current, asset]);
        setPrompt((current) => `${current}${current.endsWith(" ") ? "" : " "}${asset.reference.label} `);
    };

    const uploadFile = async (file: File) => {
        try {
            if (file.type.startsWith("image/")) {
                const uploaded = await uploadImage(file);
                addPendingAsset({ kind: "image", dataUrl: uploaded.url, title: file.name, ...uploaded });
            } else if (file.type.startsWith("video/") || file.type.startsWith("audio/")) {
                const uploaded = await uploadAssetMediaFile(file);
                if (file.type.startsWith("video/")) addPendingAsset({ kind: "video", title: file.name, ...uploaded });
                else addPendingAsset({ kind: "audio", title: file.name, ...uploaded });
            } else {
                throw new Error("仅支持图片、视频和音频文件");
            }
        } catch (error) {
            message.error(error instanceof Error ? error.message : "素材上传失败");
        }
    };

    const onUploadInputChange = (event: ChangeEvent<HTMLInputElement>) => {
        const file = event.target.files?.[0];
        event.target.value = "";
        if (file) void uploadFile(file);
    };

    const submit = async (nextPrompt = prompt, referenceIds = pendingAssets.map((asset) => asset.nodeId)) => {
        const text = nextPrompt.trim();
        if (!text || submitting) return;
        const { token, user, isReady, sessionInvalid } = useUserStore.getState();
        if (!isReady || sessionInvalid || (token && !user?.id)) {
            message.info("账号状态尚未就绪，请稍后再试");
            return;
        }
        setSubmitting(true);
        try {
            let state = useCanvasStore.getState();
            if (!hydrated || !projectListLoaded || state.ownerId !== (user?.id || "guest")) {
                await state.loadAccount(token, user?.id);
            }
            const latestUser = useUserStore.getState();
            state = useCanvasStore.getState();
            if (latestUser.token !== token || latestUser.user?.id !== user?.id || !state.projectListLoaded || state.ownerId !== (user?.id || "guest")) {
                throw new Error("账号画布尚未加载完成，请重新发送");
            }
            const titles = new Set(state.projects.map(({ title }) => title));
            let title = "无限画布";
            for (let i = 1; titles.has(title); i++) title = `无限画布 ${i}`;
            const projectId = createProject(title, {
                agentConfig,
                pendingAgentRequest: { prompt: text, assets: pendingAssets.filter((asset) => referenceIds.includes(asset.nodeId)), skills: selectedSkills },
            });
            router.push(`/canvas/${projectId}`);
        } catch (error) {
            message.error(error instanceof Error ? error.message : "画布加载失败，请重试");
        } finally {
            setSubmitting(false);
        }
    };

    const selectSkill = (skill: CanvasAgentSkillSelection) => {
        const existingIndex = selectedSkills.findIndex((selected) => selected.id === skill.id && selected.source === skill.source);
        if (existingIndex >= 0) return setSelectedSkills(selectedSkills.map((selected, index) => (index === existingIndex ? skill : selected)));
        if (selectedSkills.length >= MAX_CANVAS_AGENT_SKILLS) return void message.warning(`最多选择 ${MAX_CANVAS_AGENT_SKILLS} 个 Skill`);
        setSelectedSkills([...selectedSkills, skill]);
    };

    return (
        <main className="app-workspace-bg relative h-full overflow-x-hidden overflow-y-auto text-foreground">
            <section className="relative mx-auto min-h-[calc(100vh-4rem)] max-w-[1440px] px-4 sm:px-6 lg:px-8">
                <section className="relative flex min-h-[calc(100svh-4rem)] flex-col items-center justify-center py-8 sm:py-10 lg:py-12">
                    <div className="mb-6 max-w-3xl text-center sm:mb-7">
                        <p className="mb-3 text-xs font-semibold uppercase tracking-[0.22em] text-primary">AI Creative Workspace</p>
                        <h1 className="whitespace-nowrap text-[clamp(1rem,3vw,2.6rem)] font-semibold leading-[1.08] tracking-[-0.035em] text-foreground">从一个想法，推进到可交付作品</h1>
                        <p className="mx-auto mt-4 max-w-2xl text-pretty text-sm leading-6 text-muted-foreground sm:text-base sm:leading-7">在同一个画布里组织剧本、素材、镜头和生成任务，让创作 Agent 直接理解上下文并继续工作。</p>
                    </div>
                    <div className="mt-7 w-full max-w-[860px] sm:mt-8">
                        <CanvasAssistantComposer
                            prompt={prompt}
                            isRunning={false}
                            continuousProduction={false}
                            onContinuousProductionChange={() => {}}
                            showContinuousProductionControl={false}
                            placeholder="描述你的想法和创作需求，我来帮你实现"
                            references={pendingAssets.map((asset) => asset.reference)}
                            selectedSkills={selectedSkills}
                            agentConfig={agentConfig}
                            onAgentConfigChange={(patch) => setAgentConfig((current) => ({ ...current, ...patch }))}
                            onPromptChange={setPrompt}
                            onReferenceIdsChange={(ids) => setPendingAssets((current) => current.filter((asset) => ids.includes(asset.nodeId)))}
                            onSkillSelect={selectSkill}
                            onSkillRemove={(id, source) => setSelectedSkills((current) => current.filter((skill) => skill.id !== id || skill.source !== source))}
                            onSubmit={submit}
                            onOpenUpload={() => uploadInputRef.current?.click()}
                            onOpenAssets={() => setAssetPickerOpen(true)}
                            onPasteImage={(file) => void uploadFile(file)}
                        />
                    </div>
                    <div className="mt-6 w-screen sm:mt-8">
                        <HomeBannerCarousel banners={HOME_BANNERS} />
                    </div>
                    <input ref={uploadInputRef} hidden type="file" accept="image/*,video/*,audio/*" onChange={onUploadInputChange} />
                </section>

                <section ref={showcaseRef} className="relative mx-auto mb-24 max-w-6xl border-t border-border/70 pt-12 sm:pt-16">
                    <div className="mb-8 grid gap-4 md:grid-cols-[1fr_auto_1fr] md:items-start">
                        <div />
                        <div className="max-w-2xl text-center">
                            <div className="flex flex-wrap items-center justify-center gap-3">
                                <h2 className="text-3xl font-semibold tracking-[-0.025em] text-foreground sm:text-4xl">沉淀每一次好结果</h2>
                                <Button type="primary" size="middle" href="/huabu/prompts/" className="!-translate-y-1 !rounded-xl">
                                    提示词仓库
                                </Button>
                            </div>
                            <p className="mt-3 text-base leading-7 text-muted-foreground">收藏稳定出图的提示词、参考风格和结果图片，让下一次创作从已有经验开始。</p>
                        </div>
                        <Button type="link" href="/huabu/prompts/" className="justify-self-center md:justify-self-end" icon={<ArrowRight className="size-4" />} iconPlacement="end">
                            提示词库
                        </Button>
                    </div>
                    <div className="grid auto-rows-[210px] gap-4 sm:grid-cols-2 md:grid-cols-4">
                        {promptShowcase.map((item, index) => (
                            <button
                                key={item.id}
                                type="button"
                                onClick={() => {
                                    setPreviewIndex(index);
                                    setPreviewOpen(true);
                                }}
                                className={cn(
                                    "group interactive-lift relative cursor-pointer overflow-hidden rounded-2xl border border-border/70 bg-muted text-left shadow-[0_1px_2px_rgb(30_41_59/.04),0_8px_24px_rgb(30_41_59/.06)] hover:border-primary/25 hover:shadow-[0_2px_5px_rgb(30_41_59/.06),0_18px_44px_rgb(67_56_202/.12)]",
                                    index === 0 && "md:col-span-2 md:row-span-2",
                                    index === 3 && "md:col-span-2",
                                )}
                            >
                                <img src={item.coverUrl} alt={item.title} loading="lazy" decoding="async" className="h-full w-full object-cover transition-transform duration-500 [transition-timing-function:var(--motion-ease-premium)] group-hover:scale-[1.035]" />
                                <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 via-black/35 to-transparent p-4 text-white">
                                    <div className="mb-2 flex flex-wrap gap-1.5">
                                        {item.tags.slice(0, 2).map((tag) => (
                                            <Tag key={tag} variant="filled" className="m-0 bg-white/15 text-[11px] text-white backdrop-blur">
                                                {tag}
                                            </Tag>
                                        ))}
                                    </div>
                                    <h3 className="text-sm font-semibold">{item.title}</h3>
                                    <p className="mt-1 line-clamp-2 text-xs leading-5 text-white/75">{item.prompt}</p>
                                </div>
                            </button>
                        ))}
                    </div>
                </section>
            </section>
            <AssetPickerModal
                open={assetPickerOpen}
                defaultTab="my-assets"
                onInsert={(payload) => {
                    addPendingAsset(payload);
                    setAssetPickerOpen(false);
                }}
                onClose={() => setAssetPickerOpen(false)}
            />
            <Image.PreviewGroup
                items={promptShowcase.map((item) => ({
                    src: item.coverUrl,
                    alt: item.title,
                }))}
                preview={{
                    open: previewOpen,
                    current: previewIndex,
                    onOpenChange: setPreviewOpen,
                    onChange: setPreviewIndex,
                }}
            />
        </main>
    );
}
