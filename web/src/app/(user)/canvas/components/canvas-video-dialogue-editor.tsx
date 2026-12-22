"use client";

/** 编辑视频节点的角色身份、对白/唱词顺序、发声方式、声音说明及时间区间。 */

import { CanvasSingingLyrics } from "./canvas-singing-lyrics";
import { useState } from "react";
import { Button, Input, InputNumber, Modal } from "antd";
import { ArrowDown, ArrowUp, Plus, Trash2, Users } from "lucide-react";
import { nanoid } from "nanoid";
import { emptyVideoDialogue, videoDialogueIssues, VIDEO_DIALOGUE_DELIVERIES, type VideoDialogue } from "@/lib/video-dialogue";
import { canvasThemes } from "@/lib/canvas-theme";
import { useThemeStore } from "@/stores/use-theme-store";
import type { CanvasResourceReference } from "../utils/canvas-resource-references";

type Props = { nodeId: string; context?: "canvas" | "workbench"; value?: VideoDialogue; seconds: number; references: CanvasResourceReference[]; disabled?: boolean; onChange: (value: VideoDialogue | undefined) => void };
export function CanvasVideoDialogueEditor({ nodeId, context = "canvas", value, seconds, references, disabled, onChange }: Props) {
    const [open, setOpen] = useState(false);
    const [draft, setDraft] = useState<VideoDialogue>(emptyVideoDialogue);
    const [advanced, setAdvanced] = useState(false);
    const [submitted, setSubmitted] = useState(false);
    const [touched, setTouched] = useState<Set<string>>(new Set());
    const theme = canvasThemes[useThemeStore(s => s.theme)];
    const issues = videoDialogueIssues(draft, seconds, references);
    const prefix = "dialogue-" + nodeId + "-";
    const fieldError = (field: string) => submitted || touched.has(field) ? issues.find(i => i.field === field)?.message : undefined;
    const error = (field: string) => fieldError(field) ? <p id={prefix + field + "-error"} role="alert" className="text-xs text-red-600 dark:text-red-400">{fieldError(field)}</p> : null;
    const mediaOptions = (kind: string) => references.filter(r => r.kind === kind).map(r => <option key={r.nodeId} value={r.nodeId}>{r.title || r.label || r.nodeId}</option>);
    const selectClass = "h-9 w-full rounded-lg border px-2 text-sm outline-offset-2";
    const selectStyle = { background: theme.toolbar.panel, color: theme.node.text, borderColor: theme.toolbar.border };
    const patchSpeaker = (id: string, patch: Partial<VideoDialogue["speakers"][number]>) => setDraft(d => ({ ...d, speakers: d.speakers.map(s => s.id === id ? { ...s, ...patch } : s) }));
    const patchLine = (id: string, patch: Partial<VideoDialogue["lines"][number]>) => setDraft(d => ({ ...d, lines: d.lines.map(l => l.id === id ? { ...l, ...patch } : l) }));
    // 仅交换列表位置，保留每句的稳定 ID 与 speakerId 绑定。
    const move = (index: number, offset: number) => setDraft(d => { const lines = [...d.lines]; [lines[index], lines[index + offset]] = [lines[index + offset], lines[index]]; return { ...d, lines }; });
    // 在局部草稿中编辑，保留旧节点原文模式；只有显式保存且校验通过才写回节点。
    const begin = () => { setDraft(structuredClone(value || emptyVideoDialogue())); setSubmitted(false); setTouched(new Set()); setAdvanced(Boolean(value?.mode === "singing" || value?.ambience || value?.music || value?.lines.some(l => l.startSeconds !== undefined))); setOpen(true); };
    const save = () => {
        setSubmitted(true);
        if (issues.length) { requestAnimationFrame(() => document.getElementById(prefix + "errors")?.focus()); return; }
        onChange(draft); setOpen(false);
    };
    return <>
        <Button type="text" size="small" disabled={disabled} icon={<Users size={14} aria-hidden />} onClick={begin}>角色与对白{value ? value.mode === "silent" ? " · 无对白" : value.mode === "singing" ? " · 演唱 " + value.lines.length + "句" : " · " + value.lines.length + "句" : " · 未设置"}</Button>
        <Modal title="角色与对白" open={open} onCancel={() => setOpen(false)} width={900} centered destroyOnHidden footer={<div className="flex flex-wrap justify-between gap-2"><Button disabled={!value} onClick={() => { onChange(undefined); setOpen(false); }}>恢复原文模式</Button><div className="flex gap-2"><Button onClick={() => setOpen(false)}>取消</Button><Button type="primary" onClick={save}>保存角色与对白</Button></div></div>}>
            <div className="thin-scrollbar max-h-[68dvh] space-y-5 overflow-y-auto px-1 pb-2" data-canvas-no-zoom onBlurCapture={e => { const id = e.target.id; if (id.startsWith(prefix)) setTouched(previous => new Set(previous).add(id.slice(prefix.length))); }} onWheelCapture={e => e.stopPropagation()}>
                <p className="text-sm" style={{ color: theme.node.muted }}>对白选择谁说什么；演唱选择原唱参考并填写带时间唱词。人物图用于外观；成片默认保留原唱及原伴奏，避免视频生成的人声重复。编号和生成标签由系统处理。{context === "workbench" ? "保存后，对白列表作为台词的唯一来源。" : "旧节点需你主动设置才切换。"}</p>
                {submitted && issues.length > 0 ? <div id={prefix + "errors"} tabIndex={-1} role="alert" className="rounded-lg border border-red-500 p-3 outline-offset-2"><strong>请完善以下内容</strong><ul className="mt-1 list-inside list-disc text-sm">{issues.map((issue, i) => <li key={i}><a href={"#" + prefix + issue.field} onClick={e => { e.preventDefault(); document.getElementById(prefix + issue.field)?.focus(); }}>{issue.message}</a></li>)}</ul></div> : null}
                <label className="block space-y-1 text-sm" htmlFor={prefix + "mode"}>声音表演方式<select id={prefix + "mode"} aria-label="声音表演方式" className={selectClass} style={selectStyle} value={draft.mode} onChange={e => { const mode=e.target.value as VideoDialogue["mode"]; setDraft(d=>({...d,mode})); if(mode==="singing")setAdvanced(true); }}><option value="silent">无对白</option><option value="dialogue">角色对白／旁白</option><option value="singing">参考音频演唱</option></select></label>
                {error("mode")}
                {draft.mode === "silent" ? <div className="rounded-lg border p-3 text-sm" style={{ borderColor: theme.toolbar.border }}>本镜不生成人声。可在下方填写环境音和配乐，不会静音这些声音。{draft.lines.length ? <Button type="link" onClick={() => setDraft(d => ({ ...d, lines: [] }))}>清空保留的 {draft.lines.length} 句台词</Button> : null}</div> : <>
                    <section className="space-y-3" aria-label="角色列表"><div className="flex items-center justify-between"><h3 className="font-medium">角色</h3><Button size="small" disabled={draft.speakers.length >= 20} icon={<Plus size={14} aria-hidden />} onClick={() => setDraft(d => ({ ...d, speakers: [...d.speakers, { id: nanoid(), name: "" }] }))}>添加角色</Button></div>
                        {draft.speakers.length === 0 ? <p className="text-sm" style={{ color: theme.node.muted }}>先添加角色；电话声音、画外音可以不关联人物图。</p> : null}
                        {draft.speakers.map((s, i) => <div key={s.id} className="space-y-2 rounded-xl border p-3" style={{ borderColor: theme.toolbar.border }}>
                            <div className="flex items-end gap-2"><label className="min-w-0 flex-1 space-y-1 text-sm">角色名称<Input id={prefix + "speaker-" + i} aria-label={"角色 " + (i + 1) + " 名称"} aria-invalid={Boolean(fieldError("speaker-" + i))} maxLength={80} value={s.name} onChange={e => patchSpeaker(s.id, { name: e.target.value })} placeholder="例如：陈向阳、女房东" /></label><Button aria-label={"删除角色 " + (s.name || i + 1)} icon={<Trash2 size={15} aria-hidden />} disabled={draft.lines.some(l => l.speakerId === s.id)} onClick={() => setDraft(d => ({ ...d, speakers: d.speakers.filter(item => item.id !== s.id) }))} /></div>
                            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2"><label className="space-y-1 text-sm">人物参考图（可选）<select className={selectClass} style={selectStyle} aria-label={"角色 " + (i + 1) + " 人物参考图"} value={s.imageNodeId || ""} onChange={e => patchSpeaker(s.id, { imageNodeId: e.target.value || undefined })}><option value="">不关联人物图</option>{s.imageNodeId && !references.some(r => r.nodeId === s.imageNodeId && r.kind === "image") ? <option value={s.imageNodeId}>参考已断开，请重新选择</option> : null}{mediaOptions("image")}</select></label><label className="space-y-1 text-sm">{draft.mode === "singing" ? "演唱参考音频（必选）" : "音色参考（可选）"}<select className={selectClass} style={selectStyle} aria-label={"角色 " + (i + 1) + " 音色参考"} value={s.audioNodeId || ""} onChange={e => patchSpeaker(s.id, { audioNodeId: e.target.value || undefined })}><option value="">不关联音色</option>{s.audioNodeId && !references.some(r => r.nodeId === s.audioNodeId && r.kind === "audio") ? <option value={s.audioNodeId}>参考已断开，请重新选择</option> : null}{mediaOptions("audio")}</select></label></div>
                            <label className="block space-y-1 text-sm">声音与语气（可选）<Input aria-label={"角色 " + (i + 1) + " 声音与语气"} maxLength={500} value={s.voiceDescription} placeholder="例如：成年女声，语气平静，语速稍慢" onChange={e => patchSpeaker(s.id, { voiceDescription: e.target.value })} /></label>
                            {draft.lines.some(l => l.speakerId === s.id) ? <p className="text-xs" style={{ color: theme.node.muted }}>此角色已被台词使用，删除前请先调整对应台词。</p> : null}{error("speaker-" + i)}
                        </div>)}
                    </section>
                    {draft.mode === "singing" ? <CanvasSingingLyrics value={draft} seconds={seconds} references={references} onChange={setDraft} /> : null}
                    <section className="space-y-3" aria-label="对白顺序"><div className="flex items-center justify-between"><h3 id={prefix + "lines"} tabIndex={-1} className="font-medium">{draft.mode === "singing" ? "唱词顺序与时间" : "对白顺序"}</h3><Button size="small" disabled={!draft.speakers.length || draft.lines.length >= 80} icon={<Plus size={14} aria-hidden />} onClick={() => setDraft(d => ({ ...d, lines: [...d.lines, { id: nanoid(), speakerId: d.speakers[0]?.id || "", text: "", delivery: "on_screen" }] }))}>添加台词</Button></div><p className="text-xs" style={{ color: theme.node.muted }}>{draft.mode === "singing" ? "每句按参考音频的真实局部时间演唱，可自动对齐后校正；不要把唱词再写入画面描述。" : "默认按列表依次说，不重叠。可用上下按钮调整顺序；画面描述中无需重复台词。"}</p>{error("lines")}
                        {draft.lines.map((line, i) => <div key={line.id} className="space-y-2 rounded-xl border p-3" style={{ borderColor: theme.toolbar.border }}>
                            <div className="flex items-center justify-between gap-2"><span className="text-sm font-medium">第 {i + 1} 句</span><div className="flex gap-1"><Button size="small" aria-label={"上移第 " + (i + 1) + " 句"} disabled={i === 0} icon={<ArrowUp size={14} aria-hidden />} onClick={() => move(i, -1)} /><Button size="small" aria-label={"下移第 " + (i + 1) + " 句"} disabled={i === draft.lines.length - 1} icon={<ArrowDown size={14} aria-hidden />} onClick={() => move(i, 1)} /><Button size="small" aria-label={"删除第 " + (i + 1) + " 句"} icon={<Trash2 size={14} aria-hidden />} onClick={() => setDraft(d => ({ ...d, lines: d.lines.filter(item => item.id !== line.id) }))} /></div></div>
                            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2"><label className="space-y-1 text-sm">说话人<select className={selectClass} style={selectStyle} aria-label={"第 " + (i + 1) + " 句说话人"} value={line.speakerId} onChange={e => patchLine(line.id, { speakerId: e.target.value })}>{!draft.speakers.some(s => s.id === line.speakerId) ? <option value="">请选择说话人</option> : null}{draft.speakers.map(s => <option key={s.id} value={s.id}>{s.name || "未命名角色"}</option>)}</select></label><label className="space-y-1 text-sm">发声方式<select className={selectClass} style={selectStyle} aria-label={"第 " + (i + 1) + " 句发声方式"} value={line.delivery} onChange={e => patchLine(line.id, { delivery: e.target.value as VideoDialogue["lines"][number]["delivery"] })}>{VIDEO_DIALOGUE_DELIVERIES.map(d => <option key={d.value} value={d.value}>{d.label}</option>)}</select></label></div>
                            <label className="block space-y-1 text-sm">台词原文<Input.TextArea id={prefix + "line-" + i} aria-label={"第 " + (i + 1) + " 句台词原文"} aria-invalid={Boolean(fieldError("line-" + i))} maxLength={3000} autoSize={{ minRows: 2, maxRows: 6 }} value={line.text} onChange={e => patchLine(line.id, { text: e.target.value })} placeholder="只填这位角色实际说出的文字" /></label>
                            {advanced || draft.mode === "singing" ? <div className="flex flex-wrap items-center gap-2 text-sm"><label>开始（秒）<InputNumber aria-label={"第 " + (i + 1) + " 句开始秒数"} min={0} max={seconds} step={0.1} value={line.startSeconds} onChange={v => patchLine(line.id, { startSeconds: v ?? undefined })} /></label><label>结束（秒）<InputNumber aria-label={"第 " + (i + 1) + " 句结束秒数"} min={0} max={seconds} step={0.1} value={line.endSeconds} onChange={v => patchLine(line.id, { endSeconds: v ?? undefined })} /></label></div> : null}{error("line-" + i)}
                        </div>)}
                    </section>
                </>}
                <button type="button" className="min-h-9 text-sm underline underline-offset-4" aria-expanded={advanced} onClick={() => setAdvanced(v => !v)}>{advanced ? "收起" : "展开"}环境音、配乐和时间设置（可选）</button>
                {advanced ? <section className="space-y-3"><p className="text-xs" style={{ color: theme.node.muted }}>时间可全部留空，也可只为需要的台词填写开始和结束。已填写的时间须依次排列，不可重叠。环境音、配乐留空时不追加额外指令；留空不代表强制静音。</p><label className="block space-y-1 text-sm">环境音与动作音效<Input.TextArea id={prefix + "ambience"} aria-label="环境音与动作音效" autoSize={{ minRows: 2, maxRows: 4 }} value={draft.ambience} maxLength={3000} onChange={e => setDraft(d => ({ ...d, ambience: e.target.value }))} placeholder="例如：手机震动、轻微呼吸、衣料摩擦" /></label>{error("ambience")}<label className="block space-y-1 text-sm">背景配乐<Input.TextArea id={prefix + "music"} aria-label="背景配乐" autoSize={{ minRows: 2, maxRows: 4 }} value={draft.music} maxLength={3000} onChange={e => setDraft(d => ({ ...d, music: e.target.value }))} placeholder="例如：无配乐，或填写需要的音乐" /></label>{error("music")}</section> : null}
            </div>
        </Modal>
    </>;
}
