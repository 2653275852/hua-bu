/**
 * 文件职责：筛选可创建画布媒体节点的拖入文件，并计算批量落点网格。
 */

export type CanvasDroppedFile = {
    name: string;
    type: string;
};

export function collectCanvasMediaFiles<T extends CanvasDroppedFile>(files: Iterable<T>): T[] {
    // Some browsers report audio files as application/octet-stream, so keep the common extensions as a fallback.
    return Array.from(files).filter((file) => file.type.startsWith("image/") || file.type.startsWith("video/") || file.type.startsWith("audio/") || /\.(mp3|wav)$/i.test(file.name));
}

export function getCanvasDropGridPosition(index: number, count: number, origin: { x: number; y: number }, spacing = 720) {
    const columns = Math.ceil(Math.sqrt(count));
    const rows = Math.ceil(count / columns);
    const column = index % columns;
    const row = Math.floor(index / columns);

    return {
        x: origin.x + (column - (columns - 1) / 2) * spacing,
        y: origin.y + (row - (rows - 1) / 2) * spacing,
    };
}
