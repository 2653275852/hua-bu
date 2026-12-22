/**
 * 文件职责：实现共享领域逻辑中的grsai、图片职责。
 */

export const grsaiImageModels = ["gpt-image-2", "gpt-image-2-vip", "gpt-image-2.5", "gpt-image-2.5-flare", "gpt-image-2.5-sunburst"] as const;

export const grsaiImageAspectRatios = ["auto", "1:1", "16:9", "9:16", "4:3", "3:4", "3:2", "2:3", "5:4", "4:5", "21:9", "9:21", "1:3", "3:1", "2:1", "1:2"] as const;
const grsaiBasicImageAspectRatios = ["1:1", "16:9", "9:16", "4:3", "3:4", "3:2", "2:3", "5:4", "4:5", "21:9", "1:2", "2:1"] as const;

const grsaiImageDimensions: Record<Exclude<(typeof grsaiImageAspectRatios)[number], "auto">, string[]> = {
    "1:1": ["1024x1024", "2048x2048", "2880x2880"],
    "16:9": ["1280x720", "2048x1152", "3840x2160"],
    "9:16": ["720x1280", "1152x2048", "2160x3840"],
    "4:3": ["1152x864", "2304x1728", "3264x2448"],
    "3:4": ["864x1152", "1728x2304", "2448x3264"],
    "3:2": ["1536x1024", "2048x1360", "3504x2336"],
    "2:3": ["1024x1536", "1360x2048", "2336x3504"],
    "5:4": ["1120x896", "2240x1792", "3200x2560"],
    "4:5": ["896x1120", "1792x2240", "2560x3200"],
    "21:9": ["1456x624", "2912x1248", "3840x1648"],
    "9:21": ["624x1456", "1248x2912", "1648x3840"],
    "1:3": ["688x2048", "1280x3840"],
    "3:1": ["2048x688", "3840x1280"],
    "2:1": ["1536x768", "3072x1536", "3840x1920"],
    "1:2": ["768x1536", "1536x3072", "1920x3840"],
};

const basicQualityOptions = [{ value: "auto", label: "自动" }];
const vipQualityOptions = [{ value: "medium", label: "中" }];
const flareQualityOptions = [{ value: "low", label: "低" }, { value: "medium", label: "中" }, { value: "high", label: "高" }];
const sunburstQualityOptions = [...flareQualityOptions, { value: "xhigh", label: "超高" }, { value: "max", label: "最高" }];

export function grsaiImageQualityOptions(model: string) {
    const name = model.trim().toLowerCase();
    if (name.includes("sunburst")) return sunburstQualityOptions;
    if (name.includes("flare")) return flareQualityOptions;
    if (name.endsWith("-vip")) return vipQualityOptions;
    return basicQualityOptions;
}

export function normalizeGrsaiImageQuality(model: string, quality: string) {
    const options = grsaiImageQualityOptions(model);
    if (options.some((option) => option.value === quality)) return quality;
    return options.some((option) => option.value === "medium") ? "medium" : options.some((option) => option.value === "high") ? "high" : options[0].value;
}

export function normalizeGrsaiImageSize(model: string, size: string) {
    const value = size.trim().replace(/[×X]/g, "x");
    if (!value || value === "auto") return "";
    const modelName = model.trim().toLowerCase();
    const advancedModel = modelName !== "gpt-image-2" && modelName !== "gpt-image-2.5";
    const aspectRatio = (Object.keys(grsaiImageDimensions) as Array<keyof typeof grsaiImageDimensions>).find((ratio) => ratio === value);
    if (aspectRatio) return advancedModel ? grsaiImageDimensions[aspectRatio][0] : grsaiBasicImageAspectRatios.includes(aspectRatio as (typeof grsaiBasicImageAspectRatios)[number]) ? aspectRatio : "";
    if (advancedModel) {
        if (value === "3136x1344") return "2912x1248";
        if (value === "6272x2688") return "3840x1648";
        return value;
    }
    const dimensions = value.match(/^(\d+)x(\d+)$/);
    if (!dimensions) return value;
    const ratio = Number(dimensions[1]) / Number(dimensions[2]);
    const matchedAspect: (keyof typeof grsaiImageDimensions)[] = advancedModel ? Object.keys(grsaiImageDimensions) as (keyof typeof grsaiImageDimensions)[] : [...grsaiBasicImageAspectRatios];
    return matchedAspect.find((candidate) => {
        const [width, height] = candidate.split(":").map(Number);
        return Math.abs(width / height - ratio) < 0.015;
    }) || value;
}

export function grsaiImageSizeOptions(model: string) {
    const modelName = model.trim().toLowerCase();
    if (modelName === "gpt-image-2" || modelName === "gpt-image-2.5") {
        return [{ value: "auto", label: "auto" }, ...grsaiBasicImageAspectRatios.map((ratio) => ({ value: ratio, label: ratio }))];
    }
    return [
        { value: "auto", label: "auto" },
        ...(Object.entries(grsaiImageDimensions) as Array<[keyof typeof grsaiImageDimensions, string[]]>).flatMap(([ratio, dimensions]) => dimensions.map((value, index) => {
            const tier = dimensions.length === 2 && index === 1 ? "4K" : ["1K", "2K", "4K"][index] || "高分辨率";
            return { value, label: `${ratio}（${tier}）` };
        })),
    ];
}

export function grsaiImageGenerateUrl(baseUrl: string) {
    const base = baseUrl.trim().replace(/\/+$/, "").replace(/\/v1\/api\/generate$/i, "").replace(/\/v1$/i, "");
    return `${base}/v1/api/generate`;
}
