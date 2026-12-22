/**
 * 文件职责：从明确的人物声明生成媒体节点标题，并保留用户手动改过的标题。
 */

// Only use explicit character declarations; do not guess names from arbitrary prose.
export function characterTitleFromPrompt(prompt: string): string {
    // Restrict extraction to declaration-shaped phrases so ordinary Chinese prose cannot become a fake character title.
    const names: string[] = [];
    const name = "([\\p{Script=Han}]{2,6}|[A-Z][a-z]+(?:[ -][A-Z][a-z]+){0,2})";
    const patterns = [
        new RegExp("(?:角色名|人物名|姓名|角色|人物|主角)[称]?[ \t]*[:：][ \t]*" + name + "(?=[ \t]*(?:[，,。；;：:|｜（(\\r\\n]|$))", "gu"),
        new RegExp("(?:<Picture[ \t]+\\d+>|图片[ \t]*\\d+)[ \t]*(?::|：|defines|中的)[ \t]*" + name + "(?=[ \t]*(?:[，,：:]|即|约))", "gu"),
        new RegExp("(?:^|\\n)[ \t]*" + name + "[ \t]*[，,｜|][ \t]*(?:约[ \t]*)?\\d{1,3}[ \t]*岁", "gu"),
        new RegExp("(?:^|\\n)[ \t]*" + name + "(?:[（(](?:画外|旁白|电话|内心)[^）)\\n]*[）)])?[ \t]*[:：]", "gu"),
    ];
    const excluded = /^(?:图片|音频|视频|镜头|场景|画面|人物|角色|主角|主体|背景|参考|声音|音色|台词|对白|旁白|动作|运镜|风格|光线|光影|构图|环境|要求|注意|负面|时长|身份|性格|年龄|服装|道具|提示词|无对白|单镜|中景|近景|全景|特写|办公室|办公区|图像|描述|名称|时间|地点|外貌|发型|表情|姿态|整体|保持|使用|禁止|不要|避免|无字幕|写实|电影)/;
    const matches = patterns.flatMap((pattern) => Array.from(prompt.matchAll(pattern)));
    matches.sort((a, b) => (a.index || 0) - (b.index || 0));
    for (const match of matches) {
        const value = match[1].trim();
        if (!excluded.test(value) && !names.includes(value)) names.push(value);
    }
    return names.slice(0, 3).join("、") + (names.length > 3 ? "等" : "");
}

// An explicitly edited title always wins, even when it equals an automatic name.
export function mediaNodeTitle(prompt: string, currentTitle?: string, previousPrompt = "", titleCustomized = false): string {
    const current = currentTitle?.trim();
    if (titleCustomized && current) return current;
    const automatic = !current || /^(?:图片|Image|Generated Image)$/.test(current)
        || current === previousPrompt.slice(0, 32) || current === characterTitleFromPrompt(previousPrompt);
    return (!automatic && current) || characterTitleFromPrompt(prompt) || "图片";
}
