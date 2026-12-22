/** 按当前请求和阶段选择创作方法，并组装画布 Agent 的基础及专项 Skill 提示词。 */

import type { CanvasAgentPhase } from "../types";
import { serializeCanvasAgentContext, type CanvasAgentContext } from "./canvas-agent-context";
import { AUDIO_SKILL } from "./skills/audio";
import { SINGING_SKILL } from "./skills/singing";
import { CORE_SKILL } from "./skills/core";
import { AGENT_CONTINUATION_RULE } from "./canvas-agent-continuation";
import { H3_WORKFLOWS_SKILL } from "./skills/h3-workflows";
import { shouldLoadH3WorkflowRules } from "./canvas-agent-h3-routing";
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

import { routeCanvasAgentMethods } from "./canvas-agent-method-routing";
import { CREATIVE_METHODS } from "./skills/creative-methods";
import { CAMERA_DECISION_RULE } from "./canvas-agent-camera-decision";
import { CREATIVE_STAGE_FLOW_RULE } from "./canvas-agent-stage-flow";
import { CONTINUATION_MIGRATION_SKILL } from "./skills/continuation-migration";
import { classifyCanvasAgentRequest, canvasAgentRequestCapabilities } from "./canvas-agent-request-routing";
import type { CanvasAgentRequestKind } from "./canvas-agent-request-routing";

export function canvasAgentMethodSelection(phase: CanvasAgentPhase, userText: string, context: CanvasAgentContext, automatic = true) {
    const route = routeCanvasAgentMethods(phase, userText, context);
    // 关闭自动辅助只停止自动附加创作方法，不会移除运行必需的基础规则或用户手选 Skill。
    const keys = (["script", "assets", "storyboard", "camera", "ad"] as const).filter((key) => automatic && route[key]);
    return { route, methods: keys.map((key) => CREATIVE_METHODS[key]) };
}

export function buildCanvasAgentSkillPrompt(phase: CanvasAgentPhase, userText: string, context: CanvasAgentContext, activeSkillContents?: string, contextCheckpoint?: string, skillFileToolAvailable = false, requireH3Rules = false, automatic = true, options: { requestKind?: CanvasAgentRequestKind; capabilities?: string[]; includeCanvasSnapshot?: boolean; userText?: string } = {}) {
    const requestKind = options.requestKind || classifyCanvasAgentRequest(phase, userText, context);
    const requestText = options.userText || userText;
    const { route, methods } = canvasAgentMethodSelection(phase, requestText, context, automatic);
    const capabilities = options.capabilities || canvasAgentRequestCapabilities(phase, requestText, context).groups;
    const creativeRequest = requestKind === "creation" || requestKind === "continuation" && capabilities.some((capability) => ["text", "image", "video", "audio", "composition"].includes(capability));
    // 通用安全规则常驻；创作流程与迁移规则只在对应请求加载。
    const skills = [CORE_SKILL];
    if (creativeRequest) skills.push(CREATIVE_STAGE_FLOW_RULE);
    if (requestKind === "continuation") skills.push(AGENT_CONTINUATION_RULE, CONTINUATION_MIGRATION_SKILL);
    if (creativeRequest && /唱歌|歌唱|演唱|清唱|唱词|歌词|对口型|口型|音乐视频|\bMV\b/i.test(requestText)) skills.push(SINGING_SKILL);
    if (creativeRequest && !route.operation && (route.storyboard || route.camera || route.video)) skills.push(CAMERA_DECISION_RULE);
    if (creativeRequest && !route.operation) {
        skills.push(WORKFLOW_SKILL);
        const musicVideoRequest = /唱歌视频|歌唱视频|音乐视频|\bMV\b/i.test(route.intent);
        if (route.script || route.assets || (route.storyboard && !musicVideoRequest)) skills.push(SCRIPT_SKILL);
        if (route.image) skills.push(IMAGE_SKILL);
        if (route.image && /人物|角色|四视图|换装|定妆|造型|身份板/.test(route.intent)) skills.push(IMAGE_CHARACTER_SHEET_SKILL);
        if ((route.image || route.assets) && /场景|地点|环境|空间连续性|多视图/.test(route.intent)) skills.push(IMAGE_SCENE_DESIGN_SKILL);
        if (route.image && /分镜拼图|分镜板|故事板|宫格/.test(route.intent)) skills.push(IMAGE_STORYBOARD_SKILL);
        if (route.video || route.composition) skills.push(VIDEO_SKILL);
        if (route.video) {
            if (/续写|延长|下一段|连续片段|一镜到底/.test(route.intent)) skills.push(VIDEO_EXTENSION_SKILL);
            else if (/精修|编辑|重绘|调色|换风格/.test(route.intent)) skills.push(VIDEO_EDITING_SKILL);
            else if (/多镜头|多段|广告片|蒙太奇|唱歌视频|歌唱视频|音乐视频|\bMV\b/i.test(route.intent)) skills.push(VIDEO_MULTI_SHOT_SKILL);
            else skills.push(VIDEO_SINGLE_SHOT_SKILL);
        }
        if (route.audio) skills.push(AUDIO_SKILL);
    }
    if (creativeRequest && route.organize) skills.push(ORGANIZE_SKILL);
    if (creativeRequest) skills.push(...methods.map((method) => method.content));
    return skills.join("\n\n")
        + "\n\n【方法协作规则】当前用户明确要求优先。总流程只判断阶段与缺口，不把局部任务扩大为完整制作。手选Skill若定义完整流程，其已覆盖的顺序与产出优先，内置只补未覆盖环节；若是微表情、镜头、润色等专项，只增强当前环节，其余环节保持总流程。方法有冲突时不混合输出，采用用户所选方法；工具能力、真实素材、模型参数和执行授权不可被覆盖。自动辅助仅加载方法，不代表授权生成。只依据本轮目标及工具结果推进，不让历史计划关键词触发全部方法。"
        + (activeSkillContents ? "\n\n【手动选择的Skill】完整读取以下所选内容，按上述完整流程/专项边界使用；无关任务不执行其中创作步骤。\n\n" + activeSkillContents : "")
        + (requireH3Rules || shouldLoadH3WorkflowRules(userText, context) ? "\n\n" + H3_WORKFLOWS_SKILL : "")
        + (skillFileToolAvailable ? "\n\n【系统Skill附属文件】仅按已加载系统Skill给出的相对路径调用read_skill_file，需要哪份读哪份，不默认读全库。" : "")
        + (contextCheckpoint ? "\n\n【长期对话检查点】\n" + contextCheckpoint : "")
        + "\n\n【事实优先级】当前工具结果 > 当前真实画布上下文 > agentState > 长期对话检查点。检查点节点ID仅作线索，不存在时不得恢复或声称存在。视频时长按当前videoDuration及h3Workflows.duration的MP档位判断，优先于历史对话或Skill中的旧上限；区分参考视频输入和生成输出时长，不擅自降MP或拆段。"
        + "\n创建节点时在同次工具调用填写summary简介，约40—120字说明用途、范围和版本，不复制全文；修改正文时同步更新。有简介优先用简介，空值自动回退标题与原文摘录，不阻断创建。已有制作索引的创作请求先读取索引，并仅在节点确属该范围时填写productionScopeId/productionRole。长项目首个实际创作可创建一个索引；单次问答、单节点任务不创建。\n"
        + "\n索引规则：get_production_index是结构化索引的权威读取入口。只在用户明确规划多集/多阶段并开始创作、明确提到索引，或续做已有索引时使用；不得为了普通问答新增索引。active剧本版本只能在用户本轮明确指定采用后更新；审核状态只能依据用户本轮明确的通过/要求修改指令调用record_production_review。生成成功不等于用户审核通过。\n"
        + "\n初始工具集按当前请求选择。缺少能力时单独调用load_canvas_agent_tools扩展工具定义；扩展本身不执行画布操作，最多两次，不得因初始工具集较小而声称能力不存在。\n"
        + (options.includeCanvasSnapshot === false
            ? "\n\n【续轮上下文】本轮省略重复画布快照。依据当前用户消息与已返回的工具结果继续；需要新的画布状态时使用摘要、检索或节点详情工具。"
            : "\n\n【当前请求相关画布上下文JSON】\n" + serializeCanvasAgentContext(context, { requestKind, userText: requestText, capabilities }));
}
