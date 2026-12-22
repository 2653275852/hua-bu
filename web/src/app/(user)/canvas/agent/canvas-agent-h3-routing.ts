/** 根据当前用户请求和视频节点后端，决定是否读取 H3 专属工作流规则。 */

import type { CanvasAgentContext } from "./canvas-agent-context";

const H3_CHANNEL = "deployed-h3-comfy";
const H3_NAME = /\bh3(?:-[1-5])?\b/i;

export function shouldLoadH3WorkflowRules(userText: string, context: CanvasAgentContext) {
    // Route on the current request, never on old scripts, checkpoints or merely
    // installed workflows. Negated production clauses must not activate H3.
    const text = userText.replace(/(?:不要|不用|无需|不需要|暂不|先不|别)(?:再|进行|任何|自动|直接|马上|立即|去|做|\s)*(?:创建|生成|制作|提交|重做|重试)[^，。；\n]*/g, "");
    const explicitH3 = H3_NAME.test(text);
    const videoOperation = /(?:生成|创建|制作|规划|重做|重试|续写|延长|精修|重绘|提交).{0,16}(?:视频|片段|视频节点)|(?:视频|视频节点).{0,16}(?:生成|创建|重做|重试|续写|延长|精修|重绘)|(?:按|根据).{0,24}分镜.{0,12}(?:生成|创建|制作)|生视频|图生视频|文生视频|首尾帧|数字人|视频提示词/.test(text);
    const technical = /工作流|参数|提示词|排查|报错|失败|卡住|排队|进度|没声音|无声|音色|参考图|参考素材|分辨率|画质|时长|帧率/.test(text);
    const continuation = /继续|接着|重试|重新生成|重做|生成|创建|提交/.test(text);
    const targets = context.nodes.filter((node) => node.type === "video" && (context.selectedNodeIds.includes(node.id) || userText.includes(node.id)));
    const h3Targets = targets.some((node) => node.workflowRef?.channelId === H3_CHANNEL);
    const currentH3 = context.generation.videoWorkflowRef?.channelId === H3_CHANNEL;
    const arrangementOnly = /改名|名称|重命名|移动|分组|整理|排列|保存素材|删除节点|合成|拼接|烧录字幕|加字幕/.test(text) && !videoOperation && !/工作流|生成参数|生成失败/.test(text);
    if (arrangementOnly) return false;
    if (explicitH3) return videoOperation || technical || continuation || /规划|适配|设计/.test(text);
    // An explicitly named other model takes precedence over the current default.
    if (/(?:使用|改用|换成|用)\s*(?:API|可灵|Kling|Sora|Veo|即梦|Seedance|Wan|万相|Runway)/i.test(text)) return false;
    if (targets.length) return h3Targets && (videoOperation || technical || continuation);
    return currentH3 && (videoOperation || technical && /视频/.test(text) || (/^(?:继续|接着|开始|生成吧|开始生成)[吧啊\s。！!]*$/.test(text) && context.agentState.phase === "video"));
}

export function isH3VideoAction(action: { name: string; arguments: Record<string, unknown> }, context: CanvasAgentContext) {
    if (action.name !== "generate_video") return false;
    const backend = action.arguments.videoBackend;
    if (backend === "api") return false;
    return typeof backend === "string" && /^h3-[1-5]$/.test(backend)
        || (!backend || backend === "current") && context.generation.videoWorkflowRef?.channelId === H3_CHANNEL;
}
