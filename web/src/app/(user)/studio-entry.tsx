"use client";

/**
 * 文件职责：提供创作首页入口，将用户输入、素材和 Skill 一并交接给新画布 Agent 会话。
 */

import { ArrowUpRight, ChevronRight, CirclePlay, Film, ScrollText, ShoppingBag, UserRound } from "lucide-react";
import Link from "next/link";
import { HomeCreationTools, HomeToolShortcuts } from "./home-creation-tools";
import { ModelPicker } from "@/components/model-picker";
import { RecentCanvases, StudioModeSwitch, useStudio } from "@/components/layout/studio-workspace";
import { type ChangeEvent, useEffect, useRef, useState } from "react";
import { App, Button, Image, Input, Modal } from "antd";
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

export function StudioEntry({scene}: {scene?: "drama" | "marketing"}) {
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
    const [scriptMode, setScriptMode] = useState<"upload" | "create">("upload");
    const [script, setScript] = useState("");
    const scriptInput = useRef<HTMLInputElement>(null);
    const uploadRole = useRef("");
    const [activeScene, setActiveScene] = useState<"drama" | "marketing" | undefined>(scene);
    const isDrama = activeScene === "drama";
    const isMarketing = activeScene === "marketing";
    const [uploads, setUploads] = useState(0);
    const [pendingAssets, setPendingAssets] = useState<PendingAgentAsset[]>([]);
    const [selectedSkills, setSelectedSkills] = useState<CanvasAgentSkillSelection[]>([]);
    const [assetPickerOpen, setAssetPickerOpen] = useState(false);
    const [submitting, setSubmitting] = useState(false);
    const [agentConfig, setAgentConfig] = useState<CanvasAgentConfig>(() => ({
        sceneId: scene,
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
    type EntryDraft = { prompt: string; script: string; scriptMode: "upload" | "create";
        assets: PendingAgentAsset[]; skills: CanvasAgentSkillSelection[]; config: CanvasAgentConfig; prefix: string };
    const drafts = useRef<Partial<Record<"general" | "drama" | "marketing", EntryDraft>>>({});
    const initialConfig = useRef(agentConfig).current;
    const switchHomeScene = (next: "drama" | "marketing" | undefined) => {
        if (submitting || uploads || next === activeScene) return;
        drafts.current[activeScene || "general"] = {prompt,script,scriptMode,assets:pendingAssets,skills:selectedSkills,config:agentConfig,prefix:draftPrefix.current};
        const draft = drafts.current[next || "general"];
        setActiveScene(next);
        setPrompt(draft?.prompt || "");
        setScript(draft?.script || "");
        setScriptMode(draft?.scriptMode || "upload");
        setPendingAssets(draft?.assets || []);
        setSelectedSkills(draft?.skills || []);
        setAgentConfig({...draft?.config || initialConfig,sceneId:next});
        draftPrefix.current = draft?.prefix || "";
        uploadRole.current = "";
        setAssetPickerOpen(false);
    };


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
        const role = uploadRole.current;
        setUploads(value=>value+1);
        try {
            if (file.type.startsWith("image/")) {
                const uploaded = await uploadImage(file);
                addPendingAsset({ kind: "image", dataUrl: uploaded.url, title: role ? role + "：" + file.name : file.name, ...uploaded });
            } else if (file.type.startsWith("video/") || file.type.startsWith("audio/")) {
                const uploaded = await uploadAssetMediaFile(file);
                if (file.type.startsWith("video/")) addPendingAsset({ kind: "video", title: role ? role + "：" + file.name : file.name, ...uploaded });
                else addPendingAsset({ kind: "audio", title: role ? role + "：" + file.name : file.name, ...uploaded });
            } else {
                throw new Error("仅支持图片、视频和音频文件");
            }
        } catch (error) {
            message.error(error instanceof Error ? error.message : "素材上传失败");
        } finally { setUploads(value=>value-1); }
    };

    const onUploadInputChange = (event: ChangeEvent<HTMLInputElement>) => {
        const file = event.target.files?.[0];
        event.target.value = "";
        if (file) void uploadFile(file);
    };

    const submit = async (nextPrompt = prompt, referenceIds = pendingAssets.map((asset) => asset.nodeId)) => {
        const text = nextPrompt.trim();
        if (!text || submitting || uploads) return;
        const { token, user, isReady, sessionInvalid } = useUserStore.getState();
        if (!isReady || sessionInvalid || (token && !user?.id)) {
            message.info("账号状态尚未就绪，请稍后再试");
            return;
        }
        if (!token || !user || user.role === "guest") {
            router.push("/login?redirect=" + encodeURIComponent(scene ? "/" + scene : "/"));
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
            const baseTitle = isDrama ? "短剧创作" : isMarketing ? "营销广告" : "无限画布";
            let title = baseTitle;
            for (let i = 1; titles.has(title); i++) title = `${baseTitle} ${i}`;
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
        if (isDrama) setScriptMode("create");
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
        <main className="studio-home h-full overflow-y-auto overflow-x-hidden" data-mode={mode} data-collapsed={collapsed} data-entry={scene || "general"}>
            <div className="studio-content">
                <div className="studio-options">
                    <button type="button" onClick={() => setDemoOpen(true)}><CirclePlay />功能演示</button>
                    {signedIn && <StudioModeSwitch />}
                </div>
                <section className="studio-mast">
                    {!scene ? <div className="home-creation-heading"><span className="home-creation-brand">和蜂鸟云图</span>
                        <div role="group" aria-label="创作类型">{([undefined,"drama","marketing"] as const).map(value=><button
                            key={value || "general"} type="button" aria-pressed={activeScene===value} disabled={Boolean(submitting || uploads)}
                            onClick={()=>switchHomeScene(value)}>{value==="drama"?"短剧":value==="marketing"?"营销":"创作"}</button>)}</div>
                        <h1>聊聊创作想法</h1></div> : <h1>{isDrama ? "短剧 Agent" : isMarketing ? "营销广告 Agent" : "从一个想法，推进到可交付作品"}</h1>}
                    {scene && <p className="mb-8 text-center text-sm text-muted-foreground">{isDrama ? "从剧本到分镜，让角色与故事在画布中逐步成形" : "添加商品，写下真实卖点，让每次创意都有明确方向"}</p>}
                    {isDrama && <div className="mb-5 flex justify-center gap-3" role="group" aria-label="短剧创作方式">
                        <Button type={scriptMode === "upload" ? "primary" : "default"} onClick={()=>setScriptMode("upload")}>上传 / 粘贴剧本</Button>
                        <Button type={scriptMode === "create" ? "primary" : "default"} onClick={()=>setScriptMode("create")}>创作剧本</Button>
                    </div>}
                    {isDrama && scriptMode === "upload" && <section className="scene-script-upload">
                        <input ref={scriptInput} type="file" accept=".txt,.md,.srt,text/plain" hidden onChange={async event=>{
                            const file=event.target.files?.[0]; event.target.value="";
                            if (!file) return;
                            if (file.size > 1000000) { message.warning("请上传小于 1 MB 的文本剧本"); return; }
                            setUploads(value=>value+1);
                            try { setScript(await file.text()); } catch { message.error("读取剧本失败，请重试或粘贴文本"); } finally { setUploads(value=>value-1); }
                        }}/>
                        <Button onClick={()=>scriptInput.current?.click()}>上传文本剧本</Button>
                        <span className="ml-3 text-xs text-muted-foreground">支持 TXT、MD、SRT，也可直接粘贴</span>
                        <Input.TextArea className="!mt-4" value={script} onChange={event=>setScript(event.target.value)} autoSize={{minRows:7,maxRows:14}}
                            aria-label="剧本原文" placeholder="在这里粘贴剧本，先分析故事、角色和场次，再由你确认下一步"/>
                        <div className="mt-4 flex justify-end"><Button type="primary" loading={submitting} disabled={!script.trim()} onClick={()=>void submit("请分析以下剧本，识别人物、场次与分集情况，保留原文事实。先交付分析结果，等待我确认后再拆分镜头。\n\n"+script)}>开始分析剧本</Button></div>
                    </section>}
                    {isMarketing && <div className="scene-materials" aria-label="广告参考素材">
                        {["商品", "角色"].map(role=><button key={role} type="button" onClick={()=>{uploadRole.current=role;uploadInputRef.current?.click();}}>
                            <span>{role}</span><strong>＋</strong><small>添加{role}素材</small>
                        </button>)}
                        <p>商品包装、外观和品牌标识以你提供的素材为准。</p>
                    </div>}
                    <div hidden={isDrama && scriptMode === "upload"}>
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
                            placeholder={isDrama ? "写下题材、人物、故事想法和集数，先创作剧本" : isMarketing ? "描述商品、受众、真实卖点、时长和创意方向" : "描述你的想法和创作需求，我来帮你实现"}
                            references={pendingAssets.map((asset) => asset.reference)}
                            selectedSkills={selectedSkills}
                            agentConfig={agentConfig}
                            onAgentConfigChange={(patch) => setAgentConfig((current) => ({ ...current, ...patch }))}
                            onPromptChange={setPrompt}
                            onReferenceIdsChange={(ids) => setPendingAssets((current) => current.filter((asset) => ids.includes(asset.nodeId)))}
                            onSkillSelect={selectSkill}
                            onSkillRemove={(id, source) => setSelectedSkills((current) => current.filter((skill) => skill.id !== id || skill.source !== source))}
                            onSubmit={submit}
                            onOpenUpload={() => {uploadRole.current="";uploadInputRef.current?.click();}}
                            onOpenAssets={() => setAssetPickerOpen(true)}
                            onPasteImage={(file) => void uploadFile(file)}
                        />
                    </div>
                    </div>
                    <div className="studio-tasks" hidden={!scene || isDrama && scriptMode === "upload"}>
                        {(isDrama ? TASKS.slice(0,3) : isMarketing ? [TASKS[3], {title:"品牌故事",icon:ShoppingBag,draft:"请先给我两个品牌情绪广告创意方向，品牌与受众是："}, {title:"产品演示",icon:Film,draft:"请设计产品功能演示广告，商品的真实功能与证据是："}] : TASKS).map(({ title, icon: Icon, draft }) => (
                            <button type="button" key={title} onClick={() => insertDraft(draft)}><Icon />{title}</button>
                        ))}
                    </div>
                    {!scene && <HomeToolShortcuts />}
                    <input ref={uploadInputRef} hidden type="file" accept="image/*,video/*,audio/*" onChange={onUploadInputChange} />
                </section>
                <RecentCanvases />
                {!scene && <HomeCreationTools />}
                <section className="studio-gallery" hidden={!scene}>
                    <div className="studio-section-title">
                        <h2>创作灵感</h2>
                        <Link prefetch={false} href="/prompts">更多案例 <ChevronRight /></Link>
                    </div>
                    <div className="studio-posters">
                        {(isMarketing ? [{title:"品牌的第一眼",category:"品牌广告",scene:"meadow",hint:"先选创意，再写脚本",draft:"请先为我的品牌提供两个视觉广告创意方向，品牌、受众与真实卖点是："},{title:"让卖点被看见",category:"产品演示",scene:"eclipse",hint:"从真实商品与使用场景开始",draft:"请设计一条产品演示广告，围绕真实功能和使用证据。商品信息是："}] : STORIES).map(({ title, category, scene, hint, draft }) => (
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
