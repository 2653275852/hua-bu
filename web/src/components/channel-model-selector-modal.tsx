"use client";

/**
 * 文件职责：维护渠道模型清单、显示别名、能力分类、语音能力与参数转译。
 */

import { ReloadOutlined } from "@ant-design/icons";
import { App, Button, Checkbox, Flex, Input, Modal, Segmented, Select, Space, Tabs, Typography } from "antd";
import dynamic from "next/dynamic";
import { useMemo, useState } from "react";
import type { WorkflowEntry } from "@/lib/workflow-channel";
import { useAutoDLWorkflowNames } from "@/hooks/use-autodl-workflow";
import { modelMatchesCapability, type ModelCapabilities, type ModelCapability } from "@/stores/use-config-store";
import type { SpeechModels } from "@/lib/speech-model";
import { SpeechModelEditor } from "@/components/speech-model-editor";

type ModelSelectTabKey = "new" | "current";
const ChannelParameterTranslationEditor = dynamic(() => import("@/components/channel-parameter-translation-editor").then((module) => module.ChannelParameterTranslationEditor), { ssr: false });
const capabilityOptions: Array<{ label: string; value: ModelCapability }> = [
    { label: "生图", value: "image" },
    { label: "视频", value: "video" },
    { label: "文本", value: "text" },
    { label: "音频", value: "audio" },
];

type ChannelModelSelectorModalProps = {
    workflows?: WorkflowEntry[];
    onConfirmWorkflows?: (workflows: WorkflowEntry[]) => void;
    channel?: { name?: string; protocol?: string; baseUrl?: string; models?: string[]; modelCapabilities?: ModelCapabilities; modelImageInputs?: Record<string, boolean>; modelAliases?: Record<string, string>; speechModels?: SpeechModels };
    parameterTranslation?: string;
    models: string[];
    sourceModels?: string[];
    onCancel: () => void;
    onConfirm: (models: string[], modelCapabilities: ModelCapabilities, modelAliases: Record<string, string>, parameterTranslation: string, speechModels?: SpeechModels, modelImageInputs?: Record<string, boolean>) => void | Promise<void>;
    onFetchModels: () => Promise<string[] | undefined>;
    onModelsFetched?: (models: string[]) => void;
};

export function ChannelModelSelectorModal({ channel, parameterTranslation, models, sourceModels = [], onCancel, onConfirm, onFetchModels, onModelsFetched, workflows, onConfirmWorkflows }: ChannelModelSelectorModalProps) {
    const [workflowDraft, setWorkflowDraft] = useState(() => workflows || []);
    const { message } = App.useApp();
    const modelLabel = useAutoDLWorkflowNames(channel ? [channel] : []);
    const [source, setSource] = useState(() => uniqueModels(sourceModels));
    const [existing, setExisting] = useState(() => uniqueModels(models));
    const [selected, setSelected] = useState(() => uniqueModels(models));
    const [keyword, setKeyword] = useState("");
    const [newModel, setNewModel] = useState("");
    const [activeTab, setActiveTab] = useState<ModelSelectTabKey | "classification">("current");
    const [fetching, setFetching] = useState(false);
    const [saving, setSaving] = useState(false);
    const [speechModels, setSpeechModels] = useState<SpeechModels>(() => ({ ...channel?.speechModels }));
    const [speechModel, setSpeechModel] = useState('');
    const [translation, setTranslation] = useState<string>();
    const [isTranslationOpen, setIsTranslationOpen] = useState(false);
    const [modelCapabilities, setModelCapabilities] = useState<ModelCapabilities>(() => ({ ...channel?.modelCapabilities }));
    const [modelImageInputs, setModelImageInputs] = useState<Record<string, boolean>>(() => ({ ...channel?.modelImageInputs }));
    const [modelAliases, setModelAliases] = useState<Record<string, string>>(() => ({ ...channel?.modelAliases }));
    const isClassifying = activeTab === "classification";
    const groups = useMemo(() => buildModelGroups(source, existing), [source, existing]);
    const activeModels = useMemo(() => {
        const normalizedKeyword = keyword.trim().toLowerCase();
        return (activeTab === "classification" ? selected : groups[activeTab]).filter((model) => `${model} ${modelLabel(model, channel)}`.toLowerCase().includes(normalizedKeyword));
    }, [activeTab, channel, groups, keyword, modelLabel, selected]);
    const activeSelectedCount = activeModels.filter((model) => selected.includes(model)).length;

    const fetchModels = async () => {
        setActiveTab("new");
        setFetching(true);
        try {
            const fetchedModels = await onFetchModels();
            if (fetchedModels === undefined) return;
            onModelsFetched?.(fetchedModels);
            if (!fetchedModels.length) {
                message.warning("上游未返回模型列表，请手动输入模型名称");
                return;
            }
            const current = uniqueModels(selected);
            setExisting(current);
            setSource(uniqueModels(fetchedModels));
            setSelected(uniqueModels([...fetchedModels, ...current]));
            setKeyword("");
            setNewModel("");
            setActiveTab("new");
            message.success(`已获取 ${fetchedModels.length} 个模型，请选择后确认`);
        } catch (error) {
            message.error(error instanceof Error ? error.message : "读取模型失败");
        } finally {
            setFetching(false);
        }
    };

    const addModel = () => {
        const model = newModel.trim();
        if (!model) return;
        setExisting((current) => uniqueModels([...current, model]));
        setSelected((current) => uniqueModels([...current, model]));
        setNewModel("");
        setActiveTab("current");
    };

    const toggleModel = (model: string, checked: boolean) => {
        setSelected((current) => (checked ? uniqueModels([...current, model]) : current.filter((item) => item !== model)));
    };

    const selectActiveModels = () => setSelected((current) => uniqueModels([...current, ...activeModels]));
    const clearActiveModels = () => {
        const active = new Set(activeModels);
        setSelected((current) => current.filter((model) => !active.has(model)));
    };
    const confirm = async () => {
        setSaving(true);
        try {
            const selectedModels = uniqueModels(selected);
            const aliases = Object.fromEntries(selectedModels.map((model) => [model, modelAliases[model]?.trim()]).filter((entry): entry is [string, string] => Boolean(entry[1])));
            // Persist speech settings only for models that remain selected on this channel.
            await onConfirm(selectedModels, modelCapabilities, aliases, translation ?? parameterTranslation ?? "", Object.fromEntries(Object.entries(speechModels).filter(([name]) => selectedModels.includes(name))), Object.fromEntries(Object.entries(modelImageInputs).filter(([name]) => selectedModels.includes(name))));
        } catch (error) {
            message.error(error instanceof Error ? error.message : "保存渠道配置失败");
        } finally {
            setSaving(false);
        }
    };

    if (workflows) return (
        <Modal open title="模型管理" onCancel={onCancel} onOk={() => onConfirmWorkflows?.(workflowDraft)} okText="确认" width={720}>
            <Typography.Paragraph type="secondary">修改显示名称不影响实际调用、计费和工作流识别。确认后请保存渠道。</Typography.Paragraph>
            <Space orientation="vertical" className="w-full">
                {workflowDraft.map((entry, index) => (
                    <div key={`${entry.kind}:${entry.workflowId}`}>
                        <Typography.Text type="secondary">实际工作流 ID：{entry.workflowId}</Typography.Text>
                        <Input aria-label={`${entry.workflowId} 显示名称`} placeholder="显示名称（为空时显示工作流 ID）" value={entry.title} onChange={(event) => setWorkflowDraft((current) => current.map((item, i) => i === index ? { ...item, title: event.target.value } : item))} />
                    </div>
                ))}
                {!workflowDraft.length && <Typography.Text type="secondary">请先在渠道中接入工作流。</Typography.Text>}
            </Space>
        </Modal>
    );

    return (
        <>
            <Modal
                title={
                    <Space size={12}>
                        模型管理
                        <Typography.Text type="secondary">
                            已选择 {selected.length} / {uniqueModels([...source, ...existing]).length}
                        </Typography.Text>
                    </Space>
                }
                open
                width={960}
                onCancel={onCancel}
                footer={
                    <Space>
                        <Button onClick={onCancel}>取消</Button>
                        <Button type="primary" loading={saving} onClick={() => void confirm()}>
                            确定
                        </Button>
                    </Space>
                }
                destroyOnHidden
            >
                <Flex vertical gap={14}>
                    {isClassifying && <Typography.Text type="secondary">文本模型的“看图”是图片输入能力，与“生图”用途独立。新模型可选择“看图：支持”；显式关闭优先于名称识别。配置须与上游实际能力一致，确认后再保存渠道。</Typography.Text>}
                    <Flex gap={12} wrap>
                        <Input.Search placeholder="搜索模型" allowClear value={keyword} onChange={(event) => setKeyword(event.target.value)} style={{ flex: "1 1 260px" }} />
                        <Space.Compact style={{ flex: "1 1 320px" }}>
                            <Input value={newModel} placeholder={channel?.protocol === "autodl" ? "输入工作流 ID" : "输入模型名称"} onChange={(event) => setNewModel(event.target.value)} onPressEnter={addModel} />
                            <Button onClick={addModel}>增加模型</Button>
                            <Button icon={<ReloadOutlined />} loading={fetching} onClick={() => void fetchModels()}>
                                拉取模型列表
                            </Button>
                        </Space.Compact>
                    </Flex>
                    <Tabs
                        activeKey={activeTab}
                        styles={{ indicator: { display: isClassifying ? "none" : undefined } }}
                        onChange={(key) => setActiveTab(key as ModelSelectTabKey)}
                        items={[
                            { key: "new", label: `新获取的模型 (${groups.new.length})` },
                            { key: "current", label: `已有的模型 (${groups.current.length})` },
                        ]}
                    />
                    <Flex justify="space-between" align="center" gap={12} wrap>
                        <Typography.Text type="secondary">
                            当前列表已选择 {activeSelectedCount} / {activeModels.length}
                        </Typography.Text>
                        <Space size={8}>
                            <Button
                                size="small"
                                type={isClassifying ? "primary" : "default"}
                                disabled={!selected.length}
                                onClick={() => {
                                    setActiveTab("classification");
                                    setKeyword("");
                                }}
                            >
                                模型分类设置
                            </Button>
                            <Button size="small" disabled={parameterTranslation === undefined} onClick={() => setIsTranslationOpen(true)}>
                                自定传参转译
                            </Button>
                            <Button size="small" disabled={isClassifying || !activeModels.length || activeSelectedCount === activeModels.length} onClick={selectActiveModels}>
                                全选当前列表
                            </Button>
                            <Button size="small" disabled={isClassifying || !activeSelectedCount} onClick={clearActiveModels}>
                                取消当前列表
                            </Button>
                        </Space>
                    </Flex>
                    <div style={{ maxHeight: 420, overflowY: "auto", scrollbarGutter: "stable", borderTop: "1px solid var(--ant-color-border-secondary)", paddingTop: 12 }}>
                        {activeModels.length ? (
                            <div style={{ display: "grid", gridTemplateColumns: isClassifying ? "1fr" : "repeat(2, minmax(0, 1fr))", columnGap: 24, rowGap: 12, paddingRight: isClassifying ? 5 : 0 }}>
                                {activeModels.map((model) =>
                                    isClassifying ? (
                                        <Flex key={model} align="center" gap={16}>
                                            <div style={{ flex: 1, minWidth: 0 }}>
                                                <Input
                                                    value={modelAliases[model] || ""}
                                                    placeholder={channel?.models?.length === 1 ? "留空则使用渠道名称" : "用户显示名，留空则显示实际模型 ID"}
                                                    onChange={(event) => setModelAliases((current) => ({ ...current, [model]: event.target.value }))}
                                                />
                                                <Typography.Text type="secondary" code title={model} style={{ display: "block", marginTop: 4, wordBreak: "break-all" }}>
                                                    实际模型 ID：{model}
                                                </Typography.Text>
                                            </div>
                                            <Segmented
                                                size="small"
                                                options={capabilityOptions}
                                                value={capabilityOptions.find((option) => modelMatchesCapability(model, option.value, channel?.protocol, modelCapabilities))?.value ?? ""}
                                                onChange={(value) => setModelCapabilities((current) => ({ ...current, [model]: value as ModelCapability }))}
                                                style={{ flexShrink: 0 }}
                                            />
                                            {modelMatchesCapability(model, 'audio', channel?.protocol, modelCapabilities) && <Button size="small" onClick={() => setSpeechModel(model)}>音频能力</Button>}
                                            {modelMatchesCapability(model, "text", channel?.protocol, modelCapabilities) && (
                                                <Select
                                                    aria-label={`${model} 看图能力`}
                                                    style={{ width: 155, flexShrink: 0 }}
                                                    value={Object.hasOwn(modelImageInputs, model) ? modelImageInputs[model] ? "enabled" : "disabled" : "auto"}
                                                    options={[{ label: "看图：自动识别", value: "auto" }, { label: "看图：支持", value: "enabled" }, { label: "看图：不支持", value: "disabled" }]}
                                                    onChange={(value) => setModelImageInputs((current) => {
                                                        const next = { ...current };
                                                        if (value === "auto") delete next[model];
                                                        else next[model] = value === "enabled";
                                                        return next;
                                                    })}
                                                />
                                            )}
                                        </Flex>
                                    ) : (
                                        <Checkbox key={model} checked={selected.includes(model)} onChange={(event) => toggleModel(model, event.target.checked)}>
                                            <Typography.Text title={model} style={{ wordBreak: "break-all" }}>
                                                {modelLabel(model, channel)}
                                            </Typography.Text>
                                        </Checkbox>
                                    ),
                                )}
                            </div>
                        ) : (
                            <div style={{ padding: "48px 0", textAlign: "center" }}>
                                <Typography.Text type="secondary">没有匹配的模型</Typography.Text>
                            </div>
                        )}
                    </div>
                </Flex>
            </Modal>
            {speechModel && <SpeechModelEditor model={speechModel} value={speechModels[speechModel]} onClose={() => setSpeechModel('')} onSave={(value) => setSpeechModels((current) => { const next = { ...current }; if (value) next[speechModel] = value; else delete next[speechModel]; return next; })} />}
            {isTranslationOpen && (
                <ChannelParameterTranslationEditor name={channel?.name} baseUrl={channel?.baseUrl} models={selected} value={translation ?? parameterTranslation ?? ""} onSave={setTranslation} onClose={() => setIsTranslationOpen(false)} />
            )}
        </>
    );
}

function buildModelGroups(sourceModels: string[], existingModels: string[]): Record<ModelSelectTabKey, string[]> {
    const source = uniqueModels(sourceModels);
    const existing = uniqueModels(existingModels);
    const existingSet = new Set(existing);
    return { new: source.filter((model) => !existingSet.has(model)), current: existing };
}

function uniqueModels(models: string[]) {
    return Array.from(new Set(models.filter(Boolean)));
}
