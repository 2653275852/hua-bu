"use client";

/**
 * 文件职责：提供创作首页入口，将用户输入、素材和 Skill 一并交接给新画布 Agent 会话。
 */

import { ArrowUpRight, ChevronRight, CirclePlay, Film, ScrollText, ShoppingBag, UserRound } from "lucide-react";
import Link from "next/link";
import { ModelPicker } from "@/components/model-picker";
import { RecentCanvases, StudioModeSwitch, useStudio } from "@/components/layout/studio-workspace";
import { type ChangeEvent, useEffect, useRef, useState } from "react";
import { App, Button, Image, Modal } from "antd";
import { nanoid } from "nanoid";
import { useRouter } from "next/navigation";

import { fetchPrompts, type Prompt } from "@/services/api/prompts";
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

const TASKS = [
    { title: "拆解剧本", icon: ScrollText, draft: "请按场次拆解剧本，列出每场的地点、出场人物和冲突。剧本内容：" },
    { title: "设计角色", icon: UserRound, draft: "帮我设计一个角色，给出外形、服饰和标志性动作。角色的身份是：" },
    { title: "生成分镜", icon: Film, draft: "把这场戏拆成 6 个镜头，写清景别、动作和运镜。场景是：" },
    { title: "商品短片", icon: ShoppingBag, draft: "为这件商品写一条 15 秒广告，先给我 2 个开场创意。商品是：" },
];

const STORIES = [
    { title: "风过原野", category: "运镜设计", scene: "meadow", hint: "从一张全景图开始", draft: "请为清晨穿越原野的场景设计 4 个镜头，从贴近草叶到远处的城堡，给出每个镜头的运镜和时长。" },
    { title: "日蚀之后", category: "故事创作", scene: "eclipse", hint: "从一句故事开始", draft: "写一段日蚀后的悬疑短片，主角在荒漠中收到一条来自明天的语音。先给出故事大纲。" },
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
    const { mode, collapsed, signedIn } = useStudio();
    const [preview, setPreview] = useState<Prompt | null>(null);
    const [demoOpen, setDemoOpen] = useState(false);
    const composerRef = useRef<HTMLDivElement>(null);
    const draftPrefix = useRef("");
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
        }, { rootMargin: "0px 0px 80px 0px" });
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
        if (!token || !user || user.role === "guest") {
            router.push("/login?redirect=/");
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

    const model = agentConfig.textModel && effectiveConfig.textModels.includes(agentConfig.textModel)
        ? agentConfig.textModel : effectiveConfig.textModel || effectiveConfig.model;

    const insertDraft = (draft: string) => {
        const previous = draftPrefix.current;
        draftPrefix.current = draft;
        // Only replace an intact shortcut; never overwrite the user's notes or media labels.
        setPrompt((current) => {
            const notes = previous && current.startsWith(previous) ? current.slice(previous.length) : current;
            return draft + (notes && !notes.startsWith("\n") ? "\n" : "") + notes;
        });
        requestAnimationFrame(() => {
            const editor = composerRef.current?.querySelector<HTMLElement>('[role="textbox"]');
            if (!editor) return;
            editor.focus({ preventScroll: true });
            window.getSelection()?.collapse(editor, editor.childNodes.length);
            editor.scrollIntoView({ block: "nearest" });
        });
    };

    return (
        <main className="studio-home h-full overflow-y-auto overflow-x-hidden" data-mode={mode} data-collapsed={collapsed}>
            <div className="studio-content">
                <div className="studio-options">
                    <button type="button" onClick={() => setDemoOpen(true)}><CirclePlay />功能演示</button>
                    {signedIn && <StudioModeSwitch />}
                </div>
                <section className="studio-mast">
                    <h1>从一个想法，推进到可交付作品</h1>
                    <div ref={composerRef}>
                        <CanvasAssistantComposer
                            studio
                            submitting={submitting}
                            prompt={prompt}
                            modelControls={<ModelPicker
                                config={effectiveConfig}
                                value={model}
                                channelId={agentConfig.textModel === model && agentConfig.textChannelId || effectiveConfig.textChannelId}
                                capability="text"
                                className="!h-8 !min-w-0 !max-w-[10rem] !rounded-full [&>span]:min-w-0 [&>span]:truncate"
                                onChange={(textModel, textChannelId) => setAgentConfig((current) => ({ ...current, textModel, textChannelId }))}
                            />}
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
                    <div className="studio-tasks">
                        {TASKS.map(({ title, icon: Icon, draft }) => (
                            <button type="button" key={title} onClick={() => insertDraft(draft)}><Icon />{title}</button>
                        ))}
                    </div>
                    <input ref={uploadInputRef} hidden type="file" accept="image/*,video/*,audio/*" onChange={onUploadInputChange} />
                </section>
                <RecentCanvases />
                <section className="studio-gallery">
                    <div className="studio-section-title">
                        <h2>创作灵感</h2>
                        <Link prefetch={false} href="/prompts">更多案例 <ChevronRight /></Link>
                    </div>
                    <div className="studio-posters">
                        {STORIES.map(({ title, category, scene, hint, draft }) => (
                            <button type="button" className={scene} key={scene} onClick={() => insertDraft(draft)}>
                                <span>{category}</span>
                                <strong>{title}</strong>
                                <small>{hint} <ArrowUpRight /></small>
                            </button>
                        ))}
                    </div>
                </section>
                <section ref={showcaseRef} className="studio-examples">
                    {promptShowcase.length > 0 && <div className="studio-section-title">
                        <h2>精选提示词</h2>
                        <Link prefetch={false} href="/prompts">提示词库 <ChevronRight /></Link>
                    </div>}
                    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4">
                        {promptShowcase.map((item) => (
                            <button key={item.id} type="button" onClick={() => setPreview(item)}
                                className="group relative aspect-[5/4] cursor-pointer overflow-hidden rounded-2xl bg-muted text-left">
                                <img src={item.coverUrl} alt="" loading="lazy" decoding="async" className="size-full object-cover motion-safe:transition-transform motion-safe:duration-300 group-hover:scale-[1.035]" />
                                <span className="absolute inset-x-0 bottom-0 truncate bg-gradient-to-t from-black/85 to-transparent px-4 pt-10 pb-4 text-sm font-medium text-white">{item.title}</span>
                            </button>
                        ))}
                    </div>
                </section>
            </div>
            <Modal title="功能演示" open={demoOpen} centered width="100%" footer={null} destroyOnHidden onCancel={() => setDemoOpen(false)}
                styles={{ body: { overflow: "hidden", paddingBlock: 16 } }}>
                <div className="flex flex-col items-center"><HomeBannerCarousel banners={HOME_BANNERS} /></div>
            </Modal>
            <Modal open={Boolean(preview)} title={preview?.title} centered destroyOnHidden onCancel={() => setPreview(null)}
                focusable={{ focusTriggerAfterClose: false }}
                footer={<Button type="primary" disabled={!preview?.prompt} onClick={() => {
                    if (preview?.prompt) insertDraft(preview.prompt);
                    setPreview(null);
                }}>使用提示词</Button>}>
                {preview && <>
                    <div className="flex justify-center"><Image src={preview.coverUrl} alt={preview.title} className="!max-h-[42vh] object-contain" /></div>
                    <p className="mt-4 max-h-[22vh] overflow-auto whitespace-pre-wrap break-words">{preview.prompt}</p>
                </>}
            </Modal>
            <AssetPickerModal
                open={assetPickerOpen}
                defaultTab="my-assets"
                onInsert={(payload) => {
                    addPendingAsset(payload);
                    setAssetPickerOpen(false);
                }}
                onClose={() => setAssetPickerOpen(false)}
            />
        </main>
    );
}
