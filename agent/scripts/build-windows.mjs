import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
if (process.platform !== "win32" || process.arch !== "x64") throw new Error("此打包脚本需要 Windows x64");
const compiler = join(process.env.WINDIR || "C:\\Windows", "Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe");
if (!existsSync(compiler)) throw new Error("未找到 Windows .NET Framework C# 编译器");
const runtime = join(root, "runtime"); mkdirSync(runtime, { recursive: true });
if (resolve(process.execPath).toLowerCase() !== join(runtime, "node.exe").toLowerCase()) cpSync(process.execPath, join(runtime, "node.exe"));
const nodeLicense = [join(dirname(process.execPath), "LICENSE"), join(runtime, "NODE-LICENSE.txt")].find(existsSync);
if (!nodeLicense) throw new Error("请使用带 LICENSE 的官方 Node 目录打包");
if (resolve(nodeLicense) !== join(runtime, "NODE-LICENSE.txt")) cpSync(nodeLicense, join(runtime, "NODE-LICENSE.txt"));
const binary = join(root, "CanvasAgent.exe");
execFileSync(compiler, ["/nologo", "/target:winexe", "/main:CanvasAgentWindows.DesktopEntry", "/platform:x64", "/optimize+", "/utf8output", "/out:" + binary,
    "/win32icon:" + join(root, "desktop", "windows", "huanxian-lamb.ico"),
    "/win32manifest:" + join(root, "desktop", "windows", "app.manifest"),
    "/resource:" + join(root, "desktop", "windows", "DesktopShell.xaml") + ",DesktopShell",
    "/resource:" + join(root, "desktop", "windows", "huanxian-lamb.ico") + ",BrandIcon",
    "/resource:" + join(root, "desktop", "windows", "huanxian-lamb.png") + ",BrandLogo",
    "/reference:System.Xaml.dll",
    ...["PresentationFramework.dll", "PresentationCore.dll", "WindowsBase.dll", "WindowsFormsIntegration.dll"].map((name) => "/reference:" + join(process.env.WINDIR || "C:/Windows", "Microsoft.NET", "Framework64", "v4.0.30319", "WPF", name)),
    "/reference:System.Windows.Forms.dll", "/reference:System.Drawing.dll", "/reference:System.Net.Http.dll", "/reference:System.Web.Extensions.dll", join(root, "desktop", "windows", "CanvasAgent.cs"), join(root, "desktop", "windows", "WorkLogView.cs"), join(root, "desktop", "windows", "DesktopShell.cs")], { stdio: "inherit" });
console.log("Windows 工具已构建：" + binary);
if (process.argv.includes("--package")) {
    const release = join(root, "dist", "windows", "CanvasAgent-Windows-x64");
    if (existsSync(release)) throw new Error("发布目录已存在。请先将原发布目录重命名保存，再重新打包，避免覆盖配置");
    mkdirSync(release, { recursive: true });
    for (const name of ["CanvasAgent.exe", "index.mjs", "src", "runtime", "node_modules", "skills", "LICENSE"]) {
        cpSync(join(root, name), join(release, name), { recursive: true, dereference: true, filter: (source) => !/\.test\.(mjs|cjs|ts)$/.test(source) });
    }
    cpSync(join(root, "desktop", "WINDOWS-TOOL.md"), join(release, "使用说明.md"));
    const files = ["CanvasAgent.exe", "runtime/node.exe", "index.mjs", "src/runtimes/deepseek-harness.mjs", "src/runtimes/deepseek-harness.patch.yml", "src/runtimes/deepseek-steering-plugin.mjs", "src/local-server.mjs", "src/work-log.mjs", "src/work-log-cli.mjs"];
    writeFileSync(join(release, "release-manifest.json"), JSON.stringify({ version: JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version, node: process.version, platform: "win32-x64", hashes: Object.fromEntries(files.map((name) => [name, createHash("sha256").update(readFileSync(join(release, name))).digest("hex")])) }, null, 2));
    // Runtime settings are entered on first launch. Never distribute local API keys.
    console.log("便携目录已生成（未复制本机 .env 和任何密钥）：" + release);
}
