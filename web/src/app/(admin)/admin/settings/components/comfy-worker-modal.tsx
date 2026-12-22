"use client";

/**
 * 文件职责：维护系统 ComfyUI Bridge 的 worker 地址、启用状态和工作流兼容范围。
 */

import { Alert, App, Button, Flex, Input, Modal, Popconfirm, Select, Switch, Tag, Typography } from "antd";
import { useEffect, useMemo, useState } from "react";

import { installH3Workflows, listComfyBridges, saveComfyBridgeWorkers, type ComfyBridgeSummary, type ComfyWorkerConfig } from "@/services/api/comfy-bridge";

type Props = { open: boolean; token: string; onClose: () => void };
const newWorkerID = () => "worker-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 10);
const cleanHost = (value: string) => value.trim().replace(/^https?:\/\//i, "").replace(/\/$/, "");

export function ComfyWorkerModal({ open, token, onClose }: Props) {
    const { message } = App.useApp();
    const [bridges, setBridges] = useState<ComfyBridgeSummary[]>([]);
    const [bridgeId, setBridgeId] = useState("");
    const [workers, setWorkers] = useState<ComfyWorkerConfig[]>([]);
    const [loading, setLoading] = useState(false);
    const [serverName, setServerName] = useState("GPU 服务器");
    const [serverHost, setServerHost] = useState("");
    const [serverPorts, setServerPorts] = useState("8188");
    const bridge = useMemo(() => bridges.find((item) => item.id === bridgeId), [bridges, bridgeId]);
    const statuses = bridge?.capabilities?.workers || [];
    const workflowOptions = useMemo(() => {
        const ids = new Set<string>();
        for (const item of bridge?.capabilities?.workflows || []) if (item.workflowId) ids.add(item.workflowId);
        for (const worker of workers) for (const id of worker.workflowIds || []) if (id) ids.add(id);
        return [...ids].map((id) => ({ value: id, label: bridge?.capabilities?.workflows?.find((item) => item.workflowId === id)?.title || id }));
    }, [bridge, workers]);

    const load = async (preferredId = bridgeId) => {
        if (!token) return;
        setLoading(true);
        try {
            const items = await listComfyBridges(token, true);
            const nextId = items.some((item) => item.id === preferredId) ? preferredId : items.find((item) => item.enabled)?.id || "";
            setBridges(items);
            setBridgeId(nextId);
            setWorkers(items.find((item) => item.id === nextId)?.workers || []);
        } catch (error) {
            message.error(error instanceof Error ? error.message : "读取 ComfyUI 节点失败");
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        if (open) void load();
    }, [open, token]);

    const chooseBridge = (id: string) => {
        setBridgeId(id);
        setWorkers(bridges.find((item) => item.id === id)?.workers || []);
    };

    const patchWorker = (index: number, patchValue: Partial<ComfyWorkerConfig>) => {
        setWorkers((current) => current.map((item, currentIndex) => currentIndex === index ? { ...item, ...patchValue } : item));
    };

    const addServer = () => {
        const host = cleanHost(serverHost);
        const ports = [...new Set(serverPorts.split(/[,，\s]+/).map((item) => item.trim()).filter(Boolean))];
        if (!host) return message.warning("请填写服务器 IP 或域名");
        if (!ports.length || ports.some((port) => !/^\d{1,5}$/.test(port) || Number(port) > 65535)) return message.warning("端口格式不正确，例如 7079");
        const scheme = serverHost.trim().toLowerCase().startsWith("https://") ? "https" : "http";
        const existing = new Set(workers.map((item) => item.url.replace(/\/$/, "")));
        const additions: ComfyWorkerConfig[] = ports.map((port) => ({ id: newWorkerID(), name: (serverName.trim() || "GPU 服务器") + " · " + port, url: scheme + "://" + host + ":" + port, enabled: true, workflowIds: [] })).filter((item) => !existing.has(item.url));
        if (!additions.length) return message.info("这些节点已经在列表中");
        setWorkers((current) => [...current, ...additions]);
        message.success("已添加 " + additions.length + " 个节点，保存后自动生效");
    };

    const save = async () => {
        if (!bridgeId) return message.warning("请先选择 Bridge");
        if (workers.some((worker) => !worker.name.trim() || !/^https?:\/\/[^\s]+$/i.test(worker.url.trim()))) return message.warning("请补全节点名称和 HTTP(S) 地址");
        setLoading(true);
        try {
            await saveComfyBridgeWorkers(token, bridgeId, workers.map((worker) => ({ ...worker, name: worker.name.trim(), url: worker.url.trim().replace(/\/$/, ""), workflowIds: worker.workflowIds || [] })));
			// 先保存节点池，再将 H3 工作流应用到 Bridge，避免新节点在线但没有对应工作流定义。
			await installH3Workflows(token, bridgeId);
			message.success(bridge?.online ? "节点池和 H3 工作流已保存并自动应用" : "节点池已保存；Bridge 上线后自动应用 H3 工作流");
            await load(bridgeId);
        } catch (error) {
            message.error(error instanceof Error ? error.message : "保存 ComfyUI 节点失败");
        } finally {
            setLoading(false);
        }
    };

    return <Modal title="ComfyUI 节点池" width={1080} open={open} onCancel={onClose} footer={<Flex justify="space-between"><Button onClick={() => void load()} loading={loading}>刷新节点状态</Button><Flex gap={8}><Button onClick={onClose}>关闭</Button><Button type="primary" loading={loading} disabled={!bridgeId} onClick={() => void save()}>保存并应用</Button></Flex></Flex>}>
        <Flex vertical gap={16}>
            <Alert type="info" showIcon message="以后换服务器，只需在这里填写 IP、端口和支持的工作流。Bridge 会自动检测空闲节点并把任务发给兼容的 ComfyUI。" />
            <Select aria-label="选择 Bridge" value={bridgeId || undefined} placeholder="选择系统 Bridge" loading={loading} onChange={chooseBridge} options={bridges.map((item) => ({ value: item.id, label: item.name + " · " + (item.online ? "在线" : "离线") }))} />
            {bridgeId ? <Flex vertical gap={16}>
                <div className="rounded-lg border border-[var(--ant-color-border-secondary)] bg-[var(--ant-color-fill-quaternary)] p-4">
                    <Flex vertical gap={10}>
                        <Flex justify="space-between" align="center" wrap gap={8}><div><Typography.Text strong>批量添加一台服务器</Typography.Text><br /><Typography.Text type="secondary">一台服务器运行多个 ComfyUI 时，端口用逗号分隔。</Typography.Text></div><Button type="primary" ghost onClick={addServer}>生成节点</Button></Flex>
                        <div className="grid gap-2 md:grid-cols-[180px_minmax(220px,1fr)_220px]">
                            <Input aria-label="服务器名称" value={serverName} placeholder="例如：上海 GPU 服务器" onChange={(event) => setServerName(event.target.value)} />
                            <Input aria-label="服务器地址" value={serverHost} placeholder="27.159.92.156 或 https://gpu.example.com" onChange={(event) => setServerHost(event.target.value)} />
                            <Input aria-label="ComfyUI 端口" value={serverPorts} placeholder="7079" onChange={(event) => setServerPorts(event.target.value)} />
                        </div>
                    </Flex>
                </div>
                <Flex justify="space-between" align="center" wrap gap={8}><div><Typography.Text strong>{bridge?.name} 的节点</Typography.Text><Typography.Text type="secondary"> · {workers.length} 个，启用 {workers.filter((item) => item.enabled).length} 个</Typography.Text></div><Button onClick={() => setWorkers((current) => [...current, { id: newWorkerID(), name: "ComfyUI 节点 " + (current.length + 1), url: "", enabled: true, workflowIds: [] }])}>手动添加节点</Button></Flex>
                {workers.length ? workers.map((worker, index) => {
                    const status = statuses.find((item) => item.id === worker.id || item.url === worker.url);
                    const allWorkflows = !(worker.workflowIds || []).length;
                    return <div key={worker.id} className="rounded-lg border border-[var(--ant-color-border-secondary)] p-3">
                        <div className="grid items-center gap-2 lg:grid-cols-[170px_minmax(260px,1fr)_100px_72px_60px]">
                            <Input aria-label={"节点 " + (index + 1) + " 名称"} value={worker.name} placeholder="节点名称" onChange={(event) => patchWorker(index, { name: event.target.value })} />
                            <Input aria-label={"节点 " + (index + 1) + " 地址"} value={worker.url} placeholder="http://服务器IP:8188" onChange={(event) => patchWorker(index, { url: event.target.value })} />
                            <Tag color={status?.online ? "success" : status ? "error" : "default"} className="!m-0 text-center">{status?.online ? "在线" : status ? "离线" : "保存后检测"}</Tag>
                            <Switch checked={worker.enabled} checkedChildren="启用" unCheckedChildren="停用" onChange={(enabled) => patchWorker(index, { enabled })} />
                            <Popconfirm title="删除这个 ComfyUI 节点？" onConfirm={() => setWorkers((current) => current.filter((_, currentIndex) => currentIndex !== index))}><Button size="small" danger>删除</Button></Popconfirm>
                        </div>
                        <Flex vertical gap={6} className="mt-3">
                            <Flex justify="space-between" align="center" wrap gap={8}><Typography.Text>支持的工作流</Typography.Text><Tag color={allWorkflows ? "blue" : "purple"}>{allWorkflows ? "全部工作流" : (worker.workflowIds?.length || 0) + " 个指定工作流"}</Tag></Flex>
                            <Select mode="tags" allowClear value={worker.workflowIds || []} placeholder="留空表示支持全部工作流；也可选择或输入 workflow.json" options={workflowOptions} onChange={(workflowIds) => patchWorker(index, { workflowIds })} />
                        </Flex>
                    </div>;
                }) : <div className="rounded border border-dashed p-6 text-center text-[var(--ant-color-text-secondary)]">暂无节点。请批量添加服务器，或手动添加一个 ComfyUI 地址。</div>}
            </Flex> : <div className="rounded border border-dashed p-6 text-center text-[var(--ant-color-text-secondary)]">暂无可管理的系统 Bridge，请先启动 ComfyUI Bridge。</div>}
        </Flex>
    </Modal>;
}
