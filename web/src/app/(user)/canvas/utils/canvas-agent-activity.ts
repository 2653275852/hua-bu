/** 将真实的助手活动映射为展示角色；不改变工具调用、Skill 加载或执行阶段。 */

export type CanvasAgentActivityRole = "assistant" | "canvas" | "writer" | "image" | "storyboard" | "camera" | "director" | "assets" | "video" | "audio" | "editor" | "knowledge";

const roleNames: Record<CanvasAgentActivityRole, string> = {
    assistant: "创作智能体",
    canvas: "画布智能体",
    writer: "编剧智能体",
    image: "美术智能体",
    storyboard: "分镜智能体",
    camera: "运镜智能体",
    director: "导演智能体",
    assets: "资产智能体",
    video: "视频智能体",
    audio: "声音智能体",
    editor: "剪辑智能体",
    knowledge: "资料智能体",
};

export function canvasAgentActivity(activity?: string, status?: string, skillNames: string[] = []) {
    const operation = activity?.trim() || (status === "thinking" ? "正在理解你的创作需求" : "正在处理当前任务");
    const skills = [...new Set(skillNames.map((name) => name.trim()).filter(Boolean))];
    const skillText = skills.join("、");
    let skillRole: CanvasAgentActivityRole | undefined;
    if (/AI电影镜头设计师|导演方案|导演设计|导演手册/.test(skillText)) skillRole = "director";
    else if (/分镜|故事板|storyboard/i.test(skillText)) skillRole = "storyboard";
    else if (/运镜|镜头语言|摄影|表演辅助/.test(skillText)) skillRole = "camera";
    else if (/剧本|编剧|剧情|改编/.test(skillText)) skillRole = "writer";
    else if (/角色|场景|道具|资产/.test(skillText)) skillRole = "assets";
    else if (/唱歌|演唱|声音|音频|配音|音色/.test(skillText)) skillRole = "audio";
    else if (/合成|剪辑|成片/.test(skillText)) skillRole = "editor";
    else if (/图片|美术|生图|视觉/.test(skillText)) skillRole = "image";
    else if (/视频|镜头/.test(skillText)) skillRole = "video";
    let role: CanvasAgentActivityRole = "assistant";
    // 优先按正在执行的动作分类，未知或 Runtime 自带的状态原样保留，不推断已经开始生成。
    if (/成片|合成|剪辑/.test(operation)) role = "editor";
    else if (/歌声|唱词|歌词|音色|音频节点|配音/.test(operation)) role = "audio";
    else if (/图片节点|图片编辑|生图|绘图/.test(operation)) role = "image";
    else if (/视频节点|视频生成/.test(operation)) role = "video";
    else if (/分镜|故事板/.test(operation)) role = "storyboard";
    else if (/运镜|镜头语言/.test(operation)) role = "camera";
    else if (/主剧本|剧本|文本节点/.test(operation)) role = "writer";
    else if (/Skill|技能|资料|搜索|检索/i.test(operation)) role = "knowledge";
    else if (/画布|节点|连线|分组|生成配置|模型与工作流|任务状态|媒体任务|创作进度/.test(operation) && !/理解|思考/.test(operation)) role = "canvas";
    // 正在写文字或思考时沿用本轮实际提供/成功读取的专业 Skill；媒体提交仍显示真实执行职责。
    if (skillRole && (["assistant", "canvas", "writer"].includes(role) || (role === "image" && ["storyboard", "assets", "image"].includes(skillRole)))) role = skillRole;
    return { role, name: roleNames[role], operation, skills };
}
