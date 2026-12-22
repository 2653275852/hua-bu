"use client";

/**
 * 文件职责：按首帧、尾帧或当前播放位置解码视频画面，并对远程素材提供下载回退。
 */

import { downloadRemoteMedia } from "@/services/file-storage";

export type VideoFramePosition = "first" | "last" | "current";
export type VideoFrameStage = "loading" | "downloading" | "decoding";

export function videoFrameTime(duration: number, position: VideoFramePosition, currentTime: number, endOffset = 0.001) {
    if (!Number.isFinite(duration) || duration <= 0) throw new Error("无法读取视频时长，请等待视频加载完成后重试");
    // Container duration may extend past the final video sample (e.g. an audio tail).
    const end = Math.max(0, duration - Math.min(endOffset, duration / 2));
    return position === "first" ? 0 : position === "last" ? end : Math.max(0, Math.min(Number.isFinite(currentTime) ? currentTime : 0, end));
}

export async function captureVideoFrame(source: string, position: VideoFramePosition, currentTime: number, onStage?: (stage: VideoFrameStage) => void) {
    try {
        return await captureFrameDirect(source, position, currentTime, onStage);
    } catch (error) {
        if (!/^https?:\/\//i.test(source)) throw error;
        onStage?.("downloading");
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 60000);
        let localUrl: string | undefined;
        try {
            const blob = await downloadRemoteMedia(source, controller.signal);
            clearTimeout(timer);
            localUrl = URL.createObjectURL(blob);
            return await captureFrameDirect(localUrl, position, currentTime, onStage);
        } catch (fallbackError) {
            if (controller.signal.aborted) throw new Error("视频下载超时，请检查网络后重试");
            throw fallbackError;
        } finally {
            clearTimeout(timer);
            if (localUrl) URL.revokeObjectURL(localUrl);
        }
    }
}

async function captureFrameDirect(source: string, position: VideoFramePosition, currentTime: number, onStage?: (stage: VideoFrameStage) => void) {
    const video = document.createElement("video");
    video.crossOrigin = "anonymous";
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    try {
        onStage?.("loading");
        await waitForVideo(video, "loadedmetadata", () => { video.src = source; video.load(); });
        if (video.readyState < 2) await waitForVideo(video, "loadeddata");
        onStage?.("decoding");
        // Encoded duration can outlast its final decodable frame, so tail capture retries progressively earlier samples.
        const offsets = position === "last" ? [0.001, 0.04, 0.12, 0.3] : [0.001];
        let failure: unknown;
        for (const offset of offsets) {
            try {
                const time = videoFrameTime(video.duration, position, currentTime, offset);
                // Register before seeking so a fast decoded-frame callback cannot be missed.
                const frame = observeDecodedFrame(video, time);
                try {
                    if (Math.abs(video.currentTime - time) > 0.0001) {
                        await waitForVideo(video, "seeked", () => { video.currentTime = time; });
                    } else if (video.readyState < 2) {
                        await waitForVideo(video, "loadeddata");
                    }
                    await frame.wait();
                } finally {
                    frame.cancel();
                }
                if (Math.abs(video.currentTime - time) > 0.1) throw new Error("视频定位未到达目标位置，请重试");
                if (video.readyState < 2 || !video.videoWidth || !video.videoHeight) throw new Error("视频尾部尚无可读取画面");
                const canvas = document.createElement("canvas");
                canvas.width = video.videoWidth;
                canvas.height = video.videoHeight;
                const context = canvas.getContext("2d");
                if (!context) throw new Error("浏览器无法创建截图画布");
                context.drawImage(video, 0, 0);
                // A missing decoded image can produce a transparent PNG; black frames are valid.
                if (!context.getImageData(0, 0, 1, 1).data[3]) throw new Error("视频画面尚未解码，请重试");
                return await new Promise<Blob>((resolve, reject) => {
                    const timer = setTimeout(() => reject(new Error("图片编码超时，请重试")), 10000);
                    canvas.toBlob((result) => {
                        clearTimeout(timer);
                        if (result?.size) resolve(result);
                        else reject(new Error("截图为空，请重试"));
                    }, "image/png");
                });
            } catch (error) {
                failure = error;
            }
        }
        throw failure;
    } finally {
        video.pause();
        video.removeAttribute("src");
        video.load();
    }
}

function observeDecodedFrame(video: HTMLVideoElement, time: number) {
    let decoded = false;
    let id: number | undefined;
    const onFrame: VideoFrameRequestCallback = (_now, metadata) => {
        // Loading the video may deliver the FIRST frame after a seek has started.
        // Do not mistake that callback for the requested tail/current frame.
        if (metadata.mediaTime >= time - 0.1) decoded = true;
        else id = video.requestVideoFrameCallback(onFrame);
    };
    if (typeof video.requestVideoFrameCallback === "function") id = video.requestVideoFrameCallback(onFrame);
    return {
        async wait() {
            // Paused/detached videos on some browsers do not deliver frame callbacks.
            // Fall back to HAVE_CURRENT_DATA after seeked; never wait indefinitely.
            const deadline = Date.now() + 2000;
            while (!decoded && Date.now() < deadline) {
                if (id === undefined && video.readyState >= 2) return;
                await new Promise((resolve) => setTimeout(resolve, 40));
            }
            if (video.readyState < 2) throw new Error("视频画面解码超时，请重试");
        },
        cancel() { if (id !== undefined) video.cancelVideoFrameCallback(id); },
    };
}

function waitForVideo(video: HTMLVideoElement, eventName: "loadedmetadata" | "loadeddata" | "seeked", action?: () => void) {
    return new Promise<void>((resolve, reject) => {
        const cleanup = () => {
            clearTimeout(timer);
            video.removeEventListener(eventName, finish);
            video.removeEventListener("error", fail);
        };
        const finish = () => { cleanup(); resolve(); };
        const fail = () => { cleanup(); reject(new Error("视频读取失败，请确认视频可播放后重试")); };
        const timer = setTimeout(() => {
            cleanup();
            reject(new Error(eventName === "seeked" ? "视频定位超时，请重试" : "视频加载超时，请检查网络后重试"));
        }, 15000);
        video.addEventListener(eventName, finish);
        video.addEventListener("error", fail);
        try { action?.(); } catch (error) { cleanup(); reject(error); }
    });
}
