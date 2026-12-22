import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, readSync, statSync, writeFileSync } from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { parseEnv } from "node:util";
import { zstdDecompressSync } from "node:zlib";
import { StringDecoder } from "node:string_decoder";

const MAX_TEXT = 262144;
const MAX_FILE = 64 * 1024 * 1024;
const MAX_RECORDS = 12000;
const MAX_ENTRIES = 500;
const MASK = "[已隐藏]";
const secretKey = (key) => /(?:apikey|accesskey|accesskeyid|accesskeysecret|secretaccesskey|secret|token|password|passwd|authorization|cookie|privatekey|dsn|credentials)$/.test(String(key).replace(/[^a-z0-9]/gi, "").toLowerCase());

export function createRedactor(environment = {}) {
    const secrets = new Set();
    const register = (values) => {
        for (const [key, value] of Object.entries(values || {})) {
            if ((secretKey(key) || /(?:API_KEY|TOKEN|SECRET|PASSWORD|DSN)$/.test(key)) && typeof value === "string" && value.length >= 6) secrets.add(value);
            else if (value && typeof value === "object") register(value);
        }
    };
    register(environment);
    function text(value) {
        let result = String(value);
        for (const secret of secrets) result = result.split(secret).join(MASK);
        result = result.replace(/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-]*PRIVATE KEY-----|$)/g, "[私钥已隐藏]")
            .replace(/(Bearer\s+)[a-z0-9._~+\/-]+=*/gi, "$1" + MASK)
            .replace(/([?&#](?:api[_-]?key|token|agentToken|access[_-]?token|secret|password)=)[^&#\s"']+/gi, "$1" + MASK)
            .replace(/((?:api[_-]?key|access[_-]?key(?:[_-]?(?:id|secret))?|secret|password|agent[_-]?token|authorization|cookie)["']?\s*[:=]\s*["']?)([^\s,"'\r\n}]+)/gi, "$1" + MASK)
            .replace(/data:(?:image|audio|video)\/[^\s"']{100,}/gi, "[媒体 base64 内容已省略]")
            .replace(/(https?:\/\/)[^\s/@:]+:[^\s/@]+@/gi, "$1" + MASK + "@");
        if (result.length > MAX_TEXT) return result.slice(0, MAX_TEXT) + `\n[内容过长，已截断；原长度 ${result.length} 字符]`;
        return result;
    }
    function clean(value, depth = 0) {
        if (depth > 24) return "[嵌套内容过深，已省略]";
        if (typeof value === "string") {
            const trimmed = value.trim();
            if ((trimmed.startsWith("{") || trimmed.startsWith("[")) && value.length <= 2 * MAX_TEXT) {
                try { return JSON.stringify(clean(JSON.parse(value), depth + 1)); } catch { /* Plain text. */ }
            }
            return text(value);
        }
        if (Array.isArray(value)) return value.slice(0, 1000).map((item) => clean(item, depth + 1)).concat(value.length > 1000 ? [`[另有 ${value.length - 1000} 项已省略]`] : []);
        if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, secretKey(key) ? MASK : clean(item, depth + 1)]));
        return value;
    }
    return { clean, text, register };
}

export function createWorkJournal(root, environment = process.env) {
    const directory = join(root, "logs", "work");
    const redact = createRedactor(environment);
    const files = new Map();
    function record(context, event) {
        try {
            const runtime = context.runtime || "external";
            const threadId = context.threadId || "";
            const sessionId = runtime + ":" + (threadId || context.clientId || "service");
            let file = files.get(sessionId);
            if (!file) {
                mkdirSync(directory, { recursive: true });
                file = join(directory, createHash("sha256").update(sessionId).digest("hex").slice(0, 40) + ".jsonl");
                if (!existsSync(file)) appendFileSync(file, JSON.stringify({ type: "session", id: sessionId, runtime, threadId, canvasId: context.canvasId || "", createdAt: Date.now(), workspace: root }) + "\n", "utf8");
                files.set(sessionId, file);
            }
            if (statSync(file).size > 16 * 1024 * 1024) {
                const rotated = join(directory, createHash("sha256").update(sessionId).digest("hex").slice(0, 40) + "." + Date.now() + "-" + randomUUID().slice(0, 8) + ".jsonl");
                appendFileSync(rotated, JSON.stringify({ type: "session", id: sessionId, runtime, threadId, canvasId: context.canvasId || "", createdAt: Date.now(), workspace: root }) + "\n", "utf8");
                files.set(sessionId, rotated); file = rotated;
            }
            redact.register(event.secrets);
            const { secrets: _, ...safeEvent } = event;
            appendFileSync(file, JSON.stringify(redact.clean({ ...safeEvent, id: event.id || randomUUID(), time: event.time ?? Date.now(), runtime, threadId, canvasId: context.canvasId || "" })) + "\n", "utf8");
        } catch { /* Logging must never fail or repeat a generation request. */ }
    }
    return { record, register: redact.register };
}

function parseJson(value) {
    if (typeof value !== "string") return value;
    try { return JSON.parse(value); } catch { return value; }
}
function textBlocks(content) {
    if (typeof content === "string") return content;
    return Array.isArray(content) ? content.filter((item) => item?.type === "text").map((item) => item.text || "").join("\n") : "";
}
function short(value, length = 140) {
    return (typeof value === "string" ? value : JSON.stringify(value) || "").replace(/\s+/g, " ").slice(0, length);
}
function callUsage(value = {}) {
    const count = (key) => {
        const amount = Number(value[key]);
        return Number.isFinite(amount) && amount > 0 ? Math.trunc(amount) : 0;
    };
    const inputTokens = count("inputTokens");
    const cacheReadTokens = count("cacheReadTokens");
    const cacheWriteTokens = count("cacheWriteTokens");
    return {
        inputTokens,
        cacheReadTokens,
        cacheWriteTokens,
        contextTokens: inputTokens + cacheReadTokens + cacheWriteTokens,
        outputTokens: count("outputTokens"),
        totalTokens: count("totalTokens"),
    };
}
function visibleTask(records) {
    for (const record of records) {
        if (record.type !== "user/message") continue;
        let content = textBlocks(record.data?.content || record.data?.message?.content).trim();
        if (!content || content.startsWith("Current runtime context.") || content.startsWith("<system-reminder>")) continue;
        const project = content.match(/"project"\s*:\s*\{[^}]*"title"\s*:\s*"([^"]+)/)?.[1] || "";
        if (content.includes("【画布业务 Skill 自动发现】")) content = content.slice(content.lastIndexOf("]\n\n") + 3);
        const lines = content.split(/\r?\n/).map((line) => line.trim()).filter((line) => line && !/^(?:本次引用|附图顺序|你通过 infinite-canvas|可用 list_skills|画布工具名称|需要最新信息|咨询不自动写画布|媒体能力与参数)/.test(line));
        const task = lines.find((line) => !line.startsWith("{") && !line.startsWith("[")) || "";
        return { project, task: short(task, 42) };
    }
    return { project: "", task: "" };
}
function harnessTitle(records, header) {
    const visible = visibleTask(records);
    const nativeTitle = records.filter((record) => record.type === "session/title").at(-1)?.data;
    const fallback = typeof nativeTitle === "string" ? nativeTitle : nativeTitle?.title || "";
    const task = visible.task || short(fallback, 42) || "未命名任务";
    const source = visible.project ? "画布" : /Reply OK|Do not call tools/i.test(task) ? "自检" : "Harness";
    const parts = [source, visible.project, task].filter(Boolean);
    return parts.join(" · ") + " · " + new Date(Number(header.createdAt) || Date.now()).toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });
}
function samePath(a, b) {
    return typeof a === "string" && resolve(a).replace(/[\\/]+$/, "").toLowerCase() === resolve(b).replace(/[\\/]+$/, "").toLowerCase();
}
function readHeader(file, compressed) {
    const descriptor = openSync(file, "r");
    try {
        const input = Buffer.alloc(Math.min(statSync(file).size, 1024 * 1024));
        const size = readSync(descriptor, input, 0, input.length, 0);
        const text = (compressed ? zstdDecompressSync(input.subarray(0, size), { maxOutputLength: 1024 * 1024 }) : input.subarray(0, size)).toString("utf8");
        return JSON.parse(text.split(/\r?\n/)[0].replace(/^\uFEFF/, ""));
    } finally { closeSync(descriptor); }
}

export function readHarnessRecords(file) {
    const warnings = [];
    const size = statSync(file).size;
    if (size > MAX_FILE) return { records: [], warnings: ["该 Harness 日志超过 64 MB，未载入；原始日志仍保留。"] };
    const input = readFileSync(file), records = [], decoder = new StringDecoder("utf8");
    let offset = 0, pending = "", decoded = 0;
    while (offset < input.length) {
        let result;
        try { result = zstdDecompressSync(input.subarray(offset), { info: true, maxOutputLength: 16 * 1024 * 1024 }); }
        catch { warnings.push("日志末尾尚未写完或存在损坏；已显示此前完整记录。"); break; }
        if (!result.engine.bytesWritten) break;
        offset += result.engine.bytesWritten;
        decoded += result.buffer.length;
        if (decoded > 128 * 1024 * 1024) { warnings.push("解压内容超过 128 MB，仅显示已解析部分。"); break; }
        const lines = (pending + decoder.write(result.buffer)).split("\n");
        pending = lines.pop();
        for (const line of lines) {
            if (!line.trim()) continue;
            try { records.push(JSON.parse(line)); } catch { warnings.push("已跳过一条不完整记录。"); }
        }
        if (records.length > MAX_RECORDS * 2) { records.splice(0, records.length - MAX_RECORDS); warnings.push("日志较长，仅载入最近 12000 条原始事件；原文件完整保留。"); }
    }
    pending += decoder.end();
    if (pending.trim()) { try { records.push(JSON.parse(pending)); } catch { warnings.push("日志末尾尚未写完。"); } }
    if (records.length > MAX_RECORDS) warnings.push("日志较长，仅载入最近 12000 条原始事件；原文件完整保留。");
    return { records: records.slice(-MAX_RECORDS), warnings: [...new Set(warnings)] };
}

export function harnessEntries(records) {
    const entries = [], calls = new Map();
    for (const record of records) {
        const data = record.data || {};
        const time = Number(record.time || record.createdAt) || 0;
        if (record.type === "tool/call") {
            const entry = { id: "h-tool:" + data.callId, time, kind: "tool", name: String(data.name || "工具调用").replace(/^mcp__infinite-canvas__/, ""), status: "running", turn: data.turn, request: parseJson(data.arguments), callId: data.callId };
            entries.push(entry); calls.set(data.callId, entry);
        } else if (record.type === "tool/result") {
            const message = data.message || {};
            let entry = calls.get(message.toolCallId);
            if (!entry) { entry = { id: "h-tool:" + message.toolCallId, time, kind: "tool", name: "工具返回（请求不在当前日志片段）", callId: message.toolCallId, turn: data.turn }; entries.push(entry); }
            entry.response = parseJson(textBlocks(message.content));
            entry.status = message.isError || entry.response?.ok === false ? "error" : "success";
            entry.durationMs = Math.max(0, time - entry.time);
            if (entry.status === "error") entry.error = entry.response?.message || entry.response?.error || "工具执行失败";
        } else if (record.type === "user/message") {
            const content = textBlocks(data.content || data.message?.content);
            if (content) entries.push({ id: "h-user:" + (data.id || record.seq), time, kind: "request", name: "用户 / 上下文输入", status: "info", request: content, turn: data.turn });
        } else if (record.type === "assistant/message") {
            const message = data.message || {};
            const content = textBlocks(message.content);
            const usage = data.usage ? callUsage(data.usage) : undefined;
            if (content || usage) entries.push({ id: "h-response:" + (message.id || record.seq), time, kind: "response", name: "Harness 回复", status: "success", response: content, usage, turn: data.turn });
        } else if (record.type === "turn/end") {
            const reason = data.reason?.kind || "completed";
            if (reason !== "completed") {
                entries.push({ id: "h-end:" + record.seq, time, kind: "lifecycle", name: reason === "aborted" ? "对话已中止" : "对话结束", status: reason === "aborted" ? "cancelled" : "error", response: data.reason, turn: data.turn });
                for (const entry of entries) if (entry.kind === "tool" && entry.status === "running" && entry.turn === data.turn) entry.status = reason === "aborted" ? "cancelled" : "error";
            }
        }
    }
    return entries;
}

export function harnessUsage(records) {
    const usage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, totalTokens: 0, requests: 0, maxInputUsage: null, maxOutputUsage: null };
    for (const record of records) {
        if (record.type !== "assistant/message" || !record.data?.usage) continue;
        const current = callUsage(record.data.usage);
        usage.inputTokens += current.inputTokens;
        usage.outputTokens += current.outputTokens;
        usage.cacheReadTokens += current.cacheReadTokens;
        usage.cacheWriteTokens += current.cacheWriteTokens;
        usage.totalTokens += current.totalTokens;
        usage.requests++;
        if (!usage.maxInputUsage || current.contextTokens > usage.maxInputUsage.contextTokens) usage.maxInputUsage = current;
        if (!usage.maxOutputUsage || current.outputTokens > usage.maxOutputUsage.outputTokens) usage.maxOutputUsage = current;
    }
    usage.maxInputTokens = usage.maxInputUsage?.contextTokens || 0;
    usage.maxOutputTokens = usage.maxOutputUsage?.outputTokens || 0;
    const reusableInput = usage.inputTokens + usage.cacheReadTokens;
    usage.cacheHitRate = reusableInput > 0 ? usage.cacheReadTokens / reusableInput : 0;
    usage.uncachedInputTokens = usage.inputTokens;
    return usage;
}

function journalRecords(file) {
    if (statSync(file).size > MAX_FILE) return [];
    return readFileSync(file, "utf8").split("\n").filter(Boolean).flatMap((line) => { try { return [JSON.parse(line)]; } catch { return []; } }).slice(-MAX_RECORDS);
}
export function journalEntries(records) {
    const entries = [], pending = new Map();
    for (const event of records) {
        if (event.type === "session") continue;
        const key = event.requestId || event.id;
        if (event.phase === "request") {
            const entry = { id: "w:" + key, time: event.time, kind: event.kind, name: event.name, status: "running", request: event.request, requestId: key };
            entries.push(entry); pending.set(key, entry);
        } else if (event.phase === "result") {
            let entry = pending.get(key);
            if (!entry) { entry = { id: "w:" + key, time: event.time, kind: event.kind, name: event.name }; entries.push(entry); }
            Object.assign(entry, { response: event.response, status: event.error || event.response?.ok === false ? "error" : "success", durationMs: event.durationMs ?? Math.max(0, event.time - entry.time), error: event.error });
        } else entries.push({ id: "w:" + key, time: event.time, kind: event.kind, name: event.name, status: event.status || "info", request: event.request, response: event.response, error: event.error });
    }
    return entries;
}

function discover(root, home, warnings) {
    const sessions = [], byThread = new Map();
    const base = join(home, "sessions");
    if (existsSync(base)) for (const workspace of readdirSync(base, { withFileTypes: true }).filter((item) => item.isDirectory())) {
        const directory = join(base, workspace.name);
        for (const child of readdirSync(directory, { withFileTypes: true }).filter((item) => item.isDirectory())) {
            const file = join(directory, child.name, "session.v4.jsonl.zstd");
            if (!existsSync(file)) continue;
            try {
                const header = readHeader(file, true);
                if (!samePath(header.cwd, root)) continue;
                const records = readHarnessRecords(file).records;
                const item = { id: "harness:" + child.name, threadId: header.id || child.name, runtime: "dsh", source: "Harness", title: harnessTitle(records, header), updatedAt: statSync(file).mtimeMs, createdAt: header.createdAt, native: file, journals: [] };
                sessions.push(item); byThread.set("dsh:" + item.threadId, item);
            } catch { warnings.push("有一份 Harness 会话尚未完成写入，暂未列出。"); }
        }
    }
    const work = join(root, "logs", "work");
    if (existsSync(work)) for (const file of readdirSync(work).filter((name) => name.endsWith(".jsonl"))) {
        try {
            const location = join(work, file), header = readHeader(location, false);
            if (header.type !== "session" || !samePath(header.workspace, root)) continue;
            const key = header.runtime + ":" + (header.threadId || header.id);
            let item = byThread.get(key);
            if (!item) {
                item = { id: "work:" + createHash("sha256").update(header.id).digest("hex").slice(0, 40), threadId: header.threadId, runtime: header.runtime, source: "Agent", title: (header.runtime === "dsh" ? "Harness" : header.runtime === "codex" ? "Codex" : "外部 Agent") + " · " + (header.canvasId || header.threadId || "工作记录").slice(0, 42), canvasId: header.canvasId, updatedAt: 0, createdAt: header.createdAt, journals: [] };
                sessions.push(item); byThread.set(key, item);
            }
            item.updatedAt = Math.max(item.updatedAt, statSync(location).mtimeMs); item.journals.push(location);
            item.createdAt = Math.min(item.createdAt, header.createdAt);
            if (header.canvasId) {
                item.canvasId = header.canvasId;
                if (!item.native) item.title = "画布 · " + header.canvasId.slice(0, 18) + " · " + new Date(Number(header.createdAt) || Date.now()).toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });
            }
        } catch { warnings.push("有一份工作日志尚未完成写入，暂未列出。"); }
    }
    return sessions.sort((a, b) => b.updatedAt - a.updatedAt);
}

export function queryWorkLog(root, input = {}, options = {}) {
    let environment = options.environment;
    if (!environment) {
        const file = join(root, ".env");
        environment = { ...process.env, ...(existsSync(file) ? parseEnv(readFileSync(file, "utf8").replace(/^\uFEFF/, "")) : {}) };
    }
    const home = options.dshHome || environment.DEEPSEEK_HARNESS_HOME || environment.DSH_HOME || join(homedir(), ".dsh");
    const redact = createRedactor(environment), warnings = [];
    const sessions = discover(root, resolve(root, home), warnings);
    const selected = input.sessionId ? sessions.find((session) => session.id === input.sessionId) : sessions[0];
    if (input.sessionId && !selected) throw new Error("所选会话已不存在，请刷新列表。");
    let entries = [], usage = harnessUsage([]);
    if (selected?.native) {
        const native = readHarnessRecords(selected.native); warnings.push(...native.warnings);
        entries.push(...harnessEntries(native.records));
        usage = harnessUsage(native.records);
        selected.title = harnessTitle(native.records, { createdAt: selected.createdAt });
    }
    if (selected) for (const file of selected.journals) entries.push(...journalEntries(journalRecords(file)).filter((entry) => !selected.native || entry.kind === "rpc" || entry.kind === "context"));
    entries.sort((a, b) => a.time - b.time);
    entries = entries.map((entry) => redact.clean(entry));
    const latestContext = entries.filter((entry) => entry.kind === "context").at(-1)?.response || null;
    if (input.action === "detail") {
        const entry = entries.find((item) => item.id === input.entryId);
        if (!entry) throw new Error("这条记录已不在当前日志片段中，请刷新后重新选择。");
        return { ok: true, entry, warnings };
    }
    if (input.action === "export") {
        if (typeof input.outputPath !== "string" || !isAbsolute(input.outputPath) || !/\.json$/i.test(input.outputPath)) throw new Error("请通过保存窗口选择 JSON 导出文件。");
        writeFileSync(input.outputPath, JSON.stringify({ exportedAt: new Date().toISOString(), session: selected ? redact.clean(publicSession(selected)) : null, usage, entries, warnings, note: "密钥和 Token 已脱敏；超长字段和媒体 base64 已明确省略。" }, null, 2), "utf8");
        return { ok: true, count: entries.length, outputPath: input.outputPath };
    }
    const summary = { total: entries.length, tools: entries.filter((entry) => entry.kind === "tool").length, skills: entries.filter((entry) => entry.kind === "tool" && /^(?:list_skills|read_skill|read_skill_file)$/.test(entry.name)).length, errors: entries.filter((entry) => entry.status === "error").length };
    const search = String(input.search || "").trim().toLowerCase();
    const filtered = entries.filter((entry) => (!input.kind || input.kind === "all" || (input.kind === "skill" ? entry.kind === "tool" && /skill/.test(entry.name) : input.kind === "error" ? entry.status === "error" : entry.kind === input.kind)) && (!search || JSON.stringify(entry).toLowerCase().includes(search)));
    const limit = Math.min(MAX_ENTRIES, Math.max(1, Number(input.limit) || MAX_ENTRIES));
    return { ok: true, sessions: sessions.map((session) => redact.clean(publicSession(session))), selectedSessionId: selected?.id || "", summary, usage, context: latestContext, filteredCount: filtered.length, entries: filtered.slice(-limit).reverse().map(({ request, response, ...entry }) => ({ ...entry, requestPreview: short(request), responsePreview: short(response || entry.error) })), warnings: [...new Set(warnings)], limit };
}
function publicSession({ native, journals, ...session }) { return session; }
