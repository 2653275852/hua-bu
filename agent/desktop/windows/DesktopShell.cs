using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Interop;
using System.Windows.Markup;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Threading;
using Button = System.Windows.Controls.Button;
using TextBox = System.Windows.Controls.TextBox;
namespace CanvasAgentWindows {
 internal static class DesktopEntry {
  [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr value);
  [STAThread] static int Main(string[] args) {
   try { SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch (EntryPointNotFoundException) { }
   ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12;
   try {
    bool first;
    using (var mutex = new Mutex(true, Program.Scope + ".Desktop3", out first)) {
     if (!first && !args.Contains("--render-check")) { using (var signal = EventWaitHandle.OpenExisting(Program.Scope + (args.Contains("--exit") ? ".Desktop3.exit" : ".Desktop3.show"))) signal.Set(); return 0; }
     var app = new System.Windows.Application { ShutdownMode = ShutdownMode.OnExplicitShutdown };
     var shell = new DesktopShell(app, args.Contains("--render-check"));
     app.Run(); shell.Dispose(); return 0;
    }
   } catch (Exception error) {
    Directory.CreateDirectory(Path.Combine(Program.Root, "logs"));
    var settings = new EnvFile(Program.Root);
    File.WriteAllText(Path.Combine(Program.Root, "logs", "desktop3-error.log"), settings.Redact(error.ToString()), Encoding.UTF8);
    System.Windows.MessageBox.Show(settings.Redact(error.Message), "创作助手", MessageBoxButton.OK, MessageBoxImage.Error); return 1;
   }
  }
 }
 internal sealed class DesktopModelBudget { public int ContextWindow { get; set; } public int MaxTokens { get; set; } }
 internal sealed class DesktopProfile {
  public string Name { get; set; } public string Url { get; set; } public string Key { get; set; }
  public string Model { get; set; } public string Protocol { get; set; } public string[] Models { get; set; } public Dictionary<string, DesktopModelBudget> Budgets { get; set; }
 }
 internal sealed class DesktopDraft {
  public string Editing { get; set; } public string Name { get; set; } public string Url { get; set; } public string Key { get; set; }
  public string Model { get; set; } public string[] Models { get; set; } public string Protocol { get; set; } public Dictionary<string, DesktopModelBudget> Budgets { get; set; } public string ContextText { get; set; } public string OutputText { get; set; }
 }
 internal sealed class DesktopShell : IDisposable {
  readonly System.Windows.Application app;
  internal readonly Window Window;
  readonly AgentService service = new AgentService(Program.Root);
  readonly List<DesktopProfile> profiles = new List<DesktopProfile>();
  readonly List<Button> actions = new List<Button>();
  readonly DispatcherTimer timer = new DispatcherTimer { Interval = TimeSpan.FromSeconds(2) };
  readonly DispatcherTimer draftTimer = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(450) };
  readonly EventWaitHandle showSignal = new EventWaitHandle(false, EventResetMode.AutoReset, Program.Scope + ".Desktop3.show");
  readonly EventWaitHandle exitSignal = new EventWaitHandle(false, EventResetMode.AutoReset, Program.Scope + ".Desktop3.exit");
  readonly System.Windows.Forms.NotifyIcon tray = new System.Windows.Forms.NotifyIcon();
  readonly List<string> navNames = new List<string> { "Providers", "Connection", "Work", "Logs" };
  DesktopProfile editing;
  Dictionary<string, DesktopModelBudget> editorBudgets = new Dictionary<string, DesktopModelBudget>(StringComparer.Ordinal);
  bool busy, quitting, binding, desired;
  string active;
  int restarts;
  DateTime restartWindow = DateTime.UtcNow;
  System.Windows.Forms.Integration.WindowsFormsHost workHost;
  readonly bool render;
  T Get<T>(string name) where T : class { return Window.FindName(name) as T; }
  string Value(string name) { return Get<TextBox>(name).Text.Trim(); }
  string KeyValue { get { return Get<CheckBox>("ShowKey").IsChecked == true ? Get<TextBox>("PlainKey").Text.Trim() : Get<PasswordBox>("ApiKey").Password.Trim(); } }
  string Protocol { get { int i = Get<ComboBox>("ApiProtocol").SelectedIndex; return i == 1 ? "openai-responses" : i == 2 ? "deepseek-official" : "openai-completions"; } }
  string FileAt(string name) { return Path.Combine(Program.Root, name); }
  internal DesktopShell(System.Windows.Application owner, bool renderOnly) {
   app = owner; render = renderOnly;
   using (var stream = typeof(DesktopShell).Assembly.GetManifestResourceStream("DesktopShell")) Window = (Window)XamlReader.Load(stream);
   using (var stream = typeof(DesktopShell).Assembly.GetManifestResourceStream("BrandLogo")) { var bitmap = new BitmapImage(); bitmap.BeginInit(); bitmap.CacheOption = BitmapCacheOption.OnLoad; bitmap.StreamSource = stream; bitmap.EndInit(); bitmap.Freeze(); Get<Image>("BrandLogo").Source = bitmap; Window.Icon = bitmap; }
   string release = System.Diagnostics.FileVersionInfo.GetVersionInfo(typeof(DesktopEntry).Assembly.Location).ProductVersion;
   Window.Title = "AI 短剧 · 创作助手 " + release;
   Get<TextBlock>("ReleaseLabel").Text = "本地创作助手 " + release;
   LoadProfiles(); active = service.Settings.Get("CANVAS_ACTIVE_PROFILE", "默认配置");
   Get<TextBox>("CanvasUrl").Text = service.Settings.Get("CANVAS_WEB_URL", "https://yyys365.top/huabu/");
   Get<TextBox>("MaxOutputTokens").Text = service.Settings.Get("CANVAS_MODEL_MAX_TOKENS", "32768");
   Get<TextBox>("AgentPort").Text = service.Settings.Get("CANVAS_AGENT_PORT", "3210");
   Get<CheckBox>("AutoRecovery").IsChecked = service.Settings.Get("CANVAS_AGENT_AUTO_RESTART", "true") != "false";
   Get<TextBlock>("LocalEndpoint").Text = service.Endpoint;
   foreach (string name in navNames) { string page = name; Bind(name + "Nav", () => { Navigate(page); return Task.FromResult(0); }); }
   Bind("AddProvider", () => { Edit(null); return Task.FromResult(0); });
   Bind("CloseEditor", () => { SaveDraft(); Get<Border>("EditorOverlay").Visibility = Visibility.Collapsed; return Task.FromResult(0); });
   Bind("FetchModels", () => FetchModels(true)); Bind("TestProvider", () => FetchModels(false));
   Bind("SaveProvider", () => { SaveProfile(); return Task.FromResult(0); });
   Bind("StartStop", async () => { if (desired) { desired = false; await service.StopAsync(); } else { await service.StartAsync(); desired = true; restarts = 0; } UpdateService(); });
   Bind("OpenCanvas", () => { string url = service.Settings.Get("CANVAS_WEB_URL", "https://yyys365.top/huabu/"); Process.Start(new ProcessStartInfo(url) { UseShellExecute = true }); return Task.FromResult(0); });
   Bind("CopyToken", () => { string token = service.Settings.Get("CANVAS_AGENT_TOKEN"); if (token.Length < 32) throw new Exception("请先启动 Agent 生成连接 Token"); System.Windows.Clipboard.SetText(token); Notify("连接 Token 已复制", false); return Task.FromResult(0); });
   Bind("SaveConnection", async () => { bool running = desired; var values = ConnectionSettings(); if (running) { desired = false; await service.StopAsync(); } service.Settings.Save(values); if (running) { await service.StartAsync(); desired = true; } UpdateService(); Notify("连接设置已保存" + (running ? "，Agent 已重启" : ""), false); });
   Bind("RestartAgent", async () => { desired = false; await service.StopAsync(); await service.StartAsync(); desired = true; restarts = 0; UpdateService(); Notify("Agent 已重启，请在网页重新连接", false); });
   Bind("HarnessCheck", async () => { if (!desired) { await service.StartAsync(); desired = true; UpdateService(); } Notify("正在检查运行时…", false); await service.CheckHarnessAsync(); Notify("运行时初始化通过", false); });
   Bind("RefreshLogs", () => { ReadLogs(); return Task.FromResult(0); });
   Bind("OpenLogs", () => { Process.Start("explorer.exe", "\"" + FileAt("logs") + "\""); return Task.FromResult(0); });
   Get<CheckBox>("ShowKey").Checked += (s, e) => { Get<TextBox>("PlainKey").Text = Get<PasswordBox>("ApiKey").Password; Get<PasswordBox>("ApiKey").Visibility = Visibility.Collapsed; Get<TextBox>("PlainKey").Visibility = Visibility.Visible; };
   Get<CheckBox>("ShowKey").Unchecked += (s, e) => { Get<PasswordBox>("ApiKey").Password = Get<TextBox>("PlainKey").Text; Get<TextBox>("PlainKey").Visibility = Visibility.Collapsed; Get<PasswordBox>("ApiKey").Visibility = Visibility.Visible; };
   foreach (string name in new[] { "ProviderName", "ApiUrl", "PlainKey" }) Get<TextBox>(name).TextChanged += DraftChanged;
   Get<PasswordBox>("ApiKey").PasswordChanged += DraftChanged;
   Get<ComboBox>("ApiProtocol").SelectionChanged += DraftChanged;
   Get<ComboBox>("ModelPicker").AddHandler(TextBox.TextChangedEvent, new TextChangedEventHandler((s, e) => { if (!binding) { ShowModelBudget(); DraftChanged(s, e); } }));
   foreach (string field in new[] { "ModelContextWindow", "ProfileMaxOutputTokens" }) Get<TextBox>(field).TextChanged += (s, e) => { if (!binding) { RememberModelBudget(); DraftChanged(s, e); } };
   draftTimer.Tick += (s, e) => { draftTimer.Stop(); SaveDraft(); };
   service.Logged += line => Window.Dispatcher.BeginInvoke(new Action(() => { var log = Get<TextBox>("LogText"); if (log.Text.Length > 100000) log.Text = log.Text.Substring(log.Text.Length - 50000); log.AppendText(line + Environment.NewLine); }));
   tray.Icon = DesktopArt.BrandIcon(); tray.Text = "AI 短剧 · 创作助手"; tray.Visible = !render;
   var menu = new System.Windows.Forms.ContextMenuStrip(); menu.Items.Add("打开创作助手", null, (s, e) => Show()); menu.Items.Add("退出并停止 Agent", null, async (s, e) => await Execute(Exit)); tray.ContextMenuStrip = menu; tray.DoubleClick += (s, e) => Show();
   Window.Closing += (s, e) => { if (!render) SaveDraft(); if (!quitting && !render) { e.Cancel = true; Window.Hide(); tray.ShowBalloonTip(1500, "创作助手", "已收至托盘，右键可退出", System.Windows.Forms.ToolTipIcon.Info); } };
   Window.PreviewKeyDown += (s, e) => { if (e.Key == System.Windows.Input.Key.Escape && !busy) { SaveDraft(); Get<Border>("EditorOverlay").Visibility = Visibility.Collapsed; } };
   timer.Tick += async (s, e) => { if (!busy && exitSignal.WaitOne(0)) { await Execute(Exit); return; } if (showSignal.WaitOne(0)) Show(); if (busy) return; if (desired && service.Child != null && service.Child.HasExited) { UpdateService(); if (Get<CheckBox>("AutoRecovery").IsChecked == true) { if ((DateTime.UtcNow - restartWindow).TotalMinutes > 5) { restartWindow = DateTime.UtcNow; restarts = 0; } if (++restarts <= 3) await Execute(async () => { await service.StartAsync(); desired = true; UpdateService(); }); else { desired = false; Notify("自动恢复已暂停，请检查运行日志", true); } } else desired = false; } UpdateService(); };
   Navigate("Providers"); RenderCards(); Window.Show(); if (!render) ImportPreviousDraft();
   if (render) Window.Dispatcher.BeginInvoke(new Action(RenderChecks), DispatcherPriority.ApplicationIdle);
   else { timer.Start(); Window.Dispatcher.BeginInvoke(new Action(async () => { try { await service.HealthAsync(); desired = true; } catch { desired = false; } UpdateService(); }), DispatcherPriority.ApplicationIdle); }
  }
  void ImportPreviousDraft() {
   string file = FileAt("pending-ui.dat");
   if (File.Exists(FileAt("provider-draft3.dat"))) return;
   if (!File.Exists(file)) return;
   var value = Json.Read(ReadProtected(file)); string name = Json.Text(value, "Name"), url = Json.Text(value, "Url"), key = Json.Text(value, "Key");
   var match = profiles.FirstOrDefault(p => p.Name == name);
   if (match != null && match.Url == url && match.Key == key && match.Model == Json.Text(value, "Model")) { File.Delete(file); return; }
   var draft = new DesktopDraft { Editing = match == null ? "" : match.Name, Name = name, Url = url, Key = key, Model = Json.Text(value, "Model"), Protocol = Json.Text(value, "Protocol").Contains("Responses") ? "openai-responses" : Json.Text(value, "Protocol").Contains("Completions") ? "openai-completions" : "deepseek-official" };
   WriteProtected(FileAt("provider-draft3.dat"), draft); File.Delete(file);
  }
  void DraftChanged(object sender, EventArgs args) { if (binding || render) return; draftTimer.Stop(); draftTimer.Start(); Get<TextBlock>("DraftState").Text = "正在保存草稿…"; }
  void Bind(string name, Func<Task> action) { var button = Get<Button>(name); actions.Add(button); button.Click += async (s, e) => await Execute(action); }
  internal async Task Execute(Func<Task> action) {
   if (busy) return; busy = true; actions.ForEach(b => b.IsEnabled = false); foreach (string name in new[] { "ProviderName", "ApiUrl", "ApiKey", "PlainKey", "ApiProtocol", "ModelPicker", "ShowKey", "ModelContextWindow", "ProfileMaxOutputTokens" }) Get<System.Windows.UIElement>(name).IsEnabled = false;
   try { await action(); }
   catch (Exception error) { string message = error is TaskCanceledException ? "请求超时，请检查网络后重试" : error.GetBaseException().Message; message = service.Settings.Redact(message); if (KeyValue.Length > 0) message = message.Replace(KeyValue, "[已隐藏]"); Notify(message, true); service.Log("操作失败 · " + message); }
   finally { busy = false; actions.ForEach(b => b.IsEnabled = true); Get<Button>("CloseEditor").IsEnabled = true; foreach (string name in new[] { "ProviderName", "ApiUrl", "ApiKey", "PlainKey", "ApiProtocol", "ModelPicker", "ShowKey", "ModelContextWindow", "ProfileMaxOutputTokens" }) Get<System.Windows.UIElement>(name).IsEnabled = true; }
  }
  void Notify(string text, bool error) { bool editor = Get<Border>("EditorOverlay").Visibility == Visibility.Visible; var border = Get<Border>(editor ? "EditorNotice" : "Notice"); border.Visibility = Visibility.Visible; border.Background = new SolidColorBrush((Color)ColorConverter.ConvertFromString(error ? "#FFF0F0" : "#EFEEFE")); Get<TextBlock>(editor ? "EditorNoticeText" : "NoticeText").Text = text; }
  void Navigate(string name) { foreach (string item in navNames) { Get<Grid>(item + "Page").Visibility = item == name ? Visibility.Visible : Visibility.Collapsed; Get<Button>(item + "Nav").Background = new SolidColorBrush((Color)ColorConverter.ConvertFromString(item == name ? "#DFE2F6" : "#00FFFFFF")); Get<Button>(item + "Nav").Foreground = new SolidColorBrush((Color)ColorConverter.ConvertFromString(item == name ? "#514EC8" : "#6D7790")); } Get<TextBlock>("PageTitle").Text = name == "Providers" ? "模型服务商" : name == "Connection" ? "画布连接" : name == "Work" ? "工作日志" : "运行日志"; Get<Border>("Notice").Visibility = Visibility.Collapsed; if (name == "Logs") ReadLogs(); if (name == "Work" && workHost == null) { workHost = new System.Windows.Forms.Integration.WindowsFormsHost { Child = new WorkLogView(service) }; Get<Grid>("WorkPage").Children.Add(workHost); } }
  void Show() { Window.Show(); Window.WindowState = WindowState.Normal; Window.Activate(); }
  void UpdateService() { bool running = desired && service.Child != null && !service.Child.HasExited; Get<TextBlock>("ServiceStatus").Text = running ? "本地服务运行中" : "服务未启动"; Get<System.Windows.Shapes.Ellipse>("ServiceDot").Fill = new SolidColorBrush(running ? Color.FromRgb(45, 151, 104) : Color.FromRgb(154, 162, 182)); Get<Button>("StartStop").Content = running ? "停止 Agent" : "启动 Agent"; Get<TextBlock>("LocalEndpoint").Text = service.Endpoint; }
  void ReadLogs() { string path = FileAt("logs/desktop.log"); Get<TextBox>("LogText").Text = File.Exists(path) ? service.Settings.Redact(File.ReadAllText(path, Encoding.UTF8)) : "暂无运行日志"; Get<TextBox>("LogText").ScrollToEnd(); }
  void LoadProfiles() {
   string file = FileAt("provider-profiles.dat"); if (File.Exists(file)) profiles.AddRange(new JavaScriptSerializer().Deserialize<List<DesktopProfile>>(ReadProtected(file)));
   if (profiles.Count == 0) profiles.Add(new DesktopProfile { Name = service.Settings.Get("CANVAS_ACTIVE_PROFILE", "默认配置"), Url = service.Settings.Get("CANVAS_MODEL_BASE_URL", "https://api.deepseek.com/anthropic"), Key = service.Settings.Get("DEEPSEEK_API_KEY"), Model = service.Settings.Get("DEEPSEEK_HARNESS_MODEL", "deepseek-flash"), Protocol = service.Settings.Get("CANVAS_MODEL_PROTOCOL", "deepseek-official") });
   string configuredName = service.Settings.Get("CANVAS_ACTIVE_PROFILE", "默认配置");
   var current = profiles.FirstOrDefault(p => p.Name == configuredName && p.Model == service.Settings.Get("DEEPSEEK_HARNESS_MODEL"));
   if (current != null) {
    if (current.Budgets == null) current.Budgets = new Dictionary<string, DesktopModelBudget>(StringComparer.Ordinal);
    if (!current.Budgets.ContainsKey(current.Model)) { int capacity, output; Int32.TryParse(service.Settings.Get("CANVAS_MODEL_CONTEXT_WINDOW", "0"), out capacity); if (!Int32.TryParse(service.Settings.Get("CANVAS_MODEL_MAX_TOKENS", "32768"), out output)) output = 32768; current.Budgets[current.Model] = new DesktopModelBudget { ContextWindow = capacity, MaxTokens = output }; }
   }
  }
  static string ReadProtected(string file) { return Encoding.UTF8.GetString(ProtectedData.Unprotect(File.ReadAllBytes(file), null, DataProtectionScope.CurrentUser)); }
  static void WriteProtected(string file, object value) { string temp = file + "." + Guid.NewGuid().ToString("N") + ".tmp"; try { File.WriteAllBytes(temp, ProtectedData.Protect(Encoding.UTF8.GetBytes(Json.Write(value)), null, DataProtectionScope.CurrentUser)); if (File.Exists(file)) File.Replace(temp, file, null); else File.Move(temp, file); } finally { if (File.Exists(temp)) File.Delete(temp); } }
  Button CardButton(string label, bool primary, Func<Task> action) { var button = new Button { Content = label, Style = Window.FindResource(primary ? (object)"Primary" : typeof(Button)) as Style, MinWidth = 62 }; button.Click += async (s, e) => await Execute(action); return button; }
  void RenderCards() {
   var host = Get<StackPanel>("ProviderCards"); host.Children.Clear(); Get<TextBlock>("ProviderCount").Text = profiles.Count + " 套配置 · 选择服务商以连接模型";
   foreach (var item in profiles) {
    var profile = item; bool current = item.Name == active;
    var card = new Border { Background = Brushes.White, BorderBrush = new SolidColorBrush((Color)ColorConverter.ConvertFromString(current ? "#C7C4F2" : "#E1E5EF")), BorderThickness = new Thickness(1), CornerRadius = new CornerRadius(13), Padding = new Thickness(21), Margin = new Thickness(0, 0, 0, 14) };
    var grid = new Grid(); grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(52) }); grid.ColumnDefinitions.Add(new ColumnDefinition()); grid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto }); card.Child = grid;
    var tile = new Border { Width = 38, Height = 38, CornerRadius = new CornerRadius(11), Background = new SolidColorBrush((Color)ColorConverter.ConvertFromString("#EFEEFE")), HorizontalAlignment = HorizontalAlignment.Left, VerticalAlignment = VerticalAlignment.Top, Child = new TextBlock { Text = String.IsNullOrEmpty(item.Name) ? "M" : item.Name.Substring(0, 1), FontSize = 16, FontWeight = FontWeights.SemiBold, Foreground = new SolidColorBrush((Color)ColorConverter.ConvertFromString("#5955DA")), HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center } }; grid.Children.Add(tile);
    var info = new StackPanel(); Grid.SetColumn(info, 1); grid.Children.Add(info);
    var title = new StackPanel { Orientation = Orientation.Horizontal }; title.Children.Add(new TextBlock { Text = item.Name, FontSize = 16, FontWeight = FontWeights.SemiBold });
    if (current) title.Children.Add(new Border { Background = new SolidColorBrush((Color)ColorConverter.ConvertFromString("#E9F6EF")), CornerRadius = new CornerRadius(5), Padding = new Thickness(8, 3, 8, 3), Margin = new Thickness(12, 0, 0, 0), Child = new TextBlock { Text = "当前启用", Foreground = new SolidColorBrush((Color)ColorConverter.ConvertFromString("#2B8059")), FontSize = 10 } }); info.Children.Add(title);
    info.Children.Add(new TextBlock { Text = item.Model + " · 上下文 " + (ProfileBudget(item).ContextWindow == 0 ? "自动" : ProfileBudget(item).ContextWindow.ToString("N0")) + " · 输出 " + ProfileBudget(item).MaxTokens.ToString("N0"), Foreground = new SolidColorBrush((Color)ColorConverter.ConvertFromString("#565F78")), Margin = new Thickness(0, 10, 0, 6), TextTrimming = TextTrimming.CharacterEllipsis });
    info.Children.Add(new TextBlock { Text = item.Url, Foreground = new SolidColorBrush((Color)ColorConverter.ConvertFromString("#8790A5")), FontSize = 11, TextTrimming = TextTrimming.CharacterEllipsis });
    var buttons = new StackPanel { Orientation = Orientation.Horizontal, VerticalAlignment = VerticalAlignment.Center, Margin = new Thickness(16, 0, 0, 0) }; Grid.SetColumn(buttons, 2); grid.Children.Add(buttons);
    buttons.Children.Add(CardButton(current ? "应用并重启" : "启用", !current, () => Activate(profile)));
    buttons.Children.Add(CardButton("编辑", false, () => { Edit(profile); return Task.FromResult(0); }));
    if (!current) buttons.Children.Add(CardButton("删除", false, () => { if (System.Windows.MessageBox.Show("删除“" + profile.Name + "”？", "删除服务商", MessageBoxButton.OKCancel, MessageBoxImage.Question) == MessageBoxResult.OK) { var next = profiles.Where(p => p != profile).ToList(); WriteProtected(FileAt("provider-profiles.dat"), next); profiles.Remove(profile); RenderCards(); } return Task.FromResult(0); }));
    host.Children.Add(card);
   }
  }
  internal void Edit(DesktopProfile profile) {
   binding = true; editing = profile; editorBudgets = CopyBudgets(profile == null ? null : profile.Budgets); Get<TextBlock>("EditorTitle").Text = profile == null ? "添加服务商" : "编辑服务商";
   Get<TextBox>("ProviderName").Text = profile == null ? "" : profile.Name; Get<TextBox>("ApiUrl").Text = profile == null ? "https://" : profile.Url;
   Get<CheckBox>("ShowKey").IsChecked = false; Get<PasswordBox>("ApiKey").Password = profile == null ? "" : profile.Key; Get<TextBox>("PlainKey").Text = profile == null ? "" : profile.Key;
   Get<ComboBox>("ApiProtocol").SelectedIndex = profile == null || profile.Protocol == "openai-completions" ? 0 : profile.Protocol == "openai-responses" ? 1 : 2;
   var models = Get<ComboBox>("ModelPicker"); models.Items.Clear(); if (profile != null && profile.Models != null) foreach (string id in profile.Models) models.Items.Add(id); if (profile != null && !models.Items.Contains(profile.Model)) models.Items.Add(profile.Model); models.Text = profile == null ? "" : profile.Model;
   ShowModelBudget();
   if (File.Exists(FileAt("provider-draft3.dat"))) { var draft = new JavaScriptSerializer().Deserialize<DesktopDraft>(ReadProtected(FileAt("provider-draft3.dat"))); if ((profile == null && String.IsNullOrEmpty(draft.Editing)) || (profile != null && draft.Editing == profile.Name)) Restore(draft); }
   Get<Border>("EditorNotice").Visibility = Visibility.Collapsed; Get<Border>("EditorOverlay").Visibility = Visibility.Visible; binding = false; Get<TextBlock>("DraftState").Text = "草稿自动保存"; Get<TextBox>("ProviderName").Focus();
  }
  void Restore(DesktopDraft draft) { editorBudgets = CopyBudgets(draft.Budgets); Get<TextBox>("ProviderName").Text = draft.Name; Get<TextBox>("ApiUrl").Text = draft.Url; Get<PasswordBox>("ApiKey").Password = draft.Key; Get<TextBox>("PlainKey").Text = draft.Key; Get<ComboBox>("ApiProtocol").SelectedIndex = draft.Protocol == "openai-responses" ? 1 : draft.Protocol == "deepseek-official" ? 2 : 0; var models = Get<ComboBox>("ModelPicker"); models.Items.Clear(); if (draft.Models != null) foreach (string id in draft.Models) models.Items.Add(id); models.Text = draft.Model; ShowModelBudget(); if (draft.ContextText != null) Get<TextBox>("ModelContextWindow").Text = draft.ContextText; if (draft.OutputText != null) Get<TextBox>("ProfileMaxOutputTokens").Text = draft.OutputText; }
  void SaveDraft() { if (render || binding || Get<Border>("EditorOverlay").Visibility != Visibility.Visible) return; var models = Get<ComboBox>("ModelPicker"); WriteProtected(FileAt("provider-draft3.dat"), new DesktopDraft { Editing = editing == null ? "" : editing.Name, Name = Value("ProviderName"), Url = Value("ApiUrl"), Key = KeyValue, Model = models.Text, Models = models.Items.Cast<string>().ToArray(), Protocol = Protocol, Budgets = CopyBudgets(editorBudgets), ContextText = Value("ModelContextWindow"), OutputText = Value("ProfileMaxOutputTokens") }); Get<TextBlock>("DraftState").Text = "草稿已保存"; }
  DesktopProfile InputProfile() { string name = Value("ProviderName"), url = Value("ApiUrl").TrimEnd('/'), key = KeyValue, model = Get<ComboBox>("ModelPicker").Text.Trim(); ValidateEndpoint(url, key); if (name.Length == 0) throw new Exception("请填写配置名称"); if (model.Length == 0) throw new Exception("请拉取并选择模型，或填写模型 ID"); if (profiles.Any(p => p != editing && String.Equals(p.Name, name, StringComparison.OrdinalIgnoreCase))) throw new Exception("配置名称已存在，请换一个名称"); RememberModelBudget(true); return new DesktopProfile { Name = name, Url = url, Key = key, Model = model, Protocol = Protocol, Models = Get<ComboBox>("ModelPicker").Items.Cast<string>().ToArray(), Budgets = CopyBudgets(editorBudgets) }; }
  internal void SaveProfile() { var item = InputProfile(); var next = profiles.ToList(); int index = editing == null ? -1 : next.IndexOf(editing); if (index < 0) next.Add(item); else next[index] = item; WriteProtected(FileAt("provider-profiles.dat"), next); if (editing != null && editing.Name == active && active != item.Name) { active = item.Name; service.Settings.Save(new Dictionary<string, string> { { "CANVAS_ACTIVE_PROFILE", active } }); } profiles.Clear(); profiles.AddRange(next); editing = item; if (File.Exists(FileAt("provider-draft3.dat"))) File.Delete(FileAt("provider-draft3.dat")); Get<Border>("EditorOverlay").Visibility = Visibility.Collapsed; RenderCards(); Notify("配置已保存，可在服务商卡片上启用", false); }
  internal static void ValidateEndpoint(string value, string key) { Uri url; if (!Uri.TryCreate(value, UriKind.Absolute, out url) || (url.Scheme != "http" && url.Scheme != "https") || !String.IsNullOrEmpty(url.UserInfo) || !String.IsNullOrEmpty(url.Query) || !String.IsNullOrEmpty(url.Fragment)) throw new Exception("请填写有效的 HTTP(S) API URL"); if (String.IsNullOrWhiteSpace(key)) throw new Exception("请填写 API Key"); }
  internal async Task FetchModels(bool dropdown) {
   string url = Value("ApiUrl"), key = KeyValue, protocol = Protocol; ValidateEndpoint(url, key);
   Get<TextBlock>("ModelHint").Text = "正在连接服务商…"; string[] ids; Dictionary<string, int> capacities;
   using (var client = new HttpClient(new HttpClientHandler { AllowAutoRedirect = false }) { Timeout = TimeSpan.FromSeconds(25) }) using (var request = new HttpRequestMessage(HttpMethod.Get, MainWindow.ModelListUrl(url, protocol == "deepseek-official" ? 0 : 1))) {
    request.Headers.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer", key);
    using (var response = await client.SendAsync(request)) { if (!response.IsSuccessStatusCode) throw new Exception(response.StatusCode == HttpStatusCode.Unauthorized ? "Key 验证失败（HTTP 401），请检查服务商密钥" : response.StatusCode == HttpStatusCode.NotFound ? "没有找到模型列表接口（HTTP 404），可手动填写模型 ID" : "拉取失败（HTTP " + (int)response.StatusCode + "），请检查接口和额度"); string payload = await response.Content.ReadAsStringAsync(); ids = MainWindow.ParseModelIds(payload); capacities = ParseModelContexts(payload); }
   }
   if (url != Value("ApiUrl") || key != KeyValue || protocol != Protocol) throw new Exception("配置已变化，请重新拉取模型");
   if (ids.Length == 0) throw new Exception("服务商返回空模型列表，可手动输入模型 ID"); var picker = Get<ComboBox>("ModelPicker"); string previous = picker.Text; RememberModelBudget(); binding = true; try { picker.Items.Clear(); foreach (string id in ids) picker.Items.Add(id); picker.Text = ids.Contains(previous) ? previous : ids[0]; } finally { binding = false; }
   foreach (var pair in capacities) { DesktopModelBudget found; if (!editorBudgets.TryGetValue(pair.Key, out found)) editorBudgets[pair.Key] = new DesktopModelBudget { ContextWindow = pair.Value, MaxTokens = 32768 }; else if (found.ContextWindow == 0) found.ContextWindow = pair.Value; }
   ShowModelBudget(); Get<TextBlock>("ModelHint").Text = "已获取 " + ids.Length + " 个模型；已读取 " + capacities.Count + " 个容量，可手动调整"; SaveDraft(); Notify("接口验证通过，已获取模型列表", false); if (dropdown) ScheduleModelDropdown(picker);
  }
  void ScheduleModelDropdown(ComboBox picker) { Window.Dispatcher.BeginInvoke(DispatcherPriority.ContextIdle, new Action(() => { picker.Focus(); picker.IsDropDownOpen = true; })); }
  Dictionary<string, string> ConnectionSettings() { Uri url; string value = Value("CanvasUrl"); int port; if (!Uri.TryCreate(value, UriKind.Absolute, out url) || (url.Scheme != "http" && url.Scheme != "https") || !String.IsNullOrEmpty(url.UserInfo)) throw new Exception("画布网站地址无效"); if (!Int32.TryParse(Value("AgentPort"), out port) || port < 1 || port > 65535) throw new Exception("端口需要为 1–65535 的数字"); return new Dictionary<string, string> { { "CANVAS_WEB_URL", url.AbsoluteUri }, { "CANVAS_AGENT_ORIGINS", url.GetLeftPart(UriPartial.Authority) }, { "CANVAS_AGENT_PORT", port.ToString() }, { "CANVAS_AGENT_AUTO_RESTART", Get<CheckBox>("AutoRecovery").IsChecked == true ? "true" : "false" } }; }
  internal async Task Activate(DesktopProfile profile) { ValidateEndpoint(profile.Url, profile.Key); DesktopModelBudget budget = ProfileBudget(profile); ValidateBudget(budget); desired = false; await service.StopAsync(); service.Settings.Save(new Dictionary<string, string> { { "CANVAS_MODEL_CONTEXT_WINDOW", budget.ContextWindow.ToString() }, { "CANVAS_MODEL_MAX_TOKENS", budget.MaxTokens.ToString() }, { "CANVAS_ACTIVE_PROFILE", profile.Name }, { "CANVAS_MODEL_BASE_URL", profile.Url }, { "CANVAS_MODEL_PROTOCOL", profile.Protocol }, { "DEEPSEEK_API_KEY", profile.Key }, { "DEEPSEEK_HARNESS_MODEL", profile.Model }, { "DEEPSEEK_HARNESS_PROVIDER", "deepseek-official" } }); active = profile.Name; Get<TextBox>("MaxOutputTokens").Text = budget.MaxTokens.ToString(); RenderCards(); try { await service.StartAsync(); desired = true; UpdateService(); Notify("已启用 " + profile.Name + "，请在网页重新连接", false); } catch { UpdateService(); throw; } }
  static Dictionary<string, DesktopModelBudget> CopyBudgets(Dictionary<string, DesktopModelBudget> source) { var result = new Dictionary<string, DesktopModelBudget>(StringComparer.Ordinal); if (source != null) foreach (var pair in source) if (pair.Value != null) result[pair.Key] = new DesktopModelBudget { ContextWindow = pair.Value.ContextWindow, MaxTokens = pair.Value.MaxTokens }; return result; }
  DesktopModelBudget ProfileBudget(DesktopProfile profile) { DesktopModelBudget saved; return profile.Budgets != null && profile.Budgets.TryGetValue(profile.Model, out saved) && saved != null ? saved : new DesktopModelBudget { ContextWindow = 0, MaxTokens = 32768 }; }
  internal static void ValidateBudget(DesktopModelBudget budget) { if ((budget.ContextWindow != 0 && budget.ContextWindow < 4096) || budget.ContextWindow > 4194304 || budget.MaxTokens < 1024 || budget.MaxTokens > 131072) throw new Exception("上下文填 0（自动）或 4096–4194304；输出填 1024–131072。"); int capacity = budget.ContextWindow == 0 ? 128000 : budget.ContextWindow; int safety = Math.Min(8192, Math.Max(2048, (int)Math.Ceiling(capacity * .03))); if (capacity - budget.MaxTokens - safety < 1024) throw new Exception("模型容量不足以容纳输出预算和安全余量，请降低输出或填写实际容量。"); }
  void ShowModelBudget() { bool was = binding; binding = true; try { DesktopModelBudget saved; string model = Get<ComboBox>("ModelPicker").Text.Trim(); if (!editorBudgets.TryGetValue(model, out saved)) saved = new DesktopModelBudget { ContextWindow = 0, MaxTokens = 32768 }; Get<TextBox>("ModelContextWindow").Text = saved.ContextWindow.ToString(); Get<TextBox>("ProfileMaxOutputTokens").Text = saved.MaxTokens.ToString(); } finally { binding = was; } }
  void RememberModelBudget(bool validate = false) { int capacity, output; if (!Int32.TryParse(Value("ModelContextWindow"), out capacity) || !Int32.TryParse(Value("ProfileMaxOutputTokens"), out output)) { if (validate) throw new Exception("上下文容量和输出预算必须填写整数。"); return; } var budget = new DesktopModelBudget { ContextWindow = capacity, MaxTokens = output }; if (validate) ValidateBudget(budget); string model = Get<ComboBox>("ModelPicker").Text.Trim(); if (model.Length > 0) editorBudgets[model] = budget; }
  internal static Dictionary<string, int> ParseModelContexts(string payload) { var result = new Dictionary<string, int>(StringComparer.Ordinal); var envelope = new JavaScriptSerializer { MaxJsonLength = 16 * 1024 * 1024 }.DeserializeObject(payload) as Dictionary<string, object>; object raw; if (envelope == null || (!envelope.TryGetValue("data", out raw) && !envelope.TryGetValue("models", out raw))) return result; var items = raw as System.Collections.IEnumerable; if (items == null) return result; foreach (object value in items) { var item = value as Dictionary<string, object>; if (item == null) continue; string id = Json.Text(item, "id"); if (id.Length == 0) id = Json.Text(item, "name"); foreach (string key in new[] { "max_model_len", "context_length", "contextWindow", "context_window", "max_context_length" }) { int capacity; if (Int32.TryParse(Json.Text(item, key), out capacity) && capacity >= 4096 && capacity <= 4194304 && id.Length > 0) { result[id] = capacity; break; } } } return result; }
  async Task Exit() { SaveDraft(); desired = false; await service.StopAsync(); quitting = true; tray.Visible = false; Window.Close(); app.Shutdown(); }
  void RenderChecks() { Navigate("Providers"); Capture("desktop3-providers.png"); Edit(profiles[0]); Capture("desktop3-editor.png"); Get<Border>("EditorOverlay").Visibility = Visibility.Collapsed; Navigate("Connection"); Capture("desktop3-connection.png"); Navigate("Providers"); Window.Width = Window.MinWidth; Window.Height = Window.MinHeight; Capture("desktop3-small.png"); quitting = true; Window.Close(); app.Shutdown(); }
  void Capture(string file) { Window.UpdateLayout(); var dpi = System.Windows.PresentationSource.FromVisual(Window).CompositionTarget.TransformToDevice; var visual = (FrameworkElement)Window.Content; var bitmap = new RenderTargetBitmap((int)(visual.ActualWidth * dpi.M11), (int)(visual.ActualHeight * dpi.M22), 96 * dpi.M11, 96 * dpi.M22, PixelFormats.Pbgra32); bitmap.Render(visual); var encoder = new PngBitmapEncoder(); encoder.Frames.Add(BitmapFrame.Create(bitmap)); using (var stream = File.Create(FileAt("logs/" + file))) encoder.Save(stream); }
  public void Dispose() { timer.Stop(); draftTimer.Stop(); tray.Dispose(); showSignal.Dispose(); exitSignal.Dispose(); if (workHost != null) workHost.Dispose(); service.Dispose(); }
 }
}
