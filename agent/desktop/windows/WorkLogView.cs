using System;
using System.Collections;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Text;
using System.Threading.Tasks;
using System.Windows.Forms;

namespace CanvasAgentWindows {
    internal sealed class WorkLogView : UserControl {
        readonly AgentService service;
        readonly ComboBox sessions = new ComboBox(), kind = new ComboBox();
        readonly TextBox search = new TextBox(), requestText = new TextBox(), responseText = new TextBox();
        readonly CheckBox automatic = new CheckBox();
        readonly Label summary = new Label(), selection = new Label(), usageDetail = new Label();
        readonly Label[] usageValues = Enumerable.Range(0, 8).Select(_ => new Label()).ToArray();
        readonly ToolTip usageToolTip = new ToolTip();
        readonly ListView list = new ListView();
        readonly TabControl details = new TabControl();
        readonly Button refresh = new Button(), copy = new Button(), export = new Button();
        readonly System.Windows.Forms.Timer refreshTimer = new System.Windows.Forms.Timer { Interval = 5000 };
        readonly System.Windows.Forms.Timer searchTimer = new System.Windows.Forms.Timer { Interval = 400 };
        List<Dictionary<string, object>> entries = new List<Dictionary<string, object>>();
        Dictionary<string, object> selectedEntry;
        string selectedSession = "", signature = "";
        bool loading, pending, binding, rendering;
        int detailVersion;
        sealed class Choice { internal string Id, Label; public override string ToString() { return Label; } }

        internal WorkLogView(AgentService owner) {
            service = owner; Dock = DockStyle.Fill; Padding = new Padding(12); AccessibleName = "Agent 工作日志";
            var layout = new TableLayoutPanel { Dock = DockStyle.Fill, ColumnCount = 1, RowCount = 5 };
            layout.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
            layout.RowStyles.Add(new RowStyle(SizeType.Absolute, 42)); layout.RowStyles.Add(new RowStyle(SizeType.Absolute, 42)); layout.RowStyles.Add(new RowStyle(SizeType.Absolute, 116)); layout.RowStyles.Add(new RowStyle(SizeType.Absolute, 66)); layout.RowStyles.Add(new RowStyle(SizeType.Percent, 100)); Controls.Add(layout);
            var sessionBar = new TableLayoutPanel { Dock = DockStyle.Fill, ColumnCount = 4, Margin = Padding.Empty };
            sessionBar.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 48)); sessionBar.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100)); sessionBar.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 86)); sessionBar.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 112));
            sessionBar.Controls.Add(new Label { Text = "会话", AutoSize = true, Anchor = AnchorStyles.Left }, 0, 0);
            sessions.DropDownStyle = ComboBoxStyle.DropDownList; sessions.Dock = DockStyle.Fill; sessions.AccessibleName = "选择工作会话"; sessions.Items.Add(new Choice { Id = "", Label = "最近会话（自动跟随）" }); sessions.SelectedIndex = 0; sessionBar.Controls.Add(sessions, 1, 0);
            ButtonStyle(refresh, "刷新"); refresh.Click += async (s, e) => await ReloadAsync(); sessionBar.Controls.Add(refresh, 2, 0);
            automatic.Text = "自动刷新"; automatic.AutoSize = true; automatic.Checked = true; automatic.Anchor = AnchorStyles.Left; automatic.AccessibleName = "每五秒自动刷新工作日志"; sessionBar.Controls.Add(automatic, 3, 0); layout.Controls.Add(sessionBar, 0, 0);
            var filters = new TableLayoutPanel { Dock = DockStyle.Fill, ColumnCount = 6, Margin = Padding.Empty };
            filters.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 48)); filters.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 112)); filters.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 48)); filters.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100)); filters.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 102)); filters.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 102));
            filters.Controls.Add(new Label { Text = "类型", AutoSize = true, Anchor = AnchorStyles.Left }, 0, 0);
            kind.DropDownStyle = ComboBoxStyle.DropDownList; kind.Dock = DockStyle.Fill; kind.AccessibleName = "筛选工作日志类型";
            string[] ids = { "all", "tool", "skill", "request", "rpc", "response", "context", "error" }, names = { "全部记录", "工具调用", "Skill 调用", "用户输入", "运行请求", "Agent 回复", "上下文", "失败记录" };
            for (int i = 0; i < ids.Length; i++) kind.Items.Add(new Choice { Id = ids[i], Label = names[i] }); kind.SelectedIndex = 0; filters.Controls.Add(kind, 1, 0);
            filters.Controls.Add(new Label { Text = "搜索", AutoSize = true, Anchor = AnchorStyles.Left }, 2, 0);
            search.Dock = DockStyle.Fill; search.AccessibleName = "搜索工具名称、请求或返回正文"; filters.Controls.Add(search, 3, 0);
            ButtonStyle(copy, "复制详情"); copy.Enabled = false; copy.Click += (s, e) => { try { if (selectedEntry != null) { Clipboard.SetText(service.Settings.Redact(Json.Write(selectedEntry))); summary.Text = "已复制这条记录的脱敏详情。"; } } catch (Exception error) { summary.Text = "复制失败：" + service.Settings.Redact(error.Message); } }; filters.Controls.Add(copy, 4, 0);
            ButtonStyle(export, "导出会话"); export.Click += async (s, e) => await ExportAsync(); filters.Controls.Add(export, 5, 0); layout.Controls.Add(filters, 0, 1);
            var usagePanel = new TableLayoutPanel { Dock = DockStyle.Fill, ColumnCount = 4, RowCount = 2, Margin = new Padding(0, 3, 0, 5), BackColor = Color.FromArgb(245, 247, 251) };
            usagePanel.RowStyles.Add(new RowStyle(SizeType.Percent, 50)); usagePanel.RowStyles.Add(new RowStyle(SizeType.Percent, 50));
            string[] usageNames = { "累计总 Token", "累计未缓存输入", "累计模型输出", "累计缓存读取", "累计缓存写入", "缓存命中率", "单次输入峰值", "单次输出峰值" };
            for (int i = 0; i < usageNames.Length; i++) {
                if (i < 4) usagePanel.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 25));
                var card = new TableLayoutPanel { Dock = DockStyle.Fill, RowCount = 2, Margin = new Padding(i % 4 == 0 ? 0 : 4, 1, i % 4 == 3 ? 0 : 4, 1), Padding = new Padding(8, 4, 8, 3), BackColor = Color.White };
                card.RowStyles.Add(new RowStyle(SizeType.Absolute, 20)); card.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
                card.Controls.Add(new Label { Text = usageNames[i], Dock = DockStyle.Fill, ForeColor = Color.FromArgb(100, 110, 128), Font = new Font(Font.FontFamily, 8.5f), AccessibleName = usageNames[i] }, 0, 0);
                usageValues[i].Text = "—"; usageValues[i].Dock = DockStyle.Fill; usageValues[i].ForeColor = i == 3 || i == 5 ? Color.FromArgb(36, 130, 94) : i >= 6 ? Color.FromArgb(154, 84, 39) : Color.FromArgb(35, 43, 58); usageValues[i].Font = new Font(Font.FontFamily, 12, FontStyle.Bold); usageValues[i].AccessibleName = usageNames[i] + "数值"; card.Controls.Add(usageValues[i], 0, 1);
                usagePanel.Controls.Add(card, i % 4, i / 4);
            }
            layout.Controls.Add(usagePanel, 0, 2);
            summary.Text = "读取本项目的工作记录；选中一条即可查看请求和返回。"; summary.Dock = DockStyle.Fill; summary.AutoEllipsis = true; summary.ForeColor = Color.FromArgb(65, 75, 90); summary.AccessibleName = "工作日志统计与读取状态"; layout.Controls.Add(summary, 0, 3);
            var split = new SplitContainer { Dock = DockStyle.Fill, Size = new Size(780, 350), Orientation = Orientation.Horizontal, SplitterDistance = 150, Panel1MinSize = 95, Panel2MinSize = 95, SplitterWidth = 6 };
            list.Dock = DockStyle.Fill; list.View = View.Details; list.FullRowSelect = true; list.HideSelection = false; list.MultiSelect = false; list.GridLines = true; list.VirtualMode = true; list.ShowItemToolTips = true; list.AccessibleName = "工作调用列表，选择后在下方查看详情";
            list.Columns.Add("时间", 130); list.Columns.Add("类型", 62); list.Columns.Add("调用 / 事件", 150); list.Columns.Add("状态", 74); list.Columns.Add("耗时", 64); list.Columns.Add("请求 / 返回摘要", 240);
            list.RetrieveVirtualItem += (s, e) => { e.Item = e.ItemIndex >= 0 && e.ItemIndex < entries.Count ? Row(entries[e.ItemIndex]) : new ListViewItem(""); };
            list.Resize += (s, e) => { if (list.Columns.Count > 5) list.Columns[5].Width = Math.Max(100, list.ClientSize.Width - list.Columns.Cast<ColumnHeader>().Take(5).Sum(column => column.Width) - 6); };
            list.SelectedIndexChanged += async (s, e) => { if (!binding && list.SelectedIndices.Count > 0) await LoadDetailAsync(entries[list.SelectedIndices[0]]); }; split.Panel1.Controls.Add(list);
            var detailLayout = new TableLayoutPanel { Dock = DockStyle.Fill, ColumnCount = 1, RowCount = 3 }; detailLayout.RowStyles.Add(new RowStyle(SizeType.Absolute, 26)); detailLayout.RowStyles.Add(new RowStyle(SizeType.Absolute, 24)); detailLayout.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
            detailLayout.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
            selection.Text = "请选择一条记录。密钥自动隐藏，超长内容会明确标注。"; selection.Dock = DockStyle.Fill; selection.AutoEllipsis = true; selection.AccessibleName = "当前工作记录"; detailLayout.Controls.Add(selection, 0, 0);
            usageDetail.Text = "选择模型回复记录查看该次调用的精确 Token 和缓存拆分。"; usageDetail.Dock = DockStyle.Fill; usageDetail.AutoEllipsis = true; usageDetail.ForeColor = Color.FromArgb(65, 75, 90); usageDetail.Font = new Font(Font.FontFamily, 8.5f); usageDetail.AccessibleName = "当前模型调用 Token 统计"; detailLayout.Controls.Add(usageDetail, 0, 1);
            details.Dock = DockStyle.Fill; var request = new TabPage("请求参数 / 输入"); var response = new TabPage("返回结果 / 回复"); ConfigureText(requestText, "当前记录的请求参数或输入"); ConfigureText(responseText, "当前记录的返回结果或回复"); request.Controls.Add(requestText); response.Controls.Add(responseText); details.TabPages.Add(request); details.TabPages.Add(response); details.SelectedIndex = 1; detailLayout.Controls.Add(details, 0, 2); split.Panel2.Controls.Add(detailLayout); layout.Controls.Add(split, 0, 4);
            sessions.SelectedIndexChanged += async (s, e) => { if (!binding) { signature = ""; await ReloadAsync(); } };
            kind.SelectedIndexChanged += async (s, e) => { if (!binding) { signature = ""; await ReloadAsync(); } };
            search.TextChanged += (s, e) => { searchTimer.Stop(); searchTimer.Start(); };
            searchTimer.Tick += async (s, e) => { searchTimer.Stop(); signature = ""; await ReloadAsync(); };
            refreshTimer.Tick += async (s, e) => { if (Visible && automatic.Checked) await ReloadAsync(); }; refreshTimer.Start();
            VisibleChanged += async (s, e) => { if (Visible) await ReloadAsync(); };
        }
        static void ButtonStyle(Button button, string text) { button.Text = text; button.Dock = DockStyle.Fill; button.Margin = new Padding(6, 0, 0, 7); button.FlatStyle = FlatStyle.System; button.AccessibleName = text; }
        static void ConfigureText(TextBox box, string name) { box.Dock = DockStyle.Fill; box.Multiline = true; box.ReadOnly = true; box.ScrollBars = ScrollBars.Both; box.WordWrap = true; box.Font = new Font("Consolas", 10); box.BackColor = Color.White; box.AccessibleName = name; }
        static List<Dictionary<string, object>> Objects(Dictionary<string, object> value, string key) { object items; var enumerable = value.TryGetValue(key, out items) ? items as IEnumerable : null; return enumerable == null ? new List<Dictionary<string, object>>() : enumerable.Cast<object>().OfType<Dictionary<string, object>>().ToList(); }
        static string Chosen(ComboBox box) { var choice = box.SelectedItem as Choice; return choice == null ? "" : choice.Id; }
        static string Kind(string value) { switch (value) { case "tool": return "工具"; case "context": return "上下文"; case "rpc": return "请求"; case "request": return "输入"; case "response": return "回复"; default: return "状态"; } }
        static string Status(string value) { switch (value) { case "running": return "等待结果"; case "success": return "成功"; case "error": return "失败"; case "cancelled": return "已中止"; default: return "已记录"; } }
        static string Time(Dictionary<string, object> entry) { object raw; if (!entry.TryGetValue("time", out raw)) return ""; try { return new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc).AddMilliseconds(Convert.ToDouble(raw)).ToLocalTime().ToString("MM-dd HH:mm:ss"); } catch { return ""; } }
        static double Number(Dictionary<string, object> value, string key) { object raw; if (value == null || !value.TryGetValue(key, out raw)) return 0; try { return Convert.ToDouble(raw); } catch { return 0; } }
        static string Tokens(double value) { if (value >= 1000000) return (value / 1000000d).ToString("0.##") + "M"; if (value >= 1000) return (value / 1000d).ToString("0.#") + "K"; return value.ToString("N0"); }
        static Dictionary<string, object> Usage(Dictionary<string, object> entry) { object raw; return entry != null && entry.TryGetValue("usage", out raw) ? raw as Dictionary<string, object> : null; }
        static string CallUsage(Dictionary<string, object> usage) {
            if (usage == null) return "";
            return "输入（含缓存） " + Number(usage, "contextTokens").ToString("N0") + " = 未缓存 " + Number(usage, "inputTokens").ToString("N0") + " + 缓存读取 " + Number(usage, "cacheReadTokens").ToString("N0") + " + 缓存写入 " + Number(usage, "cacheWriteTokens").ToString("N0") + " · 输出 " + Number(usage, "outputTokens").ToString("N0") + " · 本次总量 " + Number(usage, "totalTokens").ToString("N0");
        }
        static string CompactCallUsage(Dictionary<string, object> usage) { return "输入 " + Tokens(Number(usage, "contextTokens")) + " · 输出 " + Tokens(Number(usage, "outputTokens")); }
        static ListViewItem Row(Dictionary<string, object> entry) {
            object ms; string duration = entry.TryGetValue("durationMs", out ms) ? Convert.ToDouble(ms) >= 1000 ? (Convert.ToDouble(ms) / 1000).ToString("F1") + "s" : Convert.ToString(ms) + "ms" : "—";
            string preview = Json.Text(entry, "responsePreview"); if (String.IsNullOrWhiteSpace(preview)) preview = Json.Text(entry, "requestPreview");
            var usage = Usage(entry);
            string tooltip = Json.Text(entry, "name") + "\n" + preview;
            if (usage != null) { preview = CompactCallUsage(usage) + (String.IsNullOrWhiteSpace(preview) ? "" : " · " + preview); tooltip += "\n" + CallUsage(usage); }
            var row = new ListViewItem(new[] { Time(entry), Kind(Json.Text(entry, "kind")), Json.Text(entry, "name"), Status(Json.Text(entry, "status")), duration, preview });
            row.ToolTipText = tooltip; if (Json.Text(entry, "status") == "error") row.ForeColor = Color.FromArgb(175, 35, 35); return row;
        }
        object Query(string action) { return new { action, sessionId = Chosen(sessions), kind = Chosen(kind), search = search.Text.Trim(), limit = 500 }; }
        async Task ReloadAsync() {
            if (IsDisposed || Disposing || rendering) return;
            if (loading) { pending = true; return; }
            loading = true; refresh.Enabled = false;
            string query = Json.Write(Query("list"));
            try { var snapshot = await service.ReadWorkLogAsync(Query("list")); if (!IsDisposed && !rendering) { if (query == Json.Write(Query("list"))) ApplySnapshot(snapshot); else pending = true; } }
            catch (Exception error) { if (!IsDisposed) { summary.Text = "读取失败：" + service.Settings.Redact(error.Message); summary.ForeColor = Color.FromArgb(175, 35, 35); } }
            finally { loading = false; if (!IsDisposed) refresh.Enabled = true; }
            if (!IsDisposed && pending) { pending = false; await ReloadAsync(); }
        }
        void ApplySnapshot(Dictionary<string, object> snapshot) {
            string previousSession = Chosen(sessions), newSession = Json.Text(snapshot, "selectedSessionId");
            var choices = Objects(snapshot, "sessions");
            binding = true;
            try {
                sessions.BeginUpdate(); sessions.Items.Clear(); sessions.Items.Add(new Choice { Id = "", Label = "最近会话（自动跟随）" });
                foreach (var session in choices) sessions.Items.Add(new Choice { Id = Json.Text(session, "id"), Label = Json.Text(session, "title") });
                sessions.SelectedIndex = 0; for (int i = 1; i < sessions.Items.Count; i++) if (((Choice)sessions.Items[i]).Id == previousSession) { sessions.SelectedIndex = i; break; } sessions.EndUpdate();
                var incoming = Objects(snapshot, "entries");
                string nextSignature = newSession + "|" + String.Join("|", incoming.Select(entry => Json.Text(entry, "id") + Json.Text(entry, "status") + Json.Text(entry, "durationMs") + Json.Text(entry, "responsePreview") + CallUsage(Usage(entry))));
                bool changed = signature != nextSignature;
                if (changed) {
                    detailVersion++;
                    string selectedId = selectedEntry == null ? "" : Json.Text(selectedEntry, "id");
                    list.BeginUpdate(); list.SelectedIndices.Clear(); list.VirtualListSize = 0; entries = incoming; list.VirtualListSize = entries.Count; list.EndUpdate(); signature = nextSignature; selectedSession = newSession;
                    int index = entries.FindIndex(entry => Json.Text(entry, "id") == selectedId); if (index >= 0) list.SelectedIndices.Add(index); else { selectedEntry = null; requestText.Clear(); responseText.Clear(); usageDetail.Text = "选择模型回复记录查看该次调用的精确 Token 和缓存拆分。"; copy.Enabled = false; selection.Text = entries.Count == 0 ? "暂无匹配记录；可以切换会话、清除筛选，或在网页连接 Agent 后发送请求。" : "请选择一条记录，查看实际请求和返回内容。"; }
                }
            } finally { binding = false; }
            object raw; var stats = snapshot.TryGetValue("summary", out raw) ? raw as Dictionary<string, object> : null;
            object usageRaw; var usage = snapshot.TryGetValue("usage", out usageRaw) ? usageRaw as Dictionary<string, object> : null;
            double input = Number(usage, "inputTokens"), output = Number(usage, "outputTokens"), cacheRead = Number(usage, "cacheReadTokens"), cacheWrite = Number(usage, "cacheWriteTokens"), total = Number(usage, "totalTokens"), hitRate = Number(usage, "cacheHitRate"), maxInput = Number(usage, "maxInputTokens"), maxOutput = Number(usage, "maxOutputTokens");
            usageValues[0].Text = Tokens(total); usageValues[1].Text = Tokens(input); usageValues[2].Text = Tokens(output); usageValues[3].Text = Tokens(cacheRead); usageValues[4].Text = Tokens(cacheWrite); usageValues[5].Text = hitRate > 0 ? hitRate.ToString("P1") : "0.0%"; usageValues[6].Text = Tokens(maxInput); usageValues[7].Text = Tokens(maxOutput);
            usageValues[0].AccessibleDescription = "会话累计总 Token " + total.ToString("N0"); usageValues[1].AccessibleDescription = "会话累计未缓存输入 Token " + input.ToString("N0"); usageValues[2].AccessibleDescription = "会话累计模型输出 Token " + output.ToString("N0"); usageValues[3].AccessibleDescription = "累计缓存读取 Token " + cacheRead.ToString("N0"); usageValues[4].AccessibleDescription = "累计缓存写入 Token " + cacheWrite.ToString("N0"); usageValues[5].AccessibleDescription = "缓存命中率 " + hitRate.ToString("P1");
            object maxInputRaw, maxOutputRaw; var maxInputUsage = usage != null && usage.TryGetValue("maxInputUsage", out maxInputRaw) ? maxInputRaw as Dictionary<string, object> : null; var maxOutputUsage = usage != null && usage.TryGetValue("maxOutputUsage", out maxOutputRaw) ? maxOutputRaw as Dictionary<string, object> : null;
            usageValues[6].AccessibleDescription = "单次模型调用的最高完整输入 Token " + maxInput.ToString("N0"); usageValues[7].AccessibleDescription = "单次模型调用的最高输出 Token " + maxOutput.ToString("N0");
            usageToolTip.SetToolTip(usageValues[6], "单次输入峰值\n" + (String.IsNullOrEmpty(CallUsage(maxInputUsage)) ? "暂无模型调用记录" : CallUsage(maxInputUsage)));
            usageToolTip.SetToolTip(usageValues[7], "单次输出峰值\n" + (String.IsNullOrEmpty(CallUsage(maxOutputUsage)) ? "暂无模型调用记录" : CallUsage(maxOutputUsage)));
            summary.ForeColor = Color.FromArgb(65, 75, 90);
            summary.Text = stats == null ? "暂无工作日志" : "工具 " + Json.Text(stats, "tools") + " 次 · Skill " + Json.Text(stats, "skills") + " 次 · 失败 " + Json.Text(stats, "errors") + " 次 · 显示 " + entries.Count + " / " + Json.Text(snapshot, "filteredCount") + " 条（最新在前）";
            object warnings; if (snapshot.TryGetValue("warnings", out warnings) && warnings is IEnumerable) { var text = String.Join("；", ((IEnumerable)warnings).Cast<object>().Select(Convert.ToString)); if (text.Length > 0) summary.Text += " · " + text; }
            object contextRaw; var context = snapshot.TryGetValue("context", out contextRaw) ? contextRaw as Dictionary<string, object> : null;
            if (context != null) {
                string state = Json.Text(context, "status");
                string stateText = state == "compacting" ? "正在压缩" : state == "compacted" ? "压缩完成" : state == "compaction_failed" ? "压缩失败（历史保留）" : state == "blocked" ? "预算不足" : state == "usage" ? "本次实际输入" : "发送前估算";
                string countKey = state == "usage" ? "actualInputTokens" : "estimatedInputTokens";
                summary.Text += Environment.NewLine + "上下文：" + stateText + " " + Tokens(Number(context, countKey)) + " · 可用输入 " + Tokens(Number(context, "inputBudget")) + " / 窗口 " + Tokens(Number(context, "contextWindow")) + " · 输出预留 " + Tokens(Number(context, "maxTokens")) + " · 安全余量 " + Tokens(Number(context, "safetyTokens"));
                if (state == "blocked" || state == "compaction_failed") summary.ForeColor = Color.FromArgb(175, 35, 35);
                usageToolTip.SetToolTip(summary, Json.Text(context, "message") + " " + Json.Text(context, "warning"));
            }
            export.Enabled = choices.Count > 0;
            if (!rendering && list.SelectedIndices.Count > 0 && (selectedEntry == null || Json.Text(selectedEntry, "status") != Json.Text(entries[list.SelectedIndices[0]], "status") || CallUsage(Usage(selectedEntry)) != CallUsage(Usage(entries[list.SelectedIndices[0]])))) { var ignored = LoadDetailAsync(entries[list.SelectedIndices[0]]); }
        }
        async Task LoadDetailAsync(Dictionary<string, object> row) {
            if (rendering) return;
            int version = ++detailVersion; string sessionId = selectedSession;
            copy.Enabled = false;
            selection.Text = Time(row) + " · " + Json.Text(row, "name") + " · " + Status(Json.Text(row, "status")) + " · 正在读取详情…";
            try {
                var result = await service.ReadWorkLogAsync(new { action = "detail", sessionId, entryId = Json.Text(row, "id") });
                if (IsDisposed || rendering || version != detailVersion || sessionId != selectedSession) return;
                selectedEntry = result["entry"] as Dictionary<string, object>; if (selectedEntry == null) return;
                object input, output, error; selectedEntry.TryGetValue("request", out input); selectedEntry.TryGetValue("response", out output); selectedEntry.TryGetValue("error", out error);
                requestText.Text = Payload(input, "此记录没有请求参数。"); responseText.Text = Payload(output ?? error, Json.Text(row, "status") == "running" ? "尚未收到返回结果；自动刷新后会更新。" : "此记录没有返回正文。");
                usageDetail.Text = selectedEntry.ContainsKey("usage") ? CallUsage(Usage(selectedEntry)) : "这条记录没有单次模型 Token 用量。";
                selection.Text = Time(selectedEntry) + " · " + Json.Text(selectedEntry, "name") + " · " + Status(Json.Text(selectedEntry, "status")); copy.Enabled = true;
            } catch (Exception error) { if (!IsDisposed && version == detailVersion) { selection.Text = "详情读取失败：" + service.Settings.Redact(error.Message); copy.Enabled = false; } }
        }
        string Payload(object value, string empty) {
            if (value == null) return empty;
            string result = value is string ? (string)value : Pretty(Json.Write(value));
            var dictionary = value as Dictionary<string, object>; if (dictionary != null) { object body; if (dictionary.TryGetValue("content", out body) && body is string) { var metadata = dictionary.Where(pair => pair.Key != "content").ToDictionary(pair => pair.Key, pair => pair.Value); result = Pretty(Json.Write(metadata)) + "\r\n\r\n—— 返回正文 ——\r\n" + (string)body; } }
            result = service.Settings.Redact(result).Replace("\r\n", "\n").Replace("\n", "\r\n");
            if (result.Length > 1000000) result = result.Substring(0, 1000000) + "\r\n[界面只显示前 100 万字符；可导出会话查看其余已记录内容。]";
            return result;
        }
        static string Pretty(string json) {
            var output = new StringBuilder(); int depth = 0; bool quoted = false, escape = false;
            foreach (char c in json) {
                if (quoted) { output.Append(c); if (escape) escape = false; else if (c == '\\') escape = true; else if (c == '"') quoted = false; continue; }
                if (c == '"') { quoted = true; output.Append(c); }
                else if (c == '{' || c == '[') { output.Append(c).AppendLine(); depth++; output.Append(' ', depth * 2); }
                else if (c == '}' || c == ']') { depth = Math.Max(0, depth - 1); output.AppendLine().Append(' ', depth * 2).Append(c); }
                else if (c == ',') output.Append(c).AppendLine().Append(' ', depth * 2);
                else if (c == ':') output.Append(": "); else output.Append(c);
            }
            return output.ToString();
        }
        async Task ExportAsync() {
            if (String.IsNullOrEmpty(selectedSession)) return;
            using (var dialog = new SaveFileDialog { Filter = "会话日志 JSON|*.json", FileName = "CanvasAgent-work-" + DateTime.Now.ToString("yyyyMMdd-HHmmss") + ".json" }) {
                if (dialog.ShowDialog(this) != DialogResult.OK) return; export.Enabled = false;
                try { var result = await service.ReadWorkLogAsync(new { action = "export", sessionId = selectedSession, outputPath = dialog.FileName }); summary.Text = "已导出 " + Json.Text(result, "count") + " 条脱敏记录到所选文件。"; }
                catch (Exception error) { summary.Text = "导出失败：" + service.Settings.Redact(error.Message); }
                finally { if (!IsDisposed) export.Enabled = true; }
            }
        }
        internal void LoadForRenderCheck() {
            rendering = true; refreshTimer.Stop(); searchTimer.Stop(); detailVersion++;
            var snapshot = Task.Run(() => service.ReadWorkLogAsync(new { action = "list", kind = "skill" })).GetAwaiter().GetResult();
            binding = true; kind.SelectedIndex = 2; binding = false; ApplySnapshot(snapshot);
            if (entries.Count > 0) {
                var result = Task.Run(() => service.ReadWorkLogAsync(new { action = "detail", sessionId = selectedSession, entryId = Json.Text(entries[0], "id") })).GetAwaiter().GetResult();
                selectedEntry = result["entry"] as Dictionary<string, object>; object request, response; selectedEntry.TryGetValue("request", out request); selectedEntry.TryGetValue("response", out response); requestText.Text = Payload(request, ""); responseText.Text = Payload(response, ""); usageDetail.Text = selectedEntry.ContainsKey("usage") ? CallUsage(Usage(selectedEntry)) : "这条记录没有单次模型 Token 用量。"; selection.Text = Time(entries[0]) + " · " + Json.Text(entries[0], "name") + " · " + Status(Json.Text(entries[0], "status")); copy.Enabled = true;
            }
            refresh.Enabled = true;
        }
        protected override void Dispose(bool disposing) { if (disposing) { refreshTimer.Dispose(); searchTimer.Dispose(); usageToolTip.Dispose(); } base.Dispose(disposing); }
    }
}
