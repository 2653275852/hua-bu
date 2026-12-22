"use client";

/**
 * 文件职责：维护公开模型/默认项、私有渠道与凭据、存储、SoulX、日志和 Bridge 节点池设置。
 */

import { CheckCircleOutlined, ClusterOutlined, DeleteOutlined, FormatPainterOutlined, LoadingOutlined, PlusOutlined, ReloadOutlined, SaveOutlined } from "@ant-design/icons";
import { json } from "@codemirror/lang-json";
import { App, Button, Card, Col, Drawer, Flex, Form, Input, InputNumber, Modal, Row, Segmented, Select, Space, Switch, Table, Tabs, Tag, Typography } from "antd";
import dynamic from "next/dynamic";
import { useEffect, useMemo, useState } from "react";
import { EditorView } from "@uiw/react-codemirror";

import { ChannelModelSelectorModal } from "@/components/channel-model-selector-modal";
import type { WorkflowChannelSettings } from "@/components/workflow/workflow-channel-pane";
import { useAutoDLWorkflowNames } from "@/hooks/use-autodl-workflow";
import { isWorkflowProtocol, modelChannelApiKeyUrls, modelChannelDefaultBaseUrls, modelChannelProtocolOptions } from "@/lib/model-channel";
import { startTokenDanceOAuth } from "@/lib/tokendance-oauth";
import type { SpeechModels } from "@/lib/speech-model";
import { fetchAdminSettings, fetchChannelModels, measureAdminStorageProvider, saveAdminSettings, testChannelModel, type AdminModelChannel, type AdminModelCost, type AdminSettings, type AdminStorageProvider } from "@/services/api/admin";
import { clearStorageConfigCache as clearMediaStorageConfigCache } from "@/services/file-storage";
import { clearStorageConfigCache as clearImageStorageConfigCache } from "@/services/image-storage";
import { useUserStore } from "@/stores/use-user-store";
import { filterChannelModelsByCapability, type ModelCapabilities } from "@/stores/use-config-store";
import { listComfyBridges, type ComfyBridgeSummary } from "@/services/api/comfy-bridge";
import { useConfigStore } from "@/stores/use-config-store";
import { ComfyWorkerModal } from "./components/comfy-worker-modal";

const CodeMirror = dynamic(() => import("@uiw/react-codemirror"), { ssr: false });
const WorkflowChannelPane = dynamic(() => import("@/components/workflow/workflow-channel-pane").then((module) => module.WorkflowChannelPane), { ssr: false });
const jsonEditorTheme = EditorView.theme({
    "&": { backgroundColor: "var(--ant-color-bg-container)", color: "var(--ant-color-text)" },
    ".cm-content": { caretColor: "var(--ant-color-text)", padding: "12px 0" },
    ".cm-line": { padding: "0 18px" },
    ".cm-gutters": { backgroundColor: "var(--ant-color-fill-quaternary)", borderRight: "1px solid var(--ant-color-border)", color: "var(--ant-color-text-tertiary)" },
    ".cm-activeLine": { backgroundColor: "var(--ant-color-fill-quaternary)" },
    ".cm-activeLineGutter": { backgroundColor: "var(--ant-color-fill-quaternary)", color: "var(--ant-color-text)" },
    ".cm-cursor": { borderLeftColor: "var(--ant-color-text)" },
    ".cm-selectionBackground, &.cm-focused .cm-selectionBackground": { backgroundColor: "var(--ant-control-item-bg-active)" },
    ".cm-foldPlaceholder": { backgroundColor: "var(--ant-color-fill-quaternary)", border: "1px solid var(--ant-color-border)", color: "var(--ant-color-text-tertiary)" },
    "&.cm-focused": { outline: "none" },
});

const emptySettings: AdminSettings = {
    public: {
        modelChannel: {
            availableModels: [],
            availableWorkflows: [],
            modelCosts: [],
            channels: [],
            defaultModel: "",
            defaultImageModel: "",
            defaultVideoModel: "",
            defaultVideoWorkflow: "",
            defaultTextModel: "",
            defaultAudioModel: "",
            systemPrompt: "",
            systemPrompts: { image: "", video: "", text: "", workflow: "", workflowAgent: "" },
            allowCustomChannel: true,
            allowUserRemoteChannel: false,
        },
        auth: { allowRegister: true, linuxDo: { enabled: false } },
        storage: { mode: "local_indexeddb", allowUserProvider: false },
    },
    private: {
        channels: [],
        soulxSinger: {
            enabled: true,
            baseUrl: "http://127.0.0.1:7406",
            timeoutSeconds: 3600,
            concurrency: 1,
            mixSourceAccompaniment: true,
        },
        promptSync: { enabled: false, cron: "0 0 * * *" },
        aiLog: { localDirectReportEnabled: false, cleanup: { enabled: false, retentionDays: 14, cron: "0 3 * * *" } },
        auth: { linuxDo: { clientId: "", clientSecret: "" } },
        storage: {
            mode: "local_indexeddb",
            allowUserProvider: false,
            allowUserGlobalProvider: true,
            autoSyncAllAssets: false,
            providers: [],
            roundRobinCursor: 0,
            capacityCheck: { enabled: false, cron: "0 */6 * * *" },
            capacityLimitBytes: 9 * 1024 * 1024 * 1024,
        },
    },
};
const emptyChannel: AdminModelChannel = { id: "", protocol: "openai", name: "", baseUrl: modelChannelDefaultBaseUrls.openai, apiKey: "", models: [], weight: 1, timeout: 600, contextWindow: undefined, concurrency: 2, enabled: true, remark: "" };
const emptyS3StorageProvider: AdminStorageProvider = {
    id: "",
    name: "",
    type: "s3",
    endpoint: "",
    region: "auto",
    bucket: "",
    accessKeyId: "",
    secretAccessKey: "",
    publicBaseUrl: "",
    pathPrefix: "canvas",
    acl: "",
    username: "",
    password: "",
    weight: 1,
    enabled: true,
    ownerUserId: "",
    capacityBytes: 0,
    capacityCheckedAt: "",
    capacityExceeded: false,
};
const emptyWebDAVStorageProvider: AdminStorageProvider = { ...emptyS3StorageProvider, name: "", type: "webdav", region: "" };

type SettingsTabKey = "public" | "private";
type EditorMode = "visual" | "json";
type PrivateSectionKey = "channels" | "soulx" | "auth" | "storage" | "logs";

export default function AdminSettingsPage() {
    const token = useUserStore((state) => state.token);
    const { message } = App.useApp();
    const [form] = Form.useForm<AdminSettings>();
    const [activeTab, setActiveTab] = useState<SettingsTabKey>("public");
    const [privateSection, setPrivateSection] = useState<PrivateSectionKey>("channels");
    const [editorMode, setEditorMode] = useState<Record<SettingsTabKey, EditorMode>>({ public: "visual", private: "visual" });
    const [jsonText, setJsonText] = useState<Record<SettingsTabKey, string>>({ public: "", private: "" });
    const [channels, setChannels] = useState<AdminModelChannel[]>([]);
    const [channelForm] = Form.useForm<AdminModelChannel>();
    const [concurrencyIndex, setConcurrencyIndex] = useState<number | null>(null);
    const [concurrencySaving, setConcurrencySaving] = useState(false);
    const [concurrencyForm] = Form.useForm<Pick<AdminModelChannel, "concurrency" | "modelConcurrency">>();
    const concurrencyChannel = concurrencyIndex === null ? null : channels[concurrencyIndex];
    const concurrencyModels = concurrencyChannel
        ? isWorkflowProtocol(concurrencyChannel.protocol)
            ? (concurrencyChannel.workflows || []).map((entry) => ({ id: (entry.kind || "workflow") + ":" + entry.workflowId, name: entry.title || entry.workflowId }))
            : (concurrencyChannel.models || []).filter((id) => !filterChannelModelsByCapability([concurrencyChannel], "text").includes(id)).map((id) => ({ id, name: concurrencyChannel.modelAliases?.[id] || id }))
        : [];
    const openConcurrency = (index: number) => {
        concurrencyForm.resetFields();
        concurrencyForm.setFieldsValue({ concurrency: channels[index].concurrency || 2, modelConcurrency: { ...channels[index].modelConcurrency } });
        setConcurrencyIndex(index);
    };
    const saveConcurrency = async () => {
        if (concurrencyIndex === null) return;
        const values = await concurrencyForm.validateFields();
        setConcurrencySaving(true);
        try {
            const next = [...channels];
            next[concurrencyIndex] = { ...next[concurrencyIndex], ...values, modelConcurrency: { ...next[concurrencyIndex].modelConcurrency, ...values.modelConcurrency } };
            await persistChannels(next);
            setConcurrencyIndex(null);
        } finally {
            setConcurrencySaving(false);
        }
    };
    const [editingChannelIndex, setEditingChannelIndex] = useState<number | null>(null);
    const [isChannelDrawerOpen, setIsChannelDrawerOpen] = useState(false);
    const [workflowChannelDraft, setWorkflowChannelDraft] = useState<AdminModelChannel>(emptyChannel);
    const [testChannelIndex, setTestChannelIndex] = useState<number | null>(null);
    const [testKeyword, setTestKeyword] = useState("");
    const [selectedTestModels, setSelectedTestModels] = useState<string[]>([]);
    const [testingModels, setTestingModels] = useState<string[]>([]);
    const [testResults, setTestResults] = useState<Record<string, { status: "success" | "error"; duration?: string; message: string }>>({});
    const [isModelSelectorOpen, setIsModelSelectorOpen] = useState(false);
    const [isLoading, setIsLoading] = useState(false);
    const [isSaving, setIsSaving] = useState(false);
    const [measuringProviderIndex, setMeasuringProviderIndex] = useState<number | null>(null);
    const [modelCosts, setModelCosts] = useState<AdminModelCost[]>([]);
    const [knownModels, setKnownModels] = useState<string[]>([]);
    const [workerModalOpen, setWorkerModalOpen] = useState(false);
    const [comfyBridges, setComfyBridges] = useState<ComfyBridgeSummary[]>([]);
    const comfyNodeSummary = useMemo(() => {
        const enabled = comfyBridges.filter((bridge) => bridge.enabled);
        const configured = enabled.reduce((count, bridge) => count + (bridge.workers || []).filter((worker) => worker.enabled).length, 0);
        const online = enabled.reduce((count, bridge) => count + (bridge.capabilities?.workers || []).filter((worker) => worker.enabled && worker.online).length, 0);
        return { configured, online };
    }, [comfyBridges]);
    const publicModels = Form.useWatch(["public", "modelChannel", "availableModels"], form) || [];
    const publicWorkflows = Form.useWatch(["public", "modelChannel", "availableWorkflows"], form) || [];
    const defaultVideoModel = Form.useWatch(["public", "modelChannel", "defaultVideoModel"], form) || "";
    const defaultVideoWorkflow = Form.useWatch(["public", "modelChannel", "defaultVideoWorkflow"], form) || "";
    const storageProviders = Form.useWatch(["private", "storage", "providers"], form) || [];
    const channelProtocol = Form.useWatch("protocol", channelForm);
    const channelBaseUrl = Form.useWatch("baseUrl", channelForm);
    const modelLabel = useAutoDLWorkflowNames([...channels, { protocol: channelProtocol, baseUrl: channelBaseUrl }]);
    const publicModelLabel = (model: string) =>
        modelLabel(
            model,
            channels.find((channel) => channel.models.includes(model)),
        );
    const channelApiKeyUrl = channelProtocol ? modelChannelApiKeyUrls[channelProtocol] : undefined;
    const channelModels = useMemo(() => collectChannelModels(channels), [channels]);
    const enabledModelChannels = useMemo(() => channels.filter((channel) => channel.enabled && !isWorkflowProtocol(channel.protocol)), [channels]);
    const publicTextModels = useMemo(() => filterChannelModelsByCapability(enabledModelChannels, "text", publicModels), [enabledModelChannels, publicModels]);
    const publicImageModels = useMemo(() => filterChannelModelsByCapability(enabledModelChannels, "image", publicModels), [enabledModelChannels, publicModels]);
    const publicVideoModels = useMemo(() => filterChannelModelsByCapability(enabledModelChannels, "video", publicModels), [enabledModelChannels, publicModels]);
    const publicAudioModels = useMemo(() => filterChannelModelsByCapability(enabledModelChannels, "audio", publicModels), [enabledModelChannels, publicModels]);
    const channelWorkflows = useMemo(() => collectChannelWorkflows(channels), [channels]);
    const publicVideoOptions = useMemo(
        () => [...publicVideoModels.map((item) => ({ label: publicModelLabel(item), value: "model:" + item })), ...channelWorkflows.filter((item) => publicWorkflows.includes(item.value)).map((item) => ({ ...item, value: "workflow:" + item.value }))],
        [channelWorkflows, publicVideoModels, publicWorkflows],
    );
    const channelTableData = useMemo(() => channels.map((channel, index) => ({ ...channel, _index: index, _rowKey: `${index}-${channel.name}-${channel.baseUrl}` })), [channels]);
    const activeMode = editorMode[activeTab];
    const activeJsonText = jsonText[activeTab];
    const jsonError = activeMode === "json" ? getJsonError(activeJsonText) : "";

    const loadSettings = async () => {
        if (!token) return;
        setIsLoading(true);
        try {
            const [data, bridges] = await Promise.all([fetchAdminSettings(token).then(normalizeSettings), listComfyBridges(token, true)]);
            form.setFieldsValue(data);
            setChannels(data.private.channels);
            setModelCosts(data.public.modelChannel.modelCosts);
            setKnownModels(collectKnownModels(data));
            setComfyBridges(bridges);
            setJsonText({
                public: JSON.stringify(data.public, null, 2),
                private: JSON.stringify(data.private, null, 2),
            });
        } catch (error) {
            message.error(error instanceof Error ? error.message : "读取设置失败");
        } finally {
            setIsLoading(false);
        }
    };

    useEffect(() => {
        void loadSettings();
    }, [token]);

    useEffect(() => {
        if (!token) return;
        const url = new URL(window.location.href);
        const flow = url.searchParams.get("tokendance_oauth");
        const storageKey = flow ? `tokendance:oauth-result:${flow}` : "";
        const raw = storageKey ? sessionStorage.getItem(storageKey) : null;
        if (!raw) return;

        try {
            const result = JSON.parse(raw) as {
                key?: string;
                draft?: Partial<AdminModelChannel>;
                editingChannelIndex?: number | null;
            };
            if (!result.key || !result.draft) throw new Error("TokenDance 授权结果不完整");

            const channel = normalizeChannel({ ...result.draft, apiKey: result.key });
            setActiveTab("private");
            setEditingChannelIndex(typeof result.editingChannelIndex === "number" ? result.editingChannelIndex : null);
            channelForm.setFieldsValue(channel);
            setWorkflowChannelDraft(channel);
            setIsChannelDrawerOpen(true);
            rememberModels(channel.models);
            message.success("TokenDance 登录成功，API Key 已填入");
        } catch (error) {
            message.error(error instanceof Error ? error.message : "TokenDance 授权结果读取失败");
        } finally {
            sessionStorage.removeItem(storageKey);
            url.searchParams.delete("tokendance_oauth");
            window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
        }
    }, [channelForm, message, token]);

    const changeTab = (nextTab: SettingsTabKey) => {
        setActiveTab(nextTab);
    };

    const saveSettings = async () => {
        if (!token) return;
        const values = await collectSettings(form, editorMode, jsonText, message);
        if (!values) {
            return;
        }
        setIsSaving(true);
        try {
            const saved = normalizeSettings(await saveAdminSettings(token, values));
            clearImageStorageConfigCache();
            clearMediaStorageConfigCache();
            // 服务端不会回传密钥明文；把本次仍在表单中的密钥合回响应，避免保存后输入框变空。
            const merged = mergeChannelApiKeys(values.private.channels, saved);
            form.setFieldsValue(merged);
            setChannels(merged.private.channels);
            setModelCosts(merged.public.modelChannel.modelCosts);
            rememberKnownModels(merged);
            setJsonText({
                public: JSON.stringify(merged.public, null, 2),
                private: JSON.stringify(merged.private, null, 2),
            });
            message.success("已保存");
        } catch (error) {
            message.error(error instanceof Error ? error.message : "保存失败");
        } finally {
            setIsSaving(false);
        }
    };

    const toggleMode = (tab: SettingsTabKey, nextMode: EditorMode) => {
        if (nextMode === "json") {
            setJsonText((current) => ({
                ...current,
                [tab]: JSON.stringify(tab === "public" ? normalizePublicSetting(form.getFieldValue(["public"]) as Partial<AdminSettings["public"]>) : normalizePrivateSetting(form.getFieldValue(["private"]) as Partial<AdminSettings["private"]>), null, 2),
            }));
            setEditorMode((current) => ({ ...current, [tab]: nextMode }));
            return;
        }
        const parsed = parseTabJson(tab, jsonText[tab]);
        if (!parsed) {
            message.error("JSON 格式不正确");
            return;
        }
        form.setFieldsValue({ [tab]: parsed } as Partial<AdminSettings>);
        if (tab === "private") setChannels((parsed as AdminSettings["private"]).channels);
        if (tab === "public") setModelCosts((parsed as AdminSettings["public"]).modelChannel.modelCosts);
        rememberKnownModels({ ...normalizeSettings(form.getFieldsValue(true) as AdminSettings), [tab]: parsed });
        setEditorMode((current) => ({ ...current, [tab]: nextMode }));
    };

    const formatJson = (tab: SettingsTabKey) => {
        const parsed = parseTabJson(tab, jsonText[tab]);
        if (!parsed) {
            message.error("JSON 格式不正确");
            return;
        }
        if (tab === "public") setModelCosts((parsed as AdminSettings["public"]).modelChannel.modelCosts);
        setJsonText((current) => ({
            ...current,
            [tab]: JSON.stringify(parsed, null, 2),
        }));
    };

    const openChannelDrawer = (index: number | null) => {
        setEditingChannelIndex(index);
        setIsChannelDrawerOpen(true);
        const channel = index === null ? emptyChannel : normalizeChannel(channels[index]);
        channelForm.setFieldsValue(channel);
        setWorkflowChannelDraft(channel);
        rememberModels(channel.models);
    };

    const closeChannelDrawer = () => {
        setIsChannelDrawerOpen(false);
        setEditingChannelIndex(null);
        channelForm.resetFields();
    };

    const loginTokenDance = () => {
        void startTokenDanceOAuth({
            target: "admin",
            draft: channelForm.getFieldsValue(true) as unknown as Record<string, unknown>,
            editingChannelIndex,
        }).catch((error) => message.error(error instanceof Error ? error.message : "TokenDance 登录失败"));
    };

    const saveChannel = async () => {
        const values = await channelForm.validateFields();
        const channel = normalizeChannel(
            isWorkflowProtocol(values.protocol)
                ? { ...workflowChannelDraft, ...channelForm.getFieldsValue(true), ...values }
                : {
                      ...values,
                      modelConcurrency: channelForm.getFieldValue("modelConcurrency"),
                      speechModels: channelForm.getFieldValue("speechModels"),
                      modelCapabilities: channelForm.getFieldValue("modelCapabilities"),
                      modelImageInputs: channelForm.getFieldValue("modelImageInputs"),
                      modelAliases: channelForm.getFieldValue("modelAliases"),
                      parameterTranslation: channelForm.getFieldValue("parameterTranslation"),
                  },
        );
        if (channel.protocol === "runninghub" && (!channel.baseUrl.trim() || (!channel.apiKey.trim() && editingChannelIndex === null))) {
            message.error("请填写 RunningHub Base URL 和积分 API Key");
            return;
        }
        rememberModels(channel.models);
        const nextChannels = [...channels];
        if (editingChannelIndex === null) nextChannels.push(channel);
        else nextChannels[editingChannelIndex] = channel;
        const newlyPublicTextModels = channel.enabled && !isWorkflowProtocol(channel.protocol) ? filterChannelModelsByCapability([channel], "text") : [];
        await persistChannels(nextChannels, newlyPublicTextModels);
        closeChannelDrawer();
    };

    const fetchChannelModelList = async () => {
        if (!token) return;
        const channel = channelForm.getFieldsValue();
        if (!channel?.baseUrl) {
            message.warning("请先填写接口地址");
            return;
        }
        if (editingChannelIndex === null && !channel?.apiKey) {
            message.warning("请先填写 API Key");
            return;
        }
        return fetchChannelModels(token, { index: editingChannelIndex ?? undefined, channel: normalizeChannel(channel) });
    };

    const openChannelModelSelector = () => setIsModelSelectorOpen(true);

    const closeChannelModelSelector = () => setIsModelSelectorOpen(false);

    const confirmChannelModelSelector = (models: string[], modelCapabilities: ModelCapabilities, modelAliases: Record<string, string>, parameterTranslation: string, speechModels?: SpeechModels, modelImageInputs?: Record<string, boolean>) => {
        channelForm.setFieldsValue({ models, modelCapabilities, modelImageInputs, modelAliases, parameterTranslation, speechModels });
        rememberModels(models);
        closeChannelModelSelector();
    };

    function rememberModels(models: string[]) {
        setKnownModels((current) => uniqueModels([...current, ...models]));
    }

    function rememberKnownModels(settings: AdminSettings) {
        rememberModels(collectKnownModels(settings));
    }

    const openTestDialog = (index: number) => {
        const channel = normalizeChannel(channels[index]);
        if (!channel.baseUrl || channel.models.length === 0) {
            message.warning("请先填写接口地址和至少一个模型");
            return;
        }
        setTestChannelIndex(index);
        setTestKeyword("");
        setSelectedTestModels([]);
        setTestingModels([]);
        setTestResults({});
    };

    const closeTestDialog = () => {
        setTestChannelIndex(null);
        setTestKeyword("");
        setSelectedTestModels([]);
        setTestingModels([]);
        setTestResults({});
    };

    const testModelOnline = async (model: string) => {
        if (testChannelIndex === null) return;
        if (!token) return;
        const channel = normalizeChannel(channels[testChannelIndex]);
        setTestingModels((current) => [...current, model]);
        try {
            const startedAt = performance.now();
            const result = await testChannelModel(token, { index: testChannelIndex, channel, model });
            setTestResults((current) => ({ ...current, [model]: { status: "success", duration: `${((performance.now() - startedAt) / 1000).toFixed(2)}s`, message: result } }));
        } catch (error) {
            setTestResults((current) => ({ ...current, [model]: { status: "error", message: error instanceof Error ? error.message : "测试失败" } }));
        } finally {
            setTestingModels((current) => current.filter((item) => item !== model));
        }
    };

    const batchTestModels = async () => {
        for (const model of selectedTestModels) {
            await testModelOnline(model);
        }
    };

    const testChannel = testChannelIndex === null ? null : normalizeChannel(channels[testChannelIndex]);
    const testModels = (testChannel?.models || []).filter((model) => `${model} ${modelLabel(model, testChannel)}`.toLowerCase().includes(testKeyword.trim().toLowerCase()));

    async function persistChannels(nextChannels: AdminModelChannel[], newlyPublicTextModels: string[] = []) {
        if (!token) throw new Error("请先登录");
        const values = normalizeSettings(form.getFieldsValue(true) as AdminSettings);
        const nextChannelModels = collectChannelModels(nextChannels);
        const nextChannelWorkflows = collectChannelWorkflows(nextChannels);
        // 新增文本模型可直接开放；其他能力仍由管理员显式选择，移除渠道时同时清理失效公开项。
        const nextSettings = normalizeSettings({
            ...values,
            public: {
                ...values.public,
                modelChannel: {
                    ...values.public.modelChannel,
                    availableModels: uniqueModels([...filterModels(values.public.modelChannel.availableModels, nextChannelModels), ...newlyPublicTextModels]),
                    availableWorkflows: filterModels(
                        values.public.modelChannel.availableWorkflows,
                        nextChannelWorkflows.map((item) => item.value),
                    ),
                },
            },
            private: { ...values.private, channels: nextChannels },
        });
        const saved = normalizeSettings(await saveAdminSettings(token, nextSettings));
        clearImageStorageConfigCache();
        clearMediaStorageConfigCache();
        const merged = mergeChannelApiKeys(nextChannels, saved);
        useConfigStore.setState({ publicSettings: saved.public });
        setChannels(merged.private.channels);
        setModelCosts(merged.public.modelChannel.modelCosts);
        rememberKnownModels(merged);
        form.setFieldsValue(merged);
        setJsonText({
            public: JSON.stringify(merged.public, null, 2),
            private: JSON.stringify(merged.private, null, 2),
        });
        message.success("已保存");
    }

    async function measureStorageProviderAt(index: number) {
        if (!token) return;
        const provider = normalizeStorageProvider(form.getFieldValue(["private", "storage", "providers", index]));
        // Existing secrets are intentionally redacted in the form and are merged by the API using the provider ID.
        const validationError = validateStorageProvider(provider, false, false);
        if (validationError) {
            message.warning(validationError);
            return;
        }
        setMeasuringProviderIndex(index);
        try {
            const result = await measureAdminStorageProvider(token, { index, provider });
            form.setFieldValue(["private", "storage", "providers", index, "capacityBytes"], result.bytes);
            form.setFieldValue(["private", "storage", "providers", index, "capacityCheckedAt"], result.checkedAt);
            form.setFieldValue(["private", "storage", "providers", index, "capacityExceeded"], result.overLimit);
            if (result.overLimit) form.setFieldValue(["private", "storage", "providers", index, "enabled"], false);
            message.success("连接成功，可以保存并使用了");
        } catch (error) {
            message.error(error instanceof Error ? error.message : "连接失败");
        } finally {
            setMeasuringProviderIndex(null);
        }
    }

    return (
        <main className="p-3 md:p-6">
            <Flex vertical gap={16}>
                <Card variant="borderless">
                    <Flex justify="space-between" align="center" gap={16} wrap>
                        <Tabs
                            activeKey={activeTab}
                            onChange={(key) => changeTab(key as SettingsTabKey)}
                            items={[
                                { key: "public", label: "用户模型与默认项" },
                                { key: "private", label: "API 渠道与密钥" },
                            ]}
                        />
                        <Space>
                            <Button type="primary" ghost icon={<ClusterOutlined />} disabled={isLoading || isSaving} onClick={() => setWorkerModalOpen(true)}>
                                管理 ComfyUI 节点
                                <Tag color={comfyNodeSummary.online === comfyNodeSummary.configured && comfyNodeSummary.configured > 0 ? "success" : comfyNodeSummary.online > 0 ? "warning" : "default"} className="!ml-1 !mr-0">
                                    {comfyNodeSummary.online}/{comfyNodeSummary.configured} 在线
                                </Tag>
                            </Button>
                            <Button icon={<ReloadOutlined />} loading={isLoading} onClick={() => void loadSettings()}>
                                刷新
                            </Button>
                            <Button type="primary" icon={<SaveOutlined />} loading={isSaving} onClick={() => void saveSettings()}>
                                保存设置
                            </Button>
                        </Space>
                    </Flex>
                </Card>

                <ComfyWorkerModal
                    open={workerModalOpen}
                    token={token || ""}
                    onClose={() => {
                        setWorkerModalOpen(false);
                        void loadSettings();
                    }}
                />

                <Card variant="borderless">
                    <Flex justify="space-between" align="center" gap={16} wrap style={{ marginBottom: 16 }}>
                        <Segmented
                            value={activeMode}
                            onChange={(value) => toggleMode(activeTab, value as EditorMode)}
                            options={[
                                { label: "可视化编辑", value: "visual" },
                                { label: "手动编辑 JSON", value: "json" },
                            ]}
                        />
                        {activeMode === "json" ? (
                            <Space>
                                {jsonError ? (
                                    <Tag color="error">{jsonError}</Tag>
                                ) : (
                                    <Tag color="success" icon={<CheckCircleOutlined />}>
                                        JSON 格式正确
                                    </Tag>
                                )}
                                <Button icon={<FormatPainterOutlined />} onClick={() => formatJson(activeTab)}>
                                    格式化
                                </Button>
                            </Space>
                        ) : (
                            <Typography.Text type="secondary">{activeTab === "public" ? "统一决定普通用户可使用的模型、工作流和默认项" : "仅管理员可配置官方 API 地址、密钥、模型列表和模型用途"}</Typography.Text>
                        )}
                    </Flex>

                    {activeTab === "public" ? (
                        activeMode === "visual" ? (
                            <Form form={form} layout="vertical" initialValues={emptySettings} requiredMark={false}>
                                <Row gutter={16}>
                                    <Col span={24}>
                                        <Form.Item name={["public", "modelChannel", "availableModels"]} label="开放给用户的模型" extra="新接入并启用的文本模型会自动开放；图片、视频和音频模型仍需在这里手动勾选">
                                            <Select mode="multiple" showSearch={{ optionFilterProp: ["label", "value"] }} placeholder="选择开放给普通用户的模型" options={channelModels.map((item) => ({ label: publicModelLabel(item), value: item }))} />
                                        </Form.Item>
                                        <Form.Item name={["public", "modelChannel", "availableWorkflows"]} label="开放给用户的部署版生视频模型" extra="这些选项底层由 ComfyUI 工作流执行，但用户侧统一作为生视频模型选择，不需要配置服务器或密钥">
                                            <Select mode="multiple" showSearch={{ optionFilterProp: ["label", "value"] }} placeholder="选择开放给普通用户的部署版生视频模型" options={channelWorkflows} />
                                        </Form.Item>
                                    </Col>
                                    <Col xs={24} md={5}>
                                        <Form.Item name={["public", "modelChannel", "defaultModel"]} label="默认通用 / Agent 模型">
                                            <Select showSearch={{ optionFilterProp: ["label", "value"] }} allowClear options={publicTextModels.map((item) => ({ label: publicModelLabel(item), value: item }))} />
                                        </Form.Item>
                                    </Col>
                                    <Col xs={24} md={5}>
                                        <Form.Item name={["public", "modelChannel", "defaultImageModel"]} label="默认图片模型">
                                            <Select showSearch={{ optionFilterProp: ["label", "value"] }} allowClear options={publicImageModels.map((item) => ({ label: publicModelLabel(item), value: item }))} />
                                        </Form.Item>
                                    </Col>
                                    <Col xs={24} md={5}>
                                        <Form.Item label="默认生视频模型">
                                            <Select
                                                showSearch={{ optionFilterProp: ["label", "value"] }}
                                                allowClear
                                                value={defaultVideoWorkflow ? "workflow:" + defaultVideoWorkflow : defaultVideoModel ? "model:" + defaultVideoModel : undefined}
                                                placeholder="选择 API 或部署版生视频模型"
                                                options={publicVideoOptions}
                                                onChange={(value) => setSelectedDefaultVideoOption(form, value)}
                                            />
                                        </Form.Item>
                                        <Form.Item name={["public", "modelChannel", "defaultVideoModel"]} hidden>
                                            <Input />
                                        </Form.Item>
                                        <Form.Item name={["public", "modelChannel", "defaultVideoWorkflow"]} hidden>
                                            <Input />
                                        </Form.Item>
                                    </Col>
                                    <Col xs={24} md={5}>
                                        <Form.Item name={["public", "modelChannel", "defaultTextModel"]} label="默认文本模型">
                                            <Select showSearch={{ optionFilterProp: ["label", "value"] }} allowClear options={publicTextModels.map((item) => ({ label: publicModelLabel(item), value: item }))} />
                                        </Form.Item>
                                    </Col>
                                    <Col xs={24} md={4}>
                                        <Form.Item name={["public", "modelChannel", "defaultAudioModel"]} label="默认声音模型">
                                            <Select showSearch={{ optionFilterProp: ["label", "value"] }} allowClear options={publicAudioModels.map((item) => ({ label: publicModelLabel(item), value: item }))} />
                                        </Form.Item>
                                    </Col>
                                    <Col span={24}>
                                        <Typography.Title level={5}>内置/系统提示词</Typography.Title>
                                        <Row gutter={16}>
                                            <Col xs={24} md={12}>
                                                <Form.Item name={["public", "modelChannel", "systemPrompts", "image"]} label="生图系统提示词">
                                                    <Input.TextArea rows={4} placeholder="会自动追加在生图提示词前，不在输入框中展示" />
                                                </Form.Item>
                                            </Col>
                                            <Col xs={24} md={12}>
                                                <Form.Item name={["public", "modelChannel", "systemPrompts", "video"]} label="视频系统提示词">
                                                    <Input.TextArea rows={4} placeholder="会自动追加在视频提示词前" />
                                                </Form.Item>
                                            </Col>
                                            <Col xs={24} md={12}>
                                                <Form.Item name={["public", "modelChannel", "systemPrompts", "text"]} label="文本/问答系统提示词">
                                                    <Input.TextArea rows={4} placeholder="用于画布问答、AI 文本等文本模型调用" />
                                                </Form.Item>
                                            </Col>
                                            <Col xs={24} md={12}>
                                                <Form.Item name={["public", "modelChannel", "systemPrompts", "workflow"]} label="工作流运行系统提示词">
                                                    <Input.TextArea rows={4} placeholder="用于工作流运行时补充统一创作要求" />
                                                </Form.Item>
                                            </Col>
                                            <Col xs={24}>
                                                <Form.Item name={["public", "modelChannel", "systemPrompts", "workflowAgent"]} label="工作流创建 Agent 系统提示词">
                                                    <Input.TextArea rows={6} placeholder="控制 AI 创建工作流的输出规范和默认参数" />
                                                </Form.Item>
                                            </Col>
                                        </Row>
                                        <Form.Item name={["public", "modelChannel", "systemPrompt"]} hidden>
                                            <Input />
                                        </Form.Item>
                                    </Col>
                                    <Col span={24}>
                                        <Form.Item
                                            name={["public", "modelChannel", "allowCustomChannel"]}
                                            label="允许用户自行接入模型"
                                            extra="建议关闭。关闭后普通用户不能填写 Base URL、API Key 或新增渠道，只能使用管理员开放的模型"
                                            valuePropName="checked"
                                        >
                                            <Switch />
                                        </Form.Item>
                                    </Col>
                                    <Col span={24}>
                                        <Form.Item name={["public", "modelChannel", "allowUserRemoteChannel"]} label="允许用户使用管理员渠道" extra="需要开启。普通用户通过后台代理直接使用管理员配置的官方 API，前端不会获得 API Key" valuePropName="checked">
                                            <Switch />
                                        </Form.Item>
                                    </Col>
                                    <Col span={24}>
                                        <Form.Item name={["public", "auth", "allowRegister"]} label="是否允许用户注册" extra="关闭后隐藏注册入口，注册接口也会拒绝新用户创建" valuePropName="checked">
                                            <Switch />
                                        </Form.Item>
                                    </Col>
                                    <Col span={24}>
                                        <Typography.Title level={5}>模型／工作流算力点</Typography.Title>
                                        <Table
                                            rowKey="model"
                                            pagination={false}
                                            size="small"
                                            dataSource={[
                                                ...publicModels.map((model) => ({
                                                    model,
                                                    label: publicModelLabel(model),
                                                    credits: modelCostCredits(modelCosts, model),
                                                    unit: publicVideoModels.includes(model) ? "点/秒" : publicImageModels.includes(model) ? "点/张" : "点/次",
                                                })),
                                                ...channels.flatMap((channel) =>
                                                    isWorkflowProtocol(channel.protocol)
                                                        ? (channel.workflows || [])
                                                              .filter((entry) => entry.enabled && publicWorkflows.includes(`workflow:system:${channel.id}:${entry.kind}:${entry.workflowId}`))
                                                              .map((entry) => {
                                                                  const model = `workflow:system:${channel.id}:${entry.kind}:${entry.workflowId}`;
                                                                  return {
                                                                      model,
                                                                      label: `${channel.name} · ${entry.title || entry.workflowId}（生视频模型）`,
                                                                      credits: modelCostCredits(modelCosts, model),
                                                                      unit: entry.capability === "video" ? "点/秒" : entry.capability === "image" ? "点/张" : "点/次",
                                                                  };
                                                              })
                                                        : [],
                                                ),
                                            ]}
                                            columns={[
                                                { title: "模型 / 工作流", dataIndex: "model", render: (_, item) => <span title={item.label}>{item.label}</span> },
                                                {
                                                    title: (
                                                        <span className="grid leading-tight">
                                                            <span>计费单价</span>
                                                            <span className="text-xs font-normal text-[var(--ant-color-text-secondary)]">图片按张，视频和生视频工作流按成片秒数</span>
                                                        </span>
                                                    ),
                                                    dataIndex: "credits",
                                                    width: 220,
                                                    render: (_, item) => (
                                                        <Space.Compact className="!w-full">
                                                            <InputNumber min={0} step={0.01} precision={2} className="!w-full" value={item.credits} onChange={(value) => setModelCost(form, setModelCosts, item.model, Number(value) || 0)} />
                                                            <span className="flex h-8 items-center rounded-r-md border border-l-0 border-stone-200 bg-stone-50 px-3 text-sm text-stone-500 dark:border-stone-700 dark:bg-stone-900 dark:text-stone-300">
                                                                {item.unit}
                                                            </span>
                                                        </Space.Compact>
                                                    ),
                                                },
                                            ]}
                                        />
                                    </Col>
                                </Row>
                            </Form>
                        ) : (
                            <div style={{ overflow: "hidden", border: "1px solid var(--ant-color-border)", borderRadius: 6 }}>
                                <CodeMirror
                                    value={activeJsonText}
                                    height="520px"
                                    extensions={[json(), jsonEditorTheme]}
                                    basicSetup={{ foldGutter: true, lineNumbers: true, highlightActiveLine: true, highlightActiveLineGutter: true }}
                                    theme="none"
                                    onChange={(value) => setJsonText((current) => ({ ...current, public: value }))}
                                    style={{ fontSize: 13 }}
                                />
                            </div>
                        )
                    ) : activeMode === "visual" ? (
                        <Form form={form} layout="vertical" initialValues={emptySettings} requiredMark={false}>
                            <Tabs
                                activeKey={privateSection}
                                onChange={(key) => setPrivateSection(key as PrivateSectionKey)}
                                items={[
                                    { key: "channels", label: "API 渠道" },
                                    { key: "soulx", label: "SoulX 与同步" },
                                    { key: "auth", label: "账号登录" },
                                    { key: "storage", label: "数据存储" },
                                    { key: "logs", label: "AI 日志" },
                                ]}
                            />
                            <Flex vertical gap={12}>
                                {privateSection === "auth" && (
                                    <>
                                        <Card
                                            size="small"
                                            title={
                                                <Space>
                                                    <img src="/huabu/icons/linuxdo.svg" alt="" width={18} height={18} />
                                                    Linux.do 登录
                                                </Space>
                                            }
                                        >
                                            <Flex vertical gap={14}>
                                                <Typography.Text type="secondary">
                                                    本项目接口回调地址是 /api/auth/linux-do/callback，请在 Linux.do 应用后台自行拼接站点前缀。
                                                    <Typography.Link href="https://connect.linux.do" target="_blank" rel="noreferrer">
                                                        点击此处管理你的 LinuxDO OAuth App
                                                    </Typography.Link>
                                                </Typography.Text>
                                                <Row gutter={16}>
                                                    <Col xs={24} md={6}>
                                                        <Form.Item name={["public", "auth", "linuxDo", "enabled"]} label="开启 Linux.do 登录" valuePropName="checked">
                                                            <Switch />
                                                        </Form.Item>
                                                    </Col>
                                                    <Col xs={24} md={9}>
                                                        <Form.Item name={["private", "auth", "linuxDo", "clientId"]} label="Linux.do Client ID">
                                                            <Input placeholder="输入 Linux.do OAuth App 的 ID" />
                                                        </Form.Item>
                                                    </Col>
                                                    <Col xs={24} md={9}>
                                                        <Form.Item name={["private", "auth", "linuxDo", "clientSecret"]} label="Linux.do Client Secret">
                                                            <Input.Password placeholder="留空则沿用已保存的密钥" />
                                                        </Form.Item>
                                                    </Col>
                                                </Row>
                                            </Flex>
                                        </Card>
                                    </>
                                )}
                                {privateSection === "soulx" && (
                                    <>
                                        <Card size="small" title="SoulX 歌声音色转换" extra={<Typography.Text type="secondary">Agent 和画布提交共用此服务配置</Typography.Text>}>
                                            <Row gutter={16}>
                                                <Col xs={24} md={5}>
                                                    <Form.Item name={["private", "soulxSinger", "enabled"]} label="启用音色转换" valuePropName="checked">
                                                        <Switch />
                                                    </Form.Item>
                                                </Col>
                                                <Col xs={24} md={9}>
                                                    <Form.Item name={["private", "soulxSinger", "baseUrl"]} label="SoulX 服务地址" extra="填写运行 SoulX-Singer-SVC 的 Gradio 地址。">
                                                        <Input placeholder="http://127.0.0.1:7406" />
                                                    </Form.Item>
                                                </Col>
                                                <Col xs={24} md={5}>
                                                    <Form.Item name={["private", "soulxSinger", "concurrency"]} label="最大并发任务" extra="用于 SoulX 队列调度。">
                                                        <InputNumber min={1} max={8} precision={0} className="!w-full" />
                                                    </Form.Item>
                                                </Col>
                                                <Col xs={24} md={5}>
                                                    <Form.Item name={["private", "soulxSinger", "timeoutSeconds"]} label="单任务超时（秒）">
                                                        <InputNumber min={30} max={7200} precision={0} className="!w-full" />
                                                    </Form.Item>
                                                </Col>
                                                <Col xs={24} md={8}>
                                                    <Typography.Text type="secondary">转换结果固定为单条混合音频：目标音色歌声与原伴奏。</Typography.Text>
                                                </Col>
                                            </Row>
                                        </Card>
                                        <Card size="small" title="提示词定时同步">
                                            <Row gutter={16} align="middle">
                                                <Col xs={24} md={8}>
                                                    <Form.Item name={["private", "promptSync", "enabled"]} label="开启定时同步" valuePropName="checked">
                                                        <Switch />
                                                    </Form.Item>
                                                </Col>
                                                <Col xs={24} md={16}>
                                                    <Form.Item name={["private", "promptSync", "cron"]} label="Cron 表达式" extra="默认每天 0 点同步内置 GitHub 远程提示词源">
                                                        <Input placeholder="0 0 * * *" />
                                                    </Form.Item>
                                                </Col>
                                            </Row>
                                        </Card>
                                    </>
                                )}
                                {privateSection === "logs" && (
                                    <>
                                        <Card size="small" title="AI 调用日志">
                                            <Row gutter={16}>
                                                <Col xs={24} md={6}>
                                                    <Form.Item name={["private", "aiLog", "localDirectReportEnabled"]} label="本地直连日志上报" valuePropName="checked" extra="关闭后本地直连不上报；云端渠道仍默认记录。">
                                                        <Switch />
                                                    </Form.Item>
                                                </Col>
                                                <Col xs={24} md={6}>
                                                    <Form.Item name={["private", "aiLog", "cleanup", "enabled"]} label="开启自动清理" valuePropName="checked" extra="日志按天写入本地文件，不保存到 SQLite。">
                                                        <Switch />
                                                    </Form.Item>
                                                </Col>
                                                <Col xs={24} md={6}>
                                                    <Form.Item name={["private", "aiLog", "cleanup", "retentionDays"]} label="保留天数" extra="默认保留 14 天，超过后定时删除对应日期日志文件。">
                                                        <InputNumber min={1} precision={0} className="!w-full" />
                                                    </Form.Item>
                                                </Col>
                                                <Col xs={24} md={6}>
                                                    <Form.Item name={["private", "aiLog", "cleanup", "cron"]} label="清理 Cron">
                                                        <Input placeholder="0 3 * * *" />
                                                    </Form.Item>
                                                </Col>
                                            </Row>
                                        </Card>
                                    </>
                                )}
                                {privateSection === "storage" && (
                                    <>
                                        <Card size="small" title="数据存储" extra={<Typography.Text type="secondary">先新增配置并测试连接，再点击页面顶部“保存设置”</Typography.Text>}>
                                            <Row gutter={16}>
                                                <Col xs={24} md={6}>
                                                    <Form.Item label="存储模式" extra="此项由已启用且配置完整的存储自动计算，不需要手动选择。">
                                                        <Input disabled value={storageProviders.some((provider: AdminStorageProvider) => provider.enabled) ? "云存储（已配置）" : "本地存储（未配置云存储）"} />
                                                    </Form.Item>
                                                </Col>
                                                <Col xs={24} md={6}>
                                                    <Form.Item name={["private", "storage", "allowUserProvider"]} label="允许用户配置 S3/WebDAV" valuePropName="checked">
                                                        <Switch />
                                                    </Form.Item>
                                                </Col>
                                                <Col xs={24} md={6}>
                                                    <Form.Item name={["private", "storage", "allowUserGlobalProvider"]} label="允许用户使用全局配置渠道" valuePropName="checked">
                                                        <Switch />
                                                    </Form.Item>
                                                </Col>
                                                <Col xs={24} md={6}>
                                                    <Form.Item name={["private", "storage", "autoSyncAllAssets"]} label="全部素材云端同步" extra="上传、导入及生成的图片、视频、音频自动同步到可用云存储；关闭保持原有行为" valuePropName="checked">
                                                        <Switch />
                                                    </Form.Item>
                                                </Col>
                                                <Col xs={24} md={8}>
                                                    <Form.Item name={["private", "storage", "capacityCheck", "enabled"]} label="定时统计容量" valuePropName="checked">
                                                        <Switch />
                                                    </Form.Item>
                                                </Col>
                                                <Col xs={24} md={8}>
                                                    <Form.Item name={["private", "storage", "capacityCheck", "cron"]} label="容量统计 Cron">
                                                        <Input placeholder="0 */6 * * *" />
                                                    </Form.Item>
                                                </Col>
                                                <Col xs={24} md={8}>
                                                    <Form.Item name={["private", "storage", "capacityLimitBytes"]} label="容量上限(字节)" extra="默认 9GB，达到上限后会自动禁用该配置。">
                                                        <InputNumber min={1} className="!w-full" />
                                                    </Form.Item>
                                                </Col>
                                            </Row>
                                            <Form.List name={["private", "storage", "providers"]}>
                                                {(fields, { add, remove }) => (
                                                    <Flex vertical gap={12}>
                                                        <Flex gap={8} wrap>
                                                            <Button type="primary" icon={<PlusOutlined />} onClick={() => add(newAdminStorageProvider("s3", storageProviders))}>
                                                                新增 S3/R2 配置
                                                            </Button>
                                                            <Button icon={<PlusOutlined />} onClick={() => add(newAdminStorageProvider("webdav", storageProviders))}>
                                                                新增 WebDAV 配置
                                                            </Button>
                                                        </Flex>
                                                        {fields.map((field) => {
                                                            const provider = storageProviders[field.name] || emptyS3StorageProvider;
                                                            const isWebDAV = provider.type === "webdav";
                                                            const weightField = (
                                                                <Col xs={24} md={3}>
                                                                    <Form.Item name={[field.name, "weight"]} label="权重">
                                                                        <InputNumber min={1} className="!w-full" />
                                                                    </Form.Item>
                                                                </Col>
                                                            );
                                                            return (
                                                                <Card
                                                                    key={field.key}
                                                                    size="small"
                                                                    title={isWebDAV ? "WebDAV" : "S3/R2"}
                                                                    extra={
                                                                        <Flex gap={8}>
                                                                            <Button type="primary" ghost size="small" loading={measuringProviderIndex === field.name} onClick={() => void measureStorageProviderAt(field.name)}>
                                                                                测试连接
                                                                            </Button>
                                                                            <Button danger size="small" icon={<DeleteOutlined />} onClick={() => remove(field.name)} />
                                                                        </Flex>
                                                                    }
                                                                >
                                                                    <Form.Item name={[field.name, "type"]} hidden>
                                                                        <Input />
                                                                    </Form.Item>
                                                                    <Row gutter={12}>
                                                                        <Col xs={24} md={6}>
                                                                            <Form.Item name={[field.name, "name"]} label="名称">
                                                                                <Input placeholder={isWebDAV ? "WebDAV" : "Cloudflare R2"} />
                                                                            </Form.Item>
                                                                        </Col>
                                                                        <Col xs={24} md={isWebDAV ? 8 : 6}>
                                                                            <Form.Item name={[field.name, "endpoint"]} label={isWebDAV ? "WebDAV 地址" : "Endpoint"}>
                                                                                <Input placeholder={isWebDAV ? "https://dav.example.com/webdav" : "https://<account>.r2.cloudflarestorage.com"} />
                                                                            </Form.Item>
                                                                        </Col>
                                                                        {!isWebDAV && (
                                                                            <>
                                                                                <Col xs={24} md={4}>
                                                                                    <Form.Item name={[field.name, "region"]} label="Region">
                                                                                        <Input placeholder="auto" />
                                                                                    </Form.Item>
                                                                                </Col>
                                                                                <Col xs={24} md={4}>
                                                                                    <Form.Item name={[field.name, "bucket"]} label="Bucket">
                                                                                        <Input />
                                                                                    </Form.Item>
                                                                                </Col>
                                                                            </>
                                                                        )}
                                                                        <Col xs={24} md={4}>
                                                                            <Form.Item name={[field.name, "enabled"]} label="启用" valuePropName="checked">
                                                                                <Switch
                                                                                    onChange={(checked) => {
                                                                                        if (!checked) return;
                                                                                        const providers = form.getFieldValue(["private", "storage", "providers"]) || [];
                                                                                        const type = form.getFieldValue(["private", "storage", "providers", field.name, "type"]);
                                                                                        providers.forEach((item: AdminStorageProvider, i: number) => {
                                                                                            if (i !== field.name && item.type !== type) {
                                                                                                form.setFieldValue(["private", "storage", "providers", i, "enabled"], false);
                                                                                            }
                                                                                        });
                                                                                    }}
                                                                                />
                                                                            </Form.Item>
                                                                        </Col>
                                                                        {isWebDAV && weightField}
                                                                        {isWebDAV ? (
                                                                            <>
                                                                                <Col xs={24} md={6}>
                                                                                    <Form.Item name={[field.name, "pathPrefix"]} label="远程目录">
                                                                                        <Input placeholder="请输入远程目录" />
                                                                                    </Form.Item>
                                                                                </Col>
                                                                                <Col xs={24} md={6}>
                                                                                    <Form.Item name={[field.name, "username"]} label="用户名">
                                                                                        <Input />
                                                                                    </Form.Item>
                                                                                </Col>
                                                                                <Col xs={24} md={6}>
                                                                                    <Form.Item name={[field.name, "password"]} label="密码 / 应用密码">
                                                                                        <Input.Password placeholder="留空沿用已保存密码" />
                                                                                    </Form.Item>
                                                                                </Col>
                                                                                <Col xs={24} md={6}>
                                                                                    <Form.Item name={[field.name, "publicBaseUrl"]} label="公开访问地址" extra="填写无需登录即可读取文件的 HTTP 或 HTTPS 地址。">
                                                                                        <Input placeholder="https://cdn.example.com/canvas" />
                                                                                    </Form.Item>
                                                                                </Col>
                                                                            </>
                                                                        ) : (
                                                                            <>
                                                                                <Col xs={24} md={6}>
                                                                                    <Form.Item name={[field.name, "accessKeyId"]} label="Access Key ID">
                                                                                        <Input />
                                                                                    </Form.Item>
                                                                                </Col>
                                                                                <Col xs={24} md={6}>
                                                                                    <Form.Item name={[field.name, "secretAccessKey"]} label="Secret Access Key">
                                                                                        <Input.Password placeholder="留空沿用已保存密钥" />
                                                                                    </Form.Item>
                                                                                </Col>
                                                                                <Col xs={24} md={6}>
                                                                                    <Form.Item name={[field.name, "publicBaseUrl"]} label="公开访问地址" extra="填写无需鉴权即可读取对象的 HTTP 或 HTTPS 地址。">
                                                                                        <Input placeholder="https://pub-xxx.r2.dev" />
                                                                                    </Form.Item>
                                                                                </Col>
                                                                                <Col xs={24} md={3}>
                                                                                    <Form.Item name={[field.name, "pathPrefix"]} label="路径前缀">
                                                                                        <Input placeholder="canvas" />
                                                                                    </Form.Item>
                                                                                </Col>
                                                                                <Col xs={24} md={6}>
                                                                                    <Form.Item name={[field.name, "acl"]} label="上传文件权限" extra="仅影响新上传文件。公开读允许持链接直接访问；不支持 ACL 的服务请选择沿用。">
                                                                                        <Select
                                                                                            options={[
                                                                                                { value: "", label: "沿用存储桶权限" },
                                                                                                { value: "public-read", label: "公开读（文件）" },
                                                                                            ]}
                                                                                        />
                                                                                    </Form.Item>
                                                                                </Col>
                                                                                {weightField}
                                                                            </>
                                                                        )}
                                                                    </Row>
                                                                </Card>
                                                            );
                                                        })}
                                                    </Flex>
                                                )}
                                            </Form.List>
                                        </Card>
                                    </>
                                )}
                                {privateSection === "channels" && (
                                    <>
                                        <Card size="small" title="Admin API 渠道管理">
                                            <Flex justify="space-between" align="center" gap={16} wrap>
                                                <Typography.Text type="secondary">在这里配置官方 API 地址、API Key、模型列表，并为每个模型标注文本、图片、视频或音频用途。</Typography.Text>
                                                <Button type="primary" icon={<PlusOutlined />} onClick={() => openChannelDrawer(null)}>
                                                    接入官方 API 渠道
                                                </Button>
                                            </Flex>
                                        </Card>
                                        <Table
                                            rowKey="_rowKey"
                                            pagination={false}
                                            dataSource={channelTableData}
                                            columns={[
                                                { title: "名称", dataIndex: "name", render: (value) => value || "未命名渠道" },
                                                { title: "协议", dataIndex: "protocol", width: 96, render: (value) => <Tag>{value || "openai"}</Tag> },
                                                {
                                                    title: "状态",
                                                    dataIndex: "enabled",
                                                    width: 120,
                                                    render: (value, item) =>
                                                        isWorkflowProtocol(item.protocol) ? (
                                                            <Tag>{`启用 ${(item.workflows || []).filter((entry) => entry.enabled).length} / ${(item.workflows || []).length} 条`}</Tag>
                                                        ) : (
                                                            <Tag color={value ? "success" : "default"}>{value ? "已启用" : "已停用"}</Tag>
                                                        ),
                                                },
                                                {
                                                    title: "模型",
                                                    dataIndex: "models",
                                                    render: (value: string[], item) => (
                                                        <Typography.Text ellipsis style={{ maxWidth: 360 }}>
                                                            {isWorkflowProtocol(item.protocol) ? (item.workflows || []).map((entry) => entry.title || entry.workflowId).join("、") || "未配置工作流" : modelSummary(value || [])}
                                                        </Typography.Text>
                                                    ),
                                                },
                                                { title: "权重", dataIndex: "weight", width: 88 },
                                                {
                                                    title: "全局并发",
                                                    dataIndex: "concurrency",
                                                    width: 110,
                                                    render: (value, item) => (
                                                        <Button type="link" onClick={() => openConcurrency(item._index)}>
                                                            {value || 2} · 设置
                                                        </Button>
                                                    ),
                                                },
                                                { title: "超时", dataIndex: "timeout", width: 96, render: (value) => `${value || 600}s` },
                                                {
                                                    title: "操作",
                                                    key: "actions",
                                                    width: 220,
                                                    render: (_, item) => (
                                                        <Space size={4}>
                                                            {!isWorkflowProtocol(item.protocol) ? (
                                                                <Button size="small" onClick={() => openTestDialog(item._index)}>
                                                                    测试
                                                                </Button>
                                                            ) : null}
                                                            <Button size="small" onClick={() => openChannelDrawer(item._index)}>
                                                                编辑
                                                            </Button>
                                                            <Button
                                                                size="small"
                                                                onClick={() => {
                                                                    openChannelDrawer(item._index);
                                                                    openChannelModelSelector();
                                                                }}
                                                            >
                                                                管理模型
                                                            </Button>
                                                            <Button
                                                                danger
                                                                size="small"
                                                                icon={<DeleteOutlined />}
                                                                onClick={() => {
                                                                    const nextChannels = [...channels];
                                                                    nextChannels.splice(item._index, 1);
                                                                    void persistChannels(nextChannels);
                                                                }}
                                                            />
                                                        </Space>
                                                    ),
                                                },
                                            ]}
                                        />
                                    </>
                                )}
                            </Flex>
                        </Form>
                    ) : (
                        <div style={{ overflow: "hidden", border: "1px solid var(--ant-color-border)", borderRadius: 6 }}>
                            <CodeMirror
                                value={activeJsonText}
                                height="520px"
                                extensions={[json(), jsonEditorTheme]}
                                basicSetup={{ foldGutter: true, lineNumbers: true, highlightActiveLine: true, highlightActiveLineGutter: true }}
                                theme="none"
                                onChange={(value) => setJsonText((current) => ({ ...current, private: value }))}
                                style={{ fontSize: 13 }}
                            />
                        </div>
                    )}
                </Card>
                <Modal
                    title={concurrencyChannel ? "全局生成并发 · " + concurrencyChannel.name : "全局生成并发"}
                    open={concurrencyIndex !== null}
                    onCancel={() => {
                        if (!concurrencySaving) setConcurrencyIndex(null);
                    }}
                    onOk={() => void saveConcurrency()}
                    confirmLoading={concurrencySaving}
                    okText="保存并发设置"
                    width={720}
                >
                    <Typography.Paragraph type="secondary">所有用户共同占用额度。渠道总上限和单模型上限同时生效，超出后自动排队；任务生成完成后才释放额度。降低上限不会中断运行任务，新任务等待空位。此处不限制 Agent 文本聊天。</Typography.Paragraph>
                    <Form form={concurrencyForm} layout="vertical">
                        <Form.Item name="concurrency" label="渠道全局并发上限" rules={[{ required: true, type: "integer", min: 1, max: 1000, message: "请输入 1—1000 的整数" }]}>
                            <InputNumber min={1} max={1000} precision={0} />
                        </Form.Item>
                        <Table
                            rowKey="id"
                            pagination={false}
                            scroll={{ y: 360 }}
                            dataSource={concurrencyModels}
                            columns={[
                                {
                                    title: "模型 / 工作流",
                                    dataIndex: "name",
                                    render: (value, item) => (
                                        <div>
                                            <Typography.Text>{value}</Typography.Text>
                                            <br />
                                            <Typography.Text type="secondary" style={{ fontSize: 12, overflowWrap: "anywhere" }}>
                                                {item.id}
                                            </Typography.Text>
                                        </div>
                                    ),
                                },
                                {
                                    title: "单模型全局并发",
                                    width: 180,
                                    render: (_, item) => (
                                        <Form.Item name={["modelConcurrency", item.id]} initialValue={0} style={{ marginBottom: 0 }} rules={[{ type: "integer", min: 0, max: 1000, message: "请输入 0—1000 的整数" }]}>
                                            <InputNumber min={0} max={1000} precision={0} />
                                        </Form.Item>
                                    ),
                                },
                            ]}
                        />
                        <Typography.Paragraph type="secondary" style={{ marginTop: 12 }}>
                            0 表示仅遵循渠道总上限。模型按实际 ID 区分，改显示名称不会改变限制；同一渠道的同一模型对全部用户共享。用户管理中的上限仍控制单个用户可持有的未完成任务数（含排队）。
                        </Typography.Paragraph>
                    </Form>
                </Modal>
                <Drawer
                    title={editingChannelIndex === null ? "接入官方 API 渠道" : "编辑 API 渠道"}
                    open={isChannelDrawerOpen}
                    size={isWorkflowProtocol(channelProtocol) ? "75vw" : 560}
                    onClose={closeChannelDrawer}
                    extra={
                        <Space>
                            <Button onClick={closeChannelDrawer}>取消</Button>
                            <Button type="primary" disabled={isLoading} onClick={() => void saveChannel()}>
                                保存
                            </Button>
                        </Space>
                    }
                    destroyOnHidden
                >
                    <Form form={channelForm} layout="vertical" requiredMark={false} initialValues={emptyChannel}>
                        <Row gutter={16}>
                            <Col span={12}>
                                <Form.Item name="name" label="用户显示名称" extra="单模型渠道会把这个名称展示给用户，实际请求仍使用下方模型 ID。" rules={[{ required: true, message: "请输入用户显示名称" }]}>
                                    <Input placeholder="例如：DeepSeek Flash" />
                                </Form.Item>
                            </Col>
                            <Col span={12}>
                                <Form.Item name="protocol" label="协议">
                                    <Select
                                        options={modelChannelProtocolOptions}
                                        onChange={(protocol: AdminModelChannel["protocol"]) => {
                                            channelForm.setFieldValue("baseUrl", modelChannelDefaultBaseUrls[protocol]);
                                            setWorkflowChannelDraft((current) => ({ ...current, protocol, baseUrl: modelChannelDefaultBaseUrls[protocol] }));
                                        }}
                                    />
                                </Form.Item>
                            </Col>
                            {!isWorkflowProtocol(channelProtocol) ? (
                                <>
                                    <Col span={12}>
                                        <Form.Item name="weight" label="权重">
                                            <InputNumber min={1} step={1} className="!w-full" />
                                        </Form.Item>
                                    </Col>
                                    <Col span={12}>
                                        <Form.Item name="timeout" label="请求超时（秒）" extra="用于后台代理请求、模型列表读取和渠道测试">
                                            <InputNumber min={1} step={30} className="!w-full" />
                                        </Form.Item>
                                    </Col>
                                    <Col span={12}>
                                        <Form.Item name="contextWindow" label="模型上下文窗口（Token）" extra="仅管理员配置。填写模型服务实际支持的最大上下文，例如 1280000；留空则尝试从模型服务读取。" rules={[{ type: "integer", min: 4096, max: 4194304, message: "请输入 4096—4194304 的整数" }]}>
                                            <InputNumber min={4096} max={4194304} step={1024} precision={0} className="!w-full" placeholder="例如：1280000" />
                                        </Form.Item>
                                    </Col>
                                    <Col span={12}>
                                        <Form.Item name="concurrency" label="渠道全局并发上限" extra="所有用户共享；图片、视频、音频和部署工作流共同计数。单模型限制可在渠道列表的「全局并发」中设置。">
                                            <InputNumber min={1} max={100} step={1} className="!w-full" />
                                        </Form.Item>
                                    </Col>
                                    <Col span={12}>
                                        <Form.Item name="enabled" label="启用" valuePropName="checked">
                                            <Switch />
                                        </Form.Item>
                                    </Col>
                                    <Col span={24}>
                                        <Form.Item
                                            name="baseUrl"
                                            label={
                                                <span className="relative inline-flex items-center">
                                                    接口地址
                                                    {channelProtocol === "tokendance" || channelApiKeyUrl ? (
                                                        <span className="absolute left-full top-1/2 ml-2 -translate-y-1/2 whitespace-nowrap">
                                                            <Button
                                                                type="primary"
                                                                size="small"
                                                                href={channelProtocol === "tokendance" ? undefined : channelApiKeyUrl}
                                                                target={channelProtocol === "tokendance" ? undefined : "_blank"}
                                                                onClick={channelProtocol === "tokendance" ? () => void loginTokenDance() : undefined}
                                                            >
                                                                {channelProtocol === "tokendance" ? "登录" : "获取 API Key"}
                                                            </Button>
                                                        </span>
                                                    ) : null}
                                                </span>
                                            }
                                            rules={[{ required: true, message: "请输入接口地址" }]}
                                        >
                                            <Input />
                                        </Form.Item>
                                    </Col>
                                    <Col span={24}>
                                        <Form.Item name="apiKey" label="API Key" rules={editingChannelIndex === null ? [{ required: true, message: "请输入 API Key" }] : []}>
                                            <Input.Password placeholder={editingChannelIndex === null ? "" : "留空则沿用已保存的 API Key"} />
                                        </Form.Item>
                                    </Col>
                                    <Col span={24}>
                                        <Form.Item label="实际调用模型 ID">
                                            <Space.Compact style={{ width: "100%" }}>
                                                <Form.Item name="models" noStyle>
                                                    <Select
                                                        mode="tags"
                                                        showSearch={{ optionFilterProp: ["label", "value"] }}
                                                        maxTagCount="responsive"
                                                        tokenSeparators={[",", "\n"]}
                                                        options={knownModels.map((model) => ({ label: modelLabel(model, { protocol: channelProtocol, baseUrl: channelBaseUrl }), value: model }))}
                                                    />
                                                </Form.Item>
                                                <Button onClick={() => openChannelModelSelector()}>管理模型</Button>
                                            </Space.Compact>
                                        </Form.Item>
                                    </Col>
                                </>
                            ) : (
                                <Col span={24} className="mb-3">
                                    <Button className="mb-3" onClick={openChannelModelSelector}>
                                        管理模型
                                    </Button>
                                    <WorkflowChannelPane
                                        key={`${editingChannelIndex ?? "new"}:${workflowChannelDraft.id}:${workflowChannelDraft.protocol}:${isModelSelectorOpen}`}
                                        channel={workflowChannelDraft as WorkflowChannelSettings}
                                        workflows={workflowChannelDraft.workflows || []}
                                        token={token || ""}
                                        admin={{ index: editingChannelIndex ?? undefined, channel: workflowChannelDraft }}
                                        onChannelChange={(patch) => {
                                            channelForm.setFieldsValue(patch);
                                            setWorkflowChannelDraft((current) => ({ ...current, ...patch }));
                                        }}
                                        onBridgeDeleted={(bridgeId) => {
                                            const nextChannels = channels.map((channel) => (channel.protocol === "comfyui" && channel.bridgeId === bridgeId ? { ...channel, bridgeId: "" } : channel));
                                            setChannels(nextChannels);
                                            form.setFieldValue(["private", "channels"], nextChannels);
                                            channelForm.setFieldValue("bridgeId", "");
                                            setWorkflowChannelDraft((current) => (current.bridgeId === bridgeId ? { ...current, bridgeId: "" } : current));
                                        }}
                                        onWorkflowsChange={(workflows) => {
                                            channelForm.setFieldValue("workflows", workflows);
                                            setWorkflowChannelDraft((current) => ({ ...current, workflows }));
                                        }}
                                        onBeforeTest={async () => {
                                            const saved = editingChannelIndex === null ? undefined : channels[editingChannelIndex];
                                            if (!saved?.id) throw new Error("请先保存渠道后再测试");
                                            const draft = normalizeChannel({ ...workflowChannelDraft, ...channelForm.getFieldsValue(true) });
                                            if (JSON.stringify(draft) !== JSON.stringify(normalizeChannel(saved))) throw new Error("当前配置有未保存修改，请先保存后再测试");
                                            return saved.id;
                                        }}
                                    />
                                </Col>
                            )}
                            <Col span={24}>
                                <Form.Item name="remark" label="备注 / 模型用途说明" extra="Agent 可按需查询此说明。可填写适用任务、输入要求和限制；同渠道多个模型共享说明，具体能力以「管理模型」配置为准。请勿填写密钥。">
                                    <Input.TextArea rows={3} />
                                </Form.Item>
                            </Col>
                        </Row>
                    </Form>
                </Drawer>
                {isModelSelectorOpen ? (
                    <ChannelModelSelectorModal
                        workflows={isWorkflowProtocol(channelProtocol) ? workflowChannelDraft.workflows || [] : undefined}
                        onConfirmWorkflows={(workflows) => {
                            workflows = workflows.map((entry) => ({ ...entry, title: entry.title.trim() || entry.workflowId }));
                            channelForm.setFieldValue("workflows", workflows);
                            setWorkflowChannelDraft((current) => ({ ...current, workflows }));
                            closeChannelModelSelector();
                        }}
                        channel={channelForm.getFieldsValue(true)}
                        parameterTranslation={channelForm.getFieldValue("parameterTranslation") || ""}
                        models={channelForm.getFieldValue("models") || []}
                        onCancel={closeChannelModelSelector}
                        onConfirm={confirmChannelModelSelector}
                        onFetchModels={fetchChannelModelList}
                        onModelsFetched={rememberModels}
                    />
                ) : null}
                <Modal
                    title={
                        <Space>
                            {testChannel?.name || "渠道"} 渠道的模型测试<Typography.Text type="secondary">共 {testChannel?.models.length || 0} 个模型</Typography.Text>
                        </Space>
                    }
                    open={testChannelIndex !== null}
                    width={920}
                    onCancel={closeTestDialog}
                    footer={
                        <Space>
                            <Button onClick={closeTestDialog}>取消</Button>
                            <Button type="primary" disabled={!selectedTestModels.length || testingModels.length > 0} onClick={() => void batchTestModels()}>
                                批量测试 {selectedTestModels.length} 个模型
                            </Button>
                        </Space>
                    }
                    destroyOnHidden
                >
                    <Flex vertical gap={12}>
                        <Typography.Text type="secondary">测试会向选中模型发送最小测试请求，用于确认渠道是否有响应。</Typography.Text>
                        <Input.Search placeholder="搜索模型..." allowClear value={testKeyword} onChange={(event) => setTestKeyword(event.target.value)} />
                        <Table
                            rowKey="model"
                            pagination={false}
                            scroll={{ y: 420 }}
                            dataSource={testModels.map((model) => ({ model }))}
                            rowSelection={{
                                selectedRowKeys: selectedTestModels,
                                onChange: (keys) => setSelectedTestModels(keys.map(String)),
                            }}
                            columns={[
                                {
                                    title: "模型名称",
                                    dataIndex: "model",
                                    render: (value) => (
                                        <Typography.Text strong title={value}>
                                            {modelLabel(value, testChannel)}
                                        </Typography.Text>
                                    ),
                                },
                                {
                                    title: "状态",
                                    dataIndex: "model",
                                    width: 260,
                                    render: (value) => {
                                        if (testingModels.includes(value)) return <Tag icon={<LoadingOutlined className="animate-spin" />}>测试中</Tag>;
                                        const result = testResults[value];
                                        if (!result) return <Tag>未开始</Tag>;
                                        return result.status === "success" ? (
                                            <Space size={6} wrap>
                                                <Tag color="success">成功</Tag>
                                                <Typography.Text type="secondary">请求时长: {result.duration}</Typography.Text>
                                                {result.message && result.message !== "ok" ? <Typography.Text type="secondary">{result.message}</Typography.Text> : null}
                                            </Space>
                                        ) : (
                                            <Typography.Text type="danger">{result.message}</Typography.Text>
                                        );
                                    },
                                },
                                {
                                    title: "操作",
                                    key: "actions",
                                    width: 120,
                                    render: (_, item) => (
                                        <Button size="small" loading={testingModels.includes(item.model)} onClick={() => void testModelOnline(item.model)}>
                                            测试
                                        </Button>
                                    ),
                                },
                            ]}
                        />
                    </Flex>
                </Modal>
            </Flex>
        </main>
    );
}

function normalizeSettings(settings: Partial<AdminSettings> = {}): AdminSettings {
    const privateSetting = normalizePrivateSetting(settings.private);
    return {
        public: {
            ...normalizePublicSetting(settings.public),
        },
        private: privateSetting,
    };
}

function normalizePublicSetting(setting: Partial<AdminSettings["public"]> = {}): AdminSettings["public"] {
    return {
        ...emptySettings.public,
        modelChannel: {
            ...emptySettings.public.modelChannel,
            ...(setting.modelChannel || {}),
            availableModels: setting.modelChannel?.availableModels || [],
            availableWorkflows: setting.modelChannel?.availableWorkflows || [],
            modelCosts: normalizeModelCosts(setting.modelChannel?.modelCosts || []),
            channels: setting.modelChannel?.channels || [],
            systemPrompts: {
                ...emptySettings.public.modelChannel.systemPrompts,
                image: setting.modelChannel?.systemPrompts?.image || setting.modelChannel?.systemPrompt || "",
                video: setting.modelChannel?.systemPrompts?.video || "",
                text: setting.modelChannel?.systemPrompts?.text || setting.modelChannel?.systemPrompt || "",
                workflow: setting.modelChannel?.systemPrompts?.workflow || "",
                workflowAgent: setting.modelChannel?.systemPrompts?.workflowAgent || "",
            },
        },
        auth: {
            allowRegister: setting.auth?.allowRegister !== false,
            linuxDo: {
                enabled: setting.auth?.linuxDo?.enabled === true,
            },
        },
        storage: {
            mode: setting.storage?.mode || "local_indexeddb",
            allowUserProvider: setting.storage?.allowUserProvider === true,
        },
    };
}

function normalizeModelCosts(items: Partial<AdminSettings["public"]["modelChannel"]["modelCosts"][number]>[]) {
    return items.filter((item) => item.model).map((item) => ({ model: item.model || "", credits: Math.max(0, Number(item.credits) || 0) }));
}

function normalizePrivateSetting(setting: Partial<AdminSettings["private"]> = {}): AdminSettings["private"] {
    return {
        channels: (setting.channels || []).map(normalizeChannel),
        soulxSinger: {
            enabled: setting.soulxSinger?.enabled !== false,
            baseUrl: setting.soulxSinger?.baseUrl || "http://127.0.0.1:7406",
            timeoutSeconds: Math.min(7200, Math.max(30, Number(setting.soulxSinger?.timeoutSeconds) || 3600)),
            concurrency: Math.min(8, Math.max(1, Number(setting.soulxSinger?.concurrency) || 1)),
            mixSourceAccompaniment: true,
        },
        promptSync: {
            enabled: setting.promptSync?.enabled === true,
            cron: setting.promptSync?.cron || "0 0 * * *",
        },
        aiLog: {
            localDirectReportEnabled: setting.aiLog?.localDirectReportEnabled === true,
            cleanup: {
                enabled: setting.aiLog?.cleanup?.enabled === true,
                retentionDays: Number(setting.aiLog?.cleanup?.retentionDays) || 14,
                cron: setting.aiLog?.cleanup?.cron || "0 3 * * *",
            },
        },
        auth: {
            linuxDo: {
                clientId: setting.auth?.linuxDo?.clientId || "",
                clientSecret: setting.auth?.linuxDo?.clientSecret || "",
            },
        },
        storage: {
            mode: setting.storage?.mode || "local_indexeddb",
            allowUserProvider: setting.storage?.allowUserProvider === true,
            allowUserGlobalProvider: setting.storage?.allowUserGlobalProvider === true,
            autoSyncAllAssets: setting.storage?.autoSyncAllAssets === true,
            providers: (setting.storage?.providers || []).map(normalizeStorageProvider),
            roundRobinCursor: Number(setting.storage?.roundRobinCursor) || 0,
            capacityCheck: {
                enabled: setting.storage?.capacityCheck?.enabled === true,
                cron: setting.storage?.capacityCheck?.cron || "0 */6 * * *",
            },
            capacityLimitBytes: Number(setting.storage?.capacityLimitBytes) || 9 * 1024 * 1024 * 1024,
        },
    };
}

function normalizeStorageProvider(item: Partial<AdminStorageProvider> = {}): AdminStorageProvider {
    const type = item.type === "webdav" ? "webdav" : "s3";
    return {
        ...(type === "webdav" ? emptyWebDAVStorageProvider : emptyS3StorageProvider),
        ...item,
        id: item.id || "",
        type,
        region: type === "s3" ? item.region || "auto" : "",
        weight: Math.max(1, Number(item.weight) || 1),
        enabled: item.enabled !== false,
        capacityBytes: Number(item.capacityBytes) || 0,
        capacityCheckedAt: item.capacityCheckedAt || "",
        capacityExceeded: item.capacityExceeded === true,
    };
}

function newAdminStorageProvider(type: AdminStorageProvider["type"], providers: AdminStorageProvider[]) {
    const template = type === "webdav" ? emptyWebDAVStorageProvider : emptyS3StorageProvider;
    return {
        ...template,
        enabled: !providers.some((provider) => provider.enabled && provider.type !== type),
    };
}

function normalizeChannel(item: Partial<AdminModelChannel> = {}): AdminModelChannel {
    return {
        id: item.id || "",
        protocol: item.protocol || "openai",
        name: item.name || "",
        baseUrl: item.baseUrl || "",
        apiKey: item.apiKey || "",
        models: item.models || [],
        speechModels: item.speechModels || {},
        modelCapabilities: item.modelCapabilities || {},
        modelImageInputs: item.modelImageInputs || {},
        modelAliases: item.modelAliases || {},
        modelConcurrency: item.modelConcurrency || {},
        parameterTranslation: item.parameterTranslation || "",
        uploadApiKey: item.uploadApiKey || "",
        bridgeId: item.bridgeId || "",
        comfyUrl: item.comfyUrl || "",
        workflowDir: item.workflowDir || "",
        workflows: item.workflows || [],
        weight: Math.max(1, Number(item.weight) || 1),
        timeout: Math.max(1, Number(item.timeout) || 600),
        contextWindow: item.contextWindow && Number(item.contextWindow) >= 4096 ? Math.min(4194304, Math.floor(Number(item.contextWindow))) : undefined,
        concurrency: Math.max(1, Number(item.concurrency) || 2),
        enabled: item.enabled !== false,
        remark: item.remark || "",
    };
}

function modelCostCredits(items: AdminSettings["public"]["modelChannel"]["modelCosts"], model: string) {
    return items.find((item) => item.model === model)?.credits || 0;
}

function setModelCost(form: any, setModelCosts: (items: AdminModelCost[]) => void, model: string, credits: number) {
    const current = (form.getFieldValue(["public", "modelChannel", "modelCosts"]) || []) as AdminSettings["public"]["modelChannel"]["modelCosts"];
    const next = current.filter((item) => item.model !== model);
    next.push({ model, credits: Math.max(0, credits) });
    form.setFieldValue(["public", "modelChannel", "modelCosts"], next);
    setModelCosts(next);
}

function mergeChannelApiKeys(currentChannels: AdminModelChannel[], saved: AdminSettings): AdminSettings {
    // API 返回的私有配置会隐藏密钥；普通渠道按原位置、工作流渠道按稳定 ID/协议匹配当前表单值。
    const channels = saved.private.channels.map((item, index) => {
        const source = isWorkflowProtocol(item.protocol) ? currentChannels.find((channel) => channel.id === item.id && channel.protocol === item.protocol) : currentChannels[index];
        return { ...item, apiKey: source?.apiKey || item.apiKey, uploadApiKey: source?.uploadApiKey || item.uploadApiKey };
    });
    return {
        public: saved.public,
        private: { ...saved.private, channels },
    };
}

function collectChannelModels(channels: AdminModelChannel[]) {
    return uniqueModels(channels.filter((channel) => channel.enabled && !isWorkflowProtocol(channel.protocol)).flatMap((channel) => channel.models || []));
}

function collectChannelWorkflows(channels: AdminModelChannel[]) {
    return channels.flatMap((channel) =>
        isWorkflowProtocol(channel.protocol)
            ? (channel.workflows || [])
                  .filter((entry) => entry.enabled && entry.provider === channel.protocol)
                  .map((entry) => ({ label: `${channel.name} · ${entry.title || entry.workflowId}（生视频模型）`, value: `workflow:system:${channel.id}:${entry.kind}:${entry.workflowId}` }))
            : [],
    );
}

function collectKnownModels(settings: AdminSettings) {
    return uniqueModels([...(settings.public.modelChannel.availableModels || []), ...(settings.public.modelChannel.modelCosts || []).map((item) => item.model), ...settings.private.channels.flatMap((channel) => channel.models || [])]);
}

function uniqueModels(models: string[]) {
    return Array.from(new Set(models.filter(Boolean)));
}

function filterModels(models: string[], options: string[]) {
    const optionSet = new Set(options);
    return uniqueModels(models).filter((model) => optionSet.has(model));
}

function modelSummary(models: string[]) {
    if (!models.length) return "未配置模型";
    const preview = models.slice(0, 3).join(", ");
    return models.length > 3 ? `${models.length} 个模型：${preview}...` : preview;
}

function parseTabJson(tab: "public", value: string): AdminSettings["public"] | null;
function parseTabJson(tab: "private", value: string): AdminSettings["private"] | null;
function parseTabJson(tab: SettingsTabKey, value: string): AdminSettings[SettingsTabKey] | null;
function parseTabJson(tab: SettingsTabKey, value: string): AdminSettings[SettingsTabKey] | null {
    try {
        return tab === "public" ? normalizePublicSetting(JSON.parse(value) as Partial<AdminSettings["public"]>) : normalizePrivateSetting(JSON.parse(value) as Partial<AdminSettings["private"]>);
    } catch {
        return null;
    }
}

async function collectSettings(form: any, editorMode: Record<SettingsTabKey, EditorMode>, jsonText: Record<SettingsTabKey, string>, message: { error: (value: string) => void }) {
    const values = normalizeSettings(form.getFieldsValue(true) as AdminSettings);
    if (editorMode.public === "json") {
        const publicSetting = parseTabJson("public", jsonText.public);
        if (!publicSetting) {
            message.error("公开配置 JSON 格式不正确");
            return null;
        }
        values.public = publicSetting;
    }
    if (editorMode.private === "json") {
        const privateSetting = parseTabJson("private", jsonText.private);
        if (!privateSetting) {
            message.error("私有配置 JSON 格式不正确");
            return null;
        }
        values.private = privateSetting;
    }
    // JSON 模式和可视模式走同一校验：公开项必须存在于已启用渠道，默认视频模型/工作流只能保留一个有效值。
    values.public.modelChannel.availableModels = filterModels(values.public.modelChannel.availableModels, collectChannelModels(values.private.channels));
    values.public.modelChannel.availableWorkflows = filterModels(
        values.public.modelChannel.availableWorkflows,
        collectChannelWorkflows(values.private.channels).map((item) => item.value),
    );
    const enabledChannels = values.private.channels.filter((channel) => channel.enabled && !isWorkflowProtocol(channel.protocol));
    const textModels = filterChannelModelsByCapability(enabledChannels, "text", values.public.modelChannel.availableModels);
    const imageModels = filterChannelModelsByCapability(enabledChannels, "image", values.public.modelChannel.availableModels);
    const videoModels = filterChannelModelsByCapability(enabledChannels, "video", values.public.modelChannel.availableModels);
    const audioModels = filterChannelModelsByCapability(enabledChannels, "audio", values.public.modelChannel.availableModels);
    values.public.modelChannel.defaultModel = repairSelectedDefault(values.public.modelChannel.defaultModel, textModels);
    values.public.modelChannel.defaultTextModel = repairSelectedDefault(values.public.modelChannel.defaultTextModel, textModels);
    values.public.modelChannel.defaultImageModel = repairSelectedDefault(values.public.modelChannel.defaultImageModel, imageModels);
    if (values.public.modelChannel.availableWorkflows.includes(values.public.modelChannel.defaultVideoWorkflow)) {
        values.public.modelChannel.defaultVideoModel = "";
    } else if (videoModels.includes(values.public.modelChannel.defaultVideoModel)) {
        values.public.modelChannel.defaultVideoWorkflow = "";
    } else if (values.public.modelChannel.availableWorkflows.length) {
        values.public.modelChannel.defaultVideoWorkflow = values.public.modelChannel.availableWorkflows[0];
        values.public.modelChannel.defaultVideoModel = "";
    } else {
        values.public.modelChannel.defaultVideoWorkflow = "";
        values.public.modelChannel.defaultVideoModel = videoModels[0] || "";
    }
    values.public.modelChannel.defaultAudioModel = repairSelectedDefault(values.public.modelChannel.defaultAudioModel, audioModels);
    values.public.modelChannel.systemPrompt = values.public.modelChannel.systemPrompts.image || values.public.modelChannel.systemPrompts.text || "";
    for (const provider of values.private.storage.providers.filter((item) => item.enabled)) {
        const validationError = validateStorageProvider(provider, true, false);
        if (validationError) {
            message.error(validationError);
            return null;
        }
    }
    return normalizeSettings(values);
}

function validateStorageProvider(provider: AdminStorageProvider, requirePublicUrl: boolean, requireSecret: boolean) {
    const name = provider.name.trim() || (provider.type === "webdav" ? "WebDAV" : "S3/R2");
    if (!provider.endpoint.trim()) return `${name}：请填写连接地址`;
    if (provider.type === "webdav") {
        if (!provider.username.trim() || ((requireSecret || !provider.id) && !provider.password.trim())) return `${name}：请填写用户名和密码；已保存配置保存时可将密码留空`;
    } else {
        if (!provider.bucket.trim()) return `${name}：请填写 Bucket`;
        if (!provider.accessKeyId.trim() || ((requireSecret || !provider.id) && !provider.secretAccessKey.trim())) return `${name}：请填写 Access Key ID 和 Secret Access Key；已保存配置保存时可将密钥留空`;
    }
    if (!requirePublicUrl) return "";
    try {
        const publicUrl = new URL(provider.publicBaseUrl.trim());
        if (!["http:", "https:"].includes(publicUrl.protocol) || publicUrl.username || publicUrl.password || publicUrl.hash) return `${name}：请填写有效的公开 HTTP 或 HTTPS 地址`;
    } catch {
        return `${name}：请填写有效的公开 HTTP 或 HTTPS 访问地址`;
    }
    return "";
}

function repairSelectedDefault(current: string, models: string[]) {
    return models.includes(current) ? current : models[0] || "";
}

function setSelectedDefaultVideoOption(form: any, value?: string) {
    const workflowPrefix = "workflow:";
    const modelPrefix = "model:";
    form.setFieldValue(["public", "modelChannel", "defaultVideoWorkflow"], value?.startsWith(workflowPrefix) ? value.slice(workflowPrefix.length) : "");
    form.setFieldValue(["public", "modelChannel", "defaultVideoModel"], value?.startsWith(modelPrefix) ? value.slice(modelPrefix.length) : "");
}

function getJsonError(value: string) {
    try {
        JSON.parse(value);
        return "";
    } catch (error) {
        return error instanceof Error ? error.message : "JSON 格式不正确";
    }
}
