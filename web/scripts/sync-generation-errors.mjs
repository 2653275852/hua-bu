/**
 * 文件职责：实现Web 构建辅助脚本中的同步、生成、errors职责。
 */

import { readFileSync, writeFileSync } from "node:fs";

// The frontend owns a build-time copy so it can run independently from the API project.
const source = readFileSync(new URL("../config/generation-error-rules.json", import.meta.url));
const target = new URL("../src/lib/generation-error-rules.json", import.meta.url);
let current;
try { current = readFileSync(target); } catch {}
if (!current?.equals(source)) writeFileSync(target, source);
