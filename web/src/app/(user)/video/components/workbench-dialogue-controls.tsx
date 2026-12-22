"use client";

/**
 * 文件职责：编辑结构化视频对白，并展示经后端编译的最终提交预览。
 */

import { useEffect, useRef, useState } from "react";
import { App, Button, Input, Modal } from "antd";
import { Eye } from "lucide-react";
import { CanvasVideoDialogueEditor } from "@/app/(user)/canvas/components/canvas-video-dialogue-editor";
import type { CanvasResourceReference } from "@/app/(user)/canvas/utils/canvas-resource-references";
import type { VideoDialogue } from "@/lib/video-dialogue";
import type { VideoPromptPreparation } from "@/services/api/workflow-generation";

export function WorkbenchDialogueControls({ value, onChange, seconds, references, revision, onPreview }: {
    value?: VideoDialogue;
    onChange: (value: VideoDialogue | undefined) => void;
    seconds: number;
    references: CanvasResourceReference[];
    revision: string;
    onPreview: (signal: AbortSignal) => Promise<VideoPromptPreparation | null>;
}) {
    const { message } = App.useApp();
    const [preview, setPreview] = useState<VideoPromptPreparation | null>(null);
    const [loading, setLoading] = useState(false);
    const request = useRef<AbortController | null>(null);
    useEffect(() => {
        // Any source revision invalidates the preview and cancels its request so stale text cannot be mistaken for current output.
        request.current?.abort(); setPreview(null); setLoading(false);
        return () => request.current?.abort();
    }, [revision]);
    const inspect = async () => {
        request.current?.abort();
        const controller = new AbortController(); request.current = controller; setLoading(true);
        try {
            const result = await onPreview(controller.signal);
            if (!controller.signal.aborted) setPreview(result);
        } catch (error) {
            if (!controller.signal.aborted) message.error(error instanceof Error ? error.message : "预览失败，请重试");
        } finally { if (request.current === controller && !controller.signal.aborted) setLoading(false); }
    };
    return <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
            <CanvasVideoDialogueEditor nodeId="video-workbench" context="workbench" value={value} seconds={seconds} references={references} onChange={onChange} />
            <Button size="small" icon={<Eye size={14} aria-hidden />} loading={loading} onClick={() => void inspect()}>查看最终提交内容</Button>
        </div>
        <p className="text-xs leading-5 text-stone-500 dark:text-stone-400">{value ? value.mode === "singing" ? "唱词和时间以演唱列表为准；参考音频仅供生视频，不加入合成BGM。" : value.mode === "dialogue" ? "台词以对白列表为准；画面与动作中无需重复填写。" : "已设为无对白；环境音和配乐可单独填写。" : "可设置角色、逐句对白和声音；未设置时保留原文模式。"}格式转换不消耗模型额度。</p>
        <Modal title="最终提交内容" open={Boolean(preview)} onCancel={() => setPreview(null)} footer={<Button onClick={() => setPreview(null)}>关闭</Button>} width={880} destroyOnHidden>
            <div className="max-h-[70dvh] space-y-3 overflow-y-auto">
                <p className="text-sm text-stone-500">与画布使用同一后端编译器。修改画面、对白、素材或参数后，预览会失效。</p>
                {preview?.references?.length ? <ul className="space-y-1 text-sm">{preview.references.map(r => <li key={r.kind + r.nodeId}>{r.label || r.kind + r.index}：{r.title || r.nodeId}</li>)}</ul> : null}
                <Input.TextArea aria-label="最终提交内容" readOnly value={preview?.prompt || ""} autoSize={{ minRows: 12, maxRows: 22 }} />
                {preview?.warnings?.map((warning, i) => <p key={i} className="text-sm text-amber-700 dark:text-amber-300">{warning}</p>)}
            </div>
        </Modal>
    </div>;
}
