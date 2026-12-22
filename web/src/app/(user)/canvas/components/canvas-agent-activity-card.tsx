"use client";

/** 聊天中的真实工具活动展示；头像角色仅作说明，不表示启动了额外 Agent。 */

import { useEffect, useState, type CSSProperties } from "react";
import { BookOpen, Camera, Clapperboard, Film, LayoutGrid, Music2, Palette, PenLine, Shapes, Sparkles, Video } from "lucide-react";
import { canvasThemes } from "@/lib/canvas-theme";
import { useThemeStore } from "@/stores/use-theme-store";
import { canvasAgentActivity, type CanvasAgentActivityRole } from "../utils/canvas-agent-activity";
import styles from "./canvas-agent-activity-card.module.css";

const roleIcons = { assistant: Sparkles, canvas: LayoutGrid, writer: PenLine, image: Palette, storyboard: Film, camera: Camera, director: Clapperboard, assets: Shapes, video: Video, audio: Music2, editor: Clapperboard, knowledge: BookOpen };
const roleColors: Record<CanvasAgentActivityRole, { light: string; dark: string }> = {
    assistant: { light: "#6350bd", dark: "#c4b5fd" },
    canvas: { light: "#286c82", dark: "#8bd6eb" },
    writer: { light: "#9a5427", dark: "#f3bd8b" },
    image: { light: "#a34572", dark: "#f4aad0" },
    storyboard: { light: "#6350bd", dark: "#c4b5fd" },
    camera: { light: "#286c82", dark: "#8bd6eb" },
    director: { light: "#906020", dark: "#e9c18b" },
    assets: { light: "#267356", dark: "#91dbb6" },
    video: { light: "#6350bd", dark: "#c4b5fd" },
    audio: { light: "#267356", dark: "#91dbb6" },
    editor: { light: "#3766a0", dark: "#9fc8ff" },
    knowledge: { light: "#80651f", dark: "#e9cf89" },
};

export function CanvasAgentActivityCard({ activity, status, skillNames, toolTrace, runtimeLabel }: { activity?: string; status?: string; skillNames?: string[]; toolTrace?: string[]; runtimeLabel: string }) {
    const colorMode = useThemeStore((state) => state.theme);
    const theme = canvasThemes[colorMode];
    const { role, name, operation, skills } = canvasAgentActivity(activity, status, skillNames);
    const Icon = roleIcons[role];
    const [startedAt] = useState(() => Date.now());
    const [elapsed, setElapsed] = useState(0);
    useEffect(() => {
        // 用实际经过时间而非累加定时次数，后台标签页节流后仍能正确显示本轮耗时。
        const timer = window.setInterval(() => setElapsed(Math.max(0, Math.floor((Date.now() - startedAt) / 1000))), 1000);
        return () => window.clearInterval(timer);
    }, [startedAt]);
    const duration = elapsed < 60 ? `${elapsed}秒` : `${Math.floor(elapsed / 60)}分${elapsed % 60}秒`;
    const accent = roleColors[role][colorMode];
    return (
        <section className={styles.card} aria-label="智能体工作状态" aria-busy="true" style={{
            "--activity-surface": theme.node.panel,
            "--activity-border": theme.node.stroke,
            "--activity-text": theme.node.text,
            "--activity-muted": theme.node.muted,
            "--activity-accent": accent,
            "--activity-accent-surface": theme.toolbar.itemHover,
            "--activity-track": theme.node.stroke,
        } as CSSProperties}>
            <div className={styles.header}>
                <div className={styles.avatar} aria-hidden="true">
                    <svg className={styles.robot} viewBox="0 0 52 52" fill="none">
                        <path d="M26 11V7M9 25H6v9h4m33-9h3v9h-4" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
                        <circle cx="26" cy="5" r="3" fill="currentColor" />
                        <rect x="10" y="13" width="32" height="31" rx="12" fill="currentColor" fillOpacity=".12" stroke="currentColor" strokeWidth="2" />
                        <g className={styles.eyes} fill="currentColor"><rect x="18" y="24" width="4" height="6" rx="2" /><rect x="30" y="24" width="4" height="6" rx="2" /></g>
                        <path d="M22 35c2.5 2 5.5 2 8 0" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                        <circle cx="16" cy="32" r="2" fill="currentColor" opacity=".22" /><circle cx="36" cy="32" r="2" fill="currentColor" opacity=".22" />
                    </svg>
                    <span className={styles.badge}><Icon size={12} strokeWidth={2} /></span>
                </div>
                <div className={styles.copy} role="status" aria-live="polite" aria-atomic="true">
                    <div className={styles.name}>{name}<span className={styles.dot} aria-hidden="true" /></div>
                    <p className={styles.operation}>{operation}</p>
                    {skills.length ? <p className={styles.skills} title={skills.join("、")}>方法 · {skills.slice(0, 2).join("、")}{skills.length > 2 ? " 等" + skills.length + "项" : ""}</p> : null}
                    {toolTrace?.length ? <div className={styles.trace} aria-label={`最近工具操作，共${toolTrace.length}项`}>
                        <span className={styles.traceCount}>操作记录 · {toolTrace.length}项</span>
                        {toolTrace.slice(-3).map((entry, index) => <p className={styles.traceEntry} key={`${toolTrace.length}-${index}`}>{entry}</p>)}
                    </div> : null}
                </div>
            </div>
            <div className={styles.footer}>
                <div className={styles.runtime} title="显示当前助手的工作角色，不会启动额外智能体"><Sparkles size={12} aria-hidden="true" /><span>{runtimeLabel} · 正在协助创作</span></div>
                <span className={styles.elapsed}>已用时 {duration}</span>
            </div>
            <div className={styles.track} aria-hidden="true"><span className={styles.beam} /></div>
        </section>
    );
}
