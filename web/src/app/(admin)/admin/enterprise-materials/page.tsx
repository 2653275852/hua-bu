"use client";

import { DeleteOutlined, EyeOutlined, ReloadOutlined, RobotOutlined, UploadOutlined } from "@ant-design/icons";
import { Button, Card, Flex, Image, Input, Modal, Progress, Select, Space, Table, Tag, Typography, App } from "antd";
import { useEffect, useMemo, useRef, useState } from "react";

import { analyzeEnterpriseMaterial, deleteEnterpriseMaterial, fetchAdminSettings, fetchEnterpriseMaterial, fetchEnterpriseMaterials, reviewEnterpriseMaterial, uploadEnterpriseMaterials, type EnterpriseMaterial } from "@/services/api/admin";
import { useUserStore } from "@/stores/use-user-store";

type ModelChoice = { value: string; label: string };

export default function EnterpriseMaterialsPage() {
    const { message } = App.useApp();
    const token = useUserStore((state) => state.token);
    const [items, setItems] = useState<EnterpriseMaterial[]>([]);
    const [total, setTotal] = useState(0);
    const [loading, setLoading] = useState(false);
    const [keyword, setKeyword] = useState("");
    const [modelValue, setModelValue] = useState<string>();
    const [modelChoices, setModelChoices] = useState<ModelChoice[]>([]);
    const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
    const [reviewItem, setReviewItem] = useState<EnterpriseMaterial | null>(null);
    const [reviewDescription, setReviewDescription] = useState("");
    const [reviewTags, setReviewTags] = useState("");
    const [reviewCategory, setReviewCategory] = useState("");
    const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
    const fileInput = useRef<HTMLInputElement>(null);

    const load = async () => {
        if (!token) return;
        setLoading(true);
        try {
            const data = await fetchEnterpriseMaterials(token, { keyword, page: 1, pageSize: 100 });
            setItems(data.items);
            setTotal(data.total);
        } catch (error) {
            message.error(error instanceof Error ? error.message : "读取企业素材失败");
        } finally { setLoading(false); }
    };

    useEffect(() => { void load(); }, [token, keyword]);
    useEffect(() => {
        if (!token) return;
        void fetchAdminSettings(token).then((settings) => {
            const choices = settings.private.channels.filter((channel) => channel.enabled).flatMap((channel) => channel.models.filter((model) => channel.modelImageInputs?.[model] === true).map((model) => ({
                value: `${channel.id}::${model}`,
                label: `${model} · ${channel.name}`,
            })));
            setModelChoices(choices);
            setModelValue((current) => current && choices.some((choice) => choice.value === current) ? current : choices[0]?.value);
        }).catch(() => message.error("无法读取已配置的模型渠道"));
    }, [token]);

    const selectedModel = useMemo(() => {
        if (!modelValue) return null;
        const [channelId, ...model] = modelValue.split("::");
        return { channelId, model: model.join("::") };
    }, [modelValue]);

    const runAnalysis = async (rows: EnterpriseMaterial[]) => {
        if (!token || !selectedModel) { message.error("请先配置并选择素材理解模型"); return; }
        setProgress({ done: 0, total: rows.length });
        let cursor = 0;
        let done = 0;
        const workers = Array.from({ length: Math.min(2, rows.length) }, async () => {
            while (cursor < rows.length) {
                const item = rows[cursor++];
                try {
                    await analyzeEnterpriseMaterial(token, item.id, selectedModel.model, selectedModel.channelId);
                    for (;;) {
                        await new Promise((resolve) => window.setTimeout(resolve, 2000));
                        const current = await fetchEnterpriseMaterial(token, item.id);
                        if (current.analysisStatus !== "processing") {
                            if (current.analysisStatus === "failed") message.error(`${item.title} 分析失败：${current.analysisError || "模型未完成分析"}`);
                            break;
                        }
                    }
                }
                catch (error) { message.error(`${item.title} 分析失败：${error instanceof Error ? error.message : "请求失败"}`); }
                done += 1;
                setProgress({ done, total: rows.length });
                await load();
            }
        });
        await Promise.all(workers);
        setProgress(null);
        message.success("本批分析处理完成，请审核 AI 建议");
    };

    const uploadAndAnalyze = async () => {
        if (!token || selectedFiles.length === 0) return;
        const files = selectedFiles;
        if (files.length === 0) return;
        setLoading(true);
        try {
            const result = await uploadEnterpriseMaterials(token, files);
            setSelectedFiles([]);
            if (result.failed.length) message.warning(result.failed.map((entry) => `${entry.filename}：${entry.reason}`).join("；"));
            await load();
            if (result.items.length && selectedModel) await runAnalysis(result.items);
            else message.success(`已上传 ${result.uploaded} 个企业素材`);
        } catch (error) { message.error(error instanceof Error ? error.message : "上传失败"); }
        finally { setLoading(false); }
    };

    const startReview = (item: EnterpriseMaterial) => {
        setReviewItem(item);
        setReviewDescription(item.suggestedDescription || item.description || "");
        setReviewTags((item.suggestedTags?.length ? item.suggestedTags : item.tags || []).join("，"));
        setReviewCategory(item.suggestedCategory || item.category || "");
    };

    const saveReview = async () => {
        if (!token || !reviewItem) return;
        try {
            await reviewEnterpriseMaterial(token, reviewItem.id, {
                description: reviewDescription,
                tags: reviewTags.split(/[，,]/).map((value) => value.trim()).filter(Boolean),
                category: reviewCategory,
            });
            setReviewItem(null);
            await load();
            message.success("企业素材描述和标签已确认");
        } catch (error) { message.error(error instanceof Error ? error.message : "保存审核结果失败"); }
    };

    const columns = [
        { title: "预览", width: 96, render: (_: unknown, item: EnterpriseMaterial) => item.type === "image" ? <Image src={item.coverUrl || item.url} width={64} height={48} style={{ objectFit: "cover", borderRadius: 6 }} /> : <video src={item.url} width={72} height={48} muted preload="metadata" /> },
        { title: "企业上传素材", dataIndex: "title", ellipsis: true, render: (value: string, item: EnterpriseMaterial) => <Flex vertical gap={3}><Typography.Text strong>{value}</Typography.Text><Typography.Text type="secondary" style={{ fontSize: 12 }}>企业管理员上传 · {item.type === "video" ? "视频" : "图片"}</Typography.Text></Flex> },
        { title: "状态", dataIndex: "analysisStatus", width: 120, render: (value: EnterpriseMaterial["analysisStatus"], item: EnterpriseMaterial) => <Flex vertical gap={4}><Tag color={value === "completed" ? "blue" : value === "reviewed" ? "green" : value === "failed" ? "red" : "default"}>{analysisStatusLabel(value)}</Tag>{item.analysisError ? <Typography.Text type="danger" ellipsis>{item.analysisError}</Typography.Text> : null}</Flex> },
        { title: "已确认标签", dataIndex: "tags", width: 210, render: (tags: string[]) => <Space size={[4, 4]} wrap>{(tags || []).map((tag) => <Tag key={tag}>{tag}</Tag>)}</Space> },
        { title: "操作", width: 210, render: (_: unknown, item: EnterpriseMaterial) => <Space><Button size="small" icon={<EyeOutlined />} onClick={() => startReview(item)}>查看 / 审核</Button><Button size="small" icon={<RobotOutlined />} disabled={!selectedModel || progress !== null} onClick={() => void runAnalysis([item])}>重新理解</Button><Button danger size="small" icon={<DeleteOutlined />} onClick={() => Modal.confirm({ title: "删除企业素材？", content: "仅从企业素材库移除记录。", onOk: async () => { if (token) await deleteEnterpriseMaterial(token, item.id); await load(); } })} /></Space> },
    ];

    return <main style={{ padding: 24 }}><Flex vertical gap={16}>
        <Card title="企业素材库" extra={<Tag>{total} 条企业上传素材</Tag>}>
            <Typography.Paragraph type="secondary">此库只保存管理员上传的企业图片和视频。个人生成结果留在个人空间，不会进入企业库或被企业素材检索使用。</Typography.Paragraph>
            <Flex wrap="wrap" gap={12} align="center">
                <Input.Search value={keyword} onChange={(event) => setKeyword(event.target.value)} onSearch={setKeyword} allowClear placeholder="搜索素材描述或标题" style={{ width: 280 }} />
                <Select value={modelValue} onChange={setModelValue} options={modelChoices} placeholder="选择图片 / 视频理解模型" style={{ minWidth: 320 }} showSearch optionFilterProp="label" />
                <Button icon={<ReloadOutlined />} onClick={() => void load()}>刷新</Button>
            </Flex>
        </Card>
        <Card title="批量上传并理解">
            <Flex vertical gap={12}>
                <input ref={fileInput} type="file" accept="image/*,video/*" multiple hidden onChange={(event) => { setSelectedFiles(Array.from(event.target.files || [])); event.currentTarget.value = ""; }} />
                <Flex gap={10} wrap="wrap" align="center"><Button icon={<UploadOutlined />} onClick={() => fileInput.current?.click()}>选择图片 / 视频</Button><Typography.Text type="secondary">单批最多20个，每个文件最大200MB。选择理解模型后，上传完成会自动分析。</Typography.Text></Flex>
                {selectedFiles.length ? <Typography.Text>{selectedFiles.length} 个待上传文件：{selectedFiles.slice(0, 5).map((file) => file.name).join("、")}{selectedFiles.length > 5 ? " …" : ""}</Typography.Text> : null}
                <Button type="primary" disabled={!selectedFiles.length || loading || progress !== null} loading={loading} onClick={() => void uploadAndAnalyze()}>{selectedModel ? "上传并开始 AI 理解" : "上传企业素材"}</Button>
                {progress ? <Progress percent={Math.round(progress.done / progress.total * 100)} format={() => `${progress.done}/${progress.total}`} /> : null}
            </Flex>
        </Card>
        <Card title="审核与管理"><Table rowKey="id" loading={loading} columns={columns} dataSource={items} pagination={{ pageSize: 20, showTotal: (value) => `当前显示 ${items.length} 条，共 ${value} 条` }} /></Card>
    </Flex>
    <Modal title={`审核企业上传素材${reviewItem ? ` · ${reviewItem.title}` : ""}`} open={Boolean(reviewItem)} onCancel={() => setReviewItem(null)} onOk={() => void saveReview()} okText="确认并保存到企业库" cancelText="取消" width={780}>
        {reviewItem ? <Flex vertical gap={12}>
            {reviewItem.type === "image" ? <Image src={reviewItem.url} alt={reviewItem.title} style={{ maxHeight: 280, objectFit: "contain" }} /> : <video src={reviewItem.url} controls style={{ width: "100%", maxHeight: 320 }} />}
            {reviewItem.suggestedDescription ? <Typography.Text type="secondary">AI 建议 · {reviewItem.analysisModel}</Typography.Text> : null}
            <Input.TextArea rows={5} value={reviewDescription} onChange={(event) => setReviewDescription(event.target.value)} placeholder="AI 生成的内容描述，可人工修改" />
            <Input value={reviewTags} onChange={(event) => setReviewTags(event.target.value)} placeholder="标签，使用逗号分隔" />
            <Input value={reviewCategory} onChange={(event) => setReviewCategory(event.target.value)} placeholder="分类" />
        </Flex> : null}
    </Modal>
    </main>;
}

function analysisStatusLabel(status: EnterpriseMaterial["analysisStatus"]) {
    return ({ pending: "待理解", processing: "分析中", completed: "待审核", failed: "分析失败", reviewed: "已确认" } as const)[status] || "待理解";
}
