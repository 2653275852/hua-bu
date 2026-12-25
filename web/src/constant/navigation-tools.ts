/**
 * 文件职责：实现Web 前端模块中的导航、工具职责。
 */

import { BookOpen, Film, ShoppingBag, ImagePlus, Images, Maximize2, Sparkles, Video } from "lucide-react";

export const navigationTools = [
    { slug: "", label: "创作首页", icon: Sparkles },
    { slug: "drama", label: "短剧", icon: Film },
    { slug: "marketing", label: "营销广告", icon: ShoppingBag },
    {
        slug: "canvas",
        label: "我的画布",
        icon: Maximize2,
    },
    {
        slug: "image",
        label: "生图工作台",
        icon: ImagePlus,
    },
    {
        slug: "video",
        label: "视频创作台",
        icon: Video,
    },

    {
        slug: "assets",
        label: "资产库",
        icon: Images,
    },
    { slug: "prompts", label: "提示词库", icon: BookOpen },
] as const;

export type NavigationToolSlug = (typeof navigationTools)[number]["slug"];
