"use client";
import { Button, Input, Select, Switch } from "antd";
import { advanceWorkflow, reviseWorkflow, sceneNames, stageNames, stages, type SceneWorkflow } from "../agent/scenes/workflow";
export function CanvasSceneWorkflow({flow,busy,onChange}:{flow:SceneWorkflow;busy:boolean;onChange:(value:SceneWorkflow)=>void}) {
    return <section className="mx-2 mb-2 rounded-xl border border-border p-3 text-xs" aria-label="场景工作流">
        <div className="mb-2 flex flex-wrap items-center gap-2"><strong>{sceneNames[flow.sceneId]}</strong>
            <Select size="small" aria-label="当前制作阶段" disabled={busy} value={flow.stage}
                options={stages.slice(0,stages.indexOf(flow.stage)+1).map(value=>({value,label:stageNames[value]}))}
                onChange={stage=>onChange(reviseWorkflow(flow,stage))}/>
            <Button size="small" disabled={busy||flow.stage==="review"} onClick={()=>onChange(advanceWorkflow(flow))}>确认本阶段，进入下一步</Button>
        </div>
        <Input.TextArea aria-label="项目创作要求" placeholder={flow.sceneId==="marketing"?"品牌、商品、真实卖点、受众、时长和行动引导":"故事来源、题材、角色、集数和本次制作范围"}
            autoSize={{minRows:2,maxRows:4}} disabled={busy} value={flow.brief} onChange={e=>onChange({...flow,brief:e.target.value,revision:flow.revision+1})}/>
        <label className="mt-2 flex items-center gap-2"><Switch size="small" disabled={busy} checked={flow.continuous} onChange={continuous=>onChange({...flow,continuous,revision:flow.revision+1})}/>授权按本次要求连续制作</label>
    </section>;
}
