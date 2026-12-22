/**
 * 文件职责：将旧生成历史地址重定向到资产库历史区，并保留项目筛选参数。
 */

import { redirect } from "next/navigation";
// Compatibility only: generation history now lives in the asset library.
export default async function LegacyGenerationHistory({ searchParams }: { searchParams: Promise<{ sourceId?: string }> }) {
    const params = await searchParams;
    redirect("/assets/?section=history" + (params.sourceId ? "&project=" + encodeURIComponent(params.sourceId) : ""));
}
