/**
 * 文件职责：实现Web 构建辅助脚本中的启动、生产环境职责。
 */

import { cpSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseEnv } from "node:util";

const envFile = resolve(process.cwd(), ".env");
if (existsSync(envFile)) Object.assign(process.env, parseEnv(readFileSync(envFile, "utf8").replace(/^\uFEFF/, "")));

const standalone = resolve(process.cwd(), ".next/standalone");
const staticSource = resolve(process.cwd(), ".next/static");
const staticTarget = resolve(standalone, ".next/static");
if (existsSync(staticSource)) {
    mkdirSync(resolve(standalone, ".next"), { recursive: true });
    cpSync(staticSource, staticTarget, { recursive: true, force: true });
}
const publicSource = resolve(process.cwd(), "public");
if (existsSync(publicSource)) cpSync(publicSource, resolve(standalone, "public"), { recursive: true, force: true });

await import("../.next/standalone/server.js");
