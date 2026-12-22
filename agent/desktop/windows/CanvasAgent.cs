using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Net.Http;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;

namespace CanvasAgentWindows {
    internal static class Program {
        internal static readonly string Root = AppDomain.CurrentDomain.BaseDirectory.TrimEnd(Path.DirectorySeparatorChar);
        internal static readonly string Scope = "Local\\CanvasAgent." + BitConverter.ToString(SHA256.Create().ComputeHash(Encoding.UTF8.GetBytes(Root.ToLowerInvariant()))).Replace("-", "").Substring(0, 20);
        [STAThread] static int Main(string[] args) {
            System.Net.ServicePointManager.SecurityProtocol = System.Net.SecurityProtocolType.Tls12;
            Application.EnableVisualStyles(); Application.SetCompatibleTextRenderingDefault(false);
            try {
                int urlIndex = Array.IndexOf(args, "--canvas-url");
                if (urlIndex >= 0) { Uri address; if (urlIndex + 1 >= args.Length || !Uri.TryCreate(args[urlIndex + 1], UriKind.Absolute, out address) || (address.Scheme != "http" && address.Scheme != "https") || !String.IsNullOrEmpty(address.UserInfo)) throw new Exception("网页地址无效"); new EnvFile(Root).Save(new Dictionary<string, string> { { "CANVAS_WEB_URL", address.AbsoluteUri } }); }
                if (args.Contains("--verify")) { Verify().GetAwaiter().GetResult(); return 0; }
                string action = args.Contains("--stop") ? "stop" : args.Contains("--exit") ? "exit" : args.Contains("--open") ? "open" : args.Contains("--start") ? "start" : "show";
                if (args.Contains("--render-check")) {
                    using (var form = new MainWindow(false)) { form.StartPosition = FormStartPosition.Manual; form.Location = new Point(-10000, -10000); form.ShowInTaskbar = false; form.Show(); Application.DoEvents(); form.RenderChecks(); }
                    return 0;
                }
                bool first; using (var mutex = new Mutex(true, Scope, out first)) {
                    if (!first) { using (var signal = EventWaitHandle.OpenExisting(Scope + "." + action)) signal.Set(); return 0; }
                    if (action == "stop" || action == "exit") { using (var service = new AgentService(Root)) service.StopAsync().GetAwaiter().GetResult(); return 0; }
                    Application.Run(new MainWindow(args.Contains("--start") || args.Contains("--open"), args.Contains("--tray"), args.Contains("--open")));
                }
                return 0;
            } catch (Exception error) {
                Directory.CreateDirectory(Path.Combine(Root, "logs"));
                var settings = new EnvFile(Root); File.WriteAllText(Path.Combine(Root, "logs", "desktop-error.log"), settings.Redact(error.ToString()), Encoding.UTF8);
                if (!args.Contains("--verify")) MessageBox.Show(settings.Redact(error.Message), "Canvas Agent", MessageBoxButtons.OK, MessageBoxIcon.Error);
                return 1;
            }
        }
        static async Task Verify() {
            using (var service = new AgentService(Root)) {
                var values = new Dictionary<string, string> { { "A", "一行 # 值" }, { "B", "含\"引号\\路径" } };
                foreach (var pair in values) if (EnvFile.Decode(EnvFile.Encode(pair.Value)) != pair.Value) throw new Exception("配置编码自检失败");
                await service.StartAsync(); await service.CheckHarnessAsync();
                File.WriteAllText(Path.Combine(Root, "logs", "desktop-verification.json"), Json.Write(new { success = true, bundledNode = await service.NodeVersionAsync(), harness = "initialized", checkedAt = DateTimeOffset.Now.ToString("o") }), Encoding.UTF8);
                // Leave the pre-existing service alone; a newly launched verification child is job-owned.
            }
        }
    }

    internal static class Json {
        static JavaScriptSerializer Serializer() { return new JavaScriptSerializer { MaxJsonLength = 64 * 1024 * 1024, RecursionLimit = 128 }; }
        internal static string Write(object value) { return Serializer().Serialize(value); }
        internal static Dictionary<string, object> Read(string text) { return Serializer().Deserialize<Dictionary<string, object>>(text); }
        internal static string Text(Dictionary<string, object> value, string key) { object result; return value.TryGetValue(key, out result) && result != null ? Convert.ToString(result) : ""; }
    }

    internal sealed class EnvFile {
        internal readonly string FilePath;
        readonly object gate = new object();
        readonly Dictionary<string, string> values = new Dictionary<string, string>(StringComparer.Ordinal);
        internal EnvFile(string root) { FilePath = Path.Combine(root, ".env"); Reload(); }
        internal void Reload() {
            lock (gate) {
            values.Clear();
            if (!File.Exists(FilePath)) return;
            foreach (string line in File.ReadAllLines(FilePath, Encoding.UTF8)) {
                var match = Regex.Match(line.TrimStart('\uFEFF'), @"^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$");
                if (match.Success) values[match.Groups[1].Value] = Decode(match.Groups[2].Value);
            }
            }
        }
        internal string Get(string key, string fallback = "") { lock (gate) { string value; return values.TryGetValue(key, out value) ? value : fallback; } }
        internal static string Decode(string text) {
            text = text.Trim();
            if (text.StartsWith("\"")) { try { return new JavaScriptSerializer().Deserialize<string>(text); } catch { throw new Exception(".env 中双引号值格式错误，请在配置页重新保存对应设置"); } }
            if (text.StartsWith("'") && text.EndsWith("'")) return text.Substring(1, text.Length - 2);
            int comment = text.IndexOf('#'); return (comment < 0 ? text : text.Substring(0, comment)).TrimEnd();
        }
        internal static string Encode(string value) { return Json.Write(value); }
        internal void Save(Dictionary<string, string> changes) {
            var lines = File.Exists(FilePath) ? File.ReadAllLines(FilePath, Encoding.UTF8).ToList() : new List<string>();
            var written = new HashSet<string>(); var output = new List<string>();
            foreach (string line in lines) {
                var match = Regex.Match(line.TrimStart('\uFEFF'), @"^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=");
                if (match.Success && changes.ContainsKey(match.Groups[1].Value)) {
                    string key = match.Groups[1].Value; if (written.Add(key)) output.Add(key + "=" + Encode(changes[key]));
                } else output.Add(line);
            }
            foreach (var pair in changes) if (written.Add(pair.Key)) output.Add(pair.Key + "=" + Encode(pair.Value));
            string temporary = FilePath + "." + Guid.NewGuid().ToString("N") + ".tmp";
            try { File.WriteAllLines(temporary, output, new UTF8Encoding(false)); if (File.Exists(FilePath)) File.Replace(temporary, FilePath, null); else File.Move(temporary, FilePath); }
            finally { if (File.Exists(temporary)) File.Delete(temporary); }
            Reload();
        }
        internal string Redact(string text) {
            if (String.IsNullOrEmpty(text)) return "";
            lock (gate) {
            foreach (var pair in values) if (pair.Value.Length >= 6 && Regex.IsMatch(pair.Key, "KEY|TOKEN|SECRET|PASSWORD|DSN", RegexOptions.IgnoreCase)) text = text.Replace(pair.Value, "[已隐藏]");
            }
            text = Regex.Replace(text, @"(?i)(Connect token:\s*).*", "$1[已隐藏]");
            return Regex.Replace(text, @"(?i)(Bearer\s+)[^\s]+", "$1[已隐藏]");
        }
    }

    internal sealed class ProcessJob : IDisposable {
        IntPtr handle;
        [StructLayout(LayoutKind.Sequential)] struct Basic { internal long ProcessTime, JobTime; internal uint Flags; internal UIntPtr Min, Max; internal uint Active; internal UIntPtr Affinity; internal uint Priority, Scheduling; }
        [StructLayout(LayoutKind.Sequential)] struct Counters { internal ulong ReadOps, WriteOps, OtherOps, ReadBytes, WriteBytes, OtherBytes; }
        [StructLayout(LayoutKind.Sequential)] struct Limits { internal Basic Basic; internal Counters IO; internal UIntPtr ProcessMemory, JobMemory, PeakProcess, PeakJob; }
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern IntPtr CreateJobObject(IntPtr attributes, string name);
        [DllImport("kernel32.dll", SetLastError = true)] static extern bool SetInformationJobObject(IntPtr job, int kind, IntPtr info, uint size);
        [DllImport("kernel32.dll", SetLastError = true)] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
        [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr value);
        internal ProcessJob(Process process) {
            handle = CreateJobObject(IntPtr.Zero, null); if (handle == IntPtr.Zero) throw new Exception("无法创建进程监护容器");
            var limits = new Limits(); limits.Basic.Flags = 0x2000;
            int size = Marshal.SizeOf(limits); IntPtr memory = Marshal.AllocHGlobal(size);
            try { Marshal.StructureToPtr(limits, memory, false); if (!SetInformationJobObject(handle, 9, memory, (uint)size) || !AssignProcessToJobObject(handle, process.Handle)) throw new Exception("无法绑定 Agent 进程监护：" + Marshal.GetLastWin32Error()); }
            catch { Dispose(); throw; } finally { Marshal.FreeHGlobal(memory); }
        }
        public void Dispose() { if (handle != IntPtr.Zero) { CloseHandle(handle); handle = IntPtr.Zero; } }
    }

    internal sealed class AgentService : IDisposable {
        internal readonly string Root;
        internal readonly EnvFile Settings;
        readonly HttpClient http = new HttpClient(new HttpClientHandler { UseProxy = false }) { Timeout = TimeSpan.FromSeconds(80) };
        readonly object logLock = new object();
        internal event Action<string> Logged;
        internal Process Child;
        ProcessJob job;
        string activeEndpoint, activeToken;
        internal AgentService(string root) { Root = root; Settings = new EnvFile(root); Directory.CreateDirectory(Path.Combine(root, "logs")); }
        internal int Port { get { int port; if (!Int32.TryParse(Settings.Get("CANVAS_AGENT_PORT", "3210"), out port) || port < 1 || port > 65535) throw new Exception("Agent 端口必须是 1–65535 的数字"); return port; } }
        internal string Endpoint { get { return "http://127.0.0.1:" + Port; } }
        internal string Node { get { return Path.Combine(Root, "runtime", "node.exe"); } }
        internal void Log(string text) {
            text = Settings.Redact(text); string line = DateTimeOffset.Now.ToString("yyyy-MM-dd HH:mm:ss zzz") + "  " + text;
            try {
                lock (logLock) { string file = Path.Combine(Root, "logs", "desktop.log"); if (File.Exists(file) && new FileInfo(file).Length > 1048576) { string old = file + ".1"; if (File.Exists(old)) File.Delete(old); File.Move(file, old); } File.AppendAllText(file, line + Environment.NewLine, Encoding.UTF8); }
            } catch (IOException) { line += " [日志暂时不可写]"; }
            catch (UnauthorizedAccessException) { line += " [日志暂时不可写]"; }
            var handler = Logged; if (handler != null) handler(line);
        }
        internal async Task<Dictionary<string, object>> RequestAsync(string path, object body = null, int timeout = 5) {
            using (var cancel = new CancellationTokenSource(TimeSpan.FromSeconds(timeout))) using (var request = new HttpRequestMessage(body == null ? HttpMethod.Get : HttpMethod.Post, (activeEndpoint ?? Endpoint) + path)) {
                request.Headers.ConnectionClose = true;
                request.Headers.Add("x-canvas-agent-token", activeToken ?? Settings.Get("CANVAS_AGENT_TOKEN"));
                if (body != null) request.Content = new StringContent(Json.Write(body), Encoding.UTF8, "application/json");
                using (var response = await http.SendAsync(request, cancel.Token)) {
                    string text = await response.Content.ReadAsStringAsync();
                    Dictionary<string, object> value; try { value = Json.Read(text); } catch { throw new Exception("本地端口未返回 Agent 数据，请检查端口占用"); }
                    if (!response.IsSuccessStatusCode) throw new Exception(Json.Text(value, "error")); return value;
                }
            }
        }
        internal async Task<Dictionary<string, object>> HealthAsync() {
            var health = await RequestAsync("/health", null, 3);
            if (Json.Text(health, "service") != "infinite-canvas-agent" || !String.Equals(Path.GetFullPath(Json.Text(health, "workspace")).TrimEnd('\\'), Root.TrimEnd('\\'), StringComparison.OrdinalIgnoreCase)) throw new Exception("该端口属于另一个项目，未执行停止或重启");
            return health;
        }
        internal async Task<Dictionary<string, object>> ReadWorkLogAsync(object query) {
            string script = Path.Combine(Root, "src", "work-log-cli.mjs");
            if (!File.Exists(Node) || !File.Exists(script)) throw new Exception("工作日志组件不完整，请使用更新后的完整工具目录");
            var info = new ProcessStartInfo(Node, "\"" + script + "\"") { WorkingDirectory = Root, UseShellExecute = false, CreateNoWindow = true, RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true, StandardOutputEncoding = Encoding.UTF8, StandardErrorEncoding = Encoding.UTF8 };
            using (var process = new Process { StartInfo = info }) {
                process.Start(); var output = process.StandardOutput.ReadToEndAsync(); var errors = process.StandardError.ReadToEndAsync();
                byte[] input = Encoding.UTF8.GetBytes(Json.Write(query)); await process.StandardInput.BaseStream.WriteAsync(input, 0, input.Length); process.StandardInput.Close();
                if (!await Task.Run(() => process.WaitForExit(20000))) { try { process.Kill(); } catch (InvalidOperationException) { } throw new Exception("工作日志读取超时，请稍后刷新；Agent 仍正常运行"); }
                string text = await output; await errors;
                Dictionary<string, object> value;
                try { value = Json.Read(text); } catch { throw new Exception("工作日志格式无法解析，请查看工具目录是否完整"); }
                object success; if (process.ExitCode != 0 || !value.TryGetValue("ok", out success) || !Convert.ToBoolean(success)) throw new Exception(Settings.Redact(Json.Text(value, "error")));
                return value;
            }
        }
        internal async Task<string> NodeVersionAsync() {
            if (!File.Exists(Node)) throw new Exception("缺少内置 Node。请重新运行 build-windows 打包，不需要安装系统 Node");
            using (var node = new Process { StartInfo = new ProcessStartInfo(Node, "--version") { UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true } }) {
                node.Start(); var output = node.StandardOutput.ReadToEndAsync(); if (!await Task.Run(() => node.WaitForExit(5000))) { node.Kill(); throw new Exception("内置 Node 自检超时"); }
                string version = (await output).Trim(); Version parsed; if (!Version.TryParse(version.TrimStart('v'), out parsed) || parsed < new Version(24, 9)) throw new Exception("内置 Node 版本必须为 24.9 或更高"); return version;
            }
        }
        internal async Task StartAsync() {
            Settings.Reload();
            if (Child != null && Child.HasExited) { ReleaseJob(); Child = null; activeEndpoint = null; activeToken = null; }
            if (Settings.Get("CANVAS_AGENT_TOKEN").Length < 32) {
                var bytes = new byte[32]; using (var random = RandomNumberGenerator.Create()) random.GetBytes(bytes);
                Settings.Save(new Dictionary<string, string> { { "CANVAS_AGENT_TOKEN", BitConverter.ToString(bytes).Replace("-", "").ToLowerInvariant() }, { "CANVAS_AGENT_PORT", Port.ToString() } });
            }
            if (await PortOpenAsync()) {
                try { var health = await HealthAsync(); Child = Process.GetProcessById(Convert.ToInt32(health["pid"])); activeEndpoint = Endpoint; activeToken = Settings.Get("CANVAS_AGENT_TOKEN"); Log("已连接本项目的 Agent 服务"); return; }
                catch (TaskCanceledException) { throw new Exception("端口有服务但未响应，请先排查端口占用或点击重启"); }
            }
            await NodeVersionAsync();
            if (!File.Exists(Path.Combine(Root, "index.mjs")) || !Directory.Exists(Path.Combine(Root, "node_modules", "@deepseek-ai", "dsh-sdk-client"))) throw new Exception("Agent 文件不完整，请重新解压完整工具目录");
            ReleaseJob();
            var info = new ProcessStartInfo(Node, "\"" + Path.Combine(Root, "index.mjs") + "\"") { WorkingDirectory = Root, UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true, StandardOutputEncoding = Encoding.UTF8, StandardErrorEncoding = Encoding.UTF8 };
            info.EnvironmentVariables["PATH"] = Path.GetDirectoryName(Node) + Path.PathSeparator + info.EnvironmentVariables["PATH"];
            Child = new Process { StartInfo = info }; Child.OutputDataReceived += (s, e) => { if (e.Data != null) Log(e.Data); }; Child.ErrorDataReceived += (s, e) => { if (e.Data != null) Log(e.Data); };
            Child.Start();
            try { job = new ProcessJob(Child); } catch { if (!Child.HasExited) Child.Kill(); throw; }
            Child.BeginOutputReadLine(); Child.BeginErrorReadLine();
            for (int attempt = 0; attempt < 40; attempt++) {
                if (Child.HasExited) throw new Exception("Agent 启动后退出，退出码：" + Child.ExitCode + "；请查看日志");
                try { await HealthAsync(); activeEndpoint = Endpoint; activeToken = Settings.Get("CANVAS_AGENT_TOKEN"); Log("Agent 服务已启动，正在等待画布连接"); return; } catch (HttpRequestException) { }
                await Task.Delay(250);
            }
            await StopAsync(); throw new Exception("Agent 启动自检未通过，请查看日志");
        }
        internal async Task StopAsync() {
            if (job != null) { ReleaseJob(); Child = null; activeEndpoint = null; activeToken = null; Log("已停止本工具管理的 Agent 及其子进程"); return; }
            int pid = 0;
            if (await PortOpenAsync()) { try { var health = await HealthAsync(); pid = Convert.ToInt32(health["pid"]); } catch (HttpRequestException) { } catch (TaskCanceledException) { } }
            if (pid != 0) {
                using (var process = Process.GetProcessById(pid)) {
                    if (process.ProcessName != "node") throw new Exception("目标不是 Node 服务，已拒绝停止");
                    using (var killer = Process.Start(new ProcessStartInfo(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.System), "taskkill.exe"), "/PID " + pid + " /T /F") { UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true })) {
                        await killer.StandardOutput.ReadToEndAsync(); await killer.StandardError.ReadToEndAsync(); await Task.Run(() => killer.WaitForExit()); if (killer.ExitCode != 0) throw new Exception("停止 Agent 失败，请查看进程状态");
                    }
                }
                Log("已停止经过项目身份校验的 Agent 服务");
            }
            Child = null; activeEndpoint = null; activeToken = null;
        }
        async Task<bool> PortOpenAsync() {
            using (var socket = new TcpClient()) {
                try { var connect = socket.ConnectAsync("127.0.0.1", new Uri(activeEndpoint ?? Endpoint).Port); if (await Task.WhenAny(connect, Task.Delay(1200)) != connect) return false; await connect; return true; }
                catch (SocketException) { return false; }
            }
        }
        internal async Task CheckHarnessAsync() {
            if (String.IsNullOrWhiteSpace(Settings.Get("DEEPSEEK_API_KEY"))) throw new Exception("请先填写服务商 API Key 并启用配置");
            string client = "desktop-check-" + Guid.NewGuid().ToString("N"); var timer = Stopwatch.StartNew(); Exception failure = null;
            try {
                await RequestAsync("/events/poll?clientId=" + client);
                await RequestAsync("/connect", new { clientId = client, canvasId = "desktop-diagnostic", tools = new object[0] });
                await RequestAsync("/rpc", new { clientId = client, runtime = "dsh", method = "model/list", generation = 0, @params = new { } }, 75);
                Log("Harness 初始化自检通过，用时 " + timer.Elapsed.TotalSeconds.ToString("F1") + " 秒（未调用模型生成）");
            } catch (Exception error) { failure = error; }
            try { await RequestAsync("/disconnect", new { clientId = client }); } catch { }
            if (failure != null) throw failure;
        }
        void ReleaseJob() { if (job != null) { job.Dispose(); job = null; } }
        public void Dispose() { ReleaseJob(); http.Dispose(); }
    }

    internal static class DesktopArt {
        internal static System.Drawing.Drawing2D.GraphicsPath Round(RectangleF box, float radius) {
            float d = radius * 2; var path = new System.Drawing.Drawing2D.GraphicsPath();
            path.AddArc(box.X, box.Y, d, d, 180, 90); path.AddArc(box.Right - d, box.Y, d, d, 270, 90); path.AddArc(box.Right - d, box.Bottom - d, d, d, 0, 90); path.AddArc(box.X, box.Bottom - d, d, d, 90, 90); path.CloseFigure(); return path;
        }
        internal static Image Logo() { using (var stream = typeof(Program).Assembly.GetManifestResourceStream("BrandLogo")) return Image.FromStream(stream).Clone() as Image; }
        internal static Icon BrandIcon() { using (var stream = typeof(Program).Assembly.GetManifestResourceStream("BrandIcon")) return new Icon(stream); }
    }
    internal sealed class Surface : Panel {
        internal Color SurfaceColor = Color.White;
        internal Surface() { DoubleBuffered = true; BackColor = Color.Transparent; Padding = new Padding(1); }
        protected override void OnPaint(PaintEventArgs e) { base.OnPaint(e); e.Graphics.SmoothingMode = System.Drawing.Drawing2D.SmoothingMode.AntiAlias; using (var path = DesktopArt.Round(new RectangleF(1, 1, Width - 3, Height - 3), 16)) { using (var fill = new SolidBrush(SurfaceColor)) e.Graphics.FillPath(fill, path); using (var pen = new Pen(Color.FromArgb(229, 231, 239))) e.Graphics.DrawPath(pen, path); } }
    }
    internal sealed class ActionButton : Button {
        bool hovered;
        internal ActionButton() { SetStyle(ControlStyles.UserPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.AllPaintingInWmPaint, true); FlatStyle = FlatStyle.Flat; FlatAppearance.BorderSize = 0; Cursor = Cursors.Hand; Height = 40; }
        protected override void OnMouseEnter(EventArgs e) { hovered = true; Invalidate(); base.OnMouseEnter(e); }
        protected override void OnMouseLeave(EventArgs e) { hovered = false; Invalidate(); base.OnMouseLeave(e); }
        protected override void OnPaint(PaintEventArgs e) {
            e.Graphics.SmoothingMode = System.Drawing.Drawing2D.SmoothingMode.AntiAlias;
            e.Graphics.Clear(Parent == null ? Color.White : Parent.BackColor);
            Color fill = Enabled ? BackColor : Color.FromArgb(239, 240, 245); if (hovered && Enabled) fill = ControlPaint.Light(fill, .08f);
            using (var path = DesktopArt.Round(new RectangleF(1, 1, Width - 3, Height - 3), 10)) { using (var brush = new SolidBrush(fill)) e.Graphics.FillPath(brush, path); using (var pen = new Pen(BackColor == Color.White ? Color.FromArgb(218, 222, 234) : fill)) e.Graphics.DrawPath(pen, path); }
            TextRenderer.DrawText(e.Graphics, Text, Font, ClientRectangle, Enabled ? ForeColor : Color.FromArgb(143, 150, 167), TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter | TextFormatFlags.EndEllipsis);
            if (Focused && ShowFocusCues) ControlPaint.DrawFocusRectangle(e.Graphics, Rectangle.Inflate(ClientRectangle, -5, -5));
        }
    }
    internal sealed class MainWindow : Form {
        readonly AgentService service = new AgentService(Program.Root);
        readonly Label status = new Label(), detail = new Label();
        readonly Panel pageHost = new Panel { Dock = DockStyle.Fill };
        readonly List<Panel> pages = new List<Panel>();
        readonly List<Button> navigation = new List<Button>();
        readonly Label pageTitle = new Label();
        static readonly Color Accent = Color.FromArgb(80, 91, 222);
        static readonly Color Ink = Color.FromArgb(31, 37, 56);
        readonly TextBox logs = new TextBox(), web = new TextBox(), key = new TextBox(), port = new TextBox();
        readonly ComboBox model = new ComboBox { DropDownStyle = ComboBoxStyle.DropDown, AutoCompleteMode = AutoCompleteMode.SuggestAppend, AutoCompleteSource = AutoCompleteSource.ListItems, MaxDropDownItems = 14 };
        readonly CheckBox recovery = new CheckBox();
        readonly TextBox providerName = new TextBox(), apiUrl = new TextBox();
        readonly ComboBox protocol = new ComboBox { DropDownStyle = ComboBoxStyle.DropDownList };
        readonly ListBox providerList = new ListBox { Dock = DockStyle.Fill, IntegralHeight = false, BorderStyle = BorderStyle.None };
        readonly List<ProviderProfile> profiles = new List<ProviderProfile>();
        string activeProfile = "";
        ProviderProfile editingProfile;
        bool bindingProfile, draftDirty, initialized;
        readonly System.Windows.Forms.Timer draftTimer = new System.Windows.Forms.Timer { Interval = 600 };
        readonly Label profileSummary = new Label { AutoSize = true };
        readonly CheckBox showKey = new CheckBox { Text = "显示", AutoSize = true };
        readonly List<Control> editControls = new List<Control>();
        sealed class ProviderProfile {
            public string Name { get; set; }
            public string Url { get; set; }
            public string Key { get; set; }
            public string Model { get; set; }
            public string Protocol { get; set; }
            public string[] Models { get; set; }
            public override string ToString() { return Name; }
        }
        readonly List<Button> buttons = new List<Button>();
        readonly NotifyIcon tray = new NotifyIcon();
        readonly System.Windows.Forms.Timer timer = new System.Windows.Forms.Timer { Interval = 3000 };
        readonly Dictionary<string, EventWaitHandle> signals = new Dictionary<string, EventWaitHandle>();
        readonly Queue<DateTime> restarts = new Queue<DateTime>();
        readonly WorkLogView workLogs;
        bool busy, desired, quitting, initiallyTray, recovering;
        DateTime recoverAfter = DateTime.MinValue;
        internal MainWindow(bool autoStart, bool startTray = false, bool openWeb = false) {
            Text = "环县羊羔肉 · 创作助手"; Size = new Size(1380, 940); MinimumSize = new Size(1200, 880); StartPosition = FormStartPosition.CenterScreen; AutoScaleMode = AutoScaleMode.Dpi; Font = new Font("Microsoft YaHei UI", 10); BackColor = Color.FromArgb(246, 247, 251); Icon = DesktopArt.BrandIcon(); initiallyTray = startTray;
            var shell = new TableLayoutPanel { Dock = DockStyle.Fill, ColumnCount = 2, RowCount = 1, Margin = Padding.Empty };
            shell.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 210)); shell.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100)); Controls.Add(shell);
            var rail = new TableLayoutPanel { Dock = DockStyle.Fill, BackColor = Color.FromArgb(239, 241, 249), Padding = new Padding(20, 26, 20, 20), RowCount = 5, ColumnCount = 1, Margin = Padding.Empty };
            rail.RowStyles.Add(new RowStyle(SizeType.Absolute, 142)); rail.RowStyles.Add(new RowStyle(SizeType.Absolute, 58)); rail.RowStyles.Add(new RowStyle(SizeType.Absolute, 58)); rail.RowStyles.Add(new RowStyle(SizeType.Absolute, 58)); rail.RowStyles.Add(new RowStyle(SizeType.Percent, 100)); shell.Controls.Add(rail, 0, 0);
            var brand = new Panel { Dock = DockStyle.Fill };
            brand.Controls.Add(new PictureBox { Image = DesktopArt.Logo(), SizeMode = PictureBoxSizeMode.Zoom, Location = new Point(0, 0), Size = new Size(54, 54), AccessibleName = "环县羊羔肉 Logo" });
            brand.Controls.Add(new Label { Text = "环县羊羔肉", Location = new Point(0, 65), AutoSize = true, Font = new Font(Font.FontFamily, 15, FontStyle.Bold), ForeColor = Ink });
            brand.Controls.Add(new Label { Text = "HUANXIAN LAMB", Location = new Point(1, 98), AutoSize = true, Font = new Font("Segoe UI", 8, FontStyle.Bold), ForeColor = Color.FromArgb(112, 122, 144) }); rail.Controls.Add(brand, 0, 0);
            string[] navNames = { "服务商", "工作日志", "运行日志" };
            for (int i = 0; i < navNames.Length; i++) {
                int index = i;
                var nav = new ActionButton { Text = navNames[i], Dock = DockStyle.Fill, FlatStyle = FlatStyle.Flat, ForeColor = Color.FromArgb(101, 110, 133), BackColor = rail.BackColor, TextAlign = ContentAlignment.MiddleLeft, Padding = new Padding(14, 0, 0, 0), Margin = new Padding(0, 4, 0, 4), Cursor = Cursors.Hand, TabStop = true };
                nav.FlatAppearance.BorderSize = 0; nav.Click += (sender, args) => SelectPage(index); navigation.Add(nav); rail.Controls.Add(nav, 0, i + 1);
            }
            rail.Controls.Add(new Label { Text = "智能创作平台\n本地 Agent · 2.1", ForeColor = Color.FromArgb(113, 122, 145), AutoSize = true, Anchor = AnchorStyles.Bottom | AnchorStyles.Left }, 0, 4);
            var root = new TableLayoutPanel { Dock = DockStyle.Fill, Padding = new Padding(28, 22, 28, 22), ColumnCount = 1, RowCount = 4, Margin = Padding.Empty };
            root.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100)); root.RowStyles.Add(new RowStyle(SizeType.Absolute, 62)); root.RowStyles.Add(new RowStyle(SizeType.Absolute, 76)); root.RowStyles.Add(new RowStyle(SizeType.Absolute, 56)); root.RowStyles.Add(new RowStyle(SizeType.Percent, 100)); shell.Controls.Add(root, 1, 0);
            pageTitle.Text = "模型服务商"; pageTitle.Font = new Font(Font.FontFamily, 23, FontStyle.Bold); pageTitle.ForeColor = Ink; pageTitle.AutoSize = true; root.Controls.Add(pageTitle, 0, 0);
            var statusCard = new Surface { Dock = DockStyle.Fill, Margin = new Padding(0, 0, 0, 10), Padding = new Padding(16, 10, 16, 8) };
            var summary = new TableLayoutPanel { Dock = DockStyle.Fill, RowCount = 2, ColumnCount = 1, BackColor = Color.White, Margin = Padding.Empty }; statusCard.Controls.Add(summary);
            summary.RowStyles.Add(new RowStyle(SizeType.Absolute, 24)); status.Text = "等待启动"; status.Font = new Font(Font, FontStyle.Bold); status.AutoSize = true; status.ForeColor = Accent; detail.Text = "管理模型接口与画布连接。"; detail.AutoSize = true; detail.ForeColor = Color.FromArgb(103, 112, 135); summary.Controls.Add(status); summary.Controls.Add(detail); root.Controls.Add(statusCard, 0, 1);
            var actions = new FlowLayoutPanel { Dock = DockStyle.Fill, Margin = Padding.Empty }; root.Controls.Add(actions, 0, 2);
            AddButton(actions, "启动", async () => { ResetRecovery(); await service.StartAsync(); desired = true; SetStatus("服务已启动", "可以在网页连接；点击 Harness 自检可检查 SDK 初始化。", false); });
            AddButton(actions, "停止", async () => { desired = false; ResetRecovery(); await service.StopAsync(); SetStatus("服务已停止", "点击启动可重新连接。", false); });
            AddButton(actions, "重启", async () => { desired = false; ResetRecovery(); await service.StopAsync(); await Task.Delay(350); await service.StartAsync(); desired = true; SetStatus("服务已启动", "Agent 已重新启动，网页中的旧连接需要重新连接。", false); });
            AddButton(actions, "Harness 自检", async () => { SetStatus("正在检查 Harness…", "正在启动 SDK，最长等待 75 秒；不会生成图片或重发任务。", false); await service.CheckHarnessAsync(); SetStatus("Harness 初始化通过", "SDK 已就绪。账号额度及实际模型请求仍由 DeepSeek 服务决定。", false); });
            AddButton(actions, "打开网页", () => { OpenWeb(); return Task.FromResult(0); });
            var work = new Panel { Dock = DockStyle.Fill, BackColor = Color.White }; var runtime = new Panel { Dock = DockStyle.Fill, BackColor = Color.White }; var settings = new Panel { Dock = DockStyle.Fill, BackColor = Color.FromArgb(246, 247, 251) };
            pages.Add(settings); pages.Add(work); pages.Add(runtime); foreach (var page in pages) pageHost.Controls.Add(page); root.Controls.Add(pageHost, 0, 3);
            workLogs = new WorkLogView(service); work.Controls.Add(workLogs);
            var runPanel = new TableLayoutPanel { Dock = DockStyle.Fill, Padding = new Padding(12), RowCount = 2 }; runPanel.RowStyles.Add(new RowStyle(SizeType.Absolute, 45)); runPanel.RowStyles.Add(new RowStyle(SizeType.Percent, 100)); runtime.Controls.Add(runPanel);
            var tools = new FlowLayoutPanel { Dock = DockStyle.Fill }; AddButton(tools, "复制连接 Token", () => { Clipboard.SetText(service.Settings.Get("CANVAS_AGENT_TOKEN")); service.Log("已复制连接 Token（日志不记录其内容）"); return Task.FromResult(0); }); AddButton(tools, "导出诊断", () => { Export(); return Task.FromResult(0); }); AddButton(tools, "打开日志目录", () => { Process.Start("explorer.exe", "\"" + Path.Combine(Program.Root, "logs") + "\""); return Task.FromResult(0); }); runPanel.Controls.Add(tools, 0, 0);
            logs.Dock = DockStyle.Fill; logs.Multiline = true; logs.ReadOnly = true; logs.ScrollBars = ScrollBars.Both; logs.WordWrap = false; logs.BackColor = Color.White; logs.Font = new Font("Consolas", 10); logs.AccessibleName = "经过脱敏处理的运行日志"; runPanel.Controls.Add(logs, 0, 1);
            var split = new TableLayoutPanel { Dock = DockStyle.Fill, ColumnCount = 2, RowCount = 1, BackColor = BackColor, Margin = Padding.Empty };
            split.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 284)); split.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
            var sidebarHost = new Panel { Dock = DockStyle.Fill, BackColor = Color.FromArgb(246, 247, 251), Margin = new Padding(0, 0, 18, 0) }; var editorHost = new Surface { Dock = DockStyle.Fill, Margin = Padding.Empty, Padding = new Padding(20, 16, 20, 14) };
            split.Controls.Add(sidebarHost, 0, 0); split.Controls.Add(editorHost, 1, 0);
            settings.Controls.Add(split);
            var sidebar = new TableLayoutPanel { Dock = DockStyle.Fill, Padding = new Padding(0, 10, 0, 0), RowCount = 3, ColumnCount = 1 };
            sidebar.RowStyles.Add(new RowStyle(SizeType.Absolute, 65)); sidebar.RowStyles.Add(new RowStyle(SizeType.Percent, 100)); sidebar.RowStyles.Add(new RowStyle(SizeType.Absolute, 112)); sidebarHost.Controls.Add(sidebar);
            var listHeading = new Panel { Dock = DockStyle.Fill };
            listHeading.Controls.Add(new Label { Text = "服务商配置", Font = new Font(Font, FontStyle.Bold), AutoSize = true, Location = new Point(0, 0), ForeColor = Ink });
            profileSummary.Location = new Point(0, 29); profileSummary.ForeColor = Color.FromArgb(112, 122, 145); listHeading.Controls.Add(profileSummary); sidebar.Controls.Add(listHeading, 0, 0);
            providerList.BackColor = Color.FromArgb(246, 247, 251); providerList.DrawMode = DrawMode.OwnerDrawFixed; providerList.ItemHeight = 128; providerList.DrawItem += DrawProvider; sidebar.Controls.Add(providerList, 0, 1);
            var profileActions = new FlowLayoutPanel { Dock = DockStyle.Fill, FlowDirection = FlowDirection.LeftToRight };
            AddButton(profileActions, "+ 新增配置", () => { bindingProfile = true; editingProfile = null; providerList.ClearSelected(); providerName.Text = "新服务商"; apiUrl.Text = "https://"; key.Clear(); model.Items.Clear(); model.Text = ""; protocol.SelectedIndex = 1; bindingProfile = false; draftDirty = true; SaveDraft(); return Task.FromResult(0); });
            AddButton(profileActions, "删除", () => { var item = providerList.SelectedItem as ProviderProfile; if (item == null) throw new Exception("请先选择服务商"); if (item.Name == activeProfile) throw new Exception("请先启用另一套配置后再删除"); var updated = profiles.Where(value => value != item).ToList(); WriteProtected(Path.Combine(Program.Root, "provider-profiles.dat"), Json.Write(updated)); profiles.Remove(item); editingProfile = null; RefreshProfiles(); if (profiles.Count > 0) LoadProfile(profiles[0]); SaveDraft(); return Task.FromResult(0); });
            sidebar.Controls.Add(profileActions, 0, 2);
            var editor = new TableLayoutPanel { Dock = DockStyle.Fill, ColumnCount = 1, RowCount = 3, BackColor = Color.White, Margin = Padding.Empty };
            editor.RowStyles.Add(new RowStyle(SizeType.Absolute, 58)); editor.RowStyles.Add(new RowStyle(SizeType.Percent, 100)); editor.RowStyles.Add(new RowStyle(SizeType.Absolute, 62)); editorHost.Controls.Add(editor);
            var heading = new Panel { Dock = DockStyle.Fill, BackColor = Color.White };
            heading.Controls.Add(new Label { Text = "连接配置", Font = new Font(Font.FontFamily, 15, FontStyle.Bold), AutoSize = true, ForeColor = Ink, Location = new Point(0, 0) });
            heading.Controls.Add(new Label { Text = "填写接口信息，选择模型后启用", AutoSize = true, ForeColor = Color.FromArgb(112, 122, 145), Location = new Point(0, 33) }); editor.Controls.Add(heading, 0, 0);
            var form = new TableLayoutPanel { Dock = DockStyle.Fill, AutoScroll = true, ColumnCount = 2, RowCount = 7, BackColor = Color.White, Margin = Padding.Empty };
            form.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 50)); form.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 50)); editor.Controls.Add(form, 0, 1);
            for (int r = 0; r < 5; r++) form.RowStyles.Add(new RowStyle(SizeType.Absolute, r == 4 ? 80 : 74));
            form.RowStyles.Add(new RowStyle(SizeType.Absolute, 42)); form.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
            AddInput(form, 0, 0, "配置名称", providerName, false);
            protocol.Items.AddRange(new object[] { "DeepSeek 官方 / Messages", "OpenAI Chat Completions", "OpenAI Responses" }); protocol.AccessibleName = "接口协议";
            AddInput(form, 1, 0, "接口协议", protocol, false);
            AddInput(form, 0, 1, "API URL", apiUrl, true);
            var keyRow = new TableLayoutPanel { Dock = DockStyle.Fill, ColumnCount = 2, RowCount = 1, BackColor = Color.White, Margin = Padding.Empty };
            keyRow.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100)); keyRow.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 82));
            key.UseSystemPasswordChar = true; key.AccessibleName = "API Key"; key.Dock = DockStyle.Fill; keyRow.Controls.Add(key, 0, 0);
            showKey.Margin = new Padding(10, 5, 0, 0); showKey.CheckedChanged += (sender, args) => key.UseSystemPasswordChar = !showKey.Checked; keyRow.Controls.Add(showKey, 1, 0); AddInput(form, 0, 2, "API Key", keyRow, true);
            var modelRow = new TableLayoutPanel { Dock = DockStyle.Fill, ColumnCount = 2, RowCount = 1, BackColor = Color.White, Margin = Padding.Empty };
            modelRow.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100)); modelRow.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 110));
            model.AccessibleName = "模型名称"; model.Dock = DockStyle.Fill; model.Margin = new Padding(0, 0, 10, 0); modelRow.Controls.Add(model, 0, 0);
            var fetchModels = new ActionButton { Text = "拉取模型", Dock = DockStyle.Fill, Margin = new Padding(0), BackColor = Color.FromArgb(237, 238, 254), ForeColor = Accent, AccessibleName = "拉取模型" };
            fetchModels.Click += async (sender, args) => await Operation(async () => await FetchModelsAsync(true)); buttons.Add(fetchModels); modelRow.Controls.Add(fetchModels, 1, 0); AddInput(form, 0, 3, "选择模型", modelRow, true);
            AddInput(form, 0, 4, "画布网站", web, false); AddInput(form, 1, 4, "本地端口", port, false);
            recovery.Text = "进程退出后自动恢复"; recovery.AutoSize = true; recovery.ForeColor = Color.FromArgb(100, 109, 131); recovery.Margin = new Padding(0, 4, 0, 0); profileActions.Controls.Add(recovery);
            var save = new FlowLayoutPanel { Dock = DockStyle.Fill, WrapContents = false, BackColor = Color.White, Padding = new Padding(0, 14, 0, 0), Margin = Padding.Empty };
            AddButton(save, "保存配置", () => { SaveProfile(); SetStatus("配置已保存", "点击启用使当前服务商生效。", false); return Task.FromResult(0); });
            AddButton(save, "测试连接", async () => { await TestProviderAsync(); });
            AddButton(save, "启用并重启", async () => { desired = false; SaveSettings(); await service.StopAsync(); await Task.Delay(350); await service.StartAsync(); desired = true; SetStatus("已启用 · " + providerName.Text, "回到网页重新连接创作助手。", false); });
            editor.Controls.Add(save, 0, 2);
            web.Text = service.Settings.Get("CANVAS_WEB_URL", "https://yyys365.top/huabu/"); port.Text = service.Settings.Get("CANVAS_AGENT_PORT", "3210"); recovery.Checked = service.Settings.Get("CANVAS_AGENT_AUTO_RESTART", "true") != "false";
            providerList.SelectedIndexChanged += (sender, args) => { if (bindingProfile || !initialized) return; var item = providerList.SelectedItem as ProviderProfile; if (item != null) { if (draftDirty && MessageBox.Show("切换配置会放弃当前未保存的修改，继续切换？", "切换服务商", MessageBoxButtons.OKCancel, MessageBoxIcon.Question) != DialogResult.OK) { bindingProfile = true; providerList.SelectedItem = editingProfile; bindingProfile = false; return; } LoadProfile(item); SaveDraft(); } };
            LoadProfiles(); if (!Environment.GetCommandLineArgs().Contains("--render-check")) { RestorePendingForm(); RestoreDraft(); } SelectPage(0); ApplyTheme(this); initialized = true;
            editControls.AddRange(new Control[] { providerName, apiUrl, key, model, protocol, web, port, recovery, providerList });
            foreach (Control input in new Control[] { providerName, apiUrl, key, model, protocol, web, port }) input.TextChanged += (sender, args) => { if (!bindingProfile) { draftDirty = true; draftTimer.Stop(); draftTimer.Start(); } };
            draftTimer.Tick += (sender, args) => { draftTimer.Stop(); SaveDraft(); };
            service.Logged += line => { try { if (!IsDisposed && IsHandleCreated) BeginInvoke(new Action(() => { if (logs.TextLength > 80000) logs.Text = logs.Text.Substring(logs.TextLength - 40000); logs.AppendText(line + Environment.NewLine); })); } catch (InvalidOperationException) { } };
            tray.Icon = Icon; tray.Text = "环县羊羔肉 · 创作助手"; tray.Visible = true; tray.DoubleClick += (s, e) => ShowWindow(); var menu = new ContextMenuStrip(); menu.Items.Add("显示工具", null, (s, e) => ShowWindow()); menu.Items.Add("退出并停止 Agent", null, async (s, e) => await Quit()); tray.ContextMenuStrip = menu;
            foreach (string name in new[] { "show", "start", "stop", "exit", "open" }) signals[name] = new EventWaitHandle(false, EventResetMode.AutoReset, Program.Scope + "." + name);
            timer.Tick += async (s, e) => await TickAsync(); timer.Start();
            Shown += async (s, e) => { if (initiallyTray) Hide(); if (autoStart) await Operation(async () => { await service.StartAsync(); desired = true; SetStatus("服务已启动", "点击 Harness 自检检查运行时，或打开网页继续创作。", false); if (openWeb) OpenWeb(); }); };
            FormClosing += (s, e) => { SaveDraft(); if (!quitting) { e.Cancel = true; Hide(); tray.ShowBalloonTip(2500, "环县羊羔肉", "工具已收至托盘，Agent 继续运行。右键托盘可退出并停止服务。", ToolTipIcon.Info); } };
        }
        void SelectPage(int index) {
            for (int i = 0; i < pages.Count; i++) { pages[i].Visible = i == index; navigation[i].BackColor = i == index ? Color.FromArgb(222, 225, 249) : Color.FromArgb(239, 241, 249); navigation[i].ForeColor = i == index ? Accent : Color.FromArgb(101, 110, 133); }
            pages[index].BringToFront(); pageTitle.Text = index == 0 ? "模型服务商" : navigation[index].Text;
        }
        void ApplyTheme(Control parent) {
            foreach (Control control in parent.Controls) {
                var input = control as TextBox;
                if (input != null) { input.BorderStyle = BorderStyle.FixedSingle; input.BackColor = Color.FromArgb(250, 251, 254); input.ForeColor = Ink; }
                var combo = control as ComboBox; if (combo != null) { combo.FlatStyle = FlatStyle.Flat; combo.BackColor = Color.FromArgb(250, 251, 254); }
                ApplyTheme(control);
            }
        }
        void AddInput(TableLayoutPanel form, int column, int row, string title, Control input, bool fullWidth) {
            var field = new TableLayoutPanel { Dock = DockStyle.Fill, RowCount = 2, ColumnCount = 1, Margin = new Padding(0, 0, fullWidth || column == 1 ? 0 : 16, 10), BackColor = Color.White };
            field.RowStyles.Add(new RowStyle(SizeType.Absolute, 28)); field.RowStyles.Add(new RowStyle(SizeType.Absolute, 34));
            field.Controls.Add(new Label { Text = title, AutoSize = true, ForeColor = Ink, Margin = Padding.Empty }, 0, 0); input.AccessibleName = title; input.Anchor = AnchorStyles.Left | AnchorStyles.Right; input.Margin = new Padding(0); field.Controls.Add(input, 0, 1);
            form.Controls.Add(field, column, row); if (fullWidth) form.SetColumnSpan(field, 2);
        }
        void DrawProvider(object sender, DrawItemEventArgs e) {
            if (e.Index < 0 || e.Index >= providerList.Items.Count) return;
            var item = (ProviderProfile)providerList.Items[e.Index]; bool selected = (e.State & DrawItemState.Selected) != 0;
            e.Graphics.SmoothingMode = System.Drawing.Drawing2D.SmoothingMode.AntiAlias;
            using (var background = new SolidBrush(providerList.BackColor)) e.Graphics.FillRectangle(background, e.Bounds);
            var box = new Rectangle(e.Bounds.X + 1, e.Bounds.Y + 4, e.Bounds.Width - 9, e.Bounds.Height - 12);
            using (var path = DesktopArt.Round(box, 13)) { using (var fill = new SolidBrush(selected ? Color.FromArgb(241, 242, 255) : Color.White)) e.Graphics.FillPath(fill, path); using (var pen = new Pen(selected ? Accent : Color.FromArgb(226, 229, 239), selected ? 1.5f : 1)) e.Graphics.DrawPath(pen, path); }
            string initial = item.Name.Length == 0 ? "M" : item.Name.Substring(0, 1).ToUpperInvariant();
            using (var tile = DesktopArt.Round(new RectangleF(box.X + 14, box.Y + 14, 34, 34), 10)) using (var brush = new SolidBrush(Color.FromArgb(229, 232, 252))) e.Graphics.FillPath(brush, tile);
            TextRenderer.DrawText(e.Graphics, initial, Font, new Rectangle(box.X + 14, box.Y + 14, 34, 34), Accent, TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter);
            using (var titleFont = new Font(Font, FontStyle.Bold)) TextRenderer.DrawText(e.Graphics, item.Name, titleFont, new Rectangle(box.X + 58, box.Y + 16, box.Width - 70, 27), Ink, TextFormatFlags.EndEllipsis);
            TextRenderer.DrawText(e.Graphics, item.Model, Font, new Rectangle(box.X + 14, box.Y + 57, box.Width - 28, 23), Color.FromArgb(100, 108, 132), TextFormatFlags.EndEllipsis);
            TextRenderer.DrawText(e.Graphics, item.Name == activeProfile ? "●  当前启用" : (item.Protocol == "openai-responses" ? "Responses API" : item.Protocol == "openai-completions" ? "Chat Completions API" : "DeepSeek Messages"), Font, new Rectangle(box.X + 14, box.Y + 84, box.Width - 28, 22), item.Name == activeProfile ? Color.FromArgb(40, 126, 89) : Color.FromArgb(112, 122, 145), TextFormatFlags.EndEllipsis);
        }
        void Field(TableLayoutPanel form, int row, string label, TextBox input) { form.RowStyles.Add(new RowStyle(SizeType.Absolute, 52)); form.Controls.Add(new Label { Text = label, AutoSize = true, Anchor = AnchorStyles.Left }, 0, row); input.Anchor = AnchorStyles.Left | AnchorStyles.Right; input.AccessibleName = label; form.Controls.Add(input, 1, row); }
        internal void RenderChecks() {
            var tabs = pages;
            for (int index = 0; index < tabs.Count; index++) {
                SelectPage(index); Application.DoEvents();
                if (index == 1) { workLogs.LoadForRenderCheck(); Application.DoEvents(); }
                using (var bitmap = new Bitmap(Width, Height)) { DrawToBitmap(bitmap, new Rectangle(Point.Empty, Size)); bitmap.Save(Path.Combine(Program.Root, "logs", index == 0 ? "desktop-settings.png" : index == 1 ? "desktop-work-log.png" : "desktop-preview.png")); }
            }
            SelectPage(0); Size = MinimumSize; Application.DoEvents();
            using (var bitmap = new Bitmap(Width, Height)) { DrawToBitmap(bitmap, new Rectangle(Point.Empty, Size)); bitmap.Save(Path.Combine(Program.Root, "logs", "desktop-settings-small.png")); }
        }
        void AddButton(Control parent, string label, Func<Task> action) { var button = new ActionButton { Text = label, AutoSize = true, Height = 40, MinimumSize = new Size(82, 40), Margin = new Padding(0, 0, 8, 8), FlatStyle = FlatStyle.Flat, BackColor = Color.White, ForeColor = Ink, Cursor = Cursors.Hand }; button.FlatAppearance.BorderColor = Color.FromArgb(222, 225, 235); button.Padding = new Padding(10, 0, 10, 0);
            if (label == "启用并重启" || label == "+ 新增配置") { button.BackColor = Accent; button.ForeColor = Color.White; button.FlatAppearance.BorderSize = 0; }
            button.Click += async (s, e) => await Operation(action); buttons.Add(button); parent.Controls.Add(button); }
        async Task Operation(Func<Task> action) { if (busy) return; busy = true; buttons.ForEach(button => button.Enabled = false); editControls.ForEach(control => control.Enabled = false); try { await action(); } catch (Exception error) { string message = error.Message;
                for (Exception inner = error.InnerException; inner != null; inner = inner.InnerException) { if (!message.Contains(inner.Message)) message += " · " + inner.Message; }
                message = service.Settings.Redact(message); if (!String.IsNullOrEmpty(key.Text)) message = message.Replace(key.Text, "[已隐藏]");
                service.Log("操作失败：" + message); SetStatus("需要处理", message, true); } finally { buttons.ForEach(button => button.Enabled = true); editControls.ForEach(control => control.Enabled = true); busy = false; } }
        void SetStatus(string title, string message, bool error) { status.Text = title; status.ForeColor = error ? Color.FromArgb(175, 35, 35) : Color.FromArgb(25, 75, 135); detail.Text = message; }
        void ShowWindow() { Show(); WindowState = FormWindowState.Normal; Activate(); }
        void ResetRecovery() { recovering = false; recoverAfter = DateTime.MinValue; restarts.Clear(); }
        async Task TickAsync() {
            if (busy || quitting) return;
            if (signals["exit"].WaitOne(0)) { await Quit(); return; }
            if (signals["show"].WaitOne(0)) ShowWindow();
            if (signals["open"].WaitOne(0)) { await Operation(async () => { ResetRecovery(); await service.StartAsync(); desired = true; service.Settings.Reload(); web.Text = service.Settings.Get("CANVAS_WEB_URL", "http://127.0.0.1:3000"); OpenWeb(); }); return; }
            if (signals["stop"].WaitOne(0)) { await Operation(async () => { desired = false; ResetRecovery(); await service.StopAsync(); SetStatus("服务已停止", "点击启动可以恢复。", false); }); return; }
            if (signals["start"].WaitOne(0)) { ShowWindow(); await Operation(async () => { ResetRecovery(); await service.StartAsync(); desired = true; SetStatus("服务已启动", "可以重新连接画布。", false); }); return; }
            if (!desired || !recovery.Checked || (!recovering && (service.Child == null || !service.Child.HasExited))) return;
            recovering = true;
            while (restarts.Count > 0 && (DateTime.UtcNow - restarts.Peek()).TotalMinutes > 5) restarts.Dequeue();
            if (restarts.Count >= 3) { desired = false; SetStatus("自动恢复已暂停", "5 分钟内已恢复 3 次，请导出诊断日志，修复后点击启动。", true); return; }
            if (recoverAfter == DateTime.MinValue) { recoverAfter = DateTime.UtcNow.AddSeconds(3 + restarts.Count * 5); SetStatus("Agent 已退出，等待恢复", "只恢复服务，不重发任何对话或生成任务。", true); return; }
            if (DateTime.UtcNow < recoverAfter) return;
            recoverAfter = DateTime.MinValue; restarts.Enqueue(DateTime.UtcNow);
            await Operation(async () => { service.Log("检测到 Agent 进程退出，正在恢复服务"); await service.StartAsync(); recovering = false; SetStatus("服务已恢复", "网页旧连接已失效，请重新连接；未重发任务。", false); });
        }
        string ProtocolValue() { return protocol.SelectedIndex == 1 ? "openai-completions" : protocol.SelectedIndex == 2 ? "openai-responses" : "deepseek-official"; }
        void LoadProfile(ProviderProfile item) {
            bindingProfile = true;
            editingProfile = item;
            providerName.Text = item.Name; apiUrl.Text = item.Url; key.Text = item.Key;
            model.Items.Clear(); if (item.Models != null) model.Items.AddRange(item.Models);
            if (!String.IsNullOrEmpty(item.Model) && !model.Items.Contains(item.Model)) model.Items.Add(item.Model);
            model.Text = item.Model;
            protocol.SelectedIndex = item.Protocol == "openai-completions" ? 1 : item.Protocol == "openai-responses" ? 2 : 0;
            bindingProfile = false; draftDirty = false;
        }
        void RefreshProfiles() {
            bindingProfile = true; providerList.DataSource = null; providerList.DataSource = profiles.ToList(); providerList.SelectedItem = editingProfile; bindingProfile = false;
            profileSummary.Text = profiles.Count + " 个服务商";
        }
        void SaveDraft() {
            if (bindingProfile) return;
            try {
                var value = new { Editing = editingProfile == null ? "" : editingProfile.Name, Name = providerName.Text, Url = apiUrl.Text, Key = key.Text, Model = model.Text, Models = model.Items.Cast<string>().ToArray(), Protocol = protocol.SelectedIndex, Web = web.Text, Port = port.Text, Recovery = recovery.Checked, Dirty = draftDirty };
                WriteProtected(Path.Combine(Program.Root, "provider-draft.dat"), Json.Write(value));
            } catch (IOException) { SetStatus("草稿暂未保存", "请检查工具目录写入权限。", true); }
        }
        void RestoreDraft() {
            string file = Path.Combine(Program.Root, "provider-draft.dat"); if (!File.Exists(file)) return;
            var value = Json.Read(Encoding.UTF8.GetString(ProtectedData.Unprotect(File.ReadAllBytes(file), null, DataProtectionScope.CurrentUser)));
            bindingProfile = true; editingProfile = profiles.FirstOrDefault(item => item.Name == Json.Text(value, "Editing")); providerList.SelectedItem = editingProfile;
            providerName.Text = Json.Text(value, "Name"); apiUrl.Text = Json.Text(value, "Url"); key.Text = Json.Text(value, "Key"); model.Items.Clear();
            object ids; if (value.TryGetValue("Models", out ids)) foreach (object id in (System.Collections.IEnumerable)ids) model.Items.Add(Convert.ToString(id));
            model.Text = Json.Text(value, "Model"); protocol.SelectedIndex = Convert.ToInt32(value["Protocol"]); web.Text = Json.Text(value, "Web"); port.Text = Json.Text(value, "Port"); recovery.Checked = Convert.ToBoolean(value["Recovery"]); draftDirty = Convert.ToBoolean(value["Dirty"]); bindingProfile = false;
        }
        static void WriteProtected(string file, string json) {
            string temporary = file + "." + Guid.NewGuid().ToString("N") + ".tmp";
            try { File.WriteAllBytes(temporary, ProtectedData.Protect(Encoding.UTF8.GetBytes(json), null, DataProtectionScope.CurrentUser)); if (File.Exists(file)) File.Replace(temporary, file, null); else File.Move(temporary, file); }
            finally { if (File.Exists(temporary)) File.Delete(temporary); }
        }
        void RestorePendingForm() {
            string file = Path.Combine(Program.Root, "pending-ui.dat");
            if (!File.Exists(file)) return;
            var value = Json.Read(Encoding.UTF8.GetString(ProtectedData.Unprotect(File.ReadAllBytes(file), null, DataProtectionScope.CurrentUser)));
            providerList.ClearSelected(); providerName.Text = Json.Text(value, "Name"); apiUrl.Text = Json.Text(value, "Url"); key.Text = Json.Text(value, "Key"); model.Items.Clear(); model.Text = Json.Text(value, "Model"); web.Text = Json.Text(value, "Web"); port.Text = Json.Text(value, "Port");
            string kind = Json.Text(value, "Protocol"); protocol.SelectedIndex = kind.Contains("Responses") ? 2 : kind.Contains("Completions") ? 1 : 0;
            Shown += (sender, args) => { if (File.Exists(file)) File.Delete(file); };
        }
        void LoadProfiles() {
            string file = Path.Combine(Program.Root, "provider-profiles.dat");
            if (File.Exists(file)) {
                try { profiles.AddRange(new JavaScriptSerializer().Deserialize<List<ProviderProfile>>(Encoding.UTF8.GetString(ProtectedData.Unprotect(File.ReadAllBytes(file), null, DataProtectionScope.CurrentUser)))); }
                catch { throw new Exception("服务商配置读取失败，请使用保存配置的 Windows 用户打开软件"); }
            }
            activeProfile = service.Settings.Get("CANVAS_ACTIVE_PROFILE", "默认配置");
            if (profiles.Count == 0) profiles.Add(new ProviderProfile { Name = activeProfile, Url = service.Settings.Get("CANVAS_MODEL_BASE_URL", "https://api.deepseek.com/anthropic"), Key = service.Settings.Get("DEEPSEEK_API_KEY"), Model = service.Settings.Get("DEEPSEEK_HARNESS_MODEL", "deepseek-flash"), Protocol = service.Settings.Get("CANVAS_MODEL_PROTOCOL", "deepseek-official") });
            RefreshProfiles(); providerList.SelectedItem = profiles.FirstOrDefault(item => item.Name == activeProfile) ?? profiles[0]; LoadProfile((ProviderProfile)providerList.SelectedItem);
        }
        void PersistProfiles() { WriteProtected(Path.Combine(Program.Root, "provider-profiles.dat"), Json.Write(profiles)); }
        void ValidateProvider(bool requireModel = true) {
            Uri endpoint;
            if (!Uri.TryCreate(apiUrl.Text.Trim(), UriKind.Absolute, out endpoint) || (endpoint.Scheme != "http" && endpoint.Scheme != "https") || !String.IsNullOrEmpty(endpoint.UserInfo) || !String.IsNullOrEmpty(endpoint.Query) || !String.IsNullOrEmpty(endpoint.Fragment)) throw new Exception("请填写有效的 API URL");
            if (String.IsNullOrWhiteSpace(key.Text)) throw new Exception("请填写 API Key 后拉取模型");
            if (requireModel && (String.IsNullOrWhiteSpace(providerName.Text) || String.IsNullOrWhiteSpace(model.Text))) throw new Exception("请填写配置名称，并选择或输入模型名称");
        }
        void SaveProfile() {
            ValidateProvider();
            string name = providerName.Text.Trim();
            if (profiles.Any(value => value != editingProfile && String.Equals(value.Name, name, StringComparison.OrdinalIgnoreCase))) throw new Exception("配置名称已存在，请换一个名称");
            var item = new ProviderProfile { Name = name, Url = apiUrl.Text.Trim().TrimEnd('/'), Key = key.Text.Trim(), Model = model.Text.Trim(), Protocol = ProtocolValue(), Models = model.Items.Cast<string>().Distinct().ToArray() };
            int index = editingProfile == null ? -1 : profiles.IndexOf(editingProfile);
            var updated = profiles.ToList(); if (index < 0) updated.Add(item); else updated[index] = item;
            WriteProtected(Path.Combine(Program.Root, "provider-profiles.dat"), Json.Write(updated));
            if (editingProfile != null && activeProfile == editingProfile.Name && activeProfile != name) { activeProfile = name; service.Settings.Save(new Dictionary<string, string> { { "CANVAS_ACTIVE_PROFILE", name } }); }
            profiles.Clear(); profiles.AddRange(updated); editingProfile = item; RefreshProfiles(); LoadProfile(item); SaveDraft();
        }
        async Task TestProviderAsync() { await FetchModelsAsync(false); }
        async Task FetchModelsAsync(bool openList) {
            ValidateProvider(false); SetStatus("正在拉取模型…", "正在连接服务商的模型列表接口。", false);
            string baseUrl = apiUrl.Text.Trim(), apiKey = key.Text.Trim(); int selectedProtocol = protocol.SelectedIndex;
            string endpoint = ModelListUrl(baseUrl, selectedProtocol);
            string[] ids;
            using (var client = new HttpClient(new HttpClientHandler { AllowAutoRedirect = false }) { Timeout = TimeSpan.FromSeconds(25) }) using (var request = new HttpRequestMessage(HttpMethod.Get, endpoint)) {
                request.Headers.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer", apiKey);
                using (var response = await client.SendAsync(request)) {
                    if (!response.IsSuccessStatusCode) throw new Exception("拉取模型返回 HTTP " + (int)response.StatusCode + "，请检查 API URL、Key 和模型列表接口");
                    ids = ParseModelIds(await response.Content.ReadAsStringAsync());
                }
            }
            if (apiUrl.Text.Trim() != baseUrl || key.Text.Trim() != apiKey || protocol.SelectedIndex != selectedProtocol) { SetStatus("配置已变化", "请使用当前 URL 和 Key 重新拉取模型。", false); return; }
            if (ids.Length == 0) throw new Exception("服务商返回的模型列表为空，可在模型框手动输入模型 ID");
            string previous = model.Text;
            model.BeginUpdate(); model.Items.Clear(); model.Items.AddRange(ids); model.EndUpdate();
            model.Text = ids.Contains(previous) ? previous : ids[0];
            SetStatus("已获取 " + ids.Length + " 个模型", "从模型下拉列表中选择，然后点击启用并重启。", false);
            draftDirty = true; SaveDraft();
            if (openList) BeginInvoke(new Action(() => { model.Focus(); model.DroppedDown = true; }));
        }
        internal static string ModelListUrl(string value, int selectedProtocol) {
            string endpoint = value.Trim().TrimEnd('/');
            if (selectedProtocol == 0 && endpoint.EndsWith("/anthropic", StringComparison.OrdinalIgnoreCase)) endpoint = endpoint.Substring(0, endpoint.Length - 10);
            if (endpoint.EndsWith("/models", StringComparison.OrdinalIgnoreCase)) return endpoint;
            if (!endpoint.EndsWith("/v1", StringComparison.OrdinalIgnoreCase)) endpoint += "/v1";
            return endpoint + "/models";
        }
        internal static string[] ParseModelIds(string text) {
            object decoded;
            try { decoded = new JavaScriptSerializer { MaxJsonLength = 16 * 1024 * 1024 }.DeserializeObject(text); }
            catch { throw new Exception("接口返回了无效 JSON，请检查 API URL"); }
            var envelope = decoded as Dictionary<string, object>; object data = decoded;
            if (envelope != null && !envelope.TryGetValue("data", out data) && !envelope.TryGetValue("models", out data)) throw new Exception("响应中没有模型列表，请检查 API URL");
            var items = data as System.Collections.IEnumerable;
            if (items == null || data is string || data is Dictionary<string, object>) throw new Exception("模型列表格式无效，请检查服务商接口");
            var ids = new SortedSet<string>(StringComparer.Ordinal);
            foreach (object entry in items) {
                var record = entry as Dictionary<string, object>;
                string id = record != null ? Json.Text(record, "id") : entry as string;
                if (String.IsNullOrWhiteSpace(id) && record != null) id = Json.Text(record, "name");
                if (!String.IsNullOrWhiteSpace(id)) ids.Add(id.Trim());
            }
            return ids.ToArray();
        }
        void SaveSettings() {
            Uri target; if (!Uri.TryCreate(web.Text.Trim(), UriKind.Absolute, out target) || (target.Scheme != "http" && target.Scheme != "https") || !String.IsNullOrEmpty(target.UserInfo)) throw new Exception("网页地址必须是有效的 HTTP 或 HTTPS 地址");
            int number; if (!Int32.TryParse(port.Text, out number) || number < 1 || number > 65535) throw new Exception("Agent 端口必须是 1–65535 的数字");
            if (String.IsNullOrWhiteSpace(model.Text)) throw new Exception("请填写模型名称");
            SaveProfile();
            activeProfile = providerName.Text.Trim(); providerList.Invalidate();
            service.Settings.Save(new Dictionary<string, string> { { "CANVAS_ACTIVE_PROFILE", activeProfile }, { "CANVAS_MODEL_BASE_URL", apiUrl.Text.Trim().TrimEnd('/') }, { "CANVAS_MODEL_PROTOCOL", ProtocolValue() }, { "CANVAS_WEB_URL", target.AbsoluteUri }, { "CANVAS_AGENT_ORIGINS", target.GetLeftPart(UriPartial.Authority) }, { "DEEPSEEK_API_KEY", key.Text.Trim() }, { "DEEPSEEK_HARNESS_PROVIDER", "deepseek-official" }, { "DEEPSEEK_HARNESS_MODEL", model.Text.Trim() }, { "CANVAS_AGENT_PORT", number.ToString() }, { "CANVAS_AGENT_AUTO_RESTART", recovery.Checked ? "true" : "false" } });
            service.Log("配置已保存到唯一的 .env；保留其他配置项"); SetStatus("配置已保存", "点击重启使服务使用新配置。", false);
        }
        void OpenWeb() {
            Uri target; if (!Uri.TryCreate(web.Text.Trim(), UriKind.Absolute, out target) || (target.Scheme != "http" && target.Scheme != "https") || !String.IsNullOrEmpty(target.UserInfo)) throw new Exception("请先在配置页填写正确的网页地址");
            var builder = new UriBuilder(target);
            if (Regex.IsMatch(target.AbsolutePath, @"^(?:/huabu)?/canvas/[^/]+/?$")) builder.Fragment = "agentUrl=" + Uri.EscapeDataString(service.Endpoint) + "&agentToken=" + Uri.EscapeDataString(service.Settings.Get("CANVAS_AGENT_TOKEN"));
            Process.Start(new ProcessStartInfo(builder.Uri.AbsoluteUri) { UseShellExecute = true });
        }
        void Export() {
            using (var dialog = new SaveFileDialog { Filter = "诊断文本|*.txt", FileName = "CanvasAgent-diagnostics-" + DateTime.Now.ToString("yyyyMMdd-HHmmss") + ".txt" }) if (dialog.ShowDialog(this) == DialogResult.OK) {
                string report = "Canvas Agent Windows\r\n系统：" + Environment.OSVersion + "\r\n位数：" + (Environment.Is64BitProcess ? "x64" : "x86") + "\r\n状态：" + status.Text + "\r\n" + detail.Text + "\r\n\r\n";
                foreach (string name in new[] { "desktop.log.1", "desktop.log", "desktop-error.log" }) { string file = Path.Combine(Program.Root, "logs", name); if (File.Exists(file)) report += "\r\n--- " + name + " ---\r\n" + File.ReadAllText(file, Encoding.UTF8); }
                File.WriteAllText(dialog.FileName, service.Settings.Redact(report), Encoding.UTF8); service.Log("已导出脱敏诊断报告；不包含 .env 文件");
            }
        }
        async Task Quit() { if (busy) return; timer.Stop(); desired = false; await Operation(async () => await service.StopAsync()); quitting = true; tray.Visible = false; Close(); }
        protected override void Dispose(bool disposing) { if (disposing) { draftTimer.Dispose(); timer.Dispose(); tray.Dispose(); foreach (var signal in signals.Values) signal.Dispose(); service.Dispose(); } base.Dispose(disposing); }
    }
}
