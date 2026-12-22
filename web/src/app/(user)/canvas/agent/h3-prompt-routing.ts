/** 判定 H3 提示词是否需要多段工作流，并校验官方提示词结构及对白标签。 */

export function h3PromptNeedsSegments(prompt: string) {
    // 单镜头可包含摄影机运动；只有多段时间线、多个镜头/节拍或明确转场才路由到分段工作流。
    const text = prompt.trim();
    if (!text) return false;
    const timelineRanges = text.match(/(?:^|\n)\s*\d+(?:\.\d+)?\s*(?:秒)?\s*[–—~～-]\s*\d+(?:\.\d+)?\s*秒/gm) || [];
    if (timelineRanges.length >= 2) return true;
    if (/(?:连续分段|分段生成|逐段生成|多段叙事|多个时间段|明确时间线|段落间)/.test(text)) return true;
    if (/[二三四五六七八九十\d]+(?:个|段)(?:内部)?(?:镜头|节拍|阶段|场景|叙事)/.test(text)) return true;
    if (/(?:叠化到|场景切换|镜头切换|转场到)/.test(text)) return true;
    return /(?:切到|切入|切至|转到)/.test(text);
}

const H3_BASE_PROMPT_FIELDS = ["integrated_multimodal_description:"] as const;
const H3_REFERENCE_PROMPT_FIELDS = ["subject_definitions:", "summary:", "retention_analysis:", "detailed_description:"] as const;

function fieldsInOrder(text: string, fields: readonly string[]) {
    let cursor = -1;
    for (const field of fields) {
        const index = text.indexOf(field, cursor + 1);
        if (index < 0) return false;
        cursor = index;
    }
    return true;
}

export function h3OfficialPromptError(prompt: string, mode: "image" | "reference" | "digital_human", spokenText?: string) {
    const text = prompt.trim();
    const referenceMode = mode === "reference" || mode === "digital_human";
    const fields = referenceMode ? H3_REFERENCE_PROMPT_FIELDS : H3_BASE_PROMPT_FIELDS;
    if (!fieldsInOrder(text, fields)) {
        return referenceMode
            ? "H3 参考生成提示词必须按官方顺序完整包含 subject_definitions、summary、retention_analysis、detailed_description 四个字段（声音和配乐分区可选）"
            : "H3 基础/关键帧提示词必须按官方顺序完整包含 integrated_multimodal_description 字段（声音和配乐分区可选）";
    }
    // 不要求静音/纯动作提示词伪造对白标签；只有原文或提示词明确包含发声意图时才校验说话人结构。
    const hasSpeechCue = Boolean(spokenText?.trim()) || /(?:开口|说道|说：|回应：|回答：|旁白|台词|says?|replies?|voiceover)/i.test(text);
    if (hasSpeechCue && !/<d>\s*\[[^\]\r\n]+\][\s\S]*?<\/d>/.test(text)) return "H3 对白必须写入 <d>[Chinese] ...</d>，不能只用中文冒号或引号标记台词";
    if (hasSpeechCue && !/\(S\d+(?:\s*,\s*S\d+)*\)/.test(text)) return "H3 每个实际发声人物必须分配并复用稳定的 (S1)、(S2) 说话人编号";
    if (referenceMode && !/<(?:Subject|Picture|Video|Audio)\s+\d+>/.test(text)) return "H3 参考生成必须使用 <Subject N>、<Picture N>、<Video N> 或 <Audio N> 官方引用标签";
    return "";
}
