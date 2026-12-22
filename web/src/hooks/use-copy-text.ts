"use client";

/**
 * 文件职责：实现React Hook中的copy、text职责。
 */

import { App } from "antd";
import copy from "copy-to-clipboard";

export function useCopyText() {
    const { message } = App.useApp();

    return (value: string, successText = "已复制") => {
        copy(value);
        message.success(successText);
    };
}
