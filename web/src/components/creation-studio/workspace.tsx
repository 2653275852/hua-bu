"use client";

import { useEffect, useRef, useState } from "react";
import { App, Button, Input, Modal, Segmented, Select, Tag } from "antd";
import { ArtifactCanvas } from "./artifact-canvas";
import { ArtifactView } from "./artifact-view";
import { sceneStages, stageLabel, studioRequest, type Artifact, type Layout, type Project, type Scene, type Snapshot } from "./client";

const SESSION_KEY = "fengniao:studio-v2-session";
const activeStatuses = ["queued", "running", "waiting_media"];
const statusNames: Record<string, string> = { queued: "排队中", running: "制作中", waiting_media: "等待媒体结果", awaiting_confirmation: "等待确认", failed: "执行失败", cancelled: "已停止", unknown: "提交状态待核实", succeeded: "已完成" };

/** UI only sends commands and renders durable server snapshots/events. */
export function CreationStudio() {
    const { message } = App.useApp();
    const [token, setToken] = useState("");
    const [ready, setReady] = useState(false);
    const [register, setRegister] = useState(false);
    const [username, setUsername] = useState("");
    const [password, setPassword] = useState("");
    const [projects, setProjects] = useState<Project[]>([]);
    const [pid, setPid] = useState("");
    const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
    const [error, setError] = useState("");
    const [posting, setPosting] = useState(false);
    const [scene, setScene] = useState<Scene>("drama");
    const [entryView, setEntryView] = useState<"chat" | "canvas">("chat");
    const [prompt, setPrompt] = useState("");
    const [fields, setFields] = useState<Record<string, string>>({});
    const [text, setText] = useState("");
    const [target, setTarget] = useState("");
    const [opened, setOpened] = useState<Artifact>();
    const retry = useRef<{ pid: string; text: string; id: string } | null>(null);
    const current = useRef({ token, pid }); current.current = { token, pid };
    useEffect(() => { setToken(localStorage.getItem(SESSION_KEY) || ""); setPid(new URLSearchParams(location.search).get("project") || ""); setReady(true); }, []);
    useEffect(() => {
        if (!token) return;
        let active = true;
        studioRequest<Project[] | null>(token, "/projects").then(data => { if (active) setProjects(data || []); }).catch(e => { if (active) setError(e.message); });
        return () => { active = false; };
    }, [token, pid]);
    useEffect(() => {
        if (!token || !pid) return;
        let active = true, cursor = 0, checking = false;
        async function load() {
            if (checking) return; checking = true;
            try {
                const events = await studioRequest<{ id: number }[] | null>(token, `/projects/${pid}/events?after=${cursor}`);
                if (!cursor || events?.length) {
                    const value = await studioRequest<Snapshot>(token, `/projects/${pid}`);
                    if (active) { setSnapshot(value); setError(""); }
                }
                if (events?.length) cursor = events[events.length - 1].id;
            } catch (e) { if (active) setError(e instanceof Error ? e.message : "项目读取失败"); }
            finally { checking = false; }
        }
        void load(); const timer = setInterval(() => void load(), 2000);
        return () => { active = false; clearInterval(timer); };
    }, [token, pid]);
    async function refresh() {
        const before = { token, pid };
        const value = await studioRequest<Snapshot>(token, `/projects/${pid}`);
        if (current.current.token === before.token && current.current.pid === before.pid) setSnapshot(value);
    }
    function selectProject(id: string) { setPid(id); setSnapshot(null); setText(""); setTarget(""); setOpened(undefined); setError(""); history.replaceState(null, "", id ? `?project=${encodeURIComponent(id)}` : location.pathname); }
    async function login() {
        setPosting(true); setError("");
        try { const result = await studioRequest<{ token: string }>("", register ? "/auth/register" : "/auth/login", "POST", { username, password }); localStorage.setItem(SESSION_KEY, result.token); setToken(result.token); setPassword(""); }
        catch (e) { setError(e instanceof Error ? e.message : "登录失败"); } finally { setPosting(false); }
    }
    async function create() {
        if (!prompt.trim()) return;
        setPosting(true); setError("");
        try { const p = await studioRequest<Project>(token, "/projects", "POST", { scene, view: entryView, title: prompt.trim().slice(0, 28), prompt, brief: fields }); selectProject(p.id); setPrompt(""); setFields({}); }
        catch (e) { setError(e instanceof Error ? e.message : "创建失败"); } finally { setPosting(false); }
    }
    const data = snapshot?.project.id === pid ? snapshot : null;
    const project = data?.project;
    const running = Boolean(data?.runs?.some(run => activeStatuses.includes(run.status)));
    const artifacts = data?.artifacts || [];
    const currentStageArtifact = [...artifacts].filter(a => a.stage === project?.stage && !["image", "video", "audio", "composition"].includes(a.kind)).sort((a, b) => b.version - a.version)[0];
    const stages = project ? sceneStages[project.scene] : [];
    const stageIndex = project ? stages.indexOf(project.stage) : 0;
    async function command(type: string, extra: Record<string, unknown> = {}) {
        if (!project) return;
        setPosting(true); setError("");
        if (type === "message" && (!retry.current || retry.current.pid !== pid || retry.current.text !== text)) retry.current = { pid, text, id: crypto.randomUUID() };
        try {
            await studioRequest(token, `/projects/${pid}/commands`, "POST", { type, requestId: type === "message" ? retry.current?.id : crypto.randomUUID(), revision: project.revision, ...extra });
            if (type === "message") { setText(""); retry.current = null; }
            await refresh();
        } catch (e) { setError(e instanceof Error ? e.message : "操作失败"); } finally { setPosting(false); }
    }
    async function presentation(view: "chat" | "canvas", layout?: Layout[]) {
        try { await studioRequest(token, `/projects/${pid}/presentation`, "PATCH", { view, layout }); await refresh(); }
        catch (e) { void message.error(e instanceof Error ? e.message : "展示设置保存失败"); }
    }
    const errorBanner = error && <div role="alert" className="rounded-xl border border-red-400/30 bg-red-400/10 px-4 py-3 text-sm text-red-200">{error}</div>;
    if (!ready) return <main className="grid h-dvh place-items-center bg-[#111215] text-white/60">正在打开工作区…</main>;
    if (!token) return <main className="grid min-h-dvh place-items-center bg-[#111215] p-6 text-white"><section className="w-full max-w-sm space-y-5 rounded-2xl border border-white/10 bg-[#1b1c20] p-8">
        <div><p className="mb-2 text-xs tracking-[.25em] text-white/40">蜂鸟云图 · 创作工作台</p><h1 className="text-2xl">{register ? "创建新版工作区账号" : "登录新版工作区"}</h1></div>
        <p className="text-sm leading-6 text-white/50">短剧与营销创作，从一个想法开始。新版工作区使用独立账号。</p>
        <Input aria-label="新版账号" placeholder="账号" value={username} onChange={e => setUsername(e.target.value)} />
        <Input.Password aria-label="新版密码" placeholder="密码，至少8位" value={password} onChange={e => setPassword(e.target.value)} onPressEnter={() => void login()} />
        {errorBanner}<Button block type="primary" loading={posting} onClick={() => void login()}>{register ? "创建账号" : "登录"}</Button>
        <Button block type="text" onClick={() => { setRegister(v => !v); setError(""); }}>{register ? "已有新版账号？登录" : "创建新版账号"}</Button>
    </section></main>;
    return <main className="flex h-dvh overflow-hidden bg-[#111215] text-white">
        <aside className={`${pid ? "hidden xl:flex" : "flex"} w-56 shrink-0 flex-col border-r border-white/10 bg-[#17181c] p-4`}>
            <h1 className="mb-1 text-lg font-medium">蜂鸟云图</h1><p className="mb-7 text-xs text-white/35">创作工作台</p>
            <Button onClick={() => selectProject("")}>＋ 新建创作</Button><p className="mb-3 mt-7 text-xs text-white/35">我的项目</p>
            <nav className="min-h-0 flex-1 space-y-1 overflow-auto">{projects.map(p => <button key={p.id} className={`block w-full truncate rounded-lg px-3 py-3 text-left text-sm ${p.id === pid ? "bg-white/10" : "text-white/60 hover:bg-white/5"}`} onClick={() => selectProject(p.id)}>{p.scene === "drama" ? "短剧" : "广告"} · {p.title}</button>)}</nav>
            <Button size="small" type="text" onClick={() => { void studioRequest(token, "/auth/logout", "POST"); localStorage.removeItem(SESSION_KEY); setToken(""); setProjects([]); selectProject(""); }}>退出新版账号</Button>
        </aside>
        {!pid ? <div className="min-w-0 flex-1 overflow-y-auto p-6 md:p-14"><section className="mx-auto max-w-3xl space-y-7 pt-10">
            <div><p className="mb-3 text-sm text-violet-300">从想法到作品</p><h2 className="text-4xl font-medium tracking-tight">聊聊你想创作什么</h2><p className="mt-4 text-white/45">分阶段打磨成果，也可以授权连续制作。随时切换画布，看清内容与进度。</p></div>
            <Segmented aria-label="创作业务" value={scene} options={[{ value: "drama", label: "短剧创作" }, { value: "marketing", label: "营销广告" }]} onChange={v => { setScene(v as Scene); setFields({}); }} />
            <div className="space-y-4 rounded-2xl border border-white/10 bg-[#1b1c20] p-6">
                <Input.TextArea aria-label="创作需求" value={prompt} onChange={e => setPrompt(e.target.value)} autoSize={{ minRows: 5, maxRows: 12 }} placeholder={scene === "drama" ? "描述故事想法，或粘贴剧本。告诉我这次希望制作哪几集…" : "描述商品、真实卖点和营销目标。告诉我想打动哪些人…"} />
                <div className="grid gap-3 sm:grid-cols-2">{(scene === "drama" ? [["episodeRange", "本次集数与范围"], ["characters", "主要角色与关系"], ["genre", "题材与风格"], ["aspectRatio", "画幅比例"]] : [["product", "商品与品牌"], ["facts", "真实卖点与依据"], ["audience", "目标受众"], ["channel", "投放渠道"], ["duration", "广告时长"], ["cta", "行动引导"]]).map(([key, label]) => <Input key={key} aria-label={label} placeholder={label} value={fields[key] || ""} onChange={e => setFields(f => ({ ...f, [key]: e.target.value }))} />)}</div>
                <div className="flex flex-wrap justify-between gap-3"><Segmented aria-label="项目展示方式" value={entryView} options={[{ value: "chat", label: "仅对话" }, { value: "canvas", label: "对话＋画布" }]} onChange={v => setEntryView(v as "chat" | "canvas")} /><Button type="primary" disabled={!prompt.trim()} loading={posting} onClick={() => void create()}>开始创作</Button></div>
            </div>{errorBanner}
        </section></div> : !project ? <div className="flex flex-1 flex-col items-center justify-center gap-5"><span>正在读取项目…</span>{errorBanner}<Button onClick={() => selectProject("")}>返回项目</Button></div> : <section className="flex min-w-0 flex-1 flex-col">
            <header className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 px-5 py-3"><div className="flex min-w-0 items-center gap-3"><Button size="small" onClick={() => selectProject("")}>项目</Button><strong className="truncate">{project.title}</strong><Tag>{project.scene === "drama" ? "短剧" : "营销广告"}</Tag></div><Segmented aria-label="项目展示方式" value={project.view} options={[{ value: "chat", label: "仅对话" }, { value: "canvas", label: "对话＋画布" }]} onChange={v => void presentation(v as "chat" | "canvas")} /></header>
            <div className="flex gap-2 overflow-x-auto border-b border-white/10 px-5 py-3">{stages.map((stage, index) => <button key={stage} disabled={running || posting || index > stageIndex} onClick={() => { if (index < stageIndex) void command("revise", { target: stage }); }} className={`shrink-0 rounded-full px-3 py-1.5 text-xs ${stage === project.stage ? "bg-violet-500/20 text-violet-200" : index < stageIndex ? "text-white/65" : "text-white/25"}`}>{index + 1}. {stageLabel(project.scene, stage)}</button>)}</div>
            <div className="flex min-h-0 flex-1">
                {project.view === "canvas" && <ArtifactCanvas artifacts={artifacts} layout={data?.layout || []} onSave={layout => presentation("canvas", layout)} onOpen={setOpened} />}
                <section className={`flex min-h-0 min-w-0 flex-col ${project.view === "canvas" ? "w-full border-l border-white/10 md:w-[420px] md:shrink-0 max-md:hidden" : "mx-auto w-full max-w-5xl flex-1"}`} aria-label="Agent对话与阶段成果">
                    <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-5">
                        {errorBanner}
                        <div className="rounded-xl border border-white/10 bg-white/[.025] p-4 text-sm"><div className="mb-2 font-medium">{stageLabel(project.scene, project.stage)}</div><p className="text-xs leading-6 text-white/45">{project.authorizedThrough ? `已授权连续制作到「${stageLabel(project.scene, project.authorizedThrough)}」` : "默认逐阶段确认，审核成果后再进入下一步。"}{running && " 制作在后端持续执行，关闭页面后可回来查看。"}</p></div>
                        {(data?.messages || []).map(m => <div key={m.id} className={`whitespace-pre-wrap break-words rounded-xl p-4 text-sm leading-7 ${m.role === "user" ? "ml-7 bg-violet-500/15" : "mr-3 bg-white/5"}`}><p className="mb-2 text-xs text-white/35">{m.role === "user" ? "你" : "创作 Agent"}</p>{m.content}</div>)}
                        <div className="space-y-3"><h3 className="text-sm text-white/60">阶段成果 · {artifacts.length}</h3>{artifacts.map(a => <button key={a.id} onClick={() => setOpened(a)} className="block w-full rounded-xl border border-white/10 bg-[#1b1c20] p-4 text-left hover:border-violet-400/40"><div className="flex items-center justify-between gap-2 text-sm"><strong>{a.title}</strong><span className="text-xs text-white/35">v{a.version}{a.approved ? " · 已确认" : ""}</span></div><p className="mt-2 line-clamp-3 whitespace-pre-wrap text-xs leading-6 text-white/45">{a.content.slice(0, 260)}</p></button>)}</div>
                        {(data?.jobs || []).map(j => <div key={j.id} className="rounded-xl border border-white/10 p-3 text-xs"><span>{j.kind} · {statusNames[j.status] || j.status}</span>{j.error && <p className="mt-2 text-red-200">{j.error}</p>}</div>)}
                        {data?.runs?.[0] && <p role="status" className="text-xs text-white/40">{statusNames[data.runs[0].status] || data.runs[0].status}{data.runs[0].error && `：${data.runs[0].error}`}</p>}
                    </div>
                    <div className="space-y-3 border-t border-white/10 p-4"><div className="flex flex-wrap gap-2"><Button size="small" disabled={running || posting || !currentStageArtifact} onClick={() => void command("approve", { artifactId: currentStageArtifact?.id })}>确认成果，继续下一阶段</Button><Select size="small" aria-label="连续制作终点" placeholder="连续制作到…" value={target || undefined} onChange={setTarget} disabled={running || posting} options={stages.slice(stageIndex).map(stage => ({ value: stage, label: stageLabel(project.scene, stage) }))} /><Button size="small" disabled={!target || running || posting} onClick={() => void command("authorize", { target })}>授权</Button></div>
                        <Input.TextArea aria-label="项目对话输入" value={text} onChange={e => setText(e.target.value)} autoSize={{ minRows: 2, maxRows: 6 }} placeholder="提出修改要求，或告诉Agent下一步要做什么…" />
                        <div className="flex justify-end gap-2">{running && <Button danger onClick={() => void command("cancel")}>停止后续制作</Button>}<Button type="primary" loading={posting} disabled={running || !text.trim()} onClick={() => void command("message", { text })}>发送</Button></div>
                    </div>
                </section>
            </div>
            {project.view === "canvas" && <div className="border-t border-white/10 p-2 text-center md:hidden"><Button onClick={() => void presentation("chat")}>切换对话，查看进度与确认成果</Button></div>}
        </section>}
        <Modal open={Boolean(opened)} title={opened ? `${opened.title} · v${opened.version}` : "成果"} onCancel={() => setOpened(undefined)} footer={<Button onClick={() => setOpened(undefined)}>关闭</Button>} width={800} destroyOnHidden>{opened && <ArtifactView artifact={opened} />}</Modal>
    </main>;
}
