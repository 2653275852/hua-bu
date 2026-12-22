"use client";

/** 收集剧情短剧/广告短剧结构化设定，并编译为对应的 Agent 制作任务指令。 */

import { useEffect, useState } from "react";
import { Button, Input, InputNumber, Modal } from "antd";
import { Check, Plus, Sparkles } from "lucide-react";

import { canvasThemes } from "@/lib/canvas-theme";
import { useThemeStore } from "@/stores/use-theme-store";

const { TextArea } = Input;

const SCRIPT_PRESETS = [
    { id: "xuanhuan", rank: 1, title: "玄幻修仙逆袭", icon: "⚔", description: "废柴逆袭、宗门争锋、境界成长", accent: "#64748b", image: "/huabu/script-presets/xuanhuan.webp" },
    { id: "workplace", rank: 2, title: "现实职场成长", icon: "◈", description: "职场博弈、身份跃迁、现实共鸣", accent: "#475569", image: "/huabu/script-presets/workplace.webp" },
    { id: "apocalypse", rank: 3, title: "末世生存基建", icon: "⌁", description: "资源危机、团队生存、基地建设", accent: "#7c4a35", image: "/huabu/script-presets/apocalypse.webp" },
    { id: "comic", rank: 4, title: "非遗国潮视觉", icon: "✦", description: "传统技艺、东方审美、文化焕新", accent: "#8b5e3c", image: "/huabu/script-presets/comic.webp" },
    { id: "romance", rank: 5, title: "古代女频甜宠", icon: "❀", description: "情感拉扯、身份反差、甜爽节奏", accent: "#9f6475", image: "/huabu/script-presets/romance.webp" },
    { id: "mystery", rank: 6, title: "规则怪谈悬疑", icon: "?", description: "规则陷阱、层层反转、封闭空间", accent: "#6b5b95", image: "/huabu/script-presets/mystery.webp" },
    { id: "revenge", rank: 7, title: "重生复仇爽剧", icon: "↻", description: "重启人生、信息差、连续打脸", accent: "#8a3f3f", image: "/huabu/script-presets/revenge.webp" },
    { id: "daily", rank: 8, title: "仙门团宠日常", icon: "☁", description: "轻喜群像、治愈陪伴、日常成长", accent: "#52796f", image: "/huabu/script-presets/daily.webp" },
] as const;

const AD_PRESETS = [
    { id: "ad-product", rank: 1, title: "产品反转种草", description: "生活痛点、意外反转、产品解题", accent: "#5f6d84", image: "/huabu/script-presets/ad-product.webp" },
    { id: "ad-brand", rank: 2, title: "品牌情绪故事", description: "人物关系、情感共鸣、品牌记忆", accent: "#8b7055", image: "/huabu/script-presets/ad-brand.webp" },
    { id: "ad-food", rank: 3, title: "餐饮美食探店", description: "用餐场景、食欲特写、到店理由", accent: "#a36543", image: "/huabu/script-presets/ad-food.webp" },
    { id: "ad-beauty", rank: 4, title: "美妆个护体验", description: "生活情境、使用体验、细节展示", accent: "#9d7884", image: "/huabu/script-presets/ad-beauty.webp" },
    { id: "ad-home", rank: 5, title: "家居日用妙招", description: "居家困扰、使用演示、轻喜反差", accent: "#6d8272", image: "/huabu/script-presets/ad-home.webp" },
    { id: "ad-local", rank: 6, title: "本地生活到店", description: "服务体验、场景需求、预约到店", accent: "#717a92", image: "/huabu/script-presets/ad-local.webp" },
    { id: "ad-tech", rank: 7, title: "数码应用演示", description: "任务困境、功能演示、体验变化", accent: "#597f89", image: "/huabu/script-presets/ad-tech.webp" },
    { id: "ad-promo", rank: 8, title: "节日活动促销", description: "节日情境、活动信息、行动引导", accent: "#a15f5c", image: "/huabu/script-presets/ad-promo.webp" },
] as const;

export type CanvasScriptSetup = {
    mode: "story" | "advertising";
    brandProduct: string;
    sellingPoints: string;
    advertisingGoal: string;
    platform: string;
    callToAction: string;
    durationSeconds: number;
    presetId: string;
    fusionPresetIds: string[];
    audience: string;
    characters: string;
    era: string;
    hook: string;
    visualStyle: string;
    episodeCount: number;
};

const EMPTY_SETUP: CanvasScriptSetup = {
    mode: "advertising",
    brandProduct: "",
    sellingPoints: "",
    advertisingGoal: "",
    platform: "",
    callToAction: "",
    durationSeconds: 60,
    presetId: AD_PRESETS[0].id,
    fusionPresetIds: [],
    audience: "",
    characters: "",
    era: "",
    hook: "",
    visualStyle: "",
    episodeCount: 1,
};

export function CanvasScriptGeneratorModal({ open, onClose, onConfirm }: { open: boolean; onClose: () => void; onConfirm: (setup: CanvasScriptSetup) => void }) {
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const [setup, setSetup] = useState(EMPTY_SETUP);
    const isAd = setup.mode === "advertising";
    const presets = isAd ? AD_PRESETS : SCRIPT_PRESETS;
    const selected = presets.find((preset) => preset.id === setup.presetId) || presets[0];
    const canConfirm = !isAd || Boolean(setup.brandProduct.trim() && setup.sellingPoints.trim());

    useEffect(() => {
        if (open) setSetup(EMPTY_SETUP);
    }, [open]);

    const update = <Key extends keyof CanvasScriptSetup>(key: Key, value: CanvasScriptSetup[Key]) => setSetup((current) => ({ ...current, [key]: value }));
    const changeMode = (mode: CanvasScriptSetup["mode"]) => {
        if (mode === setup.mode) return;
        // 广告与剧情的题材目录及交付目标不同，切换时重置主/融合类型和默认篇幅。
        setSetup((current) => ({ ...current, mode, presetId: mode === "advertising" ? AD_PRESETS[0].id : SCRIPT_PRESETS[0].id, fusionPresetIds: [], episodeCount: mode === "advertising" ? 1 : 20 }));
    };
    const toggleFusion = (id: string) => {
        if (id === setup.presetId) return;
        setSetup((current) => {
            const ids = current.fusionPresetIds;
            return { ...current, fusionPresetIds: ids.includes(id) ? ids.filter((item) => item !== id) : ids.length < 2 ? [...ids, id] : ids };
        });
    };

    return (
        <Modal title={null} open={open} onCancel={onClose} footer={null} width="min(1220px, calc(100vw - 32px))" centered destroyOnHidden styles={{ content: { padding: 0, overflow: "hidden", background: theme.node.panel }, body: { color: theme.node.text } }}>
            <div className="grid h-[min(680px,86vh)] max-h-[86vh] grid-cols-[300px_minmax(0,1fr)] overflow-hidden max-lg:grid-cols-1">
                <aside className="thin-scrollbar overflow-y-auto border-r p-5 max-lg:hidden" style={{ background: theme.node.fill, borderColor: theme.node.stroke }}>
                    <div className="mb-5 flex items-center gap-2 text-lg font-semibold"><Sparkles className="size-5" />{isAd ? "广告短剧 · 8 类" : "剧情短剧 · 8 类"}</div>
                    <div className="grid gap-3">
                        {presets.map((preset) => {
                            const active = preset.id === setup.presetId;
                            return <button key={preset.id} type="button" className="relative min-h-24 overflow-hidden rounded-2xl border p-3 text-left transition hover:-translate-y-0.5" style={{ borderColor: active ? theme.node.activeStroke : theme.node.stroke, background: active ? theme.toolbar.activeBg : theme.node.panel, boxShadow: active ? "0 10px 30px " + preset.accent + "28" : undefined }} onClick={() => setSetup((current) => ({ ...current, presetId: preset.id, fusionPresetIds: current.fusionPresetIds.filter((id) => id !== preset.id) }))}>
                                <span className="absolute inset-y-0 left-0 w-1" style={{ background: preset.accent }} />
                                <span className="flex items-center gap-3"><span className="relative h-16 w-12 shrink-0 overflow-hidden rounded-lg"><img src={preset.image} alt="" draggable={false} className="h-full w-full object-cover" /><span className="absolute left-1 top-1 grid size-6 place-items-center rounded-full text-xs font-semibold text-white shadow" style={{ background: preset.accent }}>{preset.rank}</span></span><span className="min-w-0"><strong className="block truncate">{preset.title}</strong><small className="mt-1 block line-clamp-2 opacity-55">{preset.description}</small></span></span>
                            </button>;
                        })}
                    </div>
                </aside>

                <section className="thin-scrollbar overflow-y-auto p-7 max-sm:p-4">
                    <div className="mb-5 flex gap-2" role="group" aria-label="剧本类型">
                        <Button type={isAd ? "primary" : "default"} aria-pressed={isAd} onClick={() => changeMode("advertising")}>广告短剧</Button>
                        <Button type={!isAd ? "primary" : "default"} aria-pressed={!isAd} onClick={() => changeMode("story")}>剧情短剧</Button>
                    </div>
                    <span className="text-xs font-semibold tracking-[0.22em] opacity-45">{isAd ? "BRANDED STORY" : "SCRIPT PROJECT"}</span>
                    <h2 className="mt-1 text-2xl font-semibold">{isAd ? "广告短剧设定器" : "剧本设定器"}</h2>
                    <p className="mt-2 text-sm opacity-55">{isAd ? "把产品放进人物冲突和生活场景，直接生成可拍摄的广告脚本，含时码、画面、台词与行动引导。" : "确认后由创作 Agent 创建系列总设定和分集地图，不会一次生成全部分集正文。"}</p>

                    <div className="thin-scrollbar mt-5 hidden gap-2 overflow-x-auto pb-2 max-lg:flex">
                        {presets.map((preset) => {
                            const active = preset.id === setup.presetId;
                            return <button key={preset.id} type="button" className="flex min-w-52 items-center gap-2 rounded-xl border p-2 text-left text-sm transition" style={{ borderColor: active ? theme.node.activeStroke : theme.node.stroke, background: active ? theme.toolbar.activeBg : theme.node.fill }} onClick={() => setSetup((current) => ({ ...current, presetId: preset.id, fusionPresetIds: current.fusionPresetIds.filter((id) => id !== preset.id) }))}><img src={preset.image} alt="" draggable={false} className="h-14 w-11 shrink-0 rounded-lg object-cover" /><span className="min-w-0"><strong className="block truncate">{preset.title}</strong><small className="block truncate opacity-50">{preset.description}</small></span></button>;
                        })}
                    </div>

                    <div className="my-6 grid gap-5 rounded-3xl border p-5 md:grid-cols-[220px_minmax(0,1fr)]" style={{ borderColor: theme.node.stroke, background: theme.node.fill }}>
                        <div className="relative min-h-60 overflow-hidden rounded-3xl border" style={{ borderColor: theme.node.stroke }}>
                            <img src={selected.image} alt={selected.title} draggable={false} className="absolute inset-0 h-full w-full object-cover" />
                            <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/5 to-transparent" />
                            <div className="absolute inset-x-0 bottom-0 p-5 text-white"><strong className="block text-xl">{selected.title}</strong><span className="mt-1 block text-xs text-white/70">主类型 · {selected.description}</span></div>
                        </div>
                        <div>
                            <div className="mb-3 flex items-center justify-between"><div><strong>{isAd ? "融合创意" : "融合题材"}</strong><p className="mt-1 text-xs opacity-50">{isAd ? "最多搭配两种创意，围绕同一产品和传播目标展开。" : "可额外选择两个类型，Agent 会统一世界观与叙事节奏。"}</p></div><span className="text-xs opacity-45">{setup.fusionPresetIds.length}/2</span></div>
                            <div className="grid grid-cols-2 gap-2 xl:grid-cols-3">
                                {presets.filter((preset) => preset.id !== setup.presetId).map((preset) => {
                                    const active = setup.fusionPresetIds.includes(preset.id);
                                    return <button key={preset.id} type="button" className="flex min-h-16 items-center gap-2 rounded-xl border p-2 text-left text-sm transition disabled:opacity-35" style={{ borderColor: active ? theme.node.activeStroke : theme.node.stroke, background: active ? theme.toolbar.activeBg : theme.node.panel }} disabled={!active && setup.fusionPresetIds.length >= 2} onClick={() => toggleFusion(preset.id)}><img src={preset.image} alt="" draggable={false} className="h-12 w-9 shrink-0 rounded-md object-cover" /><span className="min-w-0 flex-1 truncate">{preset.title}</span><span className="grid size-7 shrink-0 place-items-center rounded-full" style={{ background: theme.node.fill }}>{active ? <Check className="size-4" /> : <Plus className="size-4" />}</span></button>;
                                })}
                            </div>
                        </div>
                    </div>

                    {isAd && <div className="mb-5 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                        <SettingCard title="品牌 / 产品（必填）" required value={setup.brandProduct} placeholder="例如：某品牌便携咖啡杯，面向通勤人群" onChange={(value) => update("brandProduct", value)} />
                        <SettingCard title="真实卖点（必填）" required value={setup.sellingPoints} placeholder="填写已确认的功能、使用体验或服务特色" onChange={(value) => update("sellingPoints", value)} />
                        <SettingCard title="传播目标" value={setup.advertisingGoal} placeholder="自动，例如：新品种草、品牌认知、预约到店" onChange={(value) => update("advertisingGoal", value)} />
                        <SettingCard title="投放平台 / 画幅" value={setup.platform} placeholder="默认：短视频平台，竖屏 9:16" onChange={(value) => update("platform", value)} />
                        <SettingCard title="行动引导" value={setup.callToAction} placeholder="例如：了解产品、收藏门店、点击预约" onChange={(value) => update("callToAction", value)} />
                        <div className="rounded-2xl border p-4" style={{ borderColor: theme.node.stroke, background: theme.node.fill }}>
                            <div className="mb-3 text-sm font-semibold">单条时长</div>
                            <div className="flex items-center gap-3"><InputNumber aria-label="单条时长（秒）" className="w-full" min={15} max={180} precision={0} value={setup.durationSeconds} onChange={(value) => update("durationSeconds", value ?? 60)} /><span className="shrink-0 text-sm opacity-55">秒</span></div>
                            <p className="mt-3 text-xs opacity-45">15～180 秒，默认 60 秒，可先从 1 条开始。</p>
                        </div>
                    </div>}

                    <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                        <SettingCard title="目标受众" value={setup.audience} placeholder={isAd ? "自动，例如：城市通勤族、新手爸妈" : "自动，例如：18–30 岁女性用户"} onChange={(value) => update("audience", value)} />
                        <SettingCard title="角色设定" value={setup.characters} placeholder={isAd ? "自动，例如：同事、情侣、店员与顾客" : "自动，例如：双强主角、群像成长"} onChange={(value) => update("characters", value)} />
                        <SettingCard title={isAd ? "广告场景" : "时代背景"} value={setup.era} placeholder={isAd ? "自动，例如：早高峰、家中厨房、门店" : "自动，例如：现代都市、架空仙朝"} onChange={(value) => update("era", value)} />
                        <SettingCard title="核心看点" value={setup.hook} placeholder={isAd ? "自动，例如：误会反转、生活痛点、轻喜冲突" : "自动，例如：身份反差、连续反转"} onChange={(value) => update("hook", value)} />
                        <SettingCard title="画风" value={setup.visualStyle} placeholder={isAd ? "自动，例如：真人实拍、生活纪实、精致产品片" : "自动，例如：国潮 3D CG、写实电影感"} onChange={(value) => update("visualStyle", value)} />
                        <div className="rounded-2xl border p-4" style={{ borderColor: theme.node.stroke, background: theme.node.fill }}><div className="mb-3 text-sm font-semibold">{isAd ? "广告条数" : "剧本结构"}</div><div className="flex items-center gap-3"><InputNumber aria-label={isAd ? "广告条数" : "剧本集数"} className="w-full" min={1} max={isAd ? 10 : 100} precision={0} value={setup.episodeCount} onChange={(value) => update("episodeCount", value ?? (isAd ? 1 : 20))} /><span className="shrink-0 text-sm opacity-55">{isAd ? "条" : "集"}</span></div><p className="mt-3 text-xs opacity-45">{isAd ? "每条提供不同的冲突和开场，直接交付完整广告脚本。" : "先生成分集地图，再按需要逐集展开。"}</p></div>
                    </div>

                    <div className="mt-7 flex flex-wrap items-center justify-end gap-2 border-t pt-5" style={{ borderColor: theme.node.stroke }}>
                        {isAd && !canConfirm && <p className="mr-auto text-xs opacity-55">请先填写品牌 / 产品和真实卖点。</p>}
                        <Button onClick={onClose}>取消</Button><Button type="primary" disabled={!canConfirm} onClick={() => { if (canConfirm) onConfirm(setup); }}>{isAd ? "生成广告脚本" : "确认并生成"}</Button>
                    </div>
                </section>
            </div>
        </Modal>
    );
}

function SettingCard({ title, value, placeholder, required = false, onChange }: { title: string; value: string; placeholder: string; required?: boolean; onChange: (value: string) => void }) {
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    return <div className="rounded-2xl border p-4" style={{ borderColor: theme.node.stroke, background: theme.node.fill }}><div className="mb-2 flex items-center justify-between"><span className="text-sm font-semibold">{title}</span><span className="text-xs opacity-40">{value.trim() ? "自定义" : required ? "待填写" : "自动"}</span></div><TextArea aria-label={title} aria-required={required} value={value} placeholder={placeholder} autoSize={{ minRows: 2, maxRows: 4 }} onChange={(event) => onChange(event.target.value)} /></div>;
}

export function buildCanvasScriptAgentPrompt(setup: CanvasScriptSetup) {
    const isAd = setup.mode === "advertising";
    const presets = isAd ? AD_PRESETS : SCRIPT_PRESETS;
    const main = presets.find((preset) => preset.id === setup.presetId) || presets[0];
    const fusion = setup.fusionPresetIds.map((id) => presets.find((preset) => preset.id === id)?.title).filter(Boolean);
    const value = (text: string) => text.trim() || "由你根据主题材自动决定";
    if (isAd) {
        // 广告脚本必须有可核实的产品身份和卖点，防止 Agent 用空泛 Brief 编造产品事实。
        if (!setup.brandProduct.trim() || !setup.sellingPoints.trim()) throw new Error("请先填写品牌 / 产品和真实卖点。");
        return [
            "用户已在广告短剧设定器确认以下方案。请直接使用画布工具交付广告制作稿，不要再次询问设定或只回复聊天文本。",
            "",
            "【广告 Brief】",
            "- 主创意：" + main.title,
            "- 创意方向：" + main.description,
            "- 融合创意：" + (fusion.length ? fusion.join("、") : "无"),
            "- 品牌 / 产品：" + setup.brandProduct.trim(),
            "- 已确认真实卖点：" + setup.sellingPoints.trim(),
            "- 传播目标：" + (setup.advertisingGoal.trim() || "围绕受众痛点完成产品种草"),
            "- 投放平台 / 画幅：" + (setup.platform.trim() || "短视频平台，竖屏 9:16"),
            "- 行动引导：" + (setup.callToAction.trim() || "以品牌记忆和了解产品收尾，不编造购买链接或优惠"),
            "- 目标受众：" + value(setup.audience),
            "- 角色与关系：" + value(setup.characters),
            "- 使用场景：" + value(setup.era),
            "- 核心看点：" + value(setup.hook),
            "- 画风：" + (setup.visualStyle.trim() || "适合产品与受众的真人实拍广告质感"),
            "- 交付：" + setup.episodeCount + " 条广告，每条 " + setup.durationSeconds + " 秒",
            "",
            "【必须完成】",
            "1. 先读取画布并判断是否已有正式主剧本：如果没有，使用 create_primary_script_node 创建首次正式广告制作稿并提供简短 projectTitle；如果已有，使用 create_text_node 创建新的广告脚本版本，sourceNodeIds 必须包含旧主剧本真实 nodeId，不携带 projectTitle，不覆盖旧节点。",
            "2. 正文包含广告定位、受众痛点、核心创意、人物关系、产品如何推动冲突解决、卖点展示方式和行动引导。不要套用小说式世界观、修炼升级、长期故事引擎或先交分集地图。",
            "3. 直接写出全部 " + setup.episodeCount + " 条可拍摄的完整广告脚本；每条使用不同开场、冲突和叙事设计，不得只换产品名或换皮复写。每条标题、人物/地点与完整剧情齐全。",
            "4. 每条用时码表写清起止秒、画面/人物动作、对白或旁白、产品露出/卖点、后期字幕/声音；时码从 0 秒连续到 " + setup.durationSeconds + " 秒，不重叠、不留空，总时长准确。前 3 秒建立钩子，中段将真实卖点融入可见行动与产品使用，结尾自然落到品牌记忆与行动引导。",
            "5. 产品事实仅使用用户提供的内容。未知品牌细节、价格优惠、功效承诺、数据、认证和用户评价写明「待提供」，不得自行编造；视觉演示必须对应已确认卖点。",
            "6. 本步只交付文字广告制作稿，不创建图片、视频或音频，不提交媒体生成；完成后用 set_agent_state 记录 phase=script、brief、targetDurationSeconds=" + setup.durationSeconds + "（单条时长）及 approvedNodeIds 中的真实广告制作稿 nodeId。",
        ].join("\n");
    }
    return [
        "用户已经在剧本设定器中确认以下方案。不要再次询问题材、受众、角色、背景、看点、画风或集数，也不要只回复聊天文本。请直接执行画布工具。",
        "",
        "【已确认设定】",
        "- 主题材：" + main.title,
        "- 融合题材：" + (fusion.length ? fusion.join("、") : "无"),
        "- 目标受众：" + value(setup.audience),
        "- 角色设定：" + value(setup.characters),
        "- 时代背景：" + value(setup.era),
        "- 核心看点：" + value(setup.hook),
        "- 画风：" + value(setup.visualStyle),
        "- 计划集数：" + setup.episodeCount + " 集",
        "",
        "【必须完成】",
        "1. 生成适合连续短剧或漫剧生产的系列总设定和 " + setup.episodeCount + " 集分集地图。主类型决定世界观，融合类型只补充人物关系、情绪、视觉或节奏。",
        "2. 先读取画布并判断是否已有正式主剧本：如果没有，使用 create_primary_script_node 创建首次正式主剧本节点并提供简短 projectTitle；如果已有，使用 create_text_node 创建新的剧本版本，sourceNodeIds 必须包含旧主剧本的真实 nodeId，不携带 projectTitle，不覆盖旧节点。",
        "3. 节点正文包含：项目定位、一句话卖点、目标受众、视觉基调、世界观、核心人物与关系、长期故事引擎、主要冲突、完整分集地图。",
        "4. 每集写清：本集目标、核心冲突、关键推进、反转或信息增量、结尾钩子。",
        "5. 本步不要生成全部分集正文，不要创建图片、视频或音频；完成主剧本节点后用 set_agent_state 记录 script 阶段。",
    ].join("\n");
}
