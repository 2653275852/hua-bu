import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { queryWorkLog } from "./work-log.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
try {
    let input = "";
    for await (const chunk of process.stdin) { input += chunk; if (input.length > 65536) throw new Error("查询参数过长"); }
    process.stdout.write(JSON.stringify(queryWorkLog(root, input.trim() ? JSON.parse(input) : {})));
} catch (error) {
    process.stdout.write(JSON.stringify({ ok: false, error: error.message || "读取工作日志失败" }));
    process.exitCode = 1;
}
