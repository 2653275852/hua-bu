"use client";
import { useRef, useState } from "react";
import { Button } from "antd";
import type { Artifact, Layout } from "./client";
import { ArtifactView } from "./artifact-view";

export function ArtifactCanvas({ artifacts, layout, onSave, onOpen }: { artifacts: Artifact[]; layout: Layout[]; onSave: (layout: Layout[]) => Promise<void>; onOpen: (artifact: Artifact) => void }) {
    const [draft, setDraft] = useState<Record<string, Layout>>({});
    const [zoom, setZoom] = useState(1);
    const drag = useRef<{ id: string; x: number; y: number; px: number; py: number } | null>(null);
    const position = (a: Artifact, i: number): Layout => draft[a.id] || layout.find(item => item.artifactId === a.id) || { artifactId: a.id, x: 40 + (i % 3) * 380, y: 40 + Math.floor(i / 3) * 370 };
    return <section className="relative flex min-h-0 min-w-0 flex-1 flex-col bg-[#101114]" aria-label="项目画布">
        <div className="flex items-center gap-2 border-b border-white/10 px-4 py-2 text-xs"><span className="flex-1 text-white/55">拖动卡片标题整理布局，双击查看完整成果</span><Button size="small" onClick={() => setZoom(z => Math.max(.4, z - .1))}>－</Button><span>{Math.round(zoom * 100)}%</span><Button size="small" onClick={() => setZoom(z => Math.min(1.5, z + .1))}>＋</Button></div>
        <div className="min-h-0 flex-1 overflow-auto" style={{ backgroundImage: "radial-gradient(#ffffff15 1px,transparent 1px)", backgroundSize: "24px 24px" }}>
            <div className="relative" style={{ width: Math.max(1200, ...artifacts.map((a, i) => position(a, i).x + 400)) * zoom, height: Math.max(850, ...artifacts.map((a, i) => position(a, i).y + 400)) * zoom }}>
                <div style={{ transform: `scale(${zoom})`, transformOrigin: "top left" }}>
                    {artifacts.map((artifact, i) => { const pos = position(artifact, i); return <article key={artifact.id} className="absolute flex h-[320px] w-[340px] flex-col overflow-hidden rounded-xl border border-white/15 bg-[#202126] shadow-xl" style={{ left: pos.x, top: pos.y }} onDoubleClick={() => onOpen(artifact)}>
                        <header className="flex cursor-grab touch-none items-center justify-between gap-2 border-b border-white/10 p-3 text-sm" onPointerDown={event => { if ((event.target as HTMLElement).closest("button")) return; event.currentTarget.setPointerCapture(event.pointerId); drag.current = { id: artifact.id, x: pos.x, y: pos.y, px: event.clientX, py: event.clientY }; }}
                            onPointerMove={event => { const d = drag.current; if (d?.id !== artifact.id) return; setDraft(prev => ({ ...prev, [artifact.id]: { artifactId: artifact.id, x: Math.max(0, d.x + (event.clientX - d.px) / zoom), y: Math.max(0, d.y + (event.clientY - d.py) / zoom) } })); }}
                            onPointerUp={event => { if (!drag.current) return; const next = { artifactId: artifact.id, x: Math.max(0, drag.current.x + (event.clientX - drag.current.px) / zoom), y: Math.max(0, drag.current.y + (event.clientY - drag.current.py) / zoom) }; drag.current = null; void onSave([next]); }}
                            onPointerCancel={() => { drag.current = null; }}>
                            <span className="truncate">{artifact.title}</span><Button size="small" onClick={() => onOpen(artifact)}>打开</Button>
                        </header><div className="pointer-events-none min-h-0 flex-1 overflow-hidden p-4"><ArtifactView artifact={artifact} /></div><footer className="border-t border-white/10 px-4 py-2 text-xs text-white/40">{artifact.kind} · v{artifact.version}{artifact.approved ? " · 已确认" : ""}</footer>
                    </article>; })}
                </div>
            </div>
        </div>
    </section>;
}
