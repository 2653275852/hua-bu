import Link from "next/link";
import { ArrowUpRight, BookOpen, Clapperboard, Film, FolderOpen, ImagePlus, PanelsTopLeft, ShoppingBag } from "lucide-react";

const tools = [
    {href:"/canvas",label:"自由画布",icon:PanelsTopLeft},
    {href:"/drama",label:"短剧创作",icon:Film},
    {href:"/marketing",label:"广告创意",icon:ShoppingBag},
    {href:"/image",label:"图片生成",icon:ImagePlus},
    {href:"/video",label:"视频生成",icon:Clapperboard},
    {href:"/assets",label:"我的素材",icon:FolderOpen},
];
export function HomeToolShortcuts() {
    return <nav className="home-tool-shortcuts" aria-label="常用创作工具">
        {tools.map(({href,label,icon:Icon})=><Link prefetch={false} key={href} href={href}><span><Icon /></span><small>{label}</small></Link>)}
    </nav>;
}
const cards = [
    {href:"/drama",image:"mystery",name:"短剧创作",description:"上传剧本或写下想法，分阶段制作"},
    {href:"/marketing",image:"ad-product",name:"营销广告",description:"围绕真实商品和卖点展开创意"},
    {href:"/image",image:"xuanhuan",name:"图片生成",description:"角色、场景和视觉参考"},
    {href:"/video",image:"ad-brand",name:"视频生成",description:"选择模型与参考素材，制作视频"},
];
export function HomeCreationTools() {
    return <section className="home-creation-tools" aria-label="创作功能">
        <div className="studio-section-title"><h2>创作工具</h2><Link prefetch={false} href="/prompts"><BookOpen />探索提示词<ArrowUpRight /></Link></div>
        <div className="home-feature-cards">
            {cards.map(card=><Link prefetch={false} key={card.href} href={card.href}>
                <div><img loading="lazy" decoding="async" src={"/huabu/script-presets/"+card.image+".webp"} alt="" /></div>
                <h3>{card.name}<ArrowUpRight /></h3><p>{card.description}</p>
            </Link>)}
        </div>
    </section>;
}
