/**
 * 文件职责：实现共享领域逻辑中的视频、对白职责。
 */

export type VideoDialogueSpeaker = { id: string; name: string; imageNodeId?: string; audioNodeId?: string; voiceDescription?: string };
export type VideoDialogueLine = { id: string; speakerId: string; text: string; delivery: "on_screen" | "off_screen" | "telephone" | "voiceover"; startSeconds?: number; endSeconds?: number };
export type VideoDialogue = { version: 1; mode: "dialogue" | "silent" | "singing"; speakers: VideoDialogueSpeaker[]; lines: VideoDialogueLine[]; ambience?: string; music?: string };
export const VIDEO_DIALOGUE_DELIVERIES = [{ value: "on_screen", label: "画内说话" }, { value: "off_screen", label: "画外说话" }, { value: "telephone", label: "电话声音" }, { value: "voiceover", label: "旁白 / 内心独白" }] as const;
export function emptyVideoDialogue(): VideoDialogue { return { version: 1, mode: "silent", speakers: [], lines: [] }; }
export type VideoDialogueIssue = { field: string; message: string };
export function repeatedVideoDialogueInPrompt(value: VideoDialogue | undefined, prompt: string): string[] {
    if (!value || !Array.isArray(value.lines) || !prompt) return [];
    const normalize = (text: string) => text.normalize("NFKC").replace(/[\p{P}\p{S}\p{Z}\s]/gu, "").toLocaleLowerCase();
    const normalizedPrompt = normalize(prompt);
    const repeated = new Set<string>();
    for (const line of value.lines) {
        if (typeof line?.text !== "string") continue;
        const text = line.text.trim();
        const normalizedText = normalize(text);
        // One- and two-character reactions are common in visual descriptions and are too ambiguous to block reliably.
        if (Array.from(normalizedText).length >= 3 && normalizedPrompt.includes(normalizedText)) repeated.add(text);
    }
    return Array.from(repeated);
}

export function videoDialogueIssues(value: VideoDialogue | undefined, seconds?: number, references?: { nodeId: string; kind: string }[]): VideoDialogueIssue[] {
    if (!value) return [];
    const issues: VideoDialogueIssue[] = [], names = new Set<string>(), ids = new Set<string>(), lineIds = new Set<string>();
    const plain = (field: string, text: unknown, max: number) => {
        if (typeof text !== "string" || text.length > max || /<\/?d\s*>|\(S\d+\)|<(?:Subject|Picture|Audio|Video)\s+\d+>|@\[node:/i.test(text)) issues.push({ field, message: "请填写普通文字，不要填写内部编号或标签，且不要超过 " + max + " 字" });
    };
    if (value.version !== 1 || !["dialogue", "silent", "singing"].includes(value.mode) || !Array.isArray(value.speakers) || !Array.isArray(value.lines)) return [{ field: "mode", message: "角色对白配置格式无效" }];
    if (value.speakers.length > 20 || value.lines.length > 80) issues.push({ field: "mode", message: "最多支持 20 位角色、80 句台词" });
    value.speakers.forEach((s, i) => {
        if (!s || typeof s !== "object") { issues.push({field:"mode",message:"角色配置格式无效"}); return; }
        const field = "speaker-" + i, name = typeof s.name === "string" ? s.name.trim() : "";
        if (!/^[A-Za-z0-9_-]{1,80}$/.test(s.id) || ids.has(s.id) || !name || names.has(name)) issues.push({ field, message: "第 " + (i + 1) + " 位角色需要唯一名称和有效身份" });
        ids.add(s.id); names.add(name); plain(field, s.name, 500); plain(field, s.voiceDescription || "", 500);
        for (const [kind, id] of [["image", s.imageNodeId], ["audio", s.audioNodeId]]) if (id && references && !references.some(r => r.kind === kind && r.nodeId === id)) issues.push({ field, message: "角色“" + name + "”的参考已断开，请重新连接或选择" });
    });
    if (value.mode === "silent" && value.lines.length) issues.push({ field: "mode", message: "无对白模式仍有台词，请清空台词或切回角色对白" });
    if (value.mode !== "silent" && !value.lines.length) issues.push({ field: "lines", message: value.mode === "singing" ? "请填写唱词并对齐参考音频时间" : "请添加至少一句台词，或选择无对白模式" });
    let end = -1;
    value.lines.forEach((line, i) => {
        if (!line || typeof line !== "object") { issues.push({field:"lines",message:"台词配置格式无效"}); return; }
        const field = "line-" + i;
        if (!/^[A-Za-z0-9_-]{1,80}$/.test(line.id) || lineIds.has(line.id)) issues.push({ field, message: "第 " + (i + 1) + " 句身份无效或重复" });
        lineIds.add(line.id);
        if (!ids.has(line.speakerId)) issues.push({ field, message: "第 " + (i + 1) + " 句请选择说话人" });
        if (value.mode === "singing" && !value.speakers.find(s => s.id === line.speakerId)?.audioNodeId) issues.push({ field, message: "第 " + (i + 1) + " 句演唱角色需要关联参考音频" });
        if (value.mode === "singing" && (line.startSeconds === undefined || line.endSeconds === undefined)) issues.push({ field, message: "第 " + (i + 1) + " 句唱词需要真实开始和结束时间，可使用音频对齐" });
        if (value.mode === "singing" && !["on_screen", "off_screen"].includes(line.delivery)) issues.push({ field, message: "演唱请选择画内或画外发声" });
        if (typeof line.text !== "string" || !line.text.trim()) issues.push({ field, message: "第 " + (i + 1) + " 句请输入台词原文" });
        plain(field, line.text, 3000);
        if (!VIDEO_DIALOGUE_DELIVERIES.some(d => d.value === line.delivery)) issues.push({ field, message: "请选择有效发声方式" });
        if (line.startSeconds !== undefined || line.endSeconds !== undefined) {
            if (!Number.isFinite(line.startSeconds) || !Number.isFinite(line.endSeconds) || line.startSeconds! < 0 || line.endSeconds! <= line.startSeconds! || (seconds !== undefined && line.endSeconds! > seconds) || line.startSeconds! < end) issues.push({ field, message: "开始和结束时间须完整、按顺序、不重叠且不超过视频时长" });
            end = line.endSeconds ?? end;
        }
    });
    plain("ambience", value.ambience || "", 3000); plain("music", value.music || "", 3000);
    return issues;
}
