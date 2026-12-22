import { type ReactNode, useState } from "react";
import { AutoComplete, Select } from "antd";
import { nanoid } from "nanoid";
import type { LocalAgentRpcEvent } from "@/services/api/local-agent";

type PanelAction = { label: string; onClick: () => void | Promise<void>; danger?: boolean };
export type CanvasAgentApprovalItem = {
    id: string;
    title: string;
    content: ReactNode;
    actions: PanelAction[];
};

export function useCanvasAgentApproval(input: {
    runtimeName: string;
    notify: (type: "info" | "warning", text: string) => void;
}) {
    const [confirmations, setConfirmations] = useState<CanvasAgentApprovalItem[]>([]);

    const confirm = (
        title: string,
        content: ReactNode,
        signal: AbortSignal,
        okText = "允许一次",
        cancelText = "拒绝",
        danger = false,
        validate?: () => boolean,
    ) => new Promise<boolean>((resolve) => {
        const finish = (allowed: boolean) => {
            if (allowed && validate && !validate()) return;
            signal.removeEventListener("abort", cancel);
            setConfirmations((current) => current.filter((item) => item !== confirmation));
            resolve(allowed);
        };
        const cancel = () => finish(false);
        const confirmation = {
            id: nanoid(),
            title,
            content,
            actions: [
                { label: cancelText, onClick: cancel },
                { label: okText, danger, onClick: () => finish(true) },
            ],
        };
        setConfirmations((current) => [...current, confirmation]);
        signal.addEventListener("abort", cancel, { once: true });
        if (signal.aborted) cancel();
    });

    const onApproval = async ({ method, params }: LocalAgentRpcEvent, signal: AbortSignal) => {
        if (method === "mcpServer/elicitation/request") {
            input.notify("info", `${input.runtimeName} 工具请求了额外信息，本次请求已取消`);
            return { action: "decline", content: null };
        }

        const questions = method === "item/tool/requestUserInput"
            ? params.questions as Array<{ id: string; question: string; detail?: string; multiSelect?: boolean; options?: Array<{ label: string; description?: string }> }>
            : null;
        const answers: Record<string, { answers: string[] }> = {};
        const missing = () => questions?.find((question) => !answers[question.id]?.answers.some((value) => value.trim()));
        const accepted = await confirm(
            questions ? `${input.runtimeName} 需要补充信息` : `${input.runtimeName} 请求授权`,
            questions ? (
                <div className="space-y-3">
                    {questions.map((question) => (
                        <div key={question.id}>
                            <div className="mb-1 text-sm">{question.question}</div>
                            {question.detail && <div className="mb-1 text-xs text-muted-foreground">{question.detail}</div>}
                            {question.multiSelect ? <Select
                                className="w-full"
                                mode="tags"
                                aria-label={question.question}
                                options={question.options?.map((option) => ({ value: option.label, label: option.description ? option.label + "：" + option.description : option.label }))}
                                onChange={(values: string[]) => { answers[question.id] = { answers: values }; }}
                            /> : <AutoComplete
                                className="w-full"
                                aria-label={question.question}
                                options={question.options?.map((option) => ({ value: option.label, label: option.description ? `${option.label}：${option.description}` : option.label }))}
                                onChange={(value) => { answers[question.id] = { answers: [value] }; }}
                            />}
                        </div>
                    ))}
                </div>
            ) : <pre className="whitespace-pre-wrap break-words text-xs">{JSON.stringify(params, null, 2)}</pre>,
            signal,
            questions ? "提交" : "允许一次",
            questions ? "取消" : "拒绝",
            false,
            questions ? () => {
                const unanswered = missing();
                if (unanswered) input.notify("warning", "请填写：" + unanswered.question);
                return !unanswered;
            } : undefined,
        );

        if (questions) return { answers: accepted ? answers : {} };
        return method === "item/permissions/requestApproval"
            ? { permissions: accepted ? params.permissions || {} : {}, scope: "turn" }
            : { decision: accepted ? "accept" : "decline" };
    };

    return { confirmations, confirm, onApproval };
}
