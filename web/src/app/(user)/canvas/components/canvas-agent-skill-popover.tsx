"use client";

/** 提供画布 Agent 的 Skill 选择、任务搜索、用法指南、个人 Skill 编辑/导入界面。 */

import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { ArrowLeft, ArrowRight, Check, ChevronRight, FileUp, Pencil, Search, Trash2, Wrench, X } from "lucide-react";
import { App, Button, Empty, Form, Input, Modal, Popover, Spin } from "antd";

import { AgentSkillCover, AgentSkillCoverEditor } from "@/components/agent-skill-cover";
import { canvasThemes } from "@/lib/canvas-theme";
import { AGENT_SKILL_CONTENT_MAX_LENGTH, type AgentSkill } from "@/services/api/agent-skills";
import { useAgentSkillStore } from "@/stores/use-agent-skill-store";
import { useThemeStore } from "@/stores/use-theme-store";
import { useUserStore } from "@/stores/use-user-store";
import { MAX_CANVAS_AGENT_SKILLS, type CanvasAgentSkillSelection } from "../types";
import { getSkillGuide, matchesSkillSearch, SKILL_TASKS, type SkillTask } from "./canvas-agent-skill-guide";

type CanvasAgentSkillPopoverProps = {
    selectedSkills?: CanvasAgentSkillSelection[];
    onSelect: (skill: CanvasAgentSkillSelection) => void;
    onDeleteSelected: (id: string, source: CanvasAgentSkillSelection["source"]) => void;
    onUseExample?: (example: string) => void;
};

export function CanvasAgentSkillPopover({ selectedSkills = [], onSelect, onDeleteSelected, onUseExample }: CanvasAgentSkillPopoverProps) {
    const theme = canvasThemes[useThemeStore((state) => state.theme)];
    const token = useUserStore((state) => state.token);
    const systemSkills = useAgentSkillStore((state) => state.systemSkills);
    const userSkills = useAgentSkillStore((state) => state.userSkills);
    const isLoading = useAgentSkillStore((state) => state.isLoading);
    const loadSkills = useAgentSkillStore((state) => state.loadSkills);
    const importSkill = useAgentSkillStore((state) => state.importSkill);
    const updateSkill = useAgentSkillStore((state) => state.updateSkill);
    const deleteSkill = useAgentSkillStore((state) => state.deleteSkill);
    const { message, modal } = App.useApp();
    const [form] = Form.useForm<Pick<AgentSkill, "name" | "description" | "coverUrl" | "coverStorageKey" | "content">>();
    const fileInputRef = useRef<HTMLInputElement>(null);
    const [open, setOpen] = useState(false);
    const [tab, setTab] = useState<"system" | "user">("system");
    const [query, setQuery] = useState("");
    const [task, setTask] = useState<SkillTask | null>(null);
    const [detailKey, setDetailKey] = useState<string | null>(null);
    const [editingSkill, setEditingSkill] = useState<AgentSkill | null>(null);
    const [isSaving, setIsSaving] = useState(false);
    const editingCoverUrl = Form.useWatch("coverUrl", form);
    const editingCoverStorageKey = Form.useWatch("coverStorageKey", form);

    useEffect(() => {
        if (open) void loadSkills().catch((error) => message.error(error instanceof Error ? error.message : "Skill 加载失败"));
    }, [loadSkills, message, open, token]);

    // 系统 Skill 和个人 Skill 可以同 ID，选择状态必须同时匹配来源。
    const isSelected = (skill: Pick<AgentSkill, "id" | "source">) => selectedSkills.some((selected) => selected.id === skill.id && selected.source === skill.source);
    const sourceSkills = tab === "system" ? systemSkills : userSkills;
    const skills = useMemo(() => sourceSkills.filter((skill) => matchesSkillSearch(skill, query)
        && (!task || getSkillGuide(skill).task === task)), [query, sourceSkills, task]);
    const detailSkill = [...systemSkills, ...userSkills].find((skill) => `${skill.source}:${skill.id}` === detailKey);
    const guide = detailSkill ? getSkillGuide(detailSkill) : null;
    const taskName = SKILL_TASKS.find((item) => item.id === task)?.name;
    const showTasks = tab === "system" && !query.trim() && !task;

    const selectSkill = (skill: AgentSkill, example?: string) => {
        if (!isSelected(skill) && selectedSkills.length >= MAX_CANVAS_AGENT_SKILLS) {
            message.warning(`最多选择 ${MAX_CANVAS_AGENT_SKILLS} 个 Skill，请先移除不需要的技能`);
            return;
        }
        if (!isSelected(skill)) onSelect({ id: skill.id, name: skill.name, source: skill.source });
        if (example) onUseExample?.(example);
        setOpen(false);
    };

    const removeSkill = (skill: AgentSkill) => {
        modal.confirm({
            title: `删除「${skill.name}」？`,
            content: "删除后无法恢复，已发送的历史消息不会被删除。",
            okText: "删除",
            okButtonProps: { danger: true },
            cancelText: "取消",
            onOk: async () => {
                await deleteSkill(skill.id);
                if (selectedSkills?.some((selected) => selected.id === skill.id && selected.source === skill.source)) onDeleteSelected(skill.id, skill.source);
                message.success("Skill 已删除");
            },
        });
    };

    const editSkill = (skill: AgentSkill) => {
        form.setFieldsValue({ name: skill.name, description: skill.description, coverUrl: skill.coverUrl, coverStorageKey: skill.coverStorageKey, content: skill.content });
        setEditingSkill(skill);
        setOpen(false);
    };

    const saveEditingSkill = async () => {
        if (!editingSkill) return;
        setIsSaving(true);
        try {
            const saved = await updateSkill(editingSkill.id, await form.validateFields());
            if (selectedSkills?.some((selected) => selected.id === saved.id && selected.source === saved.source)) onSelect({ id: saved.id, name: saved.name, source: saved.source });
            setEditingSkill(null);
            message.success("Skill 已保存");
        } catch (error) {
            if (error instanceof Error) message.error(error.message);
        } finally {
            setIsSaving(false);
        }
    };

    const content = (
        <div className="thin-scrollbar max-h-[calc(100dvh-64px)] w-[520px] max-w-[calc(100vw-40px)] overflow-y-auto" style={{ color: theme.node.text }} onPointerDown={(event) => event.stopPropagation()}>
            <div className="mb-3 flex items-start justify-between gap-3">
                <div>
                    <div className="text-sm font-semibold">创作技能 <span className="ml-1 text-xs font-normal" style={{ color: theme.node.muted }}>Skill</span></div>
                    <p className="mb-0 mt-1 text-xs leading-5" style={{ color: theme.node.muted }}>按当前任务选技能，发送消息时 Agent 会按所选方法处理。</p>
                </div>
                <Button type="text" size="small" icon={<X className="size-4" />} aria-label="关闭创作技能" onClick={() => setOpen(false)} />
            </div>
            <div className="mb-3 flex flex-wrap items-center gap-2">
                <div className="flex shrink-0 rounded-lg p-0.5" style={{ background: theme.node.fill }} role="group" aria-label="技能来源">
                    {([['system', '通用技能'], ['user', '我的技能']] as const).map(([value, label]) => <button key={value} type="button" aria-pressed={tab === value} className="rounded-md px-3 py-1.5 text-xs transition" style={tab === value ? { background: theme.toolbar.activeBg, color: theme.toolbar.activeText } : { color: theme.node.muted }} onClick={() => { setTab(value); setTask(null); setDetailKey(null); }}>{label}</button>)}
                </div>
                <Input className="!min-w-[140px] !flex-1" allowClear size="small" prefix={<Search className="size-3.5 opacity-55" />} aria-label="搜索技能或想做的事" placeholder="搜想做的事，如：改对白、运镜、商品" value={query} onChange={(event) => { setQuery(event.target.value); setTask(null); setDetailKey(null); }} />
            </div>
            {selectedSkills.length ? <div className="mb-3 flex flex-wrap items-center gap-1.5 text-xs">
                <span style={{ color: theme.node.muted }}>已选 {selectedSkills.length}/{MAX_CANVAS_AGENT_SKILLS}</span>
                {selectedSkills.map((skill) => <span key={`${skill.source}:${skill.id}`} className="inline-flex max-w-full items-center gap-1 rounded-md px-2 py-1" style={{ background: theme.toolbar.activeBg, color: theme.toolbar.activeText }}>
                    <button type="button" className="min-w-0 truncate text-left" title={`查看 ${skill.name}`} onClick={() => { setDetailKey(`${skill.source}:${skill.id}`); }}>{skill.name}</button>
                    <button type="button" className="shrink-0 rounded p-0.5 hover:opacity-60" aria-label={`移除 ${skill.name}`} onClick={() => onDeleteSelected(skill.id, skill.source)}><X className="size-3" /></button>
                </span>)}
            </div> : null}
            {detailSkill && guide ? <>
                <button type="button" className="mb-3 inline-flex items-center gap-1 text-xs" style={{ color: theme.node.muted }} onClick={() => setDetailKey(null)}><ArrowLeft className="size-3.5" />返回{taskName || "技能选择"}</button>
                <div className="thin-scrollbar max-h-[min(360px,43dvh)] overflow-y-auto pr-1">
                    <div className="flex items-start gap-3">
                        <AgentSkillCover name={detailSkill.name} coverUrl={detailSkill.coverUrl} coverStorageKey={detailSkill.coverStorageKey} size={40} borderColor={theme.node.stroke} background={theme.node.fill} />
                        <div className="min-w-0"><h3 className="m-0 text-base font-semibold leading-6">{detailSkill.name}</h3><p className="mb-0 mt-1 text-xs leading-5" style={{ color: theme.node.muted }}>{guide.goal}</p></div>
                    </div>
                    <dl className="mb-0 mt-4 grid gap-3 text-xs leading-5">
                        <div><dt className="font-medium">准备什么</dt><dd className="m-0 mt-1" style={{ color: theme.node.muted }}>{guide.input}</dd></div>
                        <div><dt className="font-medium">会得到什么</dt><dd className="m-0 mt-1" style={{ color: theme.node.muted }}>{guide.output}</dd></div>
                        <div><dt className="font-medium">是否会生成媒体</dt><dd className="m-0 mt-1" style={{ color: theme.node.muted }}>{guide.textOnly === true ? "这个技能以文字交付为主，不自动生成图片、音频或视频。" : guide.textOnly === false ? "可进入媒体制作；是否提交取决于你发送的指令、技能步骤和自动生成设置。" : "请查看技能原文确认能力与执行步骤；仅选择技能不会开始生成。"}</dd></div>
                        <div><dt className="font-medium">可以这样说</dt><dd className="m-0 mt-1 whitespace-pre-wrap rounded-lg p-3" style={{ background: theme.node.fill }}>{guide.example}</dd></div>
                    </dl>
                    <details className="mt-4 text-xs leading-5"><summary className="cursor-pointer" style={{ color: theme.node.muted }}>查看技能描述与原文</summary>
                        <p className="my-2">{detailSkill.description || "暂无描述"}</p><pre className="whitespace-pre-wrap break-words rounded-lg p-3 font-sans" style={{ background: theme.node.fill }}>{detailSkill.content}</pre>
                    </details>
                    {detailSkill.source === "user" ? <div className="mt-2 flex gap-2"><Button size="small" icon={<Pencil className="size-3.5" />} onClick={() => editSkill(detailSkill)}>编辑</Button><Button size="small" danger icon={<Trash2 className="size-3.5" />} onClick={() => removeSkill(detailSkill)}>删除</Button></div> : null}
                </div>
                <div className="mt-4 flex flex-wrap justify-end gap-2 border-t pt-3" style={{ borderColor: theme.node.stroke }}>
                    <Button size="small" onClick={() => selectSkill(detailSkill)}>{isSelected(detailSkill) ? "已选用，返回对话" : "选用技能"}</Button>
                    {onUseExample ? <Button size="small" type="primary" onClick={() => selectSkill(detailSkill, guide.example)}>选用并填入示例</Button> : null}
                </div>
                <p className="mb-0 mt-2 text-xs leading-5" style={{ color: theme.node.muted }}>示例只填入输入框，不会自动发送或生成。发送前可引用素材并修改要求。</p>
            </> : <>
            {task || query.trim() ? <div className="mb-2 flex items-center justify-between gap-2 text-xs"><button type="button" className="inline-flex items-center gap-1" onClick={() => { setTask(null); setQuery(""); }}><ArrowLeft className="size-3.5" />{query.trim() ? "搜索结果" : taskName}</button><span style={{ color: theme.node.muted }}>{skills.length} 项</span></div> : null}
            <div className="thin-scrollbar max-h-[min(350px,43dvh)] min-h-[180px] overflow-y-auto">
                <Spin spinning={isLoading}>
                    {showTasks ? <div className="space-y-1">{SKILL_TASKS.map((item) => {
                        const count = sourceSkills.filter((skill) => getSkillGuide(skill).task === item.id).length;
                        if (!count) return null;
                        return <button key={item.id} type="button" className="flex w-full items-center gap-3 rounded-lg px-3 py-3 text-left transition hover:bg-[var(--skill-hover-bg)] active:scale-[.99]" style={{ "--skill-hover-bg": theme.toolbar.itemHover } as CSSProperties} onClick={() => setTask(item.id)}>
                            <span className="min-w-0 flex-1"><span className="block text-sm font-medium">{item.name}</span><span className="mt-1 block text-xs leading-5" style={{ color: theme.node.muted }}>{item.description}</span></span><span className="text-xs" style={{ color: theme.node.muted }}>{count}</span><ChevronRight className="size-4 shrink-0" style={{ color: theme.node.muted }} />
                        </button>;
                    })}{!isLoading && !sourceSkills.length ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无通用技能" /> : null}</div> : skills.length ? skills.map((skill) => (
                        <div
                            key={skill.id}
                            className="group flex items-center gap-2 rounded-xl px-2 py-2 transition hover:bg-[var(--skill-hover-bg)]"
                            style={{ "--skill-hover-bg": theme.toolbar.itemHover } as CSSProperties}
                        >
                            <button type="button" className="flex min-w-0 flex-1 items-start gap-2 text-left" onClick={() => setDetailKey(`${skill.source}:${skill.id}`)}>
                                <AgentSkillCover name={skill.name} coverUrl={skill.coverUrl} coverStorageKey={skill.coverStorageKey} borderColor={theme.node.stroke} background={theme.node.fill} />
                                <span className="min-w-0 flex-1">
                                    <span className="flex items-start gap-2 text-sm font-medium"><span className="min-w-0 flex-1">{skill.name}</span>{isSelected(skill) ? <Check className="mt-0.5 size-4 shrink-0" style={{ color: theme.toolbar.activeText }} /> : <ChevronRight className="mt-0.5 size-4 shrink-0 opacity-50" />}</span>
                                    <span className="mt-1 block text-xs leading-5" style={{ color: theme.node.muted }}>{getSkillGuide(skill).goal}</span>
                                </span>
                            </button>
                            {tab === "user" ? (
                                <span className="flex shrink-0">
                                    <Button type="text" shape="circle" size="small" icon={<Pencil className="size-3.5" />} aria-label={`编辑 ${skill.name}`} onClick={() => editSkill(skill)} />
                                    <Button type="text" shape="circle" size="small" icon={<Trash2 className="size-3.5" />} aria-label={`删除 ${skill.name}`} onClick={() => removeSkill(skill)} />
                                </span>
                            ) : null}
                        </div>
                    )) : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={query.trim() ? "没有找到，可换个说法或按任务查找" : task ? "这个分类暂时没有技能" : "导入 Markdown 或文本创建自己的技能"} />}
                </Spin>
            </div>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t pt-3 text-xs" style={{ borderColor: theme.node.stroke, color: theme.node.muted }}>
                <span>先选当前阶段需要的技能，可组合使用。</span>
                {tab === "user" ? <Button size="small" icon={<FileUp className="size-3.5" />} onClick={() => fileInputRef.current?.click()}>导入技能</Button> : <button type="button" className="inline-flex items-center gap-1" onClick={() => { setTab("user"); setTask(null); setQuery(""); }}>我的技能<ArrowRight className="size-3" /></button>}
            </div>
            </>}
            <input
                ref={fileInputRef}
                type="file"
                accept=".md,.markdown,.txt,text/markdown,text/plain"
                hidden
                onChange={async (event) => {
                    const file = event.target.files?.[0];
                    event.target.value = "";
                    if (!file) return;
                    try {
                        const skill = await importSkill(file);
                        message.success("Skill 已导入");
                        setTab("user");
                        setTask(null);
                        setQuery("");
                        setDetailKey(`${skill.source}:${skill.id}`);
                    } catch (error) {
                        message.error(error instanceof Error ? error.message : "Skill 导入失败");
                    }
                }}
            />
        </div>
    );

    return (
        <>
            <Popover
                trigger="click"
                placement="topLeft"
                open={open}
                onOpenChange={(value) => { setOpen(value); if (value) setDetailKey(null); }}
                content={content}
                styles={{ container: { padding: 14, background: theme.node.panel, color: theme.node.text, border: `1px solid ${theme.node.stroke}`, borderRadius: 16 } }}
            >
                <Button type="text" className="!h-8 !shrink-0 !rounded-full !px-2" style={{ color: theme.node.text }} icon={<Wrench className="size-4" />} title="创作技能：按任务选择，查看用法与产出" aria-label="创作技能">技能</Button>
            </Popover>
            <Modal title="编辑 Skill" open={Boolean(editingSkill)} width={920} footer={null} destroyOnHidden onCancel={() => setEditingSkill(null)}>
                <Form form={form} layout="vertical" requiredMark={false}>
                    <Form.Item name="coverUrl" hidden><Input /></Form.Item>
                    <Form.Item name="coverStorageKey" hidden><Input /></Form.Item>
                    <div className="grid gap-5 md:grid-cols-[300px_minmax(0,1fr)]">
                        <div>
                            <Form.Item name="name" label="名称" rules={[{ required: true, message: "请输入 Skill 名称" }]}><Input /></Form.Item>
                            <Form.Item name="description" label="描述"><Input.TextArea rows={3} /></Form.Item>
                            <Form.Item label="封面图片">
                                <AgentSkillCoverEditor name={editingSkill?.name || "Skill"} coverUrl={editingCoverUrl} coverStorageKey={editingCoverStorageKey} borderColor={theme.node.stroke} background={theme.node.fill} onChange={(value) => form.setFieldsValue(value)} />
                            </Form.Item>
                            <div className="flex justify-end">
                                <Button type="primary" loading={isSaving} onClick={() => void saveEditingSkill()}>保存</Button>
                            </div>
                        </div>
                        <Form.Item name="content" label="Skill 内容" style={{ marginBottom: 16 }} rules={[{ required: true, message: "请输入 Skill 内容" }]}>
                            <Input.TextArea count={{ max: AGENT_SKILL_CONTENT_MAX_LENGTH, strategy: (value) => Array.from(value).length, show: ({ count, maxLength }) => `${count} / ${maxLength}`, exceedFormatter: (value, { max }) => Array.from(value).slice(0, max).join("") }} style={{ height: "min(480px, calc(100vh - 250px))", resize: "none" }} />
                        </Form.Item>
                    </div>
                </Form>
            </Modal>
        </>
    );
}
