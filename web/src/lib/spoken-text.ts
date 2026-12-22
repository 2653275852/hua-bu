/**
 * 文件职责：实现共享领域逻辑中的spoken、text职责。
 */

const SPEAKER_LINE = /^\s*(?:[-*•]\s*)?(?:[【\[]\s*)?([^：:\r\n]{1,24}?)(?:\s*[】\]])?\s*[：:]\s*(.*?)\s*$/u;

const GENERIC_SPEAKERS = /^(?:旁白|画外音|内心|独白|解说|主持人|角色\s*\d*|speaker\s*\d*|s\d+)$/iu;
const ROLE_SUFFIX = /(?:经理|老板|总监|主管|同事|客户|老师|医生|护士|警察|师傅|父亲|母亲|爸爸|妈妈|爷爷|奶奶|哥哥|姐姐|弟弟|妹妹|男孩|女孩|男人|女人)$/u;
const NON_SPEAKER_LABELS = /^(?:时间|地点|场景|画面|动作|镜头|运镜|声音|音效|音乐|光线|色彩|风格|负面|说明|备注|提示|字幕|台词|对白|旁白内容|要求|参数|时长|比例|分辨率)$/u;

function likelySpeaker(label: string) {
    const value = label.trim().replace(/\s*[（(]\s*S\d+\s*[)）]\s*$/iu, "").trim();
    if (!value || NON_SPEAKER_LABELS.test(value) || /[，。！？；,.!?;<>]/u.test(value)) return false;
    if (GENERIC_SPEAKERS.test(value) || ROLE_SUFFIX.test(value)) return true;
    if (/^[\p{Script=Han}·・]{2,6}$/u.test(value)) return true;
    return /^(?:[A-Za-z][A-Za-z0-9_-]*)(?:\s+[A-Za-z][A-Za-z0-9_-]*){0,2}$/u.test(value);
}

/**
 * spokenText is an alignment transcript, not a screenplay. Remove leading
 * speaker labels while preserving line order and the exact words spoken.
 */
export function normalizeSpokenText(value?: string | null) {
    const lines = String(value || "").replace(/\r\n?/g, "\n").split("\n");
    const parsed = lines.map((line) => {
        const match = line.match(SPEAKER_LINE);
        return match ? { line, label: match[1].trim(), dialogue: match[2].trim() } : { line, label: "", dialogue: "" };
    });
    return parsed
        .map((item) => item.label && item.dialogue && likelySpeaker(item.label) ? item.dialogue : item.line.trim())
        .filter(Boolean)
        .join("\n")
        .trim();
}
