/** Loads the same account, local and builtin Skill sources for every canvas Agent Runtime. */

import { fetchSystemAgentSkills, fetchUserAgentSkills } from "@/services/api/agent-skills";
import { loadLocalAgentSkills } from "@/stores/use-agent-skill-store";
import { useUserStore } from "@/stores/use-user-store";
import { getCanvasAgentBuiltinSkills } from "./canvas-agent-builtin-skills";
import { isCanvasAgentAvailableSkill, type CanvasAgentLibrarySkill } from "./canvas-agent-skill-library";

export async function loadCanvasAgentSkills(): Promise<CanvasAgentLibrarySkill[]> {
    const token = useUserStore.getState().token;
    const [systemSkills, userSkills] = await Promise.all([
        fetchSystemAgentSkills(),
        token ? fetchUserAgentSkills(token) : loadLocalAgentSkills(),
    ]);
    return [...systemSkills, ...userSkills, ...getCanvasAgentBuiltinSkills()].filter(isCanvasAgentAvailableSkill);
}
