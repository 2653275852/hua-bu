/** Production-index schema and pure validation, version resolution, and migration helpers. */

export type ProductionScriptStatus = "candidate" | "active" | "archived" | "conflict";
export type ProductionReviewStatus = "pending" | "approved" | "revision_requested";

export type ProductionScriptVersion = {
    versionId: string;
    nodeId: string;
    label: string;
    scopeIds: string[];
    status: ProductionScriptStatus;
    supersedesVersionIds?: string[];
    decisionSource: string;
    changeSummary?: string;
};

export type ProductionWorkItem = {
    workItemId: string;
    label: string;
    nodeIds: string[];
    reviewStatus: ProductionReviewStatus;
};

export type ProductionScope = {
    scopeId: string;
    parentScopeId?: string;
    label: string;
    activeScriptVersionIds: string[];
    workItems: ProductionWorkItem[];
    nextStep?: { description: string; nodeIds: string[] };
};

export type ProductionIndex = {
    schemaVersion: 1;
    kind: "production_index";
    projectGoal: string;
    updatedAt: string;
    revision: number;
    scriptVersions: ProductionScriptVersion[];
    scopes: ProductionScope[];
    continuityNotes: string[];
};

export type ProductionIndexIssue = {
    code: string;
    path: string;
    message: string;
};

export type ProductionIndexValidationOptions = {
    existingNodeIds?: Iterable<string>;
};

/** Detect a change to the selected active script without comparing prose or timestamps. */
export function productionIndexActiveSelectionChanged(current: ProductionIndex, candidate: ProductionIndex) {
    const selection = (index: ProductionIndex) => new Map(index.scopes.map((scope) => [scope.scopeId, [...scope.activeScriptVersionIds].sort().join("\u0000")]));
    const currentSelection = selection(current);
    const candidateSelection = selection(candidate);
    const scopeIds = new Set([...currentSelection.keys(), ...candidateSelection.keys()]);
    if ([...scopeIds].some((scopeId) => currentSelection.get(scopeId) !== candidateSelection.get(scopeId))) return true;
    const currentVersions = new Map(current.scriptVersions.map((version) => [version.versionId, version]));
    const candidateVersions = new Map(candidate.scriptVersions.map((version) => [version.versionId, version]));
    const activeIds = new Set([...current.scriptVersions, ...candidate.scriptVersions].filter((version) => version.status === "active").map((version) => version.versionId));
    return [...activeIds].some((versionId) => JSON.stringify(currentVersions.get(versionId)) !== JSON.stringify(candidateVersions.get(versionId)));
}

export function productionIndexReadableSummary(index: ProductionIndex): string {
    const lines = ["制作索引", `项目目标：${index.projectGoal}`, `修订号：${index.revision}`, "剧本版本："];
    for (const version of index.scriptVersions) {
        lines.push(`- ${version.label}（${version.status}；${version.scopeIds.join("、")}）${version.changeSummary ? "：" + version.changeSummary : ""}`);
    }
    lines.push("制作范围：");
    for (const scope of index.scopes) {
        const active = scope.activeScriptVersionIds.map(id => index.scriptVersions.find(version => version.versionId === id)?.label || id);
        lines.push(`- ${scope.label} [${scope.scopeId}]${active.length ? "；采用版本：" + active.join("、") : ""}`);
        for (const item of scope.workItems) lines.push(`  - ${item.label}：${item.reviewStatus === "pending" ? "待审核" : item.reviewStatus === "approved" ? "已通过" : "要求修改"}`);
        if (scope.nextStep) lines.push(`  - 下一步：${scope.nextStep.description}`);
    }
    if (index.continuityNotes.length) lines.push("连续性约束：", ...index.continuityNotes.map(note => "- " + note));
    const result = lines.join("\n");
    return result.length <= 8000 ? result : result.slice(0, 7999) + "…";
}

/** Keep hand-maintained text on dual-purpose index nodes; refresh only generated summaries. */
export function productionIndexNodeTextPatch(currentContent: string | undefined, currentIndex: ProductionIndex, nextIndex: ProductionIndex) {
    const previousSummary = productionIndexReadableSummary(currentIndex);
    const nextSummary = productionIndexReadableSummary(nextIndex);
    const hasManagedBody = !currentContent?.trim() || currentContent === previousSummary;
    return {
        summary: nextSummary,
        ...(hasManagedBody ? { content: nextSummary } : {}),
        preservedManualBody: !hasManagedBody,
    };
}

const SCRIPT_STATUSES = new Set<ProductionScriptStatus>(["candidate", "active", "archived", "conflict"]);
const REVIEW_STATUSES = new Set<ProductionReviewStatus>(["pending", "approved", "revision_requested"]);

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function addIssue(issues: ProductionIndexIssue[], code: string, path: string, message: string) {
    issues.push({ code, path, message });
}

function readString(value: unknown, path: string, issues: ProductionIndexIssue[], required = true): string | undefined {
    if (typeof value === "string" && value.trim()) return value.trim();
    if (required || value !== undefined) addIssue(issues, "INVALID_STRING", path, "需要非空字符串");
    return undefined;
}

function readStringList(value: unknown, path: string, issues: ProductionIndexIssue[], required = true): string[] | undefined {
    if (!Array.isArray(value)) {
        if (required || value !== undefined) addIssue(issues, "INVALID_STRING_LIST", path, "需要字符串数组");
        return undefined;
    }
    const result: string[] = [];
    value.forEach((item, index) => {
        const entry = readString(item, `${path}[${index}]`, issues);
        if (entry !== undefined) result.push(entry);
    });
    if (new Set(result).size !== result.length) addIssue(issues, "DUPLICATE_LIST_VALUE", path, "列表中不能重复引用同一项");
    return result;
}

function validateNodeReferences(
    nodeIds: string[] | undefined,
    path: string,
    knownNodeIds: Set<string> | undefined,
    issues: ProductionIndexIssue[],
) {
    if (!nodeIds || !knownNodeIds) return;
    nodeIds.forEach((nodeId, index) => {
        if (!knownNodeIds.has(nodeId)) addIssue(issues, "MISSING_NODE_REFERENCE", `${path}[${index}]`, `引用的画布节点不存在：${nodeId}`);
    });
}

function scopeAncestorDistances(scopes: ProductionScope[], scopeId: string): Map<string, number> | null {
    const byId = new Map(scopes.map(scope => [scope.scopeId, scope]));
    const distances = new Map<string, number>();
    let current: string | undefined = scopeId;
    let distance = 0;
    while (current) {
        if (distances.has(current)) return null;
        distances.set(current, distance++);
        current = byId.get(current)?.parentScopeId;
    }
    return distances;
}

/** Validate persisted structure and, when supplied, every node reference against the current canvas. */
export function validateProductionIndex(value: unknown, options: ProductionIndexValidationOptions = {}): ProductionIndexIssue[] {
    const issues: ProductionIndexIssue[] = [];
    const knownNodeIds = options.existingNodeIds ? new Set(options.existingNodeIds) : undefined;
    if (!isRecord(value)) return [{ code: "INVALID_INDEX", path: "$", message: "制作索引必须是对象" }];

    if (value.schemaVersion !== 1) addIssue(issues, "UNSUPPORTED_SCHEMA", "schemaVersion", "不支持的制作索引版本");
    if (value.kind !== "production_index") addIssue(issues, "INVALID_KIND", "kind", "kind 必须为 production_index");
    readString(value.projectGoal, "projectGoal", issues);
    readString(value.updatedAt, "updatedAt", issues);
    if (!Number.isInteger(value.revision) || Number(value.revision) < 0) addIssue(issues, "INVALID_REVISION", "revision", "revision 必须是非负整数");

    if (!Array.isArray(value.scriptVersions)) {
        addIssue(issues, "INVALID_SCRIPT_VERSIONS", "scriptVersions", "scriptVersions 必须是数组");
    }
    if (!Array.isArray(value.scopes)) {
        addIssue(issues, "INVALID_SCOPES", "scopes", "scopes 必须是数组");
    }
    if (!Array.isArray(value.continuityNotes) || value.continuityNotes.some(note => typeof note !== "string")) {
        addIssue(issues, "INVALID_CONTINUITY_NOTES", "continuityNotes", "continuityNotes 必须是字符串数组");
    }

    const versions: ProductionScriptVersion[] = [];
    const versionIds = new Set<string>();
    for (const [index, entry] of (Array.isArray(value.scriptVersions) ? value.scriptVersions : []).entries()) {
        const path = `scriptVersions[${index}]`;
        if (!isRecord(entry)) {
            addIssue(issues, "INVALID_SCRIPT_VERSION", path, "剧本版本必须是对象");
            continue;
        }
        const versionId = readString(entry.versionId, `${path}.versionId`, issues);
        const nodeId = readString(entry.nodeId, `${path}.nodeId`, issues);
        const label = readString(entry.label, `${path}.label`, issues);
        const scopeIds = readStringList(entry.scopeIds, `${path}.scopeIds`, issues);
        const decisionSource = readString(entry.decisionSource, `${path}.decisionSource`, issues);
        const supersedesVersionIds = readStringList(entry.supersedesVersionIds, `${path}.supersedesVersionIds`, issues, false);
        if (!SCRIPT_STATUSES.has(entry.status as ProductionScriptStatus)) addIssue(issues, "INVALID_SCRIPT_STATUS", `${path}.status`, "剧本版本状态无效");
        if (versionId) {
            if (versionIds.has(versionId)) addIssue(issues, "DUPLICATE_VERSION_ID", `${path}.versionId`, `versionId 重复：${versionId}`);
            versionIds.add(versionId);
        }
        if (nodeId && knownNodeIds && !knownNodeIds.has(nodeId)) addIssue(issues, "MISSING_NODE_REFERENCE", `${path}.nodeId`, `剧本来源节点不存在：${nodeId}`);
        if (versionId && nodeId && label && scopeIds && decisionSource && SCRIPT_STATUSES.has(entry.status as ProductionScriptStatus)) {
            versions.push({ versionId, nodeId, label, scopeIds, status: entry.status as ProductionScriptStatus, decisionSource,
                ...(supersedesVersionIds ? { supersedesVersionIds } : {}),
                ...(typeof entry.changeSummary === "string" ? { changeSummary: entry.changeSummary } : {}) });
        }
    }

    const scopes: ProductionScope[] = [];
    const scopeIds = new Set<string>();
    const workItemIds = new Set<string>();
    for (const [index, entry] of (Array.isArray(value.scopes) ? value.scopes : []).entries()) {
        const path = `scopes[${index}]`;
        if (!isRecord(entry)) {
            addIssue(issues, "INVALID_SCOPE", path, "scope 必须是对象");
            continue;
        }
        const scopeId = readString(entry.scopeId, `${path}.scopeId`, issues);
        const parentScopeId = readString(entry.parentScopeId, `${path}.parentScopeId`, issues, false);
        const label = readString(entry.label, `${path}.label`, issues);
        const activeScriptVersionIds = readStringList(entry.activeScriptVersionIds, `${path}.activeScriptVersionIds`, issues);
        if (scopeId) {
            if (scopeIds.has(scopeId)) addIssue(issues, "DUPLICATE_SCOPE_ID", `${path}.scopeId`, `scopeId 重复：${scopeId}`);
            scopeIds.add(scopeId);
        }
        const workItems: ProductionWorkItem[] = [];
        if (!Array.isArray(entry.workItems)) addIssue(issues, "INVALID_WORK_ITEMS", `${path}.workItems`, "workItems 必须是数组");
        for (const [workIndex, item] of (Array.isArray(entry.workItems) ? entry.workItems : []).entries()) {
            const itemPath = `${path}.workItems[${workIndex}]`;
            if (!isRecord(item)) {
                addIssue(issues, "INVALID_WORK_ITEM", itemPath, "work item 必须是对象");
                continue;
            }
            const workItemId = readString(item.workItemId, `${itemPath}.workItemId`, issues);
            const workLabel = readString(item.label, `${itemPath}.label`, issues);
            const nodeIds = readStringList(item.nodeIds, `${itemPath}.nodeIds`, issues);
            if (!REVIEW_STATUSES.has(item.reviewStatus as ProductionReviewStatus)) addIssue(issues, "INVALID_REVIEW_STATUS", `${itemPath}.reviewStatus`, "审核状态无效");
            if (workItemId) {
                if (workItemIds.has(workItemId)) addIssue(issues, "DUPLICATE_WORK_ITEM_ID", `${itemPath}.workItemId`, `workItemId 重复：${workItemId}`);
                workItemIds.add(workItemId);
            }
            validateNodeReferences(nodeIds, `${itemPath}.nodeIds`, knownNodeIds, issues);
            if (workItemId && workLabel && nodeIds && REVIEW_STATUSES.has(item.reviewStatus as ProductionReviewStatus)) {
                workItems.push({ workItemId, label: workLabel, nodeIds, reviewStatus: item.reviewStatus as ProductionReviewStatus });
            }
        }
        let nextStep: ProductionScope["nextStep"];
        if (entry.nextStep !== undefined) {
            if (!isRecord(entry.nextStep)) addIssue(issues, "INVALID_NEXT_STEP", `${path}.nextStep`, "nextStep 必须是对象");
            else {
                const description = readString(entry.nextStep.description, `${path}.nextStep.description`, issues);
                const nodeIds = readStringList(entry.nextStep.nodeIds, `${path}.nextStep.nodeIds`, issues);
                validateNodeReferences(nodeIds, `${path}.nextStep.nodeIds`, knownNodeIds, issues);
                if (description && nodeIds) nextStep = { description, nodeIds };
            }
        }
        if (scopeId && label && activeScriptVersionIds && parentScopeId !== scopeId) {
            scopes.push({ scopeId, ...(parentScopeId ? { parentScopeId } : {}), label, activeScriptVersionIds, workItems,
                ...(nextStep ? { nextStep } : {}) });
        } else if (scopeId && parentScopeId === scopeId) {
            addIssue(issues, "SCOPE_SELF_PARENT", `${path}.parentScopeId`, "scope 不能以自身为父级");
        }
    }

    const versionById = new Map(versions.map(version => [version.versionId, version]));
    const scopeById = new Map(scopes.map(scope => [scope.scopeId, scope]));
    for (const [index, version] of versions.entries()) {
        version.scopeIds.forEach((scopeId, scopeIndex) => {
            if (!scopeById.has(scopeId)) addIssue(issues, "MISSING_SCOPE_REFERENCE", `scriptVersions[${index}].scopeIds[${scopeIndex}]`, `范围不存在：${scopeId}`);
        });
        version.supersedesVersionIds?.forEach((supersededId, supersededIndex) => {
            if (!versionById.has(supersededId)) addIssue(issues, "MISSING_VERSION_REFERENCE", `scriptVersions[${index}].supersedesVersionIds[${supersededIndex}]`, `被替代版本不存在：${supersededId}`);
        });
    }
    for (const [index, scope] of scopes.entries()) {
        if (scope.parentScopeId && !scopeById.has(scope.parentScopeId)) addIssue(issues, "MISSING_PARENT_SCOPE", `scopes[${index}].parentScopeId`, `父范围不存在：${scope.parentScopeId}`);
        for (const [versionIndex, versionId] of scope.activeScriptVersionIds.entries()) {
            const version = versionById.get(versionId);
            if (!version) addIssue(issues, "MISSING_ACTIVE_VERSION", `scopes[${index}].activeScriptVersionIds[${versionIndex}]`, `活动剧本版本不存在：${versionId}`);
            else if (version.status !== "active") addIssue(issues, "INACTIVE_VERSION_SELECTED", `scopes[${index}].activeScriptVersionIds[${versionIndex}]`, `范围选择的剧本版本不是 active：${versionId}`);
            else if (!version.scopeIds.includes(scope.scopeId)) addIssue(issues, "VERSION_SCOPE_MISMATCH", `scopes[${index}].activeScriptVersionIds[${versionIndex}]`, `活动版本没有直接覆盖范围 ${scope.scopeId}`);
        }
    }
    for (const scope of scopes) {
        if (scopeAncestorDistances(scopes, scope.scopeId) === null) addIssue(issues, "SCOPE_CYCLE", `scopes.${scope.scopeId}`, "scope 父级关系存在循环");
    }
    return issues;
}

/** Allow self-repair only when the persisted index is otherwise valid and the replacement is fully valid. */
export function canRepairProductionIndexReferences(currentIssues: ProductionIndexIssue[], candidateIssues: ProductionIndexIssue[]) {
    return currentIssues.length > 0
        && currentIssues.every((issue) => issue.code === "MISSING_NODE_REFERENCE")
        && candidateIssues.length === 0;
}

export type ProductionScriptResolution =
    | { status: "resolved"; scopeId: string; version: ProductionScriptVersion; distance: number }
    | { status: "none"; scopeId: string }
    | { status: "missing_scope"; scopeId: string }
    | { status: "conflict"; scopeId: string; versionIds: string[]; distance: number };

/** Resolve the nearest active script version. Timestamps and labels never break ties. */
export function resolveActiveScriptForScope(index: ProductionIndex, scopeId: string): ProductionScriptResolution {
    if (!index.scopes.some(scope => scope.scopeId === scopeId)) return { status: "missing_scope", scopeId };
    const distances = scopeAncestorDistances(index.scopes, scopeId);
    if (!distances) return { status: "conflict", scopeId, versionIds: [], distance: 0 };
    const scopesById = new Map(index.scopes.map(scope => [scope.scopeId, scope]));
    const versionsById = new Map(index.scriptVersions.map(version => [version.versionId, version]));
    const nearestFirst = [...distances.entries()].sort((left, right) => left[1] - right[1]);
    for (const [candidateScopeId, distance] of nearestFirst) {
        const selectedVersionIds = scopesById.get(candidateScopeId)?.activeScriptVersionIds ?? [];
        if (!selectedVersionIds.length) continue;
        if (selectedVersionIds.length !== 1) {
            return { status: "conflict", scopeId, versionIds: [...selectedVersionIds], distance };
        }
        const versionId = selectedVersionIds[0];
        const version = versionsById.get(versionId);
        if (!version || version.status !== "active" || !version.scopeIds.includes(candidateScopeId)) {
            return { status: "conflict", scopeId, versionIds: [versionId], distance };
        }
        return { status: "resolved", scopeId, version, distance };
    }
    return { status: "none", scopeId };
}

export class ProductionIndexProjectionError extends Error {
    constructor(readonly issues: ProductionIndexIssue[]) {
        super(`制作索引无法投影：${issues.map(issue => issue.path).join(", ")}`);
        this.name = "ProductionIndexProjectionError";
    }
}

/** Build a branch-only index for a new canvas without leaving references to nodes it did not inherit. */
export function projectProductionIndexForScope(
    index: ProductionIndex,
    targetScopeId: string,
    inheritedNodeIds: Iterable<string>,
): ProductionIndex {
    const issues: ProductionIndexIssue[] = [];
    const knownNodeIds = new Set(inheritedNodeIds);
    const scopeById = new Map(index.scopes.map(scope => [scope.scopeId, scope]));
    const scopeIndexById = new Map(index.scopes.map((scope, position) => [scope.scopeId, position]));
    const targetScope = scopeById.get(targetScopeId);
    if (!targetScope) {
        throw new ProductionIndexProjectionError([{ code: "MISSING_SCOPE", path: `scopes.${targetScopeId}`, message: `目标范围不存在：${targetScopeId}` }]);
    }

    const distances = scopeAncestorDistances(index.scopes, targetScopeId);
    if (!distances) {
        throw new ProductionIndexProjectionError([{ code: "SCOPE_CYCLE", path: `scopes.${targetScopeId}`, message: "目标范围的父级关系存在循环" }]);
    }
    const scopeChainIds = new Set(distances.keys());
    for (const scopeId of scopeChainIds) {
        const scope = scopeById.get(scopeId)!;
        if (scope.parentScopeId && !scopeChainIds.has(scope.parentScopeId)) {
            const scopeIndex = scopeIndexById.get(scopeId);
            issues.push({
                code: "MISSING_PARENT_SCOPE",
                path: `scopes[${scopeIndex}].parentScopeId`,
                message: `父范围未包含在目标继承链中：${scope.parentScopeId}`,
            });
        }
    }

    const resolution = resolveActiveScriptForScope(index, targetScopeId);
    if (resolution.status === "conflict") {
        issues.push({
            code: "ACTIVE_SCRIPT_CONFLICT",
            path: `scopes[${scopeIndexById.get(targetScopeId)}].activeScriptVersionIds`,
            message: `目标范围的有效剧本版本存在冲突：${resolution.versionIds.join(", ")}`,
        });
    }

    const effectiveVersion = resolution.status === "resolved" ? resolution.version : undefined;
    if (effectiveVersion && !knownNodeIds.has(effectiveVersion.nodeId)) {
        const versionIndex = index.scriptVersions.findIndex(version => version.versionId === effectiveVersion.versionId);
        issues.push({
            code: "MISSING_REQUIRED_NODE_REFERENCE",
            path: `scriptVersions[${versionIndex}].nodeId`,
            message: `目标范围生效的剧本节点未继承：${effectiveVersion.nodeId}`,
        });
    }

    const targetScopeIndex = scopeIndexById.get(targetScopeId)!;
    const requireTargetNode = (nodeId: string, path: string) => {
        if (!knownNodeIds.has(nodeId)) {
            issues.push({
                code: "MISSING_REQUIRED_NODE_REFERENCE",
                path,
                message: `目标范围必需节点未继承：${nodeId}`,
            });
        }
    };
    targetScope.workItems.forEach((item, itemIndex) => {
        item.nodeIds.forEach((nodeId, nodeIndex) => {
            requireTargetNode(nodeId, `scopes[${targetScopeIndex}].workItems[${itemIndex}].nodeIds[${nodeIndex}]`);
        });
    });
    targetScope.nextStep?.nodeIds.forEach((nodeId, nodeIndex) => {
        requireTargetNode(nodeId, `scopes[${targetScopeIndex}].nextStep.nodeIds[${nodeIndex}]`);
    });

    if (issues.length) throw new ProductionIndexProjectionError(issues);

    const projectedScriptVersions = effectiveVersion
        ? [{
            ...effectiveVersion,
            scopeIds: effectiveVersion.scopeIds.filter(scopeId => scopeChainIds.has(scopeId)),
            ...(effectiveVersion.supersedesVersionIds ? { supersedesVersionIds: [] } : {}),
        }]
        : [];
    const projectedScopes = [...distances.entries()]
        .sort((left, right) => right[1] - left[1])
        .map(([scopeId]) => {
            const scope = scopeById.get(scopeId)!;
            const isTargetScope = scopeId === targetScopeId;
            const workItems = isTargetScope
                ? scope.workItems.map(item => ({ ...item, nodeIds: [...item.nodeIds] }))
                : scope.workItems.flatMap(item => {
                    const nodeIds = item.nodeIds.filter(nodeId => knownNodeIds.has(nodeId));
                    return nodeIds.length ? [{ ...item, nodeIds }] : [];
                });
            const nextStep = scope.nextStep
                ? isTargetScope
                    ? { ...scope.nextStep, nodeIds: [...scope.nextStep.nodeIds] }
                    : { ...scope.nextStep, nodeIds: scope.nextStep.nodeIds.filter(nodeId => knownNodeIds.has(nodeId)) }
                : undefined;
            return {
                ...scope,
                activeScriptVersionIds: effectiveVersion && resolution.status === "resolved" && resolution.scopeId === scopeId
                    ? [effectiveVersion.versionId]
                    : [],
                workItems,
                ...(nextStep && (isTargetScope || nextStep.nodeIds.length) ? { nextStep } : { nextStep: undefined }),
            };
        });

    return {
        ...index,
        scriptVersions: projectedScriptVersions,
        scopes: projectedScopes,
        continuityNotes: [...index.continuityNotes],
    };
}

export type ProductionIndexRevisionCheck =
    | { ok: true; currentRevision: number; nextRevision: number }
    | { ok: false; code: "REVISION_CONFLICT"; expectedRevision: number; currentRevision: number };

/** Compare an update's observed revision with the current index before writing. */
export function checkProductionIndexRevision(currentRevision: number, expectedRevision: number): ProductionIndexRevisionCheck {
    if (!Number.isInteger(currentRevision) || currentRevision < 0) throw new Error("currentRevision 必须是非负整数");
    if (!Number.isInteger(expectedRevision) || expectedRevision < 0) throw new Error("expectedRevision 必须是非负整数");
    if (currentRevision !== expectedRevision) return { ok: false, code: "REVISION_CONFLICT", expectedRevision, currentRevision };
    return { ok: true, currentRevision, nextRevision: currentRevision + 1 };
}

export class ProductionIndexRemapError extends Error {
    constructor(readonly missingReferences: Array<{ path: string; nodeId: string }>) {
        super(`迁移索引时发现 ${missingReferences.length} 个节点引用没有映射`);
        this.name = "ProductionIndexRemapError";
    }
}

/** Remap only schema-defined node references; version IDs, scope IDs, and prose remain unchanged. */
export function remapProductionIndexNodeIds(index: ProductionIndex, nodeIdMap: ReadonlyMap<string, string>): ProductionIndex {
    const missingReferences: Array<{ path: string; nodeId: string }> = [];
    const mapNodeId = (nodeId: string, path: string) => {
        const mapped = nodeIdMap.get(nodeId);
        if (typeof mapped !== "string" || !mapped.trim()) {
            missingReferences.push({ path, nodeId });
            return nodeId;
        }
        return mapped;
    };
    const remapped: ProductionIndex = {
        ...index,
        scriptVersions: index.scriptVersions.map((version, versionIndex) => ({
            ...version,
            nodeId: mapNodeId(version.nodeId, `scriptVersions[${versionIndex}].nodeId`),
        })),
        scopes: index.scopes.map((scope, scopeIndex) => ({
            ...scope,
            workItems: scope.workItems.map((item, itemIndex) => ({
                ...item,
                nodeIds: item.nodeIds.map((nodeId, nodeIndex) => mapNodeId(nodeId, `scopes[${scopeIndex}].workItems[${itemIndex}].nodeIds[${nodeIndex}]`)),
            })),
            ...(scope.nextStep ? { nextStep: { ...scope.nextStep,
                nodeIds: scope.nextStep.nodeIds.map((nodeId, nodeIndex) => mapNodeId(nodeId, `scopes[${scopeIndex}].nextStep.nodeIds[${nodeIndex}]`)) } } : {}),
        })),
        continuityNotes: [...index.continuityNotes],
    };
    if (missingReferences.length) throw new ProductionIndexRemapError(missingReferences);
    return remapped;
}
