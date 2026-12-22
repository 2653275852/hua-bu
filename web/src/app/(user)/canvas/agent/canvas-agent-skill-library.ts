/** 管理画布 Agent 可用 Skill 的目录、按需正文读取及其受控附件访问。 */

import type { AgentSkill, AgentSkillFile } from "@/services/api/agent-skills";
import type { CanvasAgentAction, CanvasAgentToolResult } from "./canvas-agent-tools";

export type CanvasAgentLibrarySkill = Pick<AgentSkill, "id" | "name" | "description" | "content" | "enabled" | "hasFiles"> & { source: AgentSkill["source"] | "builtin" };
type LoadedSkill = Pick<CanvasAgentLibrarySkill, "id" | "source" | "content">;
export type CanvasAgentSkillCatalogEntry = Pick<CanvasAgentLibrarySkill, "id" | "source" | "name" | "description" | "hasFiles"> & { loaded: boolean };

const SUBMISSION_ONLY_SYSTEM_SKILL_NAMES = new Set(["H3 官方默认 Skill"]);

export function isCanvasAgentAvailableSkill(skill: Pick<CanvasAgentLibrarySkill, "source" | "name">) {
    return !(skill.source === "system" && SUBMISSION_ONLY_SYSTEM_SKILL_NAMES.has(skill.name.trim()));
}

export function isCanvasAgentSkillAction(action: CanvasAgentAction) {
    return ["list_skills", "read_skill", "read_skill_file"].includes(action.name);
}

export function buildCanvasAgentSkillCatalogPrompt(catalog: CanvasAgentSkillCatalogEntry[]) {
    return "【画布业务 Skill 自动发现】\n"
        + "以下是当前账号可用的业务技能目录，loaded=true 表示本轮已提供完整正文；loaded=false 不代表此前对话一定没读过，先核对当前上下文，正文仍在就复用。它与 Harness 原生 skill 工具的本机目录相互独立。\n"
        + "默认先剧本、后镜头、再参考与媒体，每阶段交付后停下确认。明确要求制作/做完第N集或整集时，授权范围是完成该集，不得在阶段交界处停下询问；只有真实阻塞才暂停。只读取当前阶段所需Skill，不为未来阶段提前读取；确认方向、产品与规格不等于授权整条流水线。只有用户明确多个阶段、全流程连续执行或整集制作时才跨阶段。\n"
        + "用户只需描述需求，不需要手动选择、传递或点名 Skill。开始策划、写作或画布写操作前，先检查下列名称和适用说明，使用 infinite-canvas MCP 的 read_skill 按真实 skillId 和 source 读取与任务匹配的完整正文，再按其规则执行；名称和描述不能代替正文。\n"
        + "进入角色、场景、分镜、图片、视频、声音、合成等新阶段时重新判断所缺方法，不因首轮已加载剧本技能就跳过后续技能。正式分镜阶段按逐镜摄影机决策规则复用或补读两份核心方法，表演与完整导演方法只在相应需求出现时补读；不要在每镜、每个节点或后续消息重新加载整套 Skill，不将这件事交给 H3 提示词整理。list_skills 可刷新当前目录；工具读取失败时如实处理，不声称已经加载。\n"
        + "用户手动指定且本轮已提供的技能优先，不重复读取；自动读取不代表用户新增执行授权，也不要把仅阅读的技能持久化成用户手选。没有匹配技能时使用现有内置规则，不要求用户替你挑技能。\n"
        + "正文引用附属文件时再用 read_skill_file 按同一系统 skillId 和相对路径读取；只读取真实存在且有权访问的技能，不请求 Shell 或任意文件。\n"
        + JSON.stringify(catalog);
}

export function createCanvasAgentSkillLibrary(options: {
    loadSkills: () => Promise<CanvasAgentLibrarySkill[]>;
    readFile: (skillId: string, path: string) => Promise<AgentSkillFile>;
    initialSkills?: LoadedSkill[];
}) {
    // 按来源区分同 ID Skill，并绑定正文版本；正文更新后必须重新读取才能访问附件。
    const loaded = new Map((options.initialSkills || []).map((skill) => [`${skill.source}:${skill.id}`, skill.content]));
    const key = (skill: Pick<CanvasAgentLibrarySkill, "id" | "source">) => `${skill.source}:${skill.id}`;
    const isLoaded = (skill: CanvasAgentLibrarySkill) => loaded.get(key(skill)) === skill.content;
    const available = async (signal?: AbortSignal) => {
        signal?.throwIfAborted();
        const skills = await options.loadSkills();
        signal?.throwIfAborted();
        return skills.filter((skill) => skill.enabled && skill.content.trim() && isCanvasAgentAvailableSkill(skill));
    };
    const catalog = async (signal?: AbortSignal): Promise<CanvasAgentSkillCatalogEntry[]> => (await available(signal)).map((skill) => ({
        id: skill.id, source: skill.source, name: skill.name, description: skill.description, hasFiles: Boolean(skill.hasFiles), loaded: isLoaded(skill),
    }));

    return {
        catalog,
        async execute(action: CanvasAgentAction, signal?: AbortSignal): Promise<CanvasAgentToolResult> {
            if (action.name === "list_skills") return { ok: true, skills: await catalog(signal) };
            if (!isCanvasAgentSkillAction(action)) return { ok: false, code: "unsupported_tool", message: "不是 Skill 读取工具" };
            const { skillId, source, path } = action.arguments;
            const skills = (await available(signal)).filter((skill) => skill.id === skillId
                && (source === undefined || skill.source === source)
                && (action.name !== "read_skill_file" || skill.source === "system"));
            if (!skills.length) return { ok: false, code: "skill_not_available", message: "Skill 不存在、已禁用或当前账号无权访问，请使用 list_skills 刷新目录" };
            if (skills.length > 1) return { ok: false, code: "skill_ambiguous", message: "存在相同 ID 的 Skill，请传入目录返回的 source" };
            const skill = skills[0];
            if (action.name === "read_skill") {
                loaded.set(key(skill), skill.content);
                return { ok: true, skillId: skill.id, source: skill.source, name: skill.name, content: skill.content, hasFiles: Boolean(skill.hasFiles) };
            }
            if (!isLoaded(skill)) return { ok: false, code: "skill_not_loaded", message: "请先使用 read_skill 读取当前版本的系统 Skill 正文，再按其引用读取附属文件" };
            if (!skill.hasFiles) return { ok: false, code: "skill_file_not_found", message: "这个 Skill 没有附属文件" };
            // 只接受 Skill 目录内部的相对路径，拒绝盘符、反斜杠和目录回退片段。
            if (typeof path !== "string" || !path.trim() || /[\\:\u0000]/.test(path) || path.split("/").some((part) => !part || part === "." || part === "..")) {
                return { ok: false, code: "invalid_skill_path", message: "只能读取当前 Skill 内使用 / 分隔的相对文件路径" };
            }
            const file = await options.readFile(skill.id, path);
            signal?.throwIfAborted();
            return { ok: true, skillId: skill.id, source: skill.source, name: skill.name, path: file.path, content: file.content };
        },
    };
}
