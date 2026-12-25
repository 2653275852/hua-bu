/** Versioned scene contract. Provider, model and protocol remain independent. */
export type SceneId = "drama" | "marketing";
export const stages = ["brief", "concept", "script", "storyboard", "references", "media", "composition", "review"] as const;
export type Stage = typeof stages[number];
export const sceneNames = { drama: "短剧", marketing: "营销广告" } as const;
export const stageNames: Record<Stage,string> = { brief:"需求",concept:"创意",script:"剧本",storyboard:"分镜",references:"参考资产",media:"视频与声音",composition:"合成",review:"交付检查" };
export type SceneWorkflow = {
    schemaVersion: 1; templateVersion: 1; id: string; sceneId: SceneId;
    stage: Stage; revision: number; brief: string;
    approvedStages: Stage[]; continuous: boolean;
};
export function newWorkflow(sceneId: SceneId, id: string): SceneWorkflow {
    return { schemaVersion:1, templateVersion:1, id, sceneId, stage:"brief", revision:0, brief:"", approvedStages:[], continuous:false };
}
export function advanceWorkflow(flow: SceneWorkflow): SceneWorkflow {
    const i=stages.indexOf(flow.stage);
    if(i<0 || i===stages.length-1) return flow;
    return {...flow, stage:stages[i+1], revision:flow.revision+1, approvedStages:[...new Set([...flow.approvedStages,flow.stage])]};
}
export function reviseWorkflow(flow: SceneWorkflow, stage: Stage): SceneWorkflow {
    const i=stages.indexOf(stage);
    if(i>stages.indexOf(flow.stage)) throw new Error("请先确认当前阶段");
    return {...flow,stage,revision:flow.revision+1,approvedStages:flow.approvedStages.filter(s=>stages.indexOf(s)<i)};
}
export function workflowGuard(flow: SceneWorkflow | undefined, tool: string): string | undefined {
    if(!flow || flow.continuous) return;
    const minimum = /^(generate_image|edit_image)$/.test(tool) ? "references"
        : /^(generate_video|generate_audio|convert_singing_voice)$/.test(tool) ? "media"
        : /^(create_composition_node|arrange_composition_clips)$/.test(tool) ? "composition" : undefined;
    if(minimum && stages.indexOf(flow.stage)<stages.indexOf(minimum as Stage))
        return "当前处于"+stageNames[flow.stage]+"阶段，请先审核当前成果并确认进入所需阶段，或明确开启连续制作。";
}
export function workflowPrompt(flow: SceneWorkflow): string {
    const goal=flow.sceneId==="marketing"
        ? "以品牌/商品、受众、目标、渠道、真实卖点证据、时长、画幅和CTA为约束；不得编造产品参数、效果和活动信息。广告不是按集制作的短剧。"
        : "以故事来源、角色关系、分集范围和剧情连续性为约束，复用制作索引与已采用剧本。";
    return ["【持久创作场景】",sceneNames[flow.sceneId],goal,
        "当前阶段："+stageNames[flow.stage]+"；实例："+flow.id+"；版本："+flow.revision,
        "项目要求："+flow.brief,
        "只交付当前阶段；只读检索和用户明确指定的局部修改可执行。不能自行声称用户已确认。",
        flow.continuous?"用户已开启本会话连续执行，仍受原话范围、引用和媒体开关约束。":"媒体动作受当前阶段限制，交付后请用户用阶段栏确认。",
        "技能按阶段读取：剧本用script；营销另读method-ad；分镜用method-storyboard/method-camera；参考和媒体按需读取对应技能。"].join("\n");
}
