"use client";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import type { Artifact } from "./client";

export function ArtifactView({ artifact }: { artifact: Artifact }) {
    // Model text is rendered as text/Markdown, never executable HTML.
    const safeMedia = /^(https?:\/\/|\/)/.test(artifact.content) && !artifact.content.startsWith("//");
    if (safeMedia && artifact.kind === "image") return <img src={artifact.content} alt={artifact.title} className="max-h-[65vh] w-full object-contain" />;
    if (safeMedia && artifact.kind === "audio") return <audio controls src={artifact.content} className="w-full" />;
    if (safeMedia && ["video", "composition"].includes(artifact.kind)) return <video controls playsInline src={artifact.content} className="max-h-[65vh] w-full" />;
    return <div className="prose prose-invert max-w-none whitespace-pre-wrap break-words text-sm leading-7"><ReactMarkdown remarkPlugins={[remarkGfm]}>{artifact.content}</ReactMarkdown></div>;
}
