export type Scene = "drama" | "marketing";
export type Project = { id: string; title: string; scene: Scene; stage: string; authorizedThrough: string; view: "chat" | "canvas"; revision: number };
export type Artifact = { id: string; stage: string; kind: string; title: string; content: string; version: number; approved: boolean };
export type Layout = { artifactId: string; x: number; y: number };
export type Snapshot = {
    project: Project; brief: Record<string, unknown>;
    artifacts: Artifact[] | null; messages: { id: number; role: string; content: string }[] | null;
    runs: { id: string; status: string; error?: string }[] | null;
    jobs: { id: string; kind: string; status: string; error?: string; result?: string }[] | null;
    layout: Layout[] | null;
};
export const labels: Record<string, string> = { brief: "制作需求", outline: "故事大纲", concept: "广告创意", script: "剧本", assets: "角色与场景", storyboard: "分镜", media: "视听制作", composition: "剪辑合成", review: "交付检查" };
export const sceneStages: Record<Scene, string[]> = {
    drama: ["brief", "outline", "script", "assets", "storyboard", "media", "composition", "review"],
    marketing: ["brief", "concept", "script", "storyboard", "assets", "media", "composition", "review"],
};
export function stageLabel(scene: Scene, stage: string) {
    if (scene === "marketing") return ({ assets: "商品与品牌参考", script: "广告脚本", storyboard: "商品与镜头", review: "卖点与投放检查" } as Record<string, string>)[stage] || labels[stage];
    return labels[stage];
}
export async function studioRequest<T>(token: string, path: string, method = "GET", body?: unknown): Promise<T> {
    const response = await fetch(`/huabu/studio-api${path}`, { method, headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body), cache: "no-store" });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "请求失败");
    return result as T;
}
