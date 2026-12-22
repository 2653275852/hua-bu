/**
 * 文件职责：实现前端服务与 API 客户端中的歌词、对齐职责。
 */

import { apiGet, apiPost } from "./request";
export type LyricCaption = { text: string; start: number; end: number };
export type LyricAlignmentResult = { captions: LyricCaption[]; reference: { id: string; url: string; storageKey: string; bytes: number; mimeType: string; mediaDurationMs: number }; sourceStartSeconds: number; sourceEndSeconds: number; durationSeconds: number; textSource: "user_lyrics" | "transcription"; audioPurpose: "generation_reference"; warnings: string[] };
export type LyricAlignmentTask = { id: string; status: "queued" | "processing" | "completed" | "failed"; error?: string; result?: LyricAlignmentResult };
export const createLyricAlignment = (token: string, input: { source: string; lyrics?: string; startSeconds?: number; endSeconds?: number }) => apiPost<LyricAlignmentTask>("/huabu/api/v1/audio/lyric-alignments", input, token);
export const getLyricAlignment = (token: string, id: string) => apiGet<LyricAlignmentTask>("/huabu/api/v1/audio/lyric-alignments/" + encodeURIComponent(id), undefined, token);
