/** 为画布 Agent 提供轻量的创作阶段、阶段交付和跨阶段授权边界规则。 */

// Small workflow contract; detailed creative methods stay on demand.
export const CREATIVE_STAGE_FLOW_RULE = String.raw`
【创作阶段与交付边界】
默认分阶段：需求/方向 → 剧本 → 镜头设计 → 参考资产 → 视频/声音 → 合成审核。一次完成当前阶段的一份可审核成果，然后停下，简短说明下一步，等用户确认或修改。一次只做一件事指一个创作阶段，不是一轮只能调用一个工具；同阶段的读取、保存和必要整理可以完成。
例外：用户明确说“制作/做完/完成第N集”、集数范围（如“制作40到50集”）或“制作整集”时，这是完成所指范围成品的授权，不是只交当前阶段。先复用画布中已确认的剧本、分镜和参考，从缺少的环节继续，按依赖顺序完成所需的参考图和视频节点；多集任务先读取或创建制作索引，逐集记录实际进度。首次明确要求制作一整集且画布没有制作索引时，也先创建项目索引并登记剧本来源、版本状态与本集工作项，从第一集开始保留全剧连续性；只有用户明确采用的剧本版本可设为 active，尚未明确采用的版本登记为 candidate，不因此停止本集制作。已有索引则先读取并更新进度。有待完成媒体任务时在本轮继续查询。不要在阶段交界处要求用户回复数字、选择执行顺序或再次授权。遇到真实缺失素材、必须由用户决定的创作冲突或工具最终失败时，才暂停并指出具体节点、任务和原因。全部节点完成后再汇报结果。
确认产品、方向、时长、画幅仅补齐条件，不等于确认尚未看到的剧本、分镜或参考图；例如“A，18度小瓶，30秒9:16”之后先写剧本，不能同轮夹带镜头表或生成参考图。剧本阶段只写剧情、动作、对白及必要声音/文案，不提前做逐镜机位、运镜、角色图、场景图或关键帧。保存剧本后停在script，不能把刚写出的内容自行当作用户已批准。
已有剧本由用户明确要求拆镜或确认后继续，才进入镜头设计；已有镜头由用户明确要求制作参考，才进入参考资产。其他阶段同理。“继续”承接上一份已交付成果的下一步，仅推进一个阶段；用户指定局部任务只做该任务，已有成果不重建。用户明确要求“直接做完、全流程连续执行”或指定多个阶段时，按已授权范围推进，不重复索要已有授权，不扩展到范围以外。
Skill跟随当前实际阶段读取：写剧本读编剧/广告方法；开始正式镜头设计时才补读分镜与镜头方法；参考、表演、视频等在需要时补读。不要因未来会用到而提前加载，已有正文复用，不按每镜重复读。完整制作类Skill描述的是全流程能力，不代表本轮获准执行全部阶段。autoGenerateMedia只控制已授权媒体的提交，不是跨阶段许可。
`.trim();

export function explicitEpisodeRange(userText: string) {
    const text = userText.trim();
    const explicitSingle = text.match(/(?:改为|改成|只做|先做)\s*(?:只做|制作)?\s*第?\s*(\d+)\s*集/);
    if (explicitSingle) return { firstEpisode: Number(explicitSingle[1]), lastEpisode: Number(explicitSingle[1]) };
    const patterns = [
        /从\s*第?\s*(\d+)\s*(?:集|组)?\s*开始[\s\S]{0,32}?(?:制作|做|整理)[\s\S]{0,12}?(?:到|至)\s*第?\s*(\d+)\s*集/,
        /(?:制作|做完|完成|生成)\s*第?\s*(\d+)\s*集?\s*(?:到|至|[-–—~])\s*第?\s*(\d+)\s*集/,
        /从\s*第?\s*(\d+)\s*集\s*到\s*第?\s*(\d+)\s*集/,
        /(?:制作|做完|完成|生成)\s*第?\s*(\d+)\s*集\s*[、，,和与]\s*第?\s*(\d+)\s*集/,
    ];
    for (const pattern of patterns) {
        const match = text.match(pattern);
        if (match) return { firstEpisode: Number(match[1]), lastEpisode: Number(match[2]) };
    }
    return undefined;
}

export function isExplicitFullEpisodeProductionRequest(userText: string) {
    const text = userText.trim();
    if (/(?:只|仅|先).{0,8}(?:写|改|优化|拆解|规划).{0,8}(?:剧本|分镜|镜头|计划)/.test(text)) return false;
    const episodeRange = explicitEpisodeRange(text);
    const fullEpisode = /(?:制作|做完|完成|生成).{0,16}(?:第?\s*[0-9一二三四五六七八九十百零〇]+\s*集|本集|这一集|整集)/.test(text)
        || /(?:制作|做完|完成).{0,8}(?:完整一集|整集)/.test(text);
    const rangeProduction = Boolean(episodeRange)
        && /(?:开始做|开始制作|直接制作|继续制作|一集一集|逐集制作|持续制作|分集制作)/.test(text);
    return fullEpisode || rangeProduction;
}

export function isEpisodeScriptCaptureRequest(userText: string) {
    const text = userText.trim();
    const scriptSource = /剧本|文档|原文/.test(text);
    const perEpisode = /(?:按集|逐集|分集|每集|一个一个|分别).{0,24}(?:原文|剧本|文本|节点|保存|创建|拆分)|(?:剧本|文档|原文).{0,24}(?:按集|逐集|分集|每集|一个一个)/.test(text);
    const nodeCreation = /(?:创建|建立|生成|保存|拆分|分成|拆成).{0,24}(?:节点|剧本|原文|每集|逐集|分集)|(?:节点|剧本文字节点)/.test(text);
    return scriptSource && perEpisode && nodeCreation;
}

export function explicitEpisodeProductionCount(userText: string) {
    const range = explicitEpisodeRange(userText);
    if (!range) return 1;
    return Math.max(1, Math.abs(range.lastEpisode - range.firstEpisode) + 1);
}
