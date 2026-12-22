/** 将用户当前请求路由到剧本、资产、分镜、运镜和媒体制作方法，遵守当前阶段边界。 */

import type { CanvasAgentPhase } from "../types";
import type { CanvasAgentContext } from "./canvas-agent-context";
import { isExplicitFullEpisodeProductionRequest } from "./canvas-agent-stage-flow";

export function routeCanvasAgentMethods(phase: CanvasAgentPhase, userText: string, context: CanvasAgentContext) {
    const text = userText.trim();
    const fullEpisodeProduction = isExplicitFullEpisodeProductionRequest(text);
    // 先移除明确否定的媒体生成动作，防止“不要生成视频，只改剧本”触发视频方法。
    const intent = text.replace(/(?:不要|不需要|别|暂不)(?:生成视频|生视频|生成图片|生图|配音|生成音频)[，,。；;\s]*/g, "");
    const selected = context.nodes.filter((node) => context.selectedNodeIds.includes(node.id));
    // Explicit current work outranks stale phase/brief. Only an ambiguous continuation uses phase.
    const continuing = /^(?:继续|继续吧|下一步|接着做|开始吧|开始|按计划继续)[。！!\s]*$/.test(text);
    const operation = /改名|重命名|节点名称|移动节点|删除节点|排队|任务状态|进度|余额|报错|为什么.*失败|保存素材|整理画布|排列节点/.test(text)
        || /截帧|截取.{0,8}(?:首帧|尾帧|当前帧)/.test(text) && !/生成视频|生视频|图生视频|续写|延长|制作.*视频/.test(text);
    const image = /生图|生成.{0,5}(?:图片|参考图|角色图|场景图)|改图|换装|定妆|四视图|身份板|角色板|人物设定图|关键帧|分镜拼图|设定图/.test(intent);
    const video = /生成视频|视频生成|生视频|文生视频|图生视频|创建视频|视频节点|渲染镜头|生成片段|视频精修|视频续写|唱歌视频|歌唱视频|音乐视频|\bMV\b|让.+动起来/.test(intent) && !/不要(?:生成视频|生视频)/.test(intent);
    const audio = /配音|音色|朗读|生成音频|声音样本|语音生成|唱歌|歌唱|演唱|原唱/.test(intent);
    const composition = /合成|拼接|导出成片|烧字幕|添加字幕/.test(intent);
    const musicVideo = video && /唱歌视频|歌唱视频|音乐视频|\bMV\b/i.test(intent);
    const storyboard = musicVideo || /拆.*镜头|拆.*分镜|分镜|镜头设计|镜头表|导演调度|场面调度|轴线|越轴|正反打|剪辑点/.test(intent);
    const assets = /提取.*(?:角色|人物|场景|道具)|角色设定|人物设定|人物小传|资产表|场景设定|场景参考|环境设定|环境参考|空间连续性|场景多视图|地点多视图|角色参考|道具设定/.test(intent);
    const script = /剧本|故事|创意|梗概|小说|改编|分集|短剧|对白|台词|广告|宣传片|从零|从头开始/.test(intent) && !(image || video || audio || composition || storyboard || assets);
    const explicit = image || video || audio || composition || storyboard || assets || script;
    const usePhase = continuing && !operation;
    const target = !explicit && !operation && /这个|选中|重试|生成|修改|优化/.test(text);
    return {
        operation,
        script: !operation && (fullEpisodeProduction || script || (usePhase && ["intake", "concept", "script"].includes(phase))),
        assets: !operation && (fullEpisodeProduction || assets || (usePhase && phase === "references")),
        storyboard: !operation && (fullEpisodeProduction || storyboard || (usePhase && ["breakdown", "storyboard"].includes(phase))),
        image: !operation && (fullEpisodeProduction || image || (usePhase && phase === "references") || (target && selected.some((n) => n.type === "image" || n.type === "panorama"))),
        video: !operation && (fullEpisodeProduction || video || (usePhase && phase === "video") || (target && selected.some((n) => n.type === "video"))),
        audio: !operation && (audio || (usePhase && phase === "audio") || (target && selected.some((n) => n.type === "audio"))),
        composition: !operation && composition,
        camera: !operation && (storyboard || (usePhase && ["breakdown", "storyboard"].includes(phase)) || /导演|运镜|表演|微表情|景别|机位|构图|视线|光影/.test(text)),
        ad: !operation && /广告|产品宣传|品牌片|TVC/i.test(text),
        organize: fullEpisodeProduction || /分组|整理画布|排列节点|布局/.test(text),
        intent,
    };
}
