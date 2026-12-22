/**
 * 文件职责：读取并规范化 Agent 可引用的本地文档和字幕文本。
 */

import { strFromU8, unzipSync } from "fflate";

import { CanvasNodeType, type CanvasAssistantReference } from "../types";

export const ASSISTANT_DOCUMENT_ACCEPT = ".docx,.doc,.md,.markdown,.txt,.text,.json,.csv,.srt,text/plain,text/markdown,application/x-subrip,application/vnd.openxmlformats-officedocument.wordprocessingml.document";
export const MAX_ASSISTANT_DOCUMENT_BYTES = 10 * 1024 * 1024;
export const MAX_ASSISTANT_DOCUMENT_CHARS = 1_000_000;

export function isAssistantDocumentFile(file: Pick<File, "name" | "type">) {
    return /[.](docx?|md|markdown|txt|text|json|csv|srt)$/i.test(file.name) || file.type.startsWith("text/") || file.type === "application/x-subrip";
}

export async function readAssistantDocument(file: File, id: string): Promise<CanvasAssistantReference> {
    if (file.size > MAX_ASSISTANT_DOCUMENT_BYTES) throw new Error(`文档「${file.name}」超过 10 MB`);
    const extension = file.name.split(".").pop()?.toLowerCase() || "";
    let text: string;
    if (extension === "docx") text = readDocxText(new Uint8Array(await file.arrayBuffer()));
    else if (extension === "srt" || file.type === "application/x-subrip") text = readSubtitleText(new Uint8Array(await file.arrayBuffer()));
    else if (["md", "markdown", "txt", "text", "json", "csv"].includes(extension) || file.type.startsWith("text/")) text = await file.text();
    else if (extension === "doc") throw new Error(`暂不支持旧版 .doc，请将「${file.name}」另存为 .docx 后上传`);
    else throw new Error(`不支持「${file.name}」的文件格式`);

    text = normalizeDocumentText(text);
    if (!text) throw new Error(`文档「${file.name}」没有读取到可用文字`);
    const truncated = text.length > MAX_ASSISTANT_DOCUMENT_CHARS;
    if (truncated) text = text.slice(0, MAX_ASSISTANT_DOCUMENT_CHARS).trimEnd() + "\n\n[文档内容超过 1000000 个字符，已截取前 1000000 个字符]";
    return {
        id,
        type: CanvasNodeType.Text,
        title: file.name,
        label: file.name,
        mimeType: file.type || mimeTypeForExtension(extension),
        text,
        source: "document",
        bytes: file.size,
        truncated,
    };
}

// Subtitles are attached as source text, including cue numbers and timecodes.
// Reading a subtitle does not rewrite its words or perform audio alignment.
function readSubtitleText(bytes: Uint8Array) {
    if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
    if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
    try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
    catch { return new TextDecoder("gb18030").decode(bytes); }
}

function readDocxText(bytes: Uint8Array) {
    let files: ReturnType<typeof unzipSync>;
    try {
        files = unzipSync(bytes);
    } catch {
        throw new Error("Word 文档无法解压，文件可能已损坏或并非有效的 .docx");
    }
    // Keep the document body first, then append supporting Word sections in a stable order for Agent context.
    const paths = [
        "word/document.xml",
        ...Object.keys(files).filter((path) => /^word\/(?:header|footer)\d+\.xml$/i.test(path)).sort(),
        "word/footnotes.xml",
        "word/endnotes.xml",
    ];
    const parts = paths.flatMap((path) => {
        const data = files[path];
        return data ? [extractWordXmlText(strFromU8(data))] : [];
    }).filter(Boolean);
    return parts.join("\n\n");
}

function extractWordXmlText(xml: string) {
    const parsed = new DOMParser().parseFromString(xml, "application/xml");
    if (parsed.querySelector("parsererror")) throw new Error("Word 文档正文格式无法解析");
    const namespaces = new Set(["http://schemas.openxmlformats.org/wordprocessingml/2006/main", "http://purl.oclc.org/ooxml/wordprocessingml/main"]);
    const paragraphs = Array.from(parsed.getElementsByTagNameNS("*", "p")).filter(node => namespaces.has(node.namespaceURI || ""));
    return paragraphs.map((paragraph) => {
        const output: string[] = [];
        Array.from(paragraph.getElementsByTagNameNS("*", "*")).forEach((node) => {
            if (!namespaces.has(node.namespaceURI || "")) return;
            if (node.localName === "tab") output.push(String.fromCharCode(9));
            else if (node.localName === "br" || node.localName === "cr") output.push(String.fromCharCode(10));
            else if (node.localName === "t") output.push(node.textContent || "");
        });
        return output.join("").trimEnd();
    }).filter((paragraph) => paragraph.trim()).join(String.fromCharCode(10));
}

function normalizeDocumentText(value: string) {
    return value.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").replace(/[ \t]+\n/g, "\n").replace(/\n{4,}/g, "\n\n\n").trim();
}

function mimeTypeForExtension(extension: string) {
    if (extension === "srt") return "application/x-subrip";
    if (extension === "docx") return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    if (extension === "md" || extension === "markdown") return "text/markdown";
    if (extension === "json") return "application/json";
    if (extension === "csv") return "text/csv";
    return "text/plain";
}
