/** 为 Skill 选择界面提供任务分类、输入/产出指南和按用途搜索。 */

import type { AgentSkill } from "@/services/api/agent-skills";

export const SKILL_TASKS = [
    { id: "writing", name: "写剧本与审稿", description: "从想法到分集，补剧情、改对白、查漏洞" },
    { id: "shots", name: "分镜与人物表演", description: "把剧本变成镜头，处理运镜、情绪和连续性" },
    { id: "production", name: "短剧与动画制作", description: "按题材组织角色、场景和视频制作流程" },
    { id: "commercial", name: "广告与品牌宣传", description: "商品展示、品牌故事和剧情广告" },
    { id: "specialty", name: "音乐与风格短片", description: "歌词视觉、剪纸讲解和游戏开场" },
    { id: "other", name: "模型提示词与其他", description: "模型写法和未分类的自定义工作流程" },
] as const;

export type SkillTask = (typeof SKILL_TASKS)[number]["id"];
type SkillGuide = { task: SkillTask; goal: string; input: string; output: string; example: string; textOnly?: boolean };

// Stable system IDs keep guidance attached when an administrator renames a Skill.
// Actual names, descriptions and instructions always come from the Skill API.
const GUIDES: Record<string, SkillGuide> = {
    "agent-skill-default-15265646a8472820": {
        task: "writing", goal: "只有想法，或需要安排后续多集故事", input: "故事想法、梗概或已有剧本，以及希望规划的集数。",
        output: "故事主线、人物关系、分集大纲和跨集交接。", textOnly: true,
        example: "请根据我引用的故事材料规划短剧主线和分集大纲，标出人物关系、每集变化与跨集交接。缺失设定请明确列出，先不生成媒体。",
    },
    "agent-skill-default-32abe3d6743e6105": {
        task: "writing", goal: "已有剧本，想补情节、改对白或续写", input: "引用剧本节点，说明要修改的场次、问题和必须保留的内容。",
        output: "修改后的剧本文本及改动说明，默认保留原稿。", textOnly: true,
        example: "请优化我引用的剧本，重点检查动机、场景过渡与对白。保留人物设定和剧情方向，将修改稿另建文本节点并关联原稿，先不生成媒体。",
    },
    "agent-skill-default-efe240e4bcbe96ce": {
        task: "writing", goal: "先找出剧本问题，再决定是否改稿", input: "引用待检查的剧本；有前集设定或交接时一并提供。",
        output: "按场次列出的矛盾、漏洞、证据和修订建议。", textOnly: true,
        example: "请审查我引用的剧本，按场次列出因果、人物动机、知情顺序及连续性问题，提供原文证据与修订建议。只审查，不覆盖或改写原稿。",
    },
    "agent-skill-default-809a0a2a027f0aea": {
        task: "shots", goal: "逐镜判断固定还是运动，设计有理由的摄影机", input: "已确认剧本或分镜、机位要求、相关人物场景参考及当前时长。",
        output: "每镜固定或运动的决定与理由，以及相应构图、画内动作、路径节奏和衔接。", textOnly: true,
        example: "请为我引用的分镜逐镜判断固定机位还是运动机位并说明理由，不要求每镜都动。固定写视点、画内变化和切镜点；运动写对象、起止构图、路径节奏及停止点。保留台词、镜号和信息揭示顺序，本轮只完善文字方案，不提交媒体生成。",
    },
    "agent-skill-default-a7595934ad190eef": {
        task: "shots", goal: "剧本已定，需要拆成能制作的分镜", input: "引用本集剧本、必要人物场景设定，说明目标时长与画幅。",
        output: "按场次整理的分镜、对白估时、逐镜固定或运动的判断、起止状态及参考素材缺口。", textOnly: true,
        example: "请把我引用的剧本完善为可制作分镜，保留台词，核对总时长，补齐站位、视线、持物、起点—动作—终点及参考素材缺口。按场次创建分镜文本，暂不生成图片或视频。",
    },
    "agent-skill-default-78a80b2eacacf8a6": {
        task: "shots", goal: "知道剧情，但不知道这一场怎么拍", input: "剧情片段或场景描述；可补人物关系、画幅和参考图。",
        output: "景别、机位、构图、运镜和剪辑点方案；可按要求继续制作。", textOnly: false,
        example: "请为我引用的这一场设计镜头，说明每镜的景别、机位、人物调度、运镜目的和剪辑点。先交付镜头方案，不生成媒体。",
    },
    "agent-skill-default-611019c107e1a375": {
        task: "shots", goal: "角色表演太平，想让情绪变化更细腻", input: "人物或镜头参考，当前情绪、触发事件和最后的情绪状态。",
        output: "可观察的面部、视线、呼吸和动作节拍；可按要求生成对应画面。", textOnly: false,
        example: "请为我引用的角色镜头设计克制的情绪变化，写清触发、视线、呼吸、微表情与结束状态，保持角色身份。先给表演方案，不生成媒体。",
    },
    "agent-skill-default-2ba8f41482926f80": {
        task: "production", goal: "制作情感、甜宠、复仇等女频短剧", input: "故事或单集剧本，以及目标时长、画幅和已有素材。",
        output: "从制作稿、角色场景参考到分镜、配音与视频的分阶段方案。", textOnly: false,
        example: "请根据我引用的故事规划女频短剧制作，先梳理制作稿、角色场景素材和分镜需求，列出待确认项。本轮先做文字规划，不提交媒体生成。",
    },
    "agent-skill-default-41a6d36e6144153e": {
        task: "production", goal: "做客栈对峙、江湖决斗等古典武侠片段", input: "武侠故事、人物关系、动作意图，及已有角色和场景素材。",
        output: "古典武侠风格的调度、动作分镜及分阶段制作方案。", textOnly: false,
        example: "请将我引用的武侠片段整理成制作方案，重点设计空间、人物关系、兵器与动作节奏。先给剧本和分镜方案，不提交媒体生成。",
    },
    "agent-skill-default-83293d3d28566ec8": {
        task: "production", goal: "把故事创意做成风格化 3D 动画短片", input: "一句话创意或故事，目标时长、比例与角色参考（如有）。",
        output: "故事大纲、角色场景设定、镜头表和动画片段制作计划。", textOnly: false,
        example: "请根据我的故事创意规划一条 3D 动画短片，先确认时长、画幅与风格，再整理故事大纲、角色场景和镜头计划。本轮先规划，不生成媒体。",
    },
    "agent-skill-default-8115aad0a8159346": {
        task: "commercial", goal: "用一个小故事介绍产品或表达品牌", input: "产品或服务、真实卖点、受众、广告时长和品牌素材。",
        output: "剧情广告创意、脚本、产品露出和分镜制作方案。", textOnly: false,
        example: "请根据我提供的产品和真实卖点设计剧情广告，先给故事创意、广告脚本与分镜方案；缺少的产品事实列为待提供，不编造功效或价格，不生成媒体。",
    },
    "agent-skill-default-1a8b7d8f3d6deb1c": {
        task: "commercial", goal: "为品牌、App、门店或项目做宣传视频", input: "LOGO、产品图、界面截图等素材，以及推广重点与受众。",
        output: "品牌事实梳理、宣传方向、节拍和镜头规划，后续按需求制作。", textOnly: false,
        example: "请根据我引用的品牌素材梳理可核实信息，提出宣传方向和镜头节拍，先说明还缺哪些资料。本轮只做文字方案，不提交生成。",
    },
    "agent-skill-default-c134337f62d49dab": {
        task: "commercial", goal: "突出商品外观与材质，做简洁产品广告", input: "商品图、款式和真实卖点，目标时长、画幅与风格。",
        output: "产品展示文案、锚定图需求与文字卡点分镜方案。", textOnly: false,
        example: "请根据我引用的商品图规划极简产品广告，先确认款式、时长和画幅，再给产品展示文案与分镜。保留真实产品外观，本轮不生成媒体。",
    },
    "agent-skill-default-59dc581da84a3ffe": {
        task: "specialty", goal: "围绕音乐和歌词设计 MV 视觉与贴字", input: "音乐、歌词，以及可确认的节拍或人声时间点；参考图可选。",
        output: "MV 概念、歌词视觉、分镜与时间点方案；并非合成字幕开关。", textOnly: false,
        example: "请根据我提供的音乐、歌词和时间点设计 MV 视觉与贴字方案。无法确认的节拍明确标注，不假称已分析音频；先出分镜与文字方案，不生成媒体。",
    },
    "agent-skill-default-7fe5211ac86201df": {
        task: "specialty", goal: "把知识或故事做成剪纸拼贴风格讲解", input: "讲解主题或原文，目标时长和参考素材（如有）。",
        output: "剪纸拼贴风格的讲解结构、视觉设定和镜头计划。", textOnly: false,
        example: "请根据我提供的主题设计剪纸定格讲解短片，先给内容结构、画面元素、动作节拍和分镜，标明素材缺口，不提交媒体生成。",
    },
    "agent-skill-default-69e05ad71b2080fe": {
        task: "specialty", goal: "制作双人合作游戏的菜单或开场概念动画", input: "两位玩家名称、游戏名、目标风格，角色参考图可选。",
        output: "角色化菜单首图方案、信息卡布局及开场视频计划。", textOnly: false,
        example: "请根据我提供的两位玩家名称、游戏名和风格规划合作游戏开场，先设计角色、菜单布局与事件节奏。本轮先给方案，不生成媒体，也不开发可玩游戏。",
    },
    "agent-skill-default-99009a86590207ed": {
        task: "other", goal: "把已经确定的镜头写成 MiniMax H3 提示词", input: "已确认的镜头描述、台词、参考素材与 H3 生成模式。",
        output: "对应生成模式的结构化提示词，区分画面、对白、环境声和音乐。", textOnly: true,
        example: "请把我引用的已确认镜头改写成对应 H3 模式的完整提示词，保留台词与素材对应关系，区分表演描述和实际对白。本轮只写提示词，不创建或提交视频。",
    },
};

export function getSkillGuide(skill: AgentSkill): SkillGuide {
    if (skill.source === "system" && GUIDES[skill.id]) return GUIDES[skill.id];
    // 用户或未来 Skill 不继承内置系统承诺，只从其名称/说明推断最宽泛的任务类别。
    const text = `${skill.name} ${skill.description}`;
    const task: SkillTask = /广告|品牌|产品宣传/.test(text) ? "commercial"
        : /分镜|镜头|运镜|表情|表演/.test(text) ? "shots"
        : /剧本|对白|故事开发|分集|审稿/.test(text) ? "writing"
        : /短剧|动画制作/.test(text) ? "production"
        : /音乐|MV|剪纸|游戏开场/.test(text) ? "specialty" : "other";
    return { task, goal: skill.description || "查看技能说明，确认是否适合当前任务", input: "提供本次目标及需要处理的文本或素材节点；具体要求见技能原文。", output: "以技能描述、原文和本次指令为准。", example: `请先说明「${skill.name}」适合处理什么、需要我提供哪些材料、会交付什么，再结合我引用的内容给出方案。本轮先分析，不创建节点或提交生成。` };
}

export function matchesSkillSearch(skill: AgentSkill, query: string) {
    const guide = getSkillGuide(skill);
    const task = SKILL_TASKS.find((item) => item.id === guide.task)!;
    // 同时检索用途、输入和交付说明，用户不必知道 Skill 的官方名称。
    const text = [skill.name, skill.description, guide.goal, guide.input, guide.output, task.name, task.description].join(" ").toLowerCase();
    return query.trim().toLowerCase().split(/\s+/).every((word) => text.includes(word));
}
