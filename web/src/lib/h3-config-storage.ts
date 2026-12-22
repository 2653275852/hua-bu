/**
 * 文件职责：实现共享领域逻辑中的H3、配置、存储职责。
 */

import localforage from "localforage";
import type { H3WorkflowInput } from "@/lib/h3-workflow";

const storage = localforage.createInstance({ name: "infinite-canvas", storeName: "h3_workflow_config" });
export const loadH3Config = (owner: string) => storage.getItem<H3WorkflowInput>(owner);
let pending = Promise.resolve();
export function saveH3Config(owner: string, value?: H3WorkflowInput) {
    pending = pending.catch(() => {}).then(async () => {
        if (value) await storage.setItem(owner, value);
        else await storage.removeItem(owner);
    });
    return pending;
}
