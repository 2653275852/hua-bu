"use client";
/** 对关联音频执行后台唱词转写/时间对齐，并将结果写入结构化演唱台词。 */

import { useEffect, useRef, useState } from "react";
import { Button, Input } from "antd";
import { nanoid } from "nanoid";
import type { VideoDialogue } from "@/lib/video-dialogue";
import { createLyricAlignment, getLyricAlignment, type LyricAlignmentTask } from "@/services/api/lyric-alignment";
import { useUserStore } from "@/stores/use-user-store";
import type { CanvasResourceReference } from "../utils/canvas-resource-references";

export function CanvasSingingLyrics({ value, seconds, references, onChange }: { value: VideoDialogue; seconds: number; references: CanvasResourceReference[]; onChange: (value:VideoDialogue)=>void }) {
    const [speakerId,setSpeakerId]=useState(value.speakers[0]?.id||"");
    const [lyrics,setLyrics]=useState("");
    const [task,setTask]=useState<LyricAlignmentTask|null>(null);
    const [error,setError]=useState("");
    const [submitting,setSubmitting]=useState(false);
    const sequence=useRef(0),current=useRef({value,onChange,seconds});current.current={value,onChange,seconds};
    const speaker=value.speakers.find(s=>s.id===speakerId),audio=references.find(r=>r.nodeId===speaker?.audioNodeId&&r.kind==="audio");
    const identity=JSON.stringify([speakerId,speaker?.audioNodeId,audio?.previewUrl,seconds,lyrics]);
    // 身份、音频、时长或原文变化时递增序号，使旧请求/轮询结果无法覆盖当前表单。
    useEffect(()=>{sequence.current++;setTask(null);setError("");setSubmitting(false);return()=>{sequence.current++}},[identity]);
    useEffect(()=>{
        if(!task||!["queued","processing"].includes(task.status))return;
        const ticket=sequence.current,token=useUserStore.getState().token,userId=useUserStore.getState().user?.id;
        let stopped=false;
        const timer=setTimeout(()=>{void(async()=>{
            if(!token){setError("请先登录");return;}
            try{
                const next=await getLyricAlignment(token,task.id);
                if(stopped||sequence.current!==ticket||useUserStore.getState().user?.id!==userId)return;
                setTask(next);
                if(next.status==="failed"){setError(next.error||"唱词对齐失败，请检查音频和原文");return;}
                if(next.status==="completed"&&next.result){
                    // 对齐时间是音频局部时间；超出当前视频时长时拒绝填入，不静默裁掉歌词。
                    if(next.result.durationSeconds>current.current.seconds+.05){setError("音频长于当前视频，请先增加合法视频时长，或让Agent按唱句截取参考片段。");return;}
                    current.current.onChange({...current.current.value,lines:next.result.captions.map(c=>({id:nanoid(),speakerId,text:c.text,delivery:"on_screen",startSeconds:c.start,endSeconds:c.end}))});
                }
            }catch(e){if(!stopped&&sequence.current===ticket){setError(e instanceof Error?e.message:"查询失败");setTask(null);}}
        })()},1500);
        return()=>{stopped=true;clearTimeout(timer)};
    },[task,speakerId]);
    const align=async()=>{
        if(!audio?.previewUrl||!speakerId){setError("先添加角色并关联已上传的参考音频");return;}
        const account=useUserStore.getState();if(!account.token){setError("请先登录");return;}
        const ticket=++sequence.current;setSubmitting(true);setError("");
        try{
            const next=await createLyricAlignment(account.token,{source:audio.previewUrl,lyrics});
            if(sequence.current!==ticket||useUserStore.getState().user?.id!==account.user?.id)return;
            setTask(next);
            if(next.status==="completed"&&next.result){
                if(next.result.durationSeconds>seconds+.05){setError("音频长于当前视频，请先调整时长或使用Agent截取片段。");return;}
                onChange({...value,lines:next.result.captions.map(c=>({id:nanoid(),speakerId,text:c.text,delivery:"on_screen",startSeconds:c.start,endSeconds:c.end}))});
            }else if(next.status==="failed")setError(next.error||"对齐失败，可修改后重试");
        }catch(e){if(sequence.current===ticket)setError(e instanceof Error?e.message:"提交失败");}
        finally{if(sequence.current===ticket)setSubmitting(false);}
    };
    const busy=submitting||Boolean(task&&["queued","processing"].includes(task.status));
    return <section className="space-y-3 rounded-xl border border-current/15 p-3" aria-label="唱词音频对齐">
        <h3 className="font-medium">唱词与参考音频对齐</h3>
        <p className="text-sm opacity-75">唱词对齐用于确定每句演唱时间。成片默认保留原唱或转换后的人声与原伴奏，并静音视频生成音轨，避免重复歌声。</p>
        <label className="block space-y-1 text-sm">演唱角色<select aria-label="自动对齐演唱角色" className="min-h-10 w-full rounded-lg border border-current/20 bg-transparent px-2" value={speakerId} onChange={e=>setSpeakerId(e.target.value)}><option value="">请选择已关联音频的角色</option>{value.speakers.map(s=><option key={s.id} value={s.id}>{s.name||"未命名角色"}</option>)}</select></label>
        <label className="block space-y-1 text-sm">准确唱词（可选，留空自动识别）<Input.TextArea aria-label="待对齐唱词原文" value={lyrics} maxLength={5000} autoSize={{minRows:3,maxRows:8}} onChange={e=>setLyrics(e.target.value)} placeholder="有歌词就粘贴原文；没有则识别清唱。结果会填写下方唱词和时间，请核对方言、拖音。" /></label>
        <Button loading={busy} disabled={!speaker?.audioNodeId||!audio?.previewUrl} onClick={()=>void align()}>{lyrics.trim()?"对齐唱词时间":"识别唱词与时间"}</Button>
        <p role="status" aria-live="polite" className="text-sm">{busy?"唱词在后台处理中，可保留此窗口等待，不会提交视频生成。":task?.status==="completed"&&!error?"唱词和局部时间已填入下方，检查后保存。":"结果填入下方列表；重新对齐会替换当前唱词列表。"}</p>
        {error?<p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>:null}
    </section>;
}
