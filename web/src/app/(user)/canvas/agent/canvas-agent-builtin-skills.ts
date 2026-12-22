/** 汇集画布 Agent 可按需读取的内置 Skill 内容、名称和目录说明；不负责意图路由。 */

import type { CanvasAgentLibrarySkill } from "./canvas-agent-skill-library";
import { AUDIO_SKILL } from "./skills/audio";
import { SINGING_SKILL } from "./skills/singing";
import { CORE_SKILL } from "./skills/core";
import { CREATIVE_METHODS } from "./skills/creative-methods";
import { H3_WORKFLOWS_SKILL } from "./skills/h3-workflows";
import { IMAGE_SKILL } from "./skills/image";
import { IMAGE_CHARACTER_SHEET_SKILL } from "./skills/image-character-sheet";
import { IMAGE_SCENE_DESIGN_SKILL } from "./skills/image-scene-design";
import { IMAGE_STORYBOARD_SKILL } from "./skills/image-storyboard";
import { ORGANIZE_SKILL } from "./skills/organize";
import { SCRIPT_SKILL } from "./skills/script";
import { VIDEO_SKILL } from "./skills/video";
import { VIDEO_EDITING_SKILL } from "./skills/video-editing";
import { VIDEO_EXTENSION_SKILL } from "./skills/video-extension";
import { VIDEO_MULTI_SHOT_SKILL } from "./skills/video-multi-shot";
import { VIDEO_SINGLE_SHOT_SKILL } from "./skills/video-single-shot";
import { WORKFLOW_SKILL } from "./skills/workflow";
import { CONTINUATION_MIGRATION_SKILL } from "./skills/continuation-migration";

// Catalog registration only: reuse the normal Agent's source text, with no intent routing.
const entries = [
    ["core", "画布创作公共执行手册", "现有普通 Agent 的创作约定、引用、工具和恢复规则。包含其默认创作流程，按需阅读。", CORE_SKILL],
    ["workflow", "总创作流程", "统筹故事、剧本、宣传片和多镜头项目的阶段、缺口与交接。", WORKFLOW_SKILL],
    ["script", "剧情与剧本", "故事写作、局部改写、拆镜头、角色与视觉锚点提取。", SCRIPT_SKILL],
    ["image", "图片与视觉资产", "角色、产品、场景、图片编辑、关键帧与分镜的画布执行方法。", IMAGE_SKILL],
    ["image-character-sheet", "角色四视图设定", "视频角色的身份、服装、体型和多视角参考设定。", IMAGE_CHARACTER_SHEET_SKILL],
    ["image-scene-design", "连续性场景设计", "空间、出入口、主光、多机位参考与地点状态变体。", IMAGE_SCENE_DESIGN_SKILL],
    ["image-storyboard", "分镜拼图与视频转译", "多面板故事板、构图审核以及分镜图到视频的引用方法。", IMAGE_STORYBOARD_SKILL],
    ["video", "视频与镜头", "视频节点的简洁源提示词、媒体引用、声音和模型能力边界；创建阶段不做官方 H3 最终改写。", VIDEO_SKILL],
    ["video-single-shot", "单镜头提示词", "一个主要动作节拍的连续镜头、动作与摄影机描述。", VIDEO_SINGLE_SHOT_SKILL],
    ["video-multi-shot", "多镜头视频", "一个视频片段内部的多镜头、广告、MV 和分镜动画。", VIDEO_MULTI_SHOT_SKILL],
    ["video-extension", "视频续写", "已有视频的延长、前传、连续片段和真实依赖链。", VIDEO_EXTENSION_SKILL],
    ["video-editing", "视频编辑与重绘", "基于真实源视频进行局部修改、替换、重绘和动作改写。", VIDEO_EDITING_SKILL],
    ["audio", "声音与独立朗读", "角色音色、旁白、对白、声音样本和独立音频节点。", AUDIO_SKILL],
    ["singing", "参考音频演唱", "上传原唱＋主题制作视频，识别／对齐唱词时间，填写singing角色和唱词；成片默认保留原唱/转换人声与原伴奏。", SINGING_SKILL],
    ["organize", "画布分组与整理", "语义分组、参考集、章节和画布布局整理。", ORGANIZE_SKILL],
    ["h3-workflows", "部署版视频工具协议", "配置中开放的工作流与参数选择；统一选择 h3-1 优化版多参考生成，不负责官方 H3 提示词改写。", H3_WORKFLOWS_SKILL],
    ["continuation-migration", "长项目续做与画布迁移", "长项目制作索引、剧本版本核对、续做范围选择和迁移后的节点引用校验。", CONTINUATION_MIGRATION_SKILL],
    ...Object.entries(CREATIVE_METHODS).map(([id, method]) => ["method-" + id, method.name, {
        script: "剧本创作、小说改编、事实保留与分集交接的精炼方法。",
        assets: "人物别名、场景空间、道具和状态连续性的精炼提取方法。",
        storyboard: "分镜叙事职责、空间轴线、对白时长和跨镜连续性设计。",
        camera: "运镜、景别、构图、表演、光线和镜头承接。",
        ad: "产品广告的受众、卖点、使用证据和品牌落点。",
    }[id as keyof typeof CREATIVE_METHODS]!, method.content]),
] as const;

export function getCanvasAgentBuiltinSkills(): CanvasAgentLibrarySkill[] {
    return entries.map(([id, name, description, content]) => ({
        id: "canvas-builtin-" + id, source: "builtin", name, description, content, enabled: true, hasFiles: false,
    }));
}
